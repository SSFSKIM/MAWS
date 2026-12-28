// RW6: the intentions' file, `<userData>/intents/intents.json` (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md, "On
// disk"): every record of something that may have left, and never a word of what it says. Written whole beside itself and
// renamed over, one write at a time; a caller hears of the first write that began after it asked, so writes asked for
// together are one. `sync`, and every write while something is out to another machine: on the platter, and in its place,
// before it is answered; else it outlives this process, not a power loss, and costs about a millisecond.
//
// A file that doesn't read is set aside and said in the log: its messages can't be asked about any more, and the app
// goes on sending.
//
// `waiting`: the records of messages that wait, or waited and still have their words on this Mac's disk (./waits.ts), whole.
// One of them that may have left is in `intents` too, as it was always written there: a version put back that doesn't know
// `waiting` passes it by, and still knows what may have left.
import { access, mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import * as z from 'zod';

/** A terminal of this Mac: its delivery's, whose end the terminals' driver may name when no ledger can. */
const KeySchema = z.strictObject({ writer: z.string(), seq: z.number() });
export const KeptAttemptSchema = z.union([
  /** No ledger can answer for it: its lost answer is final. */
  z.strictObject({ plain: z.literal(true), name: z.string(), key: KeySchema.optional() }),
  z.strictObject({
    opId: z.string(),
    opCreated: z.string(),
    /** Whose ledger holds it: `machine` this Mac's services', the others as the link names them. */
    executor: z.enum(['engine-host', 'sminos', 'machine', 'endpoint', 'pty-host']),
    ledger: z.string().nullable(),
    name: z.string(), // the command it went as
    key: KeySchema.optional(),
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
  hidden: z.boolean(),
  after: z.boolean(),
  less: z.boolean(),
  why: z.string().nullable(),
  messageUuid: z.string().nullable(),
  queueId: z.string().nullable(),
  request: z.string().nullable(),
  appearance: z.string().nullable(),
  lane: z.enum(['A', 'B']).nullable(),
  attempt: KeptAttemptSchema.nullable(),
});
type Written = z.infer<typeof KeptIntentSchema>;

const WaitSchema = z.object({
  /** When its wait ends. */
  until: z.number(),
  /** Whose session it is: a terminal's (A) or an app's. */
  lane: z.enum(['A', 'B']),
  /** What its words are kept under: the standing's mark, and whom and what it is bound to (../keep/). */
  mark: z.string(),
  binding: z.string(),
  /** Where the conversation stood in the view it was written in; null: it can only ask. */
  point: z.object({ name: z.string(), mark: z.string() }).nullable(),
  back: z.boolean(),
});
export type KeptWait = z.infer<typeof WaitSchema>;
const KeptWaitingSchema = z.object({ ...KeptIntentSchema.shape, stands: z.enum([...KeptIntentSchema.shape.stands.options, 'waits', 'asks', 'not-sent']), wait: WaitSchema });
/** A record as it is written down; `wait` of one whose words are on the disk. */
export type KeptIntent = Written | z.infer<typeof KeptWaitingSchema>;
const waits = (one: KeptIntent): one is z.infer<typeof KeptWaitingSchema> => 'wait' in one;

export interface IntentStore {
  load(): Promise<KeptIntent[]>;
  /** Whether `load` found that records are missing: the file, or one of a message that waits, didn't read. */
  readonly partial?: boolean;
  /** What `now` says as the write begins; rejected where it could not be written. */
  save(now: () => KeptIntent[], sync: boolean): Promise<void>;
  /** Whether what a next run would read may still send that message by itself: a write that was refused says nothing of what is there. */
  armed(id: string): boolean;
}

const goesByItself = (one: KeptIntent): boolean => waits(one) && one.stands === 'waits' && one.wait.point !== null;

/** Such a record without its `wait`, as an older version reads it. */
const PlainSchema = z.object(KeptIntentSchema.shape);

const FileSchema = z.object({ version: z.literal(1), intents: z.array(z.unknown()), waiting: z.array(z.unknown()).default([]) });

/** The two lists of the file. */
function written(all: readonly KeptIntent[]): { intents: Written[]; waiting: KeptIntent[] } {
  const waiting = all.filter(waits);
  const intents = all.flatMap((one) => {
    if (!waits(one)) return [one];
    const plain = PlainSchema.safeParse(one);
    return plain.success ? [plain.data] : [];
  });
  return { intents, waiting };
}

export function intentStore(path: string, log: (line: string) => void): IntentStore {
  type Waiter = { sync: boolean; done(): void; failed(error: unknown): void };
  let waiting: Waiter[] = [];
  let latest: (() => KeptIntent[]) | null = null;
  let writing = false;
  let partial = false;
  /** The ids of those that go by themselves in a file that a next run may read: the last one that is surely there, or any that took its place since. */
  let there = new Set<string>();
  const aside = async () => {
    partial = true;
    log(`${path} does not read as a file of this app's: set aside`);
    await rename(path, `${path}.unread`).catch(() => {});
  };

  async function write(text: string, sync: boolean, armed: Set<string>): Promise<void> {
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
    for (const id of armed) there.add(id);
    if (!sync) return;
    const directory = await open(dirname(path), 'r');
    try {
      await directory.sync(); // the rename itself
    } finally {
      await directory.close();
    }
    there = armed;
  }

  async function drain(): Promise<void> {
    if (writing) return;
    writing = true;
    while (waiting.length > 0) {
      const asked = waiting;
      waiting = [];
      try {
        const intents = latest!();
        const { waiting: kept, ...file } = written(intents);
        await write(JSON.stringify({ version: 1, ...file, ...(kept.length > 0 && { waiting: kept }) }), asked.some((one) => one.sync) || intents.some((one) => one.stands === 'out' && one.machine !== null), new Set(intents.filter(goesByItself).map(({ id }) => id)));
        for (const one of asked) one.done();
      } catch (error) {
        for (const one of asked) one.failed(error);
      }
    }
    writing = false;
  }

  return {
    get partial() {
      return partial;
    },
    async load() {
      let text: string;
      try {
        text = await readFile(path, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          log(`${path} does not read: ${(error as Error).message}`);
          await aside();
        } else if (await access(`${path}.unread`).then(() => true, () => false)) partial = true; // set aside, and the run that did ended before it wrote another
        return [];
      }
      try {
        const kept = new Map<string, KeptIntent>();
        const file = FileSchema.parse(JSON.parse(text));
        for (const [schema, list] of [[KeptIntentSchema, file.intents], [KeptWaitingSchema, file.waiting]] as const) {
          for (const one of list) {
            const read = schema.safeParse(one);
            if (read.success) kept.set(read.data.id, read.data);
            else {
              log('a record of a message does not read, and is let go');
              partial ||= list === file.waiting;
            }
          }
        }
        there = new Set([...kept.values()].filter(goesByItself).map(({ id }) => id));
        return [...kept.values()];
      } catch {
        await aside();
        return [];
      }
    },
    armed: (id) => there.has(id),
    save: (now, sync) =>
      new Promise<void>((done, failed) => {
        latest = now;
        waiting.push({ sync, done, failed });
        void drain();
      }),
  };
}
