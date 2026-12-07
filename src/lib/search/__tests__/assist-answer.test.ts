import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ASSIST_INSTRUCTION,
  ASSIST_OVERVIEW_INSTRUCTION,
  assistAnchored,
  assistAnswer,
  assistSay,
  buildAssistPrompt,
  dedupeAssistSiblings,
  preferAssistHits,
} from "../assist-answer.ts";
import { routeSearchAnswer } from "../answer-route.ts";
import { textEvidence } from "../evidence.ts";
import { isProjectOverviewQuery, projectOverviewAsk } from "../question.ts";
import type { Hit, RepoPack } from "../../repo/types.ts";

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

const architectureText = [
  "# Windchill MCP Server - Full Architecture (Ingestion to Q/A)",
  "",
  "This document covers the document ingestion and quality assurance pipeline.",
  "Extractors for doc, pdf, and images are chosen through trial and error.",
].join("\n");

const README: Hit = {
  id: "readme-1",
  kind: "code",
  path: "rdb-windchill-mcp/README.md",
  startLine: 1,
  endLine: 20,
  startOffset: 0,
  text: readmeText,
  score: 10,
};

const ARCHITECTURE: Hit = {
  id: "arch-1",
  kind: "code",
  path: "rdb-windchill-mcp/docs/architecture-mcp-server.md",
  startLine: 1,
  endLine: 20,
  startOffset: 0,
  text: architectureText,
  score: 20,
};

const ARCHITECTURE_DOCX: Hit = {
  id: "arch-docx",
  kind: "code",
  path: "rdb-windchill-mcp/docs/architecture-mcp-server.docx",
  startLine: 1,
  endLine: 20,
  startOffset: 0,
  text: architectureText,
  score: 19,
};

const TOOLS_SPEC: Hit = {
  id: "tools-1",
  kind: "code",
  path: "rdb-windchill-mcp/docs/mcp-tools-spec.md",
  startLine: 1,
  endLine: 10,
  startOffset: 0,
  text: "MCP tool contracts and phase split.",
  score: 18,
};

const WINDCHILL_PACK: RepoPack = {
  id: "p",
  name: "rdb-windchill-mcp",
  description: "",
  commits: [],
  files: [
    { path: "rdb-windchill-mcp/README.md", language: "markdown", content: readmeText },
    {
      path: "rdb-windchill-mcp/docs/architecture-mcp-server.md",
      language: "markdown",
      content: architectureText,
    },
    {
      path: "rdb-windchill-mcp/docs/mcp-tools-spec.md",
      language: "markdown",
      content: "MCP tool contracts and phase split.",
    },
  ],
};

const span = textEvidence({
  path: "rdb-windchill-mcp/README.md",
  content: readmeText,
  start: 0,
  end: readmeText.length,
  normalizedText: readmeText,
  sourceType: "markdown",
});

test("Windchill product nickname is a project overview ask against the folder name", () => {
  const names = ["rdb-windchill-mcp"];
  assert.equal(projectOverviewAsk("What is the Windchill MCP Server?", names), "wider");
  assert.ok(isProjectOverviewQuery("What is the Windchill MCP Server?", names));
  assert.equal(projectOverviewAsk("What is the Windchill MCP Server?"), null);
  assert.equal(projectOverviewAsk("what does the ingest pipeline do?", names), null);
});

test("assist prompt asks for a Cursor-style explanation, not a single quoted line", () => {
  const prompt = buildAssistPrompt("What is the Windchill MCP Server?", [README], undefined, undefined, true);
  assert.match(prompt, /clear, helpful explanation/i);
  assert.match(prompt, /not a single quoted line/i);
  assert.match(prompt, /INSUFFICIENT/);
  assert.match(prompt, /Never invent/);
  assert.match(prompt, /Windchill MCP Server/);
  assert.match(prompt, /Lead with the product definition/i);
  assert.ok(prompt.includes(ASSIST_OVERVIEW_INSTRUCTION.slice(0, 40)));
  assert.ok(prompt.startsWith(ASSIST_INSTRUCTION.slice(0, 40)));
});

test("preferAssistHits puts README ahead of architecture and tools-spec for overview asks", () => {
  const preferred = preferAssistHits(
    "What is the Windchill MCP Server?",
    [ARCHITECTURE, ARCHITECTURE_DOCX, TOOLS_SPEC],
    { pack: WINDCHILL_PACK },
  );
  assert.equal(preferred[0]?.path, "rdb-windchill-mcp/README.md");
  assert.ok(preferred.every((hit) => !hit.path.endsWith(".docx")), "Office twin of the .md is dropped");
  const paths = preferred.map((hit) => hit.path);
  assert.ok(paths.indexOf("rdb-windchill-mcp/README.md") < paths.indexOf(ARCHITECTURE.path));
  assert.ok(paths.indexOf(ARCHITECTURE.path) < paths.indexOf(TOOLS_SPEC.path) || paths.includes(TOOLS_SPEC.path));
});

