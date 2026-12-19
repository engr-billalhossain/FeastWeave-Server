import { createHash } from "node:crypto";
import { ObjectId, type Db } from "mongodb";
import { buildBooking } from "./bookings.js";
import { atomic } from "./connection.js";
import type {
  Booking,
  Business,
  CateringPackage,
  Category,
  Collections,
  Profile,
  Stage,
  Transaction,
} from "./models.js";
import { categorySlug, normalizeName } from "./names.js";
import { buildAttempt } from "./payments.js";

export function assertSeedTarget(environment: string, name: string) {
  if (!["development", "test"].includes(environment) || !/_(dev|development|test)$/.test(name)) {
    throw new Error(
      "Seed requires development or test and a database ending in _dev, _development or _test.",
    );
  }
}

const hash = (key: string) =>
  createHash("sha256")
    .update("feastweave:t25:" + key)
    .digest("hex");
const id = (key: string) => new ObjectId(hash(key).slice(0, 24));
const start = new Date("2025-12-01T00:00:00Z");
const base = (key: string) => ({ _id: id(key), createdAt: start, updatedAt: start, version: 1 });

function business(manager: string, name: string): Business {
  return {
    ...base("business:" + manager),
    managerId: id(manager),
    name,
    description: "Sample catering business in Dhaka",
    address: "Example Avenue, Dhaka",
    phone: "+8801000000000",
    authorized: true,
    authorizedBy: id("A1"),
    imageId: null,
  };
}

function category(name: string, icon: string): Category {
  return {
    ...base(name),
    name,
    normalizedName: normalizeName(name),
    slug: categorySlug(name),
    description: name + " menus",
    icon,
    imageId: null,
    active: true,
  };
}

function offer(
  key: string,
  owner: Business,
  group: Category,
  name: string,
  unitPriceMinor: bigint,
  main: string,
  side: string,
): CateringPackage {
  return {
    ...base(key),
    businessId: owner._id,
    managerId: owner.managerId,
    categoryId: group._id,
    name,
    normalizedName: normalizeName(name),
    description: main + " served with " + side,
    imageIds: [id("cover:" + key)],
    unitPriceMinor,
    currency: "BDT",
    minGuests: 10,
    menu: [
      {
        itemId: id(key + ":main"),
        name: main,
        description: "One serving per guest",
        foodCategory: "Main",
        imageId: null,
      },
      {
        itemId: id(key + ":side"),
        name: side,
        description: "Served on the side",
        foodCategory: "Side",
        imageId: null,
      },
    ],
    additionalInfo: "Serving utensils included.",
    available: true,
    visibility: "Public",
    moderation: "Allowed",
    featured: key === "P1",
    archivedAt: null,
    lastBookingId: null,
  };
}

function progress(booking: Booking, target: Stage, event: number) {
  const path: Stage[] =
    target === "Rejected" ? ["Rejected"] : ["Confirmed", "Preparation", "In Progress", "Completed"];
  for (const to of path) {
    if (booking.bookingStatus === target) break;
    const at = new Date(event + booking.version * 60_000);
    booking.history.push({ actorId: booking.managerId, from: booking.bookingStatus, to, at });
    booking.bookingStatus = to;
    booking.version++;
    booking.updatedAt = at;
    if (to === "Completed") booking.completedAt = at;
  }
}

function payment(booking: Booking, status: "Paid" | "Failed" | "Refunded"): Transaction {
  const key = booking.reference + "-" + status;
  const createdAt = new Date(booking.updatedAt.getTime() + 60_000);
  const verifiedAt = new Date(createdAt.getTime() + 60_000);
  const refundedAt = status === "Refunded" ? new Date(verifiedAt.getTime() + 60_000) : null;
  const updatedAt = refundedAt ?? verifiedAt;
  const attempt = buildAttempt(id(key), booking, key, "sandbox", createdAt);
  const everSettled = status !== "Failed";
  if (everSettled) {
    booking.paidAt = verifiedAt;
    booking.settledAttemptId = attempt._id;
  }
  booking.refundedAt = refundedAt;
  booking.updatedAt = updatedAt;
  booking.version += refundedAt ? 3 : 2;
  booking.paymentStatus = status;
  return {
    ...attempt,
    status,
    phase: "closed",
    everSettled,
    open: false,
    nextCheckAt: null,
    providerReference: everSettled ? "demo-" + key : null,
    method: everSettled ? "sandbox" : null,
    reason: everSettled ? null : "failed",
    verifiedAt,
    refundedAt,
    updatedAt,
    version: refundedAt ? 3 : 2,
  };
}

