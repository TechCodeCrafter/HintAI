import {
  ASSISTED_NOTE,
  EXPLAINED_NOTE,
  REASONED_NOTE,
  modeLabel,
  type AnswerMode,
} from "@/lib/search/answer-mode";

export function AnswerModeBadge({ mode, usedEvidence }: { mode?: AnswerMode; usedEvidence?: boolean }) {
  const label = modeLabel(mode, usedEvidence);
  const kind =
    label === "Not from your files"
      ? "generated"
      : mode === "explained"
        ? "explained"
        : mode === "assisted"
          ? "assisted"
          : mode === "reasoned"
            ? "reasoned"
            : mode === "synthesized"
              ? "synthesized"
              : "from-docs";
  const title =
    kind === "explained"
      ? EXPLAINED_NOTE
      : kind === "assisted"
        ? ASSISTED_NOTE
        : kind === "reasoned"
          ? REASONED_NOTE
          : undefined;
  return (
    <span
      data-testid="card-badge"
      data-kind={kind}
      className={`answer-mode-badge badge-${kind}`}
      title={title}
    >
      {label}
    </span>
  );
}
