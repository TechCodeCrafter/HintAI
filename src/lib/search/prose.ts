/**
 * The single extraction boundary for spoken claims.
 *
 * Everything here is extractive: it finds prose a file already wrote about
 * itself and normalizes it for speech. It never infers sequence, causality or
 * behavior that is not written down. If the evidence does not state what
 * something does, the answer is silence, not a composed guess.
 *
 * Every result carries the range it was read from. Extraction rewrites the text
 * on its way to being spoken — unindenting, rejoining wrapped lines, dropping
 * comment markers — so the offsets are threaded through those transforms rather
 * than recovered afterwards by searching for the sentence, which cannot
 * distinguish two identical sentences and fails outright once the text has been
 * normalized away from what the file contains.
 */
import {
  type Mapped,
  joinMapped,
  linesOf,
  mappedSlice,
  rangeOf,
  splitMapped,
  stripLeading,
  trimMapped,
} from "./text-map.ts";

/** A line that explains what the thing does, rather than merely naming it. */
const DESCRIBES =
  /\b(this (?:api|service|app|application|module|package|library|system|server|worker|script|pipeline|repo|project|tool|endpoint|route|handler|function)|provides|handles|manages|exposes|implements|serves|extracts|generates|processes|converts|orchestrates|coordinates|allows|enables|returns|accepts|validates|uploads|downloads|responsible for|used (?:to|for)|is an?|acts as)\b/i;

