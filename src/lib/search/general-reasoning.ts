/**
 * Tier 2 general reasoning for questions where retrieval found no strong evidence
 * AND the question is clearly asking for general opinion/approach, not facts.
 *
 * CRITICAL: This path only triggers when the question is clearly a general
 * reasoning/opinion question. Fact-seeking questions MUST stay silent to
 * preserve cite-or-silence. When in doubt, silence wins.
 *
 * Tier 2 triggers when ALL of these are true:
 * 1. Caller opts in via `allowReasoning` (like `intent` for explain-code)
 * 2. Retrieval is weak (no hits above a low floor)
 * 3. Question is clearly general reasoning (not fact-seeking)
 *
 * The answer:
 * - Has no citations
 * - Is never counted as a cited answer (saidWithCitation returns false)
 * - Never feeds Claim Audit
 * - Uses a conversational senior-engineer voice: concede the other person's
 *   point first, give 2-3 alternatives with tradeoffs, end with a recommendation.
 *   Prose only, no bullets, no 'Great question', no AI-sounding language.
 *
 * Quota: Tier 2 answers DO consume model quota because they make an LLM call.
 */

import { getDefaultModel, getModelById } from "../ai/models.ts";
import type { Hit } from "../repo/types.ts";
import type { AnswerMode } from "./answer-mode.ts";
import type { GenerateOpts, AnswerTiming } from "./generate-answer.ts";
import { contentWords } from "./spoken.ts";

const TIER2_USER_PROMPT = (query: string) => `Question: "${query}"

Provide a thoughtful answer as a senior engineer would to a colleague.`;

export type ReasoningResult =
  | { ok: true; answer: { say: string; answerMode: AnswerMode; latencyMs: number; modelName?: string }; timing: AnswerTiming }
  | { ok: false; reason: "insufficient" | "error"; message?: string };

export type ReasoningOpts = Pick<GenerateOpts, "modelId" | "maxTokens" | "ask">;

/** Any hit above this score suggests the files might be relevant; stay silent. */
export const TIER2_RETRIEVAL_FLOOR = 1.5;

/**
 * Questions that are CLEARLY asking for general reasoning/opinion/approach.
 * Only these may get a Tier 2 answer. All other shapes stay silent.
 */
