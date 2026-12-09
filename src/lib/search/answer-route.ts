import type { AnswerStageTimings } from "../instrumentation/answer-latency.ts";
import { classifyProgressiveAgreement } from "../instrumentation/progressive-agreement.ts";
import { buildProgressiveTiming, type ProgressiveTiming } from "../instrumentation/progressive-timing.ts";
import type { SpaceMaterialView } from "../context/material-view.ts";
import type { Card, Hit, RepoPack } from "../repo/types.ts";
import { failFastCause, localCardFastPathEligible } from "./answer-fast-path.ts";
import { EXPLAIN_CODE_CHARS, explainCode, explainable } from "./explain-code.ts";
import type { QuestionIntent } from "./explain-intent.ts";
import { explainWindows, filesIn, type ExplainWindows, type FileLookup } from "./explain-window.ts";
import type { LocalCardContext } from "./local-card.ts";
import { assistAnswer } from "./assist-answer.ts";
import {
  generateAnswer,
  synthesizeAnswer,
  type AnswerResult,
  type AnswerTiming,
  type GenerateOpts,
  type GeneratedAnswer,
} from "./generate-answer.ts";
import { localCard } from "./local-card.ts";
import {
  QUOTA_FALLBACK_REASON,
  explainSilence,
  transportSilence,
  type ExplainGap,
  type FailFastCause,
  type Silence,
} from "./silence.ts";
import { asksAboutWholeProject, codeOnlyOf } from "./code-only.ts";
import { withConsidered } from "./considered.ts";
import { shouldTryTier2, generateReasonedAnswer } from "./general-reasoning.ts";

/**
 * Which stage produced the Card. `explain` is a model's explanation of a
 * function read from the loaded files; `grounded` and `synthesis` are model
 * lines checked word by word against the chunks they cite; `localCard` is the
 * offline composer; `assist` is a grounded explanation from cited
 * passages (wording not verified); `reasoned` is Tier 2 general reasoning
 * for questions where retrieval found no strong evidence.
 */
export type AnswerTier = "explain" | "grounded" | "synthesis" | "assist" | "localCard" | "reasoned" | "silent";

/**
 * What the explanation stage did with a question that asks what a piece of
 * code does. Reported on the routed answer; it does not change the Card.
 */
export type ExplainStageReport = {
  /**
   * The whole function, class or file read for the question, or why there is
   * none. Absent when the code was not read, because no model could be asked.
   */
  found?: ExplainWindows;
  /**
   * - `answered`: the model explained the code. That is the Card.
   * - `declined`: the model was shown the code and returned nothing that can
   *   be said. The cited-line stages then ran as they always do.
   * - `unreachable`: the model call did not complete. When it could not be
   *   reached at all (no key, a timeout, a rate limit) the offline composer
   *   answered, or the Card is silent and says so. After any other failure
   *   the cited-line stages ran.
   * - `no-window`: the model was not asked to explain anything, because the
   *   top hit is not code (`found.skipped` is `top-hit-not-code`) or no whole
   *   function, class or file could be read and cited for the question. The
   *   assist / cited-line stages then ran. `top-hit-not-code` does not set
   *   `notExplained`: the question is about the document that ranked first.
   * - `model-skipped`: the caller asked for no model call (the daily limit).
   *
   * A Card that is silent after `declined`, a non-document `no-window`, or an
   * `unreachable` that went on to the cited-line stages says which of these
   * it was, and names the code: see `notExplained`.
   */
  outcome: "answered" | "declined" | "unreachable" | "no-window" | "model-skipped";
};

/** Backward-compatible latency object; extended stages are optional on older records. */
export type SearchLatency = AnswerStageTimings;

export type RoutedSearchAnswer = {
  card: Card;
  consumeQuota: boolean;
  tier: AnswerTier;
  latency: SearchLatency;
  /** True when a verified localCard skipped grounded/synthesis LLM. */
  llmBypassed?: boolean;
  /** Observation-only shadow localCard timing when measureProgressive is set. */
  progressive?: ProgressiveTiming;
  /**
   * Set when the model stages were skipped on purpose rather than tried. A
   * silent Card with this set is silent because only the composer was asked.
   */
  modelSkipped?: "quota" | "thread";
  /** Set when the question asked what a piece of code does. See `ExplainStageReport`. */
  explain?: ExplainStageReport;
};

