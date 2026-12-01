// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V18 and V19; the
// composite's §6, "A quiet machine"): the sheet's records watched from outside the spine while the spine is not loaded,
// so a question asked in a terminal session on a machine where nothing is open is still counted and pushed. A terminal
// session's question is a line in a file, the spine's sheet service is the only reader of the records, and the spine is
// released when the machine is quiet; so a record that changed while it is released is an event that loads it
// (`ensure('event')`, which wakes no engine host), and the service's first scan then tells the notifier what each sheet
// holds.
//
// It reads no record (the parent's X5: it is no second reader): it lists the records by the service's own rule
// (`listRecords`) and compares each one's stamp (`recordStamp`, the service's) with the stamp the notifier keeps for it
// (`kept`): a record whose stamp is not the kept one, a record with none kept, or a kept one that is gone, is a
// difference; nothing kept at all is one too (V19: the first start of a build that counts takes its baseline at once,
// not at the first question after it). It follows the sheet's root with `watchTree` under the service's prune, and makes
// a slow pass that does not depend on file events (`SHEET_WATCH_POLL_MS`), since a lost event here is a lost push.
//
// A difference is retired only by its disposition (the notifier taking that record's stamp), never by having asked:
// while the same set of differences stands, a load is asked again on a backoff in elapsed time (one minute, doubling to a
// cap of ten), written to `retry` before each ask, so a load that was refused, yielded, or left the binding unreadable is
// tried again with no change on disk, and a daemon started again after every release does not ask at once for what it
// already asked for. A pass that finds no difference clears it. A pass that fails (its write refused) is logged, and the
// next one tries again.
import { createHash } from 'node:crypto';
import type { SheetRetry } from '../endpoint/index';
import { watchTree, type WatchTreeHandle } from '@shared/fs/watch-tree';
import { listRecords, pruneSheetDirectory, recordStamp, sheetRoot } from '../services/sheet/reader';
import { SHEET_TIMING } from '../services/sheet/timing';

/** The slow pass, whatever the file events say. */
export const SHEET_WATCH_POLL_MS = 60_000;
/** The first wait before a load is asked again for the same differences; it doubles each time. */
export const SHEET_WATCH_RETRY_MS = 60_000;
/** The longest wait between two asks for the same differences. */
export const SHEET_WATCH_RETRY_CAP_MS = 10 * 60_000;

export type SheetWatchDeps = {
  /** The sminos home, as the page server finds it (null: none here, and nothing is watched). */
  home: Promise<string | null>;
  /** Per engine session, the stamp the notifier kept; null: nothing kept (V19). */
  kept: () => ReadonlyMap<string, string> | null;
  /** The spine's state is `loaded` or `loading`: its own service follows the records then. */
  loaded: () => boolean;
  /** Asks for a load that wakes no engine host (`spine.ensure('event')`, its refusal logged and swallowed). */
  load: () => void;
  /** Where the backoff is kept (`sheet-counted.json`'s `retry`). */
  retry: { get(): SheetRetry | null; set(retry: SheetRetry | null): void };
  watch?: typeof watchTree;
  pollMs?: number;
  now?: () => number;
  log(line: string): void;
};

/** How long after `retry.at` the same differences are asked for again. */
export const retryWaitMs = (tries: number): number => Math.min(SHEET_WATCH_RETRY_MS * 2 ** Math.max(0, tries - 1), SHEET_WATCH_RETRY_CAP_MS);

/** Starts the watch; returns its stop. */
export function watchSheets(deps: SheetWatchDeps): () => void {
  const now = deps.now ?? Date.now;
  const watch = deps.watch ?? watchTree;
  let stopped = false;
  let home: string | null = null;
  let watcher: WatchTreeHandle | null = null;
  let debounce: ReturnType<typeof setTimeout> | null = null;
  let passing = false;
  let again = false;

  // The root followed while it exists; looked for again at each pass while it does not (or its watch failed).
  const arm = () => {
    if (watcher !== null || stopped || home === null) return;
    try {
      watcher = watch(sheetRoot(home), { prune: pruneSheetDirectory }, () => {
        if (debounce !== null) clearTimeout(debounce);
        debounce = setTimeout(() => {
          debounce = null;
          void pass();
        }, SHEET_TIMING.debounceMs);
        debounce.unref?.();
      });
      watcher.on('error', () => {
        watcher?.close();
        watcher = null;
      });
    } catch {
      watcher = null; // no root yet
    }
  };

  const differences = async (sminos: string): Promise<string[] | null> => {
    let listed: string[];
    try {
      listed = await listRecords(sminos);
    } catch (error) {
      deps.log(`[sheet watch] the sheet's records could not be listed (${(error as Error).message}); looked at again at the next pass`);
      return null;
    }
    const kept = deps.kept();
    if (kept === null) return ['nothing kept'];
    const found: string[] = [];
    for (const session of listed) {
      const stamp = await recordStamp(sminos, session);
      if (kept.get(session) !== stamp) found.push(`${session} ${stamp}`);
    }
    for (const session of kept.keys()) if (!listed.includes(session)) found.push(`${session} gone`);
    return found.sort();
  };

  async function pass(): Promise<void> {
    if (stopped) return;
    if (passing) {
      again = true;
      return;
    }
    passing = true;
    try {
      do {
        again = false;
        if (deps.loaded() || home === null) return;
        arm();
        const found = await differences(home);
        if (stopped || found === null || deps.loaded()) return;
        const retry = deps.retry.get();
        if (found.length === 0) {
          if (retry !== null) deps.retry.set(null);
          continue;
        }
        const of = createHash('sha256').update(found.join('\n')).digest('base64url');
        const at = now();
        if (retry !== null && retry.of === of && at < retry.at + retryWaitMs(retry.tries)) continue;
        const tries = retry !== null && retry.of === of ? retry.tries + 1 : 1;
        deps.retry.set({ of, at, tries });
        deps.log(`[sheet watch] ${found.length} sheet record(s) changed while the spine is not loaded; loading it (ask ${tries})`);
        deps.load();
      } while (again && !stopped);
    } catch (error) {
      // the backoff's write refused (the endpoint's state), or the load's ask threw: the next pass tries again
      deps.log(`[sheet watch] a pass failed (${(error as Error).message}); tried again at the next pass`);
    } finally {
      passing = false;
    }
  }

  const poll = setInterval(() => void pass(), deps.pollMs ?? SHEET_WATCH_POLL_MS);
  poll.unref?.();
  void deps.home.then(
    (resolved) => {
      if (stopped || resolved === null) return;
      home = resolved;
      void pass();
    },
    (error: unknown) => deps.log(`[sheet watch] no sminos home to watch (${(error as Error).message})`),
  );
  return () => {
    stopped = true;
    clearInterval(poll);
    if (debounce !== null) clearTimeout(debounce);
    watcher?.close();
    watcher = null;
  };
}
