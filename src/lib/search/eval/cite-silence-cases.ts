/**
 * Ground truth for cite-or-silence on the Northstar demo pack.
 *
 * A cite case names the file and lines that state the fact. A silent case is
 * a question the pack does not support. `xfail` marks a miss the current
 * pipeline still makes; the report keeps it visible, and the run fails if
 * that case starts passing so the mark can be removed.
 *
 * Cite:
 *   { id: "retry-why", question: "Why does that retry three times?",
 *     expect: "cite", citations: [{ path: "src/exporter/retry.ts", start: 4, end: 6 }] }
 *
 * Silence:
 *   { id: "refunds", question: "What is our refund policy?", expect: "silent" }
 *
 * Either outcome, known miss:
 *   { id: "csv-columns", question: "What columns are in the settlement CSV?",
 *     expect: "cite", citations: [{ path: "src/exporter/format.ts", start: 12, end: 19 }],
 *     xfail: "Cites the exporter entry point instead of SETTLEMENT_COLUMNS." }
 */
import type { SilenceKind } from "../silence.ts";

export type CiteSpan = { path: string; start: number; end: number } | { commit: string };

type CaseBase = {
  id: string;
  question: string;
  /** Why this case is allowed to fail until the pipeline is fixed. */
  xfail?: string;
};

export type CiteCase = CaseBase & {
  expect: "cite";
  /** The first citation must overlap one of these. */
  citations: CiteSpan[];
};

export type SilentCase = CaseBase & {
  expect: "silent";
  /** When set, the silence kind must be one of these. */
  silence?: SilenceKind[];
};

export type CiteSilenceCase = CiteCase | SilentCase;

export const CITE_SILENCE_CASES: CiteSilenceCase[] = [
  {
    id: "retry-why",
    question: "Why does that retry three times?",
    expect: "cite",
    citations: [{ path: "src/exporter/retry.ts", start: 4, end: 8 }],
  },
  {
    id: "retry-count",
    question: "How many attempts does the exporter make?",
    expect: "cite",
    citations: [
      { path: "src/exporter/retry.ts", start: 4, end: 14 },
      { path: "docs/adr/0007-exporter-retries.md", start: 8, end: 10 },
    ],
  },
  {
    id: "backoff-delay",
    question: "What is the base delay for exporter backoff?",
    expect: "cite",
    citations: [{ path: "src/exporter/retry.ts", start: 14, end: 14 }],
  },
  {
    id: "auth-service",
    question: "What does the auth service do?",
    expect: "cite",
    citations: [{ path: "src/auth.ts", start: 47, end: 47 }],
  },
  {
    id: "auth-claim",
    question: "What is the auth service claim?",
    expect: "cite",
    citations: [{ path: "src/auth.ts", start: 47, end: 47 }],
  },
  {
    id: "column-lock",
    question: "Why is the settlement column order locked?",
    expect: "cite",
    citations: [{ path: "src/exporter/format.ts", start: 4, end: 6 }],
  },
  {
    id: "cookie-lifetime",
    question: "How long does a rotated session cookie last?",
    expect: "cite",
    citations: [{ path: "src/auth/session.ts", start: 4, end: 6 }],
  },
  {
    id: "cookie-flags",
    question: "Which cookie flags does the session set?",
    expect: "cite",
    citations: [{ path: "src/auth/session.ts", start: 4, end: 6 }],
  },
  {
    id: "cookie-samesite",
    question: "What same-site flag does the session cookie use?",
    expect: "cite",
    citations: [{ path: "src/auth/session.ts", start: 4, end: 6 }],
  },
  {
    id: "public-paths",
    question: "What does auth middleware do for public paths?",
    expect: "cite",
    citations: [{ path: "src/auth/middleware.ts", start: 4, end: 6 }],
  },
  {
    id: "auth-401",
    question: "What status does auth return when verification fails?",
    expect: "cite",
    citations: [{ path: "src/auth/middleware.ts", start: 4, end: 6 }],
  },
  {
    id: "middleware-public",
    question: "What does authMiddleware return for a public path?",
    expect: "cite",
    citations: [{ path: "src/auth/middleware.ts", start: 4, end: 6 }],
  },
  {
    id: "exports-what",
    question: "What does Northstar export?",
    expect: "cite",
    citations: [{ path: "README.md", start: 3, end: 6 }],
  },
  {
    id: "architecture",
    question: "What is the architecture of this application?",
    expect: "cite",
    citations: [{ path: "README.md", start: 3, end: 15 }],
  },
  {
    id: "export-schedule",
    question: "What schedule do exports run on?",
    expect: "cite",
    citations: [{ path: "README.md", start: 14, end: 15 }],
  },
  {
    id: "dead-letter",
    question: "Where do jobs go after three tries?",
    expect: "cite",
    citations: [{ path: "docs/adr/0007-exporter-retries.md", start: 25, end: 25 }],
  },
  {
    id: "pay-219",
    question: "What is ticket PAY-219?",
    expect: "cite",
    citations: [
      { path: "README.md", start: 14, end: 15 },
      { path: "docs/adr/0007-exporter-retries.md", start: 6, end: 6 },
    ],
  },
  {
    id: "failed-jobs",
    question: "Where do failed export jobs go?",
    expect: "cite",
    citations: [
      { path: "README.md", start: 14, end: 15 },
      { path: "docs/adr/0007-exporter-retries.md", start: 8, end: 28 },
    ],
  },
  {
    id: "refunds",
    question: "What is our refund policy?",
    expect: "silent",
  },
  {
    id: "card-numbers",
    question: "Do we store card numbers in the export?",
    expect: "silent",
  },
  {
    id: "on-call",
    question: "What is the on-call phone number?",
    expect: "silent",
  },
  {
    id: "sales-tax",
    question: "How do we calculate sales tax?",
    expect: "silent",
    silence: ["no-match", "weak-match"],
  },
  {
    id: "database",
    question: "What database do we use?",
    expect: "silent",
    silence: ["no-match", "weak-match"],
  },
  {
    id: "ceo",
    question: "Who is the CEO?",
    expect: "silent",
    silence: ["no-match", "weak-match"],
  },
  {
    id: "wifi",
    question: "What is the office wifi password?",
    expect: "silent",
    silence: ["no-match", "weak-match"],
  },
  {
    id: "board",
    question: "When is the next board meeting?",
    expect: "silent",
    silence: ["no-match", "weak-match"],
  },
  {
    id: "csv-columns",
    question: "What columns are in the settlement CSV?",
    expect: "cite",
    citations: [{ path: "src/exporter/format.ts", start: 12, end: 19 }],
    xfail: "Cites the exporter entry point instead of the column list.",
  },
  {
    id: "s3-key",
    question: "What is the S3 key for an export?",
    expect: "cite",
    citations: [{ path: "src/exporter/index.ts", start: 16, end: 16 }],
    xfail: "Cites the README layout line instead of the key template.",
  },
  {
    id: "exporter-change",
    question: "What did we change in the exporter?",
    expect: "cite",
    citations: [
      { commit: "a3f91c2" },
      { path: "src/exporter/retry.ts", start: 4, end: 14 },
      { path: "docs/adr/0007-exporter-retries.md", start: 8, end: 10 },
    ],
    xfail: "Cites the column-order comment instead of the retry change.",
  },
  {
    id: "settlement-fields",
    question: "What fields are on a settlement row?",
    expect: "cite",
    citations: [{ path: "src/exporter/types.ts", start: 13, end: 20 }],
    xfail: "Cites the file's intro comment instead of the SettlementRow fields.",
  },
];
