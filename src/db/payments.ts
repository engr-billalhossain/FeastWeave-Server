import { MongoServerError, ObjectId, type Db } from "mongodb";
import { z } from "zod";
import { recordActivity, requireProfile } from "./activity.js";
import { idempotencyKey } from "./bookings.js";
import { atomic } from "./connection.js";
import { collection, type Booking, type Transaction } from "./models.js";

export function buildAttempt(
  _id: ObjectId,
  booking: Booking,
  key: string,
  environment: Transaction["environment"],
  now: Date,
): Transaction {
  return {
    _id,
    bookingId: booking._id,
    customerId: booking.customerId,
    managerId: booking.managerId,
    businessId: booking.businessId,
    merchantTransactionId: _id.toHexString(),
    provider: "SSLCOMMERZ",
    environment,
    idempotencyKey: key,
    amountMinor: booking.snapshot.totalMinor,
    currency: booking.snapshot.currency,
    status: "Pending",
    phase: "reserved",
    open: true,
    everSettled: false,
    providerReference: null,
    method: null,
    reason: null,
    verifiedAt: null,
    refundedAt: null,
    createdAt: now,
    updatedAt: now,
    nextCheckAt: new Date(now.getTime() + 300_000),
    version: 1,
  };
}

// Only a caller receiving created=true may initialize hosted checkout, after this commits.
export async function reservePayment(
  db: Db,
  customerId: ObjectId,
  bookingId: ObjectId,
  key: string,
  environment: Transaction["environment"],
  requestId: string,
) {
  const intent = { bookingId, idempotencyKey: idempotencyKey.parse(key) };
  const attemptId = new ObjectId();
  return atomic(db, async (session) => {
    await requireProfile(db, session, customerId, "Customer");
    const attempts = collection(db, "transactions");
    const existing = await attempts.findOne(intent, { session });
    if (existing) {
      if (!existing.customerId.equals(customerId) || existing.environment !== environment) {
        throw new Error("Checkout key conflict.");
      }
      return { created: false, attempt: existing };
    }

    // This write serializes different keys for the same booking, including across API instances.
    const now = new Date();
    const booking = await collection(db, "bookings").findOneAndUpdate(
      {
        _id: bookingId,
        customerId,
        bookingStatus: "Completed",
        paymentStatus: { $in: ["Pending", "Failed"] },
        activeAttemptId: null,
        settledAttemptId: null,
        reconciliationRequired: false,
      },
      {
        $set: { activeAttemptId: attemptId, paymentStatus: "Pending", updatedAt: now },
        $inc: { version: 1 },
      },
      { session, returnDocument: "after" },
    );
    if (!booking) throw new Error("Booking unavailable for checkout.");
    const attempt = buildAttempt(attemptId, booking, intent.idempotencyKey, environment, now);
    await attempts.insertOne(attempt, { session });
    await recordActivity(db, session, booking, {
      actorId: customerId,
      action: "Checkout reserved",
      requestId,
      attemptId,
    });
    return { created: true, attempt };
  });
}

const facts = z.object({
  merchantTransactionId: z.string().min(1),
  environment: z.enum(["sandbox", "live"]),
  amountMinor: z.bigint().positive(),
  currency: z.string(),
  risk: z.enum(["clear", "high"]),
});
const reference = z.string().trim().min(1).max(160);
const resultSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("Unknown") }),
  facts
    .extend({ status: z.literal("Failed"), reason: z.enum(["failed", "cancelled", "expired"]) })
    .strict(),
  facts
    .extend({ status: z.literal("Paid"), providerReference: reference, method: reference })
    .strict(),
  facts.extend({ status: z.literal("Refunded"), providerReference: reference }).strict(),
]);

export type PaymentResult = z.infer<typeof resultSchema>;

