// The two things the app keeps on disk of the hosted store (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md,
// section 1), in one file of `<userData>/org/`, under that directory's rules (src/main/org/files.ts):
//
// - the acts of this device not settled yet, each written before it is sent, so a refusal that comes days later, or an
//   act the app never sent before it was killed, can still be told with the owner's words (section 4);
// - each Mac's last word, over the link, on which kinds it sends (section 5).
//
// They are the owner's own acts and one list of names a Mac: no record of another Mac is ever written here. The file is
// one member's on one device. It is erased at a sign-out, at the device's removal, and at a start that finds another
// member or device; after `erase` nothing is written again.
import { isPressLines, isStoreKey, type PressLine } from '../../../apps/org-protocol/src/index.ts';
import type { OrgFiles } from '../org/files';

export const STORE_ACTS_FILE = 'store-acts.json';

/** One act: its press's key, the Mac and its name, the record and its title, the lines (the act and the note), when; `tried`,
 * where its lines were tried over the Mac's link as well; `over`, once the link said what became of them there; `back`,
 * while it is being taken back on this device, to which its words then return: an act the file `held`, or one `added` for
 * that alone, pressed elsewhere or before a sign-out. */
export type KeptAct = { press: string; machine: string; name: string; kind: string; record: string; title: string; lines: PressLine[]; at: string; tried?: true; over?: true; back?: 'held' | 'added' };
export type ActsOwner = { org: string; member: string; device: string };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isKept = (value: unknown): value is KeptAct =>
  isObject(value) &&
  isStoreKey(value.press) &&
  isText(value.machine) &&
  isText(value.name) &&
  isText(value.kind) &&
  isText(value.record) &&
  typeof value.title === 'string' &&
  isPressLines(value.lines) &&
  (value.tried === undefined || value.tried === true) &&
  (value.over === undefined || value.over === true) &&
  (value.back === undefined || value.back === 'held' || value.back === 'added') &&
  isText(value.at) &&
  !Number.isNaN(Date.parse(value.at));

