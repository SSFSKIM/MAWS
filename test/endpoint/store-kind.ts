// The kind made for the hosted store's suites (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, Interfaces,
// "Test support"), over a scratch directory. A record is a JSON file under `records/` with a title, a state, a revision,
// its owners (none: the machine's) and the names of its files under `files/`; a streams kind's record names its project,
// writer and number as well. Its stamp is the directory's names, sizes and modification times, and the switch's; a read
// loads the spine through the stand-in it is given (`load`, counted by its caller), as a kind reads through its service.
// Options make it a streams kind, one whose read throws or answers null, one that is switched off, and one whose watch
// is the real one (src/mawsd/store-watch.ts) or one a test calls by hand.
//
// Its door (M3) applies a press's line once by the line's key, kept in `door.json` of its own: where the record's revision
// is the line's, it moves the revision and answers `{ verdict: 'applied', revision }`, else `{ verdict: 'stale', revision }`;
// a key it applied answers its first receipt again before the record is read. It takes files (`stage` copies them under
// `staged/`) and says what its door first answered (`known`) from that same file, or (`files: false`) neither, its door
// then being the lookup. Its presses are aimed at the machine, or (`aim: 'sheet'`) at the sheet stored under the press's
// record, whose receipt it cuts with the step it is handed. Fields make its door say wait, its `stage` wait or pause,
// its door older than a line's set, its `stands()` turn false, and its verdicts come later (`verdicts.json`).
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { Hex64, Press, StoreRecord, StoreWaits, StoreWhose } from 'org-protocol';
import { outcomeAsSeen } from '../../src/endpoint/sheet-handover';
import type { DoorAnswer, DoorContext, KindAdmit, KindRead, StoreKind } from '../../src/endpoint/store/kind';
import { watchStore } from '../../src/mawsd/store-watch';

export const OWNER = 'a'.repeat(32);
export const OTHER = 'b'.repeat(32);

/** A record as the test kind keeps it on disk. */
export type KindFile = {
  title: string;
  state: string;
  revision: number;
  /** Members owning its session; none: the machine's. */
  owners?: string[];
  /** Files under `files/`, by name. */
  files?: string[];
  /** A streams kind's place. */
  stream?: { project: string; writer: string; seq: number };
  /** Text that makes the record as large as a test needs. */
  pad?: number;
};

export type TestKindOptions = {
  name?: string;
  form?: 'whole' | 'streams';
  /** The spine's stand-in: called at every read, as the kind's service would load the spine. */
  load?: () => Promise<unknown>;
  /** `real`: store-watch.ts over the directory (`deaf`: it hears nothing); `manual` (default): `changed()` calls it. */
  watch?: 'real' | 'deaf' | 'manual';
  debounceMs?: number;
  /** Its presses' target: the machine (default), or the sheet stored under the press's record. */
  aim?: 'machine' | 'sheet';
  /** Whether it takes files (`stage` and `known`, the default); false: neither, and its door is the lookup. */
  files?: boolean;
  /** Its receipts name the lines whose verdict follows, read from `verdicts.json`. */
  verdictsLater?: boolean;
};

