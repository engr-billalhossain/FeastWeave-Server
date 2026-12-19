import { ObjectId, type ClientSession, type Db } from "mongodb";
import { collection, type Category } from "../../db/models.js";

export type CategoryRow = Category & { imageUrl?: string };
export type AdminRow = CategoryRow & { packageCount: number };

const withImage = [
  {
    $lookup: {
      from: "media",
      localField: "imageId",
      foreignField: "_id",
      pipeline: [{ $project: { url: 1 } }],
      as: "images",
    },
  },
  { $set: { imageUrl: { $first: "$images.url" } } },
  { $unset: "images" },
];

// Hidden and blocked offers are still references until archived or reassigned.
const withUsage = [
  {
    $lookup: {
      from: "packages",
      localField: "_id",
      foreignField: "categoryId",
      pipeline: [{ $match: { archivedAt: null } }, { $count: "count" }],
      as: "usage",
    },
  },
  { $set: { packageCount: { $ifNull: [{ $first: "$usage.count" }, 0] } } },
  { $unset: "usage" },
];

export function listActive(db: Db) {
  return collection(db, "categories")
    .aggregate<CategoryRow>([{ $match: { active: true } }, { $sort: { _id: 1 } }, ...withImage])
    .toArray();
}

export function acceptedBookings(db: Db) {
  return collection(db, "bookings")
    .aggregate<{ _id: ObjectId; count: number }>([
      {
        $match: {
          bookingStatus: { $in: ["Confirmed", "Preparation", "In Progress", "Completed"] },
        },
      },
      { $group: { _id: "$snapshot.categoryId", count: { $sum: 1 } } },
    ])
    .toArray();
}

export function findActive(db: Db, key: string | ObjectId) {
  const filter = typeof key === "string" ? { slug: key } : { _id: key };
  return collection(db, "categories")
    .aggregate<CategoryRow>([{ $match: { ...filter, active: true } }, ...withImage])
    .next();
}

export function listAll(db: Db) {
  return collection(db, "categories")
    .aggregate<AdminRow>([{ $sort: { normalizedName: 1 } }, ...withImage, ...withUsage])
    .toArray();
}

export function findById(db: Db, _id: ObjectId, session?: ClientSession) {
  return collection(db, "categories")
    .aggregate<AdminRow>([{ $match: { _id } }, ...withImage, ...withUsage], { session })
    .next();
}

export function ownedImage(db: Db, session: ClientSession, _id: ObjectId, ownerId: ObjectId) {
  return collection(db, "media").findOne({ _id, ownerId }, { session });
}

export function insert(db: Db, session: ClientSession, category: Category) {
  return collection(db, "categories").insertOne(category, { session });
}

export function update(
  db: Db,
  session: ClientSession,
  current: Category,
  changes: Partial<Category>,
) {
  return collection(db, "categories").updateOne(
    { _id: current._id, version: current.version },
    { $set: { ...changes, updatedAt: new Date() }, $inc: { version: 1 } },
    { session },
  );
}

export function remove(db: Db, session: ClientSession, current: Category) {
  return collection(db, "categories").deleteOne(
    { _id: current._id, version: current.version },
    { session },
  );
}

export type AuditContext = { actorId: ObjectId; requestId: string };

export function audit(
  db: Db,
  session: ClientSession,
  context: AuditContext,
  resourceId: ObjectId,
  action: string,
) {
  return collection(db, "auditLogs").insertOne(
    {
      _id: new ObjectId(),
      ...context,
      resourceId,
      resourceType: "category",
      action,
      outcome: "success",
      reason: null,
      createdAt: new Date(),
    },
    { session },
  );
}
