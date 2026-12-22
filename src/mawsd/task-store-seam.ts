// The board's seam (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T1, T2, T6; M2's Decisions; Interfaces,
// "The machine's side"): the `TaskSource` the endpoint's board kind reads the machine through. The calls that run a
// command (`whole`, `doorSet`, `hand`, `file`, and B9's `linked`) load the spine as an event (`spine.ensure('event')`, which wakes no engine
// host), as store-seam.ts and fleet-seam.ts do, and answer a failure, never a throw, while the spine cannot be loaded or
// the board's service fails. The calls the engine makes while nothing moves (`on`, `wakes`, `stamp`, `statNow`, `watch`)
// load no spine and run no command: they are made from what the daemon knows of the sminos home and of the login shell's
// environment (`own`), and all they read under the home is the `stat` of the store's file and of sminos's delivery
// receipts (stamp.ts). The watch follows the store alone, so a delivery is met by the engine's slow pass.
//
// T2's switch is read here too, once, where the daemon builds the endpoint's extras (`taskExtras`).
//
// One home: the stamp, the watch and the synchronous look are made from the home the daemon found (`own.home`), and the
// calls that read, press or fetch go only to a service whose own home is that one (`SpineRoot.taskBoardHome`); else they
// fail as a service that cannot be reached, and a press answers `moved`.
//
// Types alone from the services library's spine and from the endpoint's side: an unenrolled daemon loads none of the
// endpoint chunk's imports (endpoint-seam.ts's header). stamp.ts and store-watch.ts are Node builtins and the watch.
//
// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, J11): `linked` forwards a
// linked copy's page to the service's `linked()` behind the guard `file` has, the same home or nothing.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TaskSource, TaskStoreOptions } from '@shared/task-store/source';
import type { SpineRoot } from '../services/spine-root';
import { boardStamp, boardStampNow, receiptsStamp } from '../services/task-board/stamp';
import type { LazySpine } from './spine-seam';
import { watchStore } from './store-watch';

/**
 * T2: what `MAWS_STORE_TASKS` decides where it is not set and the board kind was never on in this profile. False at
 * landing; it turns true in a change of its own, after a live run on one Mac against the staging hub (clause 16).
 */
export const STORE_TASKS_DEFAULT_ON = false;

/** T2: the empty file, in the daemon's own profile directory, that says the board kind was on here once. */
export const STORE_TASKS_MARKER = 'store-tasks-was-on';

/** What the seam is given of the daemon: what it knows without the spine. `boardOn` and `wakeOn` never reject. */
export type TaskSeamOwn = {
  home(): Promise<string | null>; // the sminos home, as the sheet's watch finds it; null where it cannot be found
  boardOn(): Promise<boolean>; // the board's own switch (src/services/task-board/on.ts)
  wakeOn(): Promise<boolean>; // the wake switch (src/services/task-board/waker.ts), not the live waker's state
  profile: string; // the daemon's profile directory, where the marker is written
  today?(): string; // the tests' seam: the machine's local date, YYYY-MM-DD
};

