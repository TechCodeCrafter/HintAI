/**
 * GitDiagram export for a GitHub repository.
 *
 * A public diagram is read from GitDiagram's markdown page. A private
 * repository is not fetched: diagram generation happens on GitDiagram's
 * servers and needs a token there. This module never sends a token.
 * The markdown that comes back is indexed on this device.
 */
import { parseGithubRepo } from "./repo.ts";

export const PRIVATE_GITDIAGRAM_NOTE =
  "Private repos need a GitHub token for GitDiagram (diagram generation happens on their servers). MeetHint indexing and answering stay local.";

/**
 * The sentence under the GitHub URL. Shown when GitHub says the repo is
 * private, and when a lookup without a token is hidden the way a private
 * repo is hidden. A public repo returns null.
 */
export function privateGitDiagramNote(access: { ok: boolean; isPrivate?: boolean; message: string } | null): string | null {
  if (!access) return null;
  if (access.ok && access.isPrivate) return PRIVATE_GITDIAGRAM_NOTE;
  if (!access.ok && /private repository/i.test(access.message)) return PRIVATE_GITDIAGRAM_NOTE;
  return null;
}

export function gitDiagramMarkdownUrl(owner: string, repo: string): string {
  return `https://gitdiagram.com/${owner}/${repo}.md`;
}

/** True when the text is a Mermaid diagram or a markdown export that contains one. */
export function diagramExportLooksUsable(text: string): boolean {
  const body = text.trim();
  if (!body || body.startsWith("<!") || /^<html[\s>]/i.test(body)) return false;
  return /```mermaid/i.test(body) || /^flowchart\b/m.test(body) || /^graph\b/m.test(body);
}

/** Markdown stored as the diagram source. A raw Mermaid graph is wrapped. */
export function diagramMarkdown(owner: string, repo: string, exported: string): string {
  const body = exported.trim();
  if (/^#\s/m.test(body) && /```mermaid/i.test(body)) return `${body}\n`;
  const fenced = /```mermaid/i.test(body) ? body : `\`\`\`mermaid\n${body}\n\`\`\``;
  return `# GitDiagram ${owner}/${repo}\n\n${fenced}\n`;
}

export function isDiagramPath(path: string): boolean {
  const norm = path.replaceAll("\\", "/");
  return norm.startsWith("gitdiagram/") || norm.includes("/gitdiagram/");
}

export function diagramDisplayName(path: string): string {
  const parts = path.replaceAll("\\", "/").split("/");
  const mark = parts.lastIndexOf("gitdiagram");
  const owner = parts[mark + 1];
  const file = parts[mark + 2]?.replace(/\.md$/i, "");
  if (owner && file) return `GitDiagram ${owner}/${file}`;
  return "GitDiagram";
}

export function diagramFile(owner: string, repo: string, markdown: string): File {
  const relative = `gitdiagram/${owner}/${repo}.md`;
  const file = new File([markdown], `${repo}.md`, { type: "text/markdown" });
  Object.defineProperty(file, "webkitRelativePath", { value: relative, configurable: true });
  return file;
}

export async function fetchGitDiagramMarkdown(
  owner: string,
  repo: string,
): Promise<{ ok: true; markdown: string } | { ok: false; message: string }> {
  let response: Response;
  try {
    response = await fetch(gitDiagramMarkdownUrl(owner, repo), {
      headers: { Accept: "text/markdown" },
    });
  } catch {
    return { ok: false, message: "Could not reach GitDiagram." };
  }
  if (!response.ok) {
    return {
      ok: false,
      message: "GitDiagram has no diagram for that public repository yet. Paste the export after it generates one.",
    };
  }
  const markdown = await response.text();
  if (!diagramExportLooksUsable(markdown)) {
    return { ok: false, message: "GitDiagram did not return a Mermaid diagram. Paste the export instead." };
  }
  return { ok: true, markdown: diagramMarkdown(owner, repo, markdown) };
}

export function diagramFileFromExport(
  input: string,
  exported: string,
): { ok: true; file: File } | { ok: false; message: string } {
  const parsed = parseGithubRepo(input);
  if (!parsed) return { ok: false, message: "Use a github.com repository URL." };
  if (!diagramExportLooksUsable(exported)) {
    return { ok: false, message: "That export has no Mermaid diagram to index." };
  }
  return {
    ok: true,
    file: diagramFile(parsed.owner, parsed.repo, diagramMarkdown(parsed.owner, parsed.repo, exported)),
  };
}
