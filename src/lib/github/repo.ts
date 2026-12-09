import { MATERIAL_EXTENSIONS } from "../material-upload.ts";
import { shouldSkipDirectory } from "../repo/folder.ts";
import { folderLimits } from "../repo/limits.ts";

const TEXT_BYTES = 150_000;
const PDF_BYTES = 1_000_000;
const API = "https://api.github.com";

const TEXT_EXT = new Set<string>(MATERIAL_EXTENSIONS);
const EXTRA_NAMES = new Set([
  "dockerfile",
  "makefile",
  "license",
  "readme",
  "gemfile",
  "rakefile",
  "procfile",
  "go.mod",
  "go.sum",
  "cargo.toml",
]);

export type GithubRepoRef = { owner: string; repo: string };

export type GithubAccess = {
  ok: boolean;
  message: string;
  fullName?: string;
  isPrivate?: boolean;
  defaultBranch?: string;
};

export type GithubImport = {
  files: File[];
  skipped: number;
  truncated: boolean;
  message: string;
};

type TreeEntry = { path?: string; type?: string; sha?: string; size?: number };

/** `owner/repo` or a github.com URL. A token is never a valid repository name. */
export function parseGithubRepo(input: string): GithubRepoRef | null {
  const trimmed = input.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  const url = trimmed.match(/github\.com[/:]([^/\s]+)\/([^/\s#?]+)/i);
  const short = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  const owner = url?.[1] ?? short?.[1];
  const repo = url?.[2] ?? short?.[2];
  if (!owner || !repo) return null;
  if (owner.startsWith(".") || repo.startsWith(".")) return null;
  return { owner, repo };
}

function headers(token: string): HeadersInit {
  const next: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const trimmed = token.trim();
  if (trimmed) next.Authorization = `Bearer ${trimmed}`;
  return next;
}

function failureMessage(status: number, rateLimited: boolean): string {
  if (status === 401) return "GitHub rejected that token.";
  if (rateLimited) return "GitHub rate limit reached. Add a token and try again.";
  if (status === 404) return "Repository not found. A private repository needs a token that can read it.";
  if (status === 403) return "GitHub refused this request.";
  return "GitHub could not open that repository.";
}

async function githubGet(path: string, token: string): Promise<Response> {
  return fetch(`${API}${path}`, { headers: headers(token) });
}

export async function testGithubAccess(input: string, token: string): Promise<GithubAccess> {
  const parsed = parseGithubRepo(input);
  if (!parsed) return { ok: false, message: "Use owner/repo, or a github.com repository URL." };
  let response: Response;
  try {
    response = await githubGet(`/repos/${parsed.owner}/${parsed.repo}`, token);
  } catch {
    return { ok: false, message: "Could not reach GitHub." };
  }
  if (!response.ok) {
    return { ok: false, message: failureMessage(response.status, response.headers.get("x-ratelimit-remaining") === "0") };
  }
  const body = (await response.json()) as { full_name?: string; private?: boolean; default_branch?: string };
  const isPrivate = Boolean(body.private);
  return {
    ok: true,
    fullName: body.full_name ?? `${parsed.owner}/${parsed.repo}`,
    isPrivate,
    defaultBranch: body.default_branch ?? "HEAD",
    message: isPrivate
      ? "Private repository. Access confirmed. The token is used for this import and is not saved."
      : token.trim()
        ? "Public repository. Access confirmed. The token is used for this import and is not saved."
        : "Public repository. Access confirmed. A token is only required for a private repository.",
  };
}

function wanted(path: string, size: number): "text" | "pdf" | null {
  if (!path || shouldSkipDirectory(path)) return null;
  const base = path.split("/").pop()?.toLowerCase() ?? "";
  if (base.endsWith(".pdf")) return size <= PDF_BYTES ? "pdf" : null;
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1) : "";
  const text = TEXT_EXT.has(ext) || EXTRA_NAMES.has(base);
  if (!text || size > TEXT_BYTES) return null;
  return "text";
}

function fileFromBytes(repo: string, path: string, bytes: Uint8Array, pdf: boolean): File {
  const name = path.split("/").pop() || path;
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const file = new File([buffer], name, { type: pdf ? "application/pdf" : "text/plain" });
  const relative = `${repo}/${path}`;
  try {
    Object.defineProperty(file, "webkitRelativePath", { value: relative, configurable: true });
    return file;
  } catch {
    const copy = new File([buffer], name, { type: file.type });
    Object.defineProperty(copy, "webkitRelativePath", { value: relative, configurable: true });
    return copy;
  }
}

function decodeBase64(content: string): Uint8Array {
  const binary = atob(content.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function mapPool<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>, onDone: () => void): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await run(items[index]!);
      onDone();
    }
  }
  const workers = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

/**
 * Read a GitHub repository into the same file list a local folder produces.
 * The token is sent only to api.github.com and is not written anywhere.
 */
export async function importGithubRepo(
  input: string,
  token: string,
  onProgress?: (done: number, total: number) => void,
): Promise<GithubImport> {
  const access = await testGithubAccess(input, token);
  if (!access.ok || !access.defaultBranch) return { files: [], skipped: 0, truncated: false, message: access.message };
  const parsed = parseGithubRepo(input)!;
  let treeResponse: Response;
  try {
    treeResponse = await githubGet(
      `/repos/${parsed.owner}/${parsed.repo}/git/trees/${encodeURIComponent(access.defaultBranch)}?recursive=1`,
      token,
    );
  } catch {
    return { files: [], skipped: 0, truncated: false, message: "Could not reach GitHub." };
  }
  if (!treeResponse.ok) {
    return {
      files: [],
      skipped: 0,
      truncated: false,
      message: failureMessage(treeResponse.status, treeResponse.headers.get("x-ratelimit-remaining") === "0"),
    };
  }
  const tree = (await treeResponse.json()) as { tree?: TreeEntry[]; truncated?: boolean };
  const limits = folderLimits();
  const candidates: { path: string; sha: string; pdf: boolean }[] = [];
  let skipped = 0;
  for (const entry of tree.tree ?? []) {
    if (entry.type !== "blob" || !entry.path || !entry.sha) continue;
    const kind = wanted(entry.path, entry.size ?? 0);
    if (!kind) {
      skipped += 1;
      continue;
    }
    if (candidates.length >= limits.maxFiles) {
      skipped += 1;
      continue;
    }
    candidates.push({ path: entry.path, sha: entry.sha, pdf: kind === "pdf" });
  }
  let stopped = "";
  let completed = 0;
  const loaded = await mapPool(
    candidates,
    6,
    async (entry) => {
      if (stopped) return null;
      let response: Response;
      try {
        response = await githubGet(`/repos/${parsed.owner}/${parsed.repo}/git/blobs/${entry.sha}`, token);
      } catch {
        stopped = "Could not reach GitHub.";
        return null;
      }
      if (!response.ok) {
        if (response.status === 403 || response.status === 401) {
          stopped = failureMessage(response.status, response.headers.get("x-ratelimit-remaining") === "0");
        }
        return null;
      }
      const body = (await response.json()) as { content?: string; encoding?: string };
      if (body.encoding !== "base64" || !body.content) return null;
      try {
        return fileFromBytes(parsed.repo, entry.path, decodeBase64(body.content), entry.pdf);
      } catch {
        return null;
      }
    },
    () => {
      completed += 1;
      onProgress?.(completed, candidates.length);
    },
  );
  const files = loaded.filter((file): file is File => file instanceof File);
  if (files.length === 0) {
    return { files: [], skipped, truncated: Boolean(tree.truncated), message: stopped || "No indexable files were found in that repository." };
  }
  const truncated = Boolean(tree.truncated) || candidates.length >= limits.maxFiles;
  const message = stopped
    ? `${stopped} ${files.length.toLocaleString("en-US")} files were read before it stopped.`
    : `${files.length.toLocaleString("en-US")} files from ${access.fullName} are ready to index.`;
  return { files, skipped, truncated: truncated && skipped > 0, message };
}
