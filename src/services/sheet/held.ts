// What sminos holds for the sessions MAWS released (MAWS #974; doperpowers `sminos/types/released/`, sminos 1.81.0): the
// listing `$SMINOS_HOME/released/held.json`, which the sminos daemon rewrites whole, by a rename, whenever the set
// changes. No file is nothing held. One entry per held event, never its text: the engine session it is addressed to,
// the project whose log holds it, its key there (`<writer>:<seq>`), its kind and when it was owed.
//
// The watch is a directory watch and nothing else: no timer and no read of its own. It watches `released/` when that
// exists, and otherwise the nearest of its ancestors that does, moving down as each directory on the way appears, so a
// machine with no listing (or no sminos) costs one idle directory watch. Every event in `released/` is a change (the
// rename names the temporary file and the listing alike); the directory removed moves the watch up again and is a
// change too (the file went with it). The caller reads the file at a change.
//
// The file is another program's, so it is read as a boundary (the L4 panel's scalpel-2#7 and #8): only this user's own
// regular file of at most HELD_MAX_BYTES, opened without following a symlink and without blocking (a FIFO there would
// otherwise hold a watch pass, and every pass after it, until a writer came), as the load probe reads its switch file
// (src/shared/perf/load-probe.ts); and held to the producer's schema (doperpowers
// `sminos/types/released/schema/held.schema.json`), each held event listed once.
import { constants, existsSync, statSync, watch as fsWatch, type FSWatcher } from 'node:fs';
import { open, readFile, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const HELD_DIR = 'released';
export const HELD_FILE = 'held.json';
export const HELD_MAX_BYTES = 1024 * 1024; // some five thousand entries of about two hundred bytes: past it, no listing sminos writes

// The schema's own patterns: `session` a lower-case UUID, `key` its writer, a colon and a seq counted from 1
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^.+:[1-9][0-9]*$/;
const HeldEntrySchema = z.strictObject({ session: z.string().regex(SESSION), project: z.string().min(1), key: z.string().regex(KEY), kind: z.enum(['say', 'send']), owed: z.string().min(1) });
const HeldListingSchema = z.strictObject({ v: z.literal(1), held: z.array(HeldEntrySchema) });

export type HeldEntry = z.infer<typeof HeldEntrySchema>;

export const heldPath = (home: string): string => join(home, HELD_DIR, HELD_FILE);

/**
 * The entries of a listing, each held event once (its first entry: `heldKey`, so that one event counts one start), or
 * null for one MAWS cannot read (another version, another shape, not JSON).
 */
export function parseHeld(text: string): HeldEntry[] | null {
  let parsed;
  try {
    parsed = HeldListingSchema.safeParse(JSON.parse(text));
  } catch {
    return null;
  }
  if (!parsed.success) return null;
  const seen = new Set<string>();
  return parsed.data.held.filter((entry) => {
    const key = heldKey(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The listing under `home`: no file is nothing held; null where it cannot be read, or is not this user's own regular file within the bound. */
export async function readHeld(home: string): Promise<HeldEntry[] | null> {
  let handle: FileHandle;
  try {
    handle = await open(heldPath(home), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null; // a symlink is ELOOP
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || (process.getuid !== undefined && stat.uid !== process.getuid()) || stat.size > HELD_MAX_BYTES) return null;
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
      if (length === buffer.length) return null; // grown past what it said: no listing written whole
    }
    return parseHeld(buffer.subarray(0, length).toString('utf8'));
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * A held event's identity: the engine session it is held for, its project and its key there. A key alone is not one:
 * a `<writer>:<seq>` is numbered in its project's log (another project reuses it), and one directed `say` to two
 * released sessions is held once for each.
 */
export const heldKey = (entry: Pick<HeldEntry, 'session' | 'project' | 'key'>): string => JSON.stringify([entry.session, entry.project, entry.key]);

/**
 * What the spine's held reader did with the events listed (services/sessions/held-reader.ts), kept in the profile so
 * that mawsd's watch, which loads a released spine for a held event (mawsd/held-watch.ts), stops asking for an event
 * only once the reader took it or found it nothing to act on: `started`, the starts each event's key brought (at most
 * two), and `passed`, the events judged nothing to start for. Only listed events are kept.
 */
export const HELD_TAKEN_FILE = 'held-taken.json';
export interface HeldTaken {
  started: Record<string, number>;
  passed: string[];
}
const HeldTakenSchema = z.object({ v: z.literal(1), started: z.record(z.string(), z.number().int().nonnegative()), passed: z.array(z.string()) });

/** The kept record in a file's text: anything unreadable is nothing taken. */
export function parseHeldTaken(text: string): HeldTaken {
  try {
    const parsed = HeldTakenSchema.safeParse(JSON.parse(text));
    return parsed.success ? { started: parsed.data.started, passed: parsed.data.passed } : { started: {}, passed: [] };
  } catch {
    return { started: {}, passed: [] };
  }
}

export const serializeHeldTaken = (taken: HeldTaken): string => JSON.stringify({ v: 1, ...taken });

/** The kept record at `path`; none is nothing taken. */
export async function readHeldTaken(path: string): Promise<HeldTaken> {
  return readFile(path, 'utf8').then(parseHeldTaken, () => ({ started: {}, passed: [] }));
}

export interface HeldWatchIo {
  watch(path: string, listener: () => void): Pick<FSWatcher, 'close' | 'on'>;
  exists(path: string): boolean;
  identity(path: string): number | null; // the directory's inode, null where it is gone
}

const realIo: HeldWatchIo = {
  watch: (path, listener) => fsWatch(path, { persistent: false }, listener),
  exists: existsSync,
  identity: (path) => {
    try {
      return statSync(path).ino;
    } catch {
      return null;
    }
  },
};

/** Watches the listing under `home`, calling `onChange` at each change of it. */
export function watchHeld(home: string, onChange: () => void, io: HeldWatchIo = realIo): { close(): void } {
  const target = join(home, HELD_DIR);
  let watcher: Pick<FSWatcher, 'close'> | null = null;
  let closed = false;

  // the directory on the way to `target` that exists and is nearest to it
  const nearest = (): string => {
    let dir = target;
    while (!io.exists(dir) && dirname(dir) !== dir) dir = dirname(dir);
    return dir;
  };

  // The watch on the nearest directory, as it is now. A directory that goes between the look and the watch (ENOENT) is
  // looked for again, a level up at worst, so the loop ends at the root; anything else unwatchable is left unwatched (no
  // fallback timer, by design: MAWS #974, no polling). The directory's identity is kept, so one replaced under the watch
  // (a new `released/` renamed over it) is told by the old one's last event and watched anew.
  function arm(): void {
    watcher?.close();
    watcher = null;
    for (let tries = 0; !closed && tries < 64; tries += 1) {
      const dir = nearest();
      const identity = io.identity(dir);
      try {
        const opened = io.watch(dir, () => {
          if (closed || watcher !== opened) return;
          if (dir === target) {
            if (io.identity(target) !== identity) arm(); // removed or replaced: up again, or onto the new one
            onChange();
          } else if (nearest() !== dir) {
            arm(); // a directory on the way appeared: down
            if (io.exists(target)) onChange(); // the listing may have come with it
          }
        });
        opened.on('error', () => {
          if (watcher === opened) arm();
        });
        watcher = opened;
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return;
      }
    }
  }

  arm();
  return {
    close() {
      closed = true;
      watcher?.close();
      watcher = null;
    },
  };
}
