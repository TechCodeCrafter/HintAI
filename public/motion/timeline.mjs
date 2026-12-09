/**
 * Deterministic frames for the MeetHint product demonstration.
 * A time value maps to one frame. Nothing here reads the clock or the app.
 */

export const DURATION = 16;

export const RATIOS = {
  "16x9": { w: 1280, h: 720 },
  "1x1": { w: 1080, h: 1080 },
  "9x16": { w: 1080, h: 1920 },
};

const QUESTION = "Why does the exporter retry three times?";
const UNSUPPORTED = "What is our refund policy?";
const ANSWER =
  "Attempts are capped at three because the payment gateway stalls and a fourth call would duplicate the charge.";
const CITE = "src/exporter/retry.ts:4-6";

const FILES = [
  { name: "README.md", at: 4.4 },
  { name: "src/exporter/retry.ts", at: 5.3 },
  { name: "docs/adr/0007-retries.md", at: 6.2 },
];

function clamp(t) {
  if (!Number.isFinite(t)) return 0;
  return Math.min(DURATION, Math.max(0, t));
}

function fade(t, start, end, edge = 0.28) {
  if (t <= start || t >= end) return 0;
  const inn = Math.min(1, (t - start) / edge);
  const out = Math.min(1, (end - t) / edge);
  return Math.round(Math.min(inn, out) * 1000) / 1000;
}

function sceneAt(t) {
  if (t < 2.4) return "question";
  if (t < 4.2) return "detected";
  if (t < 7.2) return "retrieval";
  if (t < 9.2) return "evidence";
  if (t < 12) return "answer";
  if (t < 14.2) return "withheld";
  return "brand";
}

/**
 * @param {number} t seconds
 * @param {"16x9" | "1x1" | "9x16"} ratio
 */
export function frameAt(t, ratio = "16x9") {
  const time = clamp(t);
  const size = RATIOS[ratio] ?? RATIOS["16x9"];
  const scene = sceneAt(time);
  const unsupported = time >= 12 && time < 14.2;
  const selected = time >= 7.2 && time < 14.2 ? "src/exporter/retry.ts" : null;
  return {
    t: Math.round(time * 1000) / 1000,
    ratio: RATIOS[ratio] ? ratio : "16x9",
    w: size.w,
    h: size.h,
    scene,
    question: unsupported ? UNSUPPORTED : QUESTION,
    questionOpacity: scene === "brand" ? 0 : fade(time, 0.15, scene === "brand" ? 14.2 : 16, 0.35),
    status:
      scene === "question"
        ? "A customer asks. You have seconds."
        : scene === "detected"
          ? "Heard, before you guess."
          : scene === "retrieval"
            ? "Your repos and docs. While they wait."
            : scene === "evidence"
              ? "The passage you can stand on."
              : scene === "answer"
                ? "Say this. Cite the lines."
                : scene === "withheld"
                  ? "No file. No answer. You stay credible."
                  : "",
    files: FILES.map((file) => ({
      name: file.name,
      opacity: time >= file.at && time < 14.2 ? 1 : 0,
      selected: selected === file.name,
    })),
    answerOpacity: fade(time, 9.2, 12),
    answer: ANSWER,
    cite: CITE,
    silenceOpacity: fade(time, 12.05, 14.2),
    brandOpacity: fade(time, 14.2, 16.01, 0.4),
    label:
      scene === "question"
        ? "The question you didn't prepare for."
        : scene === "detected"
          ? "Caught in the room."
          : scene === "retrieval"
            ? "Your knowledge. Connected."
            : scene === "evidence"
              ? "Know exactly what to say."
              : scene === "answer"
                ? "Cited. Out loud."
                : scene === "withheld"
                  ? "No evidence. You stay quiet."
                  : "Sample lines from the Northstar pack.",
  };
}
