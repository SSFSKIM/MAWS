// The person's own messages sminos gave up on (doperpowers#1050; its `types/undelivered/`): the listing
// `$SMINOS_HOME/undelivered/undelivered.json`, rewritten whole, by a rename, when one is. An entry names a reply handed to
// the words door by its `key`, or a `sminos send` by the `id` that printed. It lists only what is known not to have
// arrived. Read as the held listing is (../sheet/held.ts): a boundary, watched by its directory with no timer.
import { join } from 'node:path';
import { z } from 'zod';
import { readBoundedFile } from '../fs/bounded-file';
import { watchListing } from '../sheet/held';
import type { UndeliveredEnd } from './replies';

const MAX_BYTES = 1024 * 1024;
const EntrySchema = z.object({
  key: z.string().optional(),
  id: z.string().optional(),
  session: z.string().min(1),
  outcome: z.enum(['failed', 'ended', 'expired', 'refused'] satisfies UndeliveredEnd[]).catch('failed'), // one a later sminos adds is a failure all the same
  at: z.string(),
});
const ListingSchema = z.object({ v: z.literal(1), undelivered: z.array(EntrySchema) });
export type Undelivered = z.infer<typeof EntrySchema>;

/** The listing under `home`, the newest last: no file is none; null where it cannot be read. */
export async function readUndelivered(home: string): Promise<Undelivered[] | null> {
  try {
    const read = ListingSchema.safeParse(JSON.parse(await readBoundedFile(join(home, 'undelivered', 'undelivered.json'), { maxBytes: MAX_BYTES, noLink: true, ownOnly: true })));
    return read.success ? read.data.undelivered : null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null;
  }
}

/** Tells the listing as it stands, and again whenever it changed. */
export function followUndelivered({ home, tell, log }: { home: Promise<string | null>; tell(listing: readonly Undelivered[]): void | Promise<void>; log(line: string): void }): { stop(): void } {
  let stopped = false;
  let watcher: { close(): void } | null = null;
  let last: string | null = null;
  let reading: Promise<void> | null = null;
  let again = false;
  async function read(from: string): Promise<void> {
    do {
      again = false;
      const listing = await readUndelivered(from);
      const text = JSON.stringify(listing);
      if (stopped || listing === null || text === last) continue;
      last = text;
      await tell(listing);
    } while (again && !stopped);
  }
  const look = (from: string) => {
    if (reading !== null) return void (again = true);
    reading = read(from)
      .catch((error: unknown) => log(`[undelivered] the listing was not taken: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => (reading = null));
  };
  void home
    .then((found) => {
      if (found === null || stopped) return;
      watcher = watchListing(join(found, 'undelivered'), () => look(found));
      look(found);
    })
    .catch(() => {});
  return {
    stop() {
      stopped = true;
      watcher?.close();
    },
  };
}
