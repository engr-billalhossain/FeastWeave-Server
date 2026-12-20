import { Router } from "express";
import type { Db } from "mongodb";

import type { Env } from "../../config/env.js";
import {
  activePrincipal,
  authenticate,
  requireActiveAccount,
  requireRole,
} from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import type { Auth } from "../auth/auth.js";
import { overview, paymentSummary } from "./analytics.service.js";
import { periodSchema } from "./period.js";

export function analyticsRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  router.use(
    authenticate(env, auth, db),
    requireActiveAccount,
    requireRole("Customer", "Manager", "Admin"),
  );
  if (!db) return router;

  for (const [path, report] of [
    ["/overview", overview],
    ["/payments", paymentSummary],
  ] as const) {
    router.get(path, async (req, res) => {
      const period = periodSchema.safeParse(req.query);
      if (!period.success) throw new ApiError(422, "INVALID_FILTERS", "Invalid reporting dates.");
      const { profile } = activePrincipal(res);
      res.json({ data: await report(db, profile, period.data) });
    });
  }
  return router;
}
