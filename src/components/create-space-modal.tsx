import { useNavigate } from "@tanstack/react-router";
import { Check, FileText, Folder, FolderPlus, GitBranch, StickyNote, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GitHubConnect } from "@/components/github-connect";
import { useFolderPicker } from "@/components/use-folder-picker";
import { useClientMounted } from "@/lib/use-client-mounted";
import { MATERIAL_FILE_ACCEPT, splitMaterialFiles } from "@/lib/material-upload";
import { SKIP_LABEL, type FolderLoadOptions } from "@/lib/repo/folder";
import { useMeetHint } from "@/lib/store";

type SourceKind = "folder" | "repo" | "docs" | "note";

const NOTE_MAX_BYTES = 150_000;

const SOURCES: { id: SourceKind; title: string; detail: string; icon: typeof Folder }[] = [
  { id: "folder", title: "Local folder", detail: "Projects and codebases", icon: Folder },
  { id: "repo", title: "Repository", detail: "Public or private GitHub", icon: GitBranch },
  { id: "docs", title: "Documents", detail: "PDFs and other files", icon: FileText },
  { id: "note", title: "Text and notes", detail: "Paste your knowledge", icon: StickyNote },
];

type IndexPayload = { files: File[]; pdfs: File[]; options?: FolderLoadOptions };

async function indexPayload(id: string, payload: IndexPayload) {
  const store = useMeetHint.getState();
  if (payload.files.length > 0) {
    await store.attachFolderToContext(id, payload.files, payload.options);
  }
  if (payload.pdfs.length === 0) return;
  if (useMeetHint.getState().activeContextId !== id) {
    await useMeetHint.getState().activateSpace(id);
  }
  if (useMeetHint.getState().activeContextId !== id) return;
  await useMeetHint.getState().addPdfFiles(payload.pdfs);
}

