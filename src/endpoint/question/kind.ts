// The hosted store's `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS2 to QS9 and M3):
// one record for each of this machine's sheets that holds anything to act on, by its storage session, whose it is the
// keeper's owners'. Made inside the endpoint (QS3) from mawsd's `QuestionSource`, because a record needs what only the
// endpoint holds in the step that makes it: each session's record as sminos reported it (`rl10.members`), and the
// machine's owners by the head.
//
// **The stamp** reads no record and loads no spine: the sheet's root as listed with each record's files' stamp, whether
// the kind is on, the membership part (every session the endpoint holds, its lane, resolved owners, project and the MAWS
// session it is joined to, with the machine's owners), and the sheets whose session is archived (archived.ts). It is null while sminos's link is not whole (`linked()`): the records then are
// what a link left behind and prove nothing of whose a session is now.
// Nor is it made from owners whose head no longer stands at its last step: the engine asks the stamp again before each
// upload, and one that matched an old read's would send that read's records to an audience the head has since narrowed.
//
// **A read** is bound to a stamp call of its own (QS4): before its first await it takes the binding of the latest stamp
// call begun (the membership part and the root's listing with each record's files' stamp, as that call made them); it
// then awaits the owners, the source's read, each open question's digest and the root listed and stamped again, and
// makes its records in one synchronous step. H8: each record says the mark of the very read its questions came from, the
// MAWS session its keeper runs as (the join in the membership part) and whether its session is archived; a read that finds
// an archived word other than its stamp's keeps it, tells the watch and answers null, so the next stamp carries it. It answers null where the root cannot be listed now or its listing and
// stamps are not the ones that call took (the composite's section 3: nothing is sent from a read its source has moved
// on from, and the engine sends a list before it asks the stamp again), or, in the step, where the link is not whole,
// the head moved, or the membership part computed now is not the one that call took. The change that moved it has
// already told the watch, so the update is late, never lost.
//
// **Whose** (QS4): a sheet is its keeper's session's owners'. A keeper the endpoint holds no record of has no owners the
// machine can write, so its sheet is not sent; its `access` keeps nothing out, since `private` hides a session from
// others in the org and a record goes to the session's owners alone.
//
// **What waits** (H5's M6, MS14): on a link whose hub said it reads a status's `waits` (`hubReads`, which is in the
// stamp and the read's binding, the watch told when it changes), the status says, for each owner set, how many questions
// wait on it (`waitingIds`: open, with no queued line) across the sheets sent. Each record
// is counted once, by its storage session, under its keeper's owners, however many sessions name it (its former
// keepers), and whether its session runs or not. Whole or nothing: any sheet the read could not read, whoever it would be
// counted for, or more owner sets than `STORE_WAITS_MAX`, and the status says no `waits` at all.
//
// **A press** (M4) is press.ts's: `admit`, `stage`, `known`, `door` and `verdict`. The read asks the door's version
// (QS12) for the status's `set`, which runs no command while the installed sminos is the one last asked.
//
// Nothing here logs content: a storage session, a count, a kind's name.
import { createHash } from 'node:crypto';
import { isStoreId, isStoreName, STORE_OWNERS_MAX, type DeviceClass, type StoreRecord, type StoreWhose } from 'org-protocol';
import { questionDigest } from '@shared/sheet/bind';
import { waitingIds } from '@shared/sheet/cards';
import { keeperOf } from '@shared/sheet/model';
import { QUESTION_KIND, QUESTION_PROJECTION, questionBody, questionBytes, questionLine, questionNotice, type QuestionBody } from '@shared/sheet/store';
import type { QuestionSheetRead, QuestionSource } from '@shared/sheet/store-source';
import { SheetSessionWords, type SheetSessionsKept } from './archived';
import { resolveOwners } from '../fleet/select';
import type { Member, SeenWhat } from '../rl10/members';
import type { SessionRecord } from '../sources';
import type { KindRead, StoreKind } from '../store/kind';
import { waitsOf } from '../store/list';
import type { SheetBindingSource } from '../targets';
import { QuestionPresses, statusSet } from './press';

/** What the kind reads of the endpoint's records (`rl10.members`), all of it synchronous. */
export type QuestionRecords = {
  sessions(): string[];
  get(session: string): Member | null;
  recordOf(session: string): SessionRecord | null;
  linked(): boolean;
  /** H8: the MAWS session a session MAWS runs is joined to; null: none. */
  appSessionId(session: string): string | null;
  onSeen(listener: (what: SeenWhat) => void): () => void;
};

