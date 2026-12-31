// The words the owner has not sent yet, kept by this browser so they survive a reload (docs/doperpowers/specs/2026-12-31-
// hosted-page-whole-design.md, section 3): an answer's draft, a comment's, a reply's. Nothing else of what the page shows
// is kept: the copy of what the Macs sent stays in memory. Each draft is an entry of its own under who wrote it, so two
// tabs lose nothing of each other's, and another identity never reads one: a sign-out drops them all, and a start or a
// loss that finds another identity drops every one that is not theirs, as a sign-in refused to a removed browser does (fleet.ts). A session that merely ended keeps them,
// for the owner who signs in again. One untouched for thirty days goes. A browser that keeps nothing loses them at a reload.
const PREFIX = 'fleet.draft:';
const ERA = 'fleet.drafts-dropped'; // the last dropping, and whose it left: a tab still open from before it writes nothing more
const KEPT_MS = 30 * 86_400_000;

export type DraftSort = 'answer' | 'comment' | 'reply';

/** One identity's drafts, as the places keep them. */
export interface DraftStore {
  /** Those kept of a sort, by what each is a draft for; `read` answers null for one this build cannot take. */
  kept<T extends object>(sort: DraftSort, read: (value: unknown) => T | null): Map<string, T>;
  /** Keeps a draft, or lets it go: null. */
  keep(sort: DraftSort, id: string, value: object | null): void;
}

export interface Drafts {
  of(owner: string): DraftStore;
  /** Drops every draft but `owner`'s; with none given, every one. */
  drop(owner?: string): void;
}

const keyOf = (owner: string, sort: DraftSort, id: string): string => PREFIX + JSON.stringify([owner, sort, id]);
function readKey(key: string): { owner: string; sort: string; id: string } | null {
  try {
    const [owner, sort, id] = JSON.parse(key.slice(PREFIX.length)) as unknown[];
    return typeof owner === 'string' && typeof sort === 'string' && typeof id === 'string' ? { owner, sort, id } : null;
  } catch {
    return null;
  }
}

/** Over the browser's `localStorage`, or a suite's. Any call may throw (a private window, a full store): the draft is then this tab's alone. */
export function browserDrafts(storage: () => Storage = () => localStorage, now: () => number = Date.now): Drafts {
  const attempt = <T>(act: (store: Storage) => T, none: T): T => {
    try {
      return act(storage());
    } catch {
      return none;
    }
  };
  const keys = (store: Storage): string[] => Array.from({ length: store.length }, (_, i) => store.key(i) ?? '').filter((key) => key.startsWith(PREFIX));
  const eraNow = () => attempt((store) => store.getItem(ERA), null);
  return {
    of: (owner) => {
      const era = eraNow();
      return {
        kept<T extends object>(sort: DraftSort, read: (value: unknown) => T | null) {
          return attempt((store) => {
            const found = new Map<string, T>();
            for (const key of keys(store)) {
              const at = readKey(key);
              if (at !== null && (at.owner !== owner || at.sort !== sort)) continue;
              const entry = parsed(store.getItem(key));
              const value = at === null || entry === null || now() - entry.at > KEPT_MS ? null : read(entry.value);
              if (value === null) store.removeItem(key);
              else found.set(at!.id, value);
            }
            return found;
          }, new Map<string, T>());
        },
        keep: (sort, id, value) =>
          attempt((store) => (eraNow() !== era ? undefined : value === null ? store.removeItem(keyOf(owner, sort, id)) : store.setItem(keyOf(owner, sort, id), JSON.stringify({ at: now(), value }))), undefined),
      };
    },
    drop: (owner) =>
      attempt((store) => {
        for (const key of keys(store)) if (owner === undefined || readKey(key)?.owner !== owner) store.removeItem(key);
        const era = `/${owner ?? ''}`;
        if (owner === undefined || store.getItem(ERA)?.endsWith(era) !== true) store.setItem(ERA, crypto.randomUUID() + era);
      }, undefined),
  };
}

function parsed(text: string | null): { at: number; value: unknown } | null {
  try {
    const entry = JSON.parse(text ?? 'null') as { at?: unknown; value?: unknown } | null;
    return typeof entry?.at === 'number' ? { at: entry.at, value: entry.value } : null;
  } catch {
    return null;
  }
}
