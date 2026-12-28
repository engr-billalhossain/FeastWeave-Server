import { createHash } from "node:crypto";
import { MongoServerError, ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { supportsCheckout } from "./amount.js";
import { recordActivity, requireProfile } from "./activity.js";
import { atomic } from "./connection.js";
import {
  collection,
  type Booking,
  type Business,
  type Category,
  type CateringPackage,
  type EventDetails,
  type Snapshot,
  type Stage,
} from "./models.js";
import { normalizeName } from "./names.js";
import { published } from "./schema.js";

export const idempotencyKey = z.string().trim().min(1).max(128);
const eventSchema = z.strictObject({
  packageId: z
    .string()
    .regex(/^[0-9a-fA-F]{24}$/)
    .toLowerCase(),
  packageVersion: z.int().positive(),
  eventType: z.string().trim().min(1).max(100),
  eventDate: z.iso.date(),
  guestCount: z.int().min(1).max(2147483647),
  venue: z.string().trim().min(1).max(500),
  contact: z
    .string()
    .trim()
    .regex(/^\+?[0-9][0-9 ()-]{5,30}[0-9]$/),
  specialRequirements: z.string().trim().max(2000).default(""),
});

const localDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Dhaka",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// Domain failures carry a stable code so the HTTP layer never parses messages.
export class BookingError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
  }
}

// BDT dates are local days. Compare YYYY-MM-DD strings instead of instants so
// an event near midnight is never shifted by UTC.
export function localEventDay(now = new Date()) {
  return localDay.format(now);
}

export function snapshot(
  offer: CateringPackage,
  business: Business,
  category: Category,
  guests: number,
): Snapshot {
  if (
    !business.authorized ||
    !category.active ||
    !offer.businessId.equals(business._id) ||
    !offer.managerId.equals(business.managerId) ||
    !offer.categoryId.equals(category._id) ||
    offer.archivedAt ||
    !offer.available ||
    offer.visibility !== "Public" ||
    offer.moderation !== "Allowed"
  ) {
    throw new BookingError("PACKAGE_UNAVAILABLE", "Offer unavailable.");
  }
  if (!Number.isSafeInteger(guests) || guests < offer.minGuests || guests < 1) {
    throw new BookingError("GUEST_MINIMUM", "Check the guest count for this package.", {
      guestCount: ["Enter " + offer.minGuests + " or more guests."],
    });
  }
  const totalMinor = offer.unitPriceMinor * BigInt(guests);
  if (totalMinor < 1n || totalMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new BookingError("BOOKING_TOTAL_INVALID", "The booking total is too large.");
  }
  if (!supportsCheckout(totalMinor)) {
    throw new BookingError(
      "BOOKING_TOTAL_INVALID",
      "Booking totals must be between BDT 10 and BDT 500,000.",
      {
        guestCount: ["Choose a guest count that keeps the total between BDT 10 and BDT 500,000."],
      },
    );
  }
  // Copy only accepted terms. A package document is never a booking update payload.
  return {
    packageVersion: offer.version,
    businessName: business.name,
    categoryId: category._id,
    categoryName: category.name,
    name: offer.name,
    description: offer.description,
    imageIds: [...offer.imageIds],
    minGuests: offer.minGuests,
    menu: offer.menu.map((item) => ({ ...item })),
    additionalInfo: offer.additionalInfo,
    unitPriceMinor: offer.unitPriceMinor,
    currency: offer.currency,
    totalMinor,
  };
}

