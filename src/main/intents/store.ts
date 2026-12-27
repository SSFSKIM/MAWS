// RW6: the intentions' file, `<userData>/intents/intents.json` (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md, "On
// disk"): every record of something that may have left, and never a word of what it says. Written whole beside itself and
// renamed over, one write at a time; a caller hears of the first write that began after it asked, so writes asked for
// together are one. `sync`: on the platter before it is answered, for what goes to another machine; else it outlives this
// process, not a power loss, and costs about a millisecond.
//
// A file that doesn't read is set aside and said in the log: its messages can't be asked about any more, and the app
// goes on sending.
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import * as z from 'zod';

export const KeptAttemptSchema = z.union([
  /** No ledger can answer for it: its lost answer is final. */
  z.strictObject({ plain: z.literal(true), name: z.string() }),
  z.strictObject({
    opId: z.string(),
    opCreated: z.string(),
    /** Whose ledger holds it: `machine` this Mac's services', the others as the link names them. */
    executor: z.enum(['engine-host', 'sminos', 'machine', 'endpoint', 'pty-host']),
    ledger: z.string().nullable(),
    name: z.string(), // the command it went as
    key: z.strictObject({ writer: z.string(), seq: z.number() }).optional(), // a terminal of this Mac: its delivery's
  }),
]);
export type KeptAttempt = z.infer<typeof KeptAttemptSchema>;
export type KeptOp = Exclude<KeptAttempt, { plain: true }>;
export const isPlain = (attempt: KeptAttempt): attempt is Extract<KeptAttempt, { plain: true }> => 'plain' in attempt;

export const KeptIntentSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(['message', 'stop', 'answer']),
  to: z.string(),
  machine: z.string().nullable(),
  pressedAt: z.number(),
  stands: z.enum(['out', 'taken', 'landed', 'unknown']),
  conversation: z.string().nullable(),
  /** The name its machine stated for that branch of the conversation at the press (../sessions/stated.ts); null where it stated none. */
  named: z.string().nullable(),
  draft: z.string().nullable(),
  doubt: z.boolean(),
  why: z.string().nullable(),
  messageUuid: z.string().nullable(),
  queueId: z.string().nullable(),
  request: z.string().nullable(),
  attempt: KeptAttemptSchema.nullable(),
});
export type KeptIntent = z.infer<typeof KeptIntentSchema>;

export interface IntentStore {
  load(): Promise<KeptIntent[]>;
  /** What `now` says as the write begins; rejected where it could not be written. */
  save(now: () => KeptIntent[], sync: boolean): Promise<void>;
}

const FileSchema = z.object({ version: z.literal(1), intents: z.array(z.unknown()) });

export function intentStore(path: string, log: (line: string) => void): IntentStore {
  type Waiter = { sync: boolean; done(): void; failed(error: unknown): void };
  let waiting: Waiter[] = [];
  let latest: (() => KeptIntent[]) | null = null;
  let writing = false;

  async function write(text: string, sync: boolean): Promise<void> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const beside = `${path}.new`;
    const file = await open(beside, 'w', 0o600);
    try {
      await file.writeFile(text);
      if (sync) await file.sync();
    } finally {
      await file.close();
    }
    await rename(beside, path);
  }

  async function drain(): Promise<void> {
    if (writing) return;
    writing = true;
    while (waiting.length > 0) {
      const asked = waiting;
      waiting = [];
      try {
        await write(JSON.stringify({ version: 1, intents: latest!() }), asked.some((one) => one.sync));
        for (const one of asked) one.done();
      } catch (error) {
        for (const one of asked) one.failed(error);
      }
    }
    writing = false;
  }

  return {
    async load() {
      let text: string;
      try {
        text = await readFile(path, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`${path} does not read: ${(error as Error).message}`);
        return [];
      }
      try {
        const kept: KeptIntent[] = [];
        for (const one of FileSchema.parse(JSON.parse(text)).intents) {
          const read = KeptIntentSchema.safeParse(one);
          if (read.success) kept.push(read.data);
          else log('a record of a message does not read, and is let go');
        }
        return kept;
      } catch {
        log(`${path} is no file of this app's: set aside`);
        await rename(path, `${path}.unread`).catch(() => {});
        return [];
      }
    },
    save: (now, sync) =>
      new Promise<void>((done, failed) => {
        latest = now;
        waiting.push({ sync, done, failed });
        void drain();
      }),
  };
}
