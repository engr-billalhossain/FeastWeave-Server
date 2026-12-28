import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { localAuthSecret } from "../scripts/local-auth.js";

test("dev:local keeps the database's original secret when .env is added later", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "feastweave-auth-"));
  const path = join(directory, "auth-secret");
  t.after(() => {
    rmSync(path, { force: true });
    rmdirSync(directory);
  });

  const configured = "configured-for-another-database".repeat(2);
  assert.equal(localAuthSecret(path, configured), configured);
  assert.equal(existsSync(path), false);

  const original = localAuthSecret(path);
  assert.ok(original.length >= 32);
  assert.equal(localAuthSecret(path, configured), original);
  assert.equal(localAuthSecret(path), original);
});
