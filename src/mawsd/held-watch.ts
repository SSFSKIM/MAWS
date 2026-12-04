// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-19): sminos's held listing watched from
// outside the spine, so a message to a session MAWS released is still answered by a start while the spine is released
// (the app closed, the machine quiet). The spine's held reader (services/sessions/held-reader.ts) is what starts a
// session; this only loads the spine for it, as an event that wakes no engine host (`ensure('event')`): the reader asks
// for the host only when it has a session to start.
//
// It watches the listing as the reader does (services/sheet/held.ts `watchHeld`: a directory watch, no timer), and reads
// it at a change. A load is asked only for a held event it has not seen before (by session and key), so an event the
// spine will not act on (a session archived, another machine's) costs one load, and the spine's quiet release stands
// after it. What it has seen is kept (`asked`, in mawsd's directory) so a daemon started again does not load for it once
// more; an event seen while the spine is loaded is the reader's, and seen too. The set is the listing's: an event no
// longer listed is forgotten.
import { readHeld, watchHeld, type HeldEntry } from '../services/sheet/held';

export interface HeldWatchDeps {
  home(): Promise<string | null>;
  loaded(): boolean; // the spine is loaded or loading: its reader follows the listing then
  load(): void; // `spine.ensure('event')`, its refusal logged and swallowed
  asked: { get(): readonly string[]; set(keys: string[]): void }; // what was seen, kept across the daemon's starts
  watch?: typeof watchHeld;
  read?: (home: string) => Promise<HeldEntry[] | null>;
  log(line: string): void;
}

/** Starts the watch; returns its stop. */
export function watchHeldForSpine(deps: HeldWatchDeps): () => void {
  const read = deps.read ?? readHeld;
  let stopped = false;
  let watcher: { close(): void } | null = null;
  let reading = false;
  let again = false;

  async function changed(home: string): Promise<void> {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    try {
      do {
        again = false;
        const entries = await read(home);
        if (stopped || entries === null) continue; // unreadable: nothing to act on
        const keys = entries.map(({ session, key }) => `${session} ${key}`);
        const seen = new Set(deps.asked.get());
        const fresh = keys.filter((key) => !seen.has(key));
        if (fresh.length === 0 && keys.length === seen.size) continue;
        deps.asked.set([...new Set(keys)]);
        if (fresh.length === 0 || deps.loaded()) continue;
        deps.log(`[held watch] sminos holds ${fresh.length} message${fresh.length === 1 ? '' : 's'} for a session MAWS released: the spine is loaded for them`);
        deps.load();
      } while (again && !stopped);
    } catch (error) {
      deps.log(`[held watch] the listing was not read: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      reading = false;
    }
  }

  void deps
    .home()
    .then((home) => {
      if (home === null || stopped) return;
      watcher = (deps.watch ?? watchHeld)(home, () => void changed(home));
      void changed(home); // what was held before the daemon started
    })
    .catch(() => {});

  return () => {
    stopped = true;
    watcher?.close();
    watcher = null;
  };
}
