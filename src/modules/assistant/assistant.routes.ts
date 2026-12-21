import { Router, type RequestHandler } from "express";
import type { Db } from "mongodb";
import type { Logger } from "pino";
import type { Env } from "../../config/env.js";
import { ApiError } from "../../middleware/error-handler.js";
import {
  findEligiblePackages,
  assistantRequest,
  type AssistantPackage,
} from "./assistant.service.js";
import { selectPackageIds } from "./gemini.js";

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 12;
const MAX_CLIENTS = 5_000;
const requests = new Map<string, { count: number; resetAt: number }>();

export const assistantRateLimit: RequestHandler = (req, res, next) => {
  const now = Date.now();
  res.set("Cache-Control", "no-store");
  for (const [key, value] of requests) {
    if (value.resetAt <= now) requests.delete(key);
  }
  const key = req.ip || "unknown";
  let state = requests.get(key);
  if (!state && requests.size >= MAX_CLIENTS) {
    res.setHeader("Retry-After", String(Math.ceil(WINDOW_MS / 1000)));
    throw new ApiError(429, "RATE_LIMITED", "The assistant is busy. Please try again shortly.");
  }
  if (!state || state.resetAt <= now) {
    state = { count: 0, resetAt: now + WINDOW_MS };
    requests.set(key, state);
  }
  if (state.count >= MAX_REQUESTS) {
    res.setHeader("Retry-After", String(Math.ceil((state.resetAt - now) / 1000)));
    throw new ApiError(429, "RATE_LIMITED", "Please wait a moment before asking again.");
  }
  state.count += 1;
  next();
};

function assistantText(packages: AssistantPackage[], preferencesProvided: boolean) {
  const hasPreferenceMatch = packages.some(({ preferenceMatchCount }) => preferenceMatchCount > 0);
  const preferenceNote = preferencesProvided
    ? hasPreferenceMatch
      ? "Preference matches use published menu wording only; this is not allergen verification."
      : "Published menu wording does not verify ingredients or allergen safety."
    : "";
  const cards = packages.map(({ name }) => name);
  return `I found ${packages.length} package${packages.length === 1 ? "" : "s"} that meet the guest-count and total-budget checks: ${cards.join(", ")}.${preferenceNote ? " " + preferenceNote : ""} Prices are estimates from the current per-guest rates. A manager must confirm availability for your event date.`;
}

export function assistantRouter(env: Env, db: Db | undefined, logger: Logger) {
  const router = Router();
  router.post("/", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.is("application/json")) {
      throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Send a JSON request.");
    }
    if (!db) throw new ApiError(503, "NOT_READY", "The package catalogue is unavailable.");
    const input = assistantRequest.safeParse(req.body);
    if (!input.success) {
      throw new ApiError(422, "INVALID_ASSISTANT_REQUEST", "Check the assistant request fields.");
    }
    const found = await findEligiblePackages(db, input.data);
    if (found.kind === "clarification") {
      return res.json({
        data: {
          type: "clarification",
          message: `To find a package, please add your ${found.missing.join(", ")}. Food preferences are optional. Exact event availability requires manager confirmation.`,
          packages: [],
        },
      });
    }
    if (found.kind === "noMatches") {
      return res.json({
        data: {
          type: "noMatches",
          message: `${found.message} You can adjust your event details, preferences or total budget. A manager must confirm availability for a specific event date.`,
          packages: [],
        },
      });
    }
    try {
      const selectedIds = await selectPackageIds(
        env.GEMINI_API_KEY,
        env.GEMINI_MODEL,
        found.criteria,
        found.packages,
      );
      const byId = new Map(found.packages.map((offer) => [offer.id, offer]));
      const packages = selectedIds.map((id) => byId.get(id)!);
      res.json({
        data: {
          type: "answer",
          message: assistantText(packages, Boolean(input.data.preferences)),
          packages,
        },
      });
    } catch (error) {
      logger.warn(
        {
          requestId: res.getHeader("X-Request-Id"),
          errorName: error instanceof Error ? error.name : "UnknownError",
        },
        "Assistant recommendation failed",
      );
      throw new ApiError(
        503,
        "ASSISTANT_UNAVAILABLE",
        "The assistant could not complete that recommendation. Please retry.",
      );
    }
  });
  return router;
}
