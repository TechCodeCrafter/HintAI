/**
 * Post-meeting summary generation.
 * Uses LLM to create a concise summary of a meeting based on:
 * - Claims made (supported, unverified, contradicted)
 * - Questions asked and answers given
 * - Meeting duration and participation
 */
import { readClientKeys } from "../ai/client-keys.ts";
import { completeChat } from "../ai/synthesis-client.ts";
import { getDefaultModel } from "../ai/models.ts";
import type { MeetingRecord } from "../audit/types.ts";

export type MeetingSummaryResult =
  | { ok: true; summary: string; generatedAt: number }
  | { ok: false; reason: string };

const SUMMARY_SYSTEM = `You summarize engineering meetings. Write a concise 3-5 sentence summary that captures:

1. The main topics discussed (from claims and questions)
2. Key decisions or facts verified (supported claims)
3. Open questions or unresolved items (unverified claims, unanswered questions)

Rules:
- Be concise and factual
- Write in past tense
- No bullet points or headers
- Focus on what was discussed, not how long it took
- If there were contradictions with past meetings, mention them
- Never invent details not present in the input`;

function formatMeetingContent(meeting: MeetingRecord): string {
  const parts: string[] = [];

  parts.push(`Meeting: ${meeting.name}`);
  parts.push(`Duration: ${formatDuration(meeting.startedAt, meeting.endedAt)}`);
  parts.push("");

  if (meeting.claims.length > 0) {
    parts.push("Claims made:");
    for (const claim of meeting.claims.slice(0, 15)) {
      const status = claim.status === "supported" ? "✓" : claim.status === "contradicted" ? "✗" : "?";
      parts.push(`  ${status} ${claim.speaker}: "${claim.text}"`);
    }
    if (meeting.claims.length > 15) {
      parts.push(`  ... and ${meeting.claims.length - 15} more claims`);
    }
    parts.push("");
  }

  const answers = meeting.answerHistory ?? [];
  if (answers.length > 0) {
    parts.push("Questions and answers:");
    for (const item of answers.slice(0, 10)) {
      const answer = item.say ? `"${item.say.slice(0, 100)}${item.say.length > 100 ? "..." : ""}"` : "(no answer)";
      parts.push(`  Q: ${item.query}`);
      parts.push(`  A: ${answer}`);
    }
    if (answers.length > 10) {
      parts.push(`  ... and ${answers.length - 10} more Q&As`);
    }
    parts.push("");
  }

  if (meeting.claims.length === 0 && answers.length === 0) {
    parts.push("No claims or questions were recorded in this meeting.");
  }

  return parts.join("\n");
}

function formatDuration(startedAt: number, endedAt: number | null): string {
  const end = endedAt ?? Date.now();
  const durationMs = end - startedAt;
  const minutes = Math.round(durationMs / 60000);
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours} hours`;
}

export async function generateMeetingSummary(meeting: MeetingRecord): Promise<MeetingSummaryResult> {
  const keys = readClientKeys();
  const model = getDefaultModel();

  if (meeting.claims.length === 0 && (meeting.answerHistory ?? []).length === 0) {
    return {
      ok: false,
      reason: "No claims or questions to summarize.",
    };
  }

  const prompt = formatMeetingContent(meeting);
  const { raw, reason } = await completeChat(SUMMARY_SYSTEM, prompt, model, keys, 15000, 200);

  if (!raw) {
    if (reason === "Add API key") {
      return {
        ok: false,
        reason: "Add an API key in settings to generate meeting summaries.",
      };
    }
    return {
      ok: false,
      reason: reason ?? "Could not generate meeting summary.",
    };
  }

  return {
    ok: true,
    summary: raw.trim(),
    generatedAt: Date.now(),
  };
}

export function summaryFilename(meeting: MeetingRecord): string {
  const stamp = new Date(meeting.startedAt).toISOString().slice(0, 10);
  const slug = meeting.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `meeting-summary-${slug || "meeting"}-${stamp}.md`;
}

export function downloadMeetingSummary(summary: string, meeting: MeetingRecord): void {
  const filename = summaryFilename(meeting);
  const content = `# Meeting Summary\n\n**${meeting.name}**\n\n${summary}`;
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