export type RouteSearchOpts = GenerateOpts & {
  /**
   * Chunks in the index that retrieval searched. Zero with no hits is reported
   * as an empty index, not as "nothing covers this".
   */
  indexedChunks?: number;
  pack?: RepoPack;
  material?: SpaceMaterialView;
  cardContext?: LocalCardContext;
  /** Time spent in retrieveHits before routing. */
  retrieveMs?: number;
  /** Shadow localCard before LLM tiers — flight capture only, does not change routing. */
  measureProgressive?: boolean;
  /**
   * Answer from the offline composer only and never call a model.
   *
   * "quota": the plan's daily model answers are used up. The files are still
   * read, what they state is still cited, and the Card says the model was not
   * asked.
   *
   * "thread": a follow-up is being looked up in the files the thread already
   * cited. A cited line from there is the answer; silence sends the caller on
   * to the full search, so nothing is said about the model either way.
   */
  localOnly?: "quota" | "thread";
  /**
   * What the question is after, from `explainIntentOf`. When it is
   * `explain-code` and the top hit is code, the explanation stage runs before
   * every other model stage.
   *
   * Left out, the route is pure cite-or-silence: nothing is said that was not
   * checked word by word against a cited line. That is the default, and it is
   * what every question in a live meeting gets. Only a caller that passes the
   * intent, for a question asked on purpose outside a meeting, can get a Card
   * that is a model's explanation.
   */
  intent?: QuestionIntent;
  /**
   * Opt-in for Tier 2 general reasoning. Like `intent`, this is an opt-in
   * signal from the typed path: the caller has decided this question may
   * benefit from reasoning if retrieval is weak.
   *
   * When false or absent, the route is pure cite-or-silence: Tier 2 is never
   * attempted. The default is cite-or-silence; only a caller that passes
   * `allowReasoning: true` can get a Tier 2 answer.
   *
   * Live meetings typically pass `allowReasoning: false` to stay pure
   * cite-or-silence. A user setting can override this for users who want
   * reasoning during live meetings.
   */
  allowReasoning?: boolean;
  /**
   * Grounded explanations from retrieved passages. When true,
   * the route prefers `assistAnswer` over the localCard fast path and the
   * verbatim extract stages. Default for Live when a model can answer.
   */
  assist?: boolean;
  /**
   * Vocabulary from the loaded pack. When provided, shouldTryTier2 uses it
   * to detect project-specific terms (case-insensitive) that should block
   * Tier 2 reasoning. E.g., if "acme" is in the vocab, "Should we tell acme"
   * stays silent because it's about the project's specific entity.
   */
  vocab?: Set<string>;
};

function noteError(first: string | undefined, result: AnswerResult): string | undefined {
  if (first) return first;
  if (!result.ok && result.reason === "error" && result.message.trim()) return result.message.trim();
  return first;
}

function isTransportError(result: AnswerResult): boolean {
  if (result.ok || result.reason !== "error") return false;
  return /timeout|api key|empty prompt|\b401\b|\b403\b|\b429\b/i.test(result.message);
}

function latencyOf(
  t0: number,
  retrieveMs: number,
  timing: AnswerTiming = { llmMs: 0, verifyMs: 0 },
  stages?: Partial<AnswerStageTimings>,
): SearchLatency {
  return {
    retrieveMs,
    llmMs: timing.llmMs,
    verifyMs: timing.verifyMs,
    totalMs: Math.round(performance.now() - t0),
    ...stages,
  };
}

function successCard(
  query: string,
  answer: GeneratedAnswer,
  fallbackSource: string,
  tier: AnswerTier,
  latency: SearchLatency,
  progressive?: ProgressiveTiming,
  llmBypassed?: boolean,
): RoutedSearchAnswer {
  return {
    consumeQuota: true,
    tier,
    latency,
    progressive,
    llmBypassed,
    card: {
      say: answer.say,
      citations: answer.citations,
      evidence: answer.evidence,
      query,
      latencyMs: answer.latencyMs,
      source: answer.modelName ?? fallbackSource,
      answerMode: answer.answerMode,
      usedEvidence: answer.usedEvidence,
      modelName: answer.modelName,
    },
  };
}

