// The Files store (C8c execution document, Repository map `files/store.ts`; M2's decisions): `files.list` answers by
// session and directory, and the ref-counted `files.watch` holds behind them, kept current by `files.changed`. The
// Files tool watches the directories it has expanded and the viewer its file's directory, through the same counts, so
// main holds one watch per directory whatever the number of holders here. A release waits WATCH_GRACE_MS before it
// unwatches, so a quick collapse and re-expand does not churn main's watcher.
//
// FSEvents replays and restarts around an install (M1 Surprises): a listing asked for while its directory's watch is
// installing is issued once the watch has answered, and a listing held when a watch (re-)installs is issued again
// then, so a change made in the restart window is not missed.
//
// RW9 F1: a chat's files are where its place is (../../../ipc/place.ts): a session's, or a folder's on another machine
// before the chat starts. A listing or a watch goes to the place taken as it is asked, and a watch is given back there;
// when the chat's place changes, nothing drawn of the old one stays (`placeMoved`).
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, CommandResult, IpcError, MawsBridge } from '@shared/ipc/schema';
import type { FilesChanged } from '@shared/ipc/schema/files';
import { WATCH_GRACE_MS } from '@shared/files/timing';
import type { MachineRef } from '@shared/machine/ref';
import { gauge } from '@shared/perf/counters';
import { ipc } from '../../../ipc/client';
import { readLostLink, whenLinkReturns } from '../../../stores/machines';
import { filesAt, folderIssue, placeOf, type PlaceFiles } from '../../../ipc/place'; // RW9 F1
import { classifyFailure, failureOf } from '../viewer/notice'; // UX wave U6b-4b
import { basename, dirname, sameFile, type Listing } from './tree';

export { WATCH_GRACE_MS };

// perf-under-load M7 (board 951; the spec's Design §6): a hold names its owner, the surface that holds it, and the load
// probe reads the holds by owner (`files.holds.<owner>`), so a panel surface that is not shown is seen to hold nothing. A
// surface that is hidden releases with `keep`: after the grace the watch goes and the listing stays as it was drawn, no
// longer kept current, until the directory is watched again (which lists it again, the old one drawn until the answer);
// a release without `keep`, even after one with it, drops the listing as before when nobody holds the directory.
export interface WatchHold {
  readonly ready: Promise<void>; // settles when the watch has answered (installed or refused); after an `invalidated`, the re-install
  // perf-under-load M7: the folder's watch this hold joined, numbered each time a watch of the folder begins. A holder that
  // finds a number other than the one it gave back missed whatever changed while nobody watched the folder.
  readonly generation: number;
  release(keep?: boolean): void;
}

export interface FilesStore {
  listings: Map<string, Listing>; // by listingKey(appSessionId, path); the roots listing's path is null
  listing(appSessionId: AppSessionId, path: string | null): Listing | undefined;
  list(appSessionId: AppSessionId, path: string | null): void; // (re-)lists; a listing already held stays shown until the answer
  watch(appSessionId: AppSessionId, path: string, owner?: string): WatchHold;
  holders(appSessionId: AppSessionId, path: string): number; // the holds on a directory now (diagnostics and tests)
  onRewatch(listener: (event: FilesChanged) => void): () => void;
  holds(): Record<string, number>; // the holds by owner now (the load probe's gauges)
  applyChanged(event: FilesChanged): void;
  forget(of: (appSessionId: AppSessionId, machine: MachineRef) => boolean): void; // `machine`: where they were read (RW9 F1). RW4: what was read of these sessions goes; a folder drawn or kept is asked again, by whoever draws it
  placeMoved(appSessionId: AppSessionId): void; // RW9 F1: the chat's files are somewhere else now: listed and watched there, by whoever draws them
  again(appSessionId: AppSessionId): void; // the chat's folder is the same one and answers again: watched and listed afresh, what is drawn staying until then
  handOver(from: AppSessionId, to: AppSessionId): void; // RW9 F6: the chat has started as `to`: what it had listed is drawn for the session until its own is read
  reset(): void; // tests: forget every listing and hold without unwatching
}

export const listingKey = (appSessionId: AppSessionId, path: string | null): string => `${appSessionId}\n${path ?? ''}`;

interface Watched {
  appSessionId: AppSessionId;
  path: string;
  count: number;
  grace: ReturnType<typeof setTimeout> | null;
  state: 'installing' | 'installed' | 'failed';
  stopWaiting?: () => void; // a watch lost on its way has no hold in main to invalidate on return
  ready: Promise<void>;
  files: PlaceFiles; // RW9 F1: where its watch was asked, and is given back
  listAfter: boolean; // a listing was asked for while installing
  reinstall: boolean; // invalidated while installing: installed again once the in-flight install answers
  generation: number; // perf-under-load M7: this watch's number (`WatchHold.generation`)
  missed: boolean; // perf-under-load M7: a listing was asked while nobody held the folder (its grace): listed when it is held again
}

