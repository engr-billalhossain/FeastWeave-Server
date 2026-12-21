import { Router } from "express";
import { MongoServerError, type Db } from "mongodb";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import { collection } from "../../db/models.js";
import { authenticate, requireRole, activePrincipal } from "../../middleware/access.js";
import { ApiError } from "../../middleware/error-handler.js";
import type { Auth } from "../auth/auth.js";
import { emptyBody, parse } from "../bookings/booking.validation.js";
import { packageId } from "../packages/package.validation.js";
import { card, packageMediaLookup, publicOffers, type PublicOffer } from "./catalogue.routes.js";

const filters = z.strictObject({ page: z.coerce.number().int().min(1).max(100000).default(1) });

export function savedRouter(env: Env, auth: Auth | null, db?: Db) {
  const router = Router();
  router.use(authenticate(env, auth, db), requireRole("Customer"));
  if (!db) return router;
  const saved = collection(db, "savedPackages");
  const offers = collection(db, "packages");
  router.get("/", async (req, res) => {
    const { page } = parse(filters, req.query);
    const pageSize = 12;
    const scope = { customerId: activePrincipal(res).profile._id };
    const [rows, total] = await Promise.all([
      saved
        .find(scope)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      saved.countDocuments(scope),
    ]);
    const visible = rows.length
      ? await offers
          .aggregate<PublicOffer>([
            ...publicOffers({ _id: { $in: rows.map((row) => row.packageId) } }, { _id: 1 }),
            packageMediaLookup,
          ])
          .toArray()
      : [];
    const byId = new Map(visible.map((offer) => [String(offer._id), card(offer)]));
    res.json({
      data: rows.map((row) => ({
        packageId: row.packageId,
        offer: byId.get(String(row.packageId)) ?? null,
      })),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  });
  router.get("/:id", async (req, res) => {
    const key = {
      customerId: activePrincipal(res).profile._id,
      packageId: packageId(req.params.id),
    };
    res.json({ data: { saved: Boolean(await saved.findOne(key, { projection: { _id: 1 } })) } });
  });
  router.put("/:id", async (req, res) => {
    parse(emptyBody, req.body);
    const key = {
      customerId: activePrincipal(res).profile._id,
      packageId: packageId(req.params.id),
    };
    const visible = await offers
      .aggregate([...publicOffers({ _id: key.packageId }, { _id: 1 }), { $project: { _id: 1 } }])
      .next();
    if (!visible) throw new ApiError(404, "NOT_FOUND", "Package unavailable.");
    try {
      await saved.updateOne(key, { $setOnInsert: { createdAt: new Date() } }, { upsert: true });
    } catch (error) {
      if (!(
        error instanceof MongoServerError &&
        error.code === 11000 &&
        (await saved.findOne(key))
      ))
        throw error;
    }
    res.json({ data: { saved: true } });
  });
  router.delete("/:id", async (req, res) => {
    parse(emptyBody, req.body);
    await saved.deleteOne({
      customerId: activePrincipal(res).profile._id,
      packageId: packageId(req.params.id),
    });
    res.status(204).end();
  });
  return router;
}
