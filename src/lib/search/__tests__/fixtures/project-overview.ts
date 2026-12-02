import type { RepoFile, RepoPack } from "../../../repo/types.ts";
import { CODE_ONLY } from "./code-only.ts";
import { ZT_RIO } from "./zt-rio.ts";

/**
 * A repo with a README that says what it is, beside the code: the zt-rio
 * stand-in's source files and runbook, plus the files a real checkout has at
 * its top. Used to ask "what is this project?" of a repo where both exist.
 */

/** The two sentences the README opens with. The first is what the project is. */
export const README_STATES =
  "Event console replays failed webhook events so the support team does not have to redeliver them by hand.";
export const README_ADDS = "It keeps a log of every redelivery and limits how often one event can be retried.";

/** A complete sentence, and an instruction. It must never be said as what the project is. */
export const README_INSTALL = "Run npm install and then npm start to bring the console up on port 3000.";

const README: RepoFile = {
  path: "README.md",
  language: "markdown",
  content: [
    "# Event console",
    "",
    "[![CI](https://ci.example/badge.svg)](https://ci.example)",
    "",
    README_STATES,
    README_ADDS,
    "",
    "## Install",
    "",
    README_INSTALL,
    "",
    "## License",
    "",
    "Released under the MIT license, see the LICENSE file for the full text.",
    "",
  ].join("\n"),
};

/** A README that is there and says only how to run the thing. */
const README_SETUP_ONLY: RepoFile = {
  path: "README.md",
  language: "markdown",
  content: [
    "# Event console",
    "",
    "## Install",
    "",
    README_INSTALL,
    "",
    "## Usage",
    "",
    "Open the console in a browser and pick an event from the list on the left.",
    "",
  ].join("\n"),
};

export const OVERVIEW_DOC_STATES =
  "The event console is an internal tool for replaying webhook events that failed to deliver.";

const OVERVIEW_DOC: RepoFile = {
  path: "docs/overview.md",
  language: "markdown",
  content: ["# Overview", "", OVERVIEW_DOC_STATES, ""].join("\n"),
};

const CHANGELOG: RepoFile = {
  path: "CHANGELOG.md",
  language: "markdown",
  content: ["# Changelog", "", "## 1.2.0", "", "This project now retries a failed event three times.", ""].join("\n"),
};

/**
 * A document at the top that is not kept in `docs/`, and shares no word with
 * a question about the project. Code can outscore it on the words alone.
 */
const NOTES: RepoFile = {
  path: "NOTES.md",
  language: "markdown",
  content: ["# Notes", "", "Retro for the March outage is on Friday, in the usual room.", ""].join("\n"),
};

/** A README of one package inside the repo. It is not the repo's README. */
const NESTED_README: RepoFile = {
  path: "src/components/README.md",
  language: "markdown",
  content: ["# Components", "", "This project folder holds the sidebar and the page that lists events.", ""].join("\n"),
};

const RUNBOOK = ZT_RIO.files.filter((file) => file.path === "docs/runbook.md");

function pack(id: string, top: RepoFile[]): RepoPack {
  return {
    ...CODE_ONLY,
    id,
    name: "event-console",
    files: [...CODE_ONLY.files, NESTED_README, ...RUNBOOK, CHANGELOG, NOTES, ...top],
  };
}

/** Code, a runbook, a changelog, and a README that states what the project is. */
export const WITH_README: RepoPack = pack("with-readme", [README]);

/** The same repo with a README that only says how to install and use it. */
export const README_SAYS_NOTHING: RepoPack = pack("readme-says-nothing", [README_SETUP_ONLY]);

/** That README again, with an overview document beside it that does say. */
export const OVERVIEW_DOC_SAYS: RepoPack = pack("overview-doc-says", [README_SETUP_ONLY, OVERVIEW_DOC]);

/** The same repo with no README at all. */
export const NO_README: RepoPack = pack("no-readme", []);

/**
 * A pack as the app stores a loaded folder: every path under a prefix made
 * from the folder's name. `event-console/README.md` is still the README at
 * the top of the project.
 */
export function underFolder(source: RepoPack, folder: string): RepoPack {
  return { ...source, files: source.files.map((file) => ({ ...file, path: `${folder}/${file.path}` })) };
}
