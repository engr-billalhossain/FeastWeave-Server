import type { RequestHandler, Response } from "express";
import { ObjectId, type Db } from "mongodb";

import type { Env } from "../config/env.js";
import { collection, type Profile } from "../db/models.js";
import { verifyAccessToken } from "../modules/auth/access-token.js";
import type { Auth } from "../modules/auth/auth.js";
import { ApiError } from "./error-handler.js";

type Principal = {
  user: { id: string; name: string; email: string; image: string | null };
  profile: Profile;
  tokenVersion: number;
};

declare module "express-serve-static-core" {
  interface Locals {
    principal?: Principal;
  }
}

function unauthorized(res: Response) {
  res.set("WWW-Authenticate", "Bearer");
  return new ApiError(401, "UNAUTHORIZED", "A valid access token is required.");
}

function unavailable() {
  return new ApiError(503, "AUTH_UNAVAILABLE", "Authentication is unavailable.");
}

function accountDenied() {
  return new ApiError(403, "ACCOUNT_UNAVAILABLE", "This account is unavailable.");
}

export function authenticate(env: Env, auth: Auth | null, db?: Db): RequestHandler {
  return async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!auth || !db) throw unavailable();
    const bearer = /^Bearer +([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(req.get("Authorization") ?? "");
    if (!bearer?.[1] || req.headersDistinct.authorization?.length !== 1) throw unauthorized(res);

    try {
      const claims = await verifyAccessToken(auth, env, bearer[1]);
      if (!claims) throw unauthorized(res);

      // Let Better Auth's adapter translate opaque IDs to its own storage types.
      const { adapter, internalAdapter } = await auth.$context;
      const session = await adapter.findOne<{ userId: string }>({
        model: "session",
        where: [
          { field: "id", value: claims.sid },
          { field: "expiresAt", operator: "gt", value: new Date() },
        ],
        select: ["userId"],
      });
      if (session?.userId !== claims.sub) throw unauthorized(res);

      const [user, profile] = await Promise.all([
        internalAdapter.findUserById(claims.sub),
        collection(db, "profiles").findOne({ userId: claims.sub }),
      ]);
      if (user?.id !== claims.sub) throw unauthorized(res);
      if (!profile) throw accountDenied();
      const { id, name, email, image } = user;
      res.locals.principal = {
        user: { id, name, email, image: image ?? null },
        profile,
        tokenVersion: claims.authorizationVersion,
      };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw unavailable();
    }
    next();
  };
}

export function activePrincipal(res: Response) {
  const principal = res.locals.principal;
  if (!principal) throw unauthorized(res);
  if (principal.profile.active !== true) throw accountDenied();
  if (principal.profile.authorizationVersion !== principal.tokenVersion) throw unauthorized(res);
  return principal;
}

export const requireActiveAccount: RequestHandler = (_req, res, next) => {
  activePrincipal(res);
  next();
};

export function requireRole(...allowed: Profile["role"][]): RequestHandler {
  return (_req, res, next) => {
    if (!allowed.includes(activePrincipal(res).profile.role)) {
      throw new ApiError(403, "FORBIDDEN", "You do not have permission for this operation.");
    }
    next();
  };
}

type Scope = { _id: ObjectId; [field: string]: ObjectId };

// Apply ownership in the database operation itself, including for updates.
// The caller explicitly opts into administrative access per resource.
export function requireOwnership<T>(
  ownerField: "recipientId" | "managerId" | "customerId" | "ownerId",
  operation: (scope: Scope) => Promise<T | null>,
  respond: (resource: T, res: Response) => void,
  options?: { allowAdmin: boolean },
): RequestHandler {
  return async (req, res) => {
    const { profile } = activePrincipal(res);
    const id = req.params.id;
    if (typeof id !== "string" || !ObjectId.isValid(id)) {
      throw new ApiError(400, "INVALID_ID", "Invalid resource ID.");
    }
    const scope: Scope = { _id: new ObjectId(id) };
    if (!(options?.allowAdmin && profile.role === "Admin")) scope[ownerField] = profile._id;
    const resource = await operation(scope);
    if (!resource) throw new ApiError(404, "NOT_FOUND", "Resource not found.");
    respond(resource, res);
  };
}
