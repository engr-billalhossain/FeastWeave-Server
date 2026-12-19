import { isDeepStrictEqual } from "node:util";
import type { Db, IndexDescription } from "mongodb";
import type { Collections } from "./models.js";
import { validators } from "./validators.js";

export const published = { visibility: "Public", moderation: "Allowed", archivedAt: null } as const;

const indexes: Record<keyof Collections, IndexDescription[]> = {
  profiles: [{ key: { userId: 1 }, unique: true }, { key: { role: 1, active: 1 } }],
  businesses: [{ key: { managerId: 1 }, unique: true }, { key: { authorized: 1, name: 1 } }],
  categories: [{ key: { normalizedName: 1 }, unique: true }, { key: { active: 1, name: 1 } }],
  media: [
    { key: { publicId: 1, version: 1 }, unique: true },
    { key: { ownerId: 1, createdAt: -1 } },
  ],
  packages: [
    { key: { businessId: 1, archivedAt: 1, updatedAt: -1, _id: -1 } },
    { key: { categoryId: 1, archivedAt: 1 } },
    { key: { categoryId: 1, unitPriceMinor: 1, _id: 1 }, partialFilterExpression: published },
    { key: { unitPriceMinor: 1, _id: 1 }, partialFilterExpression: published },
    { key: { normalizedName: 1 }, partialFilterExpression: published },
    { key: { featured: 1, updatedAt: -1, _id: -1 }, partialFilterExpression: published },
  ],
  bookings: [
    { key: { reference: 1 }, unique: true },
    { key: { customerId: 1, creationKey: 1 }, unique: true },
    { key: { customerId: 1, createdAt: -1, _id: -1 } },
    { key: { managerId: 1, createdAt: -1, _id: -1 } },
    { key: { managerId: 1, bookingStatus: 1, eventDate: 1, _id: 1 } },
    { key: { bookingStatus: 1, paymentStatus: 1, managerId: 1 } },
    { key: { packageId: 1, bookingStatus: 1 } },
    { key: { normalizedCustomerName: 1 } },
  ],
  transactions: [
    { key: { merchantTransactionId: 1 }, unique: true },
    { key: { bookingId: 1, idempotencyKey: 1 }, unique: true },
    {
      key: { provider: 1, environment: 1, providerReference: 1 },
      unique: true,
      partialFilterExpression: { providerReference: { $type: "string" } },
    },
    {
      name: "one_open_attempt",
      key: { bookingId: 1 },
      unique: true,
      partialFilterExpression: { open: true },
    },
    {
      name: "one_lifetime_settlement",
      key: { bookingId: 1 },
      unique: true,
      partialFilterExpression: { everSettled: true },
    },
    { key: { customerId: 1, createdAt: -1, _id: -1 } },
    { key: { managerId: 1, createdAt: -1, _id: -1 } },
    { key: { managerId: 1, verifiedAt: -1 }, partialFilterExpression: { everSettled: true } },
    { key: { phase: 1, nextCheckAt: 1 }, partialFilterExpression: { open: true } },
  ],
  reviews: [
    { key: { bookingId: 1 }, unique: true },
    { key: { published: 1, createdAt: -1, _id: -1 } },
    { key: { packageId: 1, published: 1, createdAt: -1 } },
  ],
  notifications: [
    { key: { recipientId: 1, eventKey: 1 }, unique: true },
    { key: { recipientId: 1, createdAt: -1, _id: -1 } },
    { key: { recipientId: 1, readAt: 1, createdAt: -1, _id: -1 } },
  ],
  auditLogs: [
    { key: { resourceType: 1, resourceId: 1, createdAt: -1 } },
    { key: { actorId: 1, createdAt: -1 } },
    { key: { requestId: 1 } },
  ],
};

const names = Object.keys(validators) as (keyof Collections)[];

// Only the setup command needs DDL privileges. Never enumerate and modify auth collections.
export async function setupDatabase(db: Db) {
  const existing = await db.listCollections({ name: { $in: names } }, { nameOnly: true }).toArray();
  for (const name of names) {
    const options = {
      validator: validators[name],
      validationLevel: "strict",
      validationAction: "error",
    };
    if (existing.some((entry) => entry.name === name)) {
      await db.command({ collMod: name, ...options });
    } else {
      await db.createCollection(name, options);
    }
    await db.collection(name).createIndexes(indexes[name]);
  }
  await checkDatabase(db);
}

export async function checkDatabase(db: Db) {
  const info = await db.listCollections({ name: { $in: names } }, { nameOnly: false }).toArray();
  for (const name of names) {
    const options = info.find((entry) => entry.name === name)?.options;
    if (
      options?.validationLevel !== "strict" ||
      options.validationAction !== "error" ||
      !isDeepStrictEqual(options.validator, validators[name])
    ) {
      throw new Error("Missing or outdated validator for " + name + ". Run npm run db:setup.");
    }
    const actual = await db.collection(name).listIndexes().toArray();
    for (const expected of indexes[name]) {
      const found = actual.some(
        (index) =>
          JSON.stringify(index.key) === JSON.stringify(expected.key) &&
          Boolean(index.unique) === Boolean(expected.unique) &&
          isDeepStrictEqual(index.partialFilterExpression, expected.partialFilterExpression),
      );
      if (!found) throw new Error("Missing index on " + name + ". Run npm run db:setup.");
    }
  }
}
