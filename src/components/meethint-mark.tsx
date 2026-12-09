import { useId, type CSSProperties } from "react";

/**
 * MeetHint mark: a rounded arch with the X knocked out.
 * Color comes from currentColor so light and dark themes can both carry it.
 */
export function MeetHintMark({
  className,
  style,
  decorative = false,
}: {
  className?: string;
  /** For contexts without Tailwind, such as the Remotion demo composition. */
  style?: CSSProperties;
  /** Hide from assistive tech when the wordmark is already beside the mark. */
  decorative?: boolean;
}) {
  const mask = useId().replace(/:/g, "");

  return (
    <svg
      viewBox="0 0 112 149"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "MeetHint"}
      aria-hidden={decorative || undefined}
      className={className}
      style={style}
    >
      <mask id={mask}>
        <rect width="112" height="149" fill="#fff" />
        <path fill="#000" d="M27 62 L26 118 L0 149 L26 149 L62 100 Z" />
        <path fill="#000" d="M85 62 L50 100 L86 149 L112 149 L86 118 Z" />
      </mask>
      <path fill="currentColor" mask={`url(#${mask})`} d="M0 56 A56 56 0 0 1 112 56 L112 149 L0 149 Z" />
    </svg>
  );
}
