import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, FileText, Folder, FolderPlus, Menu, MoreHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  combineAddOutcomes,
  describeAddStep,
  marksFromSources,
  type AddOutcome,
} from "@/components/add-material-outcome";
import { DashFrame, useDashNav } from "@/components/dash-frame";
import { IndexSummaryNote } from "@/components/index-summary-note";
import { GitHubConnect } from "@/components/github-connect";
import { MaterialUploadPanel } from "@/components/material-upload-panel";
import { splitMaterialFiles } from "@/lib/material-upload";
import { FolderPickerFields } from "@/components/review-pack-dialog";
import { useFolderPicker } from "@/components/use-folder-picker";
import type { FolderLoadOptions } from "@/lib/repo/folder";
import { getContextRepository } from "@/lib/context/service";
import type { SpaceRecord } from "@/lib/context/space-types";
import type { StoredSource } from "@/lib/context/types";
import { useAccountVaultReady } from "@/lib/auth/account-session";
import { useMeetHint } from "@/lib/store";
import { ThemeToggle } from "@/components/theme-toggle";
import { persistActiveSpaceId } from "@/lib/context/migration";
import { listedButNotIndexed } from "@/lib/spaces/device-space";
import { COLLAPSE_AFTER, spaceOverview, type SpaceSourceGroup } from "@/lib/spaces/source-overview";
import { SpaceMeetings } from "@/components/space-meetings";

type IndexFacts = { skipped: number; outdated: number };
type IndexLedger = { chunkCount: number; indexedAt: number };

function kindLabel(kind: SpaceSourceGroup["kind"]): string {
  if (kind === "pdf") return "Document";
  if (kind === "meeting") return "Meeting notes";
  if (kind === "diagram") return "Architecture diagram";
  if (kind === "file") return "Files";
  return "Local repository";
}

