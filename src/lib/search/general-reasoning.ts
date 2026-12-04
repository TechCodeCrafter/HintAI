/**
 * Tier 2 general reasoning for questions where retrieval found no strong evidence.
 *
 * This path only triggers when:
 * 1. Caller opts in via `allowReasoning` (like `intent` for explain-code)
 * 2. Retrieval confidence is low (weak or no matches)
 * 3. The question is not explicitly about the loaded files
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
 * Unlike Tier 1 cite-or-silence which can answer entirely from the local
 * composer, Tier 2 always requires a model call.
 */

import { getDefaultModel, getModelById } from "../ai/models.ts";
import type { Hit } from "../repo/types.ts";
import type { AnswerMode } from "./answer-mode.ts";
import type { GenerateOpts, AnswerResult, AnswerTiming } from "./generate-answer.ts";
import { FAST_PATH_MIN_SCORE } from "./answer-fast-path.ts";
import { contentWords } from "./spoken.ts";

const TIER2_USER_PROMPT = (query: string) => `Question: "${query}"

Provide a thoughtful answer as a senior engineer would to a colleague.`;

export type ReasoningResult =
  | { ok: true; answer: { say: string; answerMode: AnswerMode; latencyMs: number; modelName?: string }; timing: AnswerTiming }
  | { ok: false; reason: "insufficient" | "error"; message?: string };

export type ReasoningOpts = Pick<GenerateOpts, "modelId" | "maxTokens" | "ask">;

export const TIER2_MIN_RETRIEVAL_SCORE = FAST_PATH_MIN_SCORE;
export const TIER2_MIN_OVERLAP_RATIO = 0.2;

function isExplicitlyAboutFiles(query: string): boolean {
  const lower = query.toLowerCase();
  const filePatterns = [
    /\b(in |from |per |according to )?(the |this |our |my )?(file|code|repo|repository|codebase|source|docs?|documentation)\b/i,
    /\b(show me|find|search|look for|where is)\b/i,
    /\b(in the |in this |in our |in my )(project|app|application|system)\b/i,
    /\bwhat does .+ (do|return|handle)\b/i,
    /\bhow does .+ work\b/i,
    /\bexplain .+ (function|method|class|component|module|service|handler|controller|util|helper)\b/i,
    /\bexplain (what|how|why) .+ (do|does|work|return|handle)\b/i,
    /\bwhat('s| is) .+ (function|method|class|component|module|service|handler|variable|constant|config) (for|doing|returning)\b/i,
    /\b(src|lib|app|components?|utils?|helpers?|services?|api|routes?)\/\w+/i,
    /\bpurpose of (the |a )?(src|lib|app|components?|utils?|helpers?|services?|api|routes?)/i,
    /\b[A-Za-z]+\.(ts|tsx|js|jsx|py|md|json|yaml|yml)\b/i,
  ];
  return filePatterns.some((pattern) => pattern.test(lower));
}

function computeOverlapRatio(query: string, hits: Hit[]): number {
  if (hits.length === 0) return 0;
  const queryWords = new Set(contentWords(query).map((w) => w.toLowerCase()));
  if (queryWords.size === 0) return 0;

  let maxOverlap = 0;
  for (const hit of hits.slice(0, 3)) {
    const hitWords = new Set(contentWords(hit.text ?? "").map((w) => w.toLowerCase()));
    let overlap = 0;
    for (const word of queryWords) {
      if (hitWords.has(word)) overlap += 1;
    }
    maxOverlap = Math.max(maxOverlap, overlap);
  }
  return maxOverlap / queryWords.size;
}

/**
 * Whether Tier 2 reasoning should be attempted for this query.
 * The caller must already have opted in via `allowReasoning`; this function
 * only checks retrieval quality and query type.
 */
export function shouldTryTier2(query: string, hits: Hit[]): boolean {
  // Questions explicitly about the loaded files stay in cite-or-silence
  if (isExplicitlyAboutFiles(query)) return false;

  // Strong retrieval means Tier 1 should handle it
  const topScore = hits[0]?.score ?? 0;
  if (topScore >= TIER2_MIN_RETRIEVAL_SCORE) return false;

  // Good word overlap suggests the files are relevant
  const overlapRatio = computeOverlapRatio(query, hits);
  if (overlapRatio >= TIER2_MIN_OVERLAP_RATIO) return false;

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
