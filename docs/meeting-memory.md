# Meeting memory

A meeting is a markdown file in the Knowledge Space folder. MeetHint stores it with the other text sources. There is no second database.

## Storage

One file per meeting. The name is the date and a topic slug: `2026-12-08-platform-sync.md`.

```markdown
# 2026-12-08 Platform sync

## Transcript

Them: We should ship exponential backoff.
You: The gateway stops after three tries.

## Summary

Ship exponential backoff on the gateway. The current cap is three tries.
```

The transcript is the top. The summary is the bottom. `renderMeetingFile` in `src/lib/meeting/format.ts` writes this shape. A file whose name matches `YYYY-MM-DD-topic.md` and whose body parses is stored with `sourceType: "meeting"`. Any other file in the folder stays `repo` or `pdf`.

## Indexing

`buildChunks` calls `meetingMemoryChunks` before the ordinary markdown cutter. That splits the file into the same chunk type the code uses, with real line numbers.

Chunks under `## Transcript` are headed `Transcript`. Chunks under `## Summary` are headed `Summary`. During scoring, a summary chunk that actually overlaps the question gets the `meetingSummary` weight in `RETRIEVAL_WEIGHTS`. The transcript does not. Hybrid retrieval still adds the semantic score. A summary with no overlap gets nothing from the weight.

## How a question is routed

`retrieve` calls `routeQuestion`. That splits the index into code chunks and meeting chunks, then searches the combined list. A question about the gateway can hit `retry.ts` and the meeting summary in the same result. Cite-or-silence is the existing route: if neither the code nor a meeting contains support, the search returns no hit and the answer stays silent.

## Commitments and the diff

`commitmentGaps` reads summary lines that start with "ship", "add", "fix", "remove", "land", "we will", or "we agreed to". A line is reported when one of its content words is missing from the diff text. "Ship exponential backoff" against a diff that never says backoff is reported. This check is not shown in the live session.
