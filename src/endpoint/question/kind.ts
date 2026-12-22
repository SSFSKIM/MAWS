// The hosted store's `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS2 to QS9 and M3):
// one record for each of this machine's sheets that holds anything to act on, by its storage session, whose it is the
// keeper's owners'. Made inside the endpoint (QS3) from mawsd's `QuestionSource`, because a record needs what only the
// endpoint holds in the step that makes it: each session's record as sminos reported it (`rl10.members`), and the
// machine's owners by the head.
//
// **The stamp** reads no record and loads no spine: the sheet's root as listed with each record's files' stamp, whether
// the kind is on, and the membership part (every session the endpoint holds, its lane, access, resolved owners and
// project, with the machine's owners), and a fingerprint of QS8's secret as held now (the private ids a read makes are
// keyed under it; `none` until a read makes it, and gives nothing under that stamp). It is null while sminos's link is
// not whole (`linked()`): the records then are what a link left behind and prove nothing of a session turned private.
// Nor is it made from owners whose head no longer stands at its last step: the engine asks the stamp again before each
// upload, and one that matched an old read's would send that read's records to an audience the head has since narrowed.
//
// **A read** is bound to a stamp call of its own (QS4): before its first await it takes the binding of the latest stamp
// call begun (the membership part and the root's listing with each record's files' stamp, as that call made them); it
// then awaits the owners, the source's read, each open question's digest and the root listed and stamped again, and
// makes its records in one synchronous step. It answers null where the root cannot be listed now or its listing and
// stamps are not the ones that call took (the composite's section 3: nothing is sent from a read its source has moved
// on from, and the engine sends a list before it asks the stamp again), or, in the step, where the link is not whole,
// the head moved, or the membership part computed now is not the one that call took. The change that moved it has
// already told the watch, so the update is late, never lost.
//
// **What waits** (H5's M6, MS14): on a link whose hub said it reads a status's `waits` (`hubReads`, which is in the
// stamp and the read's binding, the watch told when it changes), the status says, for each owner set, how many questions
// wait on it (`waitingIds`: open, with no queued line) across the sheets sent and the sheets counted private. Each record
// is counted once, by its storage session, under its keeper's owners, however many sessions name it (its former
// keepers), and whether its session runs or not. Whole or nothing: any sheet the read could not read, whoever it would be
// counted for, or more owner sets than `STORE_WAITS_MAX`, and the status says no `waits` at all.
//
// **A press** (M4) is press.ts's: `admit`, `stage`, `known`, `door` and `verdict`. The read asks the door's version
// (QS12) for the status's `set`, which runs no command while the installed sminos is the one last asked.
//
// Nothing here logs content: a storage session, a count, a kind's name.
import { createHash, createHmac } from 'node:crypto';
import { isStoreId, isStoreName, STORE_OWNERS_MAX, STORE_PRIVATE_MAX, STORE_PRIVATE_NOTICES_MAX, type DeviceClass, type StorePrivate, type StoreRecord } from 'org-protocol';
import { questionDigest } from '@shared/sheet/bind';
import { liveIds, waitingIds } from '@shared/sheet/cards';
import { keeperOf } from '@shared/sheet/model';
import { newestQuestion, privateNoticeId, QUESTION_KIND, QUESTION_PROJECTION, questionBody, questionBytes, questionLine, questionNotice, type QuestionBody } from '@shared/sheet/store';
import type { QuestionSheetRead, QuestionSource } from '@shared/sheet/store-source';
import { resolveOwners } from '../fleet/select';
import type { Member, SeenWhat } from '../rl10/members';
import type { SessionRecord } from '../sources';
import type { KindRead, StoreKind } from '../store/kind';
import { waitsOf } from '../store/list';
import type { SheetBindingSource } from '../targets';
import { QuestionPresses, statusSet } from './press';
import type { QuestionSecret } from './secret';

/** What the kind reads of the endpoint's records (`rl10.members`), all of it synchronous. */
export type QuestionRecords = {
  sessions(): string[];
  get(session: string): Member | null;
  recordOf(session: string): SessionRecord | null;
  linked(): boolean;
  onSeen(listener: (what: SeenWhat) => void): () => void;
};

