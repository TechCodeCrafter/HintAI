import { Link, useNavigate } from "@tanstack/react-router";
import { FolderGit2, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  combineAddOutcomes,
  describeAddStep,
  marksFromSources,
  type AddOutcome,
} from "@/components/add-material-outcome";
import { ContextShell } from "@/components/context-shell";
import { IndexSummaryNote } from "@/components/index-summary-note";
import { MaterialUploadPanel } from "@/components/material-upload-panel";
import { FolderPickerFields } from "@/components/review-pack-dialog";
import { useFolderPicker } from "@/components/use-folder-picker";
import type { FolderLoadOptions } from "@/lib/repo/folder";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { MetricCard } from "@/components/ui/metric-card";
import { PageHeader } from "@/components/ui/page-header";
import { formatSpaceCounts, spaceStatusLabel } from "@/lib/context/kinds";
import { persistActiveSpaceId } from "@/lib/context/migration";
import { getContextRepository } from "@/lib/context/service";
import type { SpaceRecord } from "@/lib/context/space-types";
import type { StoredSource } from "@/lib/context/types";
import { isPdfSource, isTextSource } from "@/lib/context/types";
import { pdfSourceStatus } from "@/lib/document/pdf/source-status";
import { useAccountVaultReady } from "@/lib/auth/account-session";
import { useMeetHint } from "@/lib/store";

type SourceRow = {
  key: string;
  displayName: string;
  sourceType: "repo" | "pdf" | "file";
  path: string;
  fileCount: number;
  status: string;
  statusDetail?: string;
  updatedAt: number;
};

