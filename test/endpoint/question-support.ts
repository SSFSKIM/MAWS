// The hosted store's H4 test support (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, "Test support"): the
// `question` kind's inputs, each a stand-in a suite edits. `QuestionRecordsFake` is the endpoint's records as
// `rl10.members` holds them, with `linked()` following the tellings as Members does; `SheetSourceFake` is mawsd's
// `QuestionSource` over a scratch sminos home, listing and stamping with the seam's own functions and reading each record
// with the sheet's reader in place of the spine's service, every read counted, with a gate to hold one where a test
// needs a moment inside it. Its press's calls (M4) are the sheet service's own (src/services/sheet/press.ts) over the
// same home, run at a copy of the scripted door (test/support/fake-sminos-cli.mjs) the source owns, so a test can move
// its token; `keys` is the service's `storedKeys` over the sheet's reader. Every id, host and text here is invented or the
// pinned set's.
import { chmodSync, copyFileSync, existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SeenWhat } from '../../src/endpoint/rl10/members';
import { refIn, sheetStamps } from '../../src/mawsd/question-seam';
import { createSheetPresses, storedKeys, type SheetPresses } from '../../src/services/sheet/press';
import { readRecord, sheetRoot } from '../../src/services/sheet/reader';
import type { StoredRead } from '../../src/services/sheet/service';
import { keeperOf, type SheetModel } from '@shared/sheet/model';
import { sheetCalm, type QuestionKeys, type QuestionIndexed, type QuestionPutRun, type QuestionSheetRead, type QuestionSource, type QuestionStaged } from '@shared/sheet/store-source';
import { FAKE_SMINOS } from '../support/sheet-records';
import { FakeRecords } from './fleet-support';
import { knownShell } from '../support/known-shell';

/** One run of the scripted door, as it logged it. */
export type DoorRun = { args: string[]; stdin: string };

/** The endpoint's records with `linked()`: false until a restatement is done, again from its next opening and a link's end. */
export class QuestionRecordsFake extends FakeRecords {
  #linked = false;
  constructor() {
    super();
    this.onSeen((what: SeenWhat) => {
      if (what === 'opened' || what === 'ended') this.#linked = false;
      else if (what === 'done') this.#linked = true;
    });
  }
  linked(): boolean {
    return this.#linked;
  }
}

/** mawsd's source over `home`, its reads made with the sheet's reader. */
export class SheetSourceFake implements QuestionSource {
  readonly #watchers = new Set<() => void>();
  /** Calls of `read`, and of `stamps`. */
  reads = 0;
  stampCalls = 0;
  /** Where set, `read` awaits it after reading the records (a read made, its answer held). */
  gate: Promise<void> | null = null;
  /** Called at the start of each `read`, and by a read once it waits at `gate`, its records read. */
  onRead: (() => void) | null = null;
  onGated: (() => void) | null = null;
  /** Records whose read answers `busy` (files that could not be paired). */
  readonly busy = new Set<string>();
  /** Where set, the next `stamps` call awaits it after stamping (a stamp's disk stats still pending), and takes it, so one call alone is held. */
  stampGate: Promise<void> | null = null;
  /** Called by a `stamps` call held at `stampGate`, once it is waiting. */
  onStampHeld: (() => void) | null = null;
  /** Where set, each model `read` answers is passed through it: what another build's projection would have made of the record. */
  project: ((model: SheetModel) => SheetModel) | null = null;

  /** H8: MAWS's index, as a read finds it, by engine session; null: it cannot be read. */
  index: Map<string, QuestionIndexed> | null = new Map();
  /** Each press's call made, by name, in order. */
  readonly calls: string[] = [];
  /** Where set, `keys` answers it in place of a read (a record that is busy or cannot be read). */
  keysAs: QuestionKeys | null = null;
  /** Where set, `stage` awaits it before it saves anything (a moment while `stage` runs). */
  beforeStage: (() => Promise<void>) | null = null;
  /** Where set, `put` calls it before the door is found and run (a sminos replaced, a binding moved, among others). */
  beforePut: (() => void) | null = null;
  /** Where set, `put` passes the run through it once the door has run: a run lost with a killed daemon, among others. */
  afterPut: ((run: QuestionPutRun) => Promise<QuestionPutRun>) | null = null;
  /** The scripted door this source runs: a copy of its own, and the files it reads its knobs from and logs its runs to. */
  readonly door: string;
  readonly #knobs: string;
  readonly #runs: string;
  #presses: SheetPresses | null = null;

