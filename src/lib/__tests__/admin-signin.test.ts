import assert from "node:assert/strict";
import { test } from "node:test";

import { isAdminSignInEmail } from "../admin-signin.ts";
import { adminGateKeyMatches } from "../admin-signin.server.ts";

test("admin sign-in accepts only the owner email", () => {
  assert.equal(isAdminSignInEmail("prajva.dev@gmail.com"), true);
  assert.equal(isAdminSignInEmail("  Prajva.Dev@gmail.com "), true);
  assert.equal(isAdminSignInEmail("prajva8@gmail.com"), false);
  assert.equal(isAdminSignInEmail(""), false);
  assert.equal(isAdminSignInEmail(null), false);
});

test("admin gate rejects a missing or wrong key", () => {
  assert.equal(adminGateKeyMatches(null), false);
  assert.equal(adminGateKeyMatches(""), false);
  assert.equal(adminGateKeyMatches("admin"), false);
});
