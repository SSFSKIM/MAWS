// The question sheet's C6.4 (docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md R6, R7, §S1, §S4; the
// composite's section 7): the cards registration's file, `<sminos home>/sheet/surfaces/<name>.json` at version 2, by
// which a terminal session under SSH learns that the phone can reach it. The endpoint decides when it is alive and what
// it says (src/endpoint/sheet-reach.ts) and hands each judgment to this sink; the daemon owns the file: the home (its
// one resolution, shared with the sheet watch), the name (the page registration's with `-cards`, R7) and the
// confinement (confined-file.ts, the page registration's: directories 0700, the file 0600 by replace, nothing made where
// the home does not exist). On the daemon's run path: Node builtins and the confined writer, so a beat needs nothing
// loaded.
//
// A value is written with a fresh `heartbeatAt`; null removes the file while it is a regular file of at most
// REMOTE_REGISTRATION_MAX bytes that still names this pid, and only after this process may have written one, so an
// endpoint that never could carry a sheet never asks for the home. The last call wins, also against a home still being
// resolved. While the spine yields to an older app (whose spine answers every sheet unavailable) a held value is treated
// as null: from the moment the yield begins (`yielding`, the seam's onYield: commands are refused from then on, while a
// release still waits on its writers) and while the state is `yielded`; it is written again when both have ended. No
// other state of the spine withdraws it (R6). A removal
// that fails is tried again at the next null, and nothing more is written meanwhile unless the endpoint says so, so a
// file that cannot be removed stops beating. Each outcome is logged when it changes, except the count of projects a
// write names: a start relays its projects one by one, so the count is logged once it has held for
// SHEET_REACH_COUNT_SETTLE_MS (and only if it differs from the last logged since the write began), and never after the
// outcome has left `written`.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N27, §T1): the
// endpoint judges a sheet on its record's keeper, so this registration says the surface reads keepers: its marker
// `<name>.keepers`, holding this pid, is written (the page registration's way) before each write of the file where it
// does not hold this pid already, and removed after the file's removal while it still holds this pid.
import { removeConfined, writeConfined, type ConfinedDirs } from './sheet-page/confined-file';
import { registrationName, removeMarker, writeMarker } from './sheet-page/registration';
import type { SheetReach, SheetReachSink } from '../endpoint/index';
import type { SpineState } from './spine-seam';

/** The file as written (§S1): every field required, no other allowed. */
export interface RemoteRegistration {
  v: 2;
  name: string;
  pid: number;
  url: string; // `<web origin>/cards/<machine ref>`: a reader appends `/s/<session>`
  reach: 'remote';
  heartbeatAt: string; // toISOString()
  projects: string[];
}

/** A removal leaves a file past this at the name unread, as not one this daemon wrote (a full list is about 17 KiB). */
export const REMOTE_REGISTRATION_MAX = 64 * 1024;

/** A written file's count of projects is logged once it has held this long (a start's hellos land within seconds). */
export const SHEET_REACH_COUNT_SETTLE_MS = 2_000;

const DIRS: ConfinedDirs = ['sheet', 'surfaces'];

/** R7: `mawsd-cards` for the default profile's daemon, `mawsd-<12 hex>-cards` for any other. */
export const remoteRegistrationName = (defaultProfile: boolean, profileDir: string): string => `${registrationName(defaultProfile, profileDir)}-cards`;

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The sink's timer seam: the global timers unless the suites give theirs. The handle is unref'd when it can be. */
interface SettleTimers {
  set(fire: () => void, ms: number): { unref?(): unknown };
  clear(handle: unknown): void;
}

