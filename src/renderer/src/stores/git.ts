// The summary's git facts per directory (C8a execution document, Interfaces *Git store*): C4's status through a
// ref-counted `git.watch`, kept current from `git.changed` for its repository root, and the uncommitted change
// (`git.diff { scope: 'all' }`, the working tree against HEAD) for the change line. Main counts watches per root and per
// window, releasing whatever a window holds when it reloads, so this store only has to unwatch symmetrically. It adds
// no trigger of its own: a content change to an already-dirty file emits `git.changed` (C4's watcher compares each
// listed file's size and mtime), so the line is as fresh as the events plus one diff each time a watch starts.
// P5 O6 M4 (docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "Path-keyed stores"): a directory is a machine's,
// so entries key by `checkoutKey(machine, directory)`, every call goes to that machine, and a `git.changed` reaches only
// the directories of the machine it came from.
// P5 O3-E (the final review of docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, D25): on the daemon shape main's
// watch replay answers a git.watch `host_unavailable` while the machine host is crashed and `timeout` at the command's
// budget, rather than holding it until the host comes back. Such a watch is asked again whenever that machine's
// `host.status` is heard (main emits one after re-reading the daemon at each ready of the machine host), so the
// Environment row recovers with the host's restart; a re-ask while the host is still down is answered at once.
// RW8: no link carries another machine's `host.status`, and one whose MAWS just started refuses every read until it can
// tell whose its sessions are. Such a watch is asked again after a pause, each longer (`awayPause`), while it is held. One
// that timed out is not: that machine may have taken it, and another would count beside it.
// P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The checkout rule and its boundary"): a watch is
// made from a session when a panel has one, by which another machine bounds the checkout read. Main gives a remote
// session's watches back by the session whose feed reopened (src/main/lane-b/remote-checkout.ts), so each session holds
// its own git.watch and git.unwatch (M4's milestone review): one entry per directory, one hold per session on it, its
// diffs named by a session still holding it.
// RW9 F4: a folder on another machine before a chat has no session: its `directory` stands for its binding
// (../ipc/git-at.ts), its machine tells it `folder.git.changed` (`applyFolder`), and a watch its machine refuses leaves
// no status standing, since what is there now is not what was read.
import { create } from 'zustand';
import type { CommandName, CommandResult, EventPayload, MawsBridge } from '@shared/ipc/schema';
import type { GitDiffFile, GitStatus } from '@shared/ipc/schema/git';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { gauge } from '@shared/perf/counters';
import { ipc } from '../ipc/client';
import { gitAt, isFolderCheckout } from '../ipc/git-at';
import { checkoutKey, pathTarget } from '../ipc/machine';
import { folderIssue } from '../ipc/place';
import { readLostLink } from './machines';
import { sameValue } from './same';

export interface GitEntry {
  root: string | null; // the status's repoRoot; null until git.watch answers, and after it failed
  status: GitStatus | null;
  uncommitted: { files: GitDiffFile[]; at: string } | null; // null until git.diff answers, while the tree is clean, after a failure
  error: string | null; // why the last call failed: git.watch's while there is no status, git.diff's once there is one
}

// perf-under-load M7 (board 951; the spec's Design §6): a hold names its owner, the surface that holds it, and the load
// probe reads the holds by owner (`git.holds.<owner>`), so a panel surface that is not shown is seen to hold nothing. A
// surface that is hidden gives its hold back with `keep`: the watch goes, and what it read stays as it was, no longer
// kept current, until a watch of the directory answers again (the surface reads once on return); a release without
// `keep`, even after one with it, forgets the entry as before when nobody holds it. The uncommitted diff is read only
// while a hold that draws it is current (`diff`, the default: the cards' change line, the Source Control page); a
// change heard while none is, is read once when one is taken.
export interface GitWatchOptions {
  diff?: boolean; // the holder draws the uncommitted diff (default); false: it reads the status alone
}
export type GitRelease = (keep?: boolean) => void;

