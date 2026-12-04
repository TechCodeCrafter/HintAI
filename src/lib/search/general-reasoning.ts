/**
 * Tier 2 general reasoning for questions where retrieval found no strong evidence
 * AND the question is clearly asking for general opinion/approach, not facts.
 *
 * CRITICAL: This path only triggers when the question is clearly a general
 * reasoning/opinion question AND contains no fact-seeking content. Fact-seeking
 * questions MUST stay silent to preserve cite-or-silence. When in doubt, silence wins.
 *
 * Tier 2 triggers when ALL of these are true:
 * 1. Caller opts in via `allowReasoning` (like `intent` for explain-code)
 * 2. Retrieval is weak (no hits above a low floor)
 * 3. Question is clearly general reasoning (matches general patterns)
 * 4. Question contains NO fact-seeking content (numbers, dates, percentages,
 *    possessives referring to business data, named entities, etc.)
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
 * This is the same behavior as other LLM tiers (grounded, synthesis, explain).
 * The route's consumeQuota: true reflects this.
 */

import { getDefaultModel, getModelById } from "../ai/models.ts";
import type { Hit } from "../repo/types.ts";
import type { AnswerMode } from "./answer-mode.ts";
import type { GenerateOpts, AnswerTiming } from "./generate-answer.ts";

/**
 * Build the user prompt with proper escaping/delimiting.
 * The question is wrapped in XML-style tags to prevent injection.
 */
