import type { Document } from "mongodb";
import { payments, stages, type Collections, type Snapshot } from "./models.js";
import { slugPattern } from "./names.js";

const id = { bsonType: "objectId" };
const optionalId = { bsonType: ["objectId", "null"] };
const date = { bsonType: "date" };
const optionalDate = { bsonType: ["date", "null"] };
const bool = { bsonType: "bool" };
const positive = { bsonType: "int", minimum: 1 };
const money = { bsonType: "long", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const text = (maxLength = 160) => ({ bsonType: "string", pattern: "\\S", maxLength });
const optionalText = { ...text(), bsonType: ["null", "string"] };
const base = { _id: id, createdAt: date, updatedAt: date, version: positive };
const presentId = { $type: "objectId" };
const presentDate = { $type: "date" };

function object<T>(properties: Record<keyof T, Document>, optional: (keyof T)[] = []) {
  return {
    bsonType: "object",
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key as keyof T)),
    additionalProperties: false,
  };
}

const terms = {
  name: text(),
  description: text(3000),
  minGuests: positive,
  unitPriceMinor: money,
  currency: { enum: ["BDT"] },
  imageIds: { bsonType: "array", minItems: 1, maxItems: 12, uniqueItems: true, items: id },
  menu: {
    bsonType: "array",
    minItems: 1,
    maxItems: 100,
    items: object<Snapshot["menu"][number]>({
      itemId: id,
      name: text(),
      description: text(500),
      foodCategory: text(80),
      imageId: optionalId,
    }),
  },
  additionalInfo: { bsonType: "string", maxLength: 2000 },
};

const uniqueItems = (path: string) => ({
  $eq: [{ $size: path }, { $size: { $setUnion: [path + ".itemId", []] } }],
});

const bookingPayments = {
  $or: [
    { paymentStatus: "Pending", settledAttemptId: null, paidAt: null, refundedAt: null },
    {
      paymentStatus: "Failed",
      activeAttemptId: null,
      settledAttemptId: null,
      paidAt: null,
      refundedAt: null,
    },
    {
      paymentStatus: "Paid",
      activeAttemptId: null,
      settledAttemptId: presentId,
      paidAt: presentDate,
      refundedAt: null,
    },
    {
      paymentStatus: "Refunded",
      activeAttemptId: null,
      settledAttemptId: presentId,
      paidAt: presentDate,
      refundedAt: presentDate,
    },
  ],
};

const unsettled = { everSettled: false, providerReference: null, refundedAt: null };
const settled = {
  phase: "closed",
  open: false,
  everSettled: true,
  providerReference: { $type: "string" },
  verifiedAt: presentDate,
  nextCheckAt: null,
};

