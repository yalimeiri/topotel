import { useCallback, useSyncExternalStore } from "react";

export type HistoryMode = "plan" | "place" | "parcel" | "cell";

export interface SearchHistoryEntry {
  term: string;
  label?: string;
  timestamp: number;
}

const MAX_ENTRIES = 20;
const KEY_PREFIX = "topotel_history_";

const storageKey = (mode: HistoryMode) => `${KEY_PREFIX}${mode}`;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function readEntries(mode: HistoryMode): SearchHistoryEntry[] {
  try {
    const raw = sessionStorage.getItem(storageKey(mode));
    return raw ? (JSON.parse(raw) as SearchHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function writeEntries(mode: HistoryMode, entries: SearchHistoryEntry[]) {
  sessionStorage.setItem(storageKey(mode), JSON.stringify(entries));
  notify();
}

let snapshotCache: Record<string, SearchHistoryEntry[]> = {};

function getSnapshot(): Record<string, SearchHistoryEntry[]> {
  return snapshotCache;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function refreshMode(mode: HistoryMode) {
  const entries = readEntries(mode);
  snapshotCache = { ...snapshotCache, [mode]: entries };
}

for (const m of ["plan", "place", "parcel", "cell"] as HistoryMode[]) {
  refreshMode(m);
}

function addEntry(mode: HistoryMode, term: string, label?: string) {
  const trimmed = term.trim();
  if (!trimmed) return;
  let entries = readEntries(mode);
  entries = entries.filter((e) => e.term !== trimmed);
  entries.unshift({ term: trimmed, label, timestamp: Date.now() });
  if (entries.length > MAX_ENTRIES) entries = entries.slice(0, MAX_ENTRIES);
  writeEntries(mode, entries);
  refreshMode(mode);
}

function removeEntry(mode: HistoryMode, term: string) {
  const entries = readEntries(mode).filter((e) => e.term !== term);
  writeEntries(mode, entries);
  refreshMode(mode);
}

export function useSearchHistory() {
  const store = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const getEntries = useCallback(
    (mode: HistoryMode): SearchHistoryEntry[] => store[mode] ?? [],
    [store],
  );

  const filterEntries = useCallback(
    (mode: HistoryMode, query: string): SearchHistoryEntry[] => {
      const entries = store[mode] ?? [];
      const q = query.trim().toLowerCase();
      if (!q) return entries;
      return entries.filter((e) => {
        const matchTerm = e.term.toLowerCase().startsWith(q);
        const matchLabel = e.label?.toLowerCase().startsWith(q);
        return matchTerm || matchLabel;
      });
    },
    [store],
  );

  return { addEntry, removeEntry, getEntries, filterEntries };
}