export function buildBooking(
  _id: ObjectId,
  customer: { profileId: ObjectId; name: string },
  offer: CateringPackage,
  business: Business,
  category: Category,
  event: EventDetails,
  creationKey: string,
  digest: string,
  now: Date,
): Booking {
  return {
    _id,
    reference: "FW-" + _id.toHexString().toUpperCase(),
    creationKey,
    digest,
    customerId: customer.profileId,
    customerName: customer.name,
    normalizedCustomerName: normalizeName(customer.name),
    managerId: offer.managerId,
    businessId: business._id,
    packageId: offer._id,
    ...event,
    timeZone: "Asia/Dhaka",
    snapshot: snapshot(offer, business, category, event.guestCount),
    bookingStatus: "Pending",
    paymentStatus: "Pending",
    completedAt: null,
    history: [{ actorId: customer.profileId, from: null, to: "Pending", at: now }],
    activeAttemptId: null,
    settledAttemptId: null,
    paidAt: null,
    refundedAt: null,
    reconciliationRequired: false,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function replay(existing: Booking, digest: string) {
  if (existing.digest !== digest) {
    throw new BookingError(
      "IDEMPOTENCY_CONFLICT",
      "This request key was already used with different details. Review and try again.",
    );
  }
  return existing;
}

// customer is resolved from the authenticated principal, separately from the untrusted event.
export async function createBooking(
  db: Db,
  customer: { profileId: ObjectId; name: string },
  key: string,
  input: unknown,
  requestId: string,
) {
  const body = eventSchema.parse(input);
  const { packageId, packageVersion, ...event } = body;
  const digest = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const identity = { customerId: customer.profileId, creationKey: idempotencyKey.parse(key) };
  const bookings = collection(db, "bookings");
  const _id = new ObjectId();
  try {
    return await atomic(db, async (session) => {
      await requireProfile(db, session, customer.profileId, "Customer");
      const existing = await bookings.findOne(identity, { session });
      if (existing) return replay(existing, digest);
      const now = new Date();
      if (event.eventDate <= localEventDay(now)) {
        throw new BookingError("INVALID_EVENT_DATE", "Choose a date after today.", {
          eventDate: ["Choose a date after today in Dhaka."],
        });
      }

      // A real write fences concurrent catalogue edits without changing the advertised version.
      const offer = await collection(db, "packages").findOneAndUpdate(
        { _id: new ObjectId(packageId), version: packageVersion, ...published },
        { $set: { lastBookingId: _id } },
        { session, returnDocument: "after" },
      );
      if (!offer) {
        throw new BookingError("OFFER_CHANGED", "Offer unavailable or changed.");
      }
      // Fence concurrent promotion/deactivation so an access change cannot
      // leave a just-created booking without its customer or manager.
      const parties = await collection(db, "profiles").updateMany(
        {
          active: true,
          $or: [
            { _id: customer.profileId, role: "Customer" },
            { _id: offer.managerId, role: "Manager" },
          ],
        },
        { $set: { lastBookingId: _id } },
        { session },
      );
      if (parties.matchedCount !== 2)
        throw new BookingError("PACKAGE_UNAVAILABLE", "Offer unavailable.");
      const business = await collection(db, "businesses").findOne(
        { _id: offer.businessId },
        { session },
      );
      const category = await collection(db, "categories").findOne(
        { _id: offer.categoryId },
        { session },
      );
      if (!business || !category) {
        throw new BookingError("PACKAGE_UNAVAILABLE", "Offer unavailable.");
      }
      const booking = buildBooking(
        _id,
        customer,
        offer,
        business,
        category,
        event,
        identity.creationKey,
        digest,
        now,
      );
      await bookings.insertOne(booking, { session });
      await recordActivity(db, session, booking, {
        actorId: customer.profileId,
        action: "Booking received",
        requestId,
      });
      return booking;
    });
  } catch (error) {
    // Distinct packages can race on the same customer/key without touching the same offer.
    if (error instanceof MongoServerError && error.code === 11000) {
      const winner = await bookings.findOne(identity);
      if (winner) return replay(winner, digest);
    }
    throw error;
  }
}

const previous: Record<Exclude<Stage, "Pending">, Stage> = {
  "Awaiting Payment": "Pending",
  Confirmed: "Awaiting Payment",
  Rejected: "Pending",
  Cancelled: "Pending",
  Preparation: "Confirmed",
  "In Progress": "Preparation",
  Completed: "In Progress",
};

export async function transitionBooking(
  db: Db,
  actorId: ObjectId,
  bookingId: ObjectId,
  version: number,
  to: keyof typeof previous,
  requestId: string,
) {
  if (!Object.hasOwn(previous, to)) {
    throw new BookingError("INVALID_TRANSITION", "That change is not allowed from this state.");
  }
  const cancel = to === "Cancelled";
  const fromStates: Stage[] = to === "Cancelled" ? ["Pending", "Awaiting Payment"] : [previous[to]];
  return atomic(db, async (session) => {
    await requireProfile(db, session, actorId, cancel ? "Customer" : "Manager");
    const at = new Date();
    let booking: Booking | null = null;
    for (const from of fromStates) {
      booking = await collection(db, "bookings").findOneAndUpdate(
        {
          _id: bookingId,
          version,
          bookingStatus: from,
          ...(cancel
            ? {
                customerId: actorId,
                paymentStatus: { $in: ["Pending", "Failed"] },
                activeAttemptId: null,
                settledAttemptId: null,
                reconciliationRequired: false,
              }
            : { managerId: actorId }),
          ...(to === "In Progress" ? { eventDate: { $lte: localEventDay(at) } } : {}),
        },
        {
          $set: {
            bookingStatus: to,
            updatedAt: at,
            ...(to === "Completed" ? { completedAt: at } : {}),
          },
          $push: { history: { actorId, from, to, at } },
          $inc: { version: 1 },
        },
        { session, returnDocument: "after" },
      );
      if (booking) break;
    }
    if (!booking) {
      const owned = await collection(db, "bookings").findOne(
        { _id: bookingId, ...(cancel ? { customerId: actorId } : { managerId: actorId }) },
        { session, projection: { _id: 1, version: 1, bookingStatus: 1 } },
      );
      if (!owned) throw new BookingError("BOOKING_NOT_FOUND", "Booking not found.");
      if (fromStates.includes(owned.bookingStatus) && owned.version !== version)
        throw new BookingError(
          "STALE_VERSION",
          "This booking changed. Reload it before trying again.",
        );
      throw new BookingError(
        "BOOKING_CONFLICT",
        "This booking changed. Reload it before trying again.",
      );
    }
    await recordActivity(db, session, booking, { actorId, action: "Booking " + to, requestId });
    return booking;
  });
}

const reviewSchema = z.strictObject({
  rating: z.int().min(1).max(5),
  feedback: z.string().trim().min(1).max(2000),
  publishConsent: z.boolean(),
});

export async function addReview(db: Db, customerId: ObjectId, bookingId: ObjectId, input: unknown) {
  const review = reviewSchema.parse(input);
  return atomic(db, async (session) => {
    await requireProfile(db, session, customerId, "Customer");
    const booking = await collection(db, "bookings").findOne(
      { _id: bookingId, customerId },
      { session, projection: { packageId: 1, bookingStatus: 1, paymentStatus: 1 } },
    );
    if (!booking) throw new BookingError("BOOKING_NOT_FOUND", "Booking ineligible for review.");
    if (booking.bookingStatus !== "Completed" || booking.paymentStatus !== "Paid") {
      throw new BookingError("REVIEW_INELIGIBLE", "Booking ineligible for review.");
    }
    return collection(db, "reviews").insertOne(
      {
        _id: new ObjectId(),
        bookingId,
        customerId,
        packageId: booking.packageId,
        ...review,
        published: false,
        createdAt: new Date(),
      },
      { session },
    );
  });
}
