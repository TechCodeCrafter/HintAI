import assert from "node:assert/strict";
import { test } from "node:test";
import { upsertRepoBundle } from "../../context/repo-bundle.ts";
import {
  PRIVATE_GITDIAGRAM_NOTE,
  diagramExportLooksUsable,
  diagramFileFromExport,
  fetchGitDiagramMarkdown,
  gitDiagramMarkdownUrl,
  privateGitDiagramNote,
} from "../gitdiagram.ts";

const MERMAID = "```mermaid\nflowchart TD\n  api[API] --> db[Database]\n```";

test("the private-repo note is the sentence shown under the field", () => {
  assert.equal(
    PRIVATE_GITDIAGRAM_NOTE,
    "Private repos need a GitHub token for GitDiagram (diagram generation happens on their servers). MeetHint indexing and answering stay local.",
  );
  assert.equal(
    privateGitDiagramNote({ ok: true, isPrivate: true, message: "Private repository." }),
    PRIVATE_GITDIAGRAM_NOTE,
  );
  assert.equal(
    privateGitDiagramNote({
      ok: false,
      message: "Repository not found. A private repository needs a token that can read it.",
    }),
    PRIVATE_GITDIAGRAM_NOTE,
  );
  assert.equal(privateGitDiagramNote({ ok: true, isPrivate: false, message: "Public repository." }), null);
});

test("a mermaid export becomes a diagram source beside other files", async () => {
  const made = diagramFileFromExport("https://github.com/octocat/Hello-World", MERMAID);
  assert.equal(made.ok, true);
  if (!made.ok) return;
  assert.equal(made.file.webkitRelativePath, "gitdiagram/octocat/Hello-World.md");
  assert.match(await made.file.text(), /```mermaid/);
  const saved = await upsertRepoBundle(
    "ctx",
    {
      displayName: "space",
      files: [
        { path: "src/api.ts", content: "export const n = 1;\n", language: "ts" },
        { path: made.file.webkitRelativePath, content: await made.file.text(), language: "md" },
      ],
    },
    [],
    1,
  );
  const diagram = saved.sources.find((source) => source.path.includes("gitdiagram/"));
  const code = saved.sources.find((source) => source.path.endsWith(".ts"));
  assert.equal(diagram && "sourceType" in diagram ? diagram.sourceType : "", "diagram");
  assert.equal(diagram && "displayName" in diagram ? diagram.displayName : "", "GitDiagram octocat/Hello-World");
  assert.equal(code && "sourceType" in code ? code.sourceType : "", "repo");
});

test("an html page is not a diagram, and the fetch URL carries no token", () => {
  assert.equal(diagramExportLooksUsable("<!DOCTYPE html><html></html>"), false);
  assert.equal(diagramExportLooksUsable(MERMAID), true);
  assert.equal(gitDiagramMarkdownUrl("octocat", "Hello-World"), "https://gitdiagram.com/octocat/Hello-World.md");
  assert.equal(fetchGitDiagramMarkdown.length, 2);
});
