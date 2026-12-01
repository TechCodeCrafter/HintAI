import { EXPLAINED_NOTE, modeLabel, type AnswerMode } from "@/lib/search/answer-mode";

export function AnswerModeBadge({ mode, usedEvidence }: { mode?: AnswerMode; usedEvidence?: boolean }) {
  const label = modeLabel(mode, usedEvidence);
  const kind =
    label === "Not from your files"
      ? "generated"
      : mode === "explained"
        ? "explained"
        : mode === "synthesized"
          ? "synthesized"
          : "from-docs";
  return (
    <span
      data-testid="card-badge"
      data-kind={kind}
      className={`answer-mode-badge badge-${kind}`}
      title={kind === "explained" ? EXPLAINED_NOTE : undefined}
    >
      {label}
    </span>
  );
}
