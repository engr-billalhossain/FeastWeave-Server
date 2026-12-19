import { MongoClient, type ClientSession, type Db } from "mongodb";
import type { Env } from "../config/env.js";

export function databaseConfig(env: Env) {
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    throw new Error("Set both MONGODB_URI and MONGODB_DB in the server environment.");
  }
  return { uri: env.MONGODB_URI, name: env.MONGODB_DB };
}

export async function connectDatabase({ uri, name }: ReturnType<typeof databaseConfig>) {
  const client = new MongoClient(uri, {
    appName: "feastweave-api",
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 30,
  });
  try {
    await client.connect();
    const db = client.db(name);
    const hello = await db.command({ hello: 1 });
    if (!hello.setName && hello.msg !== "isdbgrid") {
      throw new Error("FeastWeave requires a replica set or sharded cluster.");
    }
    return db;
  } catch (error) {
    await client.close();
    throw error;
  }
}

export function atomic<T>(db: Db, work: (session: ClientSession) => Promise<T>) {
  return db.client.withSession((session) =>
    session.withTransaction(work, {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      readPreference: "primary",
    }),
  );
}
