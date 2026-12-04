/**
 * Valid policies for the speak/synthesis endpoint.
 * - extract: grounded cite-or-silence from document chunks
 * - synthesize: weak synthesis with document chunks
 * - explain: code explanation without documents
 * - reasoning: Tier 2 general reasoning for questions without strong retrieval
 */
export type SpeakPolicy = "extract" | "synthesize" | "explain" | "reasoning";

/**
 * Validates and normalizes the policy from client input.
 * Unknown or missing policies default to "extract" (cite-or-silence).
 */
export function normalizePolicy(policy: unknown): SpeakPolicy {
  if (policy === "synthesize" || policy === "explain" || policy === "reasoning") {
    return policy;
  }
  return "extract";
}