export interface GitStore {
  entries: Map<string, GitEntry>; // by checkoutKey(machine, workingFolder(session).path)
  watch(machine: MachineRef, directory: string, session?: AppSessionId, owner?: string, options?: GitWatchOptions): GitRelease; // ref-counted here; the first watcher invokes git.watch, then git.diff when dirty and read
  holds(): Record<string, number>; // the holds by owner now (the load probe's gauges)
  // perf-under-load M7, review round 2: settles once every watch of the checkout asked so far has answered (and its status
  // been taken); at once when nothing watches it. A surface shown again waits on it to read once, after the watch's answer
  answered(machine: MachineRef, directory: string): Promise<void>;
  applyChanged(event: EventPayload<'git.changed'>, machine: MachineRef): void; // every watched directory of the root on that machine takes the status and re-runs git.diff
  applyFolder(machine: MachineRef, directory: string, status: GitStatus | null): void; // RW9 F4: the same for the checkout of a folder with no session, which `git.changed` never reaches; null: its machine watches it no more, so every hold asks again
  retryUnanswered(machine: MachineRef): void; // that machine's host was heard again (host.status): its watches it could not answer are asked again
  handOver(machine: MachineRef, from: string, to: string): void; // RW9 F6: the chat has started in the folder `from` stands for: what was read of it is drawn for `to`, kept, until its own watch answers
  reset(): void; // tests: forget every entry, hold and release still finishing, without unwatching
}

// The entry of a checkout, or none for a session with no folder: the index stores '' for a session whose folder it does
// not know (workingFolder answers it as is), which is no checkout, so it has no entry and no watch.
export function entryOf(s: Pick<GitStore, 'entries'>, machine: MachineRef, directory: string | null): GitEntry | undefined {
  return directory ? s.entries.get(checkoutKey(machine, directory)) : undefined;
}

const watchedAgain = new Set<(machine: MachineRef, directory: string) => void>();
/** RW9 F4: told of each folder's checkout whose watch its machine let go (`applyFolder`), once it is watched again. */
export function onWatchedAgain(tell: (machine: MachineRef, directory: string) => void): () => void {
  watchedAgain.add(tell);
  return () => void watchedAgain.delete(tell);
}

const handedOver = new Set<(machine: MachineRef, from: string, to: string) => void>();
/** RW9 F6: told of each hand-over (`handOver`), for a store that keeps more of a checkout than this one. */
export function onHandedOver(tell: (machine: MachineRef, from: string, to: string) => void): void {
  handedOver.add(tell);
}

const CHECKED_AT: ReadonlySet<string> = new Set(['checkedAt']);
export const GIT_DIFF_DELAY_MS = 250; // trailing debounce of the diffs git.changed schedules

// P5 O7 M4: one session's hold on a watched directory (none: a local panel's), its own git.watch and git.unwatch
interface Hold {
  session: AppSessionId | undefined;
  count: number;
  diffs: number; // of `count`, the holds that read the diff themselves
  landed: Promise<void>; // the git.watch call settled (unwatch waits for it, or main would count the watch after)
  watching: boolean; // its git.watch answered ok: a refused one left main nothing to give back
  unanswered: boolean; // git.watch was answered host_unavailable or timeout: the machine could not answer it then
  refusals: number; // RW8: how often in a row another machine could not take it
  next: ReturnType<typeof setTimeout> | undefined; // RW8: and when it is asked again
}

interface Watched {
  machine: MachineRef;
  directory: string;
  holds: Map<string, Hold>; // by session ('' for none), in the order they came
  timer: ReturnType<typeof setTimeout> | null;
  diffing: boolean;
  again: boolean; // a change arrived during the diff in flight: run once more when it ends
  stale: boolean; // a dirty status was taken while nobody read the diff: read it once when somebody does
}

const holdKey = (session: AppSessionId | undefined) => session ?? '';
// The session the entry's reads are made from: the earliest still holding it.
const readerOf = (w: Watched): AppSessionId | undefined => w.holds.values().next().value?.session;

const EMPTY: GitEntry = { root: null, status: null, uncommitted: null, error: null };
const UNANSWERED: ReadonlySet<string> = new Set(['host_unavailable', 'timeout']); // the machine could not answer: ask again when it is heard
/** RW8: the pause before another machine is asked again for a watch it could not take, `refusals` in a row being over. */
export const awayPause = (refusals: number): number => Math.min(30_000, 1_000 * 2 ** Math.max(0, refusals - 1));