function buildTier2Prompt(query: string): string {
  const escaped = query
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<question>${escaped}</question>

Provide a thoughtful answer as a senior engineer would to a colleague.`;
}

export type ReasoningResult =
  | { ok: true; answer: { say: string; answerMode: AnswerMode; latencyMs: number; modelName?: string }; timing: AnswerTiming }
  | { ok: false; reason: "insufficient" | "error"; message?: string };

export type ReasoningOpts = Pick<GenerateOpts, "modelId" | "maxTokens" | "ask"> & {
  /** Pack vocabulary for output guard - filters out responses with distinctive pack terms */
  vocab?: Set<string>;
};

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
    // Simple "A or B?" comparison questions (Postgres or Mongo?, Redis vs Memcached?)
    /^\w+\s+(or|vs|versus)\s+\w+.*\?$/i,
    /\b\w+\s+(or|vs|versus)\s+\w+\s+for\s+(this|that|it)\b/i,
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
 * Common words that may appear capitalized but are not named entities.
 * This includes programming terms, general nouns, and sentence starters.
 */
const NOT_NAMED_ENTITIES = new Set([
  "should", "what", "how", "when", "where", "why", "which", "who",
  "the", "this", "that", "these", "those",
  "rest", "graphql", "sql", "nosql", "api", "apis", "json", "xml", "html", "css",
  "typescript", "javascript", "python", "java", "ruby", "rust", "golang", "go",
  "react", "vue", "angular", "svelte", "node", "express", "django", "flask", "rails",
  "microservices", "monolith", "serverless", "kubernetes", "docker", "k8s",
  "database", "cache", "queue", "redis", "memcached", "postgres", "postgresql",
  "mysql", "mariadb", "mongodb", "mongo", "cassandra", "dynamodb", "sqlite",
  "kafka", "rabbitmq", "sqs", "sns", "pubsub",
  "aws", "azure", "gcp", "cloud", "s3", "ec2", "lambda",
  "compare", "pros", "cons", "tradeoffs", "best", "better", "approach",
  "design", "architecture", "system", "notification", "scaling",
  "event", "sourcing", "logging", "testing", "caching", "migrations",
  "rate", "limiting", "error", "handling", "state", "management",
]);

/**
 * Common English words that should never trigger the vocab guard.
 * These are high-frequency words that appear in almost any codebase
 * but don't indicate project-specific terminology.
 */
const COMMON_ENGLISH_STOPWORDS = new Set([
  // Articles, prepositions, conjunctions
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with",
  "by", "from", "as", "is", "was", "are", "were", "been", "be", "have", "has", "had",
  "do", "does", "did", "will", "would", "could", "should", "may", "might", "must",
  "shall", "can", "need", "dare", "ought", "used", "get", "got", "getting",
  // Pronouns
  "i", "you", "he", "she", "it", "we", "they", "me", "him", "her", "us", "them",
  "my", "your", "his", "its", "our", "their", "mine", "yours", "hers", "ours", "theirs",
  "this", "that", "these", "those", "who", "whom", "which", "what", "whose",
  // Common verbs
  "use", "using", "used", "make", "made", "making", "take", "took", "taken", "taking",
  "give", "gave", "given", "giving", "find", "found", "finding", "think", "thought",
  "know", "knew", "known", "knowing", "see", "saw", "seen", "seeing", "want", "wanted",
  "look", "looked", "looking", "ask", "asked", "asking", "tell", "told", "telling",
  "call", "called", "calling", "try", "tried", "trying", "leave", "left", "leaving",
  "put", "putting", "mean", "meant", "meaning", "keep", "kept", "keeping", "let",
  "begin", "began", "begun", "seem", "seemed", "seeming", "help", "helped", "helping",
  "show", "showed", "shown", "showing", "hear", "heard", "hearing", "play", "played",
  "run", "ran", "running", "move", "moved", "moving", "live", "lived", "living",
  "believe", "believed", "hold", "held", "holding", "bring", "brought", "bringing",
  "happen", "happened", "write", "wrote", "written", "provide", "provided", "sit",
  "stand", "stood", "lose", "lost", "pay", "paid", "meet", "met", "include", "included",
  "continue", "continued", "set", "learn", "learned", "change", "changed", "lead", "led",
  "understand", "understood", "watch", "watched", "follow", "followed", "stop", "stopped",
  "create", "created", "speak", "spoke", "spoken", "read", "allow", "allowed", "add",
  "added", "spend", "spent", "grow", "grew", "grown", "open", "opened", "walk", "walked",
  "win", "won", "offer", "offered", "remember", "remembered", "love", "loved", "consider",
  "appear", "appeared", "buy", "bought", "wait", "waited", "serve", "served", "die", "died",
  "send", "sent", "expect", "expected", "build", "built", "stay", "stayed", "fall", "fell",
  "cut", "reach", "reached", "kill", "killed", "remain", "remained", "suggest", "suggested",
  "raise", "raised", "pass", "passed", "sell", "sold", "require", "required", "report",
  "decide", "decided", "pull", "pulled", "choose", "chose", "chosen", "handle", "handled",
  // Common adjectives
  "good", "new", "first", "last", "long", "great", "little", "own", "other", "old",
  "right", "big", "high", "different", "small", "large", "next", "early", "young",
  "important", "few", "public", "bad", "same", "able", "best", "better", "sure",
  "free", "true", "false", "full", "special", "easy", "clear", "recent", "certain",
  "personal", "open", "red", "black", "white", "blue", "green", "single", "simple",
  "real", "whole", "current", "likely", "general", "specific", "common", "local",
  // Common nouns (generic)
  "time", "year", "people", "way", "day", "man", "thing", "woman", "life", "child",
  "world", "school", "state", "family", "student", "group", "country", "problem",
  "hand", "part", "place", "case", "week", "company", "system", "program", "question",
  "work", "government", "number", "night", "point", "home", "water", "room", "mother",
  "area", "money", "story", "fact", "month", "lot", "right", "study", "book", "eye",
  "job", "word", "business", "issue", "side", "kind", "head", "house", "service",
  "friend", "father", "power", "hour", "game", "line", "end", "member", "law", "car",
  "city", "community", "name", "president", "team", "minute", "idea", "kid", "body",
  "information", "back", "parent", "face", "others", "level", "office", "door", "health",
  "person", "art", "war", "history", "party", "result", "change", "morning", "reason",
  "research", "girl", "guy", "moment", "air", "teacher", "force", "education", "foot",
  "boy", "age", "policy", "process", "music", "market", "sense", "nation", "plan",
  "college", "interest", "death", "experience", "effect", "effort", "control", "value",
  // Programming generic terms
  "code", "file", "data", "type", "class", "function", "method", "value", "object",
  "array", "list", "string", "number", "boolean", "null", "undefined", "true", "false",
  "return", "import", "export", "const", "let", "var", "async", "await", "promise",
  "callback", "event", "error", "exception", "try", "catch", "throw", "finally",
  "if", "else", "switch", "case", "default", "for", "while", "loop", "break", "continue",
  "new", "delete", "typeof", "instanceof", "void", "this", "super", "extends", "implements",
  "interface", "abstract", "public", "private", "protected", "static", "final", "override",
  "get", "set", "property", "attribute", "field", "variable", "parameter", "argument",
  "input", "output", "result", "response", "request", "query", "filter", "sort", "map",
  "reduce", "find", "each", "every", "some", "none", "all", "any", "first", "last",
  "index", "key", "item", "element", "node", "tree", "graph", "path", "route", "url",
  "config", "option", "setting", "flag", "mode", "status", "state", "context", "scope",
  "module", "package", "library", "framework", "component", "service", "controller",
  "model", "view", "template", "layout", "style", "theme", "color", "size", "width",
  "height", "length", "count", "total", "sum", "average", "max", "min", "limit", "offset",
  "start", "end", "begin", "finish", "init", "setup", "cleanup", "reset", "clear", "load",
  "save", "read", "write", "update", "delete", "create", "insert", "remove", "add", "push",
  "pop", "shift", "unshift", "slice", "splice", "concat", "join", "split", "trim", "replace",
  "match", "test", "search", "parse", "format", "encode", "decode", "serialize", "deserialize",
  "validate", "verify", "check", "assert", "expect", "should", "must", "can", "may", "will",
  // More programming terms
  "retry", "retries", "retrying", "timeout", "timeouts", "cache", "caches", "caching", "cached",
  "queue", "queues", "queued", "queueing", "worker", "workers", "job", "jobs", "task", "tasks",
  "handler", "handlers", "listener", "listeners", "callback", "callbacks", "hook", "hooks",
  "middleware", "middlewares", "plugin", "plugins", "extension", "extensions",
  "async", "sync", "concurrent", "parallel", "sequential", "batch", "batches", "batching",
  "log", "logs", "logging", "logger", "debug", "debugging", "trace", "tracing", "monitor",
  "metric", "metrics", "alert", "alerts", "notify", "notification", "notifications",
  "auth", "authentication", "authorization", "token", "tokens", "session", "sessions",
  "user", "users", "admin", "admins", "role", "roles", "permission", "permissions",
  "api", "apis", "endpoint", "endpoints", "route", "routes", "routing", "router",
  "client", "clients", "server", "servers", "host", "hosts", "port", "ports",
  "database", "databases", "table", "tables", "column", "columns", "row", "rows",
  "schema", "schemas", "migration", "migrations", "seed", "seeds", "seeding",
  "deploy", "deploys", "deployment", "deployments", "release", "releases", "version", "versions",
  "env", "environment", "environments", "prod", "production", "dev", "development", "staging",
  "test", "tests", "testing", "spec", "specs", "unit", "integration", "e2e", "end",
  "mock", "mocks", "mocking", "stub", "stubs", "stubbing", "fake", "fakes", "fixture", "fixtures",
  "export", "exports", "exporting", "import", "imports", "importing", "require", "requires",
  "build", "builds", "building", "compile", "compiles", "compiling", "bundle", "bundles",
]);

/**
 * Checks if a word is a distinctive pack term (not a common English word).
 * Only these should trigger the vocab guard:
 * - Identifiers (camelCase, snake_case, kebab-case patterns)
 * - Proper nouns / capitalized terms
 * - Words that aren't in the common English stoplist
 */
function isDistinctivePackTerm(word: string): boolean {
  const lower = word.toLowerCase();
  
  // Skip if it's a common English word
  if (COMMON_ENGLISH_STOPWORDS.has(lower)) return false;
  
  // Skip if it's a known tech term
  if (NOT_NAMED_ENTITIES.has(lower)) return false;
  
  // Identifiers with underscores or hyphens are distinctive (snake_case, kebab-case)
  if (word.includes("_") || word.includes("-")) return true;
  
  // CamelCase identifiers are distinctive (has lowercase followed by uppercase)
  if (/[a-z][A-Z]/.test(word)) return true;
  
  // All-caps abbreviations (3+ chars) are distinctive
  if (/^[A-Z]{3,}$/.test(word)) return true;
  
  // Short words (< 4 chars) that aren't identifiers are likely common terms
  if (word.length < 4) return false;
  
  // This word is in the pack but not in stoplists - it's distinctive
  return true;
}

/**
 * Detects named entities (company/product names) in the query.
 * Returns true if there's a capitalized word that looks like a proper noun,
 * OR if a distinctive pack term appears in the query.
 *
 * @param query The question text
 * @param vocab Optional pack vocabulary (lowercase words). Only distinctive
 *              terms from the vocab (not common English words) will trigger.
 */
function containsNamedEntity(query: string, vocab?: Set<string>): boolean {
  const words = query.split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    const word = words[i].replace(/[?.!,;:'"()]+/g, "");
    if (word.length < 2) continue;
    
    // If vocab is provided, check case-insensitive match for distinctive terms
    if (vocab && vocab.has(word.toLowerCase())) {
      // Only block if this is a distinctive pack term, not a common word
      if (isDistinctivePackTerm(word)) {
        return true;
      }
    }
    
    // For capitalized words (not at sentence start), check if it's a named entity
    if (i > 0 && /^[A-Z]/.test(word)) {
      // Skip if it's a known non-entity
      if (NOT_NAMED_ENTITIES.has(word.toLowerCase())) continue;
      // Skip common pronouns and articles
      if (/^(I|A|An|The|It|Is|Are|Was|Were|Do|Does|Did|Can|Could|Would|Will|Has|Have|Had)$/.test(word)) continue;
      // Skip common English words
      if (COMMON_ENGLISH_STOPWORDS.has(word.toLowerCase())) continue;
      // This looks like a named entity (company name, product name, etc.)
      return true;
    }
  }
  return false;
}

/**
 * Detects fact-laden content that must block Tier 2 even inside general patterns.
 * Example: "Should we tell Acme our uptime was 99.9%?" has a general pattern
 * ("should we") but contains facts (company name, percentage) that must not be made up.
 *
 * @param query The question text
 * @param vocab Optional pack vocabulary for case-insensitive entity detection
 */
function containsFactContent(query: string, vocab?: Set<string>): boolean {
  const factContentPatterns = [
    // Percentages anywhere in the question
    /\d+(\.\d+)?%/,
    // Currency values
    /\$\d+|\d+\s*(dollars?|usd|eur|gbp|cents?)/i,
    // Specific numbers with units or business context
    /\b\d+(\.\d+)?\s*(users?|customers?|requests?|calls?|transactions?|orders?|ms|seconds?|minutes?|hours?|days?|weeks?|months?|years?|gb|mb|kb|tb)\b/i,
    // Quarters and fiscal periods
    /\b(q[1-4]|first|second|third|fourth)\s*(quarter|q)\b/i,
    /\b(last|this|next)\s*(quarter|month|year|week)\b/i,
    // Possessive + noun patterns - "our X" implies facts about the organization's specific X
    // This catches "our uptime", "our API", "our deployment", "our team", etc.
    // But we need to be careful not to over-match in general questions
    /\b(our|my|your|their)\s+(uptime|downtime|revenue|churn|retention|conversion|growth|metrics?|numbers?|stats?|figures?|data|api|deployment|codebase|infrastructure|service|system|team|product|pricing|rates|fees|limits|quota|sla|terms|policy|contract|customers?|users?)\b/i,
    // "we" + past tense/possession verbs with an object imply facts
    /\b(we|us|my team)\b.*\b(was|were|is|are|had|have)\s+\d/i,
    // "we have built/deployed/etc." - past actions imply facts
    /\bwe\s+(have|had)\s+(built|created|deployed|implemented|configured|set up)\b/i,
    // Date patterns
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d/i,
    /\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/,
    /\b(20\d{2}|19\d{2})\b/,
  ];
  
  // Check regex patterns
  if (factContentPatterns.some((pattern) => pattern.test(query))) return true;
  
  // Check for named entities separately (more complex logic)
  if (containsNamedEntity(query, vocab)) return true;
  
  return false;
}

/**
 * Whether Tier 2 reasoning should be attempted for this query.
 *
 * INVERTED LOGIC: Default is silence. Tier 2 only fires when the question
 * is CLEARLY asking for general reasoning/opinion, NOT for facts, AND
 * contains no fact-laden content.
 *
 * When in doubt, silence wins to preserve cite-or-silence.
 *
 * @param query The question text
 * @param hits Retrieval results
 * @param vocab Optional pack vocabulary (lowercase words). Used for case-insensitive
 *              entity detection - if a word appears in the loaded files, it's likely
 *              a project-specific term that must not be made up.
 */
export function shouldTryTier2(query: string, hits: Hit[], vocab?: Set<string>): boolean {
  // Any related hit above a low floor suggests the files might have the answer
  const topScore = hits[0]?.score ?? 0;
  if (topScore >= TIER2_RETRIEVAL_FLOOR) return false;

  // Fact-seeking question shapes MUST stay silent - never make up facts
  if (isFactSeeking(query)) return false;

  // Only clearly general reasoning questions may get Tier 2
  if (!isClearlyGeneralReasoning(query)) return false;

  // Even general questions with fact content must stay silent
  // e.g., "Should we tell Acme our uptime was 99.9%?" has facts embedded
  if (containsFactContent(query, vocab)) return false;

  return true;
}

/**
 * Spelled-out numbers that indicate specific quantities.
 */
const SPELLED_NUMBERS = new Set([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
  "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
  "hundred", "thousand", "million", "billion", "trillion",
  "dozen", "dozens", "score", "scores",
]);

/**
 * Output guard: checks if the model's response contains fact-like content
 * that should not be in a Tier 2 reasoning answer.
 * 
 * This is a trust boundary - even if the system prompt asks the model not to
 * state specific facts, we verify the output doesn't contain them anyway.
 * 
 * Returns true if the output is safe (no fact content), false if it should be silenced.
 */
export function isReasoningOutputSafe(text: string, vocab?: Set<string>): boolean {
  // Patterns for fact-like content that should not appear in reasoning output
  const factOutputPatterns = [
    // Any numbers (except single digits in common phrases like "2-3 options")
    /\b\d{2,}\b/,                    // Two or more digit numbers
    /\b\d+\.\d+\b/,                  // Decimal numbers
    // Percentages (numeric)
    /\d+(\.\d+)?%/,
    // Currency
    /\$\d+|\d+\s*(dollars?|usd|eur|gbp|cents?)/i,
    // Date patterns
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d/i,
    /\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/,
    /\b(20\d{2}|19\d{2})\b/,         // Years
    // Quarters - standalone Q1-Q4 or "first quarter" etc.
    /\bq[1-4]\b/i,
    /\b(first|second|third|fourth)\s*quarter\b/i,
    // Specific time durations that suggest made-up metrics
    /\b\d+\s*(ms|milliseconds?|seconds?|minutes?|hours?|days?|weeks?|months?)\b/i,
    // Specific counts
    /\b\d+\s*(users?|customers?|requests?|calls?|transactions?|instances?|servers?|nodes?)\b/i,
    // Spelled-out percentages and comparisons
    /\b(ninety|eighty|seventy|sixty|fifty|forty|thirty|twenty)[-\s]*(nine|eight|seven|six|five|four|three|two|one)?\s*(percent|%)/i,
    /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s*(percent|%)/i,
    /\bhundred\s*percent\b/i,
    // Multipliers that suggest specific comparisons
    /\b(twice|thrice|half)\s+(as|the)\b/i,
    /\b(double|triple|quadruple)\s+(the|that|their)\b/i,
    // "a dozen" / "dozens of" (specific quantity)
    /\ba\s+dozen\b/i,
    /\bdozens?\s+of\b/i,
    // "X times" multipliers
    /\b(two|three|four|five|six|seven|eight|nine|ten)\s+times\s+(as|more|faster|slower|larger|smaller|better|worse)\b/i,
  ];
  
  if (factOutputPatterns.some((pattern) => pattern.test(text))) {
    return false;
  }
  
  // Check for distinctive pack terms in the output (single words)
  if (vocab) {
    const words = text.split(/\s+/);
    for (const word of words) {
      const clean = word.replace(/[?.!,;:'"()]+/g, "").toLowerCase();
      if (clean.length < 2) continue;
      if (vocab.has(clean) && isDistinctivePackTerm(word)) {
        return false;
      }
    }
    
    // Check for distinctive bigrams (two-word pack phrases)
    for (let i = 0; i < words.length - 1; i++) {
      const w1 = words[i].replace(/[?.!,;:'"()]+/g, "").toLowerCase();
      const w2 = words[i + 1].replace(/[?.!,;:'"()]+/g, "").toLowerCase();
      if (w1.length < 2 || w2.length < 2) continue;
      
      const bigram = `${w1} ${w2}`;
      if (vocab.has(bigram)) {
        // Bigrams in vocab are always distinctive (they're multi-word identifiers)
        return false;
      }
      
      // Also check if both words are in vocab and form a distinctive pair
      // (e.g., "retry cap" where both "retry" and "cap" are in vocab but
      // "cap" alone wouldn't trigger because it's common)
      if (vocab.has(w1) && vocab.has(w2)) {
        // Skip if both words are in stopwords (common pair)
        if (COMMON_ENGLISH_STOPWORDS.has(w1) && COMMON_ENGLISH_STOPWORDS.has(w2)) continue;
        // Skip if the bigram is a common programming phrase
        if (isCommonProgrammingBigram(w1, w2)) continue;
        // This is a distinctive pack bigram
        return false;
      }
    }
  }
  
  return true;
}

/**
 * Common programming bigrams that shouldn't trigger the vocab guard.
 */
function isCommonProgrammingBigram(w1: string, w2: string): boolean {
  const commonBigrams = new Set([
    "error handling", "state management", "event loop", "data model",
    "type system", "type safety", "null check", "null pointer",
    "async await", "try catch", "if else", "for loop", "while loop",
    "code review", "pull request", "merge request", "code base",
    "best practice", "best practices", "use case", "use cases",
    "design pattern", "design patterns", "data structure", "data structures",
    "unit test", "unit tests", "test case", "test cases",
    "api call", "api calls", "http request", "http requests",
    "database query", "database queries", "sql query", "sql queries",
    "cache hit", "cache miss", "rate limit", "rate limiting",
    "load balancer", "load balancing", "health check", "health checks",
    "log file", "log files", "log level", "log levels",
    "config file", "config files", "env variable", "env variables",
    "file system", "file path", "file name", "file size",
    "memory leak", "memory usage", "cpu usage", "disk space",
  ]);
  return commonBigrams.has(`${w1} ${w2}`);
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
    const prompt = buildTier2Prompt(query);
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

    // Output guard: silence if the model's response contains fact-like content
    // This is a trust boundary - we don't just rely on the system prompt
    if (!isReasoningOutputSafe(cleanedText, opts?.vocab)) {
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