function isClearlyGeneralReasoning(query: string): boolean {
  const lower = query.toLowerCase();
  const generalPatterns = [
    // Opinion/recommendation requests
    /\bshould (we|i|you)\b/i,
    /\bwhat('s| is| are) (the |a )?(best|better|good|recommended|right) (way|approach|practice|method|strategy)/i,
    /\bhow (should|would|could) (we|i|you)\b/i,
    /\bwhat (do you|would you) (think|suggest|recommend)\b/i,
    /\bwhat('s| is) your (opinion|take|view|thought)/i,
    // Tradeoffs and comparisons
    /\b(tradeoffs?|trade-offs?|pros and cons|advantages|disadvantages) (of|between|for)\b/i,
    /\bcompare .+ (to|with|and|vs)\b/i,
    /\bwhich (is|are) better\b/i,
    /\b(when|why) (should|would) (we|i|you) (use|choose|prefer)\b/i,
    // General approach questions
    /\bhow (do|would) you (approach|handle|deal with|think about)\b/i,
    /\bwhat('s| is) (a |the )?(general|common|typical|standard) (approach|pattern|practice|way)/i,
    /\bgenerally speaking\b/i,
    /\bin general\b/i,
    // Design decisions
    /\b(design|architecture|system) (decision|choice|consideration)/i,
    /\bhow (do|should) (we|i|you) (design|architect|structure)\b/i,
  ];
  return generalPatterns.some((pattern) => pattern.test(lower));
}

/**
 * Questions that are seeking facts from the loaded material.
 * These MUST stay silent if retrieval failed - never make up answers.
 */
function isFactSeeking(query: string): boolean {
  const lower = query.toLowerCase();
  const factPatterns = [
    // Questions about specific values/numbers/dates
    /\bhow many\b/i,
    /\bhow much\b/i,
    /\bwhat('s| is) the (number|count|amount|total|price|cost|fee|rate)\b/i,
    /\bwhen (does|did|will|is)\b/i,
    /\bwhat (date|time|day|year|month)\b/i,
    /\bhow (long|often|frequently)\b/i,
    // Questions about specific entities/documents
    /\b(the |our |my |this )(contract|agreement|doc|document|policy|sla|terms|pricing|plan)\b/i,
    /\bwhat does (the |our |this )(contract|agreement|doc|document|policy|sla) say\b/i,
    /\baccording to (the |our )\b/i,
    /\b(the |our |this )(enterprise|business|standard|premium) (plan|tier|sla)\b/i,
    // Questions with possessives indicating pack content
    /\bour (pricing|rates|fees|limits|quota|sla|terms|policy|contract)\b/i,
    /\bwe (charge|offer|provide|have|support)\b/i,
    /\bdo we (have|offer|support|charge|provide)\b/i,
    // Who/what specific
    /\bwho (is|are|was|were|will be|owns|manages|maintains)\b/i,
    /\bwhich (team|person|service|system|component)\b/i,
    // Specific lookups
    /\bwhat('s| is) (the |our )(api|endpoint|url|token|key|id|name|email)\b/i,
    /\b(retry|timeout|limit|max|min|default) (count|value|setting|config)\b/i,
    /\bhow many (retries|attempts|times|days|hours|minutes)\b/i,
  ];
  return factPatterns.some((pattern) => pattern.test(lower));
}

/**
 * Whether Tier 2 reasoning should be attempted for this query.
 * 
 * INVERTED LOGIC: Default is silence. Tier 2 only fires when the question
 * is CLEARLY asking for general reasoning/opinion, NOT for facts.
 * 
 * When in doubt, silence wins to preserve cite-or-silence.
 */
export function shouldTryTier2(query: string, hits: Hit[]): boolean {
  // Any related hit above a low floor suggests the files might have the answer
  const topScore = hits[0]?.score ?? 0;
  if (topScore >= TIER2_RETRIEVAL_FLOOR) return false;

  // Fact-seeking questions MUST stay silent - never make up facts
  if (isFactSeeking(query)) return false;

  // Only clearly general reasoning questions may get Tier 2
  if (!isClearlyGeneralReasoning(query)) return false;

  return true;
}

async function defaultAsk(
  prompt: string,
  modelId: string,
  maxTokens?: number,
): Promise<{ text: string | null; reason?: string; modelName?: string }> {
  const { completeSynthesis } = await import("@/lib/ai/cardsmith");
  const { readClientKeys } = await import("@/lib/ai/client-keys");
  return completeSynthesis({ data: { prompt, modelId, maxTokens, keys: readClientKeys(), policy: "reasoning" } });
}

export async function generateReasonedAnswer(
  query: string,
  t0: number,
  opts?: ReasoningOpts,
): Promise<ReasoningResult> {
  const model = opts?.modelId ? getModelById(opts.modelId) : getDefaultModel();
  if (!model) {
    return { ok: false, reason: "error", message: "No model available" };
  }

  const llmStart = performance.now();
  try {
    // Use "reasoning" policy which has its own system prompt in synthesis-client.ts
    // that is NOT wrapped in the grounded/evidence prompt.
    const prompt = TIER2_USER_PROMPT(query);
    const response = opts?.ask
      ? await opts.ask({
          query,
          prompt,
          modelId: model.id,
          maxTokens: opts?.maxTokens ?? 300,
          policy: "reasoning",
        })
      : await defaultAsk(prompt, model.id, opts?.maxTokens ?? 300);

    const llmMs = Math.round(performance.now() - llmStart);

    if (!response.text || response.text.trim().length === 0) {
      return { ok: false, reason: "insufficient" };
    }

    const cleanedText = response.text
      .replace(/^(great question|that's a great question|good question)[.!,]?\s*/i, "")
      .replace(/\n\n+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (cleanedText.length < 20) {
      return { ok: false, reason: "insufficient" };
    }

    return {
      ok: true,
      answer: {
        say: cleanedText,
        answerMode: "reasoned",
        latencyMs: Math.round(performance.now() - t0),
        modelName: response.modelName ?? model.name,
      },
      timing: { llmMs, verifyMs: 0 },
    };
  } catch (error) {
    return {
      ok: false,
      reason: "error",
      message: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
