/**
 * Why the product stayed silent, in words the room can read.
 *
 * Silence is the product working, so it must never look like the product
 * failing: every silent Card carries one sentence naming the actual cause and a
 * kind the UI can act on. Nothing here produces an answer. A reason describes
 * what was checked and why nothing was said; it never fills the gap with
 * general knowledge.
 */

export type SilenceKind =
  /** Retrieval found nothing, or the question is about things the files never name. */
  | "no-match"
  /** Retrieval found something, but too little of it overlaps the question to cite. */
  | "weak-match"
  /** Related material was read, and it does not state the answer. */
  | "not-stated"
  /** A candidate answer existed and failed the evidence check. */
  | "unverified"
  /** The question points at a document that could not be singled out. */
  | "ambiguous"
  /** The index is empty, stale, unreadable, or failed while searching. */
  | "index"
  /** The model could not be reached or did not return a usable response. */
  | "transport"
  /** The question asked what a piece of code does, and no explanation of it could be given. */
  | "not-explained"
  /** The closest files are source code, and none of them states the answer in words. */
  | "code-only";

export type Silence = { kind: SilenceKind; reason: string };

function because(kind: SilenceKind, reason: string): Silence {
  return { kind, reason };
}

export const SILENCE = {
  noMatch: because("no-match", "Nothing in your files covers this."),
  offTopic: because(
    "no-match",
    "Nothing in your files covers this. The question looks unrelated to what is loaded.",
  ),
  unknownDocument: because("no-match", "No loaded document matches that name."),
  weakMatch: because(
    "weak-match",
    "Only weak matches found. Nothing in your files covers this closely enough to cite.",
  ),
  testsOnly: because("not-stated", "Only the tests describe that. Nothing loaded says what it does."),
  noSentence: because("not-stated", "Found a related file, but nothing in it states this in words I can cite."),
  notStated: because("not-stated", "Found related material, but nothing in it states an answer I can cite."),
  notDescribed: because("not-stated", "Nothing in this material says what it does."),
  offSubject: because(
    "not-stated",
    "The closest material is about something else, so there is nothing to cite for this.",
  ),
  noSpan: because(
    "unverified",
    "I had a possible answer but could not tie it to an exact line in your files, so I stayed silent.",
  ),
  unsupported: because("unverified", "I could not back every word of that from the file."),
  whichDocument: because("ambiguous", "I cannot tell which document you mean. Name it and ask again."),
  ambiguousDocument: because(
    "ambiguous",
    "More than one loaded document matches that name. Name the one you mean and ask again.",
  ),
  stale: because("index", "That material changed since it was indexed, so I will not quote the old version."),
  gone: because("index", "That material is no longer loaded, so there is nothing to cite."),
  outdatedIndex: because("index", "That document's index is out of date, so I will not quote from it."),
  noSearchableText: because("index", "That document has no searchable text, so there is nothing in it to cite."),
  nothingIndexed: because("index", "Nothing is indexed in this space yet, so there was nothing to search."),
} as const satisfies Record<string, Silence>;

/** The two fields a silent Card carries. Spread into the Card beside `say: null`. */
export function silent(why: Silence): { reason: string; silence: SilenceKind } {
  return { reason: why.reason, silence: why.kind };
}

/** A shape gap ("says what this does, not why") is always "read it, not stated". */
export function notStated(reason: string): Silence {
  return because("not-stated", reason.trim() || SILENCE.notStated.reason);
}

const NAMED_TERMS = 3;

/**
 * The question is mostly about words the searched files never contain. Naming
 * them tells the room exactly what was looked for.
 */
export function unknownTerms(terms: readonly string[]): Silence {
  const named = [...new Set(terms.map((term) => term.trim()).filter(Boolean))].slice(0, NAMED_TERMS);
  if (named.length === 0) return SILENCE.noMatch;
  const list = named.map((term) => `"${term}"`).join(", ");
  return because("no-match", `Nothing in your files covers this. I could not find ${list} in the files I searched.`);
}