type LocalAttempt = {
  card: Card;
  localCardMs: number;
  supported: boolean;
  say: string | null;
};

function runLocalCard(
  query: string,
  hits: Hit[],
  t0: number,
  opts?: Pick<RouteSearchOpts, "pack" | "material" | "cardContext">,
): LocalAttempt | null {
  if (!opts?.pack) return null;
  const ctx: LocalCardContext = {
    ...opts.cardContext,
    material: opts.material ?? opts.cardContext?.material,
  };
  const localStart = performance.now();
  const card = localCard(query, hits, opts.pack, Math.round(performance.now() - t0), null, ctx);
  const localCardMs = Math.round(performance.now() - localStart);
  return {
    card,
    localCardMs,
    supported: Boolean(card.say),
    say: card.say ?? null,
  };
}

function localCardRouteFromAttempt(
  query: string,
  t0: number,
  retrieveMs: number,
  attempt: LocalAttempt,
  routeStages?: Partial<AnswerStageTimings>,
  progressive?: ProgressiveTiming,
  llmBypassed?: boolean,
): RoutedSearchAnswer | null {
  if (!attempt.card.say) return null;
  return {
    consumeQuota: false,
    tier: "localCard",
    llmBypassed,
    latency: latencyOf(
      t0,
      retrieveMs,
      { llmMs: 0, verifyMs: 0 },
      { ...routeStages, localCardMs: attempt.localCardMs },
    ),
    progressive,
    card: { ...attempt.card, answerMode: "docs", usedEvidence: true },
  };
}

/**
 * The only way the route goes silent. It never speaks, never spends quota, and
 * always says why: `why` comes from `explainSilence`, which has no empty case.
 */
function failedCard(
  query: string,
  why: Silence,
  t0: number,
  retrieveMs: number,
  stages?: Partial<AnswerStageTimings>,
  progressive?: ProgressiveTiming,
): RoutedSearchAnswer {
  return {
    consumeQuota: false,
    tier: "silent",
    latency: latencyOf(t0, retrieveMs, { llmMs: stages?.llmMs ?? 0, verifyMs: stages?.verifyMs ?? 0 }, stages),
    progressive,
    card: {
      say: null,
      reason: why.reason,
      silence: why.kind,
      citations: [],
      query,
      latencyMs: Math.round(performance.now() - t0),
      source: "local",
    },
  };
}

/**
 * Attempt Tier 2 general reasoning answer.
 * This is a deduplicated helper called once during the routing flow.
 *
 * Returns the routed answer if Tier 2 succeeds, or null to continue normal flow.
 */
async function tryTier2Answer(
  query: string,
  hits: Hit[],
  t0: number,
  retrieveMs: number,
  routeStages: () => Partial<AnswerStageTimings>,
  opts?: RouteSearchOpts,
): Promise<RoutedSearchAnswer | null> {
  if (!opts?.allowReasoning || opts?.localOnly) return null;
  if (!shouldTryTier2(query, hits, opts?.vocab)) return null;

  const tier2Start = performance.now();
  const reasoned = await generateReasonedAnswer(query, t0, {
    modelId: opts?.modelId,
    maxTokens: opts?.maxTokens ?? 300,
    ask: opts?.ask,
    vocab: opts?.vocab,
  });

  if (!reasoned.ok) return null;

  const tier2Ms = Math.round(performance.now() - tier2Start);
  return {
    consumeQuota: true,
    tier: "reasoned",
    latency: latencyOf(t0, retrieveMs, reasoned.timing, {
      ...routeStages(),
      tier2Ms,
    }),
    card: {
      say: reasoned.answer.say,
      citations: [],
      query,
      latencyMs: reasoned.answer.latencyMs,
      source: reasoned.answer.modelName ?? "reasoning",
      answerMode: "reasoned",
      usedEvidence: false,
    },
  };
}

