/**
 * Tier 2 general reasoning for questions where retrieval found no strong evidence.
 *
 * This path only triggers when:
 * 1. The question is typed (not live meeting)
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
 */

import { getDefaultModel, getModelById } from "../ai/models.ts";
import type { Hit } from "../repo/types.ts";
import type { AnswerMode } from "./answer-mode.ts";
import type { GenerateOpts, AnswerResult, AnswerTiming } from "./generate-answer.ts";
import { FAST_PATH_MIN_SCORE } from "./answer-fast-path.ts";
import { contentWords } from "./spoken.ts";

const TIER2_SYSTEM_PROMPT = `You are a senior engineer having a conversation with a colleague.

Style requirements (CRITICAL - follow exactly):
- Start by conceding or acknowledging the other person's perspective or the complexity of their question
- Provide 2-3 alternatives or approaches with brief tradeoffs for each
- End with a clear recommendation
- Write in prose paragraphs only - absolutely no bullet points, numbered lists, or markdown formatting
- Never say "Great question" or similar AI pleasantries
- Use a natural, conversational tone like you're talking to a peer over coffee
- Be direct and specific, not vague or hedging
- Keep it brief - 3-5 sentences total

You are NOT answering from any loaded files or documentation. This is general reasoning and advice based on common engineering knowledge and best practices.`;

const TIER2_USER_PROMPT = (query: string) => `Question: "${query}"

Provide a thoughtful answer as a senior engineer would to a colleague. Remember: conversational prose only, no lists, no markdown, acknowledge their question first, then alternatives with tradeoffs, then your recommendation.`;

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

export function shouldTryTier2(query: string, hits: Hit[], live: boolean): boolean {
  if (live) return false;
  if (isExplicitlyAboutFiles(query)) return false;

  const topScore = hits[0]?.score ?? 0;
  if (topScore >= TIER2_MIN_RETRIEVAL_SCORE) return false;

  const overlapRatio = computeOverlapRatio(query, hits);
  if (overlapRatio >= TIER2_MIN_OVERLAP_RATIO) return false;

  return true;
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

  const ask = opts?.ask;
  if (!ask) {
    return { ok: false, reason: "error", message: "No ask function provided" };
  }

  const llmStart = performance.now();
  try {
    const response = await ask({
      query,
      prompt: TIER2_USER_PROMPT(query),
      modelId: model.id,
      maxTokens: opts?.maxTokens ?? 300,
      policy: "synthesize",
    });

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
