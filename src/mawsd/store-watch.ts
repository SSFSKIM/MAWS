// The hosted store's watch outside the spine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1, "The
// watch outside the spine"): a helper a kind builds its `watch` from. It follows directories with `watchTree` under the
// kind's own prune, waits for a burst of events to settle, and looks again for a root that is not there yet. It keeps
// nothing on disk and decides nothing: it only tells the engine to compare stamps sooner. A lost file event costs at
// most the engine's slow pass, which compares stamps on its own clock.
import { watchTree, type WatchTreeHandle } from '@shared/fs/watch-tree';

/** How long a burst of file events must be quiet before the kind is told. */
export const STORE_WATCH_DEBOUNCE_MS = 100;
/** How often a root that is not there yet (or whose watch failed) is looked for again. */
export const STORE_WATCH_ROOT_MS = 60_000;

export type StoreWatchOptions = {
  /** The directories to follow; one that does not exist yet is looked for again. */
  roots: readonly string[];
  /** A directory, relative to its root, never walked or watched (the kind's own rule). */
  prune?(dir: string): boolean | Promise<boolean>;
  watch?: typeof watchTree;
  debounceMs?: number;
  rootMs?: number;
};

/** Follows `roots` and calls `changed` once a burst of events settles; returns its stop. */
export function watchStore(options: StoreWatchOptions, changed: () => void): () => void {
  const watch = options.watch ?? watchTree;
  const debounceMs = options.debounceMs ?? STORE_WATCH_DEBOUNCE_MS;
  const watchers = new Map<string, WatchTreeHandle>();
  let debounce: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let first = true;

  const tell = () => {
    if (debounce !== null) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      if (!stopped) changed();
    }, debounceMs);
    debounce.unref?.();
  };

  const arm = () => {
    for (const root of options.roots) {
      if (stopped || watchers.has(root)) continue;
      try {
        const watcher = watch(root, { prune: options.prune }, tell);
        watcher.on('error', () => {
          watcher.close();
          if (watchers.get(root) === watcher) watchers.delete(root);
          tell(); // what changed while it failed is the stamp's to say
        });
        watchers.set(root, watcher);
        if (!first) tell(); // a root that appeared later may hold what changed before it was followed
      } catch {
        // no root yet: looked for again
      }
    }
  };

  arm();
  first = false;
  const again = setInterval(arm, options.rootMs ?? STORE_WATCH_ROOT_MS);
  again.unref?.();
  return () => {
    stopped = true;
    clearInterval(again);
    if (debounce !== null) clearTimeout(debounce);
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  };
}