export type QuestionKindDeps = {
  source: QuestionSource;
  /** QS2: `1` on; `0` built and off. */
  on: boolean;
  records: QuestionRecords;
  /** The machine's owners as member ids under the head held now, and whether that head still stands (no spine). */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  /** QS8's secret under the enrollment held now (secret.ts): made at first need by a read, held only for the stamp. */
  secret: QuestionSecret;
  /** M4: the sheet's bindings the endpoint holds, which `stage` reads in its step (`SheetBindingSource.record`). */
  bindings: Pick<SheetBindingSource, 'ready' | 'record'>;
  /** M4: the class the head lists for a member's device now, which a press's lines are stamped by; null: none. */
  deviceClass(member: string, device: string): DeviceClass | null;
  log(line: string): void;
  /** H5 (MS1, MS14): whether the hub on the present link reads a status's `waits`, asked with no await; `hubMoved` tells of a change. */
  hubReads(): boolean;
  /** What the stamp carries as the revision of what a record holds; `QUESTION_PROJECTION` unless a suite says another. */
  projection?: number;
};

const OFF_READ: KindRead = { form: 'whole', status: { on: false, set: null, private: [] }, records: [] };

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/**
 * What the stamp carries of QS8's secret: a digest under it of a fixed label, never the secret, and only in the stamp,
 * which stays on this machine. `none` where none is held yet: the read that makes one gives nothing, and the next stamp
 * moves.
 */
const fingerprint = (secret: Uint8Array | null): string => (secret === null ? 'none' : createHmac('sha256', secret).update('maws question-secret fingerprint').digest('hex'));

/**
 * What a stamp call took: its membership part, its root's listing with the stamps, the secret's fingerprint, and whether
 * the hub read `waits`; null while that call has not made them (or could not).
 */
type Binding = { membership: string | null; listed: string | null; secret: string | null; waits: boolean | null };

export class QuestionKind {
  readonly kind: StoreKind;
  readonly #deps: QuestionKindDeps;
  readonly #projection: number;
  readonly #presses: QuestionPresses;
  /** The latest stamp call's binding: a read takes it before its first await. */
  #bound: Binding | null = null;
  #calls = 0;
  /** Whether the read that left `waits` out for an unreadable sheet was said: once a spell, again after a whole read. */
  #unreadableSaid = false;
  /** Each watch's `changed`, told of what moves the stamp with no file or telling of its own: the head, a secret made. */
  readonly #watchers = new Set<() => void>();

