/**
 * Shared motion tokens. Spatial motion uses one spring. Fades are opacity
 * only, so a change cannot move layout. Answer text is never held for these.
 */
export const SPRING = {
  stiffness: 380,
  damping: 32,
  mass: 1,
} as const;

/** 8px base. Radii step by doubling, so nested surfaces stay concentric. */
export const RADII = {
  sm: 8,
  md: 16,
  lg: 24,
} as const;

/** Opacity crossfade. Shorter than the spatial spring so it finishes first. */
export const FADE_MS = 160;

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
