import { ObjectId, type ClientSession, type Db } from "mongodb";

// Better Auth's Mongo adapter stores identity and session references as ObjectIds.
// Keep the two operations that must share a domain transaction here. Credentials,
// verified email, OAuth and session creation remain exclusively provider-managed.
export function expireSessions(db: Db, session: ClientSession, userId: string) {
  return db.collection("session").updateMany(
    {
      userId: ObjectId.isValid(userId) ? new ObjectId(userId) : userId,
      expiresAt: { $gt: new Date() },
    },
    { $set: { expiresAt: new Date(0), updatedAt: new Date() } },
    { session },
  );
}

export async function saveDisplayIdentity(
  db: Db,
  session: ClientSession,
  userId: string,
  name: string,
  image?: string | null,
) {
  const updated = await db
    .collection<{
      _id: ObjectId;
      name: string;
      image?: string | null;
      email: string;
      updatedAt: Date;
    }>("user")
    .findOneAndUpdate(
      { _id: new ObjectId(userId) },
      { $set: { name, ...(image !== undefined && { image }), updatedAt: new Date() } },
      { session, returnDocument: "after", projection: { name: 1, image: 1, email: 1 } },
    );
  if (!updated) throw new Error("Account no longer exists.");
  return { id: userId, name: updated.name, email: updated.email, image: updated.image ?? null };
}
