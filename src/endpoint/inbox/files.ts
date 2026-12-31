// The files the owner opened from the hosted Messages page (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md,
// section 4): the `file` press of the `inbox` kind, and the kind `message-file`, whose records are what those presses sent.
//
// A press names a message and one of its links, and sends one file, as its bytes are when the Mac takes the press. The
// Messages service judges the message and the link; the press check, the signer; the age is judged here, by the machine's
// clock, before the file is looked for and again once it is copied: a press too old then is refused, and never waits.
//
// What is sent is a copy made before the answer, kept with its record under the press's key. So the hub is given the
// bytes the record names whatever becomes of the file since, and a press handed again after a daemon died is answered
// from the copy and never sends a later version. A copy goes at its record's lapse, by a clock of its own (the machine
// may have no link then), and with the enrollment it was made under (state/store.ts, `removeMessageFiles`).
//
// Nothing here logs a path, a name or a message.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { STORE_FILE_MAX_BYTES, type Hex64, type Press, type StoreRecord } from 'org-protocol';
import * as z from 'zod';
import { ATTACHED_HEAD_BYTES, ATTACHED_PAGE_BYTES, kindOfBytes, type AttachedKind } from '@shared/attached-files/kinds';
import { LINKED_KINDS, LINKED_MAX, textJudge } from '@shared/attached-files/linked';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { FILE_KEPT_MS, FILE_PRESS_MS, MESSAGE_FILE_KIND, MESSAGE_FILE_PROJECTION, type FileReceipt, type FileTold, type MessageFileBody } from '@shared/inbox-store/file';
import type { FileLine } from '@shared/inbox-store/press';
import type { InboxSource, MessageLinkedFile } from '@shared/inbox-store/source';
import type { DoorAnswer, DoorContext, KindRead, StoreKind } from '../store/kind';

export type MessageFilesDeps = {
  on: boolean;
  source: Pick<InboxSource, 'file'>;
  /** A private directory for the copies, and the enrollment they are made under; null while there is none. May throw. */
  place(): { dir: string; of: string } | null;
  now(): number;
  log(line: string): void;
};

const KEPT_FILE = 'files.json';
/** What the copies may take of this machine's disk: past it the oldest goes, from the hub too. */
const HELD_MAX = 1024 * 1024 * 1024;
/** And how many: a list of a kind takes 2,500. */
const COUNT_MAX = 1_000;
/** How often a file that is written while it is copied is copied again before its press is told it could not be read. */
const COPIES = 3;

const KeptSchema = z.strictObject({
  press: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().nonnegative(),
  name: z.string().min(1),
  kind: z.enum(LINKED_KINDS),
  changedAt: z.string(),
  lapses: z.number(),
});
type Kept = z.infer<typeof KeptSchema>;
const KeptFileSchema = z.strictObject({ v: z.literal(1), of: z.string(), files: z.array(KeptSchema) });
/** One sent, with its record: the same object at every read, as it never changes (store/kind.ts, on `read`). */
type Sent = Kept & { record: StoreRecord };

const recordId = (press: string): string => `file/${press}`;
/** A copy's own name on the disk: a press's key is the page's. */
const copyName = (press: string): string => createHash('sha256').update(press).digest('hex').slice(0, 32);

function sentOf(kept: Kept): Sent {
  const { press, sha256, bytes, name, kind, changedAt, lapses } = kept;
  const body: MessageFileBody = { v: 1, name, kind, bytes, changedAt };
  return { ...kept, record: { envelope: { v: 1, kind: MESSAGE_FILE_KIND, id: recordId(press), whose: { of: 'machine' }, lapses: new Date(lapses).toISOString(), bytes: bytes === 0 ? [] : [{ sha256, size: bytes, type: kind }] }, body } };
}

const OFF_READ: KindRead = { form: 'whole', status: { on: false, set: null }, records: [] };
const TOO_OLD: DoorAnswer = { is: 'refusal', refusal: 'too-old' };

