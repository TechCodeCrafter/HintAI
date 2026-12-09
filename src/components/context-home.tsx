import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { ArrowRight, ArrowUp, AudioLines, Folder, Menu, Plus, Search, Sparkles } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { BetaPrivacyNotice } from "@/components/beta-privacy-notice";
import { DashFrame, useDashNav, useOpenCreateSpace, useSidebarSpace } from "@/components/dash-frame";
import { HomeProof } from "@/components/home-proof";
import { ThemeToggle } from "@/components/theme-toggle";
import { NO_SPACES_LINE } from "@/lib/product-loop";
import { formatSpaceCounts, spaceHasSources, spaceStatusLabel } from "@/lib/context/kinds";
import { migrateLegacyPack, readSavedPack } from "@/lib/context/migration";
import { listSpaceSummaries, type SpaceSummary } from "@/lib/context/service";
import { useAccountVaultReady } from "@/lib/auth/account-session";
import { useMeetHint } from "@/lib/store";

const PENDING_QUESTION_KEY = "meethint.pendingQuestion";

export function ContextHome() {
  return (
    <DashFrame>
      <HomeMain />
    </DashFrame>
  );
}

function HomeMain() {
  const navigate = useNavigate();
  const { ready: vaultReady, accountId } = useAccountVaultReady();
  const spaceCatalogEpoch = useMeetHint((s) => s.spaceCatalogEpoch);
  const locationHash = useRouterState({ select: (s) => s.location.hash });
  const [spaces, setSpaces] = useState<SpaceSummary[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const { navOpen, setNavOpen } = useDashNav();
  const openCreate = useOpenCreateSpace();
  const setSidebarSpace = useSidebarSpace();

  async function reload() {
    try {
      const next = await listSpaceSummaries();
      setSpaces(next);
      setLegacy(Boolean(readSavedPack()));
      setSelectedId((current) => {
        if (current && next.some((item) => item.space.id === current)) return current;
        const ready = next.find((item) => item.status === "ready" && spaceHasSources(item));
        return (ready ?? next[0])?.space.id ?? null;
      });
    } catch {
      setError("Could not read Knowledge Spaces.");
      setSpaces([]);
    }
  }

  useEffect(() => {
    if (!vaultReady) return;
    void reload();
  }, [vaultReady, accountId, spaceCatalogEpoch]);

  useEffect(() => {
    setSidebarSpace(selectedId);
  }, [selectedId, setSidebarSpace]);

  useEffect(() => {
    const hash = locationHash.replace(/^#/, "");
    if (!hash || spaces === null) return;
    const target = document.getElementById(hash);
    if (!target) return;
    requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [locationHash, spaces]);

  async function convertLegacy() {
    setMigrating(true);
    setError(null);
    try {
      const result = await migrateLegacyPack();
      if (result.kind === "failed") setError(result.error);
      await reload();
    } catch {
      setError("Could not convert the saved folder.");
    } finally {
      setMigrating(false);
    }
  }

  function reveal(id: string) {
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  }

  const selected = spaces?.find((item) => item.space.id === selectedId) ?? null;
  const ready = Boolean(selected && selected.status === "ready" && spaceHasSources(selected));

  function focusAsk() {
    setNavOpen(false);
    reveal("ask");
    const field =
      document.getElementById("dash-composer") ??
      document.querySelector<HTMLElement>('[data-testid="search-input"]');
    field?.focus();
  }

  function submitQuestion(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    const text = question.trim();
    if (ready) {
      if (text) {
        try {
          sessionStorage.setItem(PENDING_QUESTION_KEY, JSON.stringify({ spaceId: selected.space.id, text }));
        } catch {
          /* private mode still navigates */
        }
      }
      void navigate({ to: "/context/$id/ask", params: { id: selected.space.id } });
      return;
    }
    void navigate({ to: "/context/$id", params: { id: selected.space.id } });
  }

  const lede = !spaces
    ? "Loading your Knowledge Spaces."
    : !selected
      ? "Create a Knowledge Space, then ask a question or start a live session."
      : selected.status === "error"
        ? `Indexing did not finish for ${selected.space.name}. Open the space to try again.`
        : selected.status === "indexing"
          ? `${selected.space.name} is indexing. Ask and Live open when it is ready.`
          : !spaceHasSources(selected)
            ? `${selected.space.name} has no sources yet. Add a repo, folder, or PDF.`
            : "Your knowledge, ready for your next conversation.";

  return (
    <>
        <header className="dash-top">
          <button
            type="button"
            className="dash-icon-btn dash-menu"
            aria-expanded={navOpen}
            aria-controls="home-nav"
            aria-label={navOpen ? "Close menu" : "Open menu"}
            onClick={() => setNavOpen((open) => !open)}
          >
            <Menu aria-hidden className="size-4" />
          </button>
          <p className="dash-crumb">
            Workspace <span aria-hidden>/</span> Home
          </p>
          <div className="dash-top-actions">
            <button type="button" className="dash-create-mobile" onClick={() => openCreate()}>
              New space
            </button>
            <button type="button" className="dash-icon-btn" aria-label="Focus the question field" onClick={focusAsk}>
              <Search aria-hidden className="size-4" />
            </button>
            <ThemeToggle />
          </div>
        </header>

        <main id="dash-content" className="dash-content">
          <div className="dash-intro">
            <h1>What are we working on today?</h1>
            <p className="dash-lede" role="status">
              {lede}
            </p>
          </div>

          <section className="dash-actions" aria-label="Primary actions">
            <GoLiveCard space={selected} onCreate={() => openCreate()} />
            <AskCard space={selected} onSample={focusAsk} />
          </section>

          <section id="ask" className="dash-composer-wrap scroll-mt-24">
            {spaces && spaces.length === 0 ? (
              <div className="dash-proof">
                <p className="dash-kicker">Sample pack</p>
                <p className="dash-proof-note">
                  These questions use the built-in demo. Create a Knowledge Space to search your own files.
                </p>
                <HomeProof onCreate={() => openCreate()} />
              </div>
            ) : selected ? (
              <form className="dash-composer" onSubmit={submitQuestion}>
                <label className="sr-only" htmlFor="dash-composer">
                  Question
                </label>
                <textarea
                  id="dash-composer"
                  rows={2}
                  value={question}
                  placeholder={ready ? "Question for this Knowledge Space" : "Open this Knowledge Space to continue"}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                />
                <div className="dash-composer-bar">
                  <label className="dash-select">
                    <span className="sr-only">Knowledge Space</span>
                    <select
                      value={selected.space.id}
                      aria-label="Knowledge Space"
                      onChange={(event) => setSelectedId(event.target.value)}
                    >
                      {spaces?.map((item) => (
                        <option key={item.space.id} value={item.space.id}>
                          {item.space.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" className="dash-send" aria-label={ready ? "Ask" : "Open Knowledge Space"}>
                    <ArrowUp aria-hidden className="size-4" />
                  </button>
                </div>
              </form>
            ) : (
              <p className="dash-waiting">{spaces ? "Create a Knowledge Space to ask a question." : "Loading…"}</p>
            )}
          </section>

          {legacy ? (
            <div className="dash-note">
              <p>A folder from a previous visit is still on this device. Convert it to a Knowledge Space to keep using it.</p>
              <button type="button" className="dash-text-btn" disabled={migrating} onClick={() => void convertLegacy()}>
                {migrating ? "Converting…" : "Convert saved folder"}
              </button>
            </div>
          ) : null}

          {error ? (
            <p className="dash-alert" role="alert">
              {error}
            </p>
          ) : null}

          <section id="knowledge-spaces" className="dash-spaces scroll-mt-24">
            <div className="dash-section-head">
              <h2>Your Knowledge Spaces</h2>
              <button type="button" className="dash-quiet-link" onClick={() => openCreate()}>
                New space <ArrowRight aria-hidden className="size-3.5" />
              </button>
            </div>

            {spaces && spaces.length > 0 ? (
              <ul className="dash-list" data-testid="space-list">
                {spaces.map((item) => (
                  <li key={item.space.id}>
                    <article className="dash-row">
                      <Folder aria-hidden className="dash-row-icon" />
                      <div className="dash-row-copy">
                        <Link to="/context/$id" params={{ id: item.space.id }} className="dash-row-name">
                          {item.space.name}
                        </Link>
                        <p>{formatSpaceCounts(item)}</p>
                      </div>
                      <p className="dash-status" data-status={spaceHasSources(item) ? item.status : "empty"}>
                        <span className="dash-dot" data-status={spaceHasSources(item) ? item.status : "empty"} aria-hidden />
                        {spaceHasSources(item) || item.status === "error" ? spaceStatusLabel(item.status) : "No sources"}
                      </p>
                      <div className="dash-row-actions">
                        <Link to="/context/$id/ask" params={{ id: item.space.id }}>
                          Ask
                        </Link>
                        {spaceHasSources(item) ? (
                          <Link to="/context/$id/live" params={{ id: item.space.id }} data-testid="start-live">
                            Start live
                          </Link>
                        ) : (
                          <Link to="/context/$id" params={{ id: item.space.id }}>
                            Add source
                          </Link>
                        )}
                      </div>
                    </article>
                  </li>
                ))}
              </ul>
            ) : spaces ? (
              <div className="dash-empty" data-testid="space-list-empty">
                <p className="dash-empty-title">No Knowledge Spaces yet</p>
                <p>{NO_SPACES_LINE}</p>
                <button type="button" className="dash-new dash-new-inline" data-testid="create-space-empty" onClick={() => openCreate()}>
                  <Plus aria-hidden className="size-4" />
                  Create a Knowledge Space
                </button>
              </div>
            ) : (
              <p className="dash-waiting">Loading Knowledge Spaces…</p>
            )}
          </section>

          <BetaPrivacyNotice />
        </main>
    </>
  );
}

function GoLiveCard({ space, onCreate }: { space: SpaceSummary | null; onCreate: () => void }) {
  if (!space) {
    return (
      <article className="dash-card dash-card-dark">
        <AudioLines aria-hidden className="size-5" />
        <h2>Go live</h2>
        <p>Create a Knowledge Space first. Live cites that material during a meeting, or stays silent.</p>
        <button type="button" className="dash-card-btn" onClick={onCreate}>
          Create a space <ArrowRight aria-hidden className="size-4" />
        </button>
      </article>
    );
  }

  if (space.status === "indexing") {
    return (
      <article className="dash-card dash-card-dark">
        <AudioLines aria-hidden className="size-5" />
        <h2>Indexing</h2>
        <p>{space.space.name} is still indexing. Live opens when that finishes. No progress is estimated.</p>
        <Link to="/context/$id" params={{ id: space.space.id }} className="dash-card-btn">
          Open space <ArrowRight aria-hidden className="size-4" />
        </Link>
      </article>
    );
  }

  if (space.status === "error") {
    return (
      <article className="dash-card dash-card-dark">
        <AudioLines aria-hidden className="size-5" />
        <h2>Indexing did not finish</h2>
        <p>{space.space.name} needs another look before a live session.</p>
        <Link to="/context/$id" params={{ id: space.space.id }} className="dash-card-btn">
          Open space <ArrowRight aria-hidden className="size-4" />
        </Link>
      </article>
    );
  }

  if (!spaceHasSources(space)) {
    return (
      <article className="dash-card dash-card-dark">
        <AudioLines aria-hidden className="size-5" />
        <h2>Go live</h2>
        <p>Add a source to {space.space.name} before starting a session.</p>
        <Link to="/context/$id" params={{ id: space.space.id }} className="dash-card-btn">
          Add sources <ArrowRight aria-hidden className="size-4" />
        </Link>
      </article>
    );
  }

  return (
    <article className="dash-card dash-card-dark">
      <AudioLines aria-hidden className="size-5" />
      <h2>Go live</h2>
      <p>Get cited answers during your next meeting. If your files do not support an answer, MeetHint stays silent.</p>
      <Link to="/context/$id/live" params={{ id: space.space.id }} className="dash-card-btn">
        Start session <ArrowRight aria-hidden className="size-4" />
      </Link>
    </article>
  );
}

function AskCard({ space, onSample }: { space: SpaceSummary | null; onSample: () => void }) {
  if (!space) {
    return (
      <article className="dash-card dash-card-soft">
        <Sparkles aria-hidden className="size-5" />
        <h2>Ask Hint</h2>
        <p>Try a sample question, or create a Knowledge Space to search your own files.</p>
        <button type="button" className="dash-card-btn dash-card-btn-soft" onClick={onSample}>
          Try a sample <ArrowRight aria-hidden className="size-4" />
        </button>
      </article>
    );
  }

  if (space.status !== "ready" || !spaceHasSources(space)) {
    return (
      <article className="dash-card dash-card-soft">
        <Sparkles aria-hidden className="size-5" />
        <h2>Ask Hint</h2>
        <p>
          {space.status === "indexing"
            ? `${space.space.name} is indexing. Questions wait until it is ready.`
            : space.status === "error"
              ? `Fix indexing for ${space.space.name} before asking.`
              : `Add sources to ${space.space.name} before asking.`}
        </p>
        <Link to="/context/$id" params={{ id: space.space.id }} className="dash-card-btn dash-card-btn-soft">
          Open space <ArrowRight aria-hidden className="size-4" />
        </Link>
      </article>
    );
  }

  return (
    <article className="dash-card dash-card-soft">
      <Sparkles aria-hidden className="size-5" />
      <h2>Ask Hint</h2>
      <p>Search {space.space.name} before a meeting. Answers cite a line from your files, or stay silent.</p>
      <Link to="/context/$id/ask" params={{ id: space.space.id }} className="dash-card-btn dash-card-btn-soft">
        Ask a question <ArrowRight aria-hidden className="size-4" />
      </Link>
    </article>
  );
}