/** Titles, banners and separators. "FastAPI Main Application" is not a purpose. */
export function isHeading(line: string): boolean {
  if (/^#{1,6}\s/.test(line)) return true;
  if (/\.{3}$/.test(line)) return true;
  if (/^[-*=_]{3,}$/.test(line)) return true;
  const words = line.split(/\s+/).filter(Boolean).length;
  if (!/[.!?]$/.test(line) && words <= 6) return true;
  if (/^[A-Z0-9 _/-]+$/.test(line) && words <= 8) return true;
  return false;
}

/** A clipped code fragment closes brackets it never opened. */
function balanced(line: string): boolean {
  for (const [open, close] of [
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
  ]) {
    const opens = line.split(open).length - 1;
    const closes = line.split(close).length - 1;
    if (closes > opens) return false;
  }
  return (line.split('"').length - 1) % 2 === 0;
}

function isDescriptive(line: string): boolean {
  if (line.length < 16) return false;
  if (/^[-*•]\s/.test(line)) return false;
  if (/^(https?:|\/\/|import |from |def |class |@|\$)/.test(line)) return false;
  if (/[=;{}]|\(\)|=>/.test(line)) return false;
  // A question is not a claim, and a sentence starts with a capital.
  if (/\?$/.test(line)) return false;
  if (!/^[A-Z]/.test(line)) return false;
  if (!balanced(line)) return false;
  if (isHeading(line)) return false;
  if (DESCRIBES.test(line)) return true;
  // Without a describing verb, only a full sentence carries enough to say.
  return /[.!?]$/.test(line) && line.split(/\s+/).filter(Boolean).length >= 8;
}

const BULLET = /^[-*•]\s+/;

/**
 * A docstring label like "Single Responsibility:" or "Note:" annotates the
 * sentence for a reader; it is not part of the claim.
 */
const LABEL = /^[A-Z][A-Za-z]*(?: [A-Za-z]+){0,3}:\s+(?=[A-Z])/;

/**
 * Markdown delimiters are written, not spoken — but `_` and backtick are also
 * identifier characters. Removing them by character class rewrites `_bg_index`
 * as "bgindex", a token that does not exist in the file the Card cites, which
 * breaks the one rule the Card has: the spoken claim is supported exactly by
 * the evidence. So each construct is matched as a delimiter pair, and anything
 * ambiguous is left as written. Preserving a stray underscore only reads a
 * little oddly; inventing an identifier makes the citation a lie.
 */
export function plain(text: string): string {
  const code: string[] = [];
  const spoken = text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    // Inline code is set aside so the emphasis passes cannot reach inside it.
    .replace(/`+([^`]+)`+/g, (_all, inner: string) => `\u0000${code.push(inner) - 1}\u0000`)
    // Asterisks never occur in identifiers, so a closed run is always emphasis.
    .replace(/(\*{1,3})(?=\S)([\s\S]*?\S)\1/g, "$2")
    // Underscore emphasis spans words and, as in Markdown itself, never binds
    // inside a word — otherwise "foo_bar from some_id" reads as emphasis and
    // both identifiers are destroyed. A lone token fenced by underscores is an
    // identifier — `__init__`, `_bg_index` — so formatting also requires
    // internal whitespace and no further underscores.
    .replace(/(?<![A-Za-z0-9_])(_{1,2})(?=\S)([^_]*\s[^_]*?\S)\1(?![A-Za-z0-9_])/g, "$2")
    .replace(LABEL, "")
    .replace(/\s+/g, " ")
    .trim();
  const mark = "\u0000";
  return spoken.replace(new RegExp(`${mark}(\\d+)${mark}`, "g"), (_all, i: string) => code[Number(i)]);
}

/** One sentence per entry, so a dense paragraph never lands whole on the Card. */
function sentencesIn(unit: Mapped): Mapped[] {
  return splitMapped(unit, /(?<=[.!?])\s+/)
    .map(trimMapped)
    .filter((piece) => piece.text.length > 0);
}

/**
 * Rejoins hard-wrapped prose. Docstrings wrap sentences across lines, so
 * reading line-by-line would cut a claim mid-clause — "…using openpyxl and".
 * Headings, bullets and list lead-ins stay separate units.
 */
function paragraphs(block: Mapped): Mapped[] {
  const out: Mapped[] = [];
  let buffer: Mapped[] = [];
  const flush = () => {
    if (buffer.length) out.push(joinMapped(buffer, " "));
    buffer = [];
  };
  for (const raw of linesOf(block)) {
    const line = trimMapped(raw);
    if (!line.text) {
      flush();
      continue;
    }
    if (BULLET.test(line.text) || line.text.endsWith(":") || isHeading(line.text)) {
      flush();
      out.push(line);
      continue;
    }
    // Only a lowercase start continues a wrapped sentence. A new capital means
    // a new comment line, and joining them would read as a run-on.
    if (buffer.length && !/^[a-z(]/.test(line.text)) flush();
    buffer.push(line);
  }
  flush();
  return out;
}

type Source = { path: string; content: string };

/** Uploaded office and plain-text files — no docstring wrapper to hunt for. */
const PLAIN_DOCUMENT = /\.(md|mdx|rst|txt|docx|pptx|ppt|xlsx|csv|adoc)$/i;

/** The prose a file carries about itself: docstring, block comment, or markdown. */
function docBlock(source: Source): Mapped {
  const content = source.content;
  if (PLAIN_DOCUMENT.test(source.path)) return mappedSlice(content, 0, 8000);

  const py = /(?:"""|''')([\s\S]*?)(?:"""|''')/.exec(content);
  if (py?.[1]) {
    const start = py.index + 3;
    return mappedSlice(content, start, start + py[1].length);
  }

  const js = /\/\*\*?([\s\S]*?)\*\//.exec(content);
  if (js?.[1]) {
    const start = js.index + (js[0].startsWith("/**") ? 3 : 2);
    const body = mappedSlice(content, start, start + js[1].length);
    // Per line, so stripping the leading asterisks keeps every offset exact.
    return joinMapped(
      linesOf(body).map((line) => stripLeading(line, /\s*\*+/)),
      "\n",
    );
  }

  const commented = linesOf(mappedSlice(content))
    .slice(0, 24)
    .filter((line) => /^\s*(#|\/\/)/.test(line.text))
    .map((line) => stripLeading(line, /\s*(?:#|\/\/)+\s?/));
  return joinMapped(commented, "\n");
}

/**
 * A piece of prose, and the exact range of the source it was read from.
 * `raw` is the derived extract (comment markers may already be gone);
 * `start`/`end` are half-open offsets into the **raw source** passed to
 * `proseOf`, threaded through `Mapped` — never into `plain()` output.
 * `text` is that same evidence rendered for speech. Only the source slice
 * is ever used to prove location.
 */
export type ProseSpan = {
  raw: string;
  text: string;
  start: number;
  end: number;
};

/** True when the span's offsets are a real half-open range of `content`. */
export function proseSpanInSource(content: string, span: ProseSpan): boolean {
  if (span.start < 0 || span.end > content.length || span.start >= span.end) return false;
  return content.slice(span.start, span.end).length === span.end - span.start;
}

function proseSpan(unit: Mapped, render: (raw: string) => string = plain): ProseSpan | null {
  const range = rangeOf(unit);
  if (!range || range.start >= range.end) return null;
  const text = render(unit.text);
  if (!text) return null;
  return { raw: unit.text, text, start: range.start, end: range.end };
}

export type Prose = {
  /** The first written sentence that states behavior. */
  description: ProseSpan | null;
  /** Bulleted capabilities beneath it, in the file's own words. */
  capabilities: ProseSpan[];
  /** The line introducing those bullets, e.g. "This API provides endpoints for". */
  listLead: ProseSpan | null;
  /** Further descriptive sentences after the first, each sayable on its own. */
  more?: ProseSpan[];
};

/**
 * What a file says about itself. `null` when it says nothing a person could
 * read aloud — which is a valid, and preferable, outcome.
 */
export function proseOf(source: Source): Prose | null {
  const block = docBlock(source);
  if (!block.text.trim()) return null;
  const lines = linesOf(block)
    .map(trimMapped)
    .filter((line) => line.text.length > 0);

  const sentences = paragraphs(block)
    .filter((unit) => !isHeading(unit.text) && !BULLET.test(unit.text) && !unit.text.endsWith(":"))
    .flatMap(sentencesIn)
    .filter((sentence) => isDescriptive(sentence.text));
  const descriptive = sentences[0];

  // Never truncate: a sentence too long to say is dropped, not clipped.
  const candidate = descriptive ? proseSpan(descriptive) : null;
  const description = candidate && candidate.text.length <= 240 ? candidate : null;

  const capabilities = lines
    .filter((line) => BULLET.test(line.text))
    .map((line) =>
      proseSpan(stripLeading(line, BULLET), (raw) => {
        const spoken = plain(raw).replace(/[.,;]$/, "").trim();
        return /^[A-Z][a-z]/.test(spoken) ? `${spoken[0].toLowerCase()}${spoken.slice(1)}` : spoken;
      }),
    )
    .filter((span): span is ProseSpan => span !== null)
    // A capability is a short phrase. Separators mean it is a nested list.
    .filter((span) => span.text.length > 2 && span.text.length < 60 && !/[·—|:]/.test(span.text))
    .slice(0, 6);

  // The line directly above the first bullet, when it introduces the list.
  const firstBullet = lines.findIndex((line) => BULLET.test(line.text));
  let listLead: ProseSpan | null = null;
  if (firstBullet > 0) {
    const above = lines[firstBullet - 1];
    if (above.text.endsWith(":") && !isHeading(above.text)) {
      listLead = proseSpan(trimMapped(sliceColon(above)), plain);
    }
  }

  if (!description && capabilities.length < 2) return null;
  const more = sentences
    .slice(1, 4)
    .map((sentence) => proseSpan(sentence))
    .filter((span): span is ProseSpan => span !== null && span.text.length <= 240);
  return { description, capabilities, listLead, more };
}

/**
 * Sections of a README that say how to get, run or change the project. A
 * sentence under one of them is an instruction, not a statement of what the
 * project is, however complete a sentence it is.
 */
const SETUP_SECTION =
  /^(?:install|getting started|get started|quick ?start|set ?up\b|usage\b|how to (?:use|run|install|build|deploy)\b|run(?:ning)?\b|develop|local development|build|test|deploy|contribut|licen[sc]e|change ?log|release|requirements|prerequisites|dependencies|configur|config\b|troubleshoot|faq\b|support\b|credits|acknowledg|authors|maintainers|roadmap|todo\b|table of contents|contents\b|toc\b|examples?\b|commands\b|scripts\b|environment|docker|community|sponsors|backers|security\b|code of conduct|links\b|resources\b|see also|references?\b)/i;

/** How a sentence opens when it tells the reader to do something, or points somewhere else. */
const INSTRUCTION =
  /^(?:run|install|clone|see|click|note|open|download|copy|make sure|ensure|first|then|next|finally|to (?:install|run|use|get|start|build|deploy|contribute|learn)\b|check out|visit|read|refer|please|for (?:more|details|further)\b|you (?:can|will|need|must|should|may)\b|if you\b|once\b|after\b|before\b|when you\b|welcome\b|thanks\b|thank you\b|licensed\b|copyright\b|made with\b)/i;

/** A line that is only badges and images says nothing. */
function onlyImages(line: string): boolean {
  const rest = line
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .trim();
  return rest.length === 0 && line.trim().length > 0;
}

/** "zt-rio replays failed events": the sentence opens with the project's own name. */
function opensWithName(text: string, names: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return names.some((name) => {
    const own = name.trim().toLowerCase();
    return own.length >= 2 && lower.startsWith(own) && /^[\s,:'’]/.test(lower.slice(own.length));
  });
}

/**
 * A sentence starts with a capital, and a project named in lower case is the
 * one exception: its README opens "zt-rio replays…". The rest of the gate is
 * the same one every spoken claim passes.
 */
function states(text: string, names: readonly string[]): boolean {
  if (INSTRUCTION.test(text)) return false;
  if (isDescriptive(text)) return true;
  return opensWithName(text, names) && isDescriptive(`${text[0].toUpperCase()}${text.slice(1)}`);
}

/**
 * The line a README puts directly under its title is where it says what the
 * project is, often as a phrase with no verb and no full stop: "A console for
 * replaying failed webhook events". Accepted there and nowhere else.
 */
function isTagline(text: string, names: readonly string[]): boolean {
  if (text.length < 16 || text.length > 240) return false;
  if (INSTRUCTION.test(text)) return false;
  if (/[=;{}|<>]|\(\)|=>|^https?:|\?$|:$/.test(text)) return false;
  if (!/^[A-Z0-9]/.test(text) && !opensWithName(text, names)) return false;
  if (!balanced(text)) return false;
  const words = text.split(/\s+/).filter(Boolean);
  return words.length >= 4 && words.some((word) => /^[a-z]{3,}/.test(word));
}

/**
 * What a README, or an overview document, states about the project, in the
 * order it states it. The first is the description; the rest are the
 * sentences that follow it.
 *
 * `proseOf` reads any file's opening prose and was written for docstrings. A
 * README is Markdown, and the same sentence gate reads it wrongly in both
 * directions: "**Event console** is a tool…" is refused for not starting with
 * a capital, and "Run npm install and then npm start." is accepted as a
 * description because it is a full sentence. So this reads the document as a
 * document: badges, tables, lists, code fences and front matter are not
 * prose; a wrapped paragraph is one paragraph; a quoted tagline is prose; and
 * a section about installing or running the project is not about what it is.
 *
 * Still extractive. Every span is a sentence the file wrote, with the range
 * it was read from, and a file that states nothing gives nothing.
 * `names` are what the project is called, for a sentence that opens with one.
 */
export function projectStatements(source: Source, names: readonly string[] = [], limit = 3): ProseSpan[] {
  const own = [...names];
  const units: Array<{ text: Mapped; lead: boolean }> = [];
  let buffer: Mapped[] = [];
  let fenced = false;
  let frontMatter = false;
  let sawTitle = false;
  /** A heading other than the title has been passed. */
  let sawSection = false;
  /** The first paragraph has not been read yet. */
  let leadOpen = true;
  /** The level of the setup heading being skipped, or 0. */
  let skipping = 0;

  const flush = () => {
    if (buffer.length > 0 && skipping === 0) {
      units.push({ text: joinMapped(buffer, " "), lead: leadOpen && !sawSection });
      leadOpen = false;
    }
    buffer = [];
  };
  const heading = (level: number, text: string) => {
    flush();
    if (level === 1 && !sawTitle && !sawSection) {
      sawTitle = true;
      skipping = 0;
      const title = plain(text);
      if (title) own.push(title);
      return;
    }
    sawSection = true;
    // A heading inside a setup section is still setup.
    if (skipping > 0 && level > skipping) return;
    skipping = SETUP_SECTION.test(plain(text).replace(/^[^A-Za-z0-9]+/, "")) ? level : 0;
  };

  linesOf(mappedSlice(source.content, 0, 8000)).forEach((raw, index) => {
    let line = trimMapped(raw);
    if (index === 0 && line.text === "---") {
      frontMatter = true;
      return;
    }
    if (frontMatter) {
      if (line.text === "---" || line.text === "...") frontMatter = false;
      return;
    }
    if (/^(?:```|~~~)/.test(line.text)) {
      flush();
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    if (!line.text) {
      flush();
      return;
    }
    const atx = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line.text);
    if (atx) {
      heading(atx[1].length, atx[2]);
      return;
    }
    if (/^(?:={3,}|-{3,}|~{3,}|\^{3,}|\*{3,}|_{3,})$/.test(line.text)) {
      // Under exactly one line of text this is that line's underline: a heading.
      if (buffer.length === 1 && /^[=\-~^]/.test(line.text)) {
        const title = buffer[0].text;
        buffer = [];
        heading(line.text[0] === "=" ? 1 : 2, title);
      } else {
        flush();
      }
      return;
    }
    // A quoted line is prose: "> A console for replaying failed webhooks".
    for (let depth = 0; depth < 3 && line.text.startsWith(">"); depth += 1) {
      line = trimMapped(stripLeading(line, />\s?/));
    }
    if (
      !line.text ||
      /^(?:\[!|<|\|)/.test(line.text) ||
      BULLET.test(line.text) ||
      /^\d+[.)]\s/.test(line.text) ||
      line.text.endsWith(":") ||
      onlyImages(line.text)
    ) {
      flush();
      return;
    }
    buffer.push(line);
  });
  flush();

  const out: ProseSpan[] = [];
  for (const unit of units) {
    const sentences = sentencesIn(unit.text);
    for (let i = 0; i < sentences.length && out.length < limit; i += 1) {
      const span = proseSpan(sentences[i]);
      // Never truncate: a sentence too long to say is dropped, not clipped.
      if (!span || span.text.length > 240) continue;
      const tagline = unit.lead && i === 0 && out.length === 0 && isTagline(span.text, own);
      if (tagline || states(span.text, own)) out.push(span);
    }
    if (out.length >= limit) break;
  }
  return out;
}

/** Drops the trailing colon from a list lead-in, keeping its coordinates. */
function sliceColon(line: Mapped): Mapped {
  return line.text.endsWith(":")
    ? { text: line.text.slice(0, -1), at: line.at.slice(0, -1) }
    : line;
}

const COUNT_WORDS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

export function countWord(n: number): string {
  return COUNT_WORDS[n] ?? String(n);
}

/**
 * `more` means the list is truncated, so it must not close with "and" — the
 * remainder clause finishes the sentence instead.
 */
export function listWords(parts: string[], more = false): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (more) return parts.join(", ");
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

/** Speaks a capability list at the fidelity the file supports, and no further. */
export function capabilityList(capabilities: string[], max = 4): string {
  const shown = capabilities.slice(0, max);
  const rest = capabilities.length - shown.length;
  return `${listWords(shown, rest > 0)}${rest > 0 ? `, plus ${countWord(rest)} more` : ""}`;
}
