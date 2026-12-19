import { Router } from "express";
import type { Db } from "mongodb";
import type { Env } from "../../config/env.js";
import { authenticate, requireActiveAccount, requireRole } from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import type { Auth } from "../auth/auth.js";
import { categoryController } from "./category.controller.js";

export function categoryRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  router.use(
    "/admin/categories",
    authenticate(env, auth, db),
    requireActiveAccount,
    requireRole("Admin"),
  );
  router.use("/categories", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!db) throw new ApiError(503, "NOT_READY", "Catalogue unavailable.");
    next();
  });
  if (db) {
    const { publicRoutes, admin } = categoryController(db);
    router.use("/categories", publicRoutes);
    router.use("/admin/categories", admin);
  }
  return router;
}