  constructor(readonly home: string) {
    this.door = `${home}.sminos.mjs`;
    this.#knobs = `${home}.door.json`;
    this.#runs = `${home}.runs.jsonl`;
    copyFileSync(FAKE_SMINOS, this.door);
    chmodSync(this.door, 0o755);
  }

  /** The scripted door's knobs (fake-sminos-cli.mjs, FAKE_SMINOS_DOOR), read at its next run. */
  knobs(fields: Record<string, unknown>): void {
    writeFileSync(this.#knobs, JSON.stringify(fields));
  }
  /** Another sminos installed: the command's token moves. */
  reinstall(): void {
    const later = new Date(Date.now() + 60_000 * (1 + this.calls.length));
    utimesSync(this.door, later, later);
  }
  /** The door's runs, as it logged them. */
  runs(): DoorRun[] {
    return existsSync(this.#runs) ? readFileSync(this.#runs, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as DoorRun) : [];
  }
  /** The door's runs of `sheet put`. */
  puts(): DoorRun[] {
    return this.runs().filter((run) => run.args[1] === 'put');
  }
  get #press(): SheetPresses {
    return (this.#presses ??= createSheetPresses({
      home: Promise.resolve(this.home),
      shell: knownShell({ PATH: process.env.PATH ?? '', FAKE_SMINOS_DOOR: this.#knobs, FAKE_SMINOS_LOG: this.#runs }),
      env: { MAWS_SMINOS_CLI: this.door },
      configHome: Promise.resolve(`${this.home}.config`),
      timing: { probeMs: 1_000, putMs: 5_000 },
    }));
  }
  doorSet() {
    this.calls.push('doorSet');
    return this.#press.doorSet();
  }
  start(storage: string) {
    this.calls.push('start');
    return this.#press.start(storage);
  }
  async keys(storage: string, keys: readonly string[]): Promise<QuestionKeys> {
    this.calls.push('keys');
    if (this.keysAs !== null) return this.keysAs;
    const read = await readRecord(this.home, storage);
    const stored: StoredRead = read === null ? { fresh: true, is: 'none' } : 'busy' in read ? { fresh: false } : 'unreadable' in read ? { fresh: true, is: 'unreadable', kept: null } : { fresh: true, is: 'model', model: read.model, mark: read.mark };
    return storedKeys(join(sheetRoot(this.home), storage), stored, keys);
  }
  async stage(storage: string, name: string, from: string, judged: { keeper: string; keeperGen: number }): Promise<QuestionStaged> {
    this.calls.push('stage');
    await this.beforeStage?.();
    return this.#press.stage(storage, name, from, judged);
  }
  async put(storage: string, lines: readonly Record<string, unknown>[], judged: { keeper: string; keeperGen: number }, token: string, stands: () => boolean): Promise<QuestionPutRun> {
    this.calls.push('put');
    this.beforePut?.();
    const ran = await this.#press.put(storage, lines, judged, token, stands);
    if (ran.started) this.changed(); // the watch outside the spine sees what the door wrote
    return this.afterPut === null ? ran : this.afterPut(ran);
  }

  async stamps() {
    this.stampCalls += 1;
    const stamped = await sheetStamps(this.home);
    const gate = this.stampGate;
    this.stampGate = null;
    if (gate !== null) {
      this.onStampHeld?.();
      await gate;
    }
    return stamped;
  }
  watch(changed: () => void): () => void {
    this.#watchers.add(changed);
    return () => this.#watchers.delete(changed);
  }
  /** The sheet's root changed, as the watch outside the spine would tell. */
  changed(): void {
    for (const changed of [...this.#watchers]) changed();
  }
  ref(sha256: string) {
    return refIn(this.home, sha256);
  }
  async read(): Promise<QuestionSheetRead[] | null> {
    this.reads += 1;
    this.onRead?.();
    const listed = await sheetStamps(this.home);
    if (listed === null) return null;
    const out: QuestionSheetRead[] = [];
    for (const [storage] of listed) {
      if (this.busy.has(storage)) return null;
      const read = await readRecord(this.home, storage);
      if (read === null) continue;
      if ('busy' in read) return null;
      if ('unreadable' in read) out.push({ storage, is: 'unreadable', keeper: read.kept?.keeper ?? null, keeperGen: read.kept?.keeperGen ?? 0 });
      else if (!sheetCalm(read.model)) out.push({ storage, is: 'model', model: this.project?.(read.model) ?? read.model, mark: read.mark, indexed: this.index === null ? null : (this.index.get(keeperOf(read.model)) ?? this.index.get(storage) ?? { session: null, archived: false }) });
    }
    if (this.gate !== null) {
      this.onGated?.();
      await this.gate;
    }
    return out;
  }
}