export type QuestionKindDeps = {
  source: QuestionSource;
  /** QS2: `1` on; `0` built and off. */
  on: boolean;
  records: QuestionRecords;
  /** The machine's owners as member ids under the head held now, and whether that head still stands (no spine). */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  /** M4: the sheet's bindings the endpoint holds, which `stage` reads in its step (`SheetBindingSource.record`). */
  bindings: Pick<SheetBindingSource, 'ready' | 'record'>;
  /** M4: the class the head lists for a member's device now, which a press's lines are stamped by; null: none. */
  deviceClass(member: string, device: string): DeviceClass | null;
  /** H8: what is kept of each sheet's session across a restart (`EndpointState.sheetSessions`). */
  kept: SheetSessionsKept;
  log(line: string): void;
  /** H5 (MS1, MS14): whether the hub on the present link reads a status's `waits`, asked with no await; `hubMoved` tells of a change. */
  hubReads(): boolean;
};

const OFF_READ: KindRead = { form: 'whole', status: { on: false, set: null }, records: [] };

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/**
 * What a stamp call took: its membership part, its root's listing with the stamps, the archived sheets, and whether the hub read
 * `waits`; null while that call has not made them (or could not).
 */
type Binding = { membership: string | null; listed: string | null; archived: string | null; waits: boolean | null };

export class QuestionKind {
  readonly kind: StoreKind;
  readonly #deps: QuestionKindDeps;
  readonly #presses: QuestionPresses;
  readonly #words: SheetSessionWords;
  /** The latest stamp call's binding: a read takes it before its first await. */
  #bound: Binding | null = null;
  #calls = 0;
  /** Whether the read that left `waits` out for an unreadable sheet was said: once a spell, again after a whole read. */
  #unreadableSaid = false;
  /** Each watch's `changed`, told of what moves the stamp with no file or telling of its own: the head, the hub. */
  readonly #watchers = new Set<() => void>();
  /** Files the engine asked for that are no longer the bytes named, while the root stands as `at` lists it: their record goes without them, as it would wait for them at the hub for good. */
  readonly #gone = { at: null as string | null, files: new Set<string>() };

