import { Router } from "express";
import { ObjectId, type Db, type Document } from "mongodb";
import { z } from "zod";

import { normalizeName } from "../../db/bookings.js";
import { collection, type CateringPackage, type Media } from "../../db/models.js";
import { published } from "../../db/schema.js";
import { ApiError } from "../../middleware/error-handler.js";

const id = z
  .string()
  .regex(/^[a-f\d]{24}$/i)
  .transform((value) => new ObjectId(value));
const integer = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative());
const search = z
  .strictObject({
    categoryId: id.optional(),
    featured: z.enum(["true", "false"]).optional(),
    q: z.string().trim().max(160).optional(),
    minPriceMinor: integer.optional(),
    maxPriceMinor: integer.optional(),
    sort: z.enum(["priceAsc", "priceDesc"]).optional(),
    page: integer.pipe(z.number().min(1).max(1_000_000)).default(1),
    pageSize: integer.pipe(z.number().min(1).max(50)).default(12),
  })
  .refine(
    ({ minPriceMinor, maxPriceMinor }) => (minPriceMinor ?? 0) <= (maxPriceMinor ?? Infinity),
  );

function database(db?: Db) {
  if (!db) throw new ApiError(503, "NOT_READY", "Catalogue unavailable.");
  return db;
}

// Keep visibility identical for search, featured cards, totals and direct links.
function publicOffers(filter: Document, sort: Document) {
  return [
    { $match: { ...published, ...filter } },
    { $sort: sort },
    { $lookup: { from: "profiles", localField: "managerId", foreignField: "_id", as: "manager" } },
    { $unwind: "$manager" },
    { $match: { "manager.role": "Manager", "manager.active": true } },
    {
      $lookup: {
        from: "businesses",
        localField: "businessId",
        foreignField: "_id",
        as: "business",
      },
    },
    { $unwind: "$business" },
    {
      $match: {
        "business.authorized": true,
        $expr: { $eq: ["$business.managerId", "$managerId"] },
      },
    },
    {
      $lookup: {
        from: "categories",
        localField: "categoryId",
        foreignField: "_id",
        as: "category",
      },
    },
    { $unwind: "$category" },
    { $match: { "category.active": true } },
  ];
}

const media = {
  $lookup: {
    from: "media",
    localField: "imageIds",
    foreignField: "_id",
    as: "photos",
  },
};

type Offer = CateringPackage & {
  category: { name: string };
  business: { name: string; description: string };
  photos: Media[];
};

function photoUrl(offer: Offer, imageId: ObjectId | null) {
  const photo = offer.photos.find(
    (item) => item._id.equals(imageId) && item.ownerId.equals(offer.managerId),
  );
  if (!photo || !URL.canParse(photo.url)) return null;
  const url = new URL(photo.url);
  if (
    url.protocol !== "https:" ||
    url.hostname.endsWith(".invalid") ||
    url.username ||
    url.password
  )
    return null;
  return url.href;
}

function card(offer: Offer) {
  return {
    id: offer._id,
    name: offer.name,
    summary: offer.description,
    category: { id: offer.categoryId, name: offer.category.name },
    cover: photoUrl(offer, offer.imageIds[0]!),
    minGuests: offer.minGuests,
    unitPriceMinor: Number(offer.unitPriceMinor),
    currency: offer.currency,
  };
}

