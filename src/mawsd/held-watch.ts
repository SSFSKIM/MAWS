// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-19): sminos's held listing watched from
// outside the spine, so a message to a session MAWS released is still answered by a start while the spine is released
// (the app closed, the machine quiet). The spine's held reader (services/sessions/held-reader.ts) is what starts a
// session; this only loads the spine for it, as an event that wakes no engine host (`ensure('event')`): the reader asks
// for the host only when it has a session to start.
//
// It watches the listing as the reader does (services/sheet/held.ts `watchHeld`: a directory watch, no timer), and reads
// it at a change, at its start, and when the spine has released. A held event (`heldKey`) is pending until the reader
// took it or passed it (the reader's record, HELD_TAKEN_FILE in the profile): a load the daemon refused, a load that
// failed, or a spine that released before its reader judged the event, leaves it pending, and it is asked for again at
// the next of those moments. Each pending event is asked for at most MAX_LOADS_PER_EVENT times (`asked`, kept in mawsd's
// directory so a daemon started again counts on), so an event the reader never settles cannot keep the spine loading:
// a load that failed counts as one that loaded (its failure sets the spine cold, which asks again at once), and only a
// refusal, which waits for a change outside (the lock's holder gone, the app yielded to exited), does not. Only listed
// events are counted; nothing is asked while the spine is loaded or loading, its reader being at work.
import { heldKey, readHeld, watchHeld, type HeldEntry, type HeldTaken } from '../services/sheet/held';

export const MAX_LOADS_PER_EVENT = 3;

export interface HeldWatchDeps {
  home(): Promise<string | null>;
  loaded(): boolean; // the spine is loaded or loading: its reader follows the listing then
  load(): Promise<'loaded' | 'refused'>; // `spine.ensure('event')`: 'refused' where the daemon refused it or yielded; rejects where it failed
  taken(): Promise<HeldTaken>; // the reader's record of what it took or passed
  asked: { get(): Readonly<Record<string, number>>; set(asked: Record<string, number>): void }; // the loads asked per event, kept across the daemon's starts
  watch?: typeof watchHeld;
  read?: (home: string) => Promise<HeldEntry[] | null>;
  log(line: string): void;
}

export interface HeldWatch {
  spineReleased(): void; // the spine released (or its load ended unloaded): what is still pending is asked for again
  stop(): void;
}

export function watchHeldForSpine(deps: HeldWatchDeps): HeldWatch {
  const read = deps.read ?? readHeld;
  let stopped = false;
  let home: string | null = null;
  let watcher: { close(): void } | null = null;
  let checking = false;
  let again = false;

  async function check(): Promise<void> {
    if (home === null || stopped) return;
    if (checking) {
      again = true;
      return;
    }
    checking = true;
    try {
      do {
        again = false;
        await once(home);
      } while (again && !stopped);
    } catch (error) {
      deps.log(`[held watch] the listing was not read: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      checking = false;
    }
  }

  async function once(dir: string): Promise<void> {
    const entries = await read(dir);
    if (stopped || entries === null) return; // unreadable: nothing to act on
    const listed = new Set(entries.map(heldKey));
    const before = deps.asked.get();
    const asked = Object.fromEntries(Object.entries(before).filter(([key]) => listed.has(key)));
    if (Object.keys(asked).length !== Object.keys(before).length) deps.asked.set(asked);
    if (listed.size === 0 || deps.loaded()) return;
    const taken = await deps.taken();
    if (stopped || deps.loaded()) return;
    const settled = new Set([...Object.keys(taken.started), ...taken.passed]);
    const pending = [...listed].filter((key) => !settled.has(key) && (asked[key] ?? 0) < MAX_LOADS_PER_EVENT);
    if (pending.length === 0) return;
    deps.log(`[held watch] sminos holds ${pending.length} message${pending.length === 1 ? '' : 's'} for a session MAWS released: the spine is loaded for them`);
    const counted = () => {
      const now = { ...deps.asked.get() };
      for (const key of pending) now[key] = (now[key] ?? 0) + 1;
      deps.asked.set(now);
    };
    let answer: 'loaded' | 'refused';
    try {
      answer = await deps.load();
    } catch (error) {
      counted();
      return deps.log(`[held watch] the spine's load failed (${error instanceof Error ? error.message : String(error)}); counted, and asked again while the bound allows`);
    }
    if (answer === 'refused') return deps.log('[held watch] the spine is not loadable now (refused, or yielded to an app); asked again at the next change');
    counted();
  }

  void deps
    .home()
    .then((found) => {
      if (found === null || stopped) return;
      home = found;
      watcher = (deps.watch ?? watchHeld)(found, () => void check());
      void check(); // what was held before the daemon started
    })
    .catch(() => {});

  return {
    spineReleased: () => void check(),
    stop() {
      stopped = true;
      watcher?.close();
      watcher = null;
    },
  };
}