/**
 * Production routing (Milestone 2 Step 5C):
 * 1. Fail-fast on empty/weak retrieval — no LLM
 *    - Except: Tier 2 reasoning may answer "no-hits" or "weak" (never "off-topic")
 * 2. High-confidence verified localCard — skip LLM when evidence contract is already satisfied
 * 3. Grounded LLM (generateAnswer)
 * 4. Cited synthesis LLM (synthesizeAnswer)
 * 5. localCard fallback — never general knowledge
 *
 * That list is the default, and the whole route when `opts.intent` is left
 * out, as it is for every question in a live meeting.
 *
 * A question that asks what a piece of code does (`opts.intent` is
 * `explain-code`) whose top hit is code gets one stage ahead of 2: the whole
 * function is read from the loaded file and a model explains it
 * (`explainCode`), cited to that function's file and lines. The Card is
 * marked `answerMode: "explained"`, which the UI badges, because its wording
 * was not checked against the file. The stage is skipped, and the list above
 * runs with the same hits and prompts, when the top hit is not code, when no
 * function could be read, when the caller asked for no model call, or when
 * the model returned nothing sayable. Every other question never reaches it.
 *
 * Every silent exit goes through `silence()` below, so each one names its own
 * cause: nothing indexed, no match, weak match, model unreachable, why a
 * question about code was not explained, that the closest files are code and
 * none states the answer, or what the composer found missing in the hits it
 * read.
 */
export async function routeSearchAnswer(
  query: string,
  hits: Hit[],
  t0: number,
  opts?: RouteSearchOpts,
): Promise<RoutedSearchAnswer> {
  const routed = await routeAnswer(query, hits, t0, opts);
  // Whichever tier answered (composer, grounded model, synthesis, or none),
  // the Card lists the other loaded files these same hits came from. Done once
  // here so a model answer and a composer answer cannot differ in what they show.
  const card = withConsidered(routed.card, hits, {
    pack: opts?.pack,
    material: opts?.material ?? opts?.cardContext?.material,
    document: opts?.cardContext?.document,
  });
  return { ...routed, card };
}

async function routeAnswer(
  query: string,
  hits: Hit[],
  t0: number,
  opts?: RouteSearchOpts,
): Promise<RoutedSearchAnswer> {
  const report: { explain?: ExplainStageReport } = {};
  const routed = await routeStages(query, hits, t0, opts, report);
  return report.explain ? { ...routed, explain: report.explain } : routed;
}

/** The code to explain for the question. Never throws: a file that cannot be read is no window. */
async function windowsToExplain(intent: QuestionIntent, hits: Hit[], files: FileLookup): Promise<ExplainWindows> {
  try {
    return await explainWindows(intent, hits, files, { maxChars: EXPLAIN_CODE_CHARS });
  } catch (error) {
    console.warn("[search] explain window failed:", error);
    return { windows: [], skipped: "no-source" };
  }
}

