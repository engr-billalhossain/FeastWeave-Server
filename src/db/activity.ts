import { ObjectId, type ClientSession, type Db } from "mongodb";
import { collection, type AuditLog, type Booking, type Profile } from "./models.js";

export async function requireProfile(
  db: Db,
  session: ClientSession,
  _id: ObjectId,
  role: Profile["role"],
) {
  const profile = await collection(db, "profiles").findOne(
    { _id, role, active: true },
    { session },
  );
  if (!profile) throw new Error("Inactive or unauthorized profile.");
}

export async function recordActivity(
  db: Db,
  session: ClientSession,
  booking: Booking,
  event: Pick<AuditLog, "actorId" | "action" | "requestId"> & {
    attemptId?: ObjectId;
    conflict?: string;
  },
) {
  const { actorId, action, requestId, attemptId, conflict } = event;
  const createdAt = booking.updatedAt;
  await collection(db, "auditLogs").insertOne(
    {
      _id: new ObjectId(),
      actorId,
      action,
      requestId,
      createdAt,
      resourceType: attemptId ? "transaction" : "booking",
      resourceId: attemptId ?? booking._id,
      outcome: conflict ? "conflict" : "success",
      reason: conflict ?? null,
    },
    { session },
  );
  if (conflict) return;
  await collection(db, "notifications").insertOne(
    {
      _id: new ObjectId(),
      recipientId: booking.customerId,
      eventKey: [booking._id, booking.version, action].join(":"),
      type: attemptId ? "payment" : "booking",
      bookingId: booking._id,
      summary: booking.reference + " · " + action,
      createdAt,
      readAt: null,
    },
    { session },
  );
}