export class MessageFiles {
  readonly kind: StoreKind;
  readonly #deps: MessageFilesDeps;
  readonly #watchers = new Set<() => void>();
  /** The enrollment what is held was made under; null: nothing was read yet. */
  #of: string | null = null;
  #sent: Sent[] = [];
  /** What the latest stamp was made of. */
  #bound: readonly Sent[] | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: MessageFilesDeps) {
    this.#deps = deps;
    this.kind = {
      name: MESSAGE_FILE_KIND,
      form: 'whole',
      stamp: async () => {
        if (!deps.on) return 'off';
        this.#bound = null;
        if (this.#place() === null) return null;
        this.#bound = [...this.#sent];
        return createHash('sha256').update(JSON.stringify([MESSAGE_FILE_KIND, MESSAGE_FILE_PROJECTION, this.#bound.map(({ press }) => press)])).digest('hex');
      },
      watch: (changed) => {
        this.#watchers.add(changed);
        this.#place(); // what a daemon of before left: the lapsed go, and the rest have their clock again
        return () => void this.#watchers.delete(changed);
      },
      read: async () => {
        if (!deps.on) return OFF_READ;
        return this.#bound === null ? null : { form: 'whole', status: { on: true, set: null }, records: this.#bound.map(({ record }) => record) };
      },
      stub: () => ({ title: 'A file', state: 'sent' }), // a record is a few hundred bytes
      open: async (sha256) => {
        const place = this.#place();
        const sent = this.#sent.find((each) => each.sha256 === sha256);
        return place === null || sent === undefined ? null : join(place.dir, copyName(sent.press));
      },
      admit: async () => ({ ok: false, refusal: 'malformed' }), // the press is the `inbox` kind's
      door: async () => ({ is: 'refusal', refusal: 'malformed' }),
    };
  }

  /** The copies went with the enrollment they were made under; one like it later begins with none. */
  enrollmentChanged(): void {
    this.#bound = null;
    this.#forget();
  }

  /** The `file` press's door. */
  async run(press: Press, line: FileLine, ctx: DoorContext): Promise<DoorAnswer> {
    const receipt = (told: { record: string } | { why: FileTold }): DoorAnswer => ({ is: 'receipt', receipt: { v: 1, key: line.key, act: 'file', ...told } satisfies FileReceipt });
    const place = this.#place();
    if (this.#sent.some((each) => each.press === press.key)) return receipt({ record: recordId(press.key) });
    // The page signs by its own clock and the hub writes down its own: the older of the two is how long ago the tap was
    const tapped = Math.min(Date.parse(press.signed), Date.parse(ctx.recorded));
    const late = () => this.#deps.now() - tapped > FILE_PRESS_MS;
    const stands = () => !late() && ctx.holds();
    const over = (): DoorAnswer => (late() ? TOO_OLD : { is: 'wait', why: 'not-read' }); // what no longer stands is judged anew
    if (late() || place === null) return over(); // with no place, whether this press sent its file before is not known
    const look = () => this.#deps.source.file(line.message, line.path, stands);
    let found = await look();
    if (found === null) return over();
    if (!found.ok) return receipt({ why: found.why });
    if (found.file.bytes > STORE_FILE_MAX_BYTES) return receipt({ why: 'large' });
    const copy = join(place.dir, copyName(press.key));
    const part = `${copy}.part`;
    try {
      let read: Awaited<ReturnType<typeof copied>> = null;
      for (let tries = 0; tries < COPIES && read === null; tries += 1) {
        read = await copied(found.file, part);
        if (found.file.bytes <= ATTACHED_PAGE_BYTES) break; // had in one read
        // written meanwhile, its pages are of two versions
        const after = await look();
        if (after === null) return over();
        if (!after.ok || after.file.bytes > STORE_FILE_MAX_BYTES) return receipt({ why: after.ok ? 'large' : after.why });
        if (after.file.changedAt !== found.file.changedAt || after.file.bytes !== found.file.bytes) read = null;
        found = after;
      }
      if (read === null) return receipt({ why: 'failed' });
      if (!stands() || this.#place()?.of !== place.of) return over();
      const { name, bytes, changedAt } = found.file;
      const kept: Kept = { press: press.key, bytes, name: Buffer.from(name).toString(), changedAt, lapses: Math.min(this.#deps.now() + FILE_KEPT_MS, found.lapses), ...read };
      renameSync(part, copy);
      this.#keep([...this.#sent, sentOf(kept)], place);
    } catch (error) {
      this.#deps.log(`endpoint: a file a message links could not be kept (${(error as NodeJS.ErrnoException).code ?? (error as Error).name})`);
      await rm(copy, { force: true }).catch(() => {});
      return receipt({ why: 'failed' });
    } finally {
      await rm(part, { force: true }).catch(() => {});
    }
    for (const changed of [...this.#watchers]) changed();
    return receipt({ record: recordId(press.key) });
  }

  /** Where the copies are, with what is held read from there and nothing lapsed among it; null where there is no place. */
  #place(): { dir: string; of: string } | null {
    let place: ReturnType<MessageFilesDeps['place']> = null;
    try {
      place = this.#deps.place();
      if (place === null) return this.#forget();
      if (this.#of !== place.of) this.#load(place);
      const now = this.#deps.now();
      const held = this.#sent.filter(({ lapses }) => lapses > now);
      if (held.length < this.#sent.length) this.#keep(held, place);
      return place;
    } catch (error) {
      this.#deps.log(`endpoint: the files sent from messages cannot be read or let go (${(error as NodeJS.ErrnoException).code ?? (error as Error).name})`);
      return this.#forget();
    }
  }

  /** Nothing is held until the place is read again. */
  #forget(): null {
    this.#of = null;
    this.#sent = [];
    this.#arm();
    return null;
  }

  /** Takes what was kept under this enrollment, and removes everything else that is there: another's, and what a daemon that died left half made. */
  #load({ dir, of }: { dir: string; of: string }): void {
    let text: string | null = null;
    try {
      text = readFileSync(join(dir, KEPT_FILE), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; // read later: it says which presses sent their file already
    }
    const read = KeptFileSchema.safeParse(parsed(text));
    const kept = read.success && read.data.of === of && this.#deps.on ? read.data.files : [];
    const names = new Set([...(kept.length === 0 ? [] : [KEPT_FILE]), ...kept.map(({ press }) => copyName(press))]);
    for (const name of readdirSync(dir)) if (!names.has(name)) rmSync(join(dir, name), { recursive: true, force: true });
    this.#of = of;
    this.#sent = kept.map(sentOf);
    this.#arm();
  }

  /** `sent` as what is held from now on, written before anything is removed, the oldest let go past `HELD_MAX` and `COUNT_MAX`. */
  #keep(sent: Sent[], { dir, of }: { dir: string; of: string }): void {
    let bytes = sent.reduce((sum, each) => sum + each.bytes, 0);
    const held = [...sent];
    while (bytes > HELD_MAX || held.length > COUNT_MAX) bytes -= held.shift()!.bytes;
    atomicWriteFileSync(join(dir, KEPT_FILE), JSON.stringify({ v: 1, of, files: held.map(({ record: _, ...kept }) => kept) } satisfies z.infer<typeof KeptFileSchema>));
    for (const { press } of this.#sent) if (!held.some((each) => each.press === press)) rmSync(join(dir, copyName(press)), { force: true });
    this.#sent = held;
    this.#arm();
  }

  #arm(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#sent.length === 0) return;
    const next = Math.min(...this.#sent.map(({ lapses }) => lapses));
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#place();
      if (this.#timer === null) this.#arm(); // none had lapsed: the clock was set back
      for (const changed of [...this.#watchers]) changed();
    }, Math.max(1_000, next - this.#deps.now()));
    this.#timer.unref?.();
  }
}

function parsed(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** The file's bytes in `to`, with what they are: their hash, and their kind by the local page's rule. Null where the file changed under the read. */
async function copied(file: MessageLinkedFile, to: string): Promise<{ sha256: Hex64; kind: Kept['kind'] } | null> {
  const hash = createHash('sha256');
  const judge = file.bytes <= LINKED_MAX ? textJudge() : null;
  let signed: AttachedKind | null = null;
  const handle = await open(to, 'w', 0o600);
  try {
    for (let at = 0; at < file.bytes; at += ATTACHED_PAGE_BYTES) {
      const page = await file.read(at, Math.min(ATTACHED_PAGE_BYTES, file.bytes - at));
      if (page === null) return null;
      if (at === 0) signed = kindOfBytes(page.subarray(0, ATTACHED_HEAD_BYTES));
      hash.update(page);
      if (signed === null) judge?.push(page);
      await handle.writeFile(page);
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
  return { sha256: hash.digest('hex') as Hex64, kind: signed ?? (judge?.done() === true ? 'text/plain' : 'application/octet-stream') };
}