// A bridge that throws is a failure with its message, so nothing stays in flight (as the git store does).
async function settled<N extends CommandName>(call: Promise<CommandResult<N>>): Promise<CommandResult<N>> {
  try {
    return await call;
  } catch (error) {
    return { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } };
  }
}

// A refused watch whose words are about the folder itself (another one there, none, or not the session's), not about watching.
const folderGone = (error: IpcError): boolean =>
  folderIssue(error) !== null || ['outside', 'not-found'].includes(classifyFailure(failureOf(error), { machine: null, mine: null, subject: 'folder' }).cause);

export function createFilesStore(client: MawsBridge, options: { graceMs?: number } = {}) {
  const graceMs = options.graceMs ?? WATCH_GRACE_MS;
  const watched = new Map<string, Watched>();
  const rewatched = new Set<(event: FilesChanged) => void>();
  const untrack = (key: string) => {
    watched.get(key)?.stopWaiting?.();
    watched.delete(key);
  };
  const inflight = new Map<string, { again: boolean }>();
  const kept = new Set<string>(); // listings a hidden surface's release kept past their watch, no longer kept current
  // review round 1: by key, the hold handles given back with `keep` and not yet given back plainly. Each hidden surface
  // owns its keep, apart from who holds the watch, so another surface's plain release never drops what it kept.
  const keepers = new Map<string, number>();
  let generations = 0; // the last watch's number, over every folder
  const keeping = (key: string) => (keepers.get(key) ?? 0) > 0;
  const owners = new Map<string, number>(); // holds by owner
  const own = (owner: string, by: number) => {
    if (!owners.has(owner)) gauge(`files.holds.${owner}`, () => owners.get(owner) ?? 0);
    owners.set(owner, (owners.get(owner) ?? 0) + by);
  };
  let generation = 0; // bumped by reset, so answers to a forgotten call land nowhere

  return create<FilesStore>()((set, get) => {
    const put = (key: string, listing: Listing) => set((s) => ({ listings: new Map(s.listings).set(key, listing) }));
    const drop = (key: string) =>
      set((s) => {
        const listings = new Map(s.listings);
        listings.delete(key);
        return { listings };
      });
    // A folder nobody holds any more: a hidden surface's listing stays as it was drawn until it is watched again (or given
    // back plainly); any other is listed afresh on the next expand.
    const letGo = (key: string) => {
      untrack(key);
      inflight.delete(key);
      if (keeping(key)) kept.add(key);
      else drop(key);
    };
    // Asked again: rows that are drawn stay until the answer, which a cut link may keep from coming.
    const askedAgain = (key: string) => {
      const held = get().listings.get(key);
      if (held !== undefined && held.status !== 'ok') put(key, { status: 'loading' });
    };

    const list = (appSessionId: AppSessionId, path: string | null) => {
      const key = listingKey(appSessionId, path);
      const w = watched.get(key);
      // perf-under-load M7, group C fix (board 951): nobody draws a folder in its grace, nor a kept listing, so neither is
      // listed (a watch answering after its holder hid, a change, a new git status). A folder in its grace is listed once
      // when it is held again; a kept listing, when its folder is watched again.
      if (kept.has(key)) return;
      if (w !== undefined && w.count === 0) {
        w.missed = true;
        return;
      }
      if (w?.state === 'installing') {
        w.listAfter = true;
        if (!get().listings.has(key)) put(key, { status: 'loading' });
        return;
      }
      const flying = inflight.get(key);
      if (flying) {
        flying.again = true;
        return;
      }
      if (!get().listings.has(key)) put(key, { status: 'loading' });
      const flight = { again: false };
      inflight.set(key, flight);
      const at = generation;
      const files = filesAt(appSessionId, client);
      void settled<'files.list'>(files.list(path)).then((result) => {
        // The flight is the key's token: a key dropped meanwhile (its watch released after the grace, or invalidated) no
        // longer holds it, and its late answer is not put back.
        if (at !== generation || inflight.get(key) !== flight) return;
        inflight.delete(key);
        const held = get().listings.get(key);
        // a folder whose watch was refused has none to tell it that the link is back
        const now = watched.get(key);
        if (!result.ok && now?.state === 'failed' && now.stopWaiting === undefined && readLostLink(files.place.machine, result.error)) waitForLink(key, now, files.place.machine);
        if (result.ok) put(key, { status: 'ok', value: result.value });
        else if (held?.status === 'ok' && readLostLink(files.place.machine, result.error)) {
          if (path === null) put(key, { ...held, interrupted: true }); // the roots alone have no watch
        } else put(key, { status: 'error', message: result.error.message, failure: failureOf(result.error) });
        if (flight.again) list(appSessionId, path);
      });
    };

    const waitForLink = (key: string, w: Watched, machine: MachineRef) => {
      w.stopWaiting = whenLinkReturns(machine, () => {
        if (w.count === 0) return; // the next holder will install it
        install(key, w);
      });
    };

    const install = (key: string, w: Watched) => {
      const afterLoss = w.stopWaiting !== undefined;
      w.stopWaiting?.();
      delete w.stopWaiting;
      w.state = 'installing';
      const at = generation;
      const files = (w.files = filesAt(w.appSessionId, client));
      w.ready = settled(files.watch(w.path)).then(async (result): Promise<void> => {
        if (at !== generation) return;
        if (w.reinstall && watched.get(key) === w) {
          // Invalidated while this install was in flight: main may have counted it before dropping the watch, or dropped
          // an older one and kept it, so its hold is given back (a no-op for a hold main no longer has) before the
          // re-install; the holders' `ready` follows the re-install.
          w.reinstall = false;
          if (result.ok) await settled(files.unwatch(w.path));
          if (at !== generation || watched.get(key) !== w) return;
          install(key, w);
          return w.ready;
        }
        w.reinstall = false;
        // Set before the identity check: a hold whose grace ran out during the install unwatches once this answers.
        w.state = result.ok ? 'installed' : 'failed';
        if (watched.get(key) !== w) return;
        if (!result.ok && readLostLink(files.place.machine, result.error)) {
          waitForLink(key, w, files.place.machine);
        }
        // what was drawn of a folder that isn't there any more goes with that word, not with the listing after it
        else if (!result.ok && folderGone(result.error) && get().listings.get(key)?.status === 'ok') put(key, { status: 'error', message: result.error.message, failure: failureOf(result.error) });
        if (w.listAfter || get().listings.has(key)) {
          w.listAfter = false;
          list(w.appSessionId, w.path);
        }
      });
      // Another holder can get here before the scheduled retry. Whoever reinstalls, each viewer
      // reads after the new watch's ready promise, as for an invalidation from main.
      if (afterLoss) for (const tell of rewatched) tell({ appSessionId: w.appSessionId, path: w.path, kind: 'invalidated' });
    };

    return {
      listings: new Map(),

      listing: (appSessionId, path) => get().listings.get(listingKey(appSessionId, path)),

      list,

      watch(appSessionId, path, owner = 'other') {
        const key = listingKey(appSessionId, path);
        let w = watched.get(key);
        kept.delete(key); // watched again: listed again once the watch answers (`install`), the kept listing drawn till then
        own(owner, 1);
        if (w) {
          w.count += 1;
          if (w.grace !== null) clearTimeout(w.grace);
          w.grace = null;
          if (w.state === 'failed') install(key, w); // a refused watch is tried again by the next holder
          if (w.missed) {
            w.missed = false;
            list(appSessionId, path);
          }
        } else {
          w = { appSessionId, path, count: 1, grace: null, state: 'installing', ready: Promise.resolve(), files: filesAt(appSessionId, client), listAfter: false, reinstall: false, generation: ++generations, missed: false };
          watched.set(key, w);
          install(key, w);
        }
        const held = w;
        let released: 'no' | 'kept' | 'yes' = 'no';
        return {
          generation: held.generation,
          get ready() {
            return held.ready;
          },
          release(keep = false) {
            if (released === 'kept' && !keep) {
              // a kept handle given back plainly: the listing goes once no handle keeps it, unless it is watched again
              released = 'yes';
              const left = (keepers.get(key) ?? 1) - 1;
              if (left > 0) keepers.set(key, left);
              else keepers.delete(key);
              if (left <= 0 && kept.has(key) && !watched.has(key)) {
                kept.delete(key);
                drop(key);
              }
              return;
            }
            if (released !== 'no') return;
            released = keep ? 'kept' : 'yes';
            if (keep) keepers.set(key, (keepers.get(key) ?? 0) + 1);
            own(owner, -1);
            if (--held.count > 0) return;
            held.grace = setTimeout(() => {
              held.grace = null;
              if (held.count > 0 || watched.get(key) !== held) return;
              letGo(key); // unwatched, so no longer kept current
              void held.ready.then(() => {
                if (held.state === 'installed') void settled(held.files.unwatch(path));
              });
            }, graceMs);
          },
        };
      },

      onRewatch(listener) {
        rewatched.add(listener);
        return () => void rewatched.delete(listener);
      },

      holders: (appSessionId, path) => watched.get(listingKey(appSessionId, path))?.count ?? 0,

      holds: () => Object.fromEntries(owners),

      applyChanged(event) {
        if (event.kind === 'invalidated') {
          // Main dropped the watch: a held directory is re-watched (the boundary runs again) and re-listed once that
          // answers, so a standing substitution shows as the refusal. What is drawn of it stays till then: a link that
          // moves to another route says this too, and may be cut before either answers.
          for (const [key, w] of watched) {
            if (w.appSessionId !== event.appSessionId || !sameFile(event.path, w.path)) continue;
            const listed = get().listings.has(key);
            inflight.delete(key); // a listing read before the invalidation lands nowhere
            if (w.count > 0) {
              askedAgain(key);
              w.listAfter = listed;
              if (w.state === 'installing') w.reinstall = true; // one files.watch in flight per hold
              else install(key, w);
            } else {
              if (w.grace !== null) clearTimeout(w.grace);
              letGo(key);
            }
          }
          return;
        }
        // A change names an entry: its directory is re-listed, and the entry itself when it is a listed directory. UX wave
        // U6b-3a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md, decision 14 (a)): a change of an entry
        // called `.gitignore` re-lists every listing at or beneath its directory, whose entries' `ignored` it may move.
        const parent = dirname(event.path);
        const beneath = basename(event.path) === '.gitignore' ? (parent === '/' ? '/' : `${parent}/`) : null;
        for (const key of get().listings.keys()) {
          const cut = key.indexOf('\n');
          const path = key.slice(cut + 1);
          if (key.slice(0, cut) !== event.appSessionId || path === '' || kept.has(key)) continue; // a kept listing is not kept current
          if (path === parent || path === event.path || (beneath !== null && path.startsWith(beneath))) list(event.appSessionId, path);
        }
      },

      forget(of) {
        for (const key of [...get().listings.keys()]) {
          const cut = key.indexOf('\n');
          const [appSessionId, path] = [key.slice(0, cut) as AppSessionId, key.slice(cut + 1)];
          if (!of(appSessionId, watched.get(key)?.files.place.machine ?? placeOf(appSessionId).machine)) continue;
          inflight.delete(key); // a listing on its way lands nowhere
          if (!watched.has(key) && !kept.has(key) && path !== '') {
            drop(key);
            continue;
          }
          put(key, { status: 'loading' });
          list(appSessionId, path === '' ? null : path);
        }
      },

      placeMoved(appSessionId) {
        for (const [key, w] of watched) {
          if (w.appSessionId !== appSessionId) continue;
          inflight.delete(key);
          const { files } = w;
          if (w.count === 0) {
            if (w.grace !== null) clearTimeout(w.grace);
            untrack(key);
            drop(key);
            void w.ready.then(() => { if (w.state === 'installed') void settled(files.unwatch(w.path)); });
          } else if (w.state === 'installing') {
            w.reinstall = true; // its answer gives the old watch back and installs it where the chat is now
          } else {
            if (w.state === 'installed') void settled(files.unwatch(w.path));
            install(key, w);
          }
        }
        for (const key of [...get().listings.keys()]) {
          const cut = key.indexOf('\n');
          if (key.slice(0, cut) !== appSessionId) continue;
          const path = key.slice(cut + 1);
          inflight.delete(key);
          kept.delete(key);
          if (path !== '' && !watched.has(key)) {
            drop(key);
            continue;
          }
          put(key, { status: 'loading' });
          list(appSessionId, path === '' ? null : path);
        }
      },

      again(appSessionId) {
        for (const [key, w] of watched) {
          if (w.appSessionId !== appSessionId || w.count === 0) continue; // one in its grace is asked by its next holder
          inflight.delete(key);
          if (w.state === 'installing') w.reinstall = true;
          else {
            const { files, path } = w;
            if (w.state === 'installed') void settled(files.unwatch(path));
            install(key, w);
          }
        }
        for (const key of [...get().listings.keys()]) {
          const cut = key.indexOf('\n');
          if (key.slice(0, cut) !== appSessionId || kept.has(key)) continue; // a kept one too
          const path = key.slice(cut + 1);
          inflight.delete(key);
          askedAgain(key);
          list(appSessionId, path === '' ? null : path);
        }
      },

      handOver(from, to) {
        set((s) => {
          const listings = new Map(s.listings);
          for (const [key, listing] of s.listings) {
            const cut = key.indexOf('\n');
            const now = listingKey(to, key.slice(cut + 1));
            // a folder drawn is watched, and a watch lists it again as it answers
            if (key.slice(0, cut) === from && listing.status === 'ok' && !listings.has(now)) listings.set(now, listing);
          }
          return { listings };
        });
      },

      reset() {
        generation += 1;
        for (const w of watched.values()) {
          if (w.grace !== null) clearTimeout(w.grace);
          w.stopWaiting?.();
        }
        watched.clear();
        inflight.clear();
        kept.clear();
        keepers.clear();
        set({ listings: new Map() });
      },
    };
  });
}

export const useFiles = createFilesStore(ipc);
