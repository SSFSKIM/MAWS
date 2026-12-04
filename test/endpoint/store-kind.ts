// The kind made for the hosted store's suites (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, Interfaces,
// "Test support"), over a scratch directory. A record is a JSON file under `records/` with a title, a state, a revision,
// its owners (none: the machine's) and the names of its files under `files/`; a streams kind's record names its project,
// writer and number as well. Its stamp is the directory's names, sizes and modification times, and the switch's; a read
// loads the spine through the stand-in it is given (`load`, counted by its caller), as a kind reads through its service.
// Options make it a streams kind, one whose read throws or answers null, one that is switched off, and one whose watch
// is the real one (src/mawsd/store-watch.ts) or one a test calls by hand.
//
// Its door is M3's: here it says wait to every press.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import type { Hex64, StorePrivate, StoreRecord, StoreWhose } from 'org-protocol';
import type { KindRead, StoreKind } from '../../src/endpoint/store/kind';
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
};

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
  /** The private counts a read's status carries (more than `STORE_PRIVATE_MAX` passes a list's bound). */
  privates: StorePrivate[] = [];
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
    const status = { on: !fs.existsSync(join(this.dir, 'off')), set: null, private: this.privates };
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

  async admit(): Promise<{ ok: false; wait: string }> {
    return { ok: false, wait: 'the test kind takes no press in M1' };
  }

  async door(): Promise<{ is: 'wait'; why: string }> {
    return { is: 'wait', why: 'the test kind takes no press in M1' };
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
