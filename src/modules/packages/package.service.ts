import { ObjectId, type ClientSession, type Db } from "mongodb";
import { supportsCheckout } from "../../db/amount.js";
import { atomic } from "../../db/connection.js";
import type { CateringPackage, Profile } from "../../db/models.js";
import { normalizeName } from "../../db/names.js";
import { ApiError } from "../../middleware/error-handler.js";
import { attachmentUrl, publicImageUrl } from "../catalogue/media.js";
import * as repository from "./package.repository.js";
import type { AuditContext } from "./package.repository.js";
import type { ManagedSearch, PackageInput } from "./package.validation.js";

function managedView(offer: CateringPackage & Partial<Pick<repository.WithPhotos, "photos">>) {
  const photos = new Map(
    offer.photos
      ?.filter((photo) => photo.ownerId.equals(offer.managerId))
      .map((photo) => [String(photo._id), publicImageUrl(photo.url)]),
  );
  const photo = (id: ObjectId | null | undefined) => photos.get(String(id)) ?? null;
  return {
    id: offer._id,
    managerId: offer.managerId,
    businessId: offer.businessId,
    categoryId: offer.categoryId,
    name: offer.name,
    description: offer.description,
    imageIds: offer.imageIds,
    unitPriceMinor: Number(offer.unitPriceMinor),
    currency: offer.currency,
    minGuests: offer.minGuests,
    menu: offer.photos
      ? offer.menu.map((item) => ({ ...item, image: photo(item.imageId) }))
      : offer.menu,
    ...(offer.photos && {
      cover: photo(offer.imageIds[0]),
      images: offer.imageIds.map((id) => photo(id) ?? ""),
    }),
    additionalInfo: offer.additionalInfo,
    available: offer.available,
    visibility: offer.visibility,
    moderation: offer.moderation,
    featured: offer.featured,
    archivedAt: offer.archivedAt,
    version: offer.version,
    createdAt: offer.createdAt,
    updatedAt: offer.updatedAt,
  };
}

function missing() {
  return new ApiError(404, "NOT_FOUND", "Package not found.");
}

function stale() {
  return new ApiError(412, "STALE_VERSION", "This package changed. Reload it and try again.");
}

export async function list(db: Db, profile: Profile, query: ManagedSearch) {
  if (profile.role !== "Admin" && query.managerId) {
    throw new ApiError(422, "INVALID_FILTERS", "Managers cannot select another account.");
  }
  const managerId = profile.role === "Admin" ? query.managerId : profile._id;
  const result = await repository.list(db, { ...query, managerId });
  const { page, pageSize } = query;
  const total = result?.counts[0]?.total ?? 0;
  return {
    data: result?.offers.map(managedView) ?? [],
    meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}

export async function get(db: Db, profile: Profile, id: ObjectId) {
  const offer = await repository.detail(db, id, profile.role === "Admin" ? undefined : profile._id);
  if (!offer) throw missing();
  return managedView(offer);
}

// A replacement menu may retain each existing row once. New rows never accept client IDs.
function menuRows(items: PackageInput["menu"], previous: CateringPackage["menu"] = []) {
  const remaining = new Set(previous.map(({ itemId }) => itemId.toHexString()));
  return items.map((item) => {
    if (item.itemId && !remaining.delete(item.itemId.toHexString())) {
      throw new ApiError(422, "INVALID_MENU_ITEM", "Use each existing menu item ID at most once.");
    }
    return { ...item, itemId: item.itemId ?? new ObjectId() };
  });
}

async function validateOffer(
  db: Db,
  session: ClientSession,
  offer: CateringPackage,
  previousCategoryId?: ObjectId,
) {
  if (!supportsCheckout(offer.unitPriceMinor * BigInt(offer.minGuests))) {
    throw new ApiError(
      422,
      "INVALID_PRICE",
      "The minimum booking total must be between BDT 10 and BDT 500,000.",
    );
  }
  const assigning = !offer.categoryId.equals(previousCategoryId);
  if (!(await repository.activeCategory(db, session, offer.categoryId, assigning))) {
    throw new ApiError(422, "INVALID_CATEGORY", "Choose an active catering category.");
  }

  // A dish may share an image with the cover or another dish.
  const ids = new Map(offer.imageIds.map((id) => [id.toHexString(), id]));
  for (const { imageId } of offer.menu) {
    if (imageId) ids.set(imageId.toHexString(), imageId);
  }
  const images = await repository.ownedImages(db, session, offer.managerId, [...ids.values()]);
  if (images.length !== ids.size || images.some((image) => !attachmentUrl(image, "package"))) {
    throw new ApiError(422, "INVALID_IMAGE", "Choose available images you own.");
  }
}

async function authorizedBusiness(db: Db, session: ClientSession, managerId: ObjectId) {
  const business = await repository.business(db, session, managerId);
  if (!business) {
    throw new ApiError(403, "BUSINESS_UNAVAILABLE", "An authorized business is required.");
  }
  return business._id;
}

export function create(db: Db, context: AuditContext, input: PackageInput) {
  return atomic(db, async (session) => {
    const businessId = await authorizedBusiness(db, session, context.actorId);
    const now = new Date();
    const offer: CateringPackage = {
      ...input,
      _id: new ObjectId(),
      managerId: context.actorId,
      businessId,
      normalizedName: normalizeName(input.name),
      menu: menuRows(input.menu),
      currency: "BDT",
      moderation: "Allowed",
      featured: false,
      archivedAt: null,
      lastBookingId: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await validateOffer(db, session, offer);
    await repository.insert(db, session, offer);
    await repository.audit(db, session, context, offer._id, "Package created");
    return managedView(offer);
  });
}

async function currentOffer(
  db: Db,
  session: ClientSession,
  managerId: ObjectId,
  id: ObjectId,
  version: number,
) {
  const current = await repository.find(db, id, managerId, session);
  if (!current) throw missing();
  const businessId = await authorizedBusiness(db, session, managerId);
  if (!current.businessId.equals(businessId)) throw missing();
  if (current.version !== version) throw stale();
  return current;
}

export function update(
  db: Db,
  context: AuditContext,
  id: ObjectId,
  version: number,
  patch: Partial<PackageInput>,
) {
  return atomic(db, async (session) => {
    const current = await currentOffer(db, session, context.actorId, id, version);
    if (
      current.moderation === "Blocked" &&
      patch.visibility === "Public" &&
      current.visibility !== "Public"
    ) {
      throw new ApiError(
        409,
        "PACKAGE_BLOCKED",
        "An administrator must lift the block before publication.",
      );
    }
    const changes = {
      ...patch,
      normalizedName: normalizeName(patch.name ?? current.name),
      menu: patch.menu ? menuRows(patch.menu, current.menu) : current.menu,
    };
    await validateOffer(db, session, { ...current, ...changes }, current.categoryId);
    const saved = await repository.update(db, session, current, changes);
    if (!saved) throw stale();
    await repository.audit(db, session, context, id, "Package updated");
    return managedView(saved);
  });
}

export function archive(db: Db, context: AuditContext, id: ObjectId, version: number) {
  return atomic(db, async (session) => {
    const current = await currentOffer(db, session, context.actorId, id, version);
    const saved = await repository.update(db, session, current, {
      archivedAt: new Date(),
      available: false,
      visibility: "Hidden",
    });
    if (!saved) throw stale();
    await repository.audit(db, session, context, id, "Package archived");
  });
}
