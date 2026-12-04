import assert from "node:assert/strict";
import { test } from "node:test";

// Type representing import.meta.env shape
type EnvLike = { VITE_AUTH_ENABLED?: string } | undefined;

// The authEnabled logic we're testing: `import.meta.env?.VITE_AUTH_ENABLED !== "false"`
function computeAuthEnabled(env: EnvLike): boolean {
  return env?.VITE_AUTH_ENABLED !== "false";
}

test("authEnabled defaults to true when VITE_AUTH_ENABLED is undefined", () => {
  // When import.meta.env is undefined (e.g., Node.js without Vite),
  // the comparison is `undefined !== "false"` which is true.
  // This ensures auth is ON by default when the env var is not set.
  const authEnabled = computeAuthEnabled(undefined);
  assert.equal(authEnabled, true, "authEnabled should be true when env is undefined");
});

test("authEnabled is false when VITE_AUTH_ENABLED is 'false'", () => {
  const authEnabled = computeAuthEnabled({ VITE_AUTH_ENABLED: "false" });
  assert.equal(authEnabled, false, "authEnabled should be false when VITE_AUTH_ENABLED is 'false'");
});

test("authEnabled is true when VITE_AUTH_ENABLED is 'true'", () => {
  const authEnabled = computeAuthEnabled({ VITE_AUTH_ENABLED: "true" });
  assert.equal(authEnabled, true, "authEnabled should be true when VITE_AUTH_ENABLED is 'true'");
});

test("authEnabled is true when env object exists but VITE_AUTH_ENABLED key is missing", () => {
  const authEnabled = computeAuthEnabled({});
  assert.equal(authEnabled, true, "authEnabled should be true when key is missing from env object");
});