function rowsFromSources(sources: StoredSource[]): SourceRow[] {
  const byBundle = new Map<string, StoredSource[]>();
  for (const source of sources) {
    const bucket = byBundle.get(source.sourceId) ?? [];
    bucket.push(source);
    byBundle.set(source.sourceId, bucket);
  }
  const rows: SourceRow[] = [];
  for (const [sourceId, bundle] of byBundle) {
    const head = bundle[0]!;
    if (isPdfSource(head)) {
      const pdfStatus = pdfSourceStatus(head);
      rows.push({
        key: sourceId,
        displayName: head.displayName,
        sourceType: "pdf",
        path: head.path,
        fileCount: 1,
        status: pdfStatus.short,
        statusDetail: pdfStatus.detail,
        updatedAt: head.updatedAt,
      });
      continue;
    }
    rows.push({
      key: sourceId,
      displayName: head.displayName,
      sourceType: "repo",
      path: head.path,
      fileCount: bundle.length,
      status: "Ready",
      updatedAt: Math.max(...bundle.map((row) => row.updatedAt)),
    });
  }
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

function formatRelativeTime(ts: number): string {
  const delta = Date.now() - ts;
  const minutes = Math.round(delta / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export function ContextDetail({ id }: { id: string }) {
  const navigate = useNavigate();
  const folderPicker = useFolderPicker();
  const [space, setSpace] = useState<SpaceRecord | null>(null);
  const [sources, setSources] = useState<StoredSource[]>([]);
  const [status, setStatus] = useState<"ready" | "indexing" | "error">("ready");
  const [missing, setMissing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<AddOutcome | null>(null);

  const { ready: vaultReady } = useAccountVaultReady();
  const attachFolderToContext = useMeetHint((s) => s.attachFolderToContext);
  const addPdfFiles = useMeetHint((s) => s.addPdfFiles);
  const deleteStoredContext = useMeetHint((s) => s.deleteStoredContext);
  const activeContextId = useMeetHint((s) => s.activeContextId);
  const loadingFolder = useMeetHint((s) => s.loadingFolder);
  const folderError = useMeetHint((s) => s.folderError);
  const primaryContextId = space?.primaryContextId ?? id;
  const sourceRows = useMemo(() => rowsFromSources(sources), [sources]);
  const totalFiles = useMemo(
    () => sourceRows.reduce((sum, row) => sum + row.fileCount, 0),
    [sourceRows],
  );
  const lastUpdated = useMemo(
    () => (sourceRows.length > 0 ? Math.max(...sourceRows.map((row) => row.updatedAt)) : null),
    [sourceRows],
  );
  const counts = useMemo(() => {
    const repoIds = new Set(sources.filter(isTextSource).map((row) => row.sourceId));
    return { repoCount: repoIds.size, docCount: sources.filter(isPdfSource).length };
  }, [sources]);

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
    setSpace(record);
    setSources(memberSources);
    setStatus(nextStatus);
    persistActiveSpaceId(record.id);
    return memberSources;
  }

  /**
   * Runs one add step and judges it by what changed in this space's stored
   * sources. The store's `contextStatus` stays "ready" after a failed add to a
   * space that already has material, so it cannot tell success from failure;
   * `folderError` is the store's only failure signal and is read right after
   * the step, before a later step can overwrite it.
   */
  async function runStep(kind: "files" | "pdfs", before: StoredSource[], action: () => Promise<unknown>) {
    const contextErrorBefore = useMeetHint.getState().contextError;
    let threw = false;
    try {
      await action();
    } catch {
      threw = true;
    }
    const state = useMeetHint.getState();
    const folderError = state.folderError;
    const contextError = state.contextError !== contextErrorBefore ? state.contextError : null;
    const after = (await load().catch(() => null)) ?? before;
    return {
      after,
      outcome: describeAddStep({
        kind,
        before: marksFromSources(before),
        after: marksFromSources(after),
        folderError,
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
      // addPdfFiles targets whichever space is active. If this one could not be
      // opened, stop rather than add the PDFs to a different space.
      if (useMeetHint.getState().activeContextId !== primaryContextId) {
        useMeetHint.setState({ folderError: "Could not open this Knowledge Space. Reload the page and try again." });
        return;
      }
      // Clear any earlier note (e.g. "no sources yet") so only this step's result is read.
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
        const count = rowsFromSources(current).reduce((sum, row) => sum + row.fileCount, 0);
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

  if (missing) {
    return (
      <ContextShell>
        <main className="space-y-4 py-10" data-testid="space-missing">
          <h1 className="ds-display">That Knowledge Space is gone.</h1>
          <Link to="/home" className="text-accent hover:underline">
            Back to Knowledge Spaces
          </Link>
        </main>
      </ContextShell>
    );
  }

  if (!space) {
    return (
      <ContextShell>
        <p className="py-10 text-sm text-muted">Opening Knowledge Space…</p>
      </ContextShell>
    );
  }

  const liveHere = activeContextId === space.id || activeContextId === id;
  const liveStatus = liveHere && loadingFolder ? "indexing" : status;
  const statusVariant =
    liveStatus === "ready" ? "ready" : liveStatus === "indexing" ? "indexing" : "error";

  return (
    <ContextShell wide>
      <main className="space-y-8" data-testid="space-detail">
        <PageHeader
          overline="Knowledge Space"
          title={space.name}
          description="Manage the material MeetHint uses for answers in this space."
          breadcrumb={
            <Link to="/home" className="text-sm text-muted hover:text-fg">
              ← Knowledge Spaces
            </Link>
          }
          actions={
            <Badge variant={statusVariant} dot>
              {spaceStatusLabel(liveStatus)}
            </Badge>
          }
        />

        {liveHere && loadingFolder ? <IndexSummaryNote /> : null}
        {liveHere && !loadingFolder && folderError ? (
          <p className="text-sm text-warn" role="alert">
            {folderError}
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <Link
            to="/context/$id/ask"
            params={{ id: space.id }}
            className="ds-surface-elevated flex min-h-[5.5rem] flex-col justify-between bg-accent p-4 text-on-accent transition-opacity hover:opacity-95"
          >
            <p className="text-sm font-semibold">Ask</p>
            <p className="text-xs opacity-90">Get an answer now</p>
          </Link>
          {sources.length > 0 ? (
            <Link
              to="/context/$id/live"
              params={{ id: space.id }}
              data-testid="start-live"
              className="ds-surface-elevated flex min-h-[5.5rem] flex-col justify-between p-4 transition-colors hover:border-accent"
            >
              <p className="text-sm font-semibold text-fg">Start live session</p>
              <p className="text-xs text-muted">Talk with your knowledge</p>
            </Link>
          ) : (
            <div className="ds-surface flex min-h-[5.5rem] flex-col justify-between p-4 opacity-55">
              <p className="text-sm font-semibold text-fg">Start live session</p>
              <p className="text-xs text-muted">Add a source first</p>
            </div>
          )}
        </div>

        <MaterialUploadPanel
          disabled={adding}
          folderReading={folderPicker.reading}
          onFolderClick={() => void folderPicker.offerFolder()}
          onFiles={(files) => addMaterial(files, [])}
          onPdfs={(files) => addMaterial([], files)}
          onAdd={(files, pdfs) => addMaterial(files, pdfs)}
          onFolderDrop={(files, detail) => folderPicker.acceptList(files, detail)}
        />

        {adding ? (
          <p role="status" data-testid="space-adding" className="text-sm text-muted">
            Adding material…
          </p>
        ) : notice ? (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            data-testid="space-add-notice"
            data-tone={notice.tone}
            className={
              notice.tone === "ok"
                ? "flex items-start justify-between gap-3 rounded-md border border-line px-4 py-3 text-sm text-fg"
                : notice.tone === "warn"
                  ? "flex items-start justify-between gap-3 rounded-md border border-warn/50 bg-warn/10 px-4 py-3 text-sm text-fg"
                  : "flex items-start justify-between gap-3 rounded-md border border-bad/50 bg-bad/10 px-4 py-3 text-sm text-fg"
            }
          >
            <p>{notice.text}</p>
            <button
              type="button"
              aria-label="Dismiss"
              className="shrink-0 text-muted hover:text-fg"
              onClick={() => setNotice(null)}
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}

        <div className="ds-metric-grid">
          <MetricCard label="Total files" value={totalFiles} detail="Indexed on this device" />
          <MetricCard label="Data sources" value={sourceRows.length} detail={formatSpaceCounts(counts)} />
          <MetricCard
            label="Status"
            value={spaceStatusLabel(liveStatus)}
            detail={
              liveStatus === "ready"
                ? sourceRows.length > 0
                  ? "All sources indexed"
                  : "Nothing indexed yet"
                : liveStatus === "indexing"
                  ? "Indexing in progress"
                  : "Some material could not be indexed"
            }
          />
          <MetricCard
            label="Last updated"
            value={lastUpdated ? formatRelativeTime(lastUpdated) : "—"}
            detail={lastUpdated ? "Most recent source change" : "No sources yet"}
          />
        </div>

        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="ds-section-title">Sources</h2>
              <p className="ds-caption">Manage the content that powers this Knowledge Space.</p>
            </div>
          </div>

          {sourceRows.length === 0 ? (
            <EmptyState
              icon={<FolderGit2 aria-hidden />}
              title="No sources yet"
              description="Add repos, folders, files, or PDFs. MeetHint indexes them locally for cited answers."
            />
          ) : (
            <div className="ds-surface-elevated overflow-hidden">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Files</th>
                    <th>Status</th>
                    <th>Last synced</th>
                  </tr>
                </thead>
                <tbody data-testid="space-source-list">
                  {sourceRows.map((row) => (
                    <tr key={row.key}>
                      <td>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-fg">{row.displayName}</p>
                          <p className="truncate text-xs text-muted">{row.path}</p>
                        </div>
                      </td>
                      <td>
                        <Badge variant="local">{row.sourceType === "pdf" ? "PDF" : "Repository"}</Badge>
                      </td>
                      <td className="tabular-nums text-fg">{row.fileCount}</td>
                      <td>
                        <Badge
                          variant={
                            row.status === "Ready"
                              ? "ready"
                              : row.status === "Waiting" || row.status === "Reading…" || row.status === "Indexing…"
                                ? "indexing"
                                : "error"
                          }
                          dot
                          title={row.statusDetail}
                        >
                          {row.status}
                        </Badge>
                      </td>
                      <td className="text-muted">{formatRelativeTime(row.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="border-t border-line pt-6" data-testid="space-menu">
          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-body">Delete this Knowledge Space and its sources on this device?</p>
              <button
                type="button"
                className="mh-cta bg-bad border-bad"
                data-testid="confirm-delete"
                onClick={async () => {
                  await deleteStoredContext(space.id);
                  void navigate({ to: "/home" });
                }}
              >
                Delete
              </button>
              <button type="button" className="text-xs text-muted hover:text-fg" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="delete-space"
              className="inline-flex h-11 items-center gap-2 text-xs text-muted hover:text-bad"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="size-3.5" />
              Delete Knowledge Space
            </button>
          )}
        </div>

        <FolderPickerFields
          picker={folderPicker}
          onIndex={(files: File[], options: FolderLoadOptions, pdfs?: File[]) => {
            void addMaterial(files, pdfs ?? [], options);
          }}
        />
      </main>
    </ContextShell>
  );
}
