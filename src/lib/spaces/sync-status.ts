import { useEffect, useState } from "react";

/** What the home screen says about the account catalog fetch. */
export type SpaceSyncPhase = "idle" | "syncing" | "synced" | "error";

type Listener = (phase: SpaceSyncPhase) => void;

let phase: SpaceSyncPhase = "idle";
let generation = 0;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<Listener>();

function emit(next: SpaceSyncPhase) {
  phase = next;
  for (const listener of listeners) listener(next);
}

function clearHide() {
  if (hideTimer == null) return;
  clearTimeout(hideTimer);
  hideTimer = null;
}

/** Begin a fetch. Returns a token so a slower, older fetch cannot overwrite a newer one. */
export function startSpaceSync(): number {
  clearHide();
  generation += 1;
  emit("syncing");
  return generation;
}

/** Record the outcome of the fetch that `startSpaceSync` began. */
export function settleSpaceSync(token: number, next: "synced" | "error" | "idle") {
  if (token !== generation) return;
  emit(next);
  if (next !== "synced") return;
  hideTimer = setTimeout(() => {
    if (token === generation && phase === "synced") emit("idle");
  }, 2500);
}

export function subscribeSpaceSync(listener: Listener): () => void {
  listeners.add(listener);
  listener(phase);
  return () => {
    listeners.delete(listener);
  };
}

export function useSpaceSyncPhase(): SpaceSyncPhase {
  const [value, setValue] = useState<SpaceSyncPhase>(phase);
  useEffect(() => subscribeSpaceSync(setValue), []);
  return value;
}

/**
 * Ids returned by the last successful account fetch.
 * Null means that fetch has not succeeded for the current sign-in.
 */
let remoteIds: ReadonlySet<string> | null = null;
type CatalogListener = (ids: ReadonlySet<string> | null) => void;
const catalogListeners = new Set<CatalogListener>();

function emitCatalog() {
  for (const listener of catalogListeners) listener(remoteIds);
}

export function clearAccountSpaces(): void {
  remoteIds = null;
  emitCatalog();
}

export function rememberAccountSpaces(ids: Iterable<string>): void {
  remoteIds = new Set(ids);
  emitCatalog();
}

export function rememberPublishedSpace(id: string): void {
  const next = new Set(remoteIds ?? []);
  next.add(id);
  remoteIds = next;
  emitCatalog();
}

export function useAccountSpaceIds(): ReadonlySet<string> | null {
  const [value, setValue] = useState<ReadonlySet<string> | null>(remoteIds);
  useEffect(() => {
    catalogListeners.add(setValue);
    setValue(remoteIds);
    return () => {
      catalogListeners.delete(setValue);
    };
  }, []);
  return value;
}
