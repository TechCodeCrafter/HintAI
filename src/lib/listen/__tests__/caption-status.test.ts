import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CAPTIONS_NETWORK_FAILS_BEFORE_NOTE,
  CAPTIONS_NETWORK_NOTE,
  EMPTY_CAPTION_NOTE,
  captionsNetworkShouldWarn,
  draftBelongsToLane,
} from "../caption-status.ts";

test("EMPTY_CAPTION_NOTE tells the user to type", () => {
  assert.match(EMPTY_CAPTION_NOTE, /Heard you/i);
  assert.match(EMPTY_CAPTION_NOTE, /Type the question/i);
});

test("CAPTIONS_NETWORK_NOTE names the browser captions failure", () => {
  assert.match(CAPTIONS_NETWORK_NOTE, /Browser captions/i);
  assert.match(CAPTIONS_NETWORK_NOTE, /Type the question/i);
});

test("the ellipsis draft belongs to the lane that opened it, even before draftFrom is set", () => {
  assert.equal(draftBelongsToLane(null, "mic", "…", "them", "them"), true);
  assert.equal(draftBelongsToLane(null, "mic", "…", "you", "them"), false);
  assert.equal(draftBelongsToLane("computer", "mic", "…", "them", "them"), false);
  assert.equal(draftBelongsToLane("mic", "mic", "hello", "them", "them"), true);
  assert.equal(draftBelongsToLane(null, "mic", "hello", "them", "them"), false);
});

test("captions network warning waits for a few failures, then fires", () => {
  assert.equal(captionsNetworkShouldWarn(0), false);
  assert.equal(captionsNetworkShouldWarn(CAPTIONS_NETWORK_FAILS_BEFORE_NOTE - 1), false);
  assert.equal(captionsNetworkShouldWarn(CAPTIONS_NETWORK_FAILS_BEFORE_NOTE), true);
  assert.equal(captionsNetworkShouldWarn(CAPTIONS_NETWORK_FAILS_BEFORE_NOTE + 2), true);
});
