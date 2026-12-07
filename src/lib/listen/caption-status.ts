/**
 * When Live hears audio but nothing turns into words, the Room must say so.
 * A stuck "…" with no note looks like listening works when it does not.
 */

/** Shown after an admitted utterance comes back with no text. */
export const EMPTY_CAPTION_NOTE =
  "Heard you, but no text came back. Type the question below, or stop Listen and try again.";

/** Shown when browser SpeechRecognition keeps failing (usually Chrome's cloud STT). */
export const CAPTIONS_NETWORK_NOTE =
  "Browser captions are not reaching the speech service. Type the question below, or share the call tab with audio.";

/** How many SpeechRecognition "network" errors in a row before we tell the user. */
export const CAPTIONS_NETWORK_FAILS_BEFORE_NOTE = 3;

/**
 * True when this lane owns the live draft, including the "…" placeholder set
 * when speech is first detected (before any preview text arrives).
 */
export function draftBelongsToLane(
  draftFrom: string | null,
  laneName: string,
  liveDraft: string,
  draftRole: "them" | "you",
  laneRole: "them" | "you",
): boolean {
  if (draftFrom === laneName) return true;
  // Ellipsis is set before draftFrom is claimed; still treat it as this lane's.
  return !draftFrom && liveDraft === "…" && draftRole === laneRole;
}

/** After this many consecutive network errors, surface CAPTIONS_NETWORK_NOTE. */
export function captionsNetworkShouldWarn(consecutiveNetworkErrors: number): boolean {
  return consecutiveNetworkErrors >= CAPTIONS_NETWORK_FAILS_BEFORE_NOTE;
}
