import { create } from 'zustand';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

interface SaveStatusStore {
  status: SaveStatus;
  lastSavedAt: number | null;
  mark: (status: SaveStatus) => void;
}

/**
 * Kept in its own store, deliberately NOT persisted. The book store writes to
 * IndexedDB on every state change, so recording save status inside it would
 * trigger another write on every save and loop forever.
 */
export const useSaveStatus = create<SaveStatusStore>((set) => ({
  status: 'idle',
  lastSavedAt: null,
  mark: (status) =>
    set(status === 'saved' ? { status, lastSavedAt: Date.now() } : { status }),
}));