async function routeStages(
  query: string,
  hits: Hit[],
  t0: number,
  opts: RouteSearchOpts | undefined,
  report: { explain?: ExplainStageReport },
): Promise<RoutedSearchAnswer> {
  const retrieveMs = opts?.retrieveMs ?? 0;
  const routeStart = performance.now();
  let firstError: string | undefined;
  // A model stage ran to the end and declined ("insufficient", or a line that
  // failed verification). Once that is true the files were read, so a
  // transport error from another stage is not why the room hears nothing.
  let modelDeclined = false;
  let llmMs = 0;
  let verifyMs = 0;
  let explainMs: number | undefined;
  // Set once any model has been asked, so a composer answer after that is not
  // reported as one that needed no model.
  let modelAsked = false;
  // Set when the question asked what a piece of code does and the explanation
  // stage did not answer it. A silent Card then says so, by name.
  let unexplained: ExplainGap | null = null;
  let groundedMs = 0;
  let assistMs = 0;
  let synthesisMs = 0;
  let localCardMs = 0;

  const routeStages = (): Partial<AnswerStageTimings> => ({
    routeMs: Math.round(performance.now() - routeStart),
    ...(explainMs === undefined ? {} : { explainMs }),
    ...(assistMs ? { assistMs } : {}),
    groundedMs,
    synthesisMs,
    localCardMs,
    llmMs,
    verifyMs,
  });

  // Assist owns the Live happy path: do not burn composer time before the LLM
  // starts. Progressive measurement and non-assist / offline routes still need
  // the composer up front for shadow timing and the fast path.
  let localAttempt: LocalAttempt | null = null;
  let localReady = false;
  const ensureLocalCard = (): LocalAttempt | null => {
    if (localReady) return localAttempt;
    localReady = true;
    localAttempt = runLocalCard(query, hits, t0, opts);
    if (localAttempt) localCardMs = localAttempt.localCardMs;
    return localAttempt;
  };
  const needLocalUpFront = Boolean(opts?.measureProgressive) || !opts?.assist || Boolean(opts?.localOnly);
  if (needLocalUpFront) ensureLocalCard();

  const shadowLocal = opts?.measureProgressive ? ensureLocalCard() : null;
  const shadow = shadowLocal
    ? {
        supported: shadowLocal.supported,
        ms: shadowLocal.localCardMs,
        earliestSupportedMs: shadowLocal.supported ? Math.round(performance.now() - t0) : (null as number | null),
        say: shadowLocal.say,
      }
    : { supported: false, ms: 0, earliestSupportedMs: null as number | null, say: null as string | null };

  const progressiveFor = (tier: AnswerTier, totalMs: number, finalSay: string | null): ProgressiveTiming =>
    buildProgressiveTiming({
      tier,
      totalMs,
      shadowLocalCardSupported: shadow.supported,
      earliestSupportedMs: shadow.earliestSupportedMs,
      shadowLocalCardMs: shadow.ms,
      progressiveAgreement: opts?.measureProgressive
        ? classifyProgressiveAgreement(shadow.say, finalSay, tier)
        : undefined,
    });

  const silence = (failFast: FailFastCause | null = null): RoutedSearchAnswer => {
    const local = ensureLocalCard();
    const latency = latencyOf(t0, retrieveMs, { llmMs, verifyMs }, routeStages());
    const why = explainSilence({
      hitCount: hits.length,
      failFast,
      indexedChunks: opts?.indexedChunks,
      modelError: firstError,
      modelDeclined,
      explain: unexplained,
      // What the composer said about the hits it read. Only its silence is
      // reported; a composer that spoke was already returned as the answer.
      local: local && !local.card.say ? local.card : null,
      // Whether all there was to read is source code. Never claimed when the
      // composer found a line it could say: then a file does state something.
      code: local?.card.say
        ? null
        : codeOnlyOf(hits, {
            pack: opts?.pack,
            material: opts?.material ?? opts?.cardContext?.material,
            document: opts?.cardContext?.document,
          }),
      wholeProject: asksAboutWholeProject(query, opts?.pack ? [opts.pack.name] : []),
    });
    return failedCard(query, why, t0, retrieveMs, routeStages(), progressiveFor("silent", latency.totalMs, null));
  };

  const failFast = failFastCause(query, hits);

  // Tier 2 early check: only for "no-hits" or "weak" fail-fast reasons.
  // NEVER for "off-topic" - questions like "should we bake sourdough?" must stay silent.
  // This runs before the main fail-fast because Tier 2 is specifically for
  // questions where retrieval found nothing useful but the question is a
  // clearly general reasoning question (not about the loaded files).
  if (failFast && (failFast === "no-hits" || failFast === "weak")) {
    const tier2Result = await tryTier2Answer(query, hits, t0, retrieveMs, routeStages, opts);
    if (tier2Result) return tier2Result;
  }

  if (failFast) return silence(failFast);

  // The offline composer's answer, when it has one. Used as the last resort
  // and, crucially, when the model cannot be reached at all (no key, network
  // down): a cited answer from the files beats "API key required".
  const localFallback = () => {
    const attempt = ensureLocalCard();
    if (!attempt) return null;
    const local = localCardRouteFromAttempt(
      query,
      t0,
      retrieveMs,
      attempt,
      routeStages(),
      progressiveFor("localCard", Math.round(performance.now() - t0), attempt.say),
    );
    if (!local) return null;
    // The model never completed, so this is the composer standing in for it.
    // The Card says so; a model that read the hits and declined is not that.
    const card =
      firstError && !modelDeclined
        ? { ...local.card, modelFallback: transportSilence(firstError).reason }
        : local.card;
    return { ...local, card, progressive: progressiveFor("localCard", local.latency.totalMs, local.card.say) };
  };

  // "What does retryFailedEvent do?" asks for the code to be explained, and a
  // line somebody wrote near it is not that. The whole function is read from
  // the loaded file and a model explains it, ahead of the composer's fast path
  // below, which would otherwise answer with such a line. A caller that asked
  // for no model call gets none: the code is not even read.
  //
  // When the top hit is a document (`top-hit-not-code`), the question is about
  // what that document says (e.g. "how does the ingestion pipeline work?" with
  // architecture.md ahead of `IngestionPipeline`). Assist / cite own that Card;
  // do not brand silence as a failed code explanation of the camelCased name.
  let documentLedExplain = false;
  if (opts?.intent?.kind === "explain-code" && opts.localOnly) {
    report.explain = { outcome: "model-skipped" };
  } else if (opts?.intent?.kind === "explain-code") {
    const explainStart = performance.now();
    const name = opts.intent.targets[0]?.name ?? "";
    const files = filesIn(opts.pack, opts.material ?? opts.cardContext?.material);
    // No windows come back unless the top hit is code. A question whose best
    // match is a document is about what the document says.
    const found = await windowsToExplain(opts.intent, hits, files);
    const windows = found.windows.filter(explainable);
    const noWindow = () => {
      explainMs = Math.round(performance.now() - explainStart);
      report.explain = { found, outcome: "no-window" };
      if (found.skipped === "top-hit-not-code") {
        documentLedExplain = true;
        unexplained = null;
      } else {
        unexplained = { cause: "no-code", name };
      }
    };
    if (windows.length === 0) {
      noWindow();
    } else {
      const explained = await explainCode(query, windows, t0, { ...opts, files });
      if (!explained.ok && explained.reason === "insufficient" && !explained.timing) {
        // Nothing that was read could be shown and cited, so no model was asked.
        noWindow();
      } else {
        modelAsked = true;
        explainMs = Math.round(performance.now() - explainStart);
        if (explained.timing) {
          llmMs += explained.timing.llmMs;
          verifyMs += explained.timing.verifyMs;
        }
        if (explained.ok) {
          report.explain = { found, outcome: "answered" };
          const latency = latencyOf(t0, retrieveMs, explained.timing, routeStages());
          return successCard(
            query,
            explained.answer,
            "explain",
            "explain",
            latency,
            progressiveFor("explain", latency.totalMs, explained.answer.say),
          );
        }
        firstError = noteError(firstError, explained);
        if (explained.reason === "insufficient") modelDeclined = true;
        if (explained.reason === "error") {
          report.explain = { found, outcome: "unreachable" };
          unexplained = { cause: "failed", name };
          // The same model would be asked again by the stages below, and would
          // take as long to fail. The composer answers, or the Card says why not.
          if (isTransportError(explained)) return localFallback() ?? silence();
        } else {
          const first = windows[0]!;
          const lines = first.endLine > first.startLine ? `${first.startLine}-${first.endLine}` : `${first.startLine}`;
          report.explain = { found, outcome: "declined" };
          unexplained = { cause: "declined", name, where: `${first.path}:${lines}` };
        }
      }
    }
  }

  // Assist path: explain from the retrieved passages before the
  // composer can answer with a single thin line (e.g. a cross-link in a doc).
  if (opts?.assist && !opts.localOnly) {
    const assistStart = performance.now();
    const assisted = await assistAnswer(query, hits, t0, opts);
    assistMs = Math.round(performance.now() - assistStart);
    if (assisted.timing) {
      llmMs += assisted.timing.llmMs;
      verifyMs += assisted.timing.verifyMs;
    }
    modelAsked = true;
    if (assisted.ok) {
      const latency = latencyOf(t0, retrieveMs, assisted.timing, routeStages());
      return successCard(
        query,
        assisted.answer,
        "assist",
        "assist",
        latency,
        progressiveFor("assist", latency.totalMs, assisted.answer.say),
      );
    }
    firstError = noteError(firstError, assisted);
    if (assisted.reason === "insufficient") modelDeclined = true;
    // Transport failure: offline composer is better than an empty Card.
    if (assisted.reason === "error" && isTransportError(assisted)) {
      return localFallback() ?? silence();
    }
    // Content decline after a document-led explain skip: the docs may still
    // support a cited extract/synthesis. Fall through. Otherwise stay silent —
    // do not replace assist with a thin localCard line.
    if (!documentLedExplain) return silence();
  }

  // When assist is on, skip the localCard fast path — a thin cited line is
  // not the assisted explanation. The composer remains the offline fallback.
  if (!opts?.assist) {
    const attempt = ensureLocalCard();
    if (attempt && localCardFastPathEligible(attempt.card, hits)) {
      const routed = localCardRouteFromAttempt(
        query,
        t0,
        retrieveMs,
        attempt,
        routeStages(),
        progressiveFor("localCard", Math.round(performance.now() - t0), attempt.say),
        !modelAsked,
      );
      if (routed) return routed;
    }
  }

  // No model answers left today. The composer is the whole route: it speaks
  // what the files state, cited, or the Card is silent. No model is called.
  if (opts?.localOnly) {
    const local = localFallback();
    if (local) {
      return {
        ...local,
        modelSkipped: opts.localOnly,
        card: opts.localOnly === "quota" ? { ...local.card, modelFallback: QUOTA_FALLBACK_REASON } : local.card,
      };
    }
    return { ...silence(), modelSkipped: opts.localOnly };
  }

  const groundedStart = performance.now();
  const grounded = await generateAnswer(query, hits, t0, opts);
  groundedMs = Math.round(performance.now() - groundedStart);
  if (grounded.timing) {
    llmMs += grounded.timing.llmMs;
    verifyMs += grounded.timing.verifyMs;
  }

  if (grounded.ok) {
    const latency = latencyOf(t0, retrieveMs, grounded.timing, routeStages());
    return successCard(
      query,
      grounded.answer,
      "local",
      "grounded",
      latency,
      progressiveFor("grounded", latency.totalMs, grounded.answer.say),
    );
  }
  firstError = noteError(firstError, grounded);
  if (grounded.reason === "insufficient") modelDeclined = true;
  if (isTransportError(grounded)) {
    const local = localFallback();
    if (local) return local;
    return silence();
  }

  if (hits.length > 0) {
    const synthesisStart = performance.now();
    const synthesized = await synthesizeAnswer(query, hits, t0, opts);
    synthesisMs = Math.round(performance.now() - synthesisStart);
    if (synthesized.timing) {
      llmMs += synthesized.timing.llmMs;
      verifyMs += synthesized.timing.verifyMs;
    }
    if (
      synthesized.ok &&
      synthesized.answer.usedEvidence &&
      synthesized.answer.citations.length > 0
    ) {
      const latency = latencyOf(t0, retrieveMs, synthesized.timing, routeStages());
      return successCard(
        query,
        synthesized.answer,
        "synthesize",
        "synthesis",
        latency,
        progressiveFor("synthesis", latency.totalMs, synthesized.answer.say),
      );
    }
    firstError = noteError(firstError, synthesized);
    // An uncited or unverified synthesis is the model declining too: it read
    // the hits and produced nothing that may be said.
    if (synthesized.ok || synthesized.reason === "insufficient") modelDeclined = true;
    if (isTransportError(synthesized)) {
      const local = localFallback();
      if (local) return local;
      return silence();
    }
  }

  // After grounded and synthesis both failed over real hits, the model read
  // the hits and declined. This is NOT a case for Tier 2: a model decline
  // over real hits must stay silence to preserve cite-or-silence.
  // Tier 2 is ONLY attempted early when fail-fast says there are no/weak hits.

  const local = localFallback();
  if (local) return local;

  return silence();
}