  constructor(deps: QuestionKindDeps) {
    this.#deps = deps;
    this.#words = new SheetSessionWords(deps.kept, (line) => deps.log(line));
    const presses = (this.#presses = new QuestionPresses(deps));
    this.kind = {
      name: QUESTION_KIND,
      form: 'whole',
      stamp: () => this.stamp(),
      watch: (changed) => this.watch(changed),
      read: () => this.read(),
      stub: (record) => stubOf(record),
      open: (sha256) => this.#open(sha256),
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

  /** H8: the index said a session's record changed (`session.changed`): whether a sheet's session is archived may have moved. */
  sessionChanged(record: unknown): void {
    if (this.#deps.on && this.#words.changed(record)) this.#tell();
  }

  async #open(sha256: string): Promise<string | null> {
    if (!this.#deps.on) return null;
    const path = await this.#deps.source.ref(sha256);
    if (path === null && !this.#gone.files.has(sha256)) {
      this.#gone.files.add(sha256);
      this.#tell();
    }
    return path;
  }

  #tell(): void {
    for (const changed of [...this.#watchers]) changed();
  }

  /** QS9's stamp; `off` for a kind that is off; null while not linked, with no sminos home, a root that cannot be listed, or owners whose head moved during the call. */
  async stamp(): Promise<string | null> {
    if (!this.#deps.on) return 'off';
    const call = ++this.#calls;
    const bound: Binding = { membership: null, listed: null, archived: null, waits: null };
    this.#bound = bound; // a read begun now is bound to this call, whatever it finds
    if (!this.#deps.records.linked()) return null;
    const ownersRead = this.#deps.machineOwners();
    const owners = await ownersRead.owners.catch(() => null);
    const listed = owners === null ? null : await this.#deps.source.stamps();
    // a call that a newer one began after binds nothing: its pass is gone (the engine does not wait for an old link's)
    if (call !== this.#calls || owners === null || listed === null || !this.#deps.records.linked() || !ownersRead.stands()) return null;
    bound.membership = this.#membership(owners);
    bound.listed = JSON.stringify(listed);
    if (this.#gone.at !== bound.listed) {
      this.#gone.at = bound.listed;
      this.#gone.files.clear();
    }
    bound.archived = JSON.stringify(this.#words.archived());
    bound.waits = this.#deps.hubReads();
    return digest([QUESTION_KIND, QUESTION_PROJECTION, true, listed, bound.membership, bound.archived, bound.waits, [...this.#gone.files]]);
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
    const since = this.#words.now();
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
    this.#words.learn(sheets.flatMap((sheet) => (sheet.is === 'model' ? [{ storage: sheet.storage, keeper: keeperOf(sheet.model), indexed: sheet.indexed }] : [])), since);
    if (bound.archived === null || bound.archived !== JSON.stringify(this.#words.archived())) {
      this.#tell(); // the word this read found is kept, and no telling of its own says it: the next stamp carries it
      return null;
    }
    return this.#records(sheets, digests, [...owners].sort(), set, bound.waits);
  }

  /**
   * The records of one read and (`waits`) what waits, from the endpoint's records as they are in this step (QS4, QS5;
   * H5's MS14).
   */
  #records(sheets: readonly QuestionSheetRead[], digests: ReadonlyMap<string, Record<string, string>>, machine: readonly string[], set: number | null, waits: boolean): KindRead {
    const { records: held } = this.#deps;
    const sent: StoreRecord[] = [];
    // MS14: each record's waiting questions, once, under its keeper's owners; none told at all where any sheet could not
    // be read, before anything filters it: whom it would be counted for is not known, and a tally the hub holds is a number
    const waiting: Array<{ owners: string[]; count: number }> = [];
    const archived = new Set(this.#words.archived());
    const whole = sheets.every((sheet) => sheet.is === 'model');
    for (const sheet of sheets) {
      const keeper = sheet.is === 'model' ? keeperOf(sheet.model) : sheet.keeper;
      if (keeper === null) continue; // an unreadable record that names no keeper: nothing of it is handed to any remote caller
      const whose = whoseOf(held, keeper, machine);
      if (whose === null || !isStoreId(sheet.storage)) continue;
      if (sheet.is === 'unreadable') {
        const body: QuestionBody = { v: 1, session: sheet.storage, keeper, keeperGen: sheet.keeperGen, unreadable: true };
        sent.push({ envelope: { v: 1, kind: QUESTION_KIND, id: sheet.storage, whose, lapses: null, bytes: [] }, body });
        continue;
      }
      waiting.push({ owners: whose.owners, count: waitingIds(sheet.model).length });
      const notice = questionNotice(sheet.model);
      const body = questionBody(sheet.model, keeper, digests.get(sheet.storage) ?? {}, { mark: sheet.mark, appSessionId: held.appSessionId(keeper), archived: archived.has(sheet.storage) });
      sent.push({ envelope: { v: 1, kind: QUESTION_KIND, id: sheet.storage, whose, lapses: null, bytes: questionBytes(sheet.model, sheet.videos).filter(({ sha256 }) => !this.#gone.files.has(sha256)), ...(notice === undefined ? {} : { notice }) }, body: body as Record<string, unknown> });
    }
    // M3: the sheets whose notice exists first, then the rest, each by storage session
    const ordered = sent.sort((a, b) => Number(b.envelope.notice !== undefined) - Number(a.envelope.notice !== undefined) || (a.envelope.id < b.envelope.id ? -1 : a.envelope.id > b.envelope.id ? 1 : 0));
    const told = waits && whole ? waitsOf(waiting) : undefined;
    if (whole) this.#unreadableSaid = false;
    else if (waits && !this.#unreadableSaid) {
      // said once, as an unreadable journal is, so the owner can find why the count stopped here: a count and an id alone
      this.#unreadableSaid = true;
      const unreadable = sheets.filter((sheet) => sheet.is === 'unreadable');
      this.#deps.log(`endpoint: question store says no waits: ${unreadable.length} sheet(s) cannot be read, among them ${unreadable[0]!.storage}`);
    }
    return { form: 'whole', status: { on: true, set, ...(told === undefined ? {} : { waits: told }) }, records: ordered };
  }

  /** QS9's membership part: every session held, its lane, resolved owners, project and (H8) MAWS session, with the machine's owners. */
  #membership(owners: readonly string[]): string {
    return membershipOf(this.#deps.records, owners);
  }
}

/** The membership part of a stamp, the closed questions' kind's too: whose a sheet is can move with nothing on disk. */
export function membershipOf(records: Pick<QuestionRecords, 'sessions' | 'get' | 'recordOf' | 'appSessionId'>, owners: readonly string[]): string {
  const machine = [...owners].sort();
  const sessions = records
    .sessions()
    .sort()
    .map((session) => {
      const record = records.recordOf(session);
      return record === null ? [session, null] : [session, record.lane, resolveOwners(record.owners, machine), records.get(session)?.project ?? null, records.appSessionId(session)];
    });
  return digest([sessions, machine]);
}

/** Whose the sheet `keeper` keeps is, its owners as the endpoint holds them; null where nothing here says, and the sheet is not sent. */
export function whoseOf(records: Pick<QuestionRecords, 'get' | 'recordOf'>, keeper: string, machine: readonly string[]): (StoreWhose & { of: 'session' }) | null {
  const record = records.recordOf(keeper);
  if (record === null || !isStoreName(keeper, 128)) return null;
  const owners = resolveOwners(record.owners, machine);
  if (owners.length < 1 || owners.length > STORE_OWNERS_MAX) return null;
  const project = records.get(keeper)?.project;
  return { of: 'session', session: keeper, project: isStoreName(project, 64) ? project : null, owners };
}

/** M3's stub: the notice's line, else the first open question's line, else `Question sheet`; `open` where a question is open. */
function stubOf(record: StoreRecord): { title: string; state: string } {
  const body = record.body as Partial<Extract<QuestionBody, { items: unknown }>>;
  const items = Array.isArray(body.items) ? body.items : [];
  const first = items.find((item) => item.part === 'open');
  const title = record.envelope.notice?.line ?? (first?.part === 'open' ? questionLine(first.question) : 'Question sheet');
  return { title, state: first === undefined ? 'pending' : 'open' };
}

