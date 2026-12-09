import { Ban, ChevronRight, EyeOff, FileCode2, FileText, Folder } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { pathExcluded } from "@/lib/context/exclusions";
import type { PdfStoredSource } from "@/lib/context/types";
import { pdfSourceStatus } from "@/lib/document/pdf/source-status";
import type { RepoFile } from "@/lib/repo/types";
import { FILE_ROW_HEIGHT, rowWindow, WINDOW_FROM } from "@/lib/ui/row-window";

type Row = { kind: "file"; key: string; file: RepoFile } | { kind: "pdf"; key: string; source: PdfStoredSource };

function splitPath(path: string) {
  const slash = path.lastIndexOf("/");
  if (slash < 0) return { name: path, dir: "" };
  return { name: path.slice(slash + 1), dir: path.slice(0, slash) };
}

type FolderNode = { name: string; path: string; folders: FolderNode[]; files: Row[] };

function buildTree(rows: Row[]): FolderNode {
  const root: FolderNode = { name: "", path: "", folders: [], files: [] };
  const dirs = new Map<string, FolderNode>([["", root]]);
  function ensure(path: string): FolderNode {
    const found = dirs.get(path);
    if (found) return found;
    const slash = path.lastIndexOf("/");
    const parentPath = slash < 0 ? "" : path.slice(0, slash);
    const node: FolderNode = {
      name: slash < 0 ? path : path.slice(slash + 1),
      path,
      folders: [],
      files: [],
    };
    dirs.set(path, node);
    ensure(parentPath).folders.push(node);
    return node;
  }
  for (const row of rows) {
    const path = row.kind === "file" ? row.file.path : row.source.path;
    const slash = path.lastIndexOf("/");
    ensure(slash < 0 ? "" : path.slice(0, slash)).files.push(row);
  }
  const sortNode = (node: FolderNode) => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name));
    node.folders.forEach(sortNode);
  };
  sortNode(root);
  return root;
}

function openFolders(path: string | null): string[] {
  if (!path) return [];
  const open: string[] = [];
  let rest = path;
  while (rest.includes("/")) {
    rest = rest.slice(0, rest.lastIndexOf("/"));
    open.push(rest);
  }
  return open;
}

/**
 * The files of a space, one row each, with the control that leaves a file
 * out of search.
 *
 * A repository has thousands of files, and this list sits beside the answer:
 * every answer opens the file it cites, which re-renders the list. So it is
 * memoized on what it shows, and past `WINDOW_FROM` rows it draws only the
 * rows on screen. Rows have one height, so the scroll bar is the same as if
 * every row were there.
 */
