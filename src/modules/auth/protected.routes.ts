import { Router, type RequestHandler } from "express";
import type { Db } from "mongodb";

import type { Env } from "../../config/env.js";
import { collection } from "../../db/models.js";
import {
  activePrincipal,
  authenticate,
  requireActiveAccount,
  requireOwnership,
  requireRole,
} from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import type { Auth } from "./auth.js";

const emptyBody: RequestHandler = (req, _res, next) => {
  if (
    req.body !== undefined &&
    (!req.body || Array.isArray(req.body) || Object.keys(req.body).length)
  ) {
    throw new ApiError(400, "INVALID_BODY", "This operation accepts no fields.");
  }
  next();
};

export function protectedRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  // Authentication fails closed before any handler runs without a database.
  const access = [authenticate(env, auth, db), requireActiveAccount];

  router.get("/me", ...access, requireRole("Customer", "Manager", "Admin"), async (_req, res) => {
    const { profile, user } = activePrincipal(res);
    const business =
      profile.role === "Manager"
        ? await collection(db!, "businesses").findOne({ managerId: profile._id })
        : null;
    res.json({
      data: {
        user,
        profileId: profile._id,
        role: profile.role,
        active: profile.active,
        version: profile.version,
        business: business && {
          id: business._id,
          name: business.name,
          authorized: business.authorized,
          version: business.version,
        },
      },
    });
  });

  router.get(
    "/management/packages/:id",
    ...access,
    requireRole("Manager", "Admin"),
    requireOwnership(
      "managerId",
      (scope) => collection(db!, "packages").findOne(scope),
      (item, res) => {
        res.json({
          data: {
            id: item._id,
            managerId: item.managerId,
            businessId: item.businessId,
            categoryId: item.categoryId,
            name: item.name,
            description: item.description,
            minGuests: item.minGuests,
            unitPriceMinor: Number(item.unitPriceMinor),
            currency: item.currency,
            menu: item.menu,
            imageIds: item.imageIds,
            additionalInfo: item.additionalInfo,
            visibility: item.visibility,
            moderation: item.moderation,
            featured: item.featured,
            archivedAt: item.archivedAt,
            version: item.version,
          },
        });
      },
      { allowAdmin: true },
    ),
  );

  router.patch(
    "/notifications/:id/read",
    ...access,
    requireRole("Customer", "Manager", "Admin"),
    emptyBody,
    requireOwnership(
      "recipientId",
      (scope) =>
        collection(db!, "notifications").findOneAndUpdate(
          scope,
          [{ $set: { readAt: { $ifNull: ["$readAt", "$$NOW"] } } }],
          { returnDocument: "after" },
        ),
      (notice, res) => res.json({ data: { id: notice._id, readAt: notice.readAt } }),
    ),
  );
  return router;
}
