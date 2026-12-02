import { useCodeHeavyHint } from "@/components/use-code-heavy-hint";
import { cn } from "@/lib/cn";
import { CODE_HEAVY_HINT } from "@/lib/search/code-heavy";

/**
 * One line for a space that is mostly code, or where a question about the
 * whole project went unanswered: answers are statements from the files, so a
 * README or a document that explains the project is what to add.
 *
 * It is a note beside the answer. It takes no focus, covers nothing and
 * disables nothing, and Dismiss puts it away for this space. Renders nothing
 * when there is no hint to show.
 */
export function CodeHeavyHint({ className }: { className?: string }) {
  const { hint, dismiss } = useCodeHeavyHint();
  if (!hint) return null;
  return (
    <div role="status" data-testid="code-heavy-hint" data-why={hint.why} className={cn("material-hint", className)}>
      <p className="material-hint-text">{CODE_HEAVY_HINT}</p>
      <button type="button" className="material-hint-dismiss" data-testid="code-heavy-hint-dismiss" onClick={dismiss}>
        Dismiss
      </button>
    </div>
  );
}
