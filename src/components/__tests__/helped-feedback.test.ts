import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../helped-feedback.tsx"),
  "utf8"
);

test("HelpedFeedback has Helped and Didn't help buttons", () => {
  assert.ok(source.includes("Helped"), "should have Helped button text");
  assert.ok(source.includes("Didn't help"), "should have Didn't help button text");
});

test("HelpedFeedback shows thanks message after feedback", () => {
  assert.ok(
    source.includes("Thanks for your feedback"),
    "should show thanks message after submission"
  );
});

test("HelpedFeedback records beta feedback", () => {
  assert.ok(
    source.includes("recordBetaFeedback"),
    "should call recordBetaFeedback"
  );
});

test("HelpedFeedback records flight recorder feedback when enabled", () => {
  assert.ok(
    source.includes("isFlightRecorder()"),
    "should check if flight recorder is enabled"
  );
  assert.ok(
    source.includes("recordAnswerFeedback"),
    "should call recordAnswerFeedback"
  );
});

test("HelpedFeedback has proper test IDs", () => {
  assert.ok(source.includes('data-testid="helped-feedback"'), "should have helped-feedback test id");
  assert.ok(source.includes('data-testid="helped-feedback-yes"'), "should have yes button test id");
  assert.ok(source.includes('data-testid="helped-feedback-no"'), "should have no button test id");
  assert.ok(source.includes('data-testid="helped-feedback-sent"'), "should have sent state test id");
});