export function CreateSpaceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const mounted = useClientMounted();
  const titleId = useId();
  const folderPicker = useFolderPicker();
  const docsRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [showDescription, setShowDescription] = useState(false);
  const [kind, setKind] = useState<SourceKind>("folder");
  const [docs, setDocs] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [githubFiles, setGithubFiles] = useState<File[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = folderPicker.preview;
  const folderUsable = Boolean(preview && preview.keep + preview.pdfs > 0);
  const noteFile = note.trim() ? new File([note.trim()], "notes.md", { type: "text/markdown" }) : null;
  const noteTooLong = Boolean(noteFile && noteFile.size > NOTE_MAX_BYTES);
  const canCreate =
    name.trim().length > 0 &&
    !creating &&
    !folderPicker.reading &&
    ((kind === "folder" && folderUsable) ||
      (kind === "repo" && githubFiles.length > 0) ||
      (kind === "docs" && docs.length > 0) ||
      (kind === "note" && Boolean(noteFile) && !noteTooLong));

  useEffect(() => {
    if (open) return;
    setName("");
    setDescription("");
    setShowDescription(false);
    setKind("folder");
    setDocs([]);
    setNote("");
    setGithubFiles([]);
    setError(null);
    setCreating(false);
    folderPicker.cancelReview();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !creating) onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, creating, onClose]);

  if (!open || !mounted) return null;

  const hasTests = Boolean(preview && (folderPicker.includeTests || preview.skipLabels.includes(SKIP_LABEL.tests)));

  async function createSpace() {
    if (!canCreate) return;
    setCreating(true);
    setError(null);
    let payload: IndexPayload | null = null;
    if (kind === "repo") {
      const split = splitMaterialFiles(githubFiles);
      payload = { files: split.other, pdfs: split.pdfs };
    } else if (kind === "folder") {
      const next = folderPicker.confirmFiles();
      if (!next || (next.files.length === 0 && next.pdfs.length === 0)) {
        setCreating(false);
        setError("Nothing in that folder can be indexed.");
        return;
      }
      payload = { files: next.files, pdfs: next.pdfs, options: next.options };
    } else if (kind === "docs") {
      const split = splitMaterialFiles(docs);
      payload = { files: split.other, pdfs: split.pdfs };
    } else if (noteFile) {
      payload = { files: [noteFile], pdfs: [] };
    }
    if (!payload) {
      setCreating(false);
      return;
    }
    try {
      const id = await useMeetHint.getState().createNamedContext({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      onClose();
      void navigate({ to: "/context/$id", params: { id } });
      void indexPayload(id, payload);
    } catch {
      setCreating(false);
      setError("Could not create that Knowledge Space.");
    }
  }

  const folderSummary = preview
    ? [
        preview.keep > 0 ? `${preview.keep.toLocaleString()} file${preview.keep === 1 ? "" : "s"}` : null,
        preview.pdfs > 0 ? `${preview.pdfs.toLocaleString()} PDF${preview.pdfs === 1 ? "" : "s"}` : null,
        preview.skipped > 0 ? `${preview.skipped.toLocaleString()} skipped` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;

  return createPortal(
    <div className="space-modal" role="presentation" onClick={() => { if (!creating) onClose(); }}>
      <div
        className="space-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="create-space-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="space-modal-top">
          <span className="space-modal-mark" aria-hidden>
            <FolderPlus />
          </span>
          <button type="button" className="space-modal-x" aria-label="Close" onClick={onClose} disabled={creating}>
            <X aria-hidden />
          </button>
        </div>
        <h2 id={titleId}>Create a Knowledge Space</h2>
        <p className="space-modal-lede">Bring your project knowledge together in one place.</p>

        <label className="space-modal-field">
          <span>Space name</span>
          <input
            value={name}
            autoFocus
            autoComplete="off"
            placeholder="e.g. Platform Engineering"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {showDescription ? (
          <label className="space-modal-field">
            <span>Description</span>
            <input
              value={description}
              autoComplete="off"
              placeholder="Optional"
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
        ) : (
          <button type="button" className="space-modal-add" onClick={() => setShowDescription(true)}>
            + Add description
          </button>
        )}

        <div className="space-modal-connect">
          <h3>Connect your knowledge</h3>
          <p>Choose a source to get started. Add more anytime.</p>
        </div>
        <div className="space-modal-sources" role="listbox" aria-label="Source type">
          {SOURCES.map((item) => {
            const Icon = item.icon;
            const selected = kind === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                className="space-modal-source"
                onClick={() => setKind(item.id)}
              >
                <Icon aria-hidden />
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.detail}</small>
                </span>
                {selected ? <Check className="space-modal-check" aria-hidden /> : null}
              </button>
            );
          })}
        </div>

        <div className="space-modal-pick">
          {kind === "repo" ? (
            <div>
              <GitHubConnect disabled={creating} onFiles={setGithubFiles} />
              {githubFiles.length > 0 ? (
                <p className="space-modal-files">{githubFiles.length.toLocaleString("en-US")} files loaded. Create the space to index them.</p>
              ) : null}
            </div>
          ) : null}
          {kind === "folder" ? (
            preview ? (
              <div>
                <p className="space-modal-pick-title">{preview.folderName || "Selected folder"}</p>
                <p>{folderSummary || "Nothing in that folder can be indexed."}</p>
                {hasTests ? (
                  <label className="space-modal-tests">
                    <input
                      type="checkbox"
                      checked={folderPicker.includeTests}
                      onChange={(event) => folderPicker.setIncludeTests(event.target.checked)}
                    />
                    Include tests
                  </label>
                ) : null}
                <button type="button" className="space-modal-add" onClick={() => void folderPicker.offerFolder()}>
                  Choose a different folder
                </button>
              </div>
            ) : (
              <button type="button" className="space-modal-browse" disabled={folderPicker.reading} onClick={() => void folderPicker.offerFolder()}>
                <Folder aria-hidden />
                <span>
                  <strong>{folderPicker.reading ? "Reading folder…" : "Select a project folder"}</strong>
                  <small>Browse from your device</small>
                </span>
              </button>
            )
          ) : null}
          {kind === "docs" ? (
            <div>
              <button type="button" className="space-modal-browse" onClick={() => docsRef.current?.click()}>
                <FileText aria-hidden />
                <span>
                  <strong>{docs.length > 0 ? `${docs.length} file${docs.length === 1 ? "" : "s"} selected` : "Choose documents"}</strong>
                  <small>PDF, Word, Excel, PowerPoint, code, markdown, and text.</small>
                </span>
              </button>
              {docs.length > 0 ? <p className="space-modal-files">{docs.map((file) => file.name).join(", ")}</p> : null}
              <input
                ref={docsRef}
                type="file"
                multiple
                accept={MATERIAL_FILE_ACCEPT}
                className="sr-only"
                tabIndex={-1}
                onChange={(event) => {
                  setDocs(event.target.files ? [...event.target.files] : []);
                  event.target.value = "";
                }}
              />
            </div>
          ) : null}
          {kind === "note" ? (
            <label className="space-modal-field">
              <span>Note</span>
              <textarea
                value={note}
                rows={5}
                placeholder="Paste notes, a spec, or a decision record."
                onChange={(event) => setNote(event.target.value)}
              />
              {noteTooLong ? <small className="space-modal-warn">That note is too long to index.</small> : null}
            </label>
          ) : null}
        </div>

        <input
          ref={folderPicker.inputRef}
          type="file"
          multiple
          className="sr-only"
          aria-hidden="true"
          tabIndex={-1}
          data-folder-input="true"
          onChange={(event) => {
            folderPicker.acceptList(event.target.files);
            event.target.value = "";
          }}
          {...{ webkitdirectory: "", directory: "" }}
        />

        {error ? <p className="space-modal-warn" role="alert">{error}</p> : null}

        <div className="space-modal-foot">
          <p>Sources stay on this device.</p>
          <button type="button" className="space-modal-go" disabled={!canCreate} onClick={() => void createSpace()}>
            {creating ? "Creating…" : "Create space"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