/**
 * Why a question that asked what a piece of code does got no explanation.
 * `name` is the code asked about, as the files spell it.
 *
 * - `not-code`: the best match for the question is prose, a document or a
 *   commit, so the question stayed with the cited-line stages.
 * - `no-code`: no whole function, class or file could be read for the name.
 * - `declined`: the model was shown the code at `where` and returned nothing
 *   that can be said.
 * - `failed`: the model call that would have explained it did not complete.
 *
 * Every one of them is only a reason for silence once the cited-line stages
 * have run on the same hits and found nothing to cite either.
 */
export type ExplainGap =
  | { cause: "not-code" | "no-code" | "failed"; name: string }
  | { cause: "declined"; name: string; where: string };

const NAME_CAP = 60;

/** The reason for a Card that is silent on a question asking what a piece of code does. */
export function notExplained(gap: ExplainGap): Silence {
  const name = gap.name.replace(/["\s]+/g, " ").trim().slice(0, NAME_CAP);
  const it = name ? `"${name}"` : "this code";
  // True whenever this is the reason: the cited-line stages ran and were silent too.
  const nothing = "found states what it does.";
  switch (gap.cause) {
    case "not-code":
      return because("not-explained", `The closest match is not code, so ${it} was not explained. Nothing ${nothing}`);
    case "no-code":
      return because(
        "not-explained",
        `The code ${name ? `for "${name}"` : "asked about"} could not be read from the loaded files, so it was not explained. Nothing ${nothing}`,
      );
    case "declined":
      return because(
        "not-explained",
        `The model read ${gap.where} and gave no explanation of ${it}. Nothing else ${nothing}`,
      );
    case "failed":
      return because(
        "not-explained",
        `The model call that would have explained ${it} did not complete. Nothing ${nothing}`,
      );
  }
}

/**
 * What a silent search had to read, when all of it was source code.
 *
 * - `closest`: retrieval ranked files for the question, and every one of the
 *   `files` it ranked highest is source code.
 * - `loaded`: retrieval ranked nothing, and every one of the `files` that are
 *   loaded is source code.
 *
 * Counted by the caller from the hits and the loaded material. Nothing here
 * reads the code, and nothing here says what the code does.
 */
export type CodeOnly = { scope: "closest" | "loaded"; files: number };

/** What to do about it. The answer has to be written down somewhere before it can be cited. */
export const CODE_ONLY_STEP = "Add a README, an overview document, or comments that state the answer.";

/**
 * The reason for a Card that is silent because what it had to read is code.
 * Code shows what a program does; it does not say, in a sentence that can be
 * quoted, what a project is for. The reason says that and stops: it does not
 * describe the code, and it ends in the step that would make an answer citable.
 */
export function codeOnly(found: CodeOnly): Silence {
  const one = found.files === 1;
  const what =
    found.scope === "closest"
      ? one
        ? "The closest file is code"
        : "The closest files are code"
      : one
        ? "The only loaded file is code"
        : "Every loaded file is code";
  const gap = one ? "it does not state this" : "none of them states this";
  return because("code-only", `${what}, and ${gap} in words I can cite. ${CODE_ONLY_STEP}`);
}

/** The step that ends every reason built by `overviewGap`. */
const OVERVIEW_GAP_STEP = "that says what the project is.";

/**
 * The reason for a Card that is silent on "what is this project" when a README
 * or an overview document is loaded and was read, and does not say.
 *
 * `paths` are the files that were read for it, the README first. Naming them
 * is the point: the room can see that the README was found, that the answer is
 * not in it, and which file a sentence has to be added to. Nothing here says
 * what those files do contain.
 */
export function overviewGap(paths: readonly string[]): Silence {
  const read = paths.map((path) => path.trim()).filter(Boolean);
  if (read.length === 0) return SILENCE.notDescribed;
  const gap = "what this project is in words I can cite.";
  if (read.length === 1) {
    return because(
      "not-stated",
      `${read[0]} is loaded, but it does not say ${gap} Add a sentence to it ${OVERVIEW_GAP_STEP}`,
    );
  }
  const step = `Add a sentence to one of them ${OVERVIEW_GAP_STEP}`;
  if (read.length === 2) {
    return because("not-stated", `${read[0]} and ${read[1]} are loaded, but neither says ${gap} ${step}`);
  }
  const more = read.length - 2;
  return because(
    "not-stated",
    `${read[0]}, ${read[1]} and ${more} more overview ${more === 1 ? "document" : "documents"} are loaded, but none of them says ${gap} ${step}`,
  );
}

/**
 * The sentences that say only "nothing was found to cite". One of these, about
 * files that are all code, is what `codeOnly` says more precisely. A reason
 * that names a finer cause (only the tests describe it, the material is about
 * something else, a word that is in no file) is never replaced.
 */
const GENERIC_REASONS: ReadonlySet<string> = new Set([
  SILENCE.noMatch.reason,
  SILENCE.weakMatch.reason,
  SILENCE.noSentence.reason,
  SILENCE.notStated.reason,
  SILENCE.notDescribed.reason,
]);

const DETAIL_CAP = 80;

function detail(message: string): string {
  return message.replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "").slice(0, DETAIL_CAP);
}

/**
 * A model failure as a sentence. The raw messages come from the provider
 * client ("Add API key", "timeout", "OpenAI 500"); none of them is shown as
 * is. "API key" stays in the wording wherever a key is the fix, because the
 * answer pane offers the key dialog on that phrase.
 */
export function transportSilence(rawMessage: string): Silence {
  const message = detail(rawMessage);
  const provider = /^(OpenAI|Anthropic|xAI)\b/.exec(message)?.[1] ?? "The model provider";
  const model = provider === "The model provider" ? "the model" : provider;

  if (/^add api key$/i.test(message) || /\bno api key\b/i.test(message)) {
    return because("transport", "No API key is set, so the model could not read your files. Add an API key and ask again.");
  }
  if (/rejected the api key|\b401\b|\b403\b/i.test(message)) {
    return because("transport", `${provider} rejected the API key. Check the key and ask again.`);
  }
  if (/rate limit|\b429\b/i.test(message)) {
    return because("transport", `${provider} rate limit reached. Wait a moment and ask again.`);
  }
  if (/timeout|timed out|abort/i.test(message)) {
    return because("transport", "The model did not respond in time. Check your connection and ask again.");
  }
  if (/failed to fetch|network|load failed/i.test(message)) {
    return because("transport", "The model provider could not be reached. Check your connection and ask again.");
  }
  const status = /^(?:OpenAI|Anthropic|xAI) (\d{3})$/.exec(message)?.[1];
  if (status) {
    return because("transport", `${provider} returned an error (${status}). Ask again in a moment.`);
  }
  if (/^empty( stream)?$/i.test(message)) {
    return because("transport", `The response from ${model} was empty. Ask again.`);
  }
  if (/^empty prompt$/i.test(message)) {
    return because("transport", "The question was empty by the time it reached the model. Ask it again.");
  }
  return because(
    "transport",
    message ? `The model call failed (${message}). Ask again.` : "The model call failed. Ask again.",
  );
}

/**
 * Retrieval or routing threw. This is never the material's fault, so it is
 * never reported as "nothing covers this".
 */
export function searchFailureSilence(error: unknown): Silence {
  const scope =
    typeof error === "object" && error !== null && (error as { code?: unknown }).code === "workspace-scope";
  if (scope) {
    return because(
      "index",
      "Search was blocked because this space's index does not belong to the current workspace. Reopen the space and ask again.",
    );
  }
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const message = detail(raw);
  return because(
    "index",
    message
      ? `Search failed before your files could be checked (${message}). Reload the page and ask again.`
      : "Search failed before your files could be checked. Reload the page and ask again.",
  );
}

/**
 * Shown on a Card that speaks when the model could not be reached and the
 * offline composer answered from the files instead.
 */
export const MODEL_FALLBACK_NOTE = "Model unreachable. Using local extraction.";

/**
 * Why a Card was composed locally when the plan's daily model answers are
 * used up. The model was not asked, so nothing is said about it being down.
 */
export const QUOTA_FALLBACK_REASON =
  "Today's model answers are used up, so this was read from your files by local extraction.";
export const QUOTA_FALLBACK_NOTE = "Daily model limit reached. Using local extraction.";

/** The short note for a Card the offline composer answered in the model's place. */
export function modelFallbackNote(reason: string | undefined): string {
  return reason === QUOTA_FALLBACK_REASON ? QUOTA_FALLBACK_NOTE : MODEL_FALLBACK_NOTE;
}

/** What the screen knows about the search behind a silent Card, at the time it is shown. */
export type SilenceFacts = {
  /** Files retrieval ranked for the question that are still loaded and can be listed. */
  hits: number;
  /** Loaded files that were skipped, so search never read them. */
  skipped: number;
};

export type SilenceGuidance = {
  /** What happened and what to do next. Always ends in an action. */
  headline: string;
  /** The Card's own reason, when it says more than the headline does. */
  detail: string | null;
  /** What opening the reason lists. Never true for a list that would be empty. */
  shows: { hits: boolean; skipped: boolean };
};

/** `reason` with any of the generic sentences taken off the front, or null when nothing is left. */
function beyond(reason: string | undefined, ...generic: string[]): string | null {
  let rest = (reason ?? "").trim();
  for (const lead of generic) {
    if (rest.startsWith(lead)) rest = rest.slice(lead.length).trim();
  }
  return rest || null;
}

function filesSkipped(count: number): string {
  return count === 1 ? "1 file was skipped" : `${count.toLocaleString("en-US")} files were skipped`;
}

/**
 * The next step for a silent Card, by kind. Every kind ends in something the
 * person can do, and nothing here states a fact the caller did not pass in:
 * "check top hits" is only said when there are hits to open, and a skipped
 * count is only said when files were skipped.
 *
 * The Card's `reason` is kept as the detail, because a kind is coarser than a
 * cause ("no-match" is also "no loaded document has that name"). Returns null
 * for a Card with no kind, which the caller shows as it always did.
 */
export function silenceGuidance(
  card: { reason?: string | null; silence?: SilenceKind },
  facts: SilenceFacts,
): SilenceGuidance | null {
  if (!card.silence) return null;
  const reason = card.reason ?? undefined;
  const hits = facts.hits > 0;
  const skipped = facts.skipped > 0;
  const shows = { hits, skipped };

  switch (card.silence) {
    case "no-match":
      // Two no-match causes are not "the terms are absent": the question was
      // judged unrelated, or it named a document that is not loaded. Files may
      // still have been ranked for either, so neither claims the terms are missing.
      if (reason === SILENCE.offTopic.reason) {
        return { headline: "This looks unrelated to what is loaded. Add more material or rephrase.", detail: null, shows };
      }
      if (reason === SILENCE.unknownDocument.reason) {
        return { headline: "No loaded document matches that name. Add the document or rephrase.", detail: null, shows };
      }
      return {
        headline: "No files contain these terms. Add more material or rephrase.",
        detail: beyond(reason, SILENCE.noMatch.reason),
        shows,
      };
    case "weak-match":
      return {
        headline: hits
          ? "Found related files but low confidence. Check top hits."
          : "Found only weak matches, and none in a file that can be opened. Rephrase or add more material.",
        detail: beyond(reason, SILENCE.weakMatch.reason),
        shows,
      };
    case "not-stated":
      // Already names the file that was read and the sentence to add to it.
      if (reason?.endsWith(OVERVIEW_GAP_STEP)) return { headline: reason, detail: null, shows };
      return {
        headline: hits
          ? "Read the closest files and none states this. Check top hits, or add the document that does."
          : "Read the closest material and none of it states this. Add the document that does.",
        detail: beyond(reason, SILENCE.notStated.reason),
        shows,
      };
    case "unverified":
      return {
        headline: hits
          ? "Had a possible answer but could not verify it. Check top hits before you say it."
          : "Had a possible answer but could not verify it. Ask about one specific file or term.",
        detail: beyond(reason),
        shows,
      };
    case "ambiguous": {
      // The two fixed reasons already are the step ("Name it and ask again").
      const own = reason === SILENCE.whichDocument.reason || reason === SILENCE.ambiguousDocument.reason;
      return {
        headline: own ? reason : "Cannot tell which document you mean. Name the document and ask again.",
        detail: own ? null : beyond(reason),
        shows,
      };
    }
    case "index":
      return {
        headline: skipped
          ? `${filesSkipped(facts.skipped)}. See list.`
          : "The index could not be used for this question. Add the material again, or reload.",
        detail: beyond(reason),
        shows,
      };
    case "transport":
      // A silent Card after a model failure means the offline composer ran on
      // the same hits and had nothing it could cite. The fix is in the detail.
      return {
        headline: "Model unreachable. Local extraction found nothing to cite.",
        detail: beyond(reason),
        shows,
      };
    case "not-explained":
      // The detail names the code and what stopped the explanation.
      return {
        headline: hits
          ? "No explanation of this code could be given. Check top hits."
          : "No explanation of this code could be given. Rephrase, or add the file that declares it.",
        detail: beyond(reason),
        shows,
      };
    case "code-only": {
      // The reason `codeOnly` wrote is the cause and the step, so it is the line.
      const own = reason?.endsWith(CODE_ONLY_STEP) ?? false;
      return {
        headline: own
          ? (reason as string)
          : `The files read for this are code, and none of them states it. ${CODE_ONLY_STEP}`,
        detail: own ? null : beyond(reason),
        shows,
      };
    }
  }
}

export type FailFastCause = "no-hits" | "off-topic" | "weak";

export type SilenceInput = {
  /** Hits retrieval handed to the answer stages. */
  hitCount: number;
  /** Why the route stopped before any answer stage ran, if it did. */
  failFast?: FailFastCause | null;
  /** Chunks in the index that was searched, when the caller knows. */
  indexedChunks?: number;
  /** The first model error, raw. */
  modelError?: string;
  /** True when a model stage ran to completion and declined to answer. */
  modelDeclined?: boolean;
  /** What the offline composer said about its own silence. */
  local?: { reason?: string; silence?: SilenceKind } | null;
  /**
   * Set when the question asked what a piece of code does and was not
   * explained. Left out for every other question.
   */
  explain?: ExplainGap | null;
  /** Set when everything the search had to read is source code. See `CodeOnly`. */
  code?: CodeOnly | null;
  /**
   * True when the question is about the project as a whole ("what is this
   * project about?"). Such a question shares no words with the code it is
   * about, so no match and a weak match mean "it is all code" for it. For a
   * question with a subject of its own they mean what they say.
   */
  wholeProject?: boolean;
};

/**
 * One cause per silent Card, most actionable first:
 *
 * 1. Nothing was indexed, so there was nothing to search.
 * 2. Retrieval found nothing, or only weak matches, and no answer stage ran.
 * 3. The model never completed. The files were not fully checked, so the
 *    material is not blamed; the reason says what to fix.
 * 4. The question asked what a piece of code does and got no explanation.
 *    The reason names the code and what stopped it, which says more than the
 *    composer can: the composer only looked for a line to cite.
 * 5. The composer's own reason. It read the hits and knows what was missing.
 * 6. The model read the hits and declined, with no composer to say more.
 *
 * When everything there was to read is source code (`input.code`), the plain
 * "nothing found to cite" of 2, 5 and 6 is said as that instead: the files are
 * code, none states the answer, add something that does. "Related files were
 * read and none states it" becomes that for any question. "No match" and "weak
 * match" become that only for a question about the project as a whole.
 */
export function explainSilence(input: SilenceInput): Silence {
  if (input.indexedChunks === 0 && input.hitCount === 0) return SILENCE.nothingIndexed;

  const code = input.code ?? null;
  const wholeProjectCode = input.wholeProject ? code : null;

  if (input.failFast === "no-hits" || input.hitCount === 0) {
    return wholeProjectCode ? codeOnly(wholeProjectCode) : SILENCE.noMatch;
  }
  if (input.failFast === "off-topic") return SILENCE.offTopic;
  if (input.failFast === "weak") return wholeProjectCode ? codeOnly(wholeProjectCode) : SILENCE.weakMatch;

  const modelError = input.modelError?.trim();
  if (modelError && !input.modelDeclined) return transportSilence(modelError);

  if (input.explain) return notExplained(input.explain);

  const local = input.local?.reason?.trim();
  if (local) {
    const kind = input.local?.silence ?? "not-stated";
    const said = GENERIC_REASONS.has(local) ? (kind === "not-stated" ? code : wholeProjectCode) : null;
    return said ? codeOnly(said) : because(kind, local);
  }

  return code ? codeOnly(code) : SILENCE.notStated;
}