export const validators: Record<keyof Collections, Document> = {
  profiles: {
    $jsonSchema: object<Collections["profiles"]>(
      {
        ...base,
        userId: text(256),
        role: { enum: ["Customer", "Manager", "Admin"] },
        active: bool,
        authorizationVersion: positive,
        lastBookingId: id,
        phone: { bsonType: "string", maxLength: 32 },
        address: { bsonType: "string", maxLength: 500 },
      },
      ["phone", "address", "lastBookingId"],
    ),
  },
  businesses: {
    $jsonSchema: object<Collections["businesses"]>({
      ...base,
      managerId: id,
      name: text(),
      description: text(3000),
      phone: text(32),
      address: text(500),
      imageId: optionalId,
      authorized: bool,
      authorizedBy: id,
    }),
  },
  categories: {
    $jsonSchema: object<Collections["categories"]>(
      {
        ...base,
        name: text(),
        normalizedName: text(),
        slug: { ...text(), pattern: slugPattern.source },
        description: text(1000),
        icon: optionalText,
        imageId: optionalId,
        active: bool,
        lastAssignmentId: id,
      },
      ["lastAssignmentId"],
    ),
    $or: [{ icon: { $type: "string" } }, { imageId: presentId }],
  },
  media: {
    $jsonSchema: object<Collections["media"]>({
      _id: id,
      ownerId: id,
      publicId: text(256),
      version: positive,
      url: text(2048),
      createdAt: date,
    }),
  },
  packages: {
    $jsonSchema: object<Collections["packages"]>({
      ...base,
      ...terms,
      businessId: id,
      managerId: id,
      categoryId: id,
      normalizedName: text(),
      featured: bool,
      available: bool,
      visibility: { enum: ["Public", "Hidden"] },
      moderation: { enum: ["Allowed", "Blocked"] },
      archivedAt: optionalDate,
      lastBookingId: optionalId,
    }),
    $expr: uniqueItems("$menu"),
  },
  bookings: {
    $jsonSchema: object<Collections["bookings"]>({
      ...base,
      reference: text(64),
      creationKey: text(128),
      digest: { bsonType: "string", pattern: "^[a-f0-9]{64}$" },
      customerId: id,
      customerName: text(),
      normalizedCustomerName: text(),
      managerId: id,
      businessId: id,
      packageId: id,
      eventType: text(100),
      eventDate: { bsonType: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      timeZone: { enum: ["Asia/Dhaka"] },
      guestCount: positive,
      venue: text(500),
      contact: text(32),
      specialRequirements: { bsonType: "string", maxLength: 2000 },
      snapshot: object<Snapshot>({
        ...terms,
        packageVersion: positive,
        categoryId: id,
        categoryName: text(),
        businessName: text(),
        totalMinor: money,
      }),
      bookingStatus: { enum: stages },
      completedAt: optionalDate,
      history: {
        bsonType: "array",
        minItems: 1,
        maxItems: 6,
        items: object<Collections["bookings"]["history"][number]>({
          actorId: id,
          from: { enum: [null, ...stages] },
          to: { enum: stages },
          at: date,
        }),
      },
      paymentStatus: { enum: payments },
      activeAttemptId: optionalId,
      settledAttemptId: optionalId,
      paidAt: optionalDate,
      refundedAt: optionalDate,
      reconciliationRequired: bool,
    }),
    $and: [
      bookingPayments,
      {
        $or: [
          { bookingStatus: "Completed", completedAt: presentDate },
          {
            bookingStatus: { $in: ["Pending", "Rejected"] },
            completedAt: null,
            paymentStatus: "Pending",
            activeAttemptId: null,
          },
          {
            bookingStatus: "Cancelled",
            completedAt: null,
            paymentStatus: { $in: ["Pending", "Failed"] },
            activeAttemptId: null,
            settledAttemptId: null,
          },
          {
            bookingStatus: "Awaiting Payment",
            completedAt: null,
            paymentStatus: { $in: ["Pending", "Failed"] },
          },
          {
            bookingStatus: { $in: ["Confirmed", "Preparation", "In Progress"] },
            completedAt: null,
            paymentStatus: { $in: ["Pending", "Failed"] },
          },
          {
            bookingStatus: { $in: ["Confirmed", "Preparation", "In Progress"] },
            completedAt: null,
            paymentStatus: { $in: ["Paid", "Refunded"] },
            activeAttemptId: null,
          },
        ],
      },
    ],
    $expr: {
      $and: [
        uniqueItems("$snapshot.menu"),
        { $gte: ["$guestCount", "$snapshot.minGuests"] },
        {
          $eq: ["$snapshot.totalMinor", { $multiply: ["$guestCount", "$snapshot.unitPriceMinor"] }],
        },
        { $eq: ["$bookingStatus", { $arrayElemAt: ["$history.to", -1] }] },
        {
          $eq: [
            "$eventDate",
            {
              $dateToString: {
                format: "%Y-%m-%d",
                date: {
                  $dateFromString: { dateString: "$eventDate", format: "%Y-%m-%d", onError: null },
                },
              },
            },
          ],
        },
      ],
    },
  },
  transactions: {
    $jsonSchema: object<Collections["transactions"]>({
      ...base,
      bookingId: id,
      customerId: id,
      businessId: id,
      managerId: id,
      merchantTransactionId: text(64),
      provider: { enum: ["SSLCOMMERZ"] },
      environment: { enum: ["sandbox", "live"] },
      idempotencyKey: text(128),
      amountMinor: money,
      currency: terms.currency,
      status: { enum: payments },
      phase: { enum: ["reserved", "held", "closed"] },
      open: bool,
      everSettled: bool,
      providerReference: optionalText,
      checkoutUrl: { ...text(4096), bsonType: ["null", "string"] },
      method: optionalText,
      reason: optionalText,
      nextCheckAt: optionalDate,
      verifiedAt: optionalDate,
      refundedAt: optionalDate,
    }),
    $or: [
      {
        ...unsettled,
        status: "Pending",
        phase: { $in: ["reserved", "held"] },
        open: true,
        nextCheckAt: presentDate,
        verifiedAt: null,
      },
      {
        ...unsettled,
        status: "Failed",
        phase: "closed",
        open: false,
        reason: { $type: "string" },
        nextCheckAt: null,
        verifiedAt: presentDate,
      },
      { ...settled, status: "Paid", refundedAt: null },
      { ...settled, status: "Refunded", refundedAt: presentDate },
    ],
  },
  savedPackages: {
    $jsonSchema: object<Collections["savedPackages"]>({
      _id: id,
      customerId: id,
      packageId: id,
      createdAt: date,
    }),
  },
  reviews: {
    $jsonSchema: object<Collections["reviews"]>(
      {
        _id: id,
        bookingId: id,
        customerId: id,
        packageId: id,
        rating: { ...positive, maximum: 5 },
        feedback: text(2000),
        publishConsent: bool,
        published: bool,
        version: positive,
        createdAt: date,
      },
      ["version"],
    ),
    $or: [{ published: false }, { publishConsent: true }],
  },
  notifications: {
    $jsonSchema: object<Collections["notifications"]>({
      _id: id,
      recipientId: id,
      eventKey: text(),
      type: { enum: ["booking", "payment"] },
      bookingId: id,
      summary: text(500),
      createdAt: date,
      readAt: optionalDate,
    }),
  },
  auditLogs: {
    $jsonSchema: object<Collections["auditLogs"]>({
      _id: id,
      actorId: optionalId,
      action: text(),
      resourceType: text(),
      resourceId: id,
      requestId: text(),
      outcome: { enum: ["success", "conflict", "denied"] },
      reason: { ...text(2000), bsonType: ["null", "string"] },
      createdAt: date,
    }),
  },
  adminGuards: {
    $jsonSchema: object<Collections["adminGuards"]>({
      _id: id,
      version: positive,
    }),
  },
  bookingIssues: {
    $jsonSchema: object<Collections["bookingIssues"]>({
      ...base,
      bookingId: id,
      actorId: id,
      type: { enum: ["Customer report", "Suspicious activity"] },
      status: { enum: ["Open", "Investigating", "Resolved", "Dismissed"] },
      reason: text(1000),
      notes: { bsonType: "string", maxLength: 2000 },
      resolution: { ...text(1000), bsonType: ["null", "string"] },
      history: {
        bsonType: "array",
        minItems: 1,
        maxItems: 100,
        items: object<Collections["bookingIssues"]["history"][number]>({
          actorId: id,
          status: { enum: ["Open", "Investigating", "Resolved", "Dismissed"] },
          note: { bsonType: "string", maxLength: 2000 },
          at: date,
        }),
      },
    }),
  },
};
