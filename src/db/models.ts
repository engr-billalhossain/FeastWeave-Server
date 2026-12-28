import type { Db, ObjectId } from "mongodb";

export const stages = [
  "Pending",
  "Awaiting Payment",
  "Confirmed",
  "Preparation",
  "In Progress",
  "Completed",
  "Rejected",
  "Cancelled",
] as const;
export const payments = ["Pending", "Failed", "Paid", "Refunded"] as const;
export type Stage = (typeof stages)[number];
export type Payment = (typeof payments)[number];

type RecordBase = {
  _id: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  version: number;
};

export type Profile = RecordBase & {
  userId: string; // Opaque user.id from Better Auth, never the raw BSON _id.
  role: "Admin" | "Manager" | "Customer";
  active: boolean;
  authorizationVersion: number;
  lastBookingId?: ObjectId;
  phone?: string;
  address?: string;
};

export type Business = RecordBase & {
  managerId: ObjectId;
  name: string;
  description: string;
  phone: string;
  address: string;
  imageId: ObjectId | null;
  authorized: boolean;
  authorizedBy: ObjectId;
};

export type Category = RecordBase & {
  name: string;
  normalizedName: string;
  slug: string;
  description: string;
  icon: string | null;
  lastAssignmentId?: ObjectId;
  imageId: ObjectId | null;
  active: boolean;
};

export type Media = {
  _id: ObjectId;
  ownerId: ObjectId;
  publicId: string;
  version: number;
  url: string;
  createdAt: Date;
};

type MenuItem = Readonly<{
  itemId: ObjectId;
  name: string;
  description: string;
  foodCategory: string;
  imageId: ObjectId | null;
}>;

type Terms = {
  name: string;
  description: string;
  imageIds: readonly ObjectId[];
  minGuests: number;
  menu: readonly MenuItem[];
  additionalInfo: string;
  unitPriceMinor: bigint;
  currency: "BDT";
};

export type CateringPackage = RecordBase &
  Terms & {
    businessId: ObjectId;
    managerId: ObjectId;
    categoryId: ObjectId;
    normalizedName: string;
    featured: boolean;
    available: boolean;
    visibility: "Public" | "Hidden";
    moderation: "Allowed" | "Blocked";
    archivedAt: Date | null;
    lastBookingId: ObjectId | null;
  };

export type Snapshot = Readonly<
  Terms & {
    packageVersion: number;
    categoryId: ObjectId;
    categoryName: string;
    businessName: string;
    totalMinor: bigint;
  }
>;

export type EventDetails = {
  eventType: string;
  eventDate: string;
  guestCount: number;
  venue: string;
  contact: string;
  specialRequirements: string;
};

export type Booking = RecordBase &
  Readonly<
    EventDetails & {
      reference: string;
      creationKey: string;
      digest: string;
      customerId: ObjectId;
      customerName: string;
      normalizedCustomerName: string;
      managerId: ObjectId;
      businessId: ObjectId;
      packageId: ObjectId;
      timeZone: "Asia/Dhaka";
      snapshot: Snapshot;
    }
  > & {
    bookingStatus: Stage;
    history: { actorId: ObjectId; from: Stage | null; to: Stage; at: Date }[];
    completedAt: Date | null;
    paymentStatus: Payment;
    activeAttemptId: ObjectId | null;
    settledAttemptId: ObjectId | null;
    paidAt: Date | null;
    refundedAt: Date | null;
    reconciliationRequired: boolean;
  };

export type Transaction = RecordBase & {
  bookingId: ObjectId;
  customerId: ObjectId;
  managerId: ObjectId;
  businessId: ObjectId;
  merchantTransactionId: string;
  provider: "SSLCOMMERZ";
  environment: "sandbox" | "live";
  idempotencyKey: string;
  amountMinor: bigint;
  currency: "BDT";
  status: Payment;
  phase: "reserved" | "held" | "closed";
  open: boolean;
  everSettled: boolean;
  providerReference: string | null;
  checkoutUrl: string | null;
  method: string | null;
  reason: string | null;
  nextCheckAt: Date | null;
  verifiedAt: Date | null;
  refundedAt: Date | null;
};

export type Review = {
  version?: number;
  _id: ObjectId;
  bookingId: ObjectId;
  customerId: ObjectId;
  packageId: ObjectId;
  rating: number;
  feedback: string;
  publishConsent: boolean;
  published: boolean;
  createdAt: Date;
};

export type Notification = {
  _id: ObjectId;
  recipientId: ObjectId;
  eventKey: string;
  type: "booking" | "payment";
  bookingId: ObjectId;
  summary: string;
  createdAt: Date;
  readAt: Date | null;
};

export type AuditLog = {
  _id: ObjectId;
  actorId: ObjectId | null; // null identifies a service action
  action: string;
  resourceType: string;
  resourceId: ObjectId;
  requestId: string;
  outcome: "success" | "conflict" | "denied";
  reason: string | null;
  createdAt: Date;
};

export type AdminGuard = {
  _id: ObjectId;
  version: number;
};

export type BookingIssueStatus = "Open" | "Investigating" | "Resolved" | "Dismissed";

export type BookingIssue = RecordBase & {
  bookingId: ObjectId;
  actorId: ObjectId;
  type: "Customer report" | "Suspicious activity";
  status: BookingIssueStatus;
  reason: string;
  notes: string;
  resolution: string | null;
  history: {
    actorId: ObjectId;
    status: BookingIssueStatus;
    note: string;
    at: Date;
  }[];
};

export type Collections = {
  profiles: Profile;
  businesses: Business;
  categories: Category;
  media: Media;
  packages: CateringPackage;
  bookings: Booking;
  transactions: Transaction;
  savedPackages: { _id: ObjectId; customerId: ObjectId; packageId: ObjectId; createdAt: Date };
  reviews: Review;
  notifications: Notification;
  auditLogs: AuditLog;
  adminGuards: AdminGuard;
  bookingIssues: BookingIssue;
};

// Limit bigint deserialization to domain data. The adapter gets an unmodified Db.
export function collection<K extends keyof Collections>(db: Db, name: K) {
  return db.collection<Collections[K]>(name, { useBigInt64: true });
}