test("dedupeAssistSiblings keeps markdown over docx for the same stem", () => {
  const kept = dedupeAssistSiblings([ARCHITECTURE_DOCX, ARCHITECTURE]);
  assert.deepEqual(
    kept.map((hit) => hit.path),
    [ARCHITECTURE.path],
  );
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
    pack: WINDCHILL_PACK,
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
    pack: WINDCHILL_PACK,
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

test("overview assist sees README first even when architecture ranked higher in retrieval", async () => {
  let prompt = "";
  const reply =
    "The Windchill MCP Server is a shared MCP endpoint on Amazon Bedrock AgentCore Runtime with Entra ID JWT authentication [1]. Clients send a Bearer token and user_email for audit [1].";
  const routed = await routeSearchAnswer(
    "What is the Windchill MCP Server?",
    [ARCHITECTURE, ARCHITECTURE_DOCX, TOOLS_SPEC],
    performance.now(),
    {
      assist: true,
      pack: WINDCHILL_PACK,
      ask: async (payload) => {
        prompt = payload.prompt;
        return { text: reply, modelName: "test-model" };
      },
    },
  );
  assert.equal(routed.tier, "assist");
  assert.match(routed.card.say ?? "", /Bedrock AgentCore/i);
  assert.doesNotMatch(routed.card.say ?? "", /ingestion and quality assurance/i);
  assert.match(prompt, /Lead with the product definition/i);
  // Document [1] in the prompt is the README head, not the architecture pipeline.
  const docs = prompt.slice(prompt.indexOf("DOCUMENTS:"));
  const readmeAt = docs.indexOf("rdb-windchill-mcp/README.md");
  const archAt = docs.indexOf("architecture-mcp-server.md");
  assert.ok(readmeAt >= 0 && archAt >= 0 && readmeAt < archAt, "README must precede architecture in the prompt");
});

test("document-led how-does: assist answers from architecture, not a failed IngestionPipeline explain", async () => {
  const pipelineHit: Hit = {
    id: "pipe-1",
    kind: "code",
    path: "rdb-windchill-mcp/ingestion/src/windchill_ingest/pipeline.py",
    startLine: 139,
    endLine: 160,
    startOffset: 0,
    text: "class IngestionPipeline:\n    def run(self):\n        pass\n",
    score: 5,
  };
  // Architecture doc ranks first — same failure mode as the Live screenshot.
  const hits = [ARCHITECTURE, pipelineHit];
  const intent = {
    kind: "explain-code" as const,
    pattern: "how-does" as const,
    targets: [
      {
        name: "IngestionPipeline",
        asked: "ingestion pipeline",
        kind: "symbol" as const,
        grounding: "declared" as const,
        paths: [pipelineHit.path],
      },
    ],
  };
  const reply =
    "The ingestion pipeline covers document ingestion and quality assurance, with extractors for doc, pdf, and images chosen through trial and error [1].";
  const routed = await routeSearchAnswer("How does the ingestion pipeline work?", hits, performance.now(), {
    assist: true,
    intent,
    pack: {
      ...WINDCHILL_PACK,
      files: [
        ...WINDCHILL_PACK.files,
        { path: pipelineHit.path, language: "python", content: pipelineHit.text ?? "" },
      ],
    },
    ask: async (payload) => {
      assert.equal(payload.policy, "assist");
      return { text: reply, modelName: "test-model" };
    },
  });
  assert.equal(routed.tier, "assist");
  assert.match(routed.card.say ?? "", /ingestion/i);
  assert.doesNotMatch(routed.card.say ?? "", /IngestionPipeline was not explained/i);
  assert.equal(routed.explain?.outcome, "no-window");
  assert.equal(routed.explain?.found?.skipped, "top-hit-not-code");
});

test("document-led how-does: when assist declines, cite stages still run instead of notExplained silence", async () => {
  const claim =
    "This document covers the document ingestion and quality assurance pipeline.";
  const arch: Hit = { ...ARCHITECTURE, text: `${architectureText}\n${claim}` };
  const pipelineHit: Hit = {
    id: "pipe-1",
    kind: "code",
    path: "rdb-windchill-mcp/ingestion/src/windchill_ingest/pipeline.py",
    startLine: 139,
    endLine: 160,
    startOffset: 0,
    text: "class IngestionPipeline:\n    def run(self):\n        pass\n",
    score: 5,
  };
  const policies: string[] = [];
  const routed = await routeSearchAnswer("How does the ingestion pipeline work?", [arch, pipelineHit], performance.now(), {
    assist: true,
    intent: {
      kind: "explain-code",
      pattern: "how-does",
      targets: [
        {
          name: "IngestionPipeline",
          asked: "ingestion pipeline",
          kind: "symbol",
          grounding: "declared",
          paths: [pipelineHit.path],
        },
      ],
    },
    pack: {
      ...WINDCHILL_PACK,
      files: [
        ...WINDCHILL_PACK.files,
        { path: arch.path, language: "markdown", content: arch.text ?? "" },
        { path: pipelineHit.path, language: "python", content: pipelineHit.text ?? "" },
      ],
    },
    ask: async (payload) => {
      policies.push(payload.policy ?? "extract");
      if (payload.policy === "assist") return { text: "INSUFFICIENT", modelName: "test" };
      // Verbatim extract from the architecture passage.
      return { text: `${claim} [1]`, modelName: "test" };
    },
  });
  assert.ok(policies.includes("assist"));
  assert.ok(
    policies.includes("extract") ||
      policies.includes("synthesize") ||
      routed.tier === "grounded" ||
      routed.tier === "synthesis" ||
      routed.tier === "localCard",
  );
  assert.doesNotMatch(routed.card.reason ?? "", /IngestionPipeline was not explained/i);
  if (routed.card.say) assert.match(routed.card.say, /ingestion/i);
});
