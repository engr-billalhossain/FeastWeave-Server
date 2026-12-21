import { z } from "zod";

const origin = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && url.origin === value;
}, "Expected an HTTP(S) origin without a path or trailing slash");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(1).max(65535)).default(5000),
    CLIENT_ORIGIN: origin.default("http://localhost:3000"),
    API_PUBLIC_ORIGIN: origin.optional(),
    BETTER_AUTH_URL: origin.optional(),
    BETTER_AUTH_SECRET: z.string().trim().min(32).optional(),
    SSLCOMMERZ_ENVIRONMENT: z.enum(["sandbox", "live"]).default("sandbox"),
    SSLCOMMERZ_STORE_ID: z.string().trim().min(1).max(30).optional(),
    SSLCOMMERZ_STORE_PASSWORD: z.string().trim().min(1).max(30).optional(),
    GOOGLE_CLIENT_ID: z.string().trim().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().trim().min(1).optional(),
    IMGBB_API_KEY: z.string().trim().min(1).optional(),
    RESEND_API_KEY: z.string().trim().min(1).optional(),
    RESEND_FROM_EMAIL: z.string().trim().pipe(z.email()).optional(),
    GEMINI_API_KEY: z.string().trim().min(1).optional(),
    GEMINI_MODEL: z.string().trim().min(1).max(80).default("gemini-3.5-flash-lite"),
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(?:\+srv)?:\/\/\S+$/, "Expected a MongoDB URI")
      .optional(),
    MONGODB_DB: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,63}$/, "Invalid database name")
      .refine(
        (name) => !["admin", "config", "local"].includes(name.toLowerCase()),
        "Reserved database",
      )
      .optional(),
  })
  .refine((env) => {
    if (!env.MONGODB_URI && !env.MONGODB_DB) return env.NODE_ENV !== "production";
    return Boolean(env.MONGODB_URI && env.MONGODB_DB);
  }, "Set both MONGODB_URI and MONGODB_DB. They are required in production.")
  .refine(
    (env) => Boolean(env.RESEND_API_KEY) === Boolean(env.RESEND_FROM_EMAIL),
    "Set RESEND_API_KEY and RESEND_FROM_EMAIL together.",
  )
  .refine(
    (env) => Boolean(env.GOOGLE_CLIENT_ID) === Boolean(env.GOOGLE_CLIENT_SECRET),
    "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET together.",
  )
  .refine(
    (env) => Boolean(env.SSLCOMMERZ_STORE_ID) === Boolean(env.SSLCOMMERZ_STORE_PASSWORD),
    "Set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWORD together.",
  )
  .refine(
    (env) => env.SSLCOMMERZ_ENVIRONMENT !== "live" || env.NODE_ENV === "production",
    "SSLCOMMERZ live mode is only available in production.",
  )
  .refine((env) => {
    if (!env.SSLCOMMERZ_STORE_ID) return true;
    const callback = env.API_PUBLIC_ORIGIN && URL.parse(env.API_PUBLIC_ORIGIN);
    if (!callback) return false;
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(callback.hostname);
    if (local) return env.NODE_ENV !== "production" && env.SSLCOMMERZ_ENVIRONMENT === "sandbox";
    return callback.protocol === "https:";
  }, "Set API_PUBLIC_ORIGIN to the HTTPS API origin or use localhost for local sandbox checkout.")
  .refine(
    (env) => env.NODE_ENV !== "production" || Boolean(env.BETTER_AUTH_SECRET),
    "BETTER_AUTH_SECRET is required in production.",
  )
  .refine(
    (env) => env.NODE_ENV !== "production" || Boolean(env.GEMINI_API_KEY),
    "GEMINI_API_KEY is required in production.",
  )
  .refine(
    (env) =>
      env.NODE_ENV !== "production" ||
      (env.CLIENT_ORIGIN.startsWith("https://") &&
        (env.BETTER_AUTH_URL ?? env.CLIENT_ORIGIN).startsWith("https://")),
    "Production CLIENT_ORIGIN and BETTER_AUTH_URL must use HTTPS.",
  );

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map(({ path, message }) => `${path.join(".")} ${message}`);
    throw new Error(`Invalid environment. ${problems.join(". ")}`);
  }
  return result.data;
}
