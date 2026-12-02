import type { Hit } from "../repo/types.ts";
import { consideredSources, type LoadedMaterial } from "./considered.ts";
import { asksAboutWholeApp, isProjectOverviewQuery } from "./question.ts";
import { isSource, isSourcePath } from "./query-symbols.ts";
import type { CodeOnly } from "./silence.ts";

/**
 * Whether everything a silent search had to read is source code, counted from
 * the hits and the loaded material. Null when that cannot be said truthfully.
 *
 * With hits, "the closest files" are the ones a silent Card lists as its top
 * hits (`consideredSources`), so the sentence and the list under it are about
 * the same files. Every one of them has to be source code, and so does every
 * hit ranked among them: a commit message or a document that outranks a code
 * file is something other than code that was read.
 *
 * With no hits there are no closest files, and the only thing that can be said
 * is about what is loaded: every loaded file is source code, and no document
 * is loaded beside them. One README among them and nothing is claimed.
 *
 * This only counts files by what kind of file they are. It never reads what
 * the code does.
 */
export function codeOnlyOf(hits: readonly Hit[], loaded: LoadedMaterial): CodeOnly | null {
  if (hits.length === 0) {
    const pack = loaded.material?.pack ?? loaded.pack;
    if (!pack || pack.files.length === 0) return null;
    if (loaded.material?.sources.some((source) => source.sourceType === "pdf")) return null;
    if (!pack.files.every((file) => isSourcePath(file.path))) return null;
    return { scope: "loaded", files: pack.files.length };
  }

  const listed = consideredSources(hits, [], loaded);
  if (listed.length === 0) return null;
  if (!listed.every((source) => source.kind === "file" && isSourcePath(source.path))) return null;

  const pending = new Set(listed.map((source) => source.path));
  for (const hit of hits) {
    if (!isSource(hit)) return null;
    pending.delete(hit.path);
    if (pending.size === 0) break;
  }
  return { scope: "closest", files: listed.length };
}

/**
 * Words that ask what a project is for, on top of the ones that ask what it
 * is: "what is the purpose of this code?", "who is this for?", "why does this
 * repo exist?". Kept here, and out of the list `asksAboutWholeApp` reads by
 * default, because that list also decides when retrieval prefers the README.
 * This one only decides how a silence is worded.
 */
const PURPOSE_WORDS = ["purpose", "goal", "point", "who", "why", "exist", "exists", "use", "used", "uses", "meant"];

/**
 * True for a question about the project as a whole: "what is this project
 * about?", "what does this API do?", "give me an overview of the codebase".
 * `names` are extra words that mean the project itself, such as its name.
 */
export function asksAboutWholeProject(query: string, names: string[] = []): boolean {
  return isProjectOverviewQuery(query, names) || asksAboutWholeApp(query, [...names, ...PURPOSE_WORDS]);
}
