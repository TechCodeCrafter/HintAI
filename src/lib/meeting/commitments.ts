/**
 * Later check: a commitment spoken in a meeting summary, and whether the
 * diff that landed contains those words.
 *
 * This does not decide that the commitment was kept. It only names summary
 * lines whose content words are missing from the diff, so a person can look.
 * It is not shown in the live session.
 */

const COMMITMENT = /^(?:ship|add|fix|remove|land|we will|we agreed to)\b/i;

export function commitmentsFromSummary(summary: string): string[] {
  const found: string[] = [];
  for (const raw of summary.split("\n")) {
    const line = raw.trim().replace(/^[-*]\s+/, "");
    if (!line || !COMMITMENT.test(line)) continue;
    found.push(line);
  }
  return found;
}

/** Commitments whose content words are not all present in `diff`. */
export function commitmentGaps(summary: string, diff: string): string[] {
  const landed = new Set(diff.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? []);
  return commitmentsFromSummary(summary).filter((line) => {
    const rest = line.replace(COMMITMENT, "");
    const words = rest.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? [];
    if (words.length === 0) return false;
    return words.some((word) => !landed.has(word));
  });
}