  constructor(deps: QuestionKindDeps) {
    this.#deps = deps;
    this.#projection = deps.projection ?? QUESTION_PROJECTION;
    const presses = (this.#presses = new QuestionPresses(deps));
    this.kind = {
      name: QUESTION_KIND,
      form: 'whole',
      stamp: () => this.stamp(),
      watch: (changed) => this.watch(changed),
      read: () => this.read(),
      stub: (record) => stubOf(record),
      open: async (sha256) => (deps.on ? deps.source.ref(sha256) : null),
      // the road alone calls a kind's stage, known and door (test/endpoint/store-one-door.test.ts): handed on, not called
      admit: presses.admit.bind(presses),
      stage: presses.stage.bind(presses),
      known: presses.known.bind(presses),
      door: presses.door.bind(presses),
      verdict: presses.verdict.bind(presses),
    };
  }

  /** The org's head or its certificates moved: the machine's owners, which a session's `@machine` resolves to, may have. */
  headMoved(): void {
    this.#tell();
  }

  /** A hub link was welcomed or ended: whether the hub reads `waits` (`hubReads`), which is in the stamp, may have moved. */
  hubMoved(): void {
    this.#tell();
  }

  #tell(): void {
    for (const changed of [...this.#watchers]) changed();
  }

  /** QS9's stamp; `off` for a kind that is off; null while not linked, with no sminos home, a root that cannot be listed, or owners whose head moved during the call. */
  async stamp(): Promise<string | null> {
    if (!this.#deps.on) return 'off';
    const call = ++this.#calls;
    const bound: Binding = { membership: null, listed: null, secret: null, waits: null };
    this.#bound = bound; // a read begun now is bound to this call, whatever it finds
    if (!this.#deps.records.linked()) return null;
    const ownersRead = this.#deps.machineOwners();
    const owners = await ownersRead.owners.catch(() => null);
    const listed = owners === null ? null : await this.#deps.source.stamps();
    // a call that a newer one began after binds nothing: its pass is gone (the engine does not wait for an old link's)
    if (call !== this.#calls || owners === null || listed === null || !this.#deps.records.linked() || !ownersRead.stands()) return null;
    bound.membership = this.#membership(owners);
    bound.listed = JSON.stringify(listed);
    bound.secret = fingerprint(this.#deps.secret.held());
    bound.waits = this.#deps.hubReads();
    return digest([QUESTION_KIND, this.#projection, true, listed, bound.membership, bound.secret, bound.waits]);
  }

  /** The source's watch of the sheet's root, every change of what sminos reported, and a change of the org's head. */
  watch(changed: () => void): () => void {
    if (!this.#deps.on) return () => {};
    const stopRoot = this.#deps.source.watch(changed);
    const stopSeen = this.#deps.records.onSeen(() => changed());
    this.#watchers.add(changed);
    return () => {
      stopRoot();
      stopSeen();
      this.#watchers.delete(changed);
    };
  }

  /** M3's read: whole, from one moment, or null. */
  async read(): Promise<KindRead | null> {
    if (!this.#deps.on) return OFF_READ;
    const bound = this.#bound;
    if (bound === null || !this.#deps.records.linked()) return null;
    const ownersRead = this.#deps.machineOwners();
    const owners = await ownersRead.owners.catch(() => null);
    if (owners === null) return null;
    const sheets = await this.#deps.source.read();
    if (sheets === null) return null;
    const digests = new Map<string, Record<string, string>>();
    for (const sheet of sheets) {
      if (sheet.is !== 'model') continue;
      const each: Record<string, string> = {};
      for (const question of sheet.model.open) each[question.id] = await questionDigest(question);
      digests.set(sheet.storage, each);
    }
    // QS12: the door's version for the status, asked at each read (no command while the sminos asked is installed)
    const set = statusSet(await this.#presses.doorSet());
    // the root as that stamp call listed and stamped it: a record gone, made, or whose files moved (its keeper among them)
    // since makes this read one its source has moved on from
    const listed = await this.#deps.source.stamps();
    if (listed === null || bound.listed === null || JSON.stringify(listed) !== bound.listed) return null;
    // the synchronous step
    if (!this.#deps.records.linked() || !ownersRead.stands() || bound.membership === null || bound.membership !== this.#membership(owners)) return null;
    if (bound.waits === null || bound.waits !== this.#deps.hubReads()) return null;
    return this.#records(sheets, digests, [...owners].sort(), bound.secret, set, bound.waits);
  }

  /**
   * The records of one read, the private counts and (`waits`) what waits, from the endpoint's records as they are in this
   * step (QS4, QS5, QS8; H5's MS14).
   */
  #records(sheets: readonly QuestionSheetRead[], digests: ReadonlyMap<string, Record<string, string>>, machine: readonly string[], bound: string | null, set: number | null, waits: boolean): KindRead | null {
    const { records: held } = this.#deps;
    const sent: StoreRecord[] = [];
    const privates = new Map<string, { owners: string[]; count: number; ids: Set<string> }>();
    // MS14: each record's waiting questions, once, under its keeper's owners; none told at all where any sheet could not
    // be read, before anything filters it: whom it would be counted for is not known, and a tally the hub holds is a number
    const waiting: Array<{ owners: string[]; count: number }> = [];
    const whole = sheets.every((sheet) => sheet.is === 'model');
    let secret: Uint8Array | null | undefined;
    for (const sheet of sheets) {
      const keeper = sheet.is === 'model' ? keeperOf(sheet.model) : sheet.keeper;
      if (keeper === null) continue; // an unreadable record that names no keeper: nothing of it is handed to any remote caller
      const record = held.recordOf(keeper);
      if (record === null) continue; // nothing says whose it is or whether it is private: the store's rule is that it is
      const owners = resolveOwners(record.owners, machine);
      if (owners.length < 1 || owners.length > STORE_OWNERS_MAX) continue;
      if (record.access === 'private') {
        if (sheet.is !== 'model') continue;
        const key = owners.join(',');
        const counted = privates.get(key) ?? { owners, count: 0, ids: new Set<string>() };
        privates.set(key, counted);
        const count = waitingIds(sheet.model).length;
        counted.count += count;
        waiting.push({ owners, count });
        if (liveIds(sheet.model).length === 0) continue;
        secret ??= this.#deps.secret.make();
        if (secret === null) return null; // no enrollment held: no id can be made that stays the same
        // a secret other than the one its stamp fingerprinted makes other ids than that stamp stands for
        if (fingerprint(secret) !== bound) {
          // one made now, where the stamp held none: nothing else tells of it, so the watch is, and the pass it asks for
          // stamps its fingerprint and sends the first ids under that stamp. None goes under `none`, which a list with
          // no record to upload could be finished and kept under, then sent again by a daemon that lost the secret
          if (bound === 'none') queueMicrotask(() => this.#tell());
          return null;
        }
        counted.ids.add(privateNoticeId(secret, sheet.storage, newestQuestion(sheet.model)!));
        continue;
      }
      if (!isStoreId(sheet.storage) || !isStoreName(keeper, 128)) continue;
      const project = held.get(keeper)?.project;
      const whose = { of: 'session' as const, session: keeper, project: isStoreName(project, 64) ? project : null, owners };
      if (sheet.is === 'unreadable') {
        const body: QuestionBody = { v: 1, session: sheet.storage, keeper, keeperGen: sheet.keeperGen, unreadable: true };
        sent.push({ envelope: { v: 1, kind: QUESTION_KIND, id: sheet.storage, whose, lapses: null, bytes: [] }, body });
        continue;
      }
      waiting.push({ owners, count: waitingIds(sheet.model).length });
      const notice = questionNotice(sheet.model);
      const body = questionBody(sheet.model, keeper, digests.get(sheet.storage) ?? {});
      sent.push({ envelope: { v: 1, kind: QUESTION_KIND, id: sheet.storage, whose, lapses: null, bytes: questionBytes(sheet.model), ...(notice === undefined ? {} : { notice }) }, body: body as Record<string, unknown> });
    }
    // M3: the sheets whose notice exists first, then the rest, each by storage session
    const ordered = sent.sort((a, b) => Number(b.envelope.notice !== undefined) - Number(a.envelope.notice !== undefined) || (a.envelope.id < b.envelope.id ? -1 : a.envelope.id > b.envelope.id ? 1 : 0));
    const counted: StorePrivate[] = [...privates.values()]
      .filter((set) => set.count > 0)
      .map((set) => ({ owners: set.owners, count: set.count, notices: [...set.ids].sort().slice(0, STORE_PRIVATE_NOTICES_MAX) }))
      .sort((a, b) => b.count - a.count || (a.owners.join(',') < b.owners.join(',') ? -1 : 1))
      .slice(0, STORE_PRIVATE_MAX);
    const told = waits && whole ? waitsOf(waiting) : undefined;
    if (whole) this.#unreadableSaid = false;
    else if (waits && !this.#unreadableSaid) {
      // said once, as an unreadable journal is, so the owner can find why the count stopped here: a count and an id alone
      this.#unreadableSaid = true;
      const unreadable = sheets.filter((sheet) => sheet.is === 'unreadable');
      this.#deps.log(`endpoint: question store says no waits: ${unreadable.length} sheet(s) cannot be read, among them ${unreadable[0]!.storage}`);
    }
    return { form: 'whole', status: { on: true, set, private: counted, ...(told === undefined ? {} : { waits: told }) }, records: ordered };
  }

  /** QS9's membership part: every session held, its lane, access, resolved owners and project, with the machine's owners. */
  #membership(owners: readonly string[]): string {
    const machine = [...owners].sort();
    const { records } = this.#deps;
    const sessions = records
      .sessions()
      .sort()
      .map((session) => {
        const record = records.recordOf(session);
        return record === null ? [session, null] : [session, record.lane, record.access ?? null, resolveOwners(record.owners, machine), records.get(session)?.project ?? null];
      });
    return digest([sessions, machine]);
  }
}

/** M3's stub: the notice's line, else the first open question's line, else `Question sheet`; `open` where a question is open. */
function stubOf(record: StoreRecord): { title: string; state: string } {
  const body = record.body as Partial<Extract<QuestionBody, { items: unknown }>>;
  const items = Array.isArray(body.items) ? body.items : [];
  const first = items.find((item) => item.part === 'open');
  const title = record.envelope.notice?.line ?? (first?.part === 'open' ? questionLine(first.question) : 'Question sheet');
  return { title, state: first === undefined ? 'pending' : 'open' };
}

