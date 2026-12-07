/**
 * Valid policies for the speak/synthesis endpoint.
 * - extract: grounded cite-or-silence from document chunks
 * - synthesize: weak synthesis with document chunks
 * - explain: code explanation without documents
 * - reasoning: Tier 2 general reasoning for questions without strong retrieval
 * - assist: Cursor-style explanation grounded in document chunks (not verbatim)
 */
export type SpeakPolicy = "extract" | "synthesize" | "explain" | "reasoning" | "assist";

/**
 * Validates and normalizes the policy from client input.
 * Unknown or missing policies default to "extract" (cite-or-silence).
 */
export function normalizePolicy(policy: unknown): SpeakPolicy {
  if (
    policy === "synthesize" ||
    policy === "explain" ||
    policy === "reasoning" ||
    policy === "assist"
  ) {
    return policy;
  }
  return "extract";
}