export function sheetReachSink(deps: { home(): Promise<string | null>; name: string; pid: number; now(): number; log(line: string): void; timers?: SettleTimers }): SheetReachSink & { spineState(state: SpineState): void; yielding(on: boolean): void } {
  const { name, pid } = deps;
  const file = `${name}.json`;
  /** The home once resolved (null: none); undefined until then. */
  let home: string | null | undefined;
  let resolving = false;
  /** The endpoint's last judgment. */
  let wanted: SheetReach | null = null;
  let yielded = false; // the spine's state is `yielded`
  let yielding = false; // a yield began and has not lifted
  /** This process may have a file at the name: a write was tried, and no removal has settled it since. */
  let maybeOnDisk = false;
  let logged: string | null = null;
  const timers: SettleTimers = deps.timers ?? { set: (fire, ms) => setTimeout(fire, ms), clear: (handle) => clearTimeout(handle as NodeJS.Timeout) };
  const WRITTEN = `written as ${name}, at each judgment`;
  /** The count the last write named, the count logged since this run of writes began (null: none yet), and the settle timer. */
  let seen: number | null = null;
  let countLogged: number | null = null;
  let settle: ReturnType<SettleTimers['set']> | null = null;

  const disarm = () => {
    if (settle !== null) timers.clear(settle);
    settle = null;
  };

  const say = (outcome: string) => {
    if (outcome !== WRITTEN) {
      // the outcome has left `written`: no count line follows, and the next write reports its count afresh
      disarm();
      seen = null;
      countLogged = null;
    }
    if (outcome === logged) return;
    logged = outcome;
    deps.log(`the cards registration: ${outcome}`);
  };

  function apply(): void {
    const value = yielded || yielding ? null : wanted;
    if (value === null && !maybeOnDisk) return; // nothing of ours to remove: the home is not even asked for
    if (home === undefined) return resolve();
    if (home === null) return say('no sminos home to write in');
    if (value !== null) {
      write(home, value);
      return;
    }
    try {
      const removed = removeConfined(home, DIRS, file, pid, { maxBytes: REMOTE_REGISTRATION_MAX });
      removeMarker(home, name, pid); // C8: after the registration
      maybeOnDisk = false;
      say(removed === 'removed' ? `removed (${name})` : `left as it stands: gone, or not this process's (${name})`);
    } catch (error) {
      say(`not removed (${codeOf(error) ?? messageOf(error)}); tried again at the next judgment`);
    }
  }

  function write(at: string, value: SheetReach): void {
    const registration: RemoteRegistration = { v: 2, name, pid, url: value.url, reach: 'remote', heartbeatAt: new Date(deps.now()).toISOString(), projects: [...value.projects] };
    let outcome: string;
    try {
      // C8: the marker first, so no reader finds the registration without it
      const marked = writeMarker(at, name, pid);
      outcome = marked === 'written' ? writeConfined(at, DIRS, file, `${JSON.stringify(registration)}\n`) : marked;
    } catch (error) {
      outcome = `could not be written (${codeOf(error) ?? messageOf(error)})`;
    }
    if (outcome !== 'no-home' && outcome !== 'refused') maybeOnDisk = true;
    if (outcome === 'written') {
      const count = registration.projects.length;
      const began = logged !== WRITTEN;
      say(WRITTEN);
      if (began || count !== seen) {
        seen = count;
        disarm();
        settle = timers.set(() => {
          settle = null;
          if (seen === null || seen === countLogged) return;
          countLogged = seen;
          deps.log(`the cards registration: naming ${seen} project(s)`);
        }, SHEET_REACH_COUNT_SETTLE_MS);
        settle.unref?.();
      }
      return;
    }
    say(
      outcome === 'no-home'
          ? 'the sminos home does not exist, so nothing is written; looked for at each judgment'
          : outcome === 'refused'
            ? 'refused: the home’s sheet/ or sheet/surfaces/ is a link or not a directory'
            : outcome,
    );
  }

  function resolve(): void {
    if (resolving) return;
    resolving = true;
    deps.home().then(
      (found) => {
        home = found;
        apply(); // the last judgment, whatever was said while the home was being found
      },
      (error: unknown) => {
        home = null;
        say(`no sminos home to write in (${messageOf(error)})`);
      },
    );
  }

  return {
    set(reach) {
      wanted = reach;
      apply();
    },
    spineState(state) {
      const now = state === 'yielded';
      if (now === yielded) return;
      yielded = now;
      apply();
    },
    yielding(on) {
      if (on === yielding) return;
      yielding = on;
      apply();
    },
  };
}
