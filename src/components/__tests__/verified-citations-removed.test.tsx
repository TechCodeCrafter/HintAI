import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToString } from "react-dom/server";
import { VerifiedCitations } from "../verified-citations.tsx";
import type { FileCitation, DocumentCitation } from "@/lib/repo/types.ts";

function makeCitation(
  path: string,
  contentHash?: string,
  line = 1,
): FileCitation {
  return {
    kind: "file",
    path,
    contentHash,
    line,
    label: `${path}:${line}`,
  };
}

function makeDocCitation(title: string): DocumentCitation {
  return {
    kind: "document",
    sourceId: `doc-${title}`,
    path: `docs/${title}.pdf`,
    page: 1,
    label: title,
  };
}

test("citation shows Verified when file exists and hash matches", () => {
  const citation = makeCitation("src/app.ts", "abc123");
  const currentHashes = new Map([["src/app.ts", "abc123"]]);
  const loadedPaths = new Set(["src/app.ts"]);

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      loadedPaths={loadedPaths}
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  assert.ok(html.includes("Verified"), 'should show "Verified"');
  assert.ok(!html.includes("File changed"), 'should not show "File changed"');
  assert.ok(!html.includes("File removed"), 'should not show "File removed"');
});

test("citation shows File changed when hash differs", () => {
  const citation = makeCitation("src/app.ts", "abc123");
  const currentHashes = new Map([["src/app.ts", "xyz789"]]); // Different hash
  const loadedPaths = new Set(["src/app.ts"]);

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      loadedPaths={loadedPaths}
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  assert.ok(html.includes("File changed"), 'should show "File changed"');
  assert.ok(!html.includes("Verified"), 'should not show "Verified"');
});

test("citation shows File removed when file is deleted", () => {
  const citation = makeCitation("src/deleted.ts", "abc123");
  // File was previously in loadedPaths (the citation was valid), but is now gone from currentHashes
  const currentHashes = new Map([["src/other.ts", "xyz789"]]);
  // The file was loaded (citation is from before it was deleted), so it's in loadedPaths
  const loadedPaths = new Set(["src/deleted.ts", "src/other.ts"]);

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      loadedPaths={loadedPaths}
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  assert.ok(html.includes("File removed"), 'should show "File removed"');
  assert.ok(!html.includes("Verified"), 'should not show "Verified"');
  assert.ok(!html.includes("File changed"), 'should not show "File changed"');
});

test("removed file citation is disabled (not clickable)", () => {
  const citation = makeCitation("src/deleted.ts", "abc123");
  const currentHashes = new Map<string, string>(); // Empty - file deleted
  const loadedPaths = new Set<string>();

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      loadedPaths={loadedPaths}
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  // Button should be disabled
  assert.ok(html.includes("disabled"), "button should be disabled for removed file");
});

test("removed file citation shows stale data-attribute", () => {
  const citation = makeCitation("src/deleted.ts", "abc123");
  const currentHashes = new Map<string, string>();

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  assert.ok(
    html.includes('data-stale="true"'),
    "should have data-stale attribute for removed file",
  );
});

test("removed file has correct tooltip", () => {
  const citation = makeCitation("src/deleted.ts", "abc123");
  const currentHashes = new Map<string, string>();

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  assert.ok(
    html.includes("no longer exists"),
    "tooltip should mention file no longer exists",
  );
});

test("document citation without file path always shows Verified", () => {
  const citation = makeDocCitation("Meeting Notes");

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      currentHashes={new Map()}
      onOpenCited={() => {}}
    />,
  );

  // Document citations have different logic, should not show File removed
  assert.ok(!html.includes("File removed"), 'document should not show "File removed"');
});

test("citation without contentHash always shows Verified", () => {
  const citation = makeCitation("src/app.ts"); // No contentHash
  const currentHashes = new Map<string, string>(); // File "deleted"

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  // Without contentHash, we can't determine if stale, so show Verified
  assert.ok(html.includes("Verified"), "should show Verified without contentHash");
  assert.ok(!html.includes("File removed"), "should not show File removed without contentHash");
});

test("explained citation shows Explained regardless of hash", () => {
  const citation = makeCitation("src/app.ts", "abc123");
  const currentHashes = new Map<string, string>(); // File "deleted"

  const html = renderToString(
    <VerifiedCitations
      citations={[citation]}
      explained
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  assert.ok(html.includes("Explained"), 'should show "Explained" for explained citations');
  assert.ok(!html.includes("File removed"), "should not show File removed for explained");
});

test("multiple citations show mixed statuses correctly", () => {
  const citations = [
    makeCitation("src/verified.ts", "hash1"),
    makeCitation("src/changed.ts", "hash2"),
    makeCitation("src/deleted.ts", "hash3"),
  ];
  const currentHashes = new Map([
    ["src/verified.ts", "hash1"], // Same hash - verified
    ["src/changed.ts", "different"], // Different hash - changed
    // deleted.ts not in map - removed
  ]);

  const html = renderToString(
    <VerifiedCitations
      citations={citations}
      currentHashes={currentHashes}
      onOpenCited={() => {}}
    />,
  );

  assert.ok(html.includes("Verified"), "should show Verified");
  assert.ok(html.includes("File changed"), "should show File changed");
  assert.ok(html.includes("File removed"), "should show File removed");
});
