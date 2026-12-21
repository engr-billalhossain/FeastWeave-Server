import { Router } from "express";
import type { Db, Document, ObjectId } from "mongodb";

import { collection, type CateringPackage, type Media } from "../../db/models.js";
import { published } from "../../db/schema.js";
import { ApiError } from "../../middleware/error-handler.js";
import { packageFilter } from "../packages/package.repository.js";
import { publicSearch } from "../packages/package.validation.js";
import { publicImageUrl } from "./media.js";
import { objectId } from "./validation.js";

function database(db?: Db) {
  if (!db) throw new ApiError(503, "NOT_READY", "Catalogue unavailable.");
  return db;
}

// Keep visibility identical for search, featured cards, totals and direct links.
export function publicOffers(filter: Document, sort: Document) {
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

export const packageMediaLookup = {
  $lookup: {
    from: "media",
    localField: "imageIds",
    foreignField: "_id",
    as: "photos",
  },
};

export type PublicOffer = CateringPackage & {
  category: { name: string };
  business: { name: string; description: string };
  photos: Media[];
};

export function packagePhotoUrl(offer: PublicOffer, imageId: ObjectId | null) {
  const photo = offer.photos.find(
    (item) => item._id.equals(imageId) && item.ownerId.equals(offer.managerId),
  );
  return publicImageUrl(photo?.url);
}

export function card(offer: PublicOffer) {
  return {
    id: offer._id,
    name: offer.name,
    summary: offer.description,
    category: { id: offer.categoryId, name: offer.category.name },
    cover: packagePhotoUrl(offer, offer.imageIds[0] ?? null),
    minGuests: offer.minGuests,
    unitPriceMinor: Number(offer.unitPriceMinor),
    currency: offer.currency,
  };
}

export function catalogueRouter(db?: Db) {
  const router = Router();

  router.get("/packages", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const query = publicSearch.safeParse(req.query);
    if (!query.success) throw new ApiError(422, "INVALID_FILTERS", "Invalid package filters.");
    const { minPriceMinor, maxPriceMinor, page, pageSize, sort } = query.data;
    const filter = packageFilter(query.data);
    if (minPriceMinor !== undefined || maxPriceMinor !== undefined) {
      filter.unitPriceMinor = {
        ...(minPriceMinor !== undefined && { $gte: BigInt(minPriceMinor) }),
        ...(maxPriceMinor !== undefined && { $lte: BigInt(maxPriceMinor) }),
      };
    }
    // Reverse both fields so the same price index serves either direction.
    const direction = sort === "priceDesc" ? -1 : 1;
    const order = sort ? { unitPriceMinor: direction, _id: direction } : { updatedAt: -1, _id: -1 };
    const results = await collection(database(db), "packages")
      .aggregate<{ offers: PublicOffer[]; counts: { total: number }[] }>([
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
            offers: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }, packageMediaLookup],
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
    res.set("Cache-Control", "no-store");
    const result = objectId.safeParse(req.params.id);
    const missing = new ApiError(404, "NOT_FOUND", "Package unavailable.");
    if (!result.success) throw missing;
    const offer = await collection(database(db), "packages")
      .aggregate<PublicOffer>([
        ...publicOffers({ _id: result.data }, { _id: 1 }),
        { $set: { photoIds: { $concatArrays: ["$imageIds", "$menu.imageId"] } } },
        { $lookup: { ...packageMediaLookup.$lookup, localField: "photoIds" } },
      ])
      .next();
    if (!offer) throw missing;
    res.json({
      data: {
        ...card(offer),
        version: offer.version,
        available: offer.available,
        business: { name: offer.business.name, description: offer.business.description },
        images: offer.imageIds.map((item) => packagePhotoUrl(offer, item)).filter(Boolean),
        menu: offer.menu.map(({ itemId, name, description, foodCategory, imageId }) => ({
          id: itemId,
          name,
          description,
          foodCategory,
          image: packagePhotoUrl(offer, imageId),
        })),
        additionalInfo: offer.additionalInfo,
      },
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
