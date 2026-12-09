import { Share2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  diagramFileFromExport,
  fetchGitDiagramMarkdown,
  privateGitDiagramNote,
} from "@/lib/github/gitdiagram";
import { parseGithubRepo, testGithubAccess } from "@/lib/github/repo";

export function GitDiagramConnect({
  disabled,
  token = "",
  onFiles,
}: {
  disabled?: boolean;
  /** Used only to ask GitHub whether the repository is private. Never sent to GitDiagram. */
  token?: string;
  onFiles: (files: File[]) => void;
}) {
  const [url, setUrl] = useState("");
  const [exported, setExported] = useState("");
  const [privateNote, setPrivateNote] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [tone, setTone] = useState<"ok" | "error" | "neutral">("neutral");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const parsed = parseGithubRepo(url);
    if (!parsed) {
      setPrivateNote(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void testGithubAccess(url, token).then((access) => {
        if (!cancelled) setPrivateNote(privateGitDiagramNote(access));
      });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [url, token]);

  async function indexDiagram() {
    const parsed = parseGithubRepo(url);
    if (!parsed) {
      setTone("error");
      setStatus("Use a github.com repository URL.");
      return;
    }
    setBusy(true);
    setTone("neutral");
    const pasted = exported.trim();
    if (pasted) {
      const made = diagramFileFromExport(url, pasted);
      setBusy(false);
      if (!made.ok) {
        setTone("error");
        setStatus(made.message);
        return;
      }
      setTone("ok");
      setStatus("Diagram added. It is indexed with this Knowledge Space.");
      onFiles([made.file]);
      return;
    }
    if (privateNote) {
      setBusy(false);
      setTone("error");
      setStatus("Paste the Mermaid or Markdown export from GitDiagram.");
      return;
    }
    setStatus("Reading the GitDiagram export…");
    const fetched = await fetchGitDiagramMarkdown(parsed.owner, parsed.repo);
    setBusy(false);
    if (!fetched.ok) {
      setTone("error");
      setStatus(fetched.message);
      return;
    }
    const made = diagramFileFromExport(url, fetched.markdown);
    if (!made.ok) {
      setTone("error");
      setStatus(made.message);
      return;
    }
    setTone("ok");
    setStatus("Diagram added. It is indexed with this Knowledge Space.");
    onFiles([made.file]);
  }

  const locked = disabled || busy;

  return (
    <section className="git-connect" aria-label="GitDiagram">
      <div className="git-connect-title">
        <Share2 aria-hidden className="size-4" />
        <div>
          <h3>GitDiagram</h3>
          <p>Paste a GitHub URL. A public diagram is read from GitDiagram. Indexing stays on this device.</p>
        </div>
      </div>
      <label>
        <span>GitHub URL</span>
        <input
          value={url}
          autoComplete="off"
          spellCheck={false}
          placeholder="https://github.com/owner/repo"
          disabled={locked}
          onChange={(event) => setUrl(event.target.value)}
        />
      </label>
      {privateNote ? (
        <p className="git-connect-note" role="note" data-testid="gitdiagram-private-note">
          {privateNote}
        </p>
      ) : null}
      <label>
        <span>Mermaid or Markdown export</span>
        <textarea
          value={exported}
          spellCheck={false}
          disabled={locked}
          placeholder="Paste the export from GitDiagram"
          onChange={(event) => setExported(event.target.value)}
        />
      </label>
      <div className="git-connect-actions">
        <button type="button" className="git-connect-go" disabled={locked || !url.trim()} onClick={() => void indexDiagram()}>
          {busy ? "Indexing…" : "Index diagram"}
        </button>
      </div>
      {status ? (
        <p className="git-connect-status" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
          {status}
        </p>
      ) : null}
    </section>
  );
}
