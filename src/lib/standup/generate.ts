import { getDefaultModel, getModelById } from "../ai/models.ts";
import { readClientKeys, type ProviderKeys } from "../ai/client-keys.ts";
import { completeSynthesisDirect } from "../ai/synthesis-client.ts";
import {
  commitsFromLast24Hours,
  formatCommitForStandup,
  formatEntryForStandup,
  hasStandupMaterial,
  type StandupInput,
  type StandupResult,
} from "./types.ts";
import { entriesFromLast24Hours } from "../activity-log/types.ts";

const STANDUP_SYSTEM = `You are helping a developer prepare for their daily standup. Write a brief, first-person standup update based on the provided commits and activity notes. Use natural, human language — not AI-sounding phrases. Keep it to exactly 3 lines:
1. What you did yesterday/recently
2. What you're working on today
3. Any blockers (if none, skip this line)

Be specific and reference actual work from the input. This is a draft for the developer to edit.`;

function buildStandupPrompt(input: StandupInput): string {
  const commits = commitsFromLast24Hours(input.commits);
  const entries = entriesFromLast24Hours(input.activityEntries);

  const lines: string[] = [];
  lines.push(`Project: ${input.spaceName}`);
  lines.push("");

  if (commits.length > 0) {
    lines.push("Recent commits:");
    for (const commit of commits.slice(0, 10)) {
      lines.push(formatCommitForStandup(commit));
    }
    lines.push("");
  }

  if (entries.length > 0) {
    lines.push("Activity notes:");
    for (const entry of entries.slice(0, 10)) {
      lines.push(formatEntryForStandup(entry));
    }
    lines.push("");
  }

  if (commits.length === 0 && entries.length === 0) {
    lines.push("No recent commits or activity notes recorded.");
    lines.push("");
  }

  lines.push("Write a 3-line standup update in first person, based on the above.");

  return lines.join("\n");
}

export type GenerateStandupOptions = {
  modelId?: string;
  keys?: ProviderKeys;
};

export type GenerateStandupResult =
  | { ok: true; result: StandupResult }
  | { ok: false; reason: string };

export async function generateStandup(
  input: StandupInput,
  options: GenerateStandupOptions = {},
): Promise<GenerateStandupResult> {
  const commits = commitsFromLast24Hours(input.commits);
  const entries = entriesFromLast24Hours(input.activityEntries);

  if (!hasStandupMaterial({ ...input, commits, activityEntries: entries })) {
    return {
      ok: false,
      reason: "No commits or activity notes from the last 24 hours. Add an activity note first.",
    };
  }

  const keys = options.keys ?? readClientKeys();
  const model = getModelById(options.modelId) ?? getDefaultModel();

  const hasKey = Boolean(
    keys.openai || keys.anthropic || keys.xai ||
    process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.XAI_API_KEY
  );

  if (!hasKey) {
    return {
      ok: false,
      reason: "Add an API key (OpenAI, Anthropic, or xAI) to generate your standup draft.",
    };
  }

  const prompt = buildStandupPrompt(input);

  try {
    const response = await completeSynthesisDirect({
      prompt: `${STANDUP_SYSTEM}\n\n${prompt}`,
      modelId: model.id,
      maxTokens: 200,
      policy: "explain",
      keys,
    });

    if (!response.text) {
      return {
        ok: false,
        reason: response.reason ?? "Could not generate standup. Try again.",
      };
    }

    return {
      ok: true,
      result: {
        draft: response.text.trim(),
        commitCount: commits.length,
        entryCount: entries.length,
        generatedAt: Date.now(),
        modelName: response.modelName,
      },
    };
  } catch {
    return {
      ok: false,
      reason: "Failed to reach the model. Check your connection and try again.",
    };
  }
}
