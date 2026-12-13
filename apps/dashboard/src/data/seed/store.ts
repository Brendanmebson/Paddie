// Edits made in the demo are kept in this browser only.
import type { CollectionName, Project } from "../types";

export type Saved = {
  projects: Project[];
  patches: Record<string, Partial<Project>>;
  wiped: string[];
  upserts: Partial<Record<CollectionName, { id: string }[]>>;
  removed: string[];
};

const KEY = "paddie.demo.v1";
const empty = (): Saved => ({ projects: [], patches: {}, wiped: [], upserts: {}, removed: [] });
let memory: Saved | null = null;

export function readSaved(): Saved {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    memory = raw ? { ...empty(), ...(JSON.parse(raw) as Saved) } : empty();
  } catch {
    memory = empty();
  }
  return memory;
}

export function writeSaved(change: (saved: Saved) => void) {
  const saved = readSaved();
  change(saved);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Storage can be unavailable or full; the change still applies until reload.
  }
}
