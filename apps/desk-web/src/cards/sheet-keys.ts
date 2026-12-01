// Where the phone keeps each session's sheet in the browser's storage (the question sheet's C6.3,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q6, V23, V23a), and the two removals that judge keys by
// their place alone: `forgetSheets` (Forget, and a browser whose pairing is another member's) and `sweepSheets` (the
// device's start); and which pairings no tab writes under any more (`revokeSheets`, published to every tab). Apart from
// sheet-memory.ts, which reads and writes the entries, so the device's start and its Forget load nothing of the sheet's
// components. Every key is `desk.sheet.<member>.<device>.<machine>.<session>.…`.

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
 * Why a pairing's sheet writes are refused: `forget`, it was forgotten (Forget, in any tab: never written under again);
 * `foreign`, another member signed in to this browser (lifted when its own member's start loads it again, `restoreSheets`).
 */
export type SheetRevoke = 'forget' | 'foreign';

/**
 * Where the pairings whose sheet writes are refused are published to every tab of the origin: `{ [<member>.<device>]:
 * SheetRevoke }`, the latest last. Outside `desk.sheet.`, so the removals below leave it. A tab hears it change by the
 * `storage` event (`onSheetsRevoked`) and reads it before each write (`scopeLive`), so a Forget in one tab stops the
 * other tabs' sheets, a Send's late receipt in them included.
 */
export const SHEET_REVOKED_KEY = 'desk.sheet-revoked';
/** The pairings published at most: a pairing forgotten longer ago than this many is not open in any tab. */
const REVOKED_MAX = 32;
/** Told in this tab when it publishes (the `storage` event tells only the others). */
const REVOKED_EVENT = 'desk-sheet-revoked';

/** This window's own word, for a store that cannot be written (full) or a suite with none. */
const revoked = new Map<string, SheetRevoke>();

const pairingOf = (member: string, device: string) => `${member}.${device}`;

function published(store: Storage | null): Record<string, SheetRevoke> {
  if (store === null) return {};
  try {
    const value: unknown = JSON.parse(store.getItem(SHEET_REVOKED_KEY) ?? '{}');
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, SheetRevoke>) : {};
  } catch {
    return {};
  }
}

/** Whether the store took it (a full store refuses it: the caller frees space and asks again, or says it failed). */
function publish(store: Storage, next: Record<string, SheetRevoke>): boolean {
  try {
    store.setItem(SHEET_REVOKED_KEY, JSON.stringify(Object.fromEntries(Object.entries(next).slice(-REVOKED_MAX))));
    return true;
  } catch {
    return false;
  }
}

const told = () => globalThis.dispatchEvent?.(new Event(REVOKED_EVENT));

/**
 * A pairing's sheet writes refused from now on, in this tab and every other: called before its keys are removed, so a
 * Send in flight anywhere (its digests, its passkey, its answer awaited) recreates nothing. A forgotten pairing stays so.
 * Whether the other tabs were told: false where the store refused the word (full). This tab refuses the writes either
 * way; the caller asks again once it freed space (Forget, after the sheet keys are removed) and fails if it still cannot.
 */
export function revokeSheets(member: string, device: string, why: SheetRevoke = 'forget', storage?: Storage | null): boolean {
  const pairing = pairingOf(member, device);
  if (revoked.get(pairing) !== 'forget') revoked.set(pairing, why);
  const store = storageOf(storage);
  let shared = true;
  if (store !== null) {
    const held = published(store);
    if (held[pairing] !== 'forget') {
      delete held[pairing];
      shared = publish(store, { ...held, [pairing]: why });
    }
  }
  told();
  return shared;
}

/**
 * A pairing its own member's start loaded again (another member's sign-in had revoked it, V23a): its writes are taken
 * again, in every tab. A forgotten pairing is never loaded again (the next one has a new device id), and stays refused.
 */
export function restoreSheets(member: string, device: string, storage?: Storage | null): void {
  const pairing = pairingOf(member, device);
  if (revoked.get(pairing) === 'foreign') revoked.delete(pairing);
  const store = storageOf(storage);
  const held = published(store);
  if (store !== null && held[pairing] === 'foreign') {
    delete held[pairing];
    publish(store, held);
    told();
  }
}

/** Whether `scope`'s pairing may still be written under: refused neither in this window nor, as published, in another. */
export const scopeLive = (scope: Pick<SheetScope, 'member' | 'device'>, storage?: Storage | null): boolean => {
  const pairing = pairingOf(scope.member, scope.device);
  return !revoked.has(pairing) && !(pairing in published(storageOf(storage)));
};

/** Calls `listener` whenever the refused pairings may have changed, in this tab or (the storage event) in another. */
export function onSheetsRevoked(listener: () => void): () => void {
  const there = (event: Event) => {
    const key = (event as StorageEvent).key;
    if (key === null || key === SHEET_REVOKED_KEY) listener();
  };
  globalThis.addEventListener?.(REVOKED_EVENT, listener);
  globalThis.addEventListener?.('storage', there);
  return () => {
    globalThis.removeEventListener?.(REVOKED_EVENT, listener);
    globalThis.removeEventListener?.('storage', there);
  };
}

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