// A bridge that throws (not a command's failure answer) is a failure too, with its message, so nothing stays in flight
// and nothing escapes as an unhandled rejection.
async function settled<N extends CommandName>(call: Promise<CommandResult<N>>): Promise<CommandResult<N>> {
  try {
    return await call;
  } catch (error) {
    return { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } };
  }
}

export function createGitStore(client: MawsBridge, options: { diffDelayMs?: number } = {}) {
  const delay = options.diffDelayMs ?? GIT_DIFF_DELAY_MS;
  const watched = new Map<string, Watched>(); // by checkoutKey
  const kept = new Set<string>(); // by checkoutKey: entries a hidden surface's release kept, no longer kept current
  // review round 1: by checkoutKey, the hold handles given back with `keep` and not yet given back plainly. Each hidden
  // surface owns its keep, apart from who holds the watch, so another surface's plain release never drops what it kept.
  const keepers = new Map<string, number>();
  // perf-under-load M7, group C fix (board 951): by checkoutKey, the releases still finishing (each unwatch sent and
  // answered). Main ends the newest unit of a page's watches of a directory on an unwatch, so a watch sent before an
  // older release has finished could be the unit that release ends; a new git.watch is sent only after them.
  const leaving = new Map<string, Promise<unknown>>();
  const owners = new Map<string, number>(); // holds by owner
  const own = (owner: string, by: number) => {
    if (!owners.has(owner)) gauge(`git.holds.${owner}`, () => owners.get(owner) ?? 0);
    owners.set(owner, (owners.get(owner) ?? 0) + by);
  };
  // bumped by `reset` (board 951): a watch's answer, or a release, from before it touches nothing after it. Without it a
  // release waiting on a watch that never answers (a test's fake) would hold every later watch of the checkout back.
  let epoch = 0;
  // whether the diff of a watched directory is read: a current hold draws it
  const reads = (w: Watched) => [...w.holds.values()].some((hold) => hold.diffs > 0);

  return create<GitStore>()((set, get) => {
    const patch = (key: string, next: Partial<GitEntry>) =>
      set((s) => ({ entries: new Map(s.entries).set(key, { ...(s.entries.get(key) ?? EMPTY), ...next }) }));

    const diff = async (key: string) => {
      const w = watched.get(key);
      if (!w) return;
      if (w.diffing) {
        w.again = true;
        return;
      }
      w.diffing = true;
      const result = await settled(gitAt(client, 'git.diff', { directory: w.directory, scope: 'all' }, pathTarget(w.machine, readerOf(w))));
      w.diffing = false;
      if (watched.get(key) !== w) return; // released meanwhile
      if (get().entries.get(key)?.status?.dirty) {
        const held = get().entries.get(key);
        // perf-under-load M7: the same files as held keep the entry (nothing reads `at`), so a re-read draws nothing
        const same = result.ok && held?.error === null && held.uncommitted !== null && sameValue(held.uncommitted.files, result.value.files);
        if (!result.ok) {
          if (!held?.uncommitted || !readLostLink(w.machine, result.error)) patch(key, { uncommitted: null, error: result.error.message });
        } else if (!same) patch(key, { uncommitted: { files: result.value.files, at: new Date().toISOString() }, error: null });
      }
      if (w.again) {
        w.again = false;
        void diff(key);
      }
    };

    const schedule = (key: string, w: Watched) => {
      if (!reads(w)) {
        w.stale = true; // the read waits for something that draws it
        return;
      }
      if (w.timer !== null) clearTimeout(w.timer);
      w.timer = setTimeout(() => {
        w.timer = null;
        void diff(key);
      }, delay);
    };

    // A new status for a watched directory: a dirty tree needs a (fresh) sum, a clean one none.
    // `answer`: a watch's answer, which says what the checkout is; a `git.changed` says something changed, whatever its
    // status (a content change to an already-dirty file), and its readers hear it by the status's identity (Review)
    const take = (key: string, status: GitStatus, answer = false) => {
      kept.delete(key);
      const held = get().entries.get(key);
      // perf-under-load M7: a watch taken again answering the status held (its read time aside, which nothing draws): the
      // entry is kept, so a surface shown again draws nothing new
      if (answer && held?.status && held.error === null && held.root === status.repoRoot && sameValue(held.status, status, CHECKED_AT) && (status.dirty || held.uncommitted === null)) return;
      patch(key, { root: status.repoRoot, status, error: null, ...(status.dirty ? {} : { uncommitted: null }) });
    };
    const changed = (key: string, w: Watched, status: GitStatus) => {
      take(key, status);
      if (status.dirty) schedule(key, w);
      else w.stale = false;
    };
    // the diff now, if it is read; else once it is
    const diffNow = (key: string, w: Watched) => {
      if (reads(w)) void diff(key);
      else w.stale = true;
    };
    const forget = (key: string) => {
      kept.delete(key);
      set((s) => {
        const entries = new Map(s.entries);
        entries.delete(key);
        return { entries };
      });
    };

    // One git.watch for the hold; `landed` follows the latest, so a release unwatches after it.
    // `again`: asked again after the machine let its watch go, so its answer is news whatever it says (a file dirty before)
    const install = (key: string, w: Watched, hold: Hold, again = false) => {
      hold.unanswered = false;
      clearTimeout(hold.next);
      const at = epoch;
      const current = () => watched.get(key) === w && w.holds.get(holdKey(hold.session)) === hold;
      // Landing 2 confirming review (board 951): a watch queued behind a release is sent only if its hold is still
      // current, so one let go meanwhile costs no watch and no unwatch, and the next holder's goes right after the release
      const send = () => (current() ? settled(gitAt(client, 'git.watch', { directory: w.directory }, pathTarget(w.machine, hold.session))) : null);
      const before = leaving.get(key);
      hold.landed = (before === undefined ? Promise.resolve(send()) : before.then(send)).then((result) => {
        if (result === null || at !== epoch) return; // never sent, or forgotten by a reset: nothing to give back
        hold.watching = result.ok;
        if (!current()) return;
        if (result.ok) hold.refusals = 0;
        else {
          hold.unanswered = UNANSWERED.has(result.error.code);
          if (w.machine !== client.localMachine && result.error.code === 'host_unavailable') hold.next = setTimeout(() => install(key, w, hold, again), awayPause((hold.refusals += 1)));
          if (get().entries.get(key)?.status && readLostLink(w.machine, result.error)) return;
          // another hold's status stands (a kept one is no current status). RW9 F4: what its machine let go isn't so any more, unless it is only away
          const stands = again ? result.error.code === 'host_unavailable' || [...w.holds.values()].some((one) => one.watching) : folderIssue(result.error) === null;
          if (stands && get().entries.get(key)?.status && !kept.has(key)) return;
          kept.delete(key);
          return patch(key, { root: null, status: null, uncommitted: null, error: result.error.message });
        }
        if (again) for (const tell of [...watchedAgain]) tell(w.machine, w.directory);
        // RW8: asked again while another hold's status stood, and overtaken by a `git.changed`
        const held = get().entries.get(key)?.status;
        if (held && !kept.has(key) && result.value.checkedAt < held.checkedAt) return;
        take(key, result.value, !again);
        if (result.value.dirty) diffNow(key, w);
      });
    };

    return {
      entries: new Map(),

      watch(machine, directory, session, owner = 'other', { diff: readsDiff = true } = {}) {
        if (directory === '') return () => {}; // no folder: no checkout to watch (entryOf)
        const key = checkoutKey(machine, directory);
        let w = watched.get(key);
        if (!w) {
          w = { machine, directory, holds: new Map(), timer: null, diffing: false, again: false, stale: false };
          watched.set(key, w);
        }
        const current = get().entries.get(key);
        // the diff is not current for a holder that draws it: a change waited for one, or a dirty status was taken with
        // none read (and none is in flight); a hold that installs a watch reads it when the watch answers
        const behind = readsDiff && !reads(w) && current?.status?.dirty === true && !kept.has(key) && (w.stale || (current.uncommitted === null && !w.diffing));
        let hold = w.holds.get(holdKey(session));
        if (hold) hold.count += 1;
        else {
          hold = { session, count: 1, diffs: 0, landed: Promise.resolve(), watching: false, unanswered: false, refusals: 0, next: undefined };
          w.holds.set(holdKey(session), hold);
          install(key, w, hold);
        }
        if (readsDiff) hold.diffs += 1;
        if (behind) {
          w.stale = false;
          void diff(key);
        }
        own(owner, 1);
        const entry = w;
        const held = hold;
        const born = epoch;
        let released: 'no' | 'kept' | 'yes' = 'no';
        return (keep = false) => {
          if (born !== epoch) return; // made before a reset: what it held is forgotten
          if (released === 'kept' && !keep) {
            // a kept handle given back plainly: the entry is forgotten once no handle keeps it, unless it is watched again
            released = 'yes';
            const left = (keepers.get(key) ?? 1) - 1;
            if (left > 0) keepers.set(key, left);
            else keepers.delete(key);
            if (left <= 0 && kept.has(key) && !watched.has(key)) forget(key);
            return;
          }
          if (released !== 'no') return;
          released = keep ? 'kept' : 'yes';
          if (keep) keepers.set(key, (keepers.get(key) ?? 0) + 1);
          own(owner, -1);
          if (readsDiff) held.diffs -= 1;
          if (--held.count > 0) return;
          entry.holds.delete(holdKey(session));
          clearTimeout(held.next);
          // after its watch has answered; none for a refused one, whose unit main has already removed (an unwatch would end
          // another). A watch of the checkout taken from here on is sent once this has been answered.
          const gone = held.landed.then(() => (held.watching ? settled(gitAt(client, 'git.unwatch', { directory }, pathTarget(machine, held.session))) : undefined));
          const all = Promise.all([leaving.get(key), gone]);
          leaving.set(key, all);
          void all.then(() => leaving.get(key) === all && leaving.delete(key));
          if (entry.holds.size > 0) return;
          watched.delete(key);
          if (entry.timer !== null) clearTimeout(entry.timer);
          // Kept, as it was, for a surface that is hidden; else forgotten: a re-mount shows nothing of this mount's branch
          // or sum, and no stale root takes a git.changed.
          if ((keepers.get(key) ?? 0) > 0) kept.add(key);
          else forget(key);
        };
      },

      holds: () => Object.fromEntries(owners),

      answered(machine, directory) {
        const w = watched.get(checkoutKey(machine, directory));
        return w === undefined ? Promise.resolve() : Promise.all([...w.holds.values()].map((hold) => hold.landed)).then(() => {});
      },

      applyChanged({ repoRoot, status }, machine) {
        for (const [key, w] of watched) {
          if (w.machine !== machine || isFolderCheckout(w.directory) || get().entries.get(key)?.root !== repoRoot) continue;
          changed(key, w, status);
        }
      },

      applyFolder(machine, directory, status) {
        const key = checkoutKey(machine, directory);
        const w = watched.get(key);
        if (w === undefined) return;
        if (status !== null) return void (get().entries.get(key)?.status && changed(key, w, status));
        for (const hold of w.holds.values()) {
          if (!hold.watching) continue; // one still out, or refused, answers for itself
          hold.watching = false;
          install(key, w, hold, true);
        }
      },

      retryUnanswered(machine) {
        for (const [key, w] of watched) if (w.machine === machine) for (const hold of w.holds.values()) if (hold.unanswered) install(key, w, hold);
      },

      handOver(machine, from, to) {
        for (const tell of handedOver) tell(machine, from, to);
        const now = checkoutKey(machine, to);
        const entry = get().entries.get(checkoutKey(machine, from));
        if (!entry?.status || get().entries.has(now)) return;
        kept.add(now);
        set((s) => ({ entries: new Map(s.entries).set(now, entry) }));
      },

      reset() {
        epoch += 1;
        for (const w of watched.values()) {
          if (w.timer !== null) clearTimeout(w.timer);
          for (const hold of w.holds.values()) clearTimeout(hold.next);
        }
        watched.clear();
        kept.clear();
        keepers.clear();
        leaving.clear();
        for (const owner of owners.keys()) owners.set(owner, 0);
        set({ entries: new Map() });
      },
    };
  });
}

export const useGit = createGitStore(ipc);
