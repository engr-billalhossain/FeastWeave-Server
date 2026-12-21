import { Router, type RequestHandler } from "express";
import { ObjectId } from "mongodb";
import type { Db } from "mongodb";
import { z } from "zod";

import type { Env } from "../../config/env.js";
import { atomic } from "../../db/connection.js";
import { collection } from "../../db/models.js";
import {
  activePrincipal,
  authenticate,
  requireActiveAccount,
  requireOwnership,
  requireRole,
} from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import { saveDisplayIdentity } from "./identity.js";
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

const businessChanges = z.strictObject({
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().min(1).max(3000),
  phone: z.string().trim().min(1).max(32),
  address: z.string().trim().min(1).max(500),
  imageId: objectId.nullable().optional(),
});

const notificationFilters = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  unread: z.enum(["true", "false"]).optional(),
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
    const businessImage = business?.imageId
      ? await collection(db!, "media").findOne({
          _id: business.imageId,
          ownerId: profile._id,
        })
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
          description: business.description,
          phone: business.phone,
          address: business.address,
          image: attachmentUrl(businessImage, "business"),
          authorized: business.authorized,
          version: business.version,
        },
      },
    });
  });

  router.get(
    "/notifications",
    ...access,
    requireRole("Customer", "Manager", "Admin"),
    async (req, res) => {
      res.set("Cache-Control", "private, no-store");
      const filters = notificationFilters.safeParse(req.query);
      if (!filters.success) {
        throw new ApiError(422, "INVALID_FILTERS", "Invalid notification filters.");
      }
      const { profile } = activePrincipal(res);
      const query = {
        recipientId: profile._id,
        ...(filters.data.unread !== undefined && {
          readAt: filters.data.unread === "true" ? null : { $ne: null },
        }),
      };
      const notices = collection(db!, "notifications");
      const [items, total, unreadTotal] = await Promise.all([
        notices
          .find(query)
          .sort({ createdAt: -1, _id: -1 })
          .skip((filters.data.page - 1) * filters.data.pageSize)
          .limit(filters.data.pageSize)
          .toArray(),
        notices.countDocuments(query),
        filters.data.unread === undefined
          ? notices.countDocuments({ recipientId: profile._id, readAt: null })
          : undefined,
      ]);
      res.json({
        data: items.map((notice) => ({
          id: notice._id,
          bookingId: notice.bookingId,
          type: notice.type,
          summary: notice.summary,
          createdAt: notice.createdAt.toISOString(),
          readAt: notice.readAt?.toISOString() ?? null,
        })),
        meta: {
          page: filters.data.page,
          pageSize: filters.data.pageSize,
          total,
          totalPages: Math.ceil(total / filters.data.pageSize),
          unreadTotal,
        },
      });
    },
  );

  router.patch("/me/business", ...access, requireRole("Manager"), async (req, res) => {
    const { profile } = activePrincipal(res);
    const fields = parse(businessChanges, req.body);
    const version = expectedVersion(req);
    let imageId: ObjectId | null | undefined;
    if (fields.imageId === null) imageId = null;
    else if (fields.imageId) {
      const media = await collection(db!, "media").findOne({
        _id: fields.imageId,
        ownerId: profile._id,
      });
      if (!attachmentUrl(media, "business")) {
        throw new ApiError(422, "INVALID_IMAGE", "Choose a business photo you uploaded.");
      }
      imageId = fields.imageId;
    }

    if (!(await collection(db!, "businesses").findOne({ managerId: profile._id }))) {
      throw new ApiError(404, "NOT_FOUND", "Business profile not found.");
    }
    const updated = await atomic(db!, async (session) => {
      const business = await collection(db!, "businesses").findOneAndUpdate(
        { managerId: profile._id, version },
        {
          $set: {
            name: fields.name,
            description: fields.description,
            phone: fields.phone,
            address: fields.address,
            ...(imageId !== undefined && { imageId }),
            updatedAt: new Date(),
          },
          $inc: { version: 1 },
        },
        { returnDocument: "after", session },
      );
      if (business) {
        await collection(db!, "auditLogs").insertOne(
          {
            _id: new ObjectId(),
            actorId: profile._id,
            action: "business.profile.updated",
            resourceType: "business",
            resourceId: business._id,
            requestId: String(res.getHeader("X-Request-Id")),
            outcome: "success",
            reason: null,
            createdAt: business.updatedAt,
          },
          { session },
        );
      }
      return business;
    });
    if (!updated) {
      throw new ApiError(
        412,
        "STALE_VERSION",
        "Your business information changed. Reload and try again.",
      );
    }
    const image = updated.imageId
      ? attachmentUrl(
          await collection(db!, "media").findOne({
            _id: updated.imageId,
            ownerId: profile._id,
          }),
          "business",
        )
      : null;
    res.json({
      data: {
        id: updated._id,
        name: updated.name,
        description: updated.description,
        phone: updated.phone,
        address: updated.address,
        image,
        authorized: updated.authorized,
        version: updated.version,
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
    const result = await atomic(db!, async (session) => {
      const updated = await collection(db!, "profiles").findOneAndUpdate(
        { _id: profile._id, role: profile.role, version, active: true },
        {
          $set: {
            phone: fields.phone,
            address: fields.address,
            updatedAt: new Date(),
          },
          $inc: { version: 1 },
        },
        { returnDocument: "after", session },
      );
      if (!updated)
        throw new ApiError(412, "STALE_VERSION", "Your profile changed. Reload and try again.");
      const identity = await saveDisplayIdentity(db!, session, user.id, fields.name, image);
      return { updated, identity };
    });
    const { updated, identity } = result;
    res.json({
      data: {
        user: identity,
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