export function catalogueRouter(db?: Db) {
  const router = Router();

  router.get("/packages", async (req, res) => {
    const query = search.safeParse(req.query);
    if (!query.success) throw new ApiError(422, "INVALID_FILTERS", "Invalid package filters.");
    const { categoryId, q, featured, minPriceMinor, maxPriceMinor, page, pageSize, sort } =
      query.data;
    const filter: Document = {};
    if (categoryId) filter.categoryId = categoryId;
    if (featured !== undefined) filter.featured = featured === "true";
    if (q)
      filter.$expr = {
        $gte: [{ $indexOfCP: ["$normalizedName", { $literal: normalizeName(q) }] }, 0],
      };
    if (minPriceMinor !== undefined || maxPriceMinor !== undefined) {
      filter.unitPriceMinor = {
        ...(minPriceMinor !== undefined && { $gte: BigInt(minPriceMinor) }),
        ...(maxPriceMinor !== undefined && { $lte: BigInt(maxPriceMinor) }),
      };
    }
    const order = sort
      ? { unitPriceMinor: sort === "priceAsc" ? 1 : -1, _id: 1 }
      : { updatedAt: -1, _id: -1 };
    const results = await collection(database(db), "packages")
      .aggregate<{ offers: Offer[]; counts: { total: number }[] }>([
        ...publicOffers(filter, order),
        {
          $project: {
            name: 1,
            description: 1,
            managerId: 1,
            categoryId: 1,
            "category.name": 1,
            imageIds: { $slice: ["$imageIds", 1] },
            minGuests: 1,
            unitPriceMinor: 1,
            currency: 1,
          },
        },
        {
          $facet: {
            offers: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }, media],
            counts: [{ $count: "total" }],
          },
        },
      ])
      .next();
    const total = results?.counts[0]?.total ?? 0;
    res.json({
      data: results?.offers.map(card) ?? [],
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  });

  router.get("/packages/:id", async (req, res) => {
    const result = id.safeParse(req.params.id);
    const missing = new ApiError(404, "NOT_FOUND", "Package unavailable.");
    if (!result.success) throw missing;
    const offer = await collection(database(db), "packages")
      .aggregate<Offer>([
        ...publicOffers({ _id: result.data }, { _id: 1 }),
        { $set: { photoIds: { $concatArrays: ["$imageIds", "$menu.imageId"] } } },
        { $lookup: { ...media.$lookup, localField: "photoIds" } },
      ])
      .next();
    if (!offer) throw missing;
    res.json({
      data: {
        ...card(offer),
        version: offer.version,
        business: { name: offer.business.name, description: offer.business.description },
        images: offer.imageIds.map((item) => photoUrl(offer, item)).filter(Boolean),
        menu: offer.menu.map(({ itemId, name, description, foodCategory, imageId }) => ({
          id: itemId,
          name,
          description,
          foodCategory,
          image: photoUrl(offer, imageId),
        })),
        additionalInfo: offer.additionalInfo,
      },
    });
  });

  router.get("/categories", async (_req, res) => {
    const source = database(db);
    // Rank by accepted bookings, without exposing the underlying records or counts.
    const [categories, counts] = await Promise.all([
      collection(source, "categories").find({ active: true }).sort({ _id: 1 }).toArray(),
      collection(source, "bookings")
        .aggregate<{ _id: ObjectId; count: number }>([
          {
            $match: {
              bookingStatus: { $in: ["Confirmed", "Preparation", "In Progress", "Completed"] },
            },
          },
          { $group: { _id: "$snapshot.categoryId", count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);
    const rank = new Map(counts.map(({ _id, count }) => [_id.toHexString(), count]));
    categories.sort(
      (a, b) => (rank.get(b._id.toHexString()) ?? 0) - (rank.get(a._id.toHexString()) ?? 0),
    );
    res.json({
      data: categories.map(({ _id, name, description, icon }) => ({
        id: _id,
        name,
        description,
        icon,
      })),
    });
  });

  router.get("/testimonials", async (_req, res) => {
    const reviews = await collection(database(db), "reviews")
      .aggregate([
        { $match: { published: true, publishConsent: true } },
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
            $expr: {
              $and: [
                { $eq: ["$booking.customerId", "$customerId"] },
                { $eq: ["$booking.packageId", "$packageId"] },
              ],
            },
          },
        },
        {
          $lookup: {
            from: "profiles",
            localField: "customerId",
            foreignField: "_id",
            as: "customer",
          },
        },
        { $unwind: "$customer" },
        { $match: { "customer.userId": { $not: /^dev:/ } } },
        { $limit: 3 },
        { $project: { _id: 0, id: "$_id", feedback: 1, rating: 1 } },
      ])
      .toArray();
    res.set("Cache-Control", "no-store").json({ data: reviews });
  });

  return router;
}
