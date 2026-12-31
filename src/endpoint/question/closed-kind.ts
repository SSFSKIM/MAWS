// The hosted store's `closed-question` kind (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 3):
// one record for each question that closed on this machine's sheets in the last 14 days, whose it is the sheet's
// (`whoseOf`, by the same records as the open ones'), lapsing at the hub 14 days after it closed. Beside the `question`
// kind and under its switch; it takes no press, carries no notice and counts nothing that waits.
//
// **The stamp** reads no record and loads no spine, as no part of this kind does: the sheet's root with each record's
// files' stamp, the membership part, the day (a closing passes its 14 days with nothing moved, and a new day's read
// leaves it out), and how often a file a record named was found gone, which moves no stamp of its own: the read after it
// names the closing without that file, so the hub shows it. Null while sminos's link is not whole. A read answers only
// where the root and the membership are still those of the latest stamp (kind.ts, on `read`).
//
// At most what one list names goes, the last closed first; the page says older ones are on the Mac.
import { createHash } from 'node:crypto';
import { STORE_LIST_MAX_ENTRIES, type StoreRecord } from 'org-protocol';
import { CLOSED_KEPT_MS, CLOSED_KIND, CLOSED_PROJECTION, closedId, closedRecord, type ClosedQuestionSource, type HeldClosing } from '@shared/sheet/closed-store';
import type { KindRead, StoreKind } from '../store/kind';
import { membershipOf, whoseOf, type QuestionRecords } from './kind';

export type ClosedQuestionKindDeps = {
  source: ClosedQuestionSource;
  /** `false`: built and off, so the hub drops what it held. */
  on: boolean;
  records: QuestionRecords;
  /** The machine's owners as member ids under the head held now, and whether that head still stands (no spine). */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  now(): number;
};

const OFF_READ: KindRead = { form: 'whole', status: { on: false, set: null }, records: [] };
const DAY_MS = 86_400_000;
type Made = { of: HeldClosing; as: string; record: StoreRecord };

export class ClosedQuestionKind {
  readonly kind: StoreKind;
  readonly #deps: ClosedQuestionKindDeps;
  readonly #watchers = new Set<() => void>();
  /** What the latest stamp was made of; a stamp asked for after it leaves an earlier one unbound. */
  #bound: { membership: string; listed: string; at: number } | null = null;
  #calls = 0;
  /** How many files were found gone since a read named them. */
  #lost = 0;
  /** The records as they were last made: one that has not moved is given again as the same object (kind.ts, on `read`). */
  #made = new Map<string, Made>();

  constructor(deps: ClosedQuestionKindDeps) {
    this.#deps = deps;
    this.kind = {
      name: CLOSED_KIND,
      form: 'whole',
      stamp: () => this.#stamp(),
      watch: (changed) => this.#watch(changed),
      read: () => this.#read(),
      stub: () => ({ title: 'A question that closed', state: 'closed' }), // one too large goes as its start (`closedRecord`)
      open: (sha256) => this.#open(sha256),
      admit: async () => ({ ok: false, refusal: 'malformed' }),
      door: async () => ({ is: 'refusal', refusal: 'malformed' }),
    };
  }

  /** The org's head or its certificates moved: whose a sheet is may have. */
  headMoved(): void {
    this.#tell();
  }

  #tell(): void {
    for (const changed of [...this.#watchers]) changed();
  }

  #watch(changed: () => void): () => void {
    if (!this.#deps.on) return () => {};
    const stops = [this.#deps.source.watch(changed), this.#deps.records.onSeen(() => changed())];
    this.#watchers.add(changed);
    return () => {
      for (const stop of stops) stop();
      this.#watchers.delete(changed);
    };
  }

  async #open(sha256: string): Promise<string | null> {
    const path = this.#deps.on ? await this.#deps.source.file(sha256) : null;
    if (path === null && this.#deps.on) {
      this.#lost += 1;
      this.#tell();
    }
    return path;
  }

  /** The machine's owners and the root as they are now; null where either cannot be told. */
  async #now(): Promise<{ owners: readonly string[]; membership: string; listed: string } | null> {
    const { records, source } = this.#deps;
    if (!records.linked()) return null;
    const read = this.#deps.machineOwners();
    const owners = await read.owners.catch(() => null);
    const listed = owners === null ? null : await source.stamps();
    if (owners === null || listed === null || !records.linked() || !read.stands()) return null;
    return { owners, membership: membershipOf(records, owners), listed: JSON.stringify(listed) };
  }

  async #stamp(): Promise<string | null> {
    if (!this.#deps.on) return 'off';
    const call = ++this.#calls;
    this.#bound = null;
    const at = this.#deps.now();
    const now = await this.#now();
    if (now === null || call !== this.#calls) return null;
    this.#bound = { membership: now.membership, listed: now.listed, at };
    return createHash('sha256').update(JSON.stringify([CLOSED_KIND, CLOSED_PROJECTION, now.listed, now.membership, Math.floor(at / DAY_MS), this.#lost])).digest('hex');
  }

  async #read(): Promise<KindRead | null> {
    if (!this.#deps.on) return OFF_READ;
    const bound = this.#bound;
    if (bound === null) return null;
    const sheets = await this.#deps.source.read(bound.at - CLOSED_KEPT_MS);
    const now = sheets === null ? null : await this.#now();
    // the source moved on since the stamp: what moved it has told the watch, and the next pass reads
    if (sheets === null || now === null || now.membership !== bound.membership || now.listed !== bound.listed) return null;
    const machine = [...now.owners].sort();
    const made = new Map<string, Made>();
    const all = sheets.flatMap(({ closings, ...sheet }) => {
      const whose = whoseOf(this.#deps.records, sheet.keeper, machine);
      if (whose === null) return [];
      const as = JSON.stringify([sheet, whose]);
      return closings.map((closing) => ({ closing, sheet, whose, as }));
    });
    all.sort((a, b) => b.closing.line.at.localeCompare(a.closing.line.at));
    const records = all.slice(0, STORE_LIST_MAX_ENTRIES).map(({ closing, sheet, whose, as }) => {
      const id = closedId(sheet.session, closing.line.id);
      const held = this.#made.get(id);
      const record = held?.of === closing && held.as === as ? held.record : closedRecord(sheet, closing, whose);
      made.set(id, { of: closing, as, record });
      return record;
    });
    this.#made = made;
    return { form: 'whole', status: { on: true, set: null }, records };
  }
}
