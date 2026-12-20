import { ObjectId, type ClientSession, type Db, type Filter } from "mongodb";
import { collection, type CateringPackage } from "../../db/models.js";
import { normalizeName } from "../../db/names.js";
import type { ManagedSearch, PublicSearch } from "./package.validation.js";

export function packageFilter({ q, categoryId, featured }: PublicSearch | ManagedSearch) {
  const filter: Filter<CateringPackage> = {};
  if (categoryId) filter.categoryId = categoryId;
  if (featured !== undefined) filter.featured = featured;
  // Treat punctuation, MongoDB operators and regex metacharacters as literal text.
  if (q) {
    filter.$expr = {
      $gte: [{ $indexOfCP: ["$normalizedName", { $literal: normalizeName(q) }] }, 0],
    };
  }
  return filter;
}

// Resolve media only on the requested page. Preserve the stored order in the response.
const managedPhotos = [
  { $set: { photoIds: { $concatArrays: ["$imageIds", "$menu.imageId"] } } },
  {
    $lookup: {
      from: "media",
      localField: "photoIds",
      foreignField: "_id",
      as: "photos",
      pipeline: [{ $project: { url: 1, ownerId: 1 } }],
    },
  },
];
export type WithPhotos = CateringPackage & {
  photos: { _id: ObjectId; ownerId: ObjectId; url: string }[];
};

export function detail(db: Db, _id: ObjectId, managerId?: ObjectId) {
  return collection(db, "packages")
    .aggregate<WithPhotos>([
      { $match: { _id, archivedAt: null, ...(managerId && { managerId }) } },
      ...managedPhotos,
    ])
    .next();
}

export async function list(db: Db, query: ManagedSearch) {
  const { managerId, visibility, available, archived, page, pageSize } = query;
  const filter: Filter<CateringPackage> = {
    ...packageFilter(query),
    archivedAt: archived ? { $ne: null } : null,
  };
  if (managerId) filter.managerId = managerId;
  if (visibility) filter.visibility = visibility;
  if (available !== undefined) filter.available = available;
  return collection(db, "packages")
    .aggregate<{ offers: WithPhotos[]; counts: { total: number }[] }>([
      { $match: filter },
      { $sort: { updatedAt: -1, _id: -1 } },
      {
        $facet: {
          offers: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }, ...managedPhotos],
          counts: [{ $count: "total" }],
        },
      },
    ])
    .next();
}

export function find(
  db: Db,
  _id: ObjectId,
  managerId: ObjectId | undefined,
  session?: ClientSession,
) {
  return collection(db, "packages").findOne(
    { _id, archivedAt: null, ...(managerId && { managerId }) },
    { session },
  );
}

export function business(db: Db, session: ClientSession, managerId: ObjectId) {
  return collection(db, "businesses").findOne(
    { managerId, authorized: true },
    { session, projection: { _id: 1 } },
  );
}

export function activeCategory(db: Db, session: ClientSession, _id: ObjectId, assigning: boolean) {
  const categories = collection(db, "categories");
  const filter = { _id, active: true };
  const options = { session, projection: { _id: 1 } };
  if (!assigning) return categories.findOne(filter, options);

  // A real write conflicts with a simultaneous category deletion. Keep the
  // admin's content version unchanged, even when reassigning a former package.
  return categories.findOneAndUpdate(
    filter,
    { $set: { lastAssignmentId: new ObjectId() } },
    options,
  );
}

export function ownedImages(db: Db, session: ClientSession, ownerId: ObjectId, ids: ObjectId[]) {
  return collection(db, "media")
    .find({ ownerId, _id: { $in: ids } }, { session, projection: { url: 1, publicId: 1 } })
    .toArray();
}

export function insert(db: Db, session: ClientSession, offer: CateringPackage) {
  return collection(db, "packages").insertOne(offer, { session });
}

export function update(
  db: Db,
  session: ClientSession,
  current: CateringPackage,
  changes: Partial<CateringPackage>,
) {
  const { _id, businessId, managerId, version } = current;
  return collection(db, "packages").findOneAndUpdate(
    { _id, businessId, managerId, version, archivedAt: null },
    { $set: { ...changes, updatedAt: new Date() }, $inc: { version: 1 } },
    { session, returnDocument: "after" },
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
      resourceType: "package",
      action,
      outcome: "success",
      reason: null,
      createdAt: new Date(),
    },
    { session },
  );
}
