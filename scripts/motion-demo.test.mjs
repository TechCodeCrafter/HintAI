import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { frameAt } from "../public/motion/timeline.mjs";

test("out-of-order scrubbing returns the same frame", () => {
  const times = [0, 1.25, 3.1, 5.8, 8, 10.4, 13, 15.5];
  const forward = times.map((t) => frameAt(t, "16x9"));
  const backward = [...times].reverse().map((t) => frameAt(t, "16x9"));
  for (let i = 0; i < times.length; i += 1) {
    assert.deepEqual(frameAt(times[i], "16x9"), forward[i]);
    assert.deepEqual(backward[times.length - 1 - i], forward[i]);
  }
});

test("the seven beats land on the timeline", () => {
  assert.equal(frameAt(1).scene, "question");
  assert.equal(frameAt(3).scene, "detected");
  assert.equal(frameAt(6).scene, "retrieval");
  assert.equal(frameAt(8).scene, "evidence");
  assert.equal(frameAt(10.5).scene, "answer");
  assert.ok(frameAt(10.5).answerOpacity > 0);
  assert.equal(frameAt(13).scene, "withheld");
  assert.ok(frameAt(13).silenceOpacity > 0);
  assert.equal(frameAt(13).answerOpacity, 0);
  assert.equal(frameAt(15.2).scene, "brand");
  assert.ok(frameAt(15.2).brandOpacity > 0);
});

test("each ratio is a fixed stage size", () => {
  assert.deepEqual([frameAt(1, "16x9").w, frameAt(1, "16x9").h], [1280, 720]);
  assert.deepEqual([frameAt(1, "1x1").w, frameAt(1, "1x1").h], [1080, 1080]);
  assert.deepEqual([frameAt(1, "9x16").w, frameAt(1, "9x16").h], [1080, 1920]);
});

test("the demonstration page exposes renderAt", () => {
  const html = readFileSync(new URL("../public/motion/index.html", import.meta.url), "utf8");
  assert.match(html, /window\.d3Motion/);
  assert.match(html, /renderAt/);
  assert.match(html, /16x9/);
  assert.match(html, /9x16/);
});
