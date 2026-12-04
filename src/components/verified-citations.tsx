import { AlertTriangle, Check } from "lucide-react";
import type { Citation, FileCitation } from "@/lib/repo/types";
import { citationChipText, citationText, citedPath, isDocumentCitation, isFileCitation } from "@/lib/search/cite";

/**
 * Check if a file citation is stale (the underlying file has changed since
 * the citation was created). Uses contentHash comparison.
 */
function isCitationStale(
  cite: Citation,
  currentHashes?: ReadonlyMap<string, string>,
): boolean {
  if (!currentHashes) return false;
  if (!isFileCitation(cite)) return false;
  const fileCite = cite as FileCitation;
  if (!fileCite.contentHash) return false;
  const currentHash = currentHashes.get(fileCite.path);
  if (!currentHash) return false;
  return currentHash !== fileCite.contentHash;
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
        const stale = isCitationStale(c, currentHashes);
        const opensFile = Boolean(filePath) && loaded;
        const opensPdf = isDocumentCitation(c) && !overlay;
        const opens = opensFile || opensPdf;
        const chip = citationChipText(c);
        
        // Determine status text and styling
        let status: string;
        let statusIcon: React.ReactNode = null;
        if (!loaded) {
          status = "Not loaded now";
        } else if (stale) {
          status = "File changed";
          statusIcon = <AlertTriangle className="size-3.5 shrink-0 text-warn" aria-hidden="true" />;
        } else if (explained) {
          status = "Explained";
        } else {
          status = "Verified";
          statusIcon = <Check className="size-3.5 shrink-0 text-ok" aria-hidden="true" />;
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
              data-stale={stale ? "true" : undefined}
              title={stale ? `${citationText(c)} (file has changed since this answer)` : opens ? `Open ${citationText(c)}` : undefined}
            >
              {statusIcon}
              <span className="cite-status" data-testid="cite-status">
                {status}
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
