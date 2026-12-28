import { MongoServerError, type Db, type Document, type ObjectId } from "mongodb";
import { z } from "zod";

import {
  addReview,
  BookingError,
  localEventDay,
  createBooking as insertBooking,
  transitionBooking as changeBooking,
} from "../../db/bookings.js";
import {
  collection,
  type Booking,
  type Profile,
  type Snapshot,
  type Stage,
} from "../../db/models.js";
import { normalizeName } from "../../db/names.js";
import { ApiError } from "../../middleware/error-handler.js";
import type { BookingFilters } from "./booking.validation.js";

type Customer = { profileId: ObjectId; name: string };

type Context = {
  actorId: ObjectId;
  requestId: string;
};

const id = (value: ObjectId) => value.toHexString();
const optionalId = (value: ObjectId | null) => (value ? id(value) : null);
const instant = (value: Date | null) => (value ? value.toISOString() : null);

function snapshotView(value: Snapshot) {
  return {
    packageVersion: value.packageVersion,
    businessName: value.businessName,
    categoryId: id(value.categoryId),
    categoryName: value.categoryName,
    name: value.name,
    description: value.description,
    imageIds: value.imageIds.map(id),
    minGuests: value.minGuests,
    menu: value.menu.map((item) => ({
      id: id(item.itemId),
      name: item.name,
      description: item.description,
      foodCategory: item.foodCategory,
      imageId: optionalId(item.imageId),
    })),
    additionalInfo: value.additionalInfo,
    unitPriceMinor: Number(value.unitPriceMinor),
    currency: value.currency,
    totalMinor: Number(value.totalMinor),
  };
}

// Actions and payability are recomputed from stored state on every read. The
// browser never decides what an owner may do next.
function canPay(booking: Booking) {
  return (
    ["Awaiting Payment", "Confirmed", "Completed"].includes(booking.bookingStatus) &&
    (booking.paymentStatus === "Pending" || booking.paymentStatus === "Failed") &&
    !booking.activeAttemptId &&
    !booking.settledAttemptId &&
    !booking.reconciliationRequired
  );
}

function actions(booking: Booking) {
  const result: string[] = [];
  if (booking.bookingStatus === "Pending") result.push("cancel");
  if (
    booking.bookingStatus === "Awaiting Payment" &&
    (booking.paymentStatus === "Pending" || booking.paymentStatus === "Failed") &&
    !booking.activeAttemptId &&
    !booking.settledAttemptId &&
    !booking.reconciliationRequired
  )
    result.push("cancel");
  if (canPay(booking)) result.push("checkout", "retry");
  if (booking.bookingStatus === "Completed" && booking.paymentStatus === "Paid") {
    result.push("review");
  }
  return result;
}

export function bookingView(booking: Booking) {
  return {
    id: id(booking._id),
    reference: booking.reference,
    version: booking.version,
    createdAt: booking.createdAt.toISOString(),
    updatedAt: booking.updatedAt.toISOString(),
    customerId: id(booking.customerId),
    customerName: booking.customerName,
    managerId: id(booking.managerId),
    businessId: id(booking.businessId),
    packageId: id(booking.packageId),
    eventType: booking.eventType,
    eventDate: booking.eventDate,
    timeZone: booking.timeZone,
    guestCount: booking.guestCount,
    venue: booking.venue,
    contact: booking.contact,
    specialRequirements: booking.specialRequirements,
    snapshot: snapshotView(booking.snapshot),
    bookingStatus: booking.bookingStatus,
    history: booking.history.map((entry) => ({
      actorId: id(entry.actorId),
      from: entry.from,
      to: entry.to,
      at: entry.at.toISOString(),
    })),
    completedAt: instant(booking.completedAt),
    paymentStatus: booking.paymentStatus,
    activeAttemptId: optionalId(booking.activeAttemptId),
    settledAttemptId: optionalId(booking.settledAttemptId),
    paidAt: instant(booking.paidAt),
    refundedAt: instant(booking.refundedAt),
    reconciliationRequired: booking.reconciliationRequired,
    canPay: canPay(booking),
    actions: actions(booking),
  };
}

const conflictCodes = new Set([
  "OFFER_CHANGED",
  "PACKAGE_UNAVAILABLE",
  "IDEMPOTENCY_CONFLICT",
  "BOOKING_CONFLICT",
  "INVALID_TRANSITION",
  "REVIEW_INELIGIBLE",
]);

function domainError(error: unknown): never {
  if (error instanceof ApiError || error instanceof z.ZodError) throw error;
  if (error instanceof BookingError) {
    if (error.code === "BOOKING_NOT_FOUND")
      throw new ApiError(404, error.code, "Booking not found.");
    if (error.code === "STALE_VERSION") throw new ApiError(412, error.code, error.message);
    const status = conflictCodes.has(error.code) ? 409 : 422;
    throw new ApiError(status, error.code, error.message, error.fields);
  }
  // Repository authorization and transaction rollback failures are expected
  // races, not server faults: the current state wins and no write survives.
  if (error instanceof Error && /^Inactive or unauthorized profile\.$/.test(error.message)) {
    throw new ApiError(403, "FORBIDDEN", "You do not have permission for this operation.");
  }
  if (error instanceof MongoServerError && error.code === 11000) {
    throw new ApiError(409, "REVIEW_EXISTS", "You have already reviewed this booking.");
  }
  throw error;
}

async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    domainError(error);
  }
}