// Fixed IDs and dates reproduce the reporting dataset in docs/delivery/test-plan.md (T25).
export async function seedDevelopment(db: Db, environment: string) {
  assertSeedTarget(environment, db.databaseName);
  return atomic(db, async (session) => {
    async function put<K extends keyof Collections>(name: K, doc: Collections[K]) {
      await db
        .collection(name)
        .updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true, session });
    }

    const roles: Record<string, Profile["role"]> = {
      A1: "Admin",
      M1: "Manager",
      M2: "Manager",
      C1: "Customer",
      C2: "Customer",
    };
    for (const [key, role] of Object.entries(roles)) {
      // No credentials or adapter records. These IDs represent test principals only.
      await put("profiles", {
        ...base(key),
        userId: "dev:" + key,
        role,
        active: true,
        authorizationVersion: 1,
      });
    }

    const m1 = business("M1", "Dhaka Table");
    const m2 = business("M2", "Garden Kitchen");
    const banquet = category("Banquet", "utensils");
    const lunch = category("Lunch", "soup");
    const p1 = offer(
      "P1",
      m1,
      banquet,
      "Wedding feast",
      50000n,
      "Kacchi biryani",
      "Cucumber salad",
    );
    const p2 = offer("P2", m1, lunch, "Office lunch", 25000n, "Chicken pulao", "Raita");
    const p3 = offer(
      "P3",
      m2,
      lunch,
      "Garden lunch",
      20000n,
      "Vegetable khichuri",
      "Tomato chutney",
    );
    for (const owner of [m1, m2]) await put("businesses", owner);
    for (const group of [banquet, lunch]) await put("categories", group);
    for (const pkg of [p1, p2, p3]) {
      const publicId = "demo/" + pkg._id.toHexString();
      await put("media", {
        _id: pkg.imageIds[0]!,
        ownerId: pkg.managerId,
        publicId,
        version: 1,
        url: "https://example.invalid/" + publicId + ".jpg",
        createdAt: start,
      });
      await put("packages", pkg);
    }

    const rows = [
      ["B1", "C1", p1, 100, "2026-01-10", "Completed", ["Failed", "Paid"]],
      ["B2", "C2", p1, 20, "2026-01-12", "Completed", []],
      ["B3", "C1", p1, 30, "2026-01-15", "Confirmed", []],
      ["B4", "C2", p2, 20, "2026-01-20", "Rejected", []],
      ["B5", "C1", p3, 40, "2026-02-10", "Completed", ["Refunded"]],
      ["B6", "C2", p3, 60, "2026-02-15", "Completed", ["Failed"]],
      ["B7", "C1", p3, 45, "2026-02-20", "Pending", []],
    ] as const;
    for (const [ref, customer, pkg, guestCount, eventDate, stage, outcomes] of rows) {
      const event = Date.parse(eventDate + "T12:00:00+06:00");
      const booking = buildBooking(
        id(ref),
        { profileId: id(customer), name: "Demo " + customer },
        pkg,
        pkg === p3 ? m2 : m1,
        pkg === p1 ? banquet : lunch,
        {
          eventType: "Reception",
          eventDate,
          guestCount,
          venue: "Sample Hall, Dhaka",
          contact: "+8801000000000",
          specialRequirements: "",
        },
        "demo-" + ref,
        hash(ref),
        new Date(event - 7 * 86400000),
      );
      progress(booking, stage, event);
      for (const status of outcomes) await put("transactions", payment(booking, status));
      await put("bookings", booking);
      await put("notifications", {
        _id: id("notice:" + ref),
        recipientId: booking.customerId,
        eventKey: "demo:" + ref,
        type: "booking",
        bookingId: booking._id,
        summary: "Booking " + ref + " received",
        createdAt: booking.createdAt,
        readAt: null,
      });
      await put("auditLogs", {
        _id: id("log:" + ref),
        actorId: null,
        action: "Seed booking",
        resourceType: "booking",
        resourceId: booking._id,
        requestId: "seed:" + ref,
        outcome: "success",
        reason: null,
        createdAt: booking.createdAt,
      });
      if (booking.paymentStatus === "Paid") {
        await put("reviews", {
          _id: id("review:" + ref),
          bookingId: booking._id,
          customerId: booking.customerId,
          packageId: pkg._id,
          rating: 5,
          feedback: "The menu arrived on time.",
          publishConsent: false,
          published: false,
          createdAt: new Date(booking.updatedAt.getTime() + 60000),
        });
      }
    }
  });
}
