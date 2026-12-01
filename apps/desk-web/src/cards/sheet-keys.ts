// Where the phone keeps each session's sheet in the browser's storage (the question sheet's C6.3,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q6, V23, V23a), and the two removals that judge keys by
// their place alone: `forgetSheets` (Forget, and a browser whose pairing is another member's) and `sweepSheets` (the
// device's start). Apart from sheet-memory.ts, which reads and writes the entries, so the device's start and its Forget
// load nothing of the sheet's components. Every key is `desk.sheet.<member>.<device>.<machine>.<session>.…`.

export const SHEET_STORAGE_PREFIX = 'desk.sheet.';
/** An entry untouched this long goes at the next start (the local page's rule). */
export const SHEET_SWEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** Whose sheet, on which pairing, machine and engine session. */
export type SheetScope = { member: string; device: string; machine: string; session: string };

export const scopePrefix = (scope: SheetScope): string => `${SHEET_STORAGE_PREFIX}${scope.member}.${scope.device}.${scope.machine}.${scope.session}.`;

/** The storage given, else the browser's; null where there is none (a suite under Node). */
export const storageOf = (storage?: Storage | null): Storage | null => storage ?? (typeof localStorage === 'undefined' ? null : localStorage);

export function keysOf(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null) keys.push(key);
  }
  return keys;
}

/** An entry's value, where it is one this code wrote: `{v: 1, touchedAt, …}`. */
export function parsed(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const entry = value as Record<string, unknown>;
    return entry.v === 1 && typeof entry.touchedAt === 'number' ? entry : null;
  } catch {
    return null;
  }
}

/**
 * The pairings whose sheet keys were forgotten in this window (`<member>.<device>`), at Forget or when another member
 * signed in: no write under them is made again, so a Send in flight then (its digests, its passkey, its answer awaited)
 * recreates nothing (`scopeLive`).
 */
const revoked = new Set<string>();

/** A pairing forgotten: every write under it from now on is refused. Called before its keys are removed. */
export function revokeSheets(member: string, device: string): void {
  revoked.add(`${member}.${device}`);
}

/**
 * A pairing its own member's start loaded again (another member's sign-in had revoked it in this tab, V23a): its writes
 * are taken again. A forgotten pairing is never loaded again (the next one has a new device id).
 */
export function restoreSheets(member: string, device: string): void {
  revoked.delete(`${member}.${device}`);
}

/** Whether `scope`'s pairing may still be written under (it was not forgotten in this window). */
export const scopeLive = (scope: Pick<SheetScope, 'member' | 'device'>): boolean => !revoked.has(`${scope.member}.${scope.device}`);

/** Forget, or a browser whose pairing is another member's: every sheet key of every member and pairing goes. */
export function forgetSheets(storage?: Storage | null): void {
  const store = storageOf(storage);
  if (store === null) return;
  for (const key of keysOf(store)) if (key.startsWith(SHEET_STORAGE_PREFIX)) store.removeItem(key);
}

/** At the device's start: every key of another member or another pairing goes, and every one untouched for 30 days. */
export function sweepSheets(member: string, device: string, { storage, now = Date.now() }: { storage?: Storage | null; now?: number } = {}): void {
  const store = storageOf(storage);
  if (store === null) return;
  const mine = `${SHEET_STORAGE_PREFIX}${member}.${device}.`;
  for (const key of keysOf(store)) {
    if (!key.startsWith(SHEET_STORAGE_PREFIX)) continue;
    const touched = parsed(store.getItem(key))?.touchedAt as number | undefined;
    if (!key.startsWith(mine) || touched === undefined || touched < now - SHEET_SWEEP_MS) store.removeItem(key);
  }
}
