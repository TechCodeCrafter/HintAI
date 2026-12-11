import assert from "node:assert/strict";
import { test } from "node:test";

import { settleSpaceSync, startSpaceSync, subscribeSpaceSync } from "../sync-status.ts";

test("an older fetch cannot replace a newer one", () => {
  const seen: string[] = [];
  const stop = subscribeSpaceSync((phase) => seen.push(phase));
  const first = startSpaceSync();
  const second = startSpaceSync();
  settleSpaceSync(first, "error");
  assert.equal(seen.at(-1), "syncing");
  settleSpaceSync(second, "error");
  assert.equal(seen.at(-1), "error");
  settleSpaceSync(second, "idle");
  stop();
});
