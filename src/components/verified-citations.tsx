import { AlertTriangle, Check, Trash2 } from "lucide-react";
import type { Citation, FileCitation } from "@/lib/repo/types";
import { citationChipText, citationText, citedPath, isDocumentCitation, isFileCitation } from "@/lib/search/cite";

type CitationStatus = "verified" | "stale" | "removed" | "not-loaded" | "explained";

/**
 * Determine the status of a file citation relative to the current pack state.
 *
 * Returns:
 * - "verified": File exists and content matches the citation's hash
 * - "stale": File exists but content has changed since citation
 * - "removed": File was deleted (citation has hash but file not in currentHashes)
 * - "not-loaded": File was never loaded (loadedPaths check)
 * - "explained": Citation is from an explained answer (no verification status)
 */
function getCitationStatus(
  cite: Citation,
  options: {
    loaded: boolean;
    explained: boolean;
    currentHashes?: ReadonlyMap<string, string>;
  },
): CitationStatus {
  if (!options.loaded) return "not-loaded";
  if (options.explained) return "explained";

  if (!isFileCitation(cite)) return "verified";
  const fileCite = cite as FileCitation;
  if (!fileCite.contentHash) return "verified";

  const currentHash = options.currentHashes?.get(fileCite.path);

  // File was deleted (citation has a hash but file is not in currentHashes)
  if (options.currentHashes && !currentHash) return "removed";

  // File content changed
  if (currentHash && currentHash !== fileCite.contentHash) return "stale";

  return "verified";
}

export function VerifiedCitations({
  citations,
  overlay = false,
  explained = false,
  loadedPaths,
  currentHashes,
  onOpenCited,
}: {
  citations: Citation[];
  overlay?: boolean;
  /**
   * The answer is a model's explanation of the cited code. The chip then says
   * what was explained, with no check mark and no "Verified": the lines are the
   * ones the model was shown, and its wording was not checked against them.
   */
  explained?: boolean;
  /**
   * Paths loaded right now, when the caller knows. A file citation outside the
   * set (an older answer whose file was since removed) keeps its coordinates on
   * screen but is neither clickable nor labelled Verified.
   */
  loadedPaths?: ReadonlySet<string>;
  /**
   * Current content hashes for loaded files, by path. When provided, citations
   * whose contentHash differs from the current hash show "File changed" instead
   * of "Verified". The citation keeps its original coordinates (never shifts).
   */
  currentHashes?: ReadonlyMap<string, string>;
  onOpenCited: (cite: Citation) => void;
}) {
  if (citations.length === 0) return null;
  return (
    <ul className="answer-receipt-cites">
      {citations.map((c) => {
        const filePath = citedPath(c);
        const loaded = !filePath || !loadedPaths || loadedPaths.has(filePath);
        const status = getCitationStatus(c, { loaded, explained: explained ?? false, currentHashes });
        const opensFile = Boolean(filePath) && loaded && status !== "removed";
        const opensPdf = isDocumentCitation(c) && !overlay;
        const opens = opensFile || opensPdf;
        const chip = citationChipText(c);

        // Determine display text and icon based on status
        let statusText: string;
        let statusIcon: React.ReactNode = null;
        let isStaleOrRemoved = false;
        switch (status) {
          case "not-loaded":
            statusText = "Not loaded now";
            break;
          case "removed":
            statusText = "File removed";
            statusIcon = <Trash2 className="size-3.5 shrink-0 text-warn" aria-hidden="true" />;
            isStaleOrRemoved = true;
            break;
          case "stale":
            statusText = "File changed";
            statusIcon = <AlertTriangle className="size-3.5 shrink-0 text-warn" aria-hidden="true" />;
            isStaleOrRemoved = true;
            break;
          case "explained":
            statusText = "Explained";
            break;
          case "verified":
          default:
            statusText = "Verified";
            statusIcon = <Check className="size-3.5 shrink-0 text-ok" aria-hidden="true" />;
            break;
        }

        // Build tooltip
        let tooltip: string | undefined;
        if (status === "removed") {
          tooltip = `${citationText(c)} (file no longer exists)`;
        } else if (status === "stale") {
          tooltip = `${citationText(c)} (file has changed since this answer)`;
        } else if (opens) {
          tooltip = `Open ${citationText(c)}`;
        }

        return (
          <li key={c.evidenceId ?? citationText(c)} className="min-w-0 cite-fade" data-testid="card-citation">
            <button
              type="button"
              onClick={opens ? () => onOpenCited(c) : undefined}
              disabled={!opens}
              className="cite-chip"
              data-source-id={"sourceId" in c ? c.sourceId : undefined}
              data-loaded={loaded ? undefined : "false"}
              data-stale={isStaleOrRemoved ? "true" : undefined}
              title={tooltip}
            >
              {statusIcon}
              <span className="cite-status" data-testid="cite-status">
                {statusText}
              </span>
              <span className="break-all font-mono text-[12px] text-fg">{chip}</span>
              {c.label ? <span className="text-[12px] text-muted">{c.label}</span> : null}
              <span className="sr-only">{citationText(c)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