// Internal gateway boundary. Only independently verified facts may enter here, never a browser return.
export async function applyPaymentResult(
  db: Db,
  attemptId: ObjectId,
  evidence: PaymentResult,
  requestId: string,
) {
  const result = resultSchema.parse(evidence);
  const attempts = collection(db, "transactions");
  const bookings = collection(db, "bookings");

  function apply(duplicateReference: boolean) {
    return atomic(db, async (session) => {
      const attempt = await attempts.findOne({ _id: attemptId }, { session });
      if (!attempt) throw new Error("Unknown attempt.");
      const booking = await bookings.findOne(
        {
          _id: attempt.bookingId,
          customerId: attempt.customerId,
          managerId: attempt.managerId,
          businessId: attempt.businessId,
          bookingStatus: "Completed",
        },
        { session },
      );
      if (!booking) throw new Error("Attempt does not match a completed booking.");
      const now = new Date();
      const active = attempt.open && booking.activeAttemptId?.equals(attemptId);
      const settled = attempt.everSettled && booking.settledAttemptId?.equals(attemptId);

      const matches =
        result.status !== "Unknown" &&
        !duplicateReference &&
        result.risk === "clear" &&
        result.environment === attempt.environment &&
        result.merchantTransactionId === attempt.merchantTransactionId &&
        result.amountMinor === attempt.amountMinor &&
        result.amountMinor === booking.snapshot.totalMinor &&
        result.currency === attempt.currency &&
        result.currency === booking.snapshot.currency;

      if (matches) {
        if (
          result.status === "Failed" &&
          attempt.status === "Failed" &&
          result.reason === attempt.reason
        )
          return attempt;
        if (
          settled &&
          (result.status === "Paid" || result.status === "Refunded") &&
          result.providerReference === attempt.providerReference &&
          (result.status === "Paid" || attempt.status === "Refunded")
        )
          return attempt;
      }
      if (result.status === "Unknown" && !attempt.open) return attempt;

      const refund = result.status === "Refunded";
      const eligible = refund
        ? settled &&
          attempt.status === "Paid" &&
          result.providerReference === attempt.providerReference
        : active && !booking.settledAttemptId;
      const attemptFilter = { _id: attemptId, version: attempt.version };
      const bookingFilter = { _id: booking._id, version: booking.version };
      const options = { session, returnDocument: "after" as const };

      if (!matches || !eligible || booking.reconciliationRequired) {
        // An ambiguous open attempt stays reserved. A contradictory final result needs investigation.
        const reason = duplicateReference
          ? "Duplicate provider reference"
          : "Unresolved payment evidence";
        const held = active
          ? await attempts.findOneAndUpdate(
              attemptFilter,
              {
                $set: {
                  phase: "held",
                  updatedAt: now,
                  reason,
                  nextCheckAt: new Date(now.getTime() + 300_000),
                },
                $inc: { version: 1 },
              },
              options,
            )
          : attempt;
        const flagged = await bookings.findOneAndUpdate(
          bookingFilter,
          {
            $set: {
              updatedAt: now,
              reconciliationRequired:
                booking.reconciliationRequired || !active || duplicateReference,
            },
            $inc: { version: 1 },
          },
          options,
        );
        if (!flagged || !held) throw new Error("Payment state conflict.");
        await recordActivity(db, session, flagged, {
          actorId: null,
          attemptId,
          action: "Payment held",
          conflict: reason,
          requestId,
        });
        return held;
      }

      const status = result.status;
      const updated = await attempts.findOneAndUpdate(
        attemptFilter,
        {
          $set: {
            status,
            phase: "closed",
            open: false,
            everSettled: status !== "Failed",
            nextCheckAt: null,
            updatedAt: now,
            reason: status === "Failed" ? result.reason : null,
            ...(refund ? { refundedAt: now } : { verifiedAt: now }),
            ...(status === "Paid"
              ? { providerReference: result.providerReference, method: result.method }
              : {}),
          },
          $inc: { version: 1 },
        },
        options,
      );
      const summary = await bookings.findOneAndUpdate(
        {
          ...bookingFilter,
          ...(refund ? { settledAttemptId: attemptId } : { activeAttemptId: attemptId }),
        },
        {
          $set: {
            paymentStatus: status,
            activeAttemptId: null,
            updatedAt: now,
            ...(status === "Paid" ? { settledAttemptId: attemptId, paidAt: now } : {}),
            ...(refund ? { refundedAt: now } : {}),
          },
          $inc: { version: 1 },
        },
        options,
      );
      if (!updated || !summary) throw new Error("Payment state conflict.");
      await recordActivity(db, session, summary, {
        actorId: null,
        attemptId,
        action: "Payment " + status,
        requestId,
      });
      return updated;
    });
  }

  try {
    return await apply(false);
  } catch (error) {
    // A racing provider reference can be discovered only at the unique index. The first
    // transaction has aborted, so flag the losing booking in a fresh transaction.
    if (
      error instanceof MongoServerError &&
      error.code === 11000 &&
      error.keyPattern?.providerReference
    ) {
      return apply(true);
    }
    throw error;
  }
}