function formatIndexed(ms: number | null): string {
  if (ms == null) return "Not indexed";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

type FolderNode = { name: string; path: string; files: string[]; children: FolderNode[] };

function buildTree(paths: string[]): FolderNode {
  const root: FolderNode = { name: "", path: "", files: [], children: [] };
  for (const path of paths) {
    const parts = path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((part, index) => {
      const next = node.path ? `${node.path}/${part}` : part;
      if (index === parts.length - 1) {
        node.files.push(part);
        return;
      }
      let child = node.children.find((item) => item.name === part);
      if (!child) {
        child = { name: part, path: next, files: [], children: [] };
        node.children.push(child);
      }
      node = child;
    });
  }
  return root;
}

function FileTree({ paths, query, startOpen }: { paths: string[]; query: string; startOpen?: boolean }) {
  const needle = query.trim().toLowerCase();
  const shown = needle ? paths.filter((path) => path.toLowerCase().includes(needle)) : paths;
  const tree = useMemo(() => buildTree(shown), [shown]);
  if (shown.length === 0) return <p className="space-tree-empty">No files match that filter.</p>;
  return (
    <ul className="space-tree">
      {tree.children.map((folder) => (
        <TreeFolder key={folder.path} node={folder} open={startOpen} />
      ))}
      {tree.files.map((file) => (
        <li key={file}>
          <span className="space-file">
            <FileText aria-hidden className="size-3.5" />
            {file}
          </span>
        </li>
      ))}
    </ul>
  );
}

function SourceGroupRow({ group, filter }: { group: SpaceSourceGroup; filter: string }) {
  const long = group.paths.length > COLLAPSE_AFTER;
  const [opened, setOpened] = useState(false);
  const filtering = filter.trim().length > 0;
  const showTree = !long || opened || filtering;
  const count = `${group.paths.length} file${group.paths.length === 1 ? "" : "s"}`;
  const head = (
    <div className="space-source-head">
      <Folder aria-hidden className="size-4" />
      <div>
        <p>{group.label}</p>
        <span>
          {kindLabel(group.kind)} · {count}
        </span>
      </div>
    </div>
  );
  return (
    <li data-source-row="true">
      {long ? (
        <details
          className="space-source-group"
          {...(filtering ? { open: true } : {})}
          onToggle={(event) => setOpened(event.currentTarget.open)}
        >
          <summary>{head}</summary>
          {showTree ? <FileTree paths={group.paths} query={filter} /> : null}
        </details>
      ) : (
        <>
          {head}
          <FileTree paths={group.paths} query={filter} startOpen />
        </>
      )}
    </li>
  );
}

function TreeFolder({ node, open }: { node: FolderNode; open?: boolean }) {
  const [expanded, setExpanded] = useState(Boolean(open));
  return (
    <li>
      <button type="button" className="space-folder" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
        <ChevronRight aria-hidden className="size-3.5" data-open={expanded ? "true" : "false"} />
        <Folder aria-hidden className="size-3.5" />
        {node.name}
      </button>
      {expanded ? (
        <ul>
          {node.children.map((child) => (
            <TreeFolder key={child.path} node={child} />
          ))}
          {node.files.map((file) => (
            <li key={`${node.path}/${file}`}>
              <span className="space-file">
                <FileText aria-hidden className="size-3.5" />
                {file}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function ContextDetail({ id }: { id: string }) {
  return (
    <DashFrame activeSpaceId={id}>
      <DetailBody id={id} />
    </DashFrame>
  );
}

function DetailBody({ id }: { id: string }) {
  const navigate = useNavigate();
  const { navOpen, setNavOpen } = useDashNav();
  const folderPicker = useFolderPicker();
  const [space, setSpace] = useState<SpaceRecord | null>(null);
  const [sources, setSources] = useState<StoredSource[]>([]);
  const [status, setStatus] = useState<"ready" | "indexing" | "error">("ready");
  const [missing, setMissing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [editingNote, setEditingNote] = useState(false);
  const [draftNote, setDraftNote] = useState("");
  const [description, setDescription] = useState("");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<AddOutcome | null>(null);
  const [facts, setFacts] = useState<IndexFacts>({ skipped: 0, outdated: 0 });
  const [ledgers, setLedgers] = useState<IndexLedger[]>([]);
  const [skippedPaths, setSkippedPaths] = useState<{ path: string; reason: string }[]>([]);
  const [filter, setFilter] = useState("");

  const { ready: vaultReady } = useAccountVaultReady();
  const attachFolderToContext = useMeetHint((s) => s.attachFolderToContext);
  const addPdfFiles = useMeetHint((s) => s.addPdfFiles);
  const deleteStoredContext = useMeetHint((s) => s.deleteStoredContext);
  const activeContextId = useMeetHint((s) => s.activeContextId);
  const loadingFolder = useMeetHint((s) => s.loadingFolder);
  const folderError = useMeetHint((s) => s.folderError);
  const primaryContextId = space?.primaryContextId ?? id;
  const overview = useMemo(() => spaceOverview(sources, ledgers), [sources, ledgers]);

  async function load(): Promise<StoredSource[] | null> {
    const repo = getContextRepository();
    let record = await repo.getSpace(id);
    if (!record) {
      const context = await repo.getContext(id);
      if (!context) {
        setMissing(true);
        return null;
      }
      record =
        (await repo.getSpace(context.id)) ??
        (await repo.createSpace({
          id: context.id,
          name: context.name,
          memberContextIds: [context.id],
          primaryContextId: context.id,
        }));
    }
    const memberSources = (
      await Promise.all(record.memberContextIds.map((contextId) => repo.listSources(contextId)))
    ).flat();
    const members = await Promise.all(record.memberContextIds.map((contextId) => repo.getContext(contextId)));
    const nextStatus = members.some((row) => row?.status === "error")
      ? "error"
      : members.some((row) => row?.status === "indexing")
        ? "indexing"
        : "ready";
    let skipped = 0;
    let outdated = 0;
    const skippedList: { path: string; reason: string }[] = [];
    const nextLedgers: IndexLedger[] = [];
    for (const member of members) {
      if (!member) continue;
      outdated += member.recentChanges?.length ?? 0;
      for (const item of member.notLoaded ?? []) {
        skipped += item.count ?? 1;
        skippedList.push({ path: item.path, reason: item.reason });
      }
      const indexed = await repo.listIndexed(member.id);
      for (const ledger of indexed) nextLedgers.push({ chunkCount: ledger.chunkCount, indexedAt: ledger.indexedAt });
    }
    const primary = members.find((row) => row?.id === record.primaryContextId) ?? members.find(Boolean);
    setDescription(primary?.description ?? "");
    setFacts({ skipped, outdated });
    setLedgers(nextLedgers);
    setSkippedPaths(skippedList);
    setSpace(record);
    setSources(memberSources);
    setStatus(nextStatus);
    persistActiveSpaceId(record.id);
    return memberSources;
  }

  async function runStep(kind: "files" | "pdfs", before: StoredSource[], action: () => Promise<unknown>) {
    const contextErrorBefore = useMeetHint.getState().contextError;
    let threw = false;
    try {
      await action();
    } catch {
      threw = true;
    }
    const state = useMeetHint.getState();
    const stepFolderError = state.folderError;
    const contextError = state.contextError !== contextErrorBefore ? state.contextError : null;
    const after = (await load().catch(() => null)) ?? before;
    return {
      after,
      outcome: describeAddStep({
        kind,
        before: marksFromSources(before),
        after: marksFromSources(after),
        folderError: stepFolderError,
        contextError,
        threw,
      }),
    };
  }

  async function addFilesStep(files: File[], before: StoredSource[], options?: FolderLoadOptions) {
    return runStep("files", before, () => attachFolderToContext(primaryContextId, files, options));
  }

  async function addPdfStep(files: File[], before: StoredSource[]) {
    return runStep("pdfs", before, async () => {
      const state = useMeetHint.getState();
      if (space && state.activeContextId !== primaryContextId) {
        await state.activateSpace(space.id);
      }
      if (useMeetHint.getState().activeContextId !== primaryContextId) {
        useMeetHint.setState({ folderError: "Could not open this Knowledge Space. Reload the page and try again." });
        return;
      }
      useMeetHint.setState({ folderError: null });
      await addPdfFiles(files);
    });
  }

  async function addMaterial(files: File[], pdfs: File[], options?: FolderLoadOptions) {
    if (adding || (files.length === 0 && pdfs.length === 0)) return;
    setAdding(true);
    setNotice(null);
    const outcomes: AddOutcome[] = [];
    try {
      let current = sources;
      if (files.length > 0) {
        const step = await addFilesStep(files, current, options);
        outcomes.push(step.outcome);
        current = step.after;
      }
      if (pdfs.length > 0) {
        const step = await addPdfStep(pdfs, current);
        outcomes.push(step.outcome);
        current = step.after;
      }
      const combined = combineAddOutcomes(outcomes);
      if (combined?.tone === "ok") {
        const count = current.length;
        setNotice({ tone: "ok", text: `Material added. ${count} file${count === 1 ? "" : "s"} in this space.` });
      } else {
        setNotice(combined);
      }
    } finally {
      setAdding(false);
    }
  }

  useEffect(() => {
    if (!vaultReady) return;
    void load();
  }, [id, vaultReady, loadingFolder]);

  useEffect(() => {
    if (!listedButNotIndexed(sources, overview.chunkCount)) return;
    if (window.location.hash.replace(/^#/, "") !== "index-local") return;
    document.getElementById("index-local")?.scrollIntoView({ block: "start" });
  }, [sources, overview.chunkCount]);

  async function saveName() {
    const name = draftName.trim();
    if (!space || !name) return;
    const repo = getContextRepository();
    const next = await repo.patchSpace(space.id, { name });
    await repo.patchContext(primaryContextId, { name }).catch(() => undefined);
    setSpace(next);
    void import("@/lib/spaces/account-sync").then((sync) => sync.schedulePublishSpace(next.id));
    setRenaming(false);
    useMeetHint.setState((state) => ({ spaceCatalogEpoch: state.spaceCatalogEpoch + 1 }));
  }

  async function saveNote() {
    const repo = getContextRepository();
    const next = await repo.patchContext(primaryContextId, { description: draftNote.trim() || undefined });
    setDescription(next.description ?? "");
    if (space) {
      const touched = await repo.patchSpace(space.id, { name: space.name });
      setSpace(touched);
      void import("@/lib/spaces/account-sync").then((sync) => sync.schedulePublishSpace(touched.id));
    }
    setEditingNote(false);
  }

  if (missing) {
    return (
      <main className="space-y-4 py-10" data-testid="space-missing">
        <h1 className="ds-display">That Knowledge Space is gone.</h1>
        <Link to="/home" className="text-accent hover:underline">
          Back to Knowledge Spaces
        </Link>
      </main>
    );
  }

  if (!space) {
    return <p className="py-10 text-sm text-muted">Opening Knowledge Space…</p>;
  }

  const liveHere = activeContextId === space.id || activeContextId === id;
  const indexingNow = Boolean(liveHere && loadingFolder);
  const hasSources = sources.length > 0;
  const listedOnly = overview.listedOnly;
  const failed = hasSources && status === "error" && !indexingNow;
  const canUse = hasSources && !listedOnly && !indexingNow && !failed;
  const phaseLabel = indexingNow
    ? "Indexing"
    : listedOnly
      ? "Not indexed on this device"
    : !hasSources
      ? "No sources connected"
      : failed
        ? "Indexing did not finish"
        : facts.outdated > 0
          ? "Outdated"
          : facts.skipped > 0 && overview.chunkCount > 0
            ? "Partially ready"
            : "Ready to use";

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
          Knowledge Spaces <span aria-hidden>/</span> {space.name}
        </p>
        <div className="dash-top-actions">
          <ThemeToggle />
        </div>
      </header>
      <main id="dash-content" className="dash-content space-workspace" data-testid="space-detail">
        <div className="space-head">
          <div className="space-identity">
            <span className="space-mark" aria-hidden>
              <Folder className="size-4" />
            </span>
            <div>
              {renaming ? (
                <form
                  className="space-rename"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveName();
                  }}
                >
                  <input value={draftName} onChange={(event) => setDraftName(event.target.value)} aria-label="Space name" />
                  <button type="submit">Save</button>
                  <button type="button" onClick={() => setRenaming(false)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <h1>{space.name}</h1>
              )}
              <p className="space-phase" data-phase={indexingNow ? "indexing" : listedOnly ? "listed" : !hasSources ? "empty" : failed ? "failed" : phaseLabel === "Ready to use" ? "ready" : "partial"}>
                <span aria-hidden />
                {phaseLabel}
              </p>
              {description ? <p className="space-note">{description}</p> : null}
            </div>
          </div>
          <div className="space-menu">
            <button
              type="button"
              className="dash-icon-btn"
              aria-expanded={menuOpen}
              aria-label="Space settings"
              data-testid="space-settings"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MoreHorizontal aria-hidden className="size-4" />
            </button>
            {menuOpen ? (
              <div className="space-menu-panel" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDraftName(space.name);
                    setRenaming(true);
                    setMenuOpen(false);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDraftNote(description);
                    setEditingNote(true);
                    setMenuOpen(false);
                  }}
                >
                  Edit description
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="delete-space"
                  onClick={() => {
                    setConfirmDelete(true);
                    setMenuOpen(false);
                  }}
                >
                  Delete Knowledge Space
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {editingNote ? (
          <form
            className="space-note-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveNote();
            }}
          >
            <label htmlFor="space-description">Description</label>
            <textarea id="space-description" value={draftNote} onChange={(event) => setDraftNote(event.target.value)} rows={3} />
            <div>
              <button type="submit">Save description</button>
              <button type="button" onClick={() => setEditingNote(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : null}

        {confirmDelete ? (
          <div className="space-confirm" role="alertdialog" aria-label="Delete Knowledge Space">
            <p>Delete this Knowledge Space and its sources on this device?</p>
            <button
              type="button"
              data-testid="confirm-delete"
              onClick={async () => {
                await deleteStoredContext(space.id);
                void navigate({ to: "/home" });
              }}
            >
              Delete
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </div>
        ) : null}

        {indexingNow ? <IndexSummaryNote /> : null}
        {liveHere && !loadingFolder && folderError ? (
          <p className="space-alert" role="alert">
            {folderError}
          </p>
        ) : null}

        {hasSources ? (
          <dl className="space-stats">
            <div>
              <dt>Files</dt>
              <dd>{overview.fileCount.toLocaleString("en-US")}</dd>
            </div>
            <div>
              <dt>Chunks</dt>
              <dd>{overview.chunkCount.toLocaleString("en-US")}</dd>
            </div>
            <div>
              <dt>Last indexed</dt>
              <dd className={overview.lastIndexedAt == null ? "space-stat-quiet" : undefined}>{formatIndexed(overview.lastIndexedAt)}</dd>
            </div>
          </dl>
        ) : null}

        {listedOnly && !indexingNow ? (
          <section className="space-empty scroll-mt-24" id="index-local" data-testid="space-not-indexed">
            <FolderPlus aria-hidden className="size-5" />
            <h2>Sources are listed but not indexed on this device. Add the local folder to enable search.</h2>
            <ul className="space-listed">
              {overview.groups.slice(0, 8).map((group) => (
                <li key={group.key}>
                  {group.label} · {group.paths.length} file{group.paths.length === 1 ? "" : "s"}
                </li>
              ))}
              {overview.groups.length > 8 ? <li>{overview.groups.length - 8} more folders</li> : null}
            </ul>
            <MaterialUploadPanel
              presentation="space"
              filesAction="Add source"
              folderAction="Index local folder"
              disabled={adding}
              folderReading={folderPicker.reading}
              onFolderClick={() => void folderPicker.offerFolder()}
              onFiles={(files) => addMaterial(files, [])}
              onPdfs={(files) => addMaterial([], files)}
              onAdd={(files, pdfs) => addMaterial(files, pdfs)}
              onFolderDrop={(files, detail) => folderPicker.acceptList(files, detail)}
            />
            <p className="space-local">Search stays quiet until those files are indexed on this device.</p>
          </section>
        ) : !hasSources && !indexingNow ? (
          <section className="space-empty">
            <FolderPlus aria-hidden className="size-5" />
            <h2>Give MeetHint something to work with.</h2>
            <p>Add your project files, documents or codebase to start getting source-backed answers.</p>
            <MaterialUploadPanel
              presentation="space"
              disabled={adding}
              folderReading={folderPicker.reading}
              onFolderClick={() => void folderPicker.offerFolder()}
              onFiles={(files) => addMaterial(files, [])}
              onPdfs={(files) => addMaterial([], files)}
              onAdd={(files, pdfs) => addMaterial(files, pdfs)}
              onFolderDrop={(files, detail) => folderPicker.acceptList(files, detail)}
            />
            <GitHubConnect
              disabled={adding}
              onFiles={(files) => {
                const split = splitMaterialFiles(files);
                void addMaterial(split.other, split.pdfs);
              }}
            />
            <p className="space-local">Your material is indexed in your browser.</p>
          </section>
        ) : (
          <>
            <div className="space-actions">
              {canUse ? (
                <Link to="/context/$id/live" params={{ id: space.id }} className="space-action space-action-primary" data-testid="start-live">
                  Go live
                </Link>
              ) : (
                <button type="button" className="space-action" disabled>
                  Go live
                </button>
              )}
              {canUse ? (
                <Link to="/context/$id/ask" params={{ id: space.id }} className="space-action">
                  Ask Hint
                </Link>
              ) : (
                <button type="button" className="space-action" disabled>
                  Ask Hint
                </button>
              )}
              <MaterialUploadPanel
                presentation="bar"
                disabled={adding}
                folderReading={folderPicker.reading}
                onFolderClick={() => void folderPicker.offerFolder()}
                onFiles={(files) => addMaterial(files, [])}
                onPdfs={(files) => addMaterial([], files)}
                onAdd={(files, pdfs) => addMaterial(files, pdfs)}
                onFolderDrop={(files, detail) => folderPicker.acceptList(files, detail)}
              />
            </div>

            <section className="space-sources">
              <div className="space-sources-head">
                <h2>Knowledge sources</h2>
                <input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Filter files"
                  aria-label="Filter files"
                />
              </div>
              <ul data-testid="space-source-list">
                {overview.groups
                  .filter((group) => {
                    const needle = filter.trim().toLowerCase();
                    if (!needle) return true;
                    return (
                      group.label.toLowerCase().includes(needle) ||
                      group.paths.some((path) => path.toLowerCase().includes(needle))
                    );
                  })
                  .map((group) => (
                    <SourceGroupRow key={group.key} group={group} filter={filter} />
                  ))}
              </ul>
              {facts.skipped > 0 ? (
                <details className="space-skipped">
                  <summary>Skipped files</summary>
                  <ul>
                    {skippedPaths.map((item) => (
                      <li key={`${item.reason}:${item.path}`}>
                        {item.path} · {item.reason}
                      </li>
                    ))}
                  </ul>
                  <button type="button" onClick={() => void folderPicker.offerFolder()}>
                    Try again
                  </button>
                </details>
              ) : null}
              {failed ? (
                <button type="button" className="space-retry" onClick={() => void folderPicker.offerFolder()}>
                  Try again
                </button>
              ) : null}
              <GitHubConnect
                disabled={adding}
                onFiles={(files) => {
                  const split = splitMaterialFiles(files);
                  void addMaterial(split.other, split.pdfs);
                }}
              />
              <p className="space-local">Browser-based indexing</p>
            </section>
          </>
        )}

        <SpaceMeetings spaceId={space.id} />

        {adding ? (
          <p role="status" data-testid="space-adding" className="space-note">
            Adding material…
          </p>
        ) : notice ? (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            data-testid="space-add-notice"
            data-tone={notice.tone}
            className={`space-notice space-notice-${notice.tone}`}
          >
            <p>{notice.text}</p>
            <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}

        <FolderPickerFields
          picker={folderPicker}
          onIndex={(files: File[], options: FolderLoadOptions, pdfs?: File[]) => {
            void addMaterial(files, pdfs ?? [], options);
          }}
        />
      </main>
    </>
  );
}
