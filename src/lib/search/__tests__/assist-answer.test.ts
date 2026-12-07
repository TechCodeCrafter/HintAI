import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ASSIST_INSTRUCTION,
  assistAnchored,
  assistAnswer,
  assistSay,
  buildAssistPrompt,
} from "../assist-answer.ts";
import { routeSearchAnswer } from "../answer-route.ts";
import { textEvidence } from "../evidence.ts";
import type { Hit } from "../../repo/types.ts";

const readmeText = [
  "# Windchill MCP Server",
  "",
  "Shared MCP endpoint deployed on Amazon Bedrock AgentCore Runtime with Entra ID JWT Bearer Token authentication.",
  "",
  "## Authentication",
  "",
  "The Runtime uses CUSTOM_JWT authorizer with Microsoft Entra ID:",
  "- Clients must send a valid JWT Bearer token in the Authorization header",
  "- Clients must provide user_email for audit on every tool call",
].join("\n");

const README: Hit = {
  id: "readme-1",
  kind: "code",
  path: "README.md",
  startLine: 1,
  endLine: 20,
  startOffset: 0,
  text: readmeText,
  score: 10,
};

const span = textEvidence({
  path: "README.md",
  content: readmeText,
  start: 0,
  end: readmeText.length,
  normalizedText: readmeText,
  sourceType: "markdown",
});

test("assist prompt asks for a Cursor-style explanation, not a single quoted line", () => {
  const prompt = buildAssistPrompt("What is the Windchill MCP Server?", [README]);
  assert.match(prompt, /clear, helpful explanation/i);
  assert.match(prompt, /not a single quoted line/i);
  assert.match(prompt, /INSUFFICIENT/);
  assert.match(prompt, /Never invent/);
  assert.match(prompt, /Windchill MCP Server/);
  assert.ok(prompt.startsWith(ASSIST_INSTRUCTION.slice(0, 40)));
});

test("assistSay keeps more than two sentences", () => {
  const long =
    "It is a shared MCP endpoint on Bedrock AgentCore. Auth uses Entra JWT. Clients send a Bearer token. Audit needs user_email. No AWS keys on the client.";
  const say = assistSay(`${long} [1]`);
  assert.ok(say.split(/(?<=[.!?])\s+/).length >= 4);
  assert.doesNotMatch(say, /\[1\]/);
});

test("assistAnchored accepts a paraphrase of the cited passage", () => {
  assert.ok(span);
  const say =
    "The Windchill MCP Server is a shared MCP endpoint on Amazon Bedrock AgentCore Runtime using Entra ID JWT Bearer authentication.";
  assert.equal(assistAnchored(say, [span!]), true);
});

test("assistAnchored rejects an invention that only borrows a citation marker's chunk", () => {
  assert.ok(span);
  const say =
    "Tomorrow we should migrate the billing ledger onto Kafka and double the SLA targets for every region.";
  assert.equal(assistAnchored(say, [span!]), false);
});

test("assistAnswer returns an assisted Card with citations and no verifyClaim requirement", async () => {
  const reply =
    "The Windchill MCP Server is a shared MCP endpoint on Amazon Bedrock AgentCore Runtime with Entra ID JWT authentication [1]. Clients send a Bearer token and provide user_email for audit [1].";
  const result = await assistAnswer("What is the Windchill MCP Server?", [README], performance.now(), {
    ask: async () => ({ text: reply, modelName: "test-model" }),
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.answer.answerMode, "assisted");
  assert.equal(result.answer.usedEvidence, true);
  assert.ok(result.answer.citations.length >= 1);
  assert.match(result.answer.say, /Bedrock AgentCore/i);
  assert.match(result.answer.say, /Bearer|Entra|JWT|user_email/i);
  assert.notEqual(
    result.answer.say,
    "MCP tool contracts and phase split live in docs/mcp-tools-spec.md.",
  );
});

test("assistAnswer refuses when the model cites nothing", async () => {
  const result = await assistAnswer("What is this?", [README], performance.now(), {
    ask: async () => ({ text: "Something made up with no markers.", modelName: "test" }),
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, "insufficient");
});

test("assistAnswer refuses an unanchored answer that still cites [1]", async () => {
  const result = await assistAnswer("What is this?", [README], performance.now(), {
    ask: async () => ({
      text: "We should rewrite the payroll service in Rust and ship it next quarter [1].",
      modelName: "test",
    }),
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, "insufficient");
});

test("assistAnswer refuses INSUFFICIENT", async () => {
  const result = await assistAnswer("What is the weather?", [README], performance.now(), {
    ask: async () => ({ text: "INSUFFICIENT", modelName: "test" }),
  });
  assert.equal(result.ok, false);
});

test("with assist on, a thin localCard line is not preferred over the model explanation", async () => {
  const reply =
    "The Windchill MCP Server is a shared MCP endpoint on Amazon Bedrock AgentCore Runtime with Entra ID JWT authentication [1]. Clients must send a Bearer token and user_email for audit [1].";
  let asks = 0;
  const routed = await routeSearchAnswer("What is the Windchill MCP Server?", [README], performance.now(), {
    assist: true,
    pack: {
      id: "p",
      name: "windchill",
      description: "",
      commits: [],
      files: [{ path: "README.md", language: "markdown", content: readmeText }],
    },
    ask: async () => {
      asks += 1;
      return { text: reply, modelName: "test-model" };
    },
  });
  assert.equal(routed.tier, "assist");
  assert.equal(routed.card.answerMode, "assisted");
  assert.match(routed.card.say ?? "", /Bedrock AgentCore/i);
  assert.equal(asks, 1, "assist should be a single model call");
  assert.notEqual(routed.card.say, "MCP tool contracts and phase split live in docs/mcp-tools-spec.md.");
});

test("when assist declines, extract/synthesize are not called and thin localCard is not used", async () => {
  const policies: string[] = [];
  const routed = await routeSearchAnswer("What is the Windchill MCP Server?", [README], performance.now(), {
    assist: true,
    pack: {
      id: "p",
      name: "windchill",
      description: "",
      commits: [],
      files: [{ path: "README.md", language: "markdown", content: readmeText }],
    },
    ask: async (payload) => {
      policies.push(payload.policy ?? "extract");
      return { text: "INSUFFICIENT", modelName: "test-model" };
    },
  });
  assert.equal(policies.length, 1);
  assert.equal(policies[0], "assist");
  assert.equal(routed.card.say, null);
  assert.equal(routed.tier, "silent");
  assert.notEqual(routed.tier, "grounded");
  assert.notEqual(routed.tier, "synthesis");
  assert.notEqual(routed.tier, "localCard");
});
