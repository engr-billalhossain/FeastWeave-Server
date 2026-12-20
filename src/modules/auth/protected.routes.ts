import { Router, type RequestHandler } from "express";
import type { Db } from "mongodb";
import { z } from "zod";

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
import { attachmentUrl } from "../catalogue/media.js";
import { objectId } from "../catalogue/validation.js";
import { expectedVersion, parse } from "../bookings/booking.validation.js";

const profileChanges = z.strictObject({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().max(32),
  address: z.string().trim().max(500),
  imageId: objectId.nullable().optional(),
});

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
        phone: profile.phone ?? "",
        address: profile.address ?? "",
        business: business && {
          id: business._id,
          name: business.name,
          authorized: business.authorized,
          version: business.version,
        },
      },
    });
  });

  router.patch("/me", ...access, requireRole("Customer", "Manager"), async (req, res) => {
    const { profile, user } = activePrincipal(res);
    const fields = parse(profileChanges, req.body);
    const version = expectedVersion(req);
    let image: string | null | undefined;
    if (fields.imageId === null) image = null;
    else if (fields.imageId) {
      const media = await collection(db!, "media").findOne({
        _id: fields.imageId,
        ownerId: profile._id,
      });
      image = attachmentUrl(media, "avatar");
      if (!image) throw new ApiError(422, "INVALID_IMAGE", "Choose a profile photo you uploaded.");
    }
    const updated = await collection(db!, "profiles").findOneAndUpdate(
      { _id: profile._id, role: profile.role, version },
      {
        $set: {
          phone: fields.phone,
          address: fields.address,
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated)
      throw new ApiError(412, "STALE_VERSION", "Your profile changed. Reload and try again.");
    const { internalAdapter } = await auth!.$context;
    const updatedUser = await internalAdapter.updateUser(user.id, {
      name: fields.name,
      ...(image !== undefined && { image }),
    });
    res.json({
      data: {
        user: {
          id: updatedUser.id,
          name: updatedUser.name,
          email: updatedUser.email,
          image: updatedUser.image ?? null,
        },
        profileId: updated._id,
        role: updated.role,
        active: updated.active,
        version: updated.version,
        phone: updated.phone ?? "",
        address: updated.address ?? "",
      },
    });
  });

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
