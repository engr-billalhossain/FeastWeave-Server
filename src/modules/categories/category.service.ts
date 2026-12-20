import { MongoServerError, ObjectId, type ClientSession, type Db } from "mongodb";
import { atomic } from "../../db/connection.js";
import { normalizeName } from "../../db/names.js";
import { ApiError } from "../../middleware/error-handler.js";
import { attachmentUrl, publicImageUrl } from "../catalogue/media.js";
import * as repository from "./category.repository.js";
import type { AuditContext, AdminRow, CategoryRow } from "./category.repository.js";
import type { CategoryInput } from "./category.validation.js";

function publicView({ _id, name, slug, description, icon, imageUrl }: CategoryRow) {
  return { id: _id, name, slug, description, icon, image: publicImageUrl(imageUrl) };
}

function adminView(row: AdminRow) {
  const { active, imageId, version, packageCount, createdAt, updatedAt } = row;
  return { ...publicView(row), active, imageId, version, packageCount, createdAt, updatedAt };
}

function missing() {
  return new ApiError(404, "NOT_FOUND", "Category not found.");
}

function stale() {
  return new ApiError(412, "STALE_VERSION", "This category changed. Reload it and try again.");
}

export async function listPublic(db: Db) {
  const [categories, counts] = await Promise.all([
    repository.listActive(db),
    repository.acceptedBookings(db),
  ]);
  // A stable sort preserves ID order for ties. Booking counts stay private.
  const rank = new Map(counts.map(({ _id, count }) => [_id.toHexString(), count]));
  const score = (row: CategoryRow) => rank.get(row._id.toHexString()) ?? 0;
  return categories.sort((a, b) => score(b) - score(a)).map(publicView);
}

export async function getPublic(db: Db, key: string | ObjectId) {
  const row = await repository.findActive(db, key);
  if (!row) throw missing();
  return publicView(row);
}

export async function listAdmin(db: Db) {
  return (await repository.listAll(db)).map(adminView);
}

export async function getAdmin(db: Db, id: ObjectId, session?: ClientSession) {
  const row = await repository.findById(db, id, session);
  if (!row) throw missing();
  return adminView(row);
}

async function currentCategory(db: Db, session: ClientSession, id: ObjectId, version: number) {
  const row = await repository.findById(db, id, session);
  if (!row) throw missing();
  if (row.version !== version) throw stale();
  return row;
}

async function validateArtwork(
  db: Db,
  session: ClientSession,
  actorId: ObjectId,
  { icon, imageId }: Pick<CategoryRow, "icon" | "imageId">,
  previousImageId?: ObjectId | null,
) {
  if (!icon && !imageId) {
    throw new ApiError(422, "ARTWORK_REQUIRED", "Choose an icon or image for this category.");
  }
  if (imageId && !imageId.equals(previousImageId)) {
    const media = await repository.ownedImage(db, session, imageId, actorId);
    if (!attachmentUrl(media, "category")) {
      throw new ApiError(422, "INVALID_IMAGE", "Choose an available image you own.");
    }
  }
}

async function save<T>(db: Db, work: (session: ClientSession) => Promise<T>) {
  try {
    return await atomic(db, work);
  } catch (error) {
    // Unique indexes also cover concurrent writes and hidden categories.
    if (error instanceof MongoServerError && error.code === 11000) {
      throw new ApiError(
        409,
        "DUPLICATE_CATEGORY",
        "A category with this name or slug already exists.",
      );
    }
    throw error;
  }
}

export function create(db: Db, context: AuditContext, input: CategoryInput) {
  return save(db, async (session) => {
    await validateArtwork(db, session, context.actorId, input);
    const _id = new ObjectId();
    const now = new Date();
    await repository.insert(db, session, {
      ...input,
      _id,
      normalizedName: normalizeName(input.name),
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    await repository.audit(db, session, context, _id, "Category created");
    return getAdmin(db, _id, session);
  });
}

export function update(
  db: Db,
  context: AuditContext,
  id: ObjectId,
  version: number,
  patch: Partial<CategoryInput>,
) {
  return save(db, async (session) => {
    const row = await currentCategory(db, session, id, version);
    await validateArtwork(db, session, context.actorId, { ...row, ...patch }, row.imageId);
    const changes = { ...patch, normalizedName: normalizeName(patch.name ?? row.name) };
    const result = await repository.update(db, session, row, changes);
    if (!result.matchedCount) throw stale();
    await repository.audit(db, session, context, id, "Category updated");
    return getAdmin(db, id, session);
  });
}

export function remove(db: Db, context: AuditContext, id: ObjectId, version: number) {
  return atomic(db, async (session) => {
    const row = await currentCategory(db, session, id, version);
    if (row.packageCount) {
      throw new ApiError(
        409,
        "CATEGORY_IN_USE",
        "Reassign or archive the packages using this category first.",
      );
    }
    const result = await repository.remove(db, session, row);
    if (!result.deletedCount) throw stale();
    await repository.audit(db, session, context, id, "Category deleted");
  });
}
