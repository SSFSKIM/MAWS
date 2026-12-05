// The hosted store's H4 test support (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, "Test support"): the
// `question` kind's inputs, each a stand-in a suite edits. `QuestionRecordsFake` is the endpoint's records as
// `rl10.members` holds them, with `linked()` following the tellings as Members does; `SheetSourceFake` is mawsd's
// `QuestionSource` over a scratch sminos home, listing and stamping with the seam's own functions and reading each record
// with the sheet's reader in place of the spine's service, every read counted, with a gate to hold one where a test
// needs a moment inside it. Every id, host and text here is invented or the pinned set's.
import type { SeenWhat } from '../../src/endpoint/rl10/members';
import { refIn, sheetStamps } from '../../src/mawsd/question-seam';
import { readRecord } from '../../src/services/sheet/reader';
import type { SheetModel } from '@shared/sheet/model';
import { sheetCalm, type QuestionSheetRead, type QuestionSource } from '@shared/sheet/store-source';
import { FakeRecords } from './fleet-support';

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

  constructor(readonly home: string) {}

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
      else if (!sheetCalm(read.model)) out.push({ storage, is: 'model', model: this.project?.(read.model) ?? read.model });
    }
    if (this.gate !== null) {
      this.onGated?.();
      await this.gate;
    }
    return out;
  }
}
