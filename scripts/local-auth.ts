import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export function localAuthSecret(path: string, configured?: string) {
  // Better Auth encrypted this local database's signing key with the persisted secret.
  if (existsSync(path)) return readFileSync(path, "utf8").trim();
  if (configured) return configured;

  const secret = randomBytes(48).toString("base64url");
  writeFileSync(path, secret, { flag: "wx", mode: 0o600 });
  return secret;
}
