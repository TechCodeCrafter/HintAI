export const SPACE_SCHEMA_VERSION = 1;

/** Per-space settings that control behavior. */
export type SpaceSettings = {
  /** Include activity log notes in search retrieval. Default: true (ON). */
  includeNotesInSearch: boolean;
};

export const DEFAULT_SPACE_SETTINGS: SpaceSettings = {
  includeNotesInSearch: true,
};

/**
 * Knowledge Space — grouped contexts/sources searched together in a live session.
 * Legacy: space.id often equals the sole member context.id (1:1 migration).
 */
export type SpaceRecord = {
  id: string;
  workspaceId?: string;
  name: string;
  /** Authorized member contexts — retrieval union is scoped to these ids. */
  memberContextIds: string[];
  /** Default context for UI routes and exclude-pattern source. */
  primaryContextId: string;
  /** Per-space settings. Defaults apply when absent. */
  settings?: Partial<SpaceSettings>;
  createdAt: number;
  updatedAt: number;
  schemaVersion: number;
};

/** Get effective space settings with defaults applied. */
export function getSpaceSettings(space: SpaceRecord): SpaceSettings {
  return {
    ...DEFAULT_SPACE_SETTINGS,
    ...space.settings,
  };
}

export class SpaceNotFoundError extends Error {
  constructor(id: string) {
    super(`Knowledge space ${id} was not found`);
    this.name = "SpaceNotFoundError";
  }
}
