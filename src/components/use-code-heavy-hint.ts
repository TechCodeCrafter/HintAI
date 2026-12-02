import { useCallback, useEffect, useMemo, useState } from "react";
import { readAccountStorage, writeAccountStorage } from "@/lib/auth/account-boundary";
import {
  type CodeHeavyHint,
  codeHeavyHint,
  parseDismissedHints,
  withDismissedHint,
} from "@/lib/search/code-heavy";
import { useMeetHint } from "@/lib/store";

/** Spaces the hint was dismissed in, for this account on this device. */
const DISMISSED_KEY = "meethint.codeHeavyHintDismissed";

/**
 * Dismissals made on this page, by the same id as the stored list. A person
 * with no account bound has nowhere to store one, and still must not see the
 * hint again when the pane that showed it is drawn a second time.
 */
const dismissedHere = new Set<string>();

function isDismissed(id: string): boolean {
  return dismissedHere.has(id) || parseDismissedHints(readAccountStorage(DISMISSED_KEY)).includes(id);
}

/**
 * The hint for the open space, when there is one to show, and how to put it
 * away for good.
 *
 * Reads the store and writes nothing to it: the hint is worked out from the
 * files that are loaded and the questions already asked, and a dismissal is
 * kept beside the account's other preferences. Search never sees any of it.
 */
export function useCodeHeavyHint(): { hint: CodeHeavyHint | null; dismiss: () => void } {
  const pack = useMeetHint((s) => s.pack);
  const sources = useMeetHint((s) => s.sources);
  const card = useMeetHint((s) => s.card);
  const answerHistory = useMeetHint((s) => s.answerHistory);
  const activeSpaceId = useMeetHint((s) => s.activeSpaceId);
  const ready = useMeetHint((s) => s.contextStatus === "ready");
  const id = activeSpaceId ?? pack.id;
  // What the stored list said, and for which space. Unknown until it has been
  // read for this one, so a dismissed hint never flashes: not on load, and not
  // for a moment after switching from a space where it was still showing.
  const [read, setRead] = useState<{ id: string; dismissed: boolean } | null>(null);
  const dismissed = read && read.id === id ? read.dismissed : null;

  useEffect(() => {
    setRead(ready ? { id, dismissed: isDismissed(id) } : null);
  }, [id, ready]);

  const found = useMemo(
    () => (ready ? codeHeavyHint({ pack, sources, asked: [card, ...answerHistory], spaceId: activeSpaceId }) : null),
    [ready, pack, sources, card, answerHistory, activeSpaceId],
  );

  const dismiss = useCallback(() => {
    dismissedHere.add(id);
    writeAccountStorage(DISMISSED_KEY, JSON.stringify(withDismissedHint(parseDismissedHints(readAccountStorage(DISMISSED_KEY)), id)));
    setRead({ id, dismissed: true });
  }, [id]);

  return { hint: dismissed === false ? found : null, dismiss };
}
