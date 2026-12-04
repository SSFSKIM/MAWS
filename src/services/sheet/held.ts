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
import { existsSync, watch as fsWatch, type FSWatcher } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const HELD_DIR = 'released';
export const HELD_FILE = 'held.json';

const HeldEntrySchema = z.strictObject({ session: z.string().min(1), project: z.string().min(1), key: z.string().min(1), kind: z.enum(['say', 'send']), owed: z.string().min(1) });
const HeldListingSchema = z.object({ v: z.literal(1), held: z.array(HeldEntrySchema) });

export type HeldEntry = z.infer<typeof HeldEntrySchema>;

export const heldPath = (home: string): string => join(home, HELD_DIR, HELD_FILE);

/** The entries of a listing, or null for one MAWS cannot read (another version, another shape, not JSON). */
export function parseHeld(text: string): HeldEntry[] | null {
  try {
    const parsed = HeldListingSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.held : null;
  } catch {
    return null;
  }
}

/** The listing under `home`: no file is nothing held; null where it cannot be read. */
export async function readHeld(home: string): Promise<HeldEntry[] | null> {
  try {
    return parseHeld(await readFile(heldPath(home), 'utf8'));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null;
  }
}

export interface HeldWatchIo {
  watch(path: string, listener: () => void): Pick<FSWatcher, 'close' | 'on'>;
  exists(path: string): boolean;
}

const realIo: HeldWatchIo = {
  watch: (path, listener) => fsWatch(path, { persistent: false }, listener),
  exists: existsSync,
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

  function arm(): void {
    watcher?.close();
    watcher = null;
    if (closed) return;
    const dir = nearest();
    try {
      const opened = io.watch(dir, () => {
        if (closed || watcher !== opened) return;
        if (dir === target) {
          if (!io.exists(target)) arm(); // removed: up again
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
    } catch {
      watcher = null; // nothing watchable: no fallback timer, by design (MAWS #974: no polling)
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