/** The door's own record of what it applied, by line key: its raw receipt, before any cut. */
type Applied = Record<string, Record<string, unknown>>;

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export class TestKind implements StoreKind {
  readonly name: string;
  readonly form: 'whole' | 'streams';
  readonly dir: string;
  /** Each read, counted; each stamp asked. */
  reads = 0;
  stamps = 0;
  /** The next reads throw (`throw`, an error with `name` and `message` where they are given) or answer null (`null`), as many times as `failing.times` says. */
  readonly failing: { as: 'throw' | 'null'; times: number; message?: string; name?: string } = { as: 'throw', times: 0 };
  /** Files (by name) `open` answers null for, as a file the kind cannot open now; and the hashes it was asked to open. */
  readonly unopenable = new Set<string>();
  readonly opened: Hex64[] = [];
  /** What waits, as a read's status says it (more sets than `STORE_WAITS_MAX` passes a list's bound); undefined says none. */
  waits: StoreWaits[] | undefined = undefined;
  /** Every press call made of it, in order: `admit`, `known`, `stage`, `door`, `verdict`. */
  readonly calls: string[] = [];
  /** The highest set its door knows; a line asking for more (`set`) is `old-door`. */
  doorVersion = 1;
  /** Its door says wait (to every press, or to those `doorWait` names true); its `stage` says wait. */
  doorWait: boolean | ((press: Press) => boolean) = false;
  stageWait = false;
  /** Awaited inside `stage` before it answers: a test's moment while a press's files are staged. */
  onStage: (() => Promise<void>) | null = null;
  /** Awaited inside `admit` (given its count, from 1) before it answers: a test's moment while a press is judged. */
  onAdmit: ((n: number) => Promise<void>) | null = null;
  /** Awaited inside `door` after it applied the press and before it answers: a test's moment while a door runs. */
  onDoor: (() => Promise<void>) | null = null;
  /**
   * Where set, awaited inside `door` before it applies anything (a door's own awaits, finding its command), after which it
   * launches only where the engine's judgment still holds (`DoorContext.holds()`), and waits `moved` otherwise.
   */
  beforeLaunch: (() => Promise<void> | void) | null = null;
  /** Awaited inside `verdict` (given its count) after it read the record and before it answers. */
  onVerdict: ((n: number) => Promise<void>) | null = null;
  /** Its door changes the receipt object it returned, a moment after returning it. */
  tamper = false;
  /** What its `admit` answers as a wait, where set: a kind's own word. */
  admitWait: string | null = null;
  /** A receipt its door gives in place of its own, where set. */
  receiptGiven: Record<string, unknown> | null = null;
  /** Awaited inside `known` before it answers; then, where `knownThrows` is set, it throws an error with that message. */
  onKnown: (() => Promise<void>) | null = null;
  knownThrows: string | null = null;
  /** Fields its door adds to a receipt it makes (a session's name, say), cut by the step where it aims at a sheet. */
  receiptExtra: Record<string, unknown> = {};
  /** Bumped to make every admission's `stands()` turn false. */
  #standing = 0;
  readonly #options: TestKindOptions;
  #listener: (() => void) | null = null;
  /** Each file's path by the hash the last read named it under: what the kind's record says of it. */
  readonly #paths = new Map<Hex64, string>();

  constructor(dir: string, options: TestKindOptions = {}) {
    this.dir = dir;
    this.name = options.name ?? 'test';
    this.form = options.form ?? 'whole';
    this.#options = options;
    fs.mkdirSync(join(dir, 'records'), { recursive: true });
    fs.mkdirSync(join(dir, 'files'), { recursive: true });
  }

  // ---- the test's hands ---------------------------------------------------------------------------------------------

  /** Writes record `id`. */
  write(id: string, record: KindFile): void {
    fs.writeFileSync(join(this.dir, 'records', `${id}.json`), JSON.stringify(record));
  }

  remove(id: string): void {
    fs.rmSync(join(this.dir, 'records', `${id}.json`), { force: true });
  }

  /** Writes file `name` with `content`; answers its hash. */
  file(name: string, content: string | Buffer): Hex64 {
    const bytes = Buffer.from(content);
    fs.writeFileSync(join(this.dir, 'files', name), bytes);
    return sha256(bytes);
  }

  /** Switches the kind on or off at the machine (a file, so its stamp moves). */
  switch(on: boolean): void {
    if (on) fs.rmSync(join(this.dir, 'off'), { force: true });
    else fs.writeFileSync(join(this.dir, 'off'), '');
  }

  /** Moves a path's modification time on, with nothing of it changed. */
  touch(path: string): void {
    const at = new Date(Date.now() + 5_000);
    fs.utimesSync(join(this.dir, path), at, at);
  }

  /** What a watch was told to tell: the engine's next comparison of stamps, at once. */
  changed(): void {
    this.#listener?.();
  }

  /** Every admission given so far no longer stands. */
  unstand(): void {
    this.#standing += 1;
  }

  /** A line's verdict, as the record will say it (`never`: it will not come). */
  settle(line: string, verdict: Record<string, unknown> | 'never'): void {
    const path = join(this.dir, 'verdicts.json');
    const held = fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, 'utf8')) as Record<string, unknown>) : {};
    fs.writeFileSync(path, JSON.stringify({ ...held, [line]: verdict }));
  }

  /** The record `id` as it is on disk now, or null. */
  held(id: string): KindFile | null {
    const path = join(this.dir, 'records', `${id}.json`);
    return fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, 'utf8')) as KindFile) : null;
  }

  /** What its door applied, by line key, as `door.json` holds it: the door's own memory, which outlives the engine's. */
  get applied(): Applied {
    const path = join(this.dir, 'door.json');
    return fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, 'utf8')) as Applied) : {};
  }

  /** How many times `name` was called. */
  count(name: string): number {
    return this.calls.filter((call) => call === name).length;
  }

  // ---- the kind -----------------------------------------------------------------------------------------------------

  async stamp(): Promise<string | null> {
    this.stamps += 1;
    const marks: string[] = [];
    for (const sub of ['records', 'files']) {
      for (const name of fs.readdirSync(join(this.dir, sub)).sort()) {
        const stat = fs.statSync(join(this.dir, sub, name));
        marks.push(`${sub}/${name}:${stat.size}:${stat.mtimeMs}`);
      }
    }
    marks.push(`off:${fs.existsSync(join(this.dir, 'off'))}`);
    // a line's verdict is the record's to say: where it is settled, a read would differ
    const verdicts = join(this.dir, 'verdicts.json');
    if (fs.existsSync(verdicts)) marks.push(`verdicts:${fs.statSync(verdicts).size}:${fs.statSync(verdicts).mtimeMs}`);
    return createHash('sha256').update(marks.join('\n')).digest('hex');
  }

  watch(changed: () => void): () => void {
    const mode = this.#options.watch ?? 'manual';
    if (mode === 'manual') {
      this.#listener = changed;
      return () => (this.#listener = null);
    }
    if (mode === 'deaf') return () => {};
    return watchStore({ roots: [this.dir], debounceMs: this.#options.debounceMs ?? 50 }, changed);
  }

  async read(): Promise<KindRead | null> {
    this.reads += 1;
    await this.#options.load?.();
    if (this.failing.times > 0) {
      this.failing.times -= 1;
      if (this.failing.as === 'throw') {
        const error = new Error(this.failing.message ?? 'the test kind failed to read');
        if (this.failing.name !== undefined) error.name = this.failing.name;
        throw error;
      }
      return null;
    }
    return this.peek();
  }

  /** What a read would answer now, read without counting or loading anything: the test's own look at the machine. */
  peek(): KindRead {
    const status = { on: !fs.existsSync(join(this.dir, 'off')), set: null, ...(this.waits === undefined ? {} : { waits: this.waits }) };
    const records: StoreRecord[] = [];
    for (const name of fs.readdirSync(join(this.dir, 'records')).sort()) {
      const id = name.replace(/\.json$/, '');
      const file = JSON.parse(fs.readFileSync(join(this.dir, 'records', name), 'utf8')) as KindFile;
      records.push(this.#record(id, file));
    }
    if (this.form === 'whole') return { form: 'whole', status, records };
    const streams = new Map<string, { project: string; writer: string; whose: StoreWhose; records: StoreRecord[] }>();
    for (const record of records) {
      const at = record.envelope.stream!;
      const key = `${at.project}\n${at.writer}`;
      const stream = streams.get(key) ?? { project: at.project, writer: at.writer, whose: record.envelope.whose, records: [] };
      stream.records.push(record);
      streams.set(key, stream);
    }
    return { form: 'streams', status, streams: [...streams.values()] };
  }

  stub(record: StoreRecord): { title: string; state: string } {
    return { title: String(record.body.title), state: String(record.body.state) };
  }

  async open(hash: Hex64): Promise<string | null> {
    this.opened.push(hash);
    // a kind finds a file by its hash with no read before it, as a daemon that re-executed does
    const path = this.#paths.get(hash) ?? this.#byHash(hash);
    if (path === undefined || !fs.existsSync(path)) return null;
    return [...this.unopenable].some((name) => join(this.dir, 'files', name) === path) ? null : path;
  }

  async admit(press: Press): Promise<KindAdmit> {
    this.calls.push('admit');
    await this.onAdmit?.(this.count('admit'));
    if (this.admitWait !== null) return { ok: false, wait: this.admitWait };
    if (fs.existsSync(join(this.dir, 'off'))) return { ok: false, refusal: 'switched-off' };
    const needs = Math.max(1, ...press.lines.map((line) => (typeof line.set === 'number' ? line.set : 1)));
    if (needs > this.doorVersion) return { ok: false, refusal: 'old-door', detail: `set-${needs}` };
    const standing = this.#standing;
    const off = join(this.dir, 'off');
    return { ok: true, target: this.#options.aim === 'sheet' ? { of: 'sheet', session: press.record ?? '' } : { of: 'machine' }, stands: () => this.#standing === standing && !fs.existsSync(off) };
  }

  get stage(): StoreKind['stage'] {
    if (this.#options.files === false) return undefined;
    return async (_press, files) => {
      this.calls.push('stage');
      await this.onStage?.();
      if (this.stageWait) return { ok: false, wait: 'busy' };
      fs.mkdirSync(join(this.dir, 'staged'), { recursive: true });
      for (const [sha256, path] of files) fs.copyFileSync(path, join(this.dir, 'staged', sha256));
      return { ok: true };
    };
  }

  get known(): StoreKind['known'] {
    if (this.#options.files === false) return undefined;
    return async (press, ctx) => {
      this.calls.push('known');
      await this.onKnown?.();
      if (this.knownThrows !== null) throw new Error(this.knownThrows);
      const raw = this.applied[press.lines[0].key];
      return raw === undefined ? null : this.#receipt(press, raw, ctx);
    };
  }

  async door(press: Press, ctx: DoorContext): Promise<DoorAnswer> {
    this.calls.push('door');
    if (typeof this.doorWait === 'function' ? this.doorWait(press) : this.doorWait) return { is: 'wait', why: 'busy' };
    if (this.beforeLaunch !== null) {
      await this.beforeLaunch();
      if (!ctx.holds()) return { is: 'wait', why: 'moved' };
    }
    const applied = this.applied;
    const line = press.lines[0];
    let raw = applied[line.key];
    if (raw === undefined) {
      // a key it has not applied: the bound judged against the record, under the door's own lock
      const id = press.record ?? '';
      const record = this.held(id);
      if (record === null) raw = { verdict: 'unknown' };
      else if (record.revision !== line.revision) raw = { verdict: 'stale', revision: record.revision };
      else {
        this.write(id, { ...record, revision: record.revision + 1 });
        raw = { verdict: 'applied', revision: record.revision + 1, ...this.receiptExtra };
      }
      fs.writeFileSync(join(this.dir, 'door.json'), JSON.stringify({ ...applied, [line.key]: raw }));
    }
    await this.onDoor?.();
    if (this.receiptGiven !== null) return { is: 'receipt', receipt: this.receiptGiven };
    const answer = this.#receipt(press, raw, ctx);
    if (this.tamper && answer.is === 'receipt') setTimeout(() => void (answer.receipt.verdict = 'tampered'), 0);
    return answer;
  }

  get verdict(): StoreKind['verdict'] {
    if (this.#options.verdictsLater !== true) return undefined;
    return async (_press, line) => {
      this.calls.push('verdict');
      const path = join(this.dir, 'verdicts.json');
      const held = fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, 'utf8')) as Record<string, Record<string, unknown> | 'never'>) : {};
      await this.onVerdict?.(this.count('verdict'));
      return held[line] ?? null;
    };
  }

  /** A receipt as it is sent: cut to what the pressing member may see, where a step was handed. */
  #receipt(press: Press, raw: Record<string, unknown>, ctx: Pick<DoorContext, 'standing'>): DoorAnswer {
    const receipt = ctx.standing === undefined ? raw : outcomeAsSeen(ctx.standing, raw, 'own');
    return { is: 'receipt', receipt, ...(this.#options.verdictsLater === true ? { verdicts: press.lines.map((line) => line.key) } : {}) };
  }

  #byHash(hash: Hex64): string | undefined {
    for (const name of fs.readdirSync(join(this.dir, 'files'))) {
      const path = join(this.dir, 'files', name);
      if (sha256(fs.readFileSync(path)) === hash) return path;
    }
    return undefined;
  }

  #record(id: string, file: KindFile): StoreRecord {
    // a stream's records share whose they are (its writer's session); a whole kind's each have their own
    const session = file.stream === undefined ? `session-${id}` : `session-${file.stream.writer}`;
    const whose: StoreWhose = file.owners === undefined ? { of: 'machine' } : { of: 'session', session, project: null, owners: [...file.owners].sort() };
    const bytes = (file.files ?? []).map((name) => {
      const path = join(this.dir, 'files', name);
      const data = fs.existsSync(path) ? fs.readFileSync(path) : Buffer.alloc(0);
      const hash = sha256(data);
      this.#paths.set(hash, path);
      return { sha256: hash, size: data.length, type: 'image/png' };
    });
    return {
      envelope: { v: 1, kind: this.name, id, ...(file.stream === undefined ? {} : { stream: file.stream }), whose, lapses: null, bytes },
      body: { title: file.title, state: file.state, revision: file.revision, ...(file.pad === undefined ? {} : { pad: 'x'.repeat(file.pad) }) },
    };
  }
}