export function submit(db: Db, customer: Customer, key: string, input: unknown, context: Context) {
  return call(async () =>
    bookingView(await insertBooking(db, customer, key, input, context.requestId)),
  );
}

export function transition(
  db: Db,
  context: Context,
  bookingId: ObjectId,
  version: number,
  to: Exclude<Stage, "Pending">,
) {
  return call(async () =>
    bookingView(
      await changeBooking(db, context.actorId, bookingId, version, to, context.requestId),
    ),
  );
}

export function addBookingReview(
  db: Db,
  customerId: ObjectId,
  bookingId: ObjectId,
  input: unknown,
) {
  return call(async () => {
    await addReview(db, customerId, bookingId, input);
    return { bookingId: id(bookingId) };
  });
}

// The same scope drives reads, counts and detail pages. A foreign ID is opaque
// 404, never a clue about another customer's booking.
export function scope(profile: Profile): Document {
  if (profile.role === "Customer") return { customerId: profile._id };
  if (profile.role === "Manager") return { managerId: profile._id };
  return {};
}

export async function find(db: Db, profile: Profile, bookingId: ObjectId) {
  const booking = await collection(db, "bookings").findOne({ ...scope(profile), _id: bookingId });
  if (!booking) throw new ApiError(404, "NOT_FOUND", "Booking not found.");
  const view = bookingView(booking);
  if (profile.role !== "Customer") return view;
  const review = await collection(db, "reviews").findOne(
    { bookingId: booking._id, customerId: profile._id },
    { projection: { _id: 1 } },
  );
  return { ...view, reviewSubmitted: Boolean(review) };
}

function escaped(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function list(db: Db, profile: Profile, filters: BookingFilters) {
  const query: Document = { ...scope(profile) };
  if (filters.eventDate) query.eventDate = filters.eventDate;
  if (filters.bookingStatus) query.bookingStatus = filters.bookingStatus;
  if (filters.paymentStatus) query.paymentStatus = filters.paymentStatus;
  if (filters.view && profile.role !== "Manager")
    throw new ApiError(403, "FORBIDDEN", "This view is for catering managers.");
  if (filters.awaitingPayment) {
    const outstanding = ["Pending", "Failed"];
    const payableStatuses =
      filters.view === "requests"
        ? ["Awaiting Payment", "Confirmed"]
        : filters.view === "events"
          ? ["Confirmed", "Completed"]
          : ["Awaiting Payment", "Confirmed", "Completed"];
    if (
      (filters.bookingStatus && !payableStatuses.includes(filters.bookingStatus)) ||
      (filters.paymentStatus && !outstanding.includes(filters.paymentStatus))
    )
      throw new ApiError(422, "INVALID_FILTERS", "Choose accepted bookings with unpaid balances.");
    query.bookingStatus = filters.bookingStatus ?? { $in: payableStatuses };
    query.paymentStatus = filters.paymentStatus ?? { $in: outstanding };
  } else if (filters.view === "requests") {
    const requests = ["Pending", "Awaiting Payment", "Confirmed", "Rejected", "Cancelled"];
    if (filters.bookingStatus && !requests.includes(filters.bookingStatus))
      throw new ApiError(422, "INVALID_FILTERS", "Choose a request status.");
    query.bookingStatus = filters.bookingStatus ?? { $in: requests };
  } else if (filters.view === "events") {
    const events = ["Confirmed", "Preparation", "In Progress", "Completed"];
    if (filters.bookingStatus && !events.includes(filters.bookingStatus))
      throw new ApiError(422, "INVALID_FILTERS", "Choose an event status.");
    query.bookingStatus = filters.bookingStatus ?? { $in: events };
  }
  if (filters.view === "calendar") {
    if (
      !filters.from ||
      !filters.to ||
      filters.from > filters.to ||
      Date.parse(filters.to) - Date.parse(filters.from) > 31 * 86400000 ||
      filters.eventDate ||
      filters.bookingStatus ||
      filters.paymentStatus ||
      filters.awaitingPayment
    )
      throw new ApiError(422, "INVALID_FILTERS", "Choose one calendar month.");
    query.eventDate = {
      $gte: filters.from < localEventDay() ? localEventDay() : filters.from,
      $lte: filters.to,
    };
    query.bookingStatus = "Confirmed";
  } else if (filters.from || filters.to)
    throw new ApiError(422, "INVALID_FILTERS", "Date ranges require the calendar view.");
  if (filters.search) {
    const pattern = escaped(filters.search);
    query.$or = [
      { reference: { $regex: pattern, $options: "i" } },
      { "snapshot.name": { $regex: pattern, $options: "i" } },
      { eventType: { $regex: pattern, $options: "i" } },
      ...(profile.role !== "Customer"
        ? [{ normalizedCustomerName: { $regex: escaped(normalizeName(filters.search)) } }]
        : []),
    ];
  }

  const bookings = collection(db, "bookings");
  const [data, total] = await Promise.all([
    bookings
      .find(query)
      .sort(filters.view === "calendar" ? { eventDate: 1, _id: 1 } : { createdAt: -1, _id: -1 })
      .skip((filters.page - 1) * filters.pageSize)
      .limit(filters.pageSize)
      .toArray(),
    bookings.countDocuments(query),
  ]);
  return {
    data: data.map(bookingView),
    meta: {
      page: filters.page,
      pageSize: filters.pageSize,
      total,
      totalPages: Math.ceil(total / filters.pageSize),
    },
  };
}

export type BookingResult = ReturnType<typeof bookingView>;
