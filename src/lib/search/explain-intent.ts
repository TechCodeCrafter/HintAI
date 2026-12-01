/**
 * What a question is after: an explanation of a piece of code, or a sentence
 * to cite.
 *
 * "What does retryFailedEvent do?" is not asking for a line someone wrote
 * about retryFailedEvent. Often nobody wrote one. It is asking what the code
 * does, and the code is the answer. This module tells the two apart, so that
 * a later stage can send the first kind somewhere other than the cited-line
 * composer. It decides nothing else: it does not answer, rank, or cite.
 *
 * A question is `explain-code` when both of these hold:
 *
 *   1. It is phrased as a request for behaviour or purpose: "what does X do",
 *      "how does X work", "explain X", "walk me through X", "what is the
 *      purpose of X", and their close variants.
 *   2. X is a piece of code: a function, a component, a file.
 *
 * The second test is where it can go wrong, because the same phrasing asks
 * about a contract or a policy just as often. So the loaded material decides.
 * With `chunks` given, X counts only when source code declares it, uses it, or
 * is a file of that name. "What does GitHub do?" and "explain the refund
 * policy" stay with cite-or-silence however they are written.
 *
 * Without `chunks` there is nothing to check against, and X is taken at how
 * the question writes it: an identifier (`retryFailedEvent`), a file name
 * (`retry.ts`), a name the asker calls code ("the retry function"), or a bare
 * name ("what does retry do"). Such a target says so in `grounding`.
 *
 * Everything else is `cite-or-silence`, with the reason.
 */
import type { IndexedChunk } from "../repo/types.ts";
import { asksAboutWholeApp } from "./question.ts";
import { isSource, symbolCandidates, symbolKey, symbolNamed, type NamedSymbol } from "./query-symbols.ts";
import { isTestEvidencePath, mayDeclareIn } from "./retrieve.ts";
import { normalizeSpokenQuestion } from "./spoken.ts";

/** The phrasing that made the question a request for an explanation. */
export type ExplainPattern =
  /** "what does X do", "what is X doing", "tell me what X does" */
  | "what-does"
  /** "how does X work", "show me how X works", "how is X implemented" */
  | "how-does"
  /** "explain X", "can you describe X" */
  | "explain"
  /** "walk me through X" */
  | "walk-through"
  /** "what is the purpose of X", "what is X for" */
  | "purpose";

export type TargetKind =
  | "function"
  | "component"
  | "file"
  /** Any other named code: a class, a type, a constant, or a name whose kind is not known. */
  | "symbol";

/** What makes the target a piece of code. */
export type Grounding =
  /** Source code declares it. */
  | "declared"
  /** It is a source file, by name. */
  | "file"
  /** Source code calls it or assigns a function to it, though no loaded file declares it. */
  | "used"
  /** No material was given. The question writes it as code or calls it code. */
  | "written"
  /** No material was given. A bare name, taken at its word. */
  | "unverified";

export type ExplainTarget = {
  /** The name as the code spells it, when the material confirms it. Otherwise as asked. */
  name: string;
  /** The name as the question has it: "sidebar list item", "retry()". */
  asked: string;
  kind: TargetKind;
  grounding: Grounding;
  /** Files that declare it, are it, or use it. Source files before tests. Empty without material. */
  paths: string[];
};

/** Why a question stays with the cited-line path. */
export type CiteReason =
  /** Not phrased as a request to explain anything. */
  | "not-an-explanation"
  /** Asks about the app as a whole. The overview and architecture paths own that. */
  | "whole-app"
  /** Asks for an explanation of nothing nameable: "explain that", "walk me through what happened". */
  | "no-target"
  /** Names a document: "explain the refund policy", "walk me through deck.pptx". */
  | "document"
  /** Names something the loaded source code does not hold. */
  | "not-in-code"
  /** No material was given and the name is ordinary words: "how does the billing flow work". */
  | "unverified";

export type QuestionIntent =
  | {
      kind: "explain-code";
      pattern: ExplainPattern;
      /** What to explain. Never empty; in the order the question names them. */
      targets: ExplainTarget[];
    }
  | {
      kind: "cite-or-silence";
      reason: CiteReason;
      /** Set when the phrasing was a request to explain and the target ruled it out. */
      pattern?: ExplainPattern;
    };

