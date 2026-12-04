import { createServerFn } from "@tanstack/react-start";
import { unwrapFnInput } from "@/lib/ai/fn-input";
import { getDefaultModel, getModelById, type ProviderKeys } from "@/lib/ai/models";
import { authMiddleware } from "../auth/middleware.ts";
import { llmDebug } from "../debug.ts";
import type { Hit } from "../repo/types.ts";
import { enforceSynthesisRateLimit } from "./synthesis-rate-limit.server.ts";
import {
  redactSynthesisForLog,
  requireSynthesisUserId,
  validateSynthesisPayload,
} from "./synthesis-guard.server.ts";
import { completeSynthesisDirect, type SpeakPolicy, normalizePolicy, type SynthesisDirectInput } from "./synthesis-client.ts";

type Payload = {
  query: string;
  hits: Array<{
    kind: Hit["kind"];
    path: string;
    startLine: number;
    text: string;
    sha?: string;
    pr?: string;
    author?: string;
    message?: string;
  }>;
  evidenceSay?: string;
  instruction?: string;
  threadContext?: string | null;
  task?: "refine" | "polish" | "assist" | "answer";
};

export function asPayload(input: Payload | { data?: Payload }): Payload {
  if (input && typeof input === "object" && "query" in input && typeof input.query === "string") {
    return input;
  }
  if (input && typeof input === "object" && "data" in input && input.data && typeof input.data.query === "string") {
    return input.data;
  }
  return { query: "", hits: [] };
}

export const providerKeyStatus = createServerFn({ method: "GET" }).handler(async () => ({
  openai: Boolean(process.env.OPENAI_API_KEY),
  anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
  xai: Boolean(process.env.XAI_API_KEY),
}));

export type SpeakInput = {
  query?: string;
  prompt?: string;
  modelId?: string;
  maxTokens?: number;
  policy?: SpeakPolicy;
  keys?: ProviderKeys;
  data?: {
    query?: string;
    prompt?: string;
    modelId?: string;
    maxTokens?: number;
    policy?: SpeakPolicy;
    keys?: ProviderKeys;
  };
};

/** Exported for testing. Validates and normalizes synthesis input. */
export function speakInput(input: SpeakInput): {
  query: string;
  prompt: string;
  modelId?: string;
  maxTokens?: number;
  policy: SpeakPolicy;
  keys?: ProviderKeys;
} {
  llmDebug("[validator] synthesis input:", redactSynthesisForLog(unwrapFnInput(input) as SynthesisDirectInput));
  const inner = unwrapFnInput(input);
  const policy = inner.policy;
  return {
    query: typeof inner.query === "string" ? inner.query : "",
    prompt: typeof inner.prompt === "string" ? inner.prompt : "",
    modelId: typeof inner.modelId === "string" ? inner.modelId : undefined,
    maxTokens: typeof inner.maxTokens === "number" ? inner.maxTokens : undefined,
    policy: normalizePolicy(policy),
    keys: inner.keys,
  };
}

export type { SynthesisDirectInput } from "./synthesis-client.ts";
export { completeSynthesisDirect } from "./synthesis-client.ts";

/** Raw completion for the grounded extract, weak synthesize and code explanation prompts. */
export const completeSynthesis = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: SpeakInput) => speakInput(input))
  .handler(async ({ data, context }) => {
    const userId = requireSynthesisUserId(context.userId);
    validateSynthesisPayload(data);
    await enforceSynthesisRateLimit(userId);
    return completeSynthesisDirect(data);
  });