const pad = (n: number) => String(n).padStart(2, '0');
/** The machine's local date: a deferral's day turns at local midnight with no write of the store. */
const localDate = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export function taskSource(spine: Pick<LazySpine, 'ensure'>, own: TaskSeamOwn): TaskSource {
  const load = (): Promise<SpineRoot | null> => spine.ensure('event').catch(() => null);
  // The board's service, only where it runs its commands under the home the stamp is made from: a service whose home
  // is another (the login shell's changed since the daemon found its own) would read or press a board the kind never
  // stamped, whose task ids overlap this one's; it is answered as one that cannot be reached
  const board = async () => {
    const [at, root] = await Promise.all([homeOf(), load()]);
    const service = root?.taskBoard;
    if (at === null || service === undefined) return undefined;
    return (await root?.taskBoardHome?.().catch(() => null)) === at ? service : 'moved';
  };
  const today = own.today ?? localDate;
  // Each asked once, at the first call that needs it
  let on: Promise<boolean> | null = null;
  let wakes: Promise<boolean> | null = null;
  let found: Promise<string | null> | null = null;
  let home: string | null = null; // the home once found, for the synchronous look
  const homeOf = (): Promise<string | null> =>
    (found ??= own.home().then(
      (answer) => {
        home = answer;
        return answer;
      },
      () => null,
    ));
  const wakesOf = (): Promise<boolean> => (wakes ??= own.wakeOn());

  return {
    on: () => (on ??= own.boardOn()),
    wakes: wakesOf,

    async stamp() {
      const at = await homeOf();
      if (at === null) return null;
      const [file, receipts, wake] = await Promise.all([boardStamp(at), receiptsStamp(at), wakesOf()]);
      return `${file}|${receipts}|${today()}|${wake ? 'wakes' : 'no-wake'}`;
    },

    statNow: () => (home === null ? null : boardStampNow(home)),

    watch(changed) {
      let stopped = false;
      let stop: (() => void) | null = null;
      // The store's directory alone: the file is replaced in it at each change, and its subdirectories (the files) are not followed
      void homeOf().then((at) => {
        if (!stopped && at !== null) stop = watchStore({ roots: [join(at, 'tasks')], prune: () => true }, changed);
      });
      return () => {
        stopped = true;
        stop?.();
      };
    },

    async whole() {
      const service = await board();
      if (service === undefined || service === 'moved') return null;
      const read = await service.whole().catch(() => null);
      return read?.ok === true ? { seq: read.seq, set: read.set, tasks: read.tasks } : null;
    },

    async doorSet() {
      // the installed command's version, which no home changes
      return (await (await load())?.taskBoard?.setVersion().catch(() => null)) ?? null;
    },

    async hand(text, stands) {
      const service = await board();
      if (service === undefined) return { ran: false, why: 'no-spine' };
      if (service === 'moved') return { ran: false, why: 'moved' };
      return service.handLine(text, stands).catch(() => ({ ran: false as const, why: 'failed' }));
    },

    async file(id, offset, length) {
      const service = await board();
      if (service === undefined || service === 'moved') return { ok: false as const, why: 'failed' as const };
      return (await service.file(id, offset, length).catch(() => null)) ?? { ok: false as const, why: 'failed' as const };
    },

    async linked(id, offset, length) {
      const service = await board();
      if (service === undefined || service === 'moved') return { ok: false as const, why: 'failed' as const };
      return (await service.linked(id, offset, length).catch(() => null)) ?? { ok: false as const, why: 'failed' as const };
    },
  };
}

/**
 * T2's switch, from the daemon's own environment: `1`, the kind on, the marker written before the source is handed
 * over; `0`, the kind built and off, so the hub drops what it held and a press is `switched-off`; unset (or any other
 * value, said once), `STORE_TASKS_DEFAULT_ON` decides, and while it is false the kind is off where the marker says it
 * was on here once, and nothing is handed to the endpoint where it was never on.
 */
export function taskExtras(spine: Pick<LazySpine, 'ensure'>, own: TaskSeamOwn, env: Readonly<Record<string, string | undefined>>, log: (line: string) => void): { tasks?: TaskStoreOptions } {
  const value = env.MAWS_STORE_TASKS;
  const said = value === '1' || value === '0';
  if (value !== undefined && !said) log('MAWS_STORE_TASKS is neither 1 nor 0; taken as unset');
  const marker = join(own.profile, STORE_TASKS_MARKER);
  let on: boolean;
  if (said) on = value === '1';
  else if (STORE_TASKS_DEFAULT_ON) on = true;
  else if (existsSync(marker)) on = false;
  else return {};
  if (on) {
    // Fail closed: a kind that synced with no marker would be handed nothing at a later start with the variable unset,
    // and the hub would keep this machine's last board, deaf to every removal, until its thirty days of silence
    try {
      writeFileSync(marker, '', { mode: 0o600 });
    } catch (error) {
      log(`the board kind's marker could not be written (${(error as NodeJS.ErrnoException).code ?? 'unknown'}); the kind is off`);
      on = false;
    }
  }
  return { tasks: { source: taskSource(spine, own), on } };
}
