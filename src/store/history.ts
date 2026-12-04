import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';

export interface Snapshot {
  id: string;
  at: number;
  content: string;
  words: number;
}

const LIMIT = 30;
const keyFor = (sectionId: string) => `perchreedsy:history:${sectionId}`;

export async function loadHistory(sectionId: string): Promise<Snapshot[]> {
  try {
    const raw = await idbGet<Snapshot[]>(keyFor(sectionId));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/** Records a version, skipping writes that would duplicate the newest one. */
export async function pushSnapshot(sectionId: string, content: string, words: number): Promise<void> {
  if (!content) return;
  try {
    const existing = await loadHistory(sectionId);
    if (existing[0]?.content === content) return;
    const next: Snapshot[] = [
      { id: Math.random().toString(36).slice(2, 11), at: Date.now(), content, words },
      ...existing,
    ].slice(0, LIMIT);
    await idbSet(keyFor(sectionId), next);
  } catch {
    // History is a convenience; never let it break editing.
  }
}

export async function clearHistory(sectionId: string): Promise<void> {
  try {
    await idbDel(keyFor(sectionId));
  } catch {
    // ignore
  }
}
