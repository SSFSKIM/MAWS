// What this Mac keeps on its disk of sessions on other machines, encrypted (RW6, docs/doperpowers/specs/
// 2026-12-27-rw6-operations-design.md, "What a machine states about a session"; as built:
// 2026-12-28-rw6-wait-report.md, "What is kept, and what takes it away"): the words of a message that waits, and next
// RW5's copy of a recent conversation. One file for each thing kept, so one is replaced or deleted without the others.
//
// `<userData>/kept/<digest>.kept`: a line of JSON (`KeptHeader`, readable: whose it is and what it was kept under), then
// AES-256-GCM over the value, the header authenticated with it. The key is random and the store's own, in `kept/key`,
// sealed by the login Keychain (`keychain.ts`). Nothing is ever written unsealed: where the Keychain can't be used,
// nothing is written.
//
// - Whether a thing may be kept is `stands`'s to say, synchronously, of its header: `yes`; `no`, and it goes; `unknown`,
//   when it can't be told now: what is there stays, and nothing new is written. It is asked before a write, and again in
//   the step in which the written file takes its place, so a write under way when a "no" comes puts nothing back.
//   One user may be allowed to write where nobody can tell (`may`, index.ts says when).
// - `look` deletes, in the step it is called in, all that stands no more. Whoever hears of a change calls it.
// - The name of a file says nothing; its header is not secret: machine and session ids stand in other files too.
// - Values come and go whole. How many and how large is the user's of each kind to bound (`headers`, `drop`).
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, constants, fsyncSync, openSync, renameSync, unlinkSync } from 'node:fs';
import { open, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import * as z from 'zod';
import type { MachineRef } from '@shared/machine/ref';
import { MachineRefSchema } from '@shared/machine/ref';

/** What a kept thing is of: `lane`, whether a terminal's session (A) or an app's; `id` tells several of one session apart (a message's), '' where there is one. */
export type KeptAddress = { kind: string; machine: MachineRef; session: string; lane: 'A' | 'B'; id: string };
/** `mark`: the standing's, as the machine stated it; `binding`: the person, this Mac and the machine's identity (binding.ts). */
export type KeptUnder = { mark: string; binding: string };
const HeaderSchema = z.strictObject({ v: z.literal(1), kind: z.string(), machine: MachineRefSchema, session: z.string(), lane: z.enum(['A', 'B']), id: z.string(), mark: z.string(), binding: z.string(), at: z.number(), bytes: z.number().int() });
export type KeptHeader = z.infer<typeof HeaderSchema>;
export type Stands = 'yes' | 'no' | 'unknown';

/** The Keychain's part: seals short texts under its own key. Each call may wait for a person whom macOS asks. */
export interface Keychain {
  /** Whether it can be used now, proved by a round trip that leaves no text readable. */
  usable(): Promise<boolean>;
  seal(text: string): Promise<Buffer>;
  open(sealed: Buffer): Promise<{ text: string; reseal: boolean }>;
}

export type KeptValue =
  | { is: 'held'; value: Buffer; header: KeptHeader }
  /** It is there, and the Keychain can't be used now. */
  | { is: 'locked' }
  /** Not there, or nobody can open it any more. */
  | { is: 'gone' };

export interface KeptStore {
  /** Whether something could be kept now; the first question asks the Keychain. */
  usable(): Promise<boolean>;
  /** On the disk under its address in place of what was, or false: what was there is, as a rule, there still. */
  put(address: KeptAddress, under: KeptUnder, value: Uint8Array, /** Whether it may still take its place, asked as it does. */ still?: () => boolean): Promise<boolean>;
  read(address: KeptAddress): Promise<KeptValue>;
  /** What is there, once it was read from the disk. */
  headers(): Promise<readonly KeptHeader[]>;
  /** The same as far as it was read by now. */
  there(): readonly KeptHeader[];
  /** Deletes what `which` names; true once it is off the disk. */
  drop(which: (header: KeptHeader) => boolean): Promise<boolean>;
  /** Deletes what stands no more. */
  look(): void;
  /** Deletes everything, and the key with it. */
  clear(): Promise<void>;
}

export interface KeptStoreDeps {
  dir: string;
  /** Makes the directory, private and out of backups; false where it can't be used (org/files.ts's `ensure`). */
  ensure(): Promise<boolean>;
  keychain: Keychain;
  stands(header: Pick<KeptHeader, 'kind' | 'machine' | 'session' | 'mark' | 'binding'>): Stands;
  /** Whether it may be written; by default, where it stands. */
  may?(header: Pick<KeptHeader, 'kind' | 'machine' | 'session' | 'mark' | 'binding'>): boolean;
  /** Told of each thing deleted because it stands no more, or because nobody can open it. */
  lost?(header: KeptHeader): void;
  now(): number;
  log(line: string): void;
}

const KEY_FILE = 'key';
const KEY_TEXT = 'maws-kept/1:';
const SUFFIX = '.kept';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const NEWLINE = 0x0a;

const fileOf = ({ kind, machine, session, id }: KeptAddress): string => `${createHash('sha256').update(JSON.stringify([kind, machine, session, id])).digest('base64url')}${SUFFIX}`;
const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

export function createKeptStore(deps: KeptStoreDeps): KeptStore {
  const { dir, keychain, log } = deps;
  const held = new Map<string, KeptHeader>(); // by file
  let loaded: Promise<void> | null = null;
  let key: Buffer | null = null;
  /** Moves with each `clear`: a write that began before it lands nowhere. */
  let era = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.catch(() => {});
    return next;
  };

  /** The directory's own entries on the platter: a file that took its place, or one deleted. */
  function settle(): void {
    const directory = openSync(dir, constants.O_RDONLY);
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  }

  /** Off the disk in this step. False where it may still be there. */
  function unlink(file: string): boolean {
    try {
      unlinkSync(join(dir, file));
    } catch (error) {
      if (!isMissing(error)) {
        log(`${file} could not be deleted: ${(error as Error).message}`);
        return false;
      }
    }
    held.delete(file);
    return true;
  }

  function remove(which: (header: KeptHeader) => boolean, told: boolean): boolean {
    let all = true;
    let any = false;
    const gone: KeptHeader[] = [];
    for (const [file, header] of [...held]) {
      if (!which(header)) continue;
      any = true;
      if (unlink(file)) gone.push(header);
      else all = false;
    }
    if (any) {
      try {
        settle();
      } catch (error) {
        log(`${dir} was not synced: ${(error as Error).message}`);
        all = false;
      }
    }
    if (told) for (const header of gone) deps.lost?.(header);
    return all;
  }

  const load = (): Promise<void> =>
    (loaded ??= (async () => {
      const names = await readdir(dir).catch((error: unknown) => (isMissing(error) ? [] : Promise.reject(error as Error)));
      for (const name of names) {
        if (name.endsWith('.tmp')) await rm(join(dir, name), { force: true });
        if (!name.endsWith(SUFFIX)) continue;
        const header = (await parts(name))?.header ?? null;
        if (header !== null && fileOf(header) === name) held.set(name, header);
        else unlink(name); // nothing of this store's: whose it is can't be told, so it can't stay
      }
      remove((header) => deps.stands(header) === 'no', true);
    })().catch((error: Error) => {
      loaded = null;
      log(`${dir} could not be read: ${error.message}`);
    }));

  async function parts(name: string): Promise<{ header: KeptHeader; line: Buffer; sealed: Buffer } | null> {
    const bytes = await readFile(join(dir, name)).catch((error: unknown) => (isMissing(error) ? null : Promise.reject(error as Error)));
    if (bytes === null) return null;
    const end = bytes.indexOf(NEWLINE);
    try {
      const line = bytes.subarray(0, end);
      return { header: HeaderSchema.parse(JSON.parse(line.toString('utf8'))), line, sealed: bytes.subarray(end + 1) };
    } catch {
      return null;
    }
  }

  /** Written beside its place and synced; it takes its place in the step in which `commit` allows it and `landed` is told, or is gone. */
  async function write(name: string, chunks: readonly Uint8Array[], commit: () => boolean, landed: () => void = () => {}): Promise<boolean> {
    const beside = join(dir, `.${randomUUID()}.tmp`);
    const handle = await open(beside, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      try {
        await handle.writeFile(Buffer.concat(chunks));
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (!commit()) return false;
      renameSync(beside, join(dir, name));
      landed();
      settle();
      return true;
    } finally {
      await rm(beside, { force: true });
    }
  }

  /** The store's key: `make`, where there is none yet. Null: `locked`, the Keychain can't be used now. */
  async function keyOf(make: boolean): Promise<Buffer | 'locked' | null> {
    if (key !== null) return key;
    const at = era;
    if (!(await keychain.usable()) || at !== era) return 'locked';
    const sealed = await readFile(join(dir, KEY_FILE)).catch((error: unknown) => (isMissing(error) ? null : Promise.reject(error as Error)));
    if (sealed !== null) {
      const opened = await keychain.open(sealed).catch(() => null);
      const bytes = opened?.text.startsWith(KEY_TEXT) ? Buffer.from(opened.text.slice(KEY_TEXT.length), 'base64') : null;
      if (at !== era) return 'locked';
      if (bytes?.length === 32) {
        if (opened!.reseal) await write(KEY_FILE, [await keychain.seal(opened!.text)], () => at === era).catch((error: Error) => log(`the store's key was not sealed anew: ${error.message}`));
        return at === era ? (key = bytes) : 'locked';
      }
      // the Keychain works, and no longer has what sealed this: what is under it is nobody's to read
      log('the store’s key does not open any more: what was kept under it is deleted');
      remove(() => true, true);
      unlink(KEY_FILE);
    }
    if (!make) return null;
    const made = randomBytes(32);
    const sealedKey = await keychain.seal(`${KEY_TEXT}${made.toString('base64')}`);
    if (!(await write(KEY_FILE, [sealedKey], () => at === era))) return 'locked';
    return (key = made);
  }

  return {
    usable: () => keychain.usable(),

    put(address, under, value, still = () => true) {
      const at = era; // as it was asked: a clearing since then is about it too
      return inTurn(async () => {
        const file = fileOf(address);
        const may = () => at === era && still() && (deps.may?.({ ...address, ...under }) ?? deps.stands({ ...address, ...under }) === 'yes');
        await load();
        if (loaded === null || !may()) return false;
        try {
          if (!(await deps.ensure())) return false;
          const under32 = await keyOf(true);
          if (under32 === null || under32 === 'locked') return false;
          const { kind, machine, session, lane, id } = address;
          const header: KeptHeader = { v: 1, kind, machine, session, lane, id, mark: under.mark, binding: under.binding, at: deps.now(), bytes: value.byteLength };
          const line = Buffer.from(JSON.stringify(header));
          const iv = randomBytes(IV_BYTES);
          const cipher = createCipheriv('aes-256-gcm', under32, iv).setAAD(line);
          const body = Buffer.concat([cipher.update(value), cipher.final()]);
          const there = await write(file, [line, Buffer.from([NEWLINE]), iv, cipher.getAuthTag(), body], may, () => void held.set(file, header));
          return there && at === era && held.get(file) === header; // a "no" that came as it landed took it away
        } catch (error) {
          log(`something could not be kept: ${(error as Error).message}`);
          return false;
        }
      });
    },

    read: (address) =>
      inTurn(async (): Promise<KeptValue> => {
        await load();
        const file = fileOf(address);
        const header = held.get(file);
        if (header === undefined) return loaded === null ? { is: 'locked' } : { is: 'gone' };
        try {
          const with32 = await keyOf(false);
          if (with32 === 'locked') return { is: 'locked' };
          const found = with32 === null ? null : await parts(file);
          if (held.get(file) !== header) return { is: 'gone' }; // with the key
          if (with32 === null || found === null) return drop1(file, header);
          const { line, sealed } = found;
          const decipher = createDecipheriv('aes-256-gcm', with32, sealed.subarray(0, IV_BYTES)).setAAD(line).setAuthTag(sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
          let value: Buffer;
          try {
            value = Buffer.concat([decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
          } catch {
            return drop1(file, header);
          }
          // a "no" that came while it was read took it away
          return held.get(file) === header ? { is: 'held', value, header } : { is: 'gone' };
        } catch (error) {
          log(`something kept could not be read now: ${(error as Error).message}`);
          return { is: 'locked' };
        }
      }),

    there: () => [...held.values()],
    headers: () => inTurn(async () => (await load(), [...held.values()])),
    drop: (which) => inTurn(async () => (await load(), loaded !== null && remove(which, false))),
    look() {
      if (held.size > 0) remove((header) => deps.stands(header) === 'no', true);
    },
    async clear() {
      era += 1;
      key = null;
      remove(() => true, true); // what is known now, in this step
      await inTurn(async () => {
        await load();
        remove(() => true, true);
        key = null; // a write that was under way may have made one
        unlink(KEY_FILE);
      });
    },
  };

  function drop1(file: string, header: KeptHeader): KeptValue {
    unlink(file);
    deps.lost?.(header);
    return { is: 'gone' };
  }
}
