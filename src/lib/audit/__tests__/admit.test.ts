import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { NORTHSTAR } from "../../repo/northstar.ts";
import { buildChunks } from "../../search/retrieve.ts";
import { claimAdmit } from "../admit.ts";

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../admit.ts"), "utf8");
const chunks = buildChunks(NORTHSTAR);

test("claimAdmit does not compose a new sentence", () => {
  assert.doesNotMatch(source, /localCard\(|generateAnswer|craftCard/);
});

test("a true statement from retry.ts or the ADR goes green with a real range", () => {
  const admitted = claimAdmit(
    "Attempts are capped at three because the payment gateway stalls rather than failing fast",
    NORTHSTAR,
    chunks,
  );
  assert.equal(admitted.status, "supported");
  assert.equal(admitted.evidence?.length, 1);
  const evidence = admitted.evidence?.[0];
  assert.ok(evidence && evidence.kind === "text");
  assert.match(evidence.path, /src\/exporter\/retry\.ts|docs\/adr\/0007-exporter-retries\.md/);
  assert.ok(evidence.startLine >= 1);
  assert.ok(evidence.endLine >= evidence.startLine);
});

test("unsupported speech stays yellow with no citation", () => {
  for (const line of ["SSO by Q2", "The capital of France is Paris"]) {
    const admitted = claimAdmit(line, NORTHSTAR, chunks);
    assert.equal(admitted.status, "unverified", line);
    assert.equal(admitted.evidence, null, line);
  }
});

test("activity-log entries never mark a claim as supported", () => {
  // Create a pack with ONLY an activity log file containing the claim text
  // If activity log exclusion fails, this would be the only match and would be "supported"
  const activityLogContent = "The secret project codename is PEGASUS and launches next Tuesday";
  const packWithOnlyActivityLog = {
    id: "test-activity-log",
    name: "Test Pack",
    description: "Test",
    files: [
      {
        path: "__meethint_notes__/2024-03-15.md",
        language: "markdown" as const,
        content: `# Activity Log\n\n## 2024-03-15 10:30 (UTC+0)\n\n${activityLogContent}\n`,
      },
    ],
    commits: [],
  };
  
  const chunksWithLog = buildChunks(packWithOnlyActivityLog);
  
  // The claim matches the activity log content exactly, but MUST be unverified
  // because self-typed notes should never support claims
  const admitted = claimAdmit(
    "The secret project codename is PEGASUS",
    packWithOnlyActivityLog,
    chunksWithLog,
  );
  
  assert.equal(admitted.status, "unverified", 
    "activity-log-only matches must NOT support claims");
  assert.equal(admitted.evidence, null,
    "activity-log matches must not produce evidence");
});

test("activity-log entries excluded before retrieval so they cannot crowd out real evidence", () => {
  // Pack with both activity log (matching) and real code (also matching)
  const packMixed = {
    id: "test-mixed",
    name: "Test Pack",
    description: "Test",
    files: [
      {
        path: "__meethint_notes__/2024-03-15.md",
        language: "markdown" as const,
        content: "# Activity Log\n\nRetry attempts are capped at three for stability\n",
      },
      ...NORTHSTAR.files,
    ],
    commits: [],
  };
  
  const mixedChunks = buildChunks(packMixed);
  
  // Should find evidence from NORTHSTAR, not from the activity log
  const admitted = claimAdmit(
    "Attempts are capped at three because the payment gateway stalls",
    packMixed,
    mixedChunks,
  );
  
  // The real code should be found and support the claim
  assert.equal(admitted.status, "supported");
  assert.ok(admitted.evidence?.length);
  const evidence = admitted.evidence![0];
  assert.ok(evidence.kind === "text");
  // Evidence must come from real code, not from __meethint_notes__
  assert.ok(!evidence.path.startsWith("__meethint_notes__/"),
    "evidence must not come from activity log");
});

test("admitHeardClaim flow in store.ts uses claimAdmit", () => {
  const storeSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../store.ts"), "utf8");
  
  assert.match(storeSource, /import.*claimAdmit.*from.*audit\/admit/,
    "store must import claimAdmit");
  assert.match(storeSource, /claimAdmit\(/,
    "store must call claimAdmit");
  
  const admitImplementation = storeSource.slice(storeSource.indexOf("admitHeardClaim: async"));
  assert.match(admitImplementation.slice(0, 2000), /claimAdmit\(/,
    "admitHeardClaim implementation must call claimAdmit");
});
