import { FolderOpen, Upload } from "lucide-react";
import { useRef, type DragEvent } from "react";
import { DropzoneCard } from "@/components/ui/dropzone-card";
import { MATERIAL_FILE_ACCEPT, splitMaterialFiles } from "@/lib/material-upload";
import { readDrop } from "@/lib/repo/drop-entries";
import type { SkippedFile } from "@/lib/repo/folder";

type MaterialUploadPanelProps = {
  disabled?: boolean;
  folderReading?: boolean;
  onFolderClick: () => void;
  onFiles: (files: File[]) => unknown;
  onPdfs: (files: File[]) => unknown;
  /**
   * Takes a mixed selection in one call, so the caller can treat it as a
   * single piece of work. Used instead of onFiles then onPdfs when given.
   */
  onAdd?: (files: File[], pdfs: File[]) => unknown;
  /** A folder dropped on the panel, walked into its files, for review. */
  /** `capped` means the drop was larger than one scan reads, so part of it is missing. */
  onFolderDrop?: (files: File[], detail: { capped: boolean; skipLabels: string[]; skippedFiles: SkippedFile[] }) => void;
  testId?: string;
  /** Setup lists the real source actions. The default is the shared dropzone. */
  presentation?: "dropzone" | "sources" | "space" | "bar";
  /** Button label on the space layout. Defaults to “Browse files”. */
  filesAction?: string;
  /** Button label on the space layout. Defaults to “Choose folder”. */
  folderAction?: string;
};

export function MaterialUploadPanel({
  disabled,
  folderReading,
  onFolderClick,
  onFiles,
  onPdfs,
  onAdd,
  onFolderDrop,
  testId = "material-upload",
  presentation = "dropzone",
  filesAction = "Browse files",
  folderAction = "Choose folder",
}: MaterialUploadPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  async function ingest(list: FileList | File[] | null) {
    if (!list || list.length === 0) return;
    const { pdfs, other } = splitMaterialFiles(list);
    if (onAdd) {
      await onAdd(other, pdfs);
      return;
    }
    if (other.length > 0) await onFiles(other);
    if (pdfs.length > 0) await onPdfs(pdfs);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (disabled || folderReading) return;
    // Entries have to be taken from the event now; it is emptied once this returns.
    const dropped = readDrop(event.dataTransfer);
    void dropped.then(({ folder, files, capped, skipLabels, skippedFiles }) => {
      // A dropped folder goes through the same review as a chosen one.
      if (folder && onFolderDrop) onFolderDrop(files, { capped, skipLabels, skippedFiles });
      else void ingest(files);
    });
  }

  const fileButton = (
    <button
      type="button"
      data-testid="upload-files-button"
      disabled={disabled || folderReading}
      onClick={() => inputRef.current?.click()}
    >
      <Upload aria-hidden className="size-4" />
      <span>
        <strong>Documents and notes</strong>
        <small>PDF, Word, Excel, PowerPoint, code, markdown, and text.</small>
      </span>
    </button>
  );
  const folderButton = (
    <button type="button" data-testid="upload-folder-button" disabled={disabled || folderReading} onClick={onFolderClick}>
      <FolderOpen aria-hidden className="size-4" />
      <span>
        <strong>Local folder</strong>
        <small>A project or codebase on this device. Clone a GitHub repo first, then choose that folder.</small>
      </span>
    </button>
  );

  return (
    <div className={presentation === "bar" ? "space-upload-bar" : "space-y-3"} data-testid={testId}>
      <div
        className={
          presentation === "sources"
            ? "onboard-sources"
            : presentation === "space" || presentation === "bar"
              ? "space-upload"
              : "grid gap-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]"
        }
        onDragOver={(event) => {
          event.preventDefault();
        }}
        onDrop={onDrop}
      >
        {presentation === "bar" ? (
          <>
            <button
              type="button"
              className="space-action"
              data-testid="upload-files-button"
              disabled={disabled || folderReading}
              onClick={() => inputRef.current?.click()}
            >
              <Upload aria-hidden className="size-4" />
              Add sources
            </button>
            <button
              type="button"
              className="space-action"
              data-testid="upload-folder-button"
              disabled={disabled || folderReading}
              onClick={onFolderClick}
            >
              <FolderOpen aria-hidden className="size-4" />
              Folder
            </button>
          </>
        ) : presentation === "space" ? (
          <>
            <div className="space-add-grid">
              <article className="space-add-card">
                <Upload aria-hidden className="size-4 text-accent" />
                <h3>Add files</h3>
                <p>PDF, Word, Excel, PowerPoint, code and text.</p>
                <button
                  type="button"
                  className="space-btn space-btn-primary"
                  data-testid="upload-files-button"
                  disabled={disabled || folderReading}
                  onClick={() => inputRef.current?.click()}
                >
                  {filesAction}
                </button>
              </article>
              <article className="space-add-card">
                <FolderOpen aria-hidden className="size-4 text-accent" />
                <h3>Add a folder</h3>
                <p>Connect an entire project or local repository.</p>
                <button
                  type="button"
                  className="space-btn"
                  data-testid="upload-folder-button"
                  disabled={disabled || folderReading}
                  onClick={onFolderClick}
                >
                  {folderAction}
                </button>
              </article>
            </div>
            <div className="space-drop">
              <Upload aria-hidden className="size-4" />
              <p>Drag and drop your files here</p>
              <span>Add multiple files at once</span>
            </div>
          </>
        ) : presentation === "sources" ? (
          <>
            {folderButton}
            {fileButton}
          </>
        ) : (
          <>
            <DropzoneCard
              icon={<Upload aria-hidden />}
              title="Add files"
              description="Drop files here or click to browse"
              footer="PDF, Word, Excel, PowerPoint, code, markdown, and text"
              disabled={disabled || folderReading}
              testId="upload-files-button"
              onClick={() => inputRef.current?.click()}
            />
            <DropzoneCard
              icon={<FolderOpen aria-hidden />}
              title="Add local folder"
              description="Choose a project folder on this device"
              footer="A project folder on this device"
              disabled={disabled || folderReading}
              testId="upload-folder-button"
              onClick={onFolderClick}
            />
          </>
        )}
      </div>
      {presentation === "dropzone" || presentation === "sources" ? (
        <p className="text-xs text-muted">
          You can add more than one source to this Knowledge Space. PDFs are indexed separately from code and office
          docs. A GitHub repository can be loaded with a token.
        </p>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={MATERIAL_FILE_ACCEPT}
        className="sr-only"
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          void ingest(event.target.files);
          event.target.value = "";
        }}
      />
    </div>
  );
}
