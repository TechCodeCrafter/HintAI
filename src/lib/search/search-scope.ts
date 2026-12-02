import { currentWorkspaceId, defaultWorkspaceId, requireWorkspaceId } from "../auth/workspace.ts";
import type { SpaceRecord } from "../context/space-types.ts";
import type { StoredSource } from "../context/types.ts";
import { isPdfSource, isTextSource } from "../context/types.ts";
import type { Hit, IndexedChunk, RepoPack } from "../repo/types.ts";
import { expandRetrievalQuery } from "./spoken.ts";
import { overviewTiers, retrieveHits, retrieveHitsOptionsForPack } from "./retrieve.ts";
import type { RetrievalScope } from "./retrieval-scope.ts";
import type { VectorStore } from "./vector-store.ts";

export type SpaceSearchState = {
  activeSpaceId: string | null;
  activeContextId: string | null;
  memberContextIds: string[];
  authorizedSourceIds: string[];
};

/** Collect stable ingest-unit ids from persisted sources. */
export function authorizedSourceIdsFrom(sources: StoredSource[]): string[] {
  const ids = new Set<string>();
  for (const row of sources) {
    if (isTextSource(row) || isPdfSource(row)) {
      ids.add(row.sourceId ?? row.id);
    }
  }
  return [...ids];
}

export function memberContextIdsFromSpace(space: SpaceRecord): string[] {
  return [...new Set(space.memberContextIds.filter(Boolean))];
}

/**
 * Production retrieval boundary for store.search().
 * Filters by workspace, then space members, then authorized source ids.
 */
export function buildSearchRetrievalScope(
  state: SpaceSearchState,
  workspaceId: string = currentWorkspaceId() ?? defaultWorkspaceId(),
): RetrievalScope {
  const spaceId = state.activeSpaceId ?? state.activeContextId;
  if (!spaceId) {
    throw new Error("buildSearchRetrievalScope: no active knowledge space");
  }
  const members =
    state.memberContextIds.length > 0 ? [...new Set(state.memberContextIds)] : [spaceId];
  const primaryContextId = state.activeContextId ?? members[0] ?? spaceId;
  return {
    workspaceId,
    spaceId,
    contextId: primaryContextId,
    contextIds: members,
    sourceIds:
      state.authorizedSourceIds.length > 0
        ? [...new Set(state.authorizedSourceIds)]
        : undefined,
  };
}

/** Defense in depth: space record must belong to the bound workspace. */
export function assertSpaceWorkspace(space: SpaceRecord, workspaceId: string = requireWorkspaceId()): void {
  if (space.workspaceId && space.workspaceId !== workspaceId) {
    throw new Error(
      `Knowledge space ${space.id} belongs to workspace ${space.workspaceId}, not ${workspaceId}`,
    );
  }
}

/** Shared retrieval entry used by store.search() — space-scoped, filter-before-rank. */
/**
 * The words retrieval is run with for a question.
 *
 * A short question is taken for a follow-up and searched together with the
 * question before it ("why three?" after "how are exports retried?"). "What
 * is this project?" is just as short and is not a follow-up: it names its own
 * subject, and searched with another question in front of it, it is no longer
 * recognized as the question the README answers. It is searched as asked.
 */
export function spaceRetrievalQuery(
  query: string,
  previousQuestion: string | null | undefined,
  chunks: readonly IndexedChunk[],
): string {
  if (overviewTiers(query, chunks)) return query.trim();
  return expandRetrievalQuery(query, previousQuestion);
}

export async function runSpaceScopedRetrieval(input: {
  query: string;
  previousQuestion?: string | null;
  chunks: IndexedChunk[];
  pack: Pick<RepoPack, "excludePatterns">;
  spaceState: SpaceSearchState;
  workspaceId?: string;
  vectorStore?: VectorStore | null;
  limit?: number;
  hybrid?: boolean;
  /** False ranks on words and structure only: no vector is read, the question is not embedded. */
  semantic?: boolean;
  /** Recent-commit recency by chunk path, when the space's folders had history. */
  recency?: ReadonlyMap<string, number>;
}): Promise<Hit[]> {
  const workspaceId = input.workspaceId ?? currentWorkspaceId() ?? defaultWorkspaceId();
  const scope = buildSearchRetrievalScope(input.spaceState, workspaceId);
  return retrieveHits(
    spaceRetrievalQuery(input.query, input.previousQuestion, input.chunks),
    input.chunks,
    {
      ...retrieveHitsOptionsForPack(input.pack, scope, {
        limit: input.limit ?? 6,
        vectorStore: input.vectorStore,
        recency: input.recency,
      }),
      hybrid: input.hybrid,
      semantic: input.semantic,
    },
  );
}
