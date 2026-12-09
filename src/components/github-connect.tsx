import { GitBranch } from "lucide-react";
import { useState } from "react";
import { importGithubRepo, testGithubAccess } from "@/lib/github/repo";

export function GitHubConnect({
  disabled,
  onFiles,
  onToken,
}: {
  disabled?: boolean;
  onFiles: (files: File[]) => void;
  /** The token the person typed. Kept in memory so a privacy check can ask GitHub. Not saved. */
  onToken?: (token: string) => void;
}) {
  const [repo, setRepo] = useState("");
  const [token, setToken] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [tone, setTone] = useState<"ok" | "error" | "neutral">("neutral");
  const [busy, setBusy] = useState<"test" | "load" | null>(null);

  async function testAccess() {
    setBusy("test");
    setTone("neutral");
    setStatus("Checking GitHub…");
    const access = await testGithubAccess(repo, token);
    setTone(access.ok ? "ok" : "error");
    setStatus(access.message);
    setBusy(null);
  }

  async function loadRepo() {
    setBusy("load");
    setTone("neutral");
    setStatus("Reading the repository…");
    const result = await importGithubRepo(repo, token, (done, total) => {
      setStatus(`Reading ${done.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} files…`);
    });
    if (result.files.length === 0) {
      setTone("error");
      setStatus(result.message);
      setBusy(null);
      return;
    }
    setToken("");
    onToken?.("");
    setTone("ok");
    setStatus(result.message);
    setBusy(null);
    onFiles(result.files);
  }

  const locked = disabled || busy !== null;

  return (
    <section className="git-connect" aria-label="GitHub repository">
      <div className="git-connect-title">
        <GitBranch aria-hidden className="size-4" />
        <div>
          <h3>GitHub repository</h3>
          <p>Public or private. The token is sent only to GitHub for this import and is not saved.</p>
        </div>
      </div>
      <label>
        <span>Repository</span>
        <input
          value={repo}
          autoComplete="off"
          spellCheck={false}
          placeholder="owner/repo"
          disabled={locked}
          onChange={(event) => setRepo(event.target.value)}
        />
      </label>
      <label>
        <span>GitHub token, for a private repository</span>
        <input
          type="password"
          value={token}
          autoComplete="off"
          spellCheck={false}
          placeholder="github_pat_… or ghp_…"
          disabled={locked}
          onChange={(event) => {
            setToken(event.target.value);
            onToken?.(event.target.value);
          }}
        />
      </label>
      <div className="git-connect-actions">
        <button type="button" disabled={locked || !repo.trim()} onClick={() => void testAccess()}>
          {busy === "test" ? "Testing…" : "Test access"}
        </button>
        <button type="button" className="git-connect-go" disabled={locked || !repo.trim()} onClick={() => void loadRepo()}>
          {busy === "load" ? "Reading…" : "Load repository"}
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
