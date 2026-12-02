import type { RepoPack } from "../../../repo/types.ts";
import { ZT_RIO } from "./zt-rio.ts";

/**
 * A repo with nothing in it but source code: the zt-rio stand-in without its
 * one document. No README, no overview, and no comment that says what the
 * project is for. The code is all there is to read.
 */
export const CODE_ONLY: RepoPack = {
  ...ZT_RIO,
  id: "code-only",
  name: "code-only",
  description: "",
  files: ZT_RIO.files.filter((file) => !/\.(md|mdx|txt|rst)$/i.test(file.path)),
};

/** What a root README has to hold for "what is this project about?" to be answered. */
export const README_SENTENCE =
  "This service replays failed webhook events so the support team does not have to redeliver them by hand.";

/** `CODE_ONLY` after the step a silent Card suggests: the same code, plus a README that states what it is. */
export const CODE_WITH_README: RepoPack = {
  ...CODE_ONLY,
  id: "code-with-readme",
  files: [
    ...CODE_ONLY.files,
    { path: "README.md", language: "markdown", content: `# Event console\n\n${README_SENTENCE}\n` },
  ],
};
