import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError } from "better-auth/api";
import { customSession, jwt } from "better-auth/plugins";
import type { Db } from "mongodb";
import type { Logger } from "pino";
import type { Env } from "../../config/env.js";
import { collection } from "../../db/models.js";
import { passwordEmails, resetMinutes, verificationEmails } from "./password-email.js";

const day = 24 * 60 * 60;

export const tokenPolicy = {
  algorithm: "EdDSA",
  audience: "feastweave-api",
  lifetime: "5m",
} as const;

export function authIssuer(env: Env) {
  return env.BETTER_AUTH_URL ?? env.CLIENT_ORIGIN;
}

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(db: Db, env: Env, logger?: Logger) {
  if (!env.BETTER_AUTH_SECRET) throw new Error("Set BETTER_AUTH_SECRET to enable authentication.");
  const baseURL = authIssuer(env);
  const secure = env.NODE_ENV === "production" || baseURL.startsWith("https://");
  const profiles = collection(db, "profiles");

  async function activeProfile(userId: string) {
    const profile = await profiles.findOne({ userId, active: true });
    if (!profile)
      throw new APIError("FORBIDDEN", {
        code: "ACCOUNT_UNAVAILABLE",
        message: "This account is unavailable. Please contact support.",
      });
    return profile;
  }

  return betterAuth({
    appName: "FeastWeave",
    database: mongodbAdapter(db, { client: db.client }),
    secret: env.BETTER_AUTH_SECRET,
    baseURL,
    basePath: "/api/auth",
    trustedOrigins: [env.CLIENT_ORIGIN],
    logger: { disabled: true },
    onAPIError: { errorURL: env.CLIENT_ORIGIN + "/login" },
    advanced: {
      cookiePrefix: "feastweave",
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, secure, sameSite: "lax", path: "/" },
    },
    session: { expiresIn: 7 * day, updateAge: day, cookieCache: { enabled: false } },
    verification: {
      storeIdentifier: { default: "plain", overrides: { "reset-password:": "hashed" } },
    },
    ...verificationEmails(env, logger),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: resetMinutes * 60,
      revokeSessionsOnPasswordReset: true,
      ...passwordEmails(env, logger),
    },
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
          }
        : {},
    account: { encryptOAuthTokens: true },
    databaseHooks: {
      user: {
        create: {
          // Both providers reach this hook after the identity transaction commits.
          // Never overwrite an existing role, suspension or authorization version.
          async after(user) {
            const now = new Date();
            await profiles.updateOne(
              { userId: user.id },
              {
                $setOnInsert: {
                  userId: user.id,
                  role: "Customer",
                  active: true,
                  authorizationVersion: 1,
                  version: 1,
                  createdAt: now,
                  updatedAt: now,
                },
              },
              { upsert: true },
            );
          },
        },
      },
      session: {
        create: {
          async before(session, ctx) {
            // Email signup creates its initial session inside the identity transaction.
            if (ctx?.path !== "/sign-up/email") await activeProfile(session.userId);
          },
        },
      },
    },
    plugins: [
      customSession(async ({ user, session }) => {
        const { role } = await activeProfile(user.id);
        return {
          user: {
            id: user.id,
            name: user.name,
            email: user.email,
            emailVerified: user.emailVerified,
            image: user.image,
          },
          session: { expiresAt: session.expiresAt },
          role,
        };
      }),
      jwt({
        disableSettingJwtHeader: true,
        jwks: { keyPairConfig: { alg: tokenPolicy.algorithm, crv: "Ed25519" } },
        jwt: {
          issuer: baseURL,
          audience: tokenPolicy.audience,
          expirationTime: tokenPolicy.lifetime,
          async definePayload({ session, user }) {
            const { authorizationVersion } = await activeProfile(user.id);
            return { sid: session.id, authorizationVersion };
          },
        },
      }),
    ],
  });
}