export type IntentOptions = {
  /**
   * Every chunk the search may draw on. Only source code is read. Given, the
   * target must be found there. Leave it out only where nothing is loaded to
   * check against.
   */
  chunks?: IndexedChunk[];
  /** Names that mean the app itself, such as the pack's name. */
  appNames?: string[];
};

/** Adverbs a speaker puts before the verb: "what does it actually do". */
const ADVERBS = "(?:(?:actually|really|even|exactly|normally|usually|basically)\\s+)*";

/** What may follow the verb without changing what is asked: "…do in the events page", "…work under the hood". */
const TAIL =
  "(?:\\s+(?:in|inside|within|on|at|to|for|with|when|if|after|before|during|once|while|here|there|exactly|again|internally|today|currently|under the hood|behind the scenes|by default|right now|at a high level|in general|end to end)\\b.*)?";

/** Tried in order. The first that matches names the pattern and captures X. */
const ASKED: Array<{ pattern: ExplainPattern; form: RegExp }> = [
  // what does retry do
  { pattern: "what-does", form: new RegExp(`\\bwhat (?:does|do|did|would|will|should) (.+?) ${ADVERBS}do\\b${TAIL}$`, "i") },
  // what is retry doing
  { pattern: "what-does", form: new RegExp(`\\bwhat(?:'s| is| are| was) (.+?) ${ADVERBS}doing\\b${TAIL}$`, "i") },
  // tell me what retry does
  {
    pattern: "what-does",
    form: new RegExp(`\\bwhat (?!(?:does|do|did|is|are|was|would|will|should)\\b)(.+?) ${ADVERBS}does\\b${TAIL}$`, "i"),
  },
  // how does retry work
  {
    pattern: "how-does",
    form: new RegExp(
      `\\bhow (?:does|do|did|would|will|should) (.+?) ${ADVERBS}(?:work|function|operate|behave)\\b${TAIL}$`,
      "i",
    ),
  },
  // show me how retry works
  {
    pattern: "how-does",
    form: new RegExp(
      `\\bhow (?!(?:does|do|did|is|are|was|were|would|will|should)\\b)(.+?) ${ADVERBS}(?:works|functions|operates|behaves)\\b${TAIL}$`,
      "i",
    ),
  },
  // how is retry implemented
  {
    pattern: "how-does",
    form: new RegExp(
      `\\bhow (?:is|are|was|were) (.+?) ${ADVERBS}(?:implemented|working|wired up|wired|put together)\\b${TAIL}$`,
      "i",
    ),
  },
  // what is the purpose of retry
  {
    pattern: "purpose",
    form: /\bwhat(?:'s| is| are| was) the (?:(?:main|whole|actual|real|intended) )?(?:purpose|point|role|job|goal|use|responsibility) of (.+)$/i,
  },
  // what is retry for
  {
    pattern: "purpose",
    form: new RegExp(`\\bwhat(?:'s| is| are| was) (.+?) ${ADVERBS}(?:(?:used|meant|there|here|responsible) )?for$`, "i"),
  },
];

/**
 * What comes before a request: "can you", "I'd like you to", "please". A verb
 * of asking only counts in this position. "The docs explain retry logic" is a
 * statement and has "explain" in the middle of it.
 */
const REQUEST = new RegExp(
  `^(?:(?:${[
    "(?:can|could|would|will) (?:you|someone|somebody|anyone|anybody)(?: (?:please|just|quickly|briefly|maybe|also|first))*",
    "(?:i(?:'d| would) (?:like|love)|i want|i need|we need)(?: (?:you|someone))? to",
    "let(?:'s| us| me)",
    "help (?:me|us)",
    "please|just|now|then|first|next|also|quickly|briefly",
  ].join("|")})[\\s,]+)*`,
  "i",
);

const WALK = /^(?:(?:walk|talk|take|run|step|guide) (?:me|us|everyone|them|the team) through|(?:walk|go|run|step) through) (.+)$/i;
const EXPLAIN = /^(?:explain|describe)(?: (?:to|for) (?:me|us|everyone|the team))?(?: (?:me|us))? (.+)$/i;

/** Words after the target that are about the asking, not the target. */
const TRAILER =
  /(?:[\s,]+(?:please|for me|to me|for us|to us|again|real quick|quickly|briefly|exactly|here|in detail|step by step|line by line|end to end|at a high level|in (?:this|the|our) (?:repo|repository|codebase|code|app|project)))+$/i;

/** "the code in retry.ts", "the purpose of retry": the target is what follows. */
const WRAPPER =
  /^(?:the\s+)?(?:code|logic|implementation|internals|body|contents|purpose|point|role|job)\s+(?:of|in|inside|for|behind)\s+/i;

const DETERMINER = /^(?:the|this|that|these|those|our|your|my|their|its|a|an)\s+/i;

/** Words that point instead of naming. A thread resolves these before a search; here they name nothing. */
const POINTERS = new Set(
  `it this that these those they them we us you i he she one ones here there all any everyone everybody everything
   anything something someone people things stuff yourself what how why when where who which whether if`
    .split(/\s+/)
    .filter(Boolean),
);

/** What the asker calls a piece of code, and the kind that says it is. */
const CODE_NOUN: Record<string, TargetKind> = {
  function: "function",
  func: "function",
  method: "function",
  hook: "function",
  handler: "function",
  helper: "function",
  callback: "function",
  util: "function",
  utility: "function",
  reducer: "function",
  selector: "function",
  middleware: "function",
  component: "component",
  widget: "component",
  file: "file",
  module: "file",
  script: "file",
  class: "symbol",
  type: "symbol",
  interface: "symbol",
  enum: "symbol",
  struct: "symbol",
  constant: "symbol",
  const: "symbol",
  variable: "symbol",
};
const NOUNS = Object.keys(CODE_NOUN).join("|");
const NOUN_LAST = new RegExp(`^(.*?)\\s*\\b(${NOUNS})s?$`, "i");
const NOUN_FIRST = new RegExp(`^(${NOUNS})\\s+(?:called\\s+|named\\s+)?(.+)$`, "i");

/** A document, by what the asker calls it. Read by the cited-line path, which is built for it. */
const DOCUMENT_NOUN = new Set(
  `contract policy agreement clause document doc docs documentation paper deck slide slides pdf spreadsheet sheet
   chapter section report memo lecture guide readme appendix proposal invoice transcript article`
    .split(/\s+/)
    .filter(Boolean),
);
const DOCUMENT_FILE = /\.(md|mdx|markdown|txt|rst|adoc|docx?|pptx?|xlsx?|csv|pdf|rtf|odt|key|pages)$/i;

/** "the retry logic" is asked about `retry`. Dropped only when the whole phrase names nothing. */
const GENERIC_TAIL =
  /\s+(?:logic|flow|code|part|piece|bit|thing|stuff|process|mechanism|handling|implementation|feature|functionality|behaviou?r|step|call)$/i;

/** `retry.ts`, `src/events/retry.ts`, `SidebarListItem.module.css`. The stem has two characters or more, so "e.g." is not one. */
const FILE_NAME = /^(?:[\w.@-]+\/)*[\w@-]{2,}(?:\.[\w-]+)*\.[A-Za-z][A-Za-z0-9]{0,7}$/;

/** Files where a capitalised function is, by convention, a component. */
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i;

/** What the line of a variable's declaration has when the variable holds a function. */
const FUNCTION_VALUE = /=>|\bfunction\b|=[ \t]*(?:async[ \t]+)?\(/;

const MAX_PLAIN_WORDS = 4;
const MAX_PATHS = 5;

/** How a part of the question names its target, before the material is asked. */
type Candidate = {
  asked: string;
  name: string;
  written: "file" | "identifier" | "noun" | "plain";
  /** The kind the writing suggests, or the asker's own word for it. */
  kind: TargetKind;
  /** True when the asker's word decided `kind`. */
  kindSaid: boolean;
  /** No "the" or "this" in front: "what does retry do". */
  bare: boolean;
  /** The name with the asker's noun still on it: "retry handler", which the code may spell `retryHandler`. */
  full?: string;
};

type Read = { candidates: Candidate[]; reason: CiteReason | null };

/**
 * The request for an explanation in a question, and what it is a request to
 * explain, as worded. Null when the question is not one. Reads the wording
 * only: "the refund policy" is a perfectly good `about`.
 */
export function explainRequest(question: string): { pattern: ExplainPattern; about: string } | null {
  const text = normalizeSpokenQuestion(question)
    .canonical.replace(/[\u2018\u2019]/g, "'")
    .replace(/[\s?.!]+$/, "")
    .trim();
  if (!text) return null;
  for (const { pattern, form } of ASKED) {
    const about = form.exec(text)?.[1]?.trim();
    if (about) return { pattern, about };
  }
  const asked = text.replace(REQUEST, "");
  const walk = WALK.exec(asked)?.[1]?.trim();
  if (walk) return { pattern: "walk-through", about: walk };
  const explain = EXPLAIN.exec(asked)?.[1]?.trim();
  if (explain) return { pattern: "explain", about: explain };
  return null;
}

/** Classifies a question. See the note at the top of this file. */
export function classifyIntent(question: string, options: IntentOptions = {}): QuestionIntent {
  const request = explainRequest(question);
  if (!request) return { kind: "cite-or-silence", reason: "not-an-explanation" };
  const { pattern } = request;
  const stay = (reason: CiteReason): QuestionIntent => ({ kind: "cite-or-silence", reason, pattern });

  const targets: ExplainTarget[] = [];
  const seen = new Set<string>();
  let reason: CiteReason = "no-target";
  const note = (next: CiteReason) => {
    if (RANK[next] > RANK[reason]) reason = next;
  };

  for (const piece of piecesOf(request.about)) {
    const read = readPiece(piece, options.appNames);
    if (read.reason) note(read.reason);
    for (const candidate of read.candidates) {
      const target = options.chunks ? confirm(candidate, options.chunks) : takeAsWritten(candidate);
      if (!target) {
        note(options.chunks ? "not-in-code" : "unverified");
        continue;
      }
      const key = `${target.kind === "file" ? "file" : "name"}:${symbolKey(target.name)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push(target);
    }
  }
  return targets.length > 0 ? { kind: "explain-code", pattern, targets } : stay(reason);
}

/** When several parts of a question are turned away, the reason that says the most. */
const RANK: Record<CiteReason, number> = {
  "not-an-explanation": 0,
  "no-target": 1,
  unverified: 2,
  "not-in-code": 3,
  document: 4,
  "whole-app": 5,
};

/** "retry and retryFailedEvent" names two things. */
function piecesOf(about: string): string[] {
  return about
    .replace(TRAILER, "")
    .split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/i)
    .map((piece) => piece.replace(TRAILER, "").replace(WRAPPER, "").trim())
    .filter(Boolean);
}

function kindOfIdentifier(name: string, called: boolean): TargetKind {
  if (called) return "function";
  if (/^[A-Z0-9_]+$/.test(name)) return "symbol";
  return /^[A-Z]/.test(name) ? "component" : "function";
}

function readPiece(piece: string, appNames?: string[]): Read {
  const named = piece.replace(DETERMINER, "").trim();
  const bare = named === piece;
  const words = named.split(/\s+/).filter(Boolean);
  const first = words[0]?.toLowerCase().replace(/[^a-z]/g, "") ?? "";
  if (words.length === 0 || POINTERS.has(first)) return { candidates: [], reason: "no-target" };

  // The asker's own word for it, at either end: "the retry function", "function retry".
  const last = NOUN_LAST.exec(named);
  const lead = last ? null : NOUN_FIRST.exec(named);
  const saidKind = last ? CODE_NOUN[last[2]!.toLowerCase()] : lead ? CODE_NOUN[lead[1]!.toLowerCase()] : undefined;
  const rest = (last ? last[1]! : lead ? lead[2]! : named).replace(DETERMINER, "").trim();
  // "that function", "this component": a pointer with a noun on it.
  if (!rest) return { candidates: [], reason: "no-target" };

  const candidates: Candidate[] = [];

  // File names, as written.
  let document = false;
  for (const raw of rest.split(/\s+/)) {
    const token = raw.replace(/^[`'"(]+|[`'"),;:]+$/g, "");
    if (!FILE_NAME.test(token)) continue;
    if (DOCUMENT_FILE.test(token)) {
      document = true;
      continue;
    }
    candidates.push({ asked: token, name: token, written: "file", kind: "file", kindSaid: false, bare });
  }

  // Identifiers, as written. A file name's own stem is not asked about twice.
  const fileKeys = new Set(candidates.map((candidate) => symbolKey(candidate.name.split("/").pop()!.replace(/\.[^.]+$/, ""))));
  for (const symbol of symbolCandidates(rest)) {
    if (fileKeys.has(symbol.key) || candidates.some((candidate) => candidate.name.includes(symbol.name))) continue;
    const called = rest.includes(`${symbol.name}()`);
    candidates.push({
      asked: called ? `${symbol.name}()` : symbol.name,
      name: symbol.name,
      written: "identifier",
      kind: saidKind ?? kindOfIdentifier(symbol.name, called),
      kindSaid: saidKind !== undefined,
      bare,
    });
  }
  if (candidates.length > 0) return { candidates, reason: null };
  if (document) return { candidates: [], reason: "document" };

  // Ordinary words from here on. "This app", "the whole system" and the
  // pack's own name are the app itself, which is not a piece of it.
  const plain = rest.split(/\s+/);
  if (!saidKind && asksAboutWholeApp(rest, appNames)) return { candidates: [], reason: "whole-app" };
  if (plain.length > MAX_PLAIN_WORDS || !plain.every((word) => /^[A-Za-z][A-Za-z0-9-]*$/.test(word))) {
    return { candidates: [], reason: "no-target" };
  }
  if (!saidKind && DOCUMENT_NOUN.has(plain.at(-1)!.toLowerCase())) return { candidates: [], reason: "document" };
  return {
    candidates: [
      {
        asked: rest,
        name: rest,
        written: saidKind ? "noun" : "plain",
        kind: saidKind ?? "symbol",
        kindSaid: saidKind !== undefined,
        bare,
        full: saidKind && named !== rest ? named : undefined,
      },
    ],
    reason: null,
  };
}

/** With nothing loaded to check against: is the wording alone enough? */
function takeAsWritten(candidate: Candidate): ExplainTarget | null {
  const target = (grounding: Grounding): ExplainTarget => ({
    name: candidate.name,
    asked: candidate.asked,
    kind: candidate.kind,
    grounding,
    paths: [],
  });
  if (candidate.written === "file" || candidate.written === "identifier") return target("written");
  // "The budget file" may be a spreadsheet. Any other code noun is the asker saying it is code.
  if (candidate.written === "noun") return candidate.kind === "file" ? null : target("written");
  // "What does retry do": a bare name. "How does the billing flow work" is not one.
  const oneWord = !/\s/.test(candidate.name);
  return candidate.bare && oneWord && candidate.name.length >= 3 ? target("unverified") : null;
}

/** The source files of a set of chunks, looked up by full path and by the key of their name. */
type FileIndex = {
  /** Lower-case path to the path as loaded. */
  paths: Map<string, string>;
  /** `symbolKey` of a file's stem to its paths: "sidebarlistitem" for `SidebarListItem.tsx`. */
  stems: Map<string, string[]>;
};

const FILES = new WeakMap<IndexedChunk[], FileIndex>();

function fileIndexOf(chunks: IndexedChunk[]): FileIndex {
  const cached = FILES.get(chunks);
  if (cached) return cached;
  const index: FileIndex = { paths: new Map(), stems: new Map() };
  const add = (key: string, path: string) => {
    if (key.length < 3) return;
    const list = index.stems.get(key);
    if (!list) index.stems.set(key, [path]);
    else if (!list.includes(path)) list.push(path);
  };
  let previous = "";
  for (const chunk of chunks) {
    // Chunks arrive file by file.
    if (chunk.path === previous || !isSource(chunk)) continue;
    previous = chunk.path;
    const lower = chunk.path.toLowerCase();
    if (index.paths.has(lower)) continue;
    index.paths.set(lower, chunk.path);
    const segments = chunk.path.split("/");
    const stem = segments.at(-1)!.replace(/\.[^.]+$/, "");
    add(symbolKey(stem), chunk.path);
    // `SidebarListItem/index.tsx` is the SidebarListItem file.
    if (/^index$/i.test(stem) && segments.length > 1) add(symbolKey(segments.at(-2)!), chunk.path);
  }
  FILES.set(chunks, index);
  return index;
}

function sourceFirst(paths: Iterable<string>): string[] {
  const all = [...new Set(paths)];
  return [...all.filter((path) => !isTestEvidencePath(path)), ...all.filter((path) => isTestEvidencePath(path))].slice(
    0,
    MAX_PATHS,
  );
}

/** Is the candidate in the loaded source code? Null when it is not. */
function confirm(candidate: Candidate, chunks: IndexedChunk[]): ExplainTarget | null {
  const files = fileIndexOf(chunks);
  if (candidate.written === "file") {
    const wanted = candidate.name.toLowerCase().replace(/^\.?\//, "");
    const paths: string[] = [];
    for (const [lower, path] of files.paths) {
      if (lower === wanted || lower.endsWith(`/${wanted}`)) paths.push(path);
    }
    if (paths.length === 0) return null;
    const first = sourceFirst(paths);
    return { name: first[0]!.split("/").pop()!, asked: candidate.asked, kind: "file", grounding: "file", paths: first };
  }

  // In order: "retry handler" as one name, then "retry", then "retry" out of "retry logic".
  const tries: Array<{ name: string; said: boolean }> = [];
  if (candidate.full) tries.push({ name: candidate.full, said: false });
  tries.push({ name: candidate.name, said: candidate.kindSaid });
  if (candidate.written === "plain" && GENERIC_TAIL.test(candidate.name)) {
    tries.push({ name: candidate.name.replace(GENERIC_TAIL, ""), said: false });
  }
  for (const { name, said } of tries) {
    const symbol = symbolNamed(name);
    if (!symbol) continue;
    const found = inCode(symbol, candidate.asked, said ? candidate.kind : null, chunks, files);
    if (found) return found;
  }
  return null;
}

/**
 * Where source code has the name, strongest first: a declaration, a file of
 * that name, a use. `said` is the asker's own word for the kind, when there
 * was one.
 */
function inCode(
  symbol: NamedSymbol,
  asked: string,
  said: TargetKind | null,
  chunks: IndexedChunk[],
  files: FileIndex,
): ExplainTarget | null {
  const named = files.stems.get(symbol.key);
  const asFile = (): ExplainTarget | null => {
    if (!named) return null;
    const paths = sourceFirst(named);
    return { name: paths[0]!.split("/").pop()!, asked, kind: "file", grounding: "file", paths };
  };
  // "The retry file" is the file, even when a function has the same name.
  if (said === "file") {
    const file = asFile();
    if (file) return file;
  }

  const name = symbol.parts.join("_?");
  const may = mayDeclareIn(chunks)(symbol);
  const holding = chunks.filter((chunk) => isSource(chunk) && may(chunk));
  const spelling = new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "i");
  const typeLike = new RegExp(
    `\\b(?:class|interface|type|enum|struct|trait|namespace|module|object)[ \\t]+${name}(?![\\w$])`,
    "i",
  );
  // `const retry`, `static RETRY`: the name declared as a variable.
  const variable = new RegExp(
    `^[ \\t]*(?:(?:export|default|declare|public|private|protected|internal|final|readonly|pub)[ \\t]+)*(?:const|let|var|val|static)[ \\t]+(?:mut[ \\t]+)?${name}(?![\\w$])`,
    "i",
  );
  // The code says what kind it is where it can. The asker's word is for where it cannot.
  const kindOf = (spelled: string, path: string, shape: "type" | "function" | "value" | "unknown"): TargetKind => {
    if (shape === "type" || /^[A-Z0-9_]+$/.test(spelled)) return "symbol";
    if (/^[A-Z]/.test(spelled) && SCRIPT_FILE.test(path)) return "component";
    if (said === "component") return "component";
    return shape === "value" ? "symbol" : "function";
  };

  // Declared.
  const declaring: Array<{ chunk: IndexedChunk; line: string }> = [];
  // Every declaration in a chunk, not only the first: one chunk can hold a type
  // and a function whose names differ only in case.
  const everyDeclaration = new RegExp(
    symbol.declaration.source,
    symbol.declaration.flags.includes("g") ? symbol.declaration.flags : `${symbol.declaration.flags}g`,
  );
  for (const chunk of holding) {
    for (const match of chunk.text.matchAll(everyDeclaration)) {
      const end = chunk.text.indexOf("\n", match.index + match[0].length);
      declaring.push({ chunk, line: chunk.text.slice(match.index, end < 0 ? undefined : end) });
    }
  }
  if (declaring.length > 0) {
    // `explainWindows` and `ExplainWindows` can both be declared, even in one
    // file. The one spelled the way it was asked is the one that was asked about.
    const asWritten = new RegExp(`(?<![\\w$])${symbol.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`);
    const ranked = [
      ...declaring.filter((entry) => asWritten.test(entry.line)),
      ...declaring.filter((entry) => !asWritten.test(entry.line)),
    ];
    const paths = sourceFirst(ranked.map((entry) => entry.chunk.path));
    const best = ranked.find((entry) => entry.chunk.path === paths[0]) ?? ranked[0]!;
    const spelled = spelling.exec(best.line)?.[0] ?? symbol.name;
    // A structured chunk says what it holds, when this name is what it holds
    // and not a method inside it.
    const held = best.chunk as { symbol?: string; symbolKind?: string };
    const parsed = held.symbol && symbolKey(held.symbol) === symbol.key ? held.symbolKind : undefined;
    const isType = typeLike.test(best.line) || parsed === "class" || parsed === "interface" || parsed === "type";
    // `const stripe = new Stripe(…)` holds a value. `const retry = async () => …` is a function.
    const shape = isType ? "type" : variable.test(best.line) && !FUNCTION_VALUE.test(best.line) ? "value" : "function";
    return { name: spelled, asked, kind: kindOf(spelled, best.chunk.path, shape), grounding: "declared", paths };
  }

  // A file of that name.
  const file = asFile();
  if (file) return file;

  // Used: called, rendered, imported, constructed, given a function, or
  // unpacked from an object, at any depth. A handler defined inside a
  // component is found here. A mention in a comment or a string is not one of
  // these, which is what keeps "what does GitHub do" out.
  const use = new RegExp(
    [
      `(?:^|[^\\w$.])(?:const|let|var|val|function\\*?|def|fn|func|fun)[ \\t]+${name}(?![\\w$])`,
      `(?<![\\w$])${name}\\(`,
      `<${name}(?=[\\s/>])`,
      `\\bnew[ \\t]+${name}(?![\\w$])`,
      `\\bimport\\b[^;\\n]*(?<![\\w$])${name}(?![\\w$])`,
      `(?<![\\w$])${name}[ \\t]*[:=][ \\t]*(?:async\\b|function\\b|\\([^)\\n]*\\)[ \\t]*(?::[^=\\n]+)?=>|[A-Za-z_$][\\w$]*[ \\t]*=>)`,
      `[{,][ \\t]*${name}[ \\t]*(?=[,}])`,
    ].join("|"),
    "im",
  );
  const using: Array<{ chunk: IndexedChunk; text: string }> = [];
  for (const chunk of holding) {
    const text = use.exec(chunk.text)?.[0];
    if (text) using.push({ chunk, text });
  }
  if (using.length === 0) return null;
  const paths = sourceFirst(using.map((entry) => entry.chunk.path));
  const best = using.find((entry) => entry.chunk.path === paths[0]) ?? using[0]!;
  const spelled = spelling.exec(best.text)?.[0] ?? symbol.name;
  const shape = /^\s*new\b/.test(best.text) ? "type" : "unknown";
  return { name: spelled, asked, kind: kindOf(spelled, best.chunk.path, shape), grounding: "used", paths };
}
