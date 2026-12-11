import assert from "node:assert/strict";
import { test } from "node:test";

import { poolerDatabaseUrl } from "./db-url.mjs";

test("the pooler URL uses postgres.project-ref on port 6543", () => {
  const url = new URL(poolerDatabaseUrl("p@ss word", "aupohtzttfbarexhnxup"));
  assert.equal(url.username, "postgres.aupohtzttfbarexhnxup");
  assert.equal(url.hostname, "aws-0-us-west-2.pooler.supabase.com");
  assert.equal(url.port, "6543");
  assert.equal(url.pathname, "/postgres");
  assert.equal(decodeURIComponent(url.password), "p@ss word");
  assert.equal(url.username.includes("postgres."), true);
});
