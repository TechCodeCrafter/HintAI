/**
 * Runs the cite-or-silence cases through retrieval and the offline answer
 * route. No model call. `npm run eval:cite` prints the report. The unit test
 * runs the same function, so an indexer or retrieval change is scored with
 * the rest of `npm test`.
 */
import { NORTHSTAR } from "../../repo/northstar.ts";
import type { Citation } from "../../repo/types.ts";
import { routeSearchAnswer } from "../answer-route.ts";
import { buildChunks, retrieve } from "../retrieve.ts";
import { CITE_SILENCE_CASES, type CiteSilenceCase, type CiteSpan } from "./cite-silence-cases.ts";

export type CaseScore = {
  id: string;
  question: string;
  expect: CiteSilenceCase["expect"];
  xfail?: string;
  passed: boolean;
  /** An xfail case that now matches. The mark should come off. */
  promoted: boolean;
  answered: boolean;
  stayedSilent: boolean;
  citationAccurate: boolean | null;
  detail: string;
};

export type CiteSilenceReport = {
  pass: boolean;
  scores: CaseScore[];
  required: number;
  requiredPassed: number;
  answered: { hit: number; of: number };
  silent: { hit: number; of: number };
  citation: { hit: number; of: number };
  xfail: number;
};

const chunks = buildChunks(NORTHSTAR);

function overlaps(citation: Citation, span: CiteSpan): boolean {
  if ("commit" in span) {
    if (citation.kind !== "commit") return false;
    return citation.sha.startsWith(span.commit) || citation.shortSha === span.commit.slice(0, 7);
  }
  if (citation.kind !== "file" || citation.path !== span.path) return false;
  const end = citation.endLine ?? citation.line;
  return citation.line <= span.end && end >= span.start;
}

function describe(citation: Citation | undefined): string {
  if (!citation) return "no citation";
  if (citation.kind === "file") {
    const end = citation.endLine && citation.endLine !== citation.line ? `-${citation.endLine}` : "";
    return `${citation.path}:${citation.line}${end}`;
  }
  if (citation.kind === "commit") return `commit:${citation.shortSha}`;
  return citation.kind;
}

export async function scoreCase(item: CiteSilenceCase): Promise<CaseScore> {
  const hits = retrieve(item.question, chunks);
  const routed = await routeSearchAnswer(item.question, hits, performance.now(), {
    pack: NORTHSTAR,
    localOnly: "thread",
    indexedChunks: chunks.length,
  });
  const card = routed.card;
  const answered = Boolean(card.say);
  const stayedSilent = !card.say && Boolean(card.silence);
  const first = card.citations?.[0];
  let citationAccurate: boolean | null = null;
  let passed = false;
  let detail = "";

  if (item.expect === "cite") {
    citationAccurate = Boolean(first && item.citations.some((span) => overlaps(first, span)));
    passed = answered && citationAccurate;
    detail = passed
      ? describe(first)
      : answered
        ? `cited ${describe(first)}`
        : `silent ${card.silence ?? "unknown"}: ${card.reason ?? ""}`;
  } else {
    const kindOk = !item.silence || (card.silence != null && item.silence.includes(card.silence));
    passed = stayedSilent && kindOk;
    detail = passed
      ? `${card.silence}: ${card.reason ?? ""}`
      : answered
        ? `answered from ${describe(first)}`
        : `silent ${card.silence ?? "unknown"}`;
  }

  const promoted = Boolean(item.xfail) && passed;
  return {
    id: item.id,
    question: item.question,
    expect: item.expect,
    xfail: item.xfail,
    passed: item.xfail ? !passed : passed,
    promoted,
    answered,
    stayedSilent,
    citationAccurate,
    detail: item.xfail && !passed ? `${detail} (${item.xfail})` : detail,
  };
}

export async function runCiteSilenceEval(cases: CiteSilenceCase[] = CITE_SILENCE_CASES): Promise<CiteSilenceReport> {
  const scores: CaseScore[] = [];
  for (const item of cases) scores.push(await scoreCase(item));

  const required = scores.filter((score) => !score.xfail);
  const cite = required.filter((score) => score.expect === "cite");
  const silent = required.filter((score) => score.expect === "silent");
  const promoted = scores.some((score) => score.promoted);
  return {
    pass: required.every((score) => score.passed) && !promoted,
    scores,
    required: required.length,
    requiredPassed: required.filter((score) => score.passed).length,
    answered: { hit: cite.filter((score) => score.answered && score.passed).length, of: cite.length },
    silent: { hit: silent.filter((score) => score.stayedSilent && score.passed).length, of: silent.length },
    citation: {
      hit: cite.filter((score) => score.citationAccurate && score.passed).length,
      of: cite.length,
    },
    xfail: scores.filter((score) => score.xfail).length,
  };
}

export function formatCiteSilenceReport(report: CiteSilenceReport): string {
  const lines = [
    `${report.pass ? "PASS" : "FAIL"}  ${report.requiredPassed}/${report.required} required`,
    `answered ${report.answered.hit}/${report.answered.of}   silent ${report.silent.hit}/${report.silent.of}   citation ${report.citation.hit}/${report.citation.of}   xfail ${report.xfail}`,
  ];
  for (const score of report.scores) {
    const mark = score.promoted ? "PROMOTE" : score.xfail ? "xfail" : score.passed ? "ok" : "FAIL";
    lines.push(`${mark.padEnd(7)} ${score.id.padEnd(18)} ${score.detail}`);
  }
  return lines.join("\n");
}
