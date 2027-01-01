/**
 * What a reloaded online page needs to get its player back into a match with one
 * press. Give it the tab's `sessionStorage` only: the room code must not
 * outlive the tab, and it never goes into the address or a log.
 */
export type ResumeHint = {
  readonly server: string;
  /** Empty on a server without a room code. */
  readonly roomCode: string;
  /** Empty when the server picks the slot. */
  readonly slot: string;
};

type Store = () => Storage;

export function saveResumeHint(store: Store, key: string, hint: ResumeHint): void {
  try { store().setItem(key, JSON.stringify(hint)); } catch { /* Storage is optional. */ }
}

export function clearResumeHint(store: Store, key: string): void {
  try { store().removeItem(key); } catch { /* Storage is optional. */ }
}

export function loadResumeHint(store: Store, key: string): ResumeHint | null {
  try {
    const stored = JSON.parse(store().getItem(key) ?? 'null') as Partial<ResumeHint> | null;
    const { server, roomCode, slot } = stored ?? {};
    return typeof server === 'string' && typeof roomCode === 'string' && typeof slot === 'string'
      ? { server, roomCode, slot } : null;
  } catch {
    return null;
  }
}
