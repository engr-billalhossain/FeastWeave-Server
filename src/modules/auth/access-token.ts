import { createLocalJWKSet, errors, jwtVerify } from "jose";
import { z } from "zod";
import type { Env } from "../../config/env.js";
import { authIssuer, tokenPolicy, type Auth } from "./auth.js";

const identity = z.string().max(256).regex(/^\S+$/);
const claims = z.object({
  sub: identity,
  sid: identity,
  authorizationVersion: z.int().positive(),
  exp: z.int().positive(),
});

// Use the plugin's public JWKS in-process. A fresh set picks up key rotation
// without trusting URLs from a token or making a request through Next.js.
export async function verifyAccessToken(auth: Auth, env: Env, token: string) {
  try {
    const { payload } = await jwtVerify(
      token,
      async (header, signature) => {
        if (typeof header.kid !== "string" || !header.kid) throw new errors.JWSInvalid();
        const keys = createLocalJWKSet(await auth.api.getJwks());
        return keys(header, signature);
      },
      {
        algorithms: [tokenPolicy.algorithm],
        issuer: authIssuer(env),
        audience: tokenPolicy.audience,
        requiredClaims: ["exp", "sub", "sid", "authorizationVersion"],
        maxTokenAge: tokenPolicy.lifetime,
      },
    );
    return claims.safeParse(payload).data ?? null;
  } catch (error) {
    if (error instanceof errors.JOSEError && !(error instanceof errors.JWKSInvalid)) return null;
    throw error;
  }
}
