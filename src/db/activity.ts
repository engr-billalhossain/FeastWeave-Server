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
  const notice = {
    eventKey: [booking._id, booking.version, action].join(":"),
    type: attemptId ? ("payment" as const) : ("booking" as const),
    bookingId: booking._id,
    createdAt,
    readAt: null,
  };
  const messages = [
    {
      ...notice,
      _id: new ObjectId(),
      recipientId: booking.customerId,
      summary: booking.reference + " · " + action,
    },
  ];
  const managerMessage = new Map([
    ["Booking received", "New booking request"],
    ["Booking Cancelled", "Customer cancelled"],
    ["Payment Paid", "Verified payment received"],
    ["Payment Refunded", "Verified refund"],
  ]).get(action);
  if (managerMessage)
    messages.push({
      ...notice,
      _id: new ObjectId(),
      recipientId: booking.managerId,
      summary: booking.reference + " · " + managerMessage,
    });
  await collection(db, "notifications").insertMany(messages, { session });
}
