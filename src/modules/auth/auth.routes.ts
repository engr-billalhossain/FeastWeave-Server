import { toNodeHandler } from "better-auth/node";
import type { Express } from "express";
import type { Db } from "mongodb";
import type { Logger } from "pino";
import { z } from "zod";

import type { Env } from "../../config/env.js";
import { requestLimit } from "../../middleware/request-limit.js";
import { createAuth } from "./auth.js";

const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(128),
  rememberMe: z.boolean().optional(),
});
const registration = credentials.extend({
  name: z.string().trim().min(2).max(80),
  password: z.string().min(8).max(128),
});

function authError(status: number, code: string, message: string) {
  return Response.json({ code, message }, { status });
}

function callback(origin: string) {
  return z
    .string()
    .max(2048)
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        url.origin === origin &&
        !url.username &&
        !url.password &&
        ["/login", "/register"].includes(url.pathname)
      );
    });
}

export function mountAuth(app: Express, env: Env, db?: Db, logger?: Logger) {
  const auth = db && env.BETTER_AUTH_SECRET ? createAuth(db, env, logger) : null;
  const allowVerification = requestLimit(4, 15 * 60_000);
  const allowLogin = requestLimit(10, 60_000);
  const allowRegistration = requestLimit(5, 15 * 60_000);
  const allowResetEmail = requestLimit(3, 15 * 60_000);
  const social = z.strictObject({
    provider: z.literal("google"),
    callbackURL: callback(env.CLIENT_ORIGIN),
    errorCallbackURL: callback(env.CLIENT_ORIGIN),
  });
  const reads = new Set(["/get-session", "/callback/google", "/token", "/jwks"]);
  const writes = new Map<string, z.ZodType>([
    ["/sign-up/email", registration],
    ["/sign-in/email", credentials],
    ["/sign-in/social", social],
    ["/request-password-reset", credentials.pick({ email: true })],
    [
      "/reset-password",
      z.strictObject({
        token: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
        newPassword: registration.shape.password,
      }),
    ],
    ["/send-verification-email", credentials.pick({ email: true })],
    ["/change-email", z.strictObject({ newEmail: credentials.shape.email })],
    [
      "/confirm-email",
      z.strictObject({
        token: z
          .string()
          .min(30)
          .max(4096)
          .regex(/^[a-zA-Z0-9_.-]+$/),
      }),
    ],
    ["/sign-out", z.strictObject({})],
  ]);

  // Check the original JSON before provider schemas can strip unrecognized
  // properties. There is no public role, activation or account-linking input.
  const handler = toNodeHandler(async (request) => {
    if (!auth) return authError(503, "AUTH_UNAVAILABLE", "Authentication is unavailable.");
    const path = new URL(request.url).pathname.slice("/api/auth".length);
    if (request.method === "GET" && reads.has(path)) return auth.handler(request);
    const schema = writes.get(path);
    if (request.method !== "POST" || !schema) {
      return authError(404, "NOT_FOUND", "Authentication endpoint not found.");
    }
    if (request.headers.get("origin") !== env.CLIENT_ORIGIN) {
      return authError(403, "INVALID_ORIGIN", "Untrusted request origin.");
    }
    if (Number(request.headers.get("content-length")) > 16384) {
      return authError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
    }
    let body: unknown = {};
    if (request.body) {
      if (
        request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
        "application/json"
      ) {
        return authError(415, "INVALID_BODY", "Send a JSON request.");
      }
      // Chunked uploads need the same bound as requests with Content-Length.
      const chunks: Uint8Array[] = [];
      let length = 0;
      for await (const part of request.body) {
        length += part.byteLength;
        if (length > 16384)
          return authError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
        chunks.push(part);
      }
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = null;
      }
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return authError(
        400,
        "INVALID_AUTH_INPUT",
        "Check the fields and remove unsupported values.",
      );
    }
    if (path === "/sign-in/email" || path === "/sign-up/email") {
      const { email } = parsed.data as { email: string };
      if (!(path === "/sign-in/email" ? allowLogin : allowRegistration)(email)) {
        return authError(429, "RATE_LIMITED", "Too many attempts. Please wait and try again.");
      }
    }
    if (["/send-verification-email", "/change-email", "/confirm-email"].includes(path)) {
      if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
        return authError(503, "EMAIL_UNAVAILABLE", "Verification email is not configured.");
      }
      if (path === "/confirm-email") {
        const { token } = parsed.data as { token: string };
        const url = new URL("/api/auth/verify-email", env.CLIENT_ORIGIN);
        url.searchParams.set("token", token);
        const result = await auth.handler(
          new Request(url, { headers: { cookie: request.headers.get("cookie") ?? "" } }),
        );
        if (!result.ok)
          return authError(400, "INVALID_LINK", "This verification link is invalid or expired.");
        const response = Response.json({ status: true });
        for (const value of result.headers.getSetCookie())
          response.headers.append("set-cookie", value);
        return response;
      }
      const viewer = await auth.api.getSession({ headers: request.headers });
      if (!viewer) return authError(401, "UNAUTHORIZED", "Sign in to manage your email.");
      if (path === "/change-email" && (!viewer.user.emailVerified || viewer.role === "Admin")) {
        return authError(
          403,
          "FORBIDDEN",
          "Email changes require a verified customer or manager account.",
        );
      }
      if (
        path === "/send-verification-email" &&
        (parsed.data as { email: string }).email !== viewer.user.email
      ) {
        return authError(403, "FORBIDDEN", "Use the current account email.");
      }
      if (!allowVerification(viewer.user.id))
        return authError(429, "RATE_LIMITED", "Try again in 15 minutes.");
    }
    if (path === "/request-password-reset") {
      if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
        return authError(503, "RESET_UNAVAILABLE", "Password reset emails are unavailable.");
      }
      const { email } = parsed.data as { email: string };
      if (!allowResetEmail(email)) {
        return authError(429, "RESET_RATE_LIMITED", "Wait 15 minutes before trying again.");
      }
    }
    if (path === "/sign-in/social" && !env.GOOGLE_CLIENT_ID) {
      return authError(
        503,
        "GOOGLE_UNAVAILABLE",
        "Google sign-in is unavailable. Use email instead.",
      );
    }
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.set("content-type", "application/json");
    const response = await auth.handler(
      new Request(request.url, { method: "POST", headers, body: JSON.stringify(parsed.data) }),
    );
    if (path === "/sign-up/email" && response.ok) {
      // MongoDB can replay signup after a write conflict. Better Auth appends
      // cookies on each attempt, but only the final session was committed.
      const cookies = response.headers.getSetCookie();
      const latest = new Map<string, string>();
      for (const cookie of cookies) latest.set(cookie.slice(0, cookie.indexOf("=")), cookie);
      if (latest.size < cookies.length) {
        response.headers.delete("set-cookie");
        for (const cookie of latest.values()) response.headers.append("set-cookie", cookie);
      }
    }
    return response;
  });

  app.all("/api/auth/*path", (req, res) => {
    res.set("Cache-Control", "private, no-store");
    return handler(req, res);
  });
  return auth;
}
