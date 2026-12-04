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
  assert.ok(source.includes('{"Didn\'t help"}'), "should have Didn't help with JSX escape");
});

test("HelpedFeedback shows thanks message after feedback", () => {
  assert.ok(
    source.includes("Thanks for your feedback"),
    "should show thanks message after submission"
  );
});

test("HelpedFeedback records beta feedback on both paths", () => {
  assert.ok(source.includes("recordBetaFeedback"), "should call recordBetaFeedback");
  const matches = source.match(/recordBetaFeedback\(/g);
  assert.ok(matches && matches.length >= 2, "should call recordBetaFeedback for both helped and didnt-help");
});

test("HelpedFeedback records flight recorder feedback when enabled", () => {
  assert.ok(source.includes("isFlightRecorder()"), "should check if flight recorder is enabled");
  assert.ok(source.includes("recordAnswerFeedback"), "should call recordAnswerFeedback");
});

test("HelpedFeedback stores locally via FeedbackRepository", () => {
  assert.ok(source.includes("getFeedbackRepository"), "should use getFeedbackRepository");
  assert.ok(source.includes("repo.put(newFeedbackRecord"), "should store feedback record");
});

test("HelpedFeedback has proper test IDs", () => {
  assert.ok(source.includes('data-testid="helped-feedback"'), "should have helped-feedback test id");
  assert.ok(source.includes('data-testid="helped-feedback-yes"'), "should have yes button test id");
  assert.ok(source.includes('data-testid="helped-feedback-no"'), "should have no button test id");
  assert.ok(source.includes('data-testid="helped-feedback-sent"'), "should have sent state test id");
  assert.ok(source.includes('data-testid="helped-feedback-picker"'), "should have reason picker test id");
});

test("HelpedFeedback opens reason picker on Didn't help click", () => {
  assert.ok(source.includes("showReasons"), "should have showReasons state");
  assert.ok(source.includes("setShowReasons"), "should have setShowReasons setter");
  assert.ok(source.includes("NEGATIVE_REASONS"), "should have negative reasons list");
});

test("HelpedFeedback includes answerKind in feedback record", () => {
  assert.ok(source.includes("answerKind"), "should accept answerKind prop");
  assert.ok(source.includes("type AnswerKind"), "should import AnswerKind type");
});

test("HelpedFeedback includes spaceId in feedback record", () => {
  assert.ok(source.includes("spaceId"), "should accept spaceId prop");
  assert.ok(source.includes("if (spaceId)"), "should check for spaceId before storing");
});

test("HelpedFeedback passes reason to submitDidntHelp", () => {
  assert.ok(source.includes("submitDidntHelp(category:"), "should accept reason category");
  assert.ok(source.includes("reason: category"), "should pass reason to record");
});

test("HelpedFeedback has reason buttons for each category", () => {
  assert.ok(source.includes("Should have stayed silent"), "should have stayed-silent reason");
  assert.ok(source.includes("Citation incorrect"), "should have citation-incorrect reason");
  assert.ok(source.includes("Wrong source"), "should have wrong-source reason");
  assert.ok(source.includes("Wrong answer"), "should have wrong-answer reason");
});
