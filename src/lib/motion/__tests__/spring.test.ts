import assert from "node:assert/strict";
import { test } from "node:test";
import { settleSpring, stepSpring } from "../spring.ts";

test("a spring step is deterministic", () => {
  const first = stepSpring({ x: 0, v: 0 }, 1, 1 / 60);
  const second = stepSpring({ x: 0, v: 0 }, 1, 1 / 60);
  assert.deepEqual(first, second);
  assert.ok(first.x > 0 && first.x < 1);
});

test("the shared spring settles on the target without a lasting bounce", () => {
  const end = settleSpring(0, 1);
  assert.ok(Math.abs(end.x - 1) < 0.01);
  assert.ok(Math.abs(end.v) < 0.05);
});
