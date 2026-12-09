/**
 * Indexing hook. A meeting file becomes the same kind of chunks as code.
 * Summary chunks carry the Summary heading so retrieval can weight them
 * above the transcript. Citations stay line numbers in the file.
 */
import { fileChunkId, type BuildChunksOptions } from "../context/source-identity.ts";
import type { Chunk, RepoFile } from "../repo/types.ts";
import { MEETING_SUMMARY_HEADING, MEETING_TRANSCRIPT_HEADING, isMeetingMemoryPath, parseMeetingFile } from "./format.ts";

const WINDOW = 28;
const STEP = 22;

export function meetingMemoryChunks(file: RepoFile, options?: BuildChunksOptions): Chunk[] | null {
  if (!isMeetingMemoryPath(file.path)) return null;
  const parsed = parseMeetingFile(file.content);
  if (!parsed) return null;
  const lines = file.content.replace(/\n$/, "").split("\n");
  const lineStart: number[] = [];
  let cursor = 0;
  for (const line of lines) {
    lineStart.push(cursor);
    cursor += line.length + 1;
  }
  const transcriptEnd = parsed.summaryLine - 2;
  return [
    ...windowSection(file, lines, lineStart, MEETING_TRANSCRIPT_HEADING, parsed.transcriptLine - 1, transcriptEnd, options),
    ...windowSection(file, lines, lineStart, MEETING_SUMMARY_HEADING, parsed.summaryLine - 1, lines.length - 1, options),
  ];
}

function windowSection(
  file: RepoFile,
  lines: string[],
  lineStart: number[],
  heading: string,
  start: number,
  endInclusive: number,
  options?: BuildChunksOptions,
): Chunk[] {
  const chunks: Chunk[] = [];
  const last = Math.min(endInclusive, lines.length - 1);
  if (start > last || start < 0) return chunks;
  for (let from = start; from <= last; from += STEP) {
    const to = Math.min(from + WINDOW - 1, last);
    const startLine = from + 1;
    const endLine = to + 1;
    const rangeKey = `${heading}:${startLine}-${endLine}`;
    chunks.push({
      id: options?.chunkScope
        ? fileChunkId(options.chunkScope, file.path, rangeKey)
        : `${file.path}:${rangeKey}`,
      kind: "code",
      sourceId: options?.sourceId ?? options?.chunkScope?.sourceId,
      path: file.path,
      startLine,
      endLine,
      startOffset: lineStart[from] ?? 0,
      text: lines.slice(from, to + 1).join("\n"),
      heading,
    });
    if (to >= last) break;
  }
  return chunks;
}
