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
import * as service from "./package.service.js";
import {
  createPackage,
  managedSearch,
  packageId,
  parsePackage,
  patchPackage,
} from "./package.validation.js";

function context(res: Response) {
  return {
    actorId: activePrincipal(res).profile._id,
    requestId: String(res.getHeader("X-Request-Id")),
  };
}

function sendPackage(res: Response, data: Awaited<ReturnType<typeof service.get>>, status = 200) {
  res
    .status(status)
    .set("ETag", '"' + data.version + '"')
    .json({ data });
}

export function packageRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  router.use(authenticate(env, auth, db), requireActiveAccount, requireRole("Manager", "Admin"));
  if (!db) return router;

  router.get("/", async (req, res) => {
    const query = managedSearch.safeParse(req.query);
    if (!query.success) throw new ApiError(422, "INVALID_FILTERS", "Invalid package filters.");
    res.json(await service.list(db, activePrincipal(res).profile, query.data));
  });

  router.get("/:id", async (req, res) => {
    const data = await service.get(db, activePrincipal(res).profile, packageId(req.params.id));
    sendPackage(res, data);
  });

  router.use(requireRole("Manager"));
  router.post("/", async (req, res) => {
    const data = await service.create(db, context(res), parsePackage(createPackage, req.body));
    res.location("/api/v1/management/packages/" + data.id);
    sendPackage(res, data, 201);
  });

  router.patch("/:id", async (req, res) => {
    const data = await service.update(
      db,
      context(res),
      packageId(req.params.id),
      expectedVersion(req.get("If-Match")),
      parsePackage(patchPackage, req.body),
    );
    sendPackage(res, data);
  });

  router.delete("/:id", async (req, res) => {
    if (!z.strictObject({}).optional().safeParse(req.body).success) {
      throw new ApiError(400, "INVALID_BODY", "This operation accepts no fields.");
    }
    await service.archive(
      db,
      context(res),
      packageId(req.params.id),
      expectedVersion(req.get("If-Match")),
    );
    res.status(204).end();
  });

  return router;
}
