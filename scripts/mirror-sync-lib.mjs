/**
 * Pure helpers for the local mirror sync.
 * Git itself supplies credentials. These functions never see a key or a token.
 */

export const DEFAULT_INTERVAL_MINUTES = 30;
export const COMMIT_LOG_LIMIT = 200;
export const COMMIT_FILE = "meethint/commit-messages.md";

export function parseArgs(argv) {
  const args = { folder: "", intervalMinutes: DEFAULT_INTERVAL_MINUTES, once: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--once") args.once = true;
    else if (arg === "--folder") args.folder = argv[++i] ?? "";
    else if (arg === "--interval") args.intervalMinutes = Number(argv[++i]);
    else if (arg.startsWith("--folder=")) args.folder = arg.slice("--folder=".length);
    else if (arg.startsWith("--interval=")) args.intervalMinutes = Number(arg.slice("--interval=".length));
  }
  if (!Number.isFinite(args.intervalMinutes) || args.intervalMinutes <= 0) {
    throw new Error("--interval must be a positive number of minutes.");
  }
  return args;
}

/** Paths the watcher should not treat as user code. */
export function ignoreWatchPath(filename) {
  if (!filename) return true;
  const path = filename.replaceAll("\\", "/");
  if (path === ".git" || path.startsWith(".git/") || path.includes("/.git/")) return true;
  if (path === COMMIT_FILE || path.endsWith(`/${COMMIT_FILE}`)) return true;
  return false;
}

/**
 * `git fetch` then a fast-forward pull. No credential flags: Git uses the
 * SSH key or helper the user already configured.
 */
export function syncArgv(folder) {
  return [
    ["-C", folder, "fetch", "--prune"],
    ["-C", folder, "pull", "--ff-only"],
  ];
}

export function logArgv(folder) {
  return [
    "-C",
    folder,
    "log",
    "-n",
    String(COMMIT_LOG_LIMIT),
    "--date=short",
    "--pretty=format:COMMIT %h %ad%n%s%n%n%b%n---",
    "--name-only",
  ];
}

/** Turn `git log` text into one markdown file the existing indexer can read. */
export function commitLogToMarkdown(repoName, logText) {
  const body = logText.trim();
  const commits = body ? body.split(/^COMMIT /m).filter(Boolean) : [];
  const sections = commits.map((block) => {
    const [head, ...rest] = block.split("\n");
    const [sha, date] = head.trim().split(/\s+/, 2);
    return `## ${sha ?? ""} ${date ?? ""}\n\n${rest.join("\n").trim()}`;
  });
  return [
    "# Commit messages",
    "",
    `Local history for ${repoName}. MeetHint indexes this file. It does not run git or use credentials.`,
    "",
    sections.join("\n\n") || "No commits were read.",
    "",
  ].join("\n");
}
