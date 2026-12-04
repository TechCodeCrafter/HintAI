"use client";

import { useCallback, useEffect, useState } from "react";
import { Calendar, FileText, FolderOpen, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { getActivityLogRepository } from "@/lib/activity-log/repository";
import {
  formatTimestamp,
  newActivityLogEntry,
  type ActivityLogEntry,
} from "@/lib/activity-log/types";
import {
  hasFolderHandle,
  isFileSyncEnabled,
  requestFolderAccess,
  setFileSyncEnabled,
  supportsFileSystemAccess,
  syncDayToFile,
} from "@/lib/activity-log/file-sync";
import { currentWorkspaceId, defaultWorkspaceId } from "@/lib/auth/workspace";
import { useMeetHint } from "@/lib/store";

const PLACEHOLDER = "What did you work on? Write notes here and save them for your standup...";

function formatRelativeTime(timestamp: number): string {
  const now = Date.now();
  const diff = now - timestamp;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days === 1) return "Yesterday";
  return `${days}d ago`;
}

function EntryCard({
  entry,
  onDelete,
}: {
  entry: ActivityLogEntry;
  onDelete: (id: string) => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const preview =
    entry.content.length > 120 ? `${entry.content.slice(0, 117).trim()}...` : entry.content;

  if (confirmDelete) {
    return (
      <li className="rounded-lg border border-bad/40 bg-bad/5 p-3">
        <p className="text-sm text-fg">Remove this entry?</p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            className="text-xs text-bad underline-offset-4 hover:underline"
            onClick={() => onDelete(entry.id)}
          >
            Remove
          </button>
          <button
            type="button"
            className="text-xs text-muted underline-offset-4 hover:underline"
            onClick={() => setConfirmDelete(false)}
          >
            Keep
          </button>
        </div>
      </li>
    );
  }

  return (
    <li className="group flex items-start gap-3 rounded-lg border border-line bg-surface p-3">
      <FileText className="mt-0.5 size-4 shrink-0 text-muted" />
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-relaxed text-fg">{preview}</p>
        <p className="mt-1.5 text-xs text-muted">
          {formatRelativeTime(entry.createdAt)} · {formatTimestamp(entry.createdAt)}
        </p>
      </div>
      <button
        type="button"
        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
        aria-label="Delete entry"
        title="Delete entry"
        onClick={() => setConfirmDelete(true)}
      >
        <Trash2 className="size-3.5 text-muted hover:text-bad" />
      </button>
    </li>
  );
}

export function ActivityLogPanel({
  spaceId,
  className,
  onEntriesChange,
}: {
  spaceId?: string;
  className?: string;
  onEntriesChange?: (entries: ActivityLogEntry[]) => void;
}) {
  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(isFileSyncEnabled);
  const [hasFolder, setHasFolder] = useState(hasFolderHandle);
  const showFileSync = supportsFileSystemAccess();
  const includeNotesInSearch = useMeetHint((s) => s.includeNotesInSearch);
  const setIncludeNotesInSearch = useMeetHint((s) => s.setIncludeNotesInSearch);

  const loadEntries = useCallback(async () => {
    // No spaceId means no space is active — don't load entries across spaces
    if (!spaceId) {
      setEntries([]);
      onEntriesChange?.([]);
      setLoaded(true);
      return;
    }
    try {
      const repo = getActivityLogRepository();
      // Scope entries to the active space; listForSpace uses a 30-day rolling window
      const rows = await repo.listForSpace(spaceId);
      setEntries(rows);
      onEntriesChange?.(rows);
    } catch {
      setEntries([]);
      onEntriesChange?.([]);
    } finally {
      setLoaded(true);
    }
  }, [spaceId, onEntriesChange]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  async function handleSave() {
    const text = content.trim();
    if (!text || saving || !spaceId) return; // No space = can't save

    setSaving(true);
    try {
      const repo = getActivityLogRepository();
      const entry = newActivityLogEntry(
        text,
        spaceId,
        currentWorkspaceId() ?? defaultWorkspaceId(),
      );
      await repo.put(entry);

      // Sync to file if enabled and folder handle available
      if (syncEnabled && hasFolder) {
        const allEntries = await repo.listForSpace(spaceId);
        const date = new Date(entry.createdAt);
        const dayEntries = allEntries.filter((e) => {
          const d = new Date(e.createdAt);
          return (
            d.getFullYear() === date.getFullYear() &&
            d.getMonth() === date.getMonth() &&
            d.getDate() === date.getDate()
          );
        });
        await syncDayToFile(dayEntries, date);
      }

      setContent("");
      await loadEntries();
    } finally {
      setSaving(false);
    }
  }

  async function handlePickFolder() {
    const handle = await requestFolderAccess();
    setHasFolder(handle !== null);
  }

  function handleToggleSync(enabled: boolean) {
    setSyncEnabled(enabled);
    setFileSyncEnabled(enabled);
  }

  async function handleDelete(id: string) {
    if (!spaceId) return; // No space = no entries to delete
    
    try {
      const repo = getActivityLogRepository();
      const entry = await repo.get(id);
      await repo.delete(id);
      
      // Sync to file if enabled — rewrite or remove the day file
      if (entry && syncEnabled && hasFolder) {
        const date = new Date(entry.createdAt);
        const allEntries = await repo.listForSpace(spaceId);
        const dayEntries = allEntries.filter((e) => {
          const d = new Date(e.createdAt);
          return (
            d.getFullYear() === date.getFullYear() &&
            d.getMonth() === date.getMonth() &&
            d.getDate() === date.getDate()
          );
        });
        await syncDayToFile(dayEntries, date);
      }
      
      await loadEntries();
    } catch {
      // Deletion failed — the entry stays in the list.
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void handleSave();
    }
  }

  return (
    <section className={cn("flex flex-col gap-4", className)} data-testid="activity-log-panel">
      <header className="flex items-center gap-2">
        <Calendar className="size-4 text-muted" />
        <h2 className="text-sm font-semibold text-fg">Activity Log</h2>
      </header>

      <div className="space-y-3">
        <label className="sr-only" htmlFor="activity-log-input">
          Activity notes
        </label>
        <textarea
          id="activity-log-input"
          data-testid="activity-log-input"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={4}
          placeholder={PLACEHOLDER}
          className="ground-input w-full resize-none rounded-lg p-3 text-sm text-fg placeholder:text-muted"
        />
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!content.trim() || saving}
            onClick={() => void handleSave()}
            data-testid="activity-log-save"
          >
            <Plus className="size-3.5" />
            {saving ? "Saving..." : "Save entry"}
          </Button>
          <span className="text-xs text-muted">⌘+Enter to save</span>
        </div>
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={includeNotesInSearch}
              onChange={(e) => void setIncludeNotesInSearch(e.target.checked)}
              className="size-3.5 rounded border-line"
              data-testid="include-notes-in-search"
            />
            Use my notes in search
          </label>
        </div>
        <p className="text-xs text-muted">
          {includeNotesInSearch
            ? "Your notes appear in search results when relevant."
            : "Notes are hidden from search results."}
        </p>
      </div>

      {showFileSync ? (
        <div className="space-y-2 border-t border-line pt-3">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={syncEnabled}
                onChange={(e) => handleToggleSync(e.target.checked)}
                className="size-3.5 rounded border-line"
              />
              Sync to local folder
            </label>
            {syncEnabled ? (
              <Button
                type="button"
                variant="quiet"
                size="sm"
                onClick={() => void handlePickFolder()}
                data-testid="activity-log-pick-folder"
              >
                <FolderOpen className="size-3.5" />
                {hasFolder ? "Change folder" : "Pick folder"}
              </Button>
            ) : null}
          </div>
          {syncEnabled && hasFolder ? (
            <p className="text-xs text-muted">
              Entries saved as markdown files in activity-log/ folder.
            </p>
          ) : syncEnabled ? (
            <p className="text-xs text-warn">
              Pick a workspace folder to write activity-log/*.md files.
            </p>
          ) : null}
        </div>
      ) : null}

      {loaded && entries.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-medium text-muted">Recent entries</h3>
          <ul className="space-y-2" data-testid="activity-log-entries">
            {entries.map((entry) => (
              <EntryCard key={entry.id} entry={entry} onDelete={handleDelete} />
            ))}
          </ul>
        </div>
      ) : loaded ? (
        <p className="text-xs text-muted">
          No entries yet. Write your first note above to track what you worked on.
        </p>
      ) : null}
    </section>
  );
}
