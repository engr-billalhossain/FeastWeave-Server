import { Router, type Response } from "express";
import type { Db } from "mongodb";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import {
  activePrincipal,
  authenticate,
  requireActiveAccount,
  requireRole,
} from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import type { Auth } from "../auth/auth.js";
import { expectedVersion } from "../catalogue/validation.js";
import * as service from "./admin.service.js";
import {
  bookingFilters,
  createIssue,
  issueFilters,
  managerAccess,
  moderation,
  promotion,
  recordId,
  updateIssue,
  userFilters,
} from "./admin.validation.js";

function context(res: Response) {
  return {
    actorId: activePrincipal(res).profile._id,
    requestId: String(res.getHeader("X-Request-Id")),
  };
}

function parse<T>(schema: z.ZodType<T>, input: unknown, code: string, label: string) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new ApiError(422, code, "Check the " + label + " fields and remove unsupported values.");
  }
  return parsed.data;
}

function id(value: unknown, label: string) {
  const parsed = recordId.safeParse(value);
  if (!parsed.success) throw new ApiError(400, "INVALID_ID", "Invalid " + label + " ID.");
  return parsed.data;
}

function sendVersioned<T extends { version: number }>(res: Response, data: T) {
  res.set("ETag", '"' + data.version + '"').json({ data });
}

export function adminRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  router.use("/admin", authenticate(env, auth, db), requireActiveAccount, requireRole("Admin"));
  if (!db || !auth) return router;

  router.get("/admin/users", async (req, res) => {
    const filters = parse(userFilters, req.query, "INVALID_FILTERS", "user filter");
    res.set("Cache-Control", "private, no-store").json(await service.listUsers(db, auth, filters));
  });

  router.get("/admin/users/:id", async (req, res) => {
    sendVersioned(res, await service.getUser(db, auth, id(req.params.id, "account")));
  });

  router.post("/admin/users/:id/promotions", async (req, res) => {
    const input = parse(promotion, req.body, "INVALID_ROLE_CHANGE", "role change");
    const data = await service.updateUserRole(
      db,
      context(res),
      id(req.params.id, "account"),
      input,
      expectedVersion(req.get("If-Match")),
    );
    sendVersioned(res, data);
  });

  router.get("/admin/managers", async (req, res) => {
    const filters = parse(userFilters, req.query, "INVALID_FILTERS", "manager filter");
    if (filters.role && filters.role !== "Manager") {
      throw new ApiError(422, "INVALID_FILTERS", "Manager lists only accept the Manager role.");
    }
    res
      .set("Cache-Control", "private, no-store")
      .json(await service.listUsers(db, auth, { ...filters, role: "Manager" }));
  });

  router.patch("/admin/managers/:id/access", async (req, res) => {
    const input = parse(managerAccess, req.body, "INVALID_MANAGER_ACCESS", "manager access");
    const data = await service.updateManagerAccess(
      db,
      context(res),
      id(req.params.id, "manager"),
      input,
      expectedVersion(req.get("If-Match")),
    );
    sendVersioned(res, data);
  });

  router.patch("/admin/packages/:id/moderation", async (req, res) => {
    const input = parse(moderation, req.body, "INVALID_MODERATION", "moderation");
    const data = await service.packageModeration(
      db,
      context(res),
      id(req.params.id, "package"),
      input,
      expectedVersion(req.get("If-Match")),
    );
    sendVersioned(res, data);
  });

  router.get("/admin/bookings", async (req, res) => {
    const filters = parse(bookingFilters, req.query, "INVALID_FILTERS", "booking filter");
    res.set("Cache-Control", "private, no-store").json(await service.listBookings(db, filters));
  });

  router.get("/admin/issues", async (req, res) => {
    const filters = parse(issueFilters, req.query, "INVALID_FILTERS", "issue filter");
    res.set("Cache-Control", "private, no-store").json(await service.listIssues(db, filters));
  });

  router.post("/admin/bookings/:id/issues", async (req, res) => {
    const input = parse(createIssue, req.body, "INVALID_ISSUE", "issue");
    const data = await service.createIssue(db, context(res), id(req.params.id, "booking"), input);
    res.status(201).set("ETag", '"1"').json({ data });
  });

  router.patch("/admin/issues/:id", async (req, res) => {
    const input = parse(updateIssue, req.body, "INVALID_ISSUE", "issue");
    const data = await service.updateIssue(
      db,
      context(res),
      id(req.params.id, "issue"),
      input,
      expectedVersion(req.get("If-Match")),
    );
    sendVersioned(res, data);
  });
  return router;
}