export type ActsFiles = Pick<OrgFiles, 'ensure' | 'text' | 'write' | 'remove' | 'sweep'>;

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export class ActsFile {
  readonly #acts = new Map<string, KeptAct>();
  readonly #kinds = new Map<string, readonly string[]>();
  #erased = false;
  /** The run it was opened for ended: another may hold the file now. */
  #closed = false;
  /** The writes, one at a time, each of what is held when it runs. */
  #writing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly files: ActsFiles,
    private readonly owner: ActsOwner,
    private readonly log: (line: string) => void,
  ) {}

  /** Removes the file, and what a write of it cut short left. Never while a write is under way. */
  static async wipe(files: ActsFiles): Promise<void> {
    await files.remove(STORE_ACTS_FILE);
    await files.sweep(STORE_ACTS_FILE);
  }

  /** The file of `owner`: what is kept, or nothing where it is another's, which is erased first. Rejected where there
   * may be a file that could not be read: taken as none, the next write would lose what it keeps. */
  static async open(files: ActsFiles, owner: ActsOwner, log: (line: string) => void): Promise<ActsFile> {
    const file = new ActsFile(files, owner, log);
    const text = await files.text(STORE_ACTS_FILE);
    await files.sweep(STORE_ACTS_FILE);
    if (text === null) return file;
    const kept = parsed(text);
    if (!isObject(kept) || kept.v !== 1 || kept.org !== owner.org || kept.member !== owner.member || kept.device !== owner.device) {
      log('the kept acts are another member’s or device’s, or do not read: erased');
      await ActsFile.wipe(files);
      return file;
    }
    for (const act of Array.isArray(kept.acts) ? kept.acts : []) {
      if (isKept(act)) file.#acts.set(act.press, act);
      else log('a kept act does not read: left out');
    }
    for (const [machine, kinds] of Object.entries(isObject(kept.kinds) ? kept.kinds : {})) {
      if (Array.isArray(kinds) && kinds.every(isText)) file.#kinds.set(machine, kinds);
    }
    return file;
  }

  acts(): KeptAct[] {
    return [...this.#acts.values()];
  }

  /** Keeps an act; resolved once it is on the disk, and rejected, with nothing kept, where it cannot be. */
  async add(act: KeptAct): Promise<void> {
    if (this.#erased || this.#closed) throw new Error('the session ended');
    this.#acts.set(act.press, act);
    try {
      await this.#write();
    } catch (error) {
      this.#acts.delete(act.press);
      throw error;
    }
    if (this.#erased) throw new Error('the session ended');
  }

  /** Notes of an act what `KeptAct` says of `tried` and `over`; resolved once that is on the disk. */
  async note(press: string, note: 'tried' | 'over'): Promise<void> {
    const act = this.#acts.get(press);
    if (act === undefined || act[note]) return;
    await this.#change(act, { ...act, [note]: true });
  }

  /** Marks an act the file holds as being taken back here; resolved once that is on the disk, and rejected, with no mark
   * made, where it cannot be. */
  async takingBack(press: string): Promise<void> {
    const act = this.#acts.get(press);
    if (act === undefined) return;
    await this.#change(act, { ...act, back: act.back ?? 'held' });
  }

  async #change(act: KeptAct, next: KeptAct): Promise<void> {
    this.#acts.set(act.press, next);
    try {
      await this.#write();
    } catch (error) {
      if (this.#acts.get(act.press) === next) this.#acts.set(act.press, act);
      throw error;
    }
  }

  /** The act was not taken back: the mark goes, and with it an act kept for that alone. */
  notTakenBack(press: string): void {
    const act = this.#acts.get(press);
    if (act?.back === undefined) return;
    if (act.back === 'added') return this.drop(press);
    const next = { ...act };
    delete next.back;
    this.#acts.set(press, next);
    this.#later();
  }

  /** Forgets an act that is settled. One that could not be erased from the disk is judged again at the next start. */
  drop(press: string): void {
    if (this.#acts.delete(press)) this.#later();
  }

  /** The kinds `machine` said last that it sends; null where it was never heard over the link. */
  kinds(machine: string): readonly string[] | null {
    return this.#kinds.get(machine) ?? null;
  }

  /** Every kind some Mac said last that it sends. */
  said(): string[] {
    return [...new Set([...this.#kinds.values()].flat())].sort();
  }

  /** Forgets the last word of every Mac but those `named`: one that left the org sends nothing any more. */
  only(named: ReadonlySet<string>): void {
    const gone = [...this.#kinds.keys()].filter((machine) => !named.has(machine));
    for (const machine of gone) this.#kinds.delete(machine);
    if (gone.length > 0) this.#later();
  }

  heard(machine: string, kinds: readonly string[]): void {
    const before = this.#kinds.get(machine);
    if (before !== undefined && before.length === kinds.length && before.every((kind, i) => kind === kinds[i])) return;
    this.#kinds.set(machine, [...kinds]);
    this.#later();
  }

  /** Erases the file, after any write under way, and writes nothing more. */
  erase(): Promise<void> {
    this.#erased = true;
    this.#acts.clear();
    this.#kinds.clear();
    this.#writing = this.#writing.catch(() => {}).then(() => ActsFile.wipe(this.files));
    return this.#writing.catch((error: unknown) => this.log(`the kept acts could not be erased: ${(error as Error).message}`));
  }

  /** Asks for no more writes; resolved once those asked for have ended. What is on the disk stays, for the next run. */
  close(): Promise<void> {
    this.#closed = true;
    return this.#writing.catch(() => {});
  }

  #later(): void {
    if (this.#erased || this.#closed) return;
    void this.#write().catch((error: unknown) => this.log(`the kept acts could not be written: ${(error as Error).message}`));
  }

  #write(): Promise<void> {
    const written = this.#writing
      .catch(() => {})
      .then(async () => {
        if (this.#erased) return;
        const made = await this.files.ensure();
        if (!made.ok) throw new Error(made.detail);
        await this.files.write(STORE_ACTS_FILE, { v: 1, ...this.owner, acts: this.acts(), kinds: Object.fromEntries(this.#kinds) });
      });
    this.#writing = written;
    return written;
  }
}
