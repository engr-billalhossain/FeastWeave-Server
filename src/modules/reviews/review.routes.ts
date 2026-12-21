import { Router } from "express";
import { ObjectId, type Db } from "mongodb";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import { atomic } from "../../db/connection.js";
import { collection } from "../../db/models.js";
import { authenticate, requireRole, activePrincipal } from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import type { Auth } from "../auth/auth.js";
import { bookingId, expectedVersion, parse } from "../bookings/booking.validation.js";

const pageFilter = z.strictObject({ page: z.coerce.number().int().min(1).max(100000).default(1) });
const decision = z.strictObject({
  published: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
});
const missing = () => new ApiError(404, "NOT_FOUND", "Review unavailable.");

export function reviewRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  router.use(authenticate(env, auth, db), requireRole("Admin", "Manager"));
  if (!db) return router;
  const reviews = collection(db, "reviews");
  router.get("/", async (req, res) => {
    const { profile } = activePrincipal(res);
    const manager = profile.role === "Manager";
    const { page } = parse(pageFilter, req.query);
    const pageSize = 10;
    // Do not expose private submissions, customer identities or contact fields.
    const result = await reviews
      .aggregate<{ rows: unknown[]; counts: { total: number }[] }>([
        { $match: { publishConsent: true, ...(manager ? { published: true } : {}) } },
        { $sort: { createdAt: -1, _id: -1 } },
        {
          $lookup: {
            from: "bookings",
            localField: "bookingId",
            foreignField: "_id",
            as: "booking",
          },
        },
        { $unwind: "$booking" },
        {
          $match: {
            "booking.bookingStatus": "Completed",
            "booking.paymentStatus": "Paid",
            ...(manager ? { "booking.managerId": profile._id } : {}),
            $expr: {
              $and: [
                { $eq: ["$booking.customerId", "$customerId"] },
                { $eq: ["$booking.packageId", "$packageId"] },
              ],
            },
          },
        },
        {
          $facet: {
            rows: [
              { $skip: (page - 1) * pageSize },
              { $limit: pageSize },
              {
                $project: {
                  _id: 0,
                  id: "$_id",
                  packageName: "$booking.snapshot.name",
                  rating: 1,
                  feedback: 1,
                  published: 1,
                  createdAt: 1,
                  version: { $ifNull: ["$version", 1] },
                },
              },
            ],
            counts: [{ $count: "total" }],
          },
        },
      ])
      .next();
    const total = result?.counts[0]?.total ?? 0;
    res.json({
      data: result?.rows ?? [],
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  });
  router.patch("/:id", requireRole("Admin"), async (req, res) => {
    const _id = parse(bookingId, req.params.id);
    const version = expectedVersion(req);
    const { published, reason } = parse(decision, req.body);
    const actorId = activePrincipal(res).profile._id;
    await atomic(db, async (session) => {
      const review = await reviews.findOne({ _id, publishConsent: true }, { session });
      if (!review) throw missing();
      if ((review.version ?? 1) !== version)
        throw new ApiError(412, "STALE_VERSION", "Review changed. Refresh and try again.");
      const booking = await collection(db, "bookings").findOne(
        {
          _id: review.bookingId,
          customerId: review.customerId,
          packageId: review.packageId,
          bookingStatus: "Completed",
          paymentStatus: "Paid",
        },
        { session, projection: { _id: 1 } },
      );
      if (!booking) throw missing();
      await reviews.updateOne({ _id }, { $set: { published, version: version + 1 } }, { session });
      await collection(db, "auditLogs").insertOne(
        {
          _id: new ObjectId(),
          actorId,
          resourceType: "review",
          resourceId: _id,
          action: published ? "Review published" : "Review hidden",
          reason,
          outcome: "success",
          requestId: String(res.getHeader("X-Request-Id")),
          createdAt: new Date(),
        },
        { session },
      );
    });
    res.json({ data: { id: _id, published, version: version + 1 } });
  });
  return router;
}