export const SourceFileList = memo(function SourceFileList({
  files,
  pdfs,
  excludePatterns,
  activePath,
  activePdfId,
  onOpenFile,
  onOpenPdf,
  onToggleExclusion,
}: {
  files: RepoFile[];
  pdfs: PdfStoredSource[];
  excludePatterns: string[];
  /** The text file open in the viewer, or null when a PDF is. */
  activePath: string | null;
  activePdfId: string | null;
  onOpenFile: (path: string) => void;
  onOpenPdf: (id: string) => void;
  onToggleExclusion: (path: string) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const rows = useMemo<Row[]>(
    () => [
      ...files.map((file): Row => ({ kind: "file", key: `f:${file.path}`, file })),
      ...pdfs.map((source): Row => ({ kind: "pdf", key: `p:${source.id}`, source })),
    ],
    [files, pdfs],
  );
  const windowed = rows.length > WINDOW_FROM;
  const [view, setView] = useState({ top: 0, height: 0 });

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !windowed) return;
    const read = () =>
      setView((current) =>
        current.top === list.scrollTop && current.height === list.clientHeight
          ? current
          : { top: list.scrollTop, height: list.clientHeight },
      );
    read();
    list.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(list);
    return () => {
      list.removeEventListener("scroll", read);
      observer?.disconnect();
    };
  }, [windowed]);

  // Keep the open file's row on screen. In a windowed list that row may not
  // be drawn, so the scroll position is worked out from its place in the list.
  const activeIndex = useMemo(
    () =>
      rows.findIndex((row) =>
        row.kind === "file" ? activePdfId === null && row.file.path === activePath : row.source.id === activePdfId,
      ),
    [rows, activePath, activePdfId],
  );
  const activeKey = activeIndex >= 0 ? rows[activeIndex].key : null;
  useEffect(() => {
    const list = listRef.current;
    if (!list || activeKey === null) return;
    if (!windowed) {
      list.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
      return;
    }
    const top = activeIndex * FILE_ROW_HEIGHT;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + FILE_ROW_HEIGHT > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + FILE_ROW_HEIGHT - list.clientHeight;
    }
    // `activeIndex` follows `activeKey`; a filter that moves the row is not a reason to scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, windowed]);

  const tree = useMemo(() => (rows.length > 1500 ? null : buildTree(rows)), [rows]);
  const [opened, setOpened] = useState<string[]>(() => openFolders(activePath));
  useEffect(() => {
    const next = openFolders(activePath);
    if (next.length === 0) return;
    setOpened((current) => [...new Set([...current, ...next])]);
  }, [activePath]);

  const { start, end } = windowed ? rowWindow(view.top, view.height, rows.length) : { start: 0, end: rows.length };
  const rowStyle = windowed ? { height: FILE_ROW_HEIGHT, paddingBottom: 4 } : undefined;

  function renderRow(row: Row, depth: number) {
    if (row.kind === "file") {
      const path = row.file.path;
      const parts = splitPath(path);
      const excluded = pathExcluded(path, excludePatterns);
      return (
        <li key={row.key} className="file-item min-w-0" style={{ paddingLeft: depth * 12 }}>
          <button
            type="button"
            data-source-kind="file"
            data-source-path={path}
            data-excluded={excluded ? "true" : undefined}
            data-active={activePdfId === null && path === activePath ? "true" : undefined}
            onClick={() => onOpenFile(path)}
            className="file-row flex min-w-0 flex-1 items-center gap-2 px-2.5 text-left"
          >
            <FileCode2 className="size-3.5 shrink-0 text-muted" />
            <span className="file-name min-w-0 flex-1 truncate text-[13px]">
              {excluded ? `${parts.name} · excluded` : parts.name}
            </span>
          </button>
          <button
            type="button"
            className="file-exclude"
            aria-pressed={excluded}
            aria-label={excluded ? `Include ${path} in search` : `Exclude ${path} from search`}
            title={excluded ? "Include in search" : "Exclude from search"}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExclusion(path);
            }}
          >
            {excluded ? <EyeOff className="size-3.5" /> : <Ban className="size-3.5" />}
          </button>
        </li>
      );
    }
    const source = row.source;
    const status = pdfSourceStatus(source);
    const parts = splitPath(source.path);
    const excluded = pathExcluded(source.path, excludePatterns);
    return (
      <li key={row.key} className="file-item min-w-0" style={{ paddingLeft: depth * 12 }}>
        <button
          type="button"
          data-source-kind="pdf"
          data-source-path={source.path}
          data-source-status={source.readiness}
          data-excluded={excluded ? "true" : undefined}
          data-active={activePdfId === source.id ? "true" : undefined}
          title={status.detail}
          onClick={() => onOpenPdf(source.id)}
          className="file-row flex min-w-0 flex-1 items-center gap-2 px-2.5 text-left"
        >
          <FileText className="size-3.5 shrink-0 text-muted" />
          <span className="min-w-0 flex-1">
            <span className="file-name block truncate text-[13px]">{parts.name}</span>
            <span className="file-path block truncate" data-source-label>
              {excluded ? "Excluded from search" : status.short}
            </span>
          </span>
        </button>
        <button
          type="button"
          className="file-exclude"
          aria-pressed={excluded}
          aria-label={excluded ? `Include ${source.path} in search` : `Exclude ${source.path} from search`}
          title={excluded ? "Include in search" : "Exclude from search"}
          onClick={(event) => {
            event.stopPropagation();
            onToggleExclusion(source.path);
          }}
        >
          {excluded ? <EyeOff className="size-3.5" /> : <Ban className="size-3.5" />}
        </button>
      </li>
    );
  }

  function renderFolder(node: FolderNode, depth: number): ReactNode {
    const isOpen = opened.includes(node.path);
    return (
      <li key={node.path || "root"}>
        {node.name ? (
          <button
            type="button"
            className="file-folder"
            style={{ paddingLeft: depth * 12 }}
            aria-expanded={isOpen}
            onClick={() =>
              setOpened((current) =>
                current.includes(node.path) ? current.filter((item) => item !== node.path) : [...current, node.path],
              )
            }
          >
            <ChevronRight className="size-3.5 shrink-0" data-open={isOpen ? "true" : undefined} aria-hidden />
            <Folder className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{node.name}</span>
          </button>
        ) : null}
        {node.name && !isOpen ? null : (
          <ul>
            {node.folders.map((folder) => renderFolder(folder, node.name ? depth + 1 : depth))}
            {node.files.map((row) => renderRow(row, node.name ? depth + 1 : depth))}
          </ul>
        )}
      </li>
    );
  }

  if (tree) {
    return (
      <ul
        className="file-list file-tree min-h-0 min-w-0 flex-1 overflow-auto"
        data-testid="file-list"
        data-row-count={rows.length}
        tabIndex={0}
      >
        {rows.length === 0 ? <li className="px-2 py-3 text-xs text-muted">No files match that filter.</li> : renderFolder(tree, 0)}
      </ul>
    );
  }

  return (
    <ul
      ref={listRef}
      className={windowed ? "file-list min-h-0 min-w-0 flex-1 overflow-auto" : "file-list min-h-0 min-w-0 flex-1 space-y-1 overflow-auto"}
      data-testid="file-list"
      data-windowed={windowed ? "true" : undefined}
      data-row-count={rows.length}
      tabIndex={0}
    >
      {rows.length === 0 ? <li className="px-2 py-3 text-xs text-muted">No files match that filter.</li> : null}
      {windowed && start > 0 ? <li aria-hidden="true" style={{ height: start * FILE_ROW_HEIGHT }} /> : null}
      {rows.slice(start, end).map((row) => {
        if (row.kind === "file") {
          const path = row.file.path;
          const parts = splitPath(path);
          const excluded = pathExcluded(path, excludePatterns);
          return (
            <li key={row.key} className="file-item min-w-0" style={rowStyle}>
              <button
                type="button"
                data-source-kind="file"
                data-source-path={path}
                data-excluded={excluded ? "true" : undefined}
                data-active={activePdfId === null && path === activePath ? "true" : undefined}
                onClick={() => onOpenFile(path)}
                className="file-row flex min-w-0 flex-1 items-center gap-2 px-2.5 text-left"
              >
                <FileCode2 className="size-3.5 shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="file-name block truncate text-[13px]">{parts.name}</span>
                  <span className="file-path block truncate">{excluded ? "Excluded from search" : parts.dir}</span>
                </span>
              </button>
              <button
                type="button"
                className="file-exclude"
                aria-pressed={excluded}
                aria-label={excluded ? `Include ${path} in search` : `Exclude ${path} from search`}
                title={excluded ? "Include in search" : "Exclude from search"}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleExclusion(path);
                }}
              >
                {excluded ? <EyeOff className="size-3.5" /> : <Ban className="size-3.5" />}
              </button>
            </li>
          );
        }
        const source = row.source;
        const status = pdfSourceStatus(source);
        const parts = splitPath(source.path);
        const excluded = pathExcluded(source.path, excludePatterns);
        return (
          <li key={row.key} className="file-item min-w-0" style={rowStyle}>
            <button
              type="button"
              data-source-kind="pdf"
              data-source-path={source.path}
              data-source-status={source.readiness}
              data-excluded={excluded ? "true" : undefined}
              data-active={activePdfId === source.id ? "true" : undefined}
              title={status.detail}
              onClick={() => onOpenPdf(source.id)}
              className="file-row flex min-w-0 flex-1 items-center gap-2 px-2.5 text-left"
            >
              <FileText className="size-3.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="file-name block truncate text-[13px]">{parts.name}</span>
                <span className="file-path block truncate" data-source-label>
                  {excluded
                    ? "Excluded from search"
                    : source.lastFailedNote && source.readiness === "ready"
                      ? "Update failed"
                      : status.short !== "Ready"
                        ? status.short
                        : parts.dir || "Ready"}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="file-exclude"
              aria-pressed={excluded}
              aria-label={excluded ? `Include ${source.path} in search` : `Exclude ${source.path} from search`}
              title={excluded ? "Include in search" : "Exclude from search"}
              onClick={(event) => {
                event.stopPropagation();
                onToggleExclusion(source.path);
              }}
            >
              {excluded ? <EyeOff className="size-3.5" /> : <Ban className="size-3.5" />}
            </button>
          </li>
        );
      })}
      {windowed && end < rows.length ? (
        <li aria-hidden="true" style={{ height: (rows.length - end) * FILE_ROW_HEIGHT }} />
      ) : null}
    </ul>
  );
});
