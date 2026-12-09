import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { ArrowRight, ArrowUp, AudioLines, Folder, House, Menu, PanelLeft, Plus, Search, Sparkles, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { AuthChrome } from "@/components/auth-chrome";
import { CreateSpaceModal } from "@/components/create-space-modal";
import { BetaPrivacyNotice } from "@/components/beta-privacy-notice";
import { HomeProof } from "@/components/home-proof";
import { MeetHintMark } from "@/components/meethint-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { NO_SPACES_LINE } from "@/lib/product-loop";
import { formatSpaceCounts, spaceHasSources, spaceStatusLabel } from "@/lib/context/kinds";
import { migrateLegacyPack, readSavedPack } from "@/lib/context/migration";
import { listSpaceSummaries, type SpaceSummary } from "@/lib/context/service";
import { useAccountVaultReady } from "@/lib/auth/account-session";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useMeetHint } from "@/lib/store";

const SIDEBAR_KEY = "meethint.home.sidebar";
const PENDING_QUESTION_KEY = "meethint.pendingQuestion";

export function ContextHome() {
  const navigate = useNavigate();
  const { ready: vaultReady, accountId } = useAccountVaultReady();
  const { user } = useCurrentUserState();
  const spaceCatalogEpoch = useMeetHint((s) => s.spaceCatalogEpoch);
  const locationHash = useRouterState({ select: (s) => s.location.hash });
  const [spaces, setSpaces] = useState<SpaceSummary[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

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
    try {
      setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "collapsed");
    } catch {
      /* preference only */
    }
  }, []);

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

  function toggleCollapsed() {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? "collapsed" : "open");
      } catch {
        /* preference only */
      }
      return next;
    });
  }

  function scrollToId(id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    const scroller = document.scrollingElement ?? document.documentElement;
    const top = target.getBoundingClientRect().top + scroller.scrollTop - 24;
    scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }

  function focusAsk() {
    setNavOpen(false);
    scrollToId("ask");
    const field =
      document.getElementById("dash-composer") ??
      document.querySelector<HTMLElement>('[data-testid="search-input"]');
    field?.focus();
  }

  function openSpace(id: string) {
    setSelectedId(id);
    setNavOpen(false);
    void navigate({ to: "/context/$id", params: { id } });
  }

  function showKnowledge() {
    setNavOpen(false);
    scrollToId("knowledge-spaces");
    if (window.location.hash !== "#knowledge-spaces") {
      void navigate({ to: "/home", hash: "knowledge-spaces", replace: true });
    }
  }

  const selected = spaces?.find((item) => item.space.id === selectedId) ?? null;
  const ready = Boolean(selected && selected.status === "ready" && spaceHasSources(selected));
  const accountLabel = user?.primaryEmail || user?.displayName?.trim() || "Personal workspace";

  function openAsk() {
    setNavOpen(false);
    if (!selected) {
      focusAsk();
      return;
    }
    const id = selected.space.id;
    if (selected.status === "ready" && spaceHasSources(selected)) {
      void navigate({ to: "/context/$id/ask", params: { id } });
      return;
    }
    void navigate({ to: "/context/$id", params: { id } });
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
    <div className={navOpen ? "dash is-nav-open" : "dash"}>
      <a className="dash-skip" href="#dash-content">
        Skip to content
      </a>
      <aside className="dash-side" data-collapsed={collapsed ? "true" : "false"} aria-label="Primary">
        <div className="dash-side-top">
          <Link to="/home" className="dash-brand" onClick={() => setNavOpen(false)}>
            <MeetHintMark decorative className="dash-mark" />
            <span className="dash-label">MeetHint</span>
          </Link>
          <button
            type="button"
            className="dash-icon-btn dash-collapse"
            aria-expanded={!collapsed}
            aria-controls="home-nav"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={toggleCollapsed}
          >
            <PanelLeft aria-hidden className="size-4" />
          </button>
          <button type="button" className="dash-icon-btn dash-drawer-close" aria-label="Close menu" onClick={() => setNavOpen(false)}>
            <X aria-hidden className="size-4" />
          </button>
        </div>

        <button
          type="button"
          className="dash-new"
          data-testid="create-space-button"
          onClick={() => {
            setNavOpen(false);
            setCreateOpen(true);
          }}
        >
          <Plus aria-hidden className="size-4" />
          <span className="dash-label">New space</span>
        </button>

        <nav id="home-nav" className="dash-nav" aria-label="MeetHint">
          <Link
            to="/home"
            className="dash-nav-link"
            aria-current="page"
            onClick={(event) => {
              setNavOpen(false);
              if (window.location.pathname === "/home") {
                event.preventDefault();
                const scroller = document.scrollingElement ?? document.documentElement;
                scroller.scrollTo({ top: 0, behavior: "smooth" });
              }
            }}
          >
            <House aria-hidden className="size-4" />
            <span className="dash-label">Home</span>
          </Link>
          <button type="button" className="dash-nav-link" onClick={openAsk}>
            <Sparkles aria-hidden className="size-4" />
            <span className="dash-label">Ask Hint</span>
          </button>
          <button type="button" className="dash-nav-link" onClick={showKnowledge}>
            <Folder aria-hidden className="size-4" />
            <span className="dash-label">Knowledge</span>
          </button>
        </nav>

        <div className="dash-side-spaces">
          <p className="dash-kicker dash-label">Knowledge Spaces</p>
          {spaces && spaces.length > 0 ? (
            <ul className="dash-side-list">
              {spaces.map((item) => {
                const active = item.space.id === selected?.space.id;
                return (
                  <li key={item.space.id}>
                    <button
                      type="button"
                      className="dash-side-space"
                      aria-pressed={active}
                      aria-label={`Select ${item.space.name}`}
                      onClick={() => openSpace(item.space.id)}
                    >
                      <span className="dash-dot" data-status={item.status} aria-hidden />
                      <span className="dash-label dash-ellipsis">{item.space.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="dash-side-empty dash-label">{spaces ? "None yet" : "Loading"}</p>
          )}
        </div>

        <div className="dash-side-foot">
          <a href="/privacy" className="dash-nav-link">
            <span className="dash-label">Privacy</span>
          </a>
          <div className="dash-account">
            <AuthChrome />
            <div className="dash-account-copy dash-label">
              <p className="dash-ellipsis">{accountLabel}</p>
              <p className="dash-account-meta">Private beta</p>
            </div>
          </div>
        </div>
      </aside>

      {navOpen ? (
        <button type="button" className="dash-scrim" aria-label="Close menu" onClick={() => setNavOpen(false)} />
      ) : null}

      <div className="dash-main">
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
            <button type="button" className="dash-create-mobile" onClick={() => setCreateOpen(true)}>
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
            <GoLiveCard space={selected} onCreate={() => setCreateOpen(true)} />
            <AskCard space={selected} onSample={focusAsk} />
          </section>

          <section id="ask" className="dash-composer-wrap scroll-mt-24">
            {spaces && spaces.length === 0 ? (
              <div className="dash-proof">
                <p className="dash-kicker">Sample pack</p>
                <p className="dash-proof-note">
                  These questions use the built-in demo. Create a Knowledge Space to search your own files.
                </p>
                <HomeProof onCreate={() => setCreateOpen(true)} />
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
              <button type="button" className="dash-quiet-link" onClick={() => setCreateOpen(true)}>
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
                      <p className="dash-status" data-status={item.status}>
                        <span className="dash-dot" data-status={item.status} aria-hidden />
                        {spaceStatusLabel(item.status)}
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
                <button type="button" className="dash-new dash-new-inline" data-testid="create-space-empty" onClick={() => setCreateOpen(true)}>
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
      </div>
      <CreateSpaceModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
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
