// The question sheet's service on the spine (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §C, §E;
// S1 to S7): one per machine, started beside lane A's driver. It follows every record under the sminos home, whichever
// kind of session wrote it, announces each change small (`sheet.changed`, a summary), reads a model on demand, appends a
// window's inbox lines through the writer's door, and serves a record's bodies and takes its uploads.
//
// It is also what C4's page server calls, in process (`SpineRoot.sheet`), so every rule holds at this boundary and not
// only at the wire's: a session is taken only in the engine's id form (`isSheetSession`) before any path is made from
// it; every file is confined to the record (./files.ts); the door is located, and anything executed, only when there is
// a record to answer (`read` of a record with something open on it, or `put` to a session with a `state.json`); and an
// upload's bytes are checked here.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N19 to N22, §T7):
// a record a moved conversation keeps is one record under its storage session's directory, named by its keeper and the
// keepers before it. Every member that takes a session resolves it first (`resolve`, from the records the service holds)
// to the record it has a role on; its caches, `sheet.changed` and the attention item stay keyed by the storage session
// (X5). A summary's app session is its keeper's, else its storage session's. A session the record names a predecessor is
// `readStatus`'s fourth answer, which a launch reads to give it no proof of the sheet.
import { IncomingParts } from '@shared/transfer/incoming';
import { pressUploadName } from '@shared/sheet/store';
import type { ShellSource } from '@shared/host/shell-env';
import { join } from 'node:path';
import type { AppSessionId } from '@shared/graph/ids';
import type { DoorState } from '@shared/ipc/schema/sheet';
import type { ServiceHandler } from '@shared/spine/bus';
import type { CommandOutput, EventPayload } from '@shared/ipc/schema';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import type { SheetClosedLine, SheetClosedQuestion } from '@shared/sheet/closed';
import { SheetBodyRequestSchema, SheetLineSchema, filesOf, isSheetSession, isVideoHash, keeperOf, type SheetBody, type SheetBodyRequest, type SheetFileRead, type SheetImageType, type SheetJudged, type SheetLine, type SheetMark, type SheetModel, type SheetPutResult, type SheetRecordRead, type SheetSummary, type SheetVideo } from '@shared/sheet/model';
import { lineError, summaryOf, wireModel } from '@shared/sheet/read';
import { SEND_MAX_LINES } from '@shared/sheet/words';
import { watchTree, type WatchTreeHandle } from '@shared/fs/watch-tree';
import { readClosed, readClosedBody, readClosedQuestion } from './closed'; // the question sheet's C11
import { DOOR_NOT_STARTED, putLines } from './door';
import { picturePage, hasUpload, stageUpload, UPLOAD_MAX_BYTES, FILE_FAILED, FILE_GONE, GONE, imageTypeOfName, isInboxConfined, isRecord, readBody, readVideo, writeUpload } from './files';
import { locateSminos, type LocateDeps, type Located, type ProofCache } from './locate';
import { UNREADABLE, listRecords, pruneSheetDirectory, readRecord, recordIo, recordStamp, recordStampSync, sheetRoot, type RecordIo, type RecordKept, type Unreadable } from './reader';
import { SHEET_TIMING, type SheetTiming } from './timing';
import { NEUTRAL_DOOR } from '@shared/sheet/view';
import { admitPut, byOf, keptOf } from './remote'; // the question sheet's C6.1
import { HeldRecords, type SheetResolved } from './keepers'; // the question sheet's C8 (§T7), C7
import type { QuestionDoorSet, QuestionKeys, QuestionPutRun, QuestionStaged, QuestionStart } from '@shared/sheet/store-source';
import { createSheetPresses, storedKeys } from './press'; // the hosted store's H4 (M4)

export type { DoorState } from '@shared/ipc/schema/sheet';
export type { SheetResolved } from './keepers';

type Env = Record<string, string | undefined>;
type Facts = Pick<SheetSummary, 'appSessionId' | 'title' | 'live'>;

export interface SheetServiceDeps {
  home: Promise<string>; // sminosHome(deps.env, shellEnv), as lane A's driver gets it
  shell: ShellSource; // the login shell's environment, read at each run
  env: Env;
  configHome: Promise<string>; // the engine's config home, read under the login shell's environment
  sessionOf(engineSessionId: string): { appSessionId: AppSessionId; title: string | null; live: boolean } | null; // from the index
  onSessionsChanged(listener: () => void): () => void; // the index's sessions moved: one was added, changed its holder or title, or was removed
  emit(name: 'sheet.changed', payload: EventPayload<'sheet.changed'>): void;
  timing?: Partial<SheetTiming>; // over SHEET_TIMING
  io?: RecordIo; // the tests' seam: every touch of a record's state and inbox (./reader.ts)
  locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>; // the tests' seam: the locator's own
}

export type SheetListener = (summary: SheetSummary | null, session: string, was: SheetSummary | null) => void;

/**
 * What one read of a record verified (the question sheet's C6.3, §Q2): its model (null: no record, or one it cannot
 * read), or `fresh: false` where the read could not pair the record's two files now (`busy`), which is no proof of what
 * the record holds.
 */
export type VerifiedRead = { fresh: true; model: SheetModel | null } | { fresh: false };

/**
 * The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS9): one record by its storage
 * session exactly, never through the address a keeper or former keeper is (`resolve`): `none`, no record there; its model,
 * with the mark of the read that made it (H8; null: the record has no nonce);
 * or a record this build cannot read, with the keeper its own state names (null: none). `fresh: false`: its files could
 * not be paired now.
 */
export type StoredRead = { fresh: true; is: 'none' } | { fresh: true; is: 'model'; model: SheetModel; mark: SheetMark | null } | { fresh: true; is: 'unreadable'; kept: RecordKept | null } | { fresh: false };

/**
 * What the service holds after a scan (the question sheet's C6.3, §Q5): every record it holds or its last scan listed (a
 * record its file watch read between two scans is held from that read on), with the stamp its last read of that record
 * was made against (null: listed and never read to a verdict, or its last read could not pair its files); `complete`
 * false where its last listing of the root failed, or it found no home, so `records` proves no absence.
 */
export type SheetHeld = { complete: boolean; records: ReadonlyMap<string, string | null> };

/**
 * C8 (M4's fix round): the record an answer was read from, as the endpoint binds it: its keeper and generation, and whether
 * it fell back (a fallback moves no pair, but changes what each outcome says).
 */
export type SheetProvenance = { keeper: string; keeperGen: number; fellBack?: true };
/** A body with the provenance of the one verified read that gave it; `body` null: `admits` refused that record's model. */
export type VerifiedBody = { fresh: true; model: SheetModel | null; body: SheetBody | null } | { fresh: false };

export interface SheetService {
  // C8: synchronous, from the records the service holds now (a keeper change reaches it a moment after the file); null for
  // a session no record it holds names
  resolve(session: string): SheetResolved | null;
  list(): Promise<SheetSummary[]>;
  // C6.3's walk (M4): `locate`, the phone's page: where the model can be answered and the door is not known, its location
  // is waited on (within `timing.cardsDoorMs`, the probe at its own bound) before the answer, so the door the page states
  // does not depend on which session was read first; past that bound it is told the door unknown and hears the first
  // location as a read behind it does. Without it, located behind the answer as the view's and the window's reads are
  read(session: string, options?: { locate?: boolean }): Promise<SheetModel | null>;
  // C6.3: the model this call's own read verified; what admits a write or a body (what is drawn is `read`). `locate`, the
  // phone's page (the branch review: its cut says whether it is fresh): a verified model's door is located as `read`'s is
  readVerified(session: string, options?: { locate?: boolean }): Promise<VerifiedRead>;
  // C8 (M4's fix round): the provenance of the record `session` has a role on as the disk holds it now (its files' stamp
  // looked at, the record read again where it moved since the last read); null where it cannot be verified now (being
  // written) or names no keeper (a record it cannot read whose state names none; one whose state names its keeper
  // answers that keeper: A-F1)
  current(session: string): Promise<SheetProvenance | null>;
  // C8 (M4's fix round 2): synchronous, two `stat` calls: whether the record `session` has a role on moved on the disk
  // since the service last read it (its files' stamp differs from that read's, or that read could not pair); false where
  // it holds none
  stale(session: string): boolean;
  // C8 (M4's fix round): a body served from one verified read of the record, with that read's model (its provenance):
  // `admits` judged on the same model; the read made again (once) where the address came to name another record, or the
  // record's provenance moved, while the bytes were read; `fresh: false` where it cannot be verified
  verifiedBody(session: string, of: SheetBodyRequest, admits?: (model: SheetModel) => boolean): Promise<VerifiedBody>;
  readStatus(session: string): Promise<SheetRecordRead>; // a read as `read` makes it, with what it found (the question sheet's C5, F5)
  // C8 (N28): `judged`, the keeper and generation the endpoint judged a remote put on: the door appends it only while they
  // are the record's, and answers `moved` otherwise; a local put names none
  put(session: string, lines: SheetLine[], judged?: SheetJudged): Promise<SheetPutResult>;
  body(session: string, of: SheetBodyRequest): Promise<SheetBody>;
  // The question sheet's C9, Track V (E3, §I2): a page of a video's bytes, only for a hash a video of an open question of
  // the session's model carries, that model's stamp the disk's, from `videos/` of the record it was read from; `failed`
  // while the record is mid-write, `gone` otherwise
  file(session: string, video: string, offset: number, length: number): Promise<SheetFileRead>;
  // The question sheet's C11 (./closed.ts): the session's previous questions, for this machine's surfaces alone: the
  // closed ones as the sheet lists them (null: no record here, or none this build reads); one as it stood when it closed
  // (null: the record names no closing of it); and a text or an image that one captured, by its hash
  closed(session: string): Promise<SheetClosedLine[] | null>;
  closedQuestion(session: string, id: string): Promise<SheetClosedQuestion | null>;
  closedBody(session: string, id: string, ref: string): Promise<SheetBody>;
  picture(session: string, ref: string, offset: number): Promise<CommandOutput<'sheet.picture'>>;
  upload(session: string, image: { mediaType: SheetImageType; data: string } | { bytes: Buffer; name: string; judged: SheetJudged }): Promise<{ ok: true; path: string } | { ok: false; why: string }>;
  onChange(listener: SheetListener): () => void; // what §H's items are made from
  verified(session: string): SheetModel | null; // the model last verified, as the last announcement stood: no read, nothing located (§H's items)
  summary(session: string): SheetSummary | null; // C6.3: that one record's summary as the service holds it now: no read, no other record looked at
  held(): SheetHeld | null; // C6.3 (§Q5): what it holds after its scans; null until its first scan is done. Reads nothing
  onInventory(listener: () => void): () => void; // C6.3: after its first scan, and after any scan that changes `complete` or the set of records listed
  door(): DoorState; // what is known now; it starts nothing
  readonly ready: Promise<void>; // the first scan of the home has announced every record it found (at once with no home)
  stop(): void;
}

/**
 * The hosted store's calls on the sheet's service (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md): a
 * second interface the same service object implements, not members of `SheetService`, whose typed stand-ins in the
 * sheet's suites would each need an edit for a member added there (that plan's acceptance 16).
 */
export interface SheetStoreCalls {
  // QS9: the record whose directory `storage` names, never resolved as an address: the entry the service holds where its
  // files have not moved since that entry's read, else what a read of this call verifies
  readStored(storage: string): Promise<StoredRead>;
  // M4 (QS12): `sminos sheet version`, kept by the installed sminos's token (./press.ts)
  doorSet(): Promise<QuestionDoorSet>;
  // M4 (QS13): `sminos sheet version --session`
  start(storage: string): Promise<QuestionStart | null>;
  // M4: what one verified read of the record `storage` names (`readStored`) holds of `keys`; `busy` with no home, `none`
  // only where that record's directory is seen absent
  keys(storage: string, keys: readonly string[]): Promise<QuestionKeys>;
  // M4: a fetched file saved as the record's upload under `name` (./files.ts, `stageUpload`)
  stage(storage: string, name: string, from: string, judged: { keeper: string; keeperGen: number }): Promise<QuestionStaged>;
  // M4: one run of the door with a press's lines, at the sminos whose token is `token`, returned as it ran
  pressPut(storage: string, lines: readonly Record<string, unknown>[], judged: { keeper: string; keeperGen: number }, token: string, stands: () => boolean): Promise<QuestionPutRun>;
}

// One record as the service last verified it: its model (null when unreadable) and that read's mark, its summary, what an
// announcement is decided by (`token`), and the files' stamp the poll compares (null: read again at the next tick). `kept` (A-F1): for a
// record it cannot read, the keeper its state still names, where it names one. The model and kept are replaced only
// with the entry (`HeldRecords.set`), which keeps the keepers' reverse map.
interface Entry {
  readonly model: SheetModel | null;
  readonly kept?: RecordKept;
  readonly mark: SheetMark | null;
  summary: SheetSummary;
  token: string;
  stamp: string | null;
}

const NO_FACTS: Facts = { appSessionId: null, title: null, live: null };
const NO_RECORD: SheetRecordRead = { status: 'none' };
const BUSY: SheetRecordRead = { status: 'busy' };
const sameFacts = (a: Facts, b: Facts): boolean => a.appSessionId === b.appSessionId && a.title === b.title && a.live === b.live;
const refused = (message: string): SheetPutResult => ({ ok: false, why: 'refused', message });
const NO_SHEET: SheetPutResult = { ok: false, why: 'no-sheet', message: 'This session has no question sheet on this Mac.' };
const UNREADABLE_PUT = 'This sheet was written by a newer sminos, so it can’t be answered from another device.';
const OUT_OF_TIME: SheetPutResult = { ok: false, why: 'failed', message: 'The sminos command did not answer in time; send again.' };
const sameDoor = (a: DoorState, b: DoorState): boolean => JSON.stringify(a) === JSON.stringify(b); // each built here, keys in one order
const SHA256 = /^[0-9a-f]{64}$/; // a video named by its hash (C9, Track V)
// Something a person could act on: an open question, or a dismissal they could take back.
const answerable = (model: SheetModel): boolean => model.open.length > 0 || model.hidden.length > 0;
const NO_STORED: StoredRead = { fresh: true, is: 'none' };
const storedOf = (entry: Pick<Entry, 'model' | 'kept' | 'mark'>): StoredRead => (entry.model !== null ? { fresh: true, is: 'model', model: entry.model, mark: entry.mark } : { fresh: true, is: 'unreadable', kept: entry.kept ?? null });
const verifiedOf = (read: StoredRead): VerifiedRead => (read.fresh ? { fresh: true, model: read.is === 'model' ? read.model : null } : read);

export function createSheetService(deps: SheetServiceDeps): SheetService & SheetStoreCalls {
  const timing: SheetTiming = { ...SHEET_TIMING, ...deps.timing };
  const io = deps.io ?? recordIo;
  const entries = new HeldRecords<Entry>(); // C8 (§T7), C7: with the reverse map of the keepers they name (./keepers.ts)
  const listeners = new Set<SheetListener>();
  const reading = new Map<string, { again: boolean; done: Promise<StoredRead> }>();
  const found = new Map<string, SheetRecordRead>(); // what each record's latest read found: `readStatus`'s answer
  const debounces = new Map<string, NodeJS.Timeout>();
  const proofs: ProofCache = new Set();
  let home: string | null = null;
  let stopped = false;
  let watcher: WatchTreeHandle | null = null;
  let poll: NodeJS.Timeout | null = null;
  let rootPoll: NodeJS.Timeout | null = null; // while the root does not exist (or its watch failed)
  let scanning = false;
  // C6.3 (§Q5): what the last scan listed and whether its listing succeeded; null before the first scan is done
  let inventory: { complete: boolean; listed: readonly string[] } | null = null;
  const inventoryListeners = new Set<() => void>();
  let doorState: DoorState = { known: false };
  let locating: Promise<Located> | null = null;
  // C6.3's walk (M4): the records whose reads answered while the door was not known (and whether a list did), the ones
  // the door's first location is announced for; a read that waited on the location was told the door it found
  const toldUnknown = new Set<string>();
  let listedUnknown = false;

  // C8 (N20): a record's app session is its keeper's, else its storage session's; one that cannot be read, the keeper's its
  // state still names (A-F1), else its storage session's
  const keeperNamed = (entry: Pick<Entry, 'model' | 'kept'>): string | undefined => entry.model?.keeper ?? entry.kept?.keeper;
  const factsOf = (session: string, keeper: string | undefined): Facts =>
    (keeper !== undefined && keeper !== session ? deps.sessionOf(keeper) : null) ?? deps.sessionOf(session) ?? NO_FACTS;

  const provenanceOf = (resolved: Pick<SheetResolved, 'keeper' | 'keeperGen' | 'fellBack'>): SheetProvenance => ({ keeper: resolved.keeper, keeperGen: resolved.keeperGen, ...(resolved.fellBack === true ? { fellBack: true as const } : {}) });
  // Two reads of one record agree on its provenance: its keeper, its generation and whether it fell back (or neither is)
  const sameProvenance = (a: SheetModel | null, b: SheetModel | null): boolean =>
    a === null || b === null ? a === b : keeperOf(a) === keeperOf(b) && (a.keeperGen ?? 0) === (b.keeperGen ?? 0) && (a.fallback === undefined) === (b.fallback === undefined);
  // C8 (§T7): the record a session has a role on, from the records held (./keepers.ts)
  const resolve = (session: string): SheetResolved | null => entries.resolve(session);
  // The directory a session's acts reach: its record's storage session, else its own name (a record not held yet)
  const storageOf = (session: string): string => resolve(session)?.storage ?? session;

  const announce = (session: string, summary: SheetSummary | null, was: SheetSummary | null) => {
    if (stopped) return;
    deps.emit('sheet.changed', { session, summary });
    for (const listener of [...listeners]) listener(summary, session, was);
  };

  // The record's files as the poll compares them: `state.json` and the inbox, each by size and modification time.
  const stampOf = (session: string): Promise<string> => recordStamp(home!, session);
  const lengthsOf = (stamp: string): string => stamp.split('|').slice(1, 3).map((part) => part.split(':')[0]!).join('+');
  // What an announcement is decided by: the seq, the lengths of the inbox and the press file, the record's nonce (H8: what
  // the summary's mark is made of, each of which can move alone), the count of queued lines, and (C8) the keeper's
  // generation and whether the record fell back, so a keeper change is announced whatever else moved
  const tokenOf = (model: SheetModel, stamp: string, mark: SheetMark | null): string =>
    `${model.seq}:${lengthsOf(stamp)}:${mark?.nonce ?? ''}:${model.sent.filter((sent) => sent.state === 'queued').length}:${model.keeperGen ?? 0}:${model.fallback === undefined ? '' : 'fell-back'}`;

  // One read of a record, and its announcement when it appeared, went, or its seq, a tail file's length, its nonce, its
  // count of queued lines or its join to the index moved. A read that cannot pair changes nothing and is made again at the next
  // tick. It answers what it verified (C6.3).
  async function readOnce(session: string): Promise<StoredRead> {
    const stamp = await stampOf(session);
    const result = await readRecord(home!, session, io).catch((): Unreadable => ({ unreadable: UNREADABLE.record }));
    if (stopped) return { fresh: false };
    const was = entries.get(session) ?? null;
    if (result === null) found.delete(session);
    else found.set(session, 'busy' in result ? BUSY : 'model' in result ? { status: 'ok', model: result.model } : { status: 'unreadable', why: result.unreadable });
    if (result === null) {
      if (was !== null) {
        entries.delete(session);
        announce(session, null, was.summary);
      }
      return NO_STORED;
    }
    if ('busy' in result) {
      if (was !== null) was.stamp = null;
      return { fresh: false };
    }
    const facts = (keeper: string | undefined) => factsOf(session, keeper);
    let entry: Entry;
    if ('model' in result) entry = { model: result.model, mark: result.mark, summary: summaryOf(result.model, facts(result.model.keeper), result.mark), token: tokenOf(result.model, stamp, result.mark), stamp };
    else {
      // A-F1: the keeper its state still names, which the summary names as a readable record's would, and whose change is announced
      const { kept } = result;
      const keeper = kept !== undefined && kept.keeper !== session ? { keeper: kept.keeper } : {};
      const summary: SheetSummary = { session, ...facts(kept?.keeper), seq: 0, open: 0, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: true, ...keeper };
      const token = `unreadable:${result.unreadable}:${kept === undefined ? '' : `${kept.keeper}:${kept.keeperGen}:${kept.fellBack === true ? 'fell-back' : ''}`}`;
      entry = { model: null, ...(kept === undefined ? {} : { kept }), mark: null, summary, token, stamp };
    }
    entries.set(session, entry);
    if (was === null || was.token !== entry.token || !sameFacts(was.summary, entry.summary)) announce(session, entry.summary, was?.summary ?? null);
    return storedOf(entry);
  }

  // Reads a record, one read of it at a time: asked again while one is under way, it reads once more after, so what it
  // answers is what a read begun after the ask verified.
  function refresh(session: string): Promise<StoredRead> {
    const current = reading.get(session);
    if (current !== undefined) {
      current.again = true;
      return current.done;
    }
    const state: { again: boolean; done: Promise<StoredRead> } = { again: false, done: Promise.resolve<StoredRead>({ fresh: false }) };
    state.done = (async () => {
      try {
        for (;;) {
          state.again = false;
          const read = await readOnce(session);
          if (!state.again || stopped) return read;
        }
      } finally {
        reading.delete(session);
      }
    })();
    reading.set(session, state);
    return state.done;
  }

  // Every record listed, each read when its files moved since its last verified read; each one gone, dropped.
  async function scan(): Promise<void> {
    if (scanning || stopped || home === null) return;
    scanning = true;
    try {
      let complete = true;
      const listed = await listRecords(home).catch(() => ((complete = false), [] as string[]));
      const reads: Promise<unknown>[] = [];
      for (const session of listed) {
        const entry = entries.get(session);
        if (entry === undefined || entry.stamp === null || entry.stamp !== (await stampOf(session))) reads.push(refresh(session));
      }
      const isListed = new Set(listed); // the question sheet's C7: a machine's worth of records, not a few
      for (const session of entries.keys()) if (!isListed.has(session)) reads.push(refresh(session));
      await Promise.all(reads);
      if (stopped) return;
      const was = inventory;
      inventory = { complete, listed };
      if (was === null || was.complete !== complete || was.listed.join('\n') !== listed.join('\n')) {
        for (const listener of [...inventoryListeners]) listener();
      }
    } finally {
      scanning = false;
    }
  }

  // A change under a record's directory reads that record after `debounceMs`; a change the platform names no file of,
  // a scan. Within a record only its own directory is watched: its state and inbox are there.
  function arm(): void {
    if (watcher !== null || stopped || home === null) return;
    const root = sheetRoot(home);
    try {
      watcher = watchTree(root, { prune: pruneSheetDirectory }, (_event, filename) => {
        if (filename === null) return void scan();
        const session = filename.split('/')[0]!;
        if (!isSheetSession(session)) return;
        clearTimeout(debounces.get(session));
        const timer = setTimeout(() => {
          debounces.delete(session);
          void refresh(session);
        }, timing.debounceMs);
        timer.unref();
        debounces.set(session, timer);
      });
      watcher.on('error', () => {
        watcher?.close();
        watcher = null;
        lookForRoot();
      });
    } catch {
      watcher = null; // no root yet
      lookForRoot();
    }
  }

  // While the root is not watched, it is looked for every `rootPollMs`, so the first record under a home that had no
  // sheet/ shows within a second and not at the next poll; once it is watched, it is scanned at once.
  function lookForRoot(): void {
    if (rootPoll !== null || stopped) return;
    rootPoll = setInterval(() => {
      if (stopped || home === null) return;
      arm();
      if (watcher === null) return;
      clearInterval(rootPoll!);
      rootPoll = null;
      void scan();
    }, timing.rootPollMs);
    rootPoll.unref();
  }

  const ready: Promise<void> = deps.home.then(
    async (resolved) => {
      if (stopped) return;
      home = resolved;
      arm();
      await scan();
      if (stopped) return;
      poll = setInterval(() => {
        arm();
        void scan();
      }, timing.pollMs);
      poll.unref();
    },
    () => {
      // no sminos home here (a test runner's refusal): nothing to follow, nothing listed, and no absence proven (C6.3)
      if (stopped) return;
      inventory = { complete: false, listed: [] };
      for (const listener of [...inventoryListeners]) listener();
    },
  );

  // The index's join moved: each summary projected again from the model held, no file read.
  let projecting = false;
  const offSessions = deps.onSessionsChanged(() => {
    if (projecting) return;
    projecting = true;
    queueMicrotask(() => {
      projecting = false;
      for (const [session, entry] of entries) {
        const facts = factsOf(session, keeperNamed(entry));
        if (sameFacts(entry.summary, facts)) continue;
        const was = entry.summary;
        entry.summary = { ...entry.summary, ...facts };
        announce(session, entry.summary, was);
      }
    });
  });

  // A move of the door's state reaches the windows as an announcement of every record held, its summary as it was: a
  // window re-reads what it watches and takes the door from that read, and the next list carries it. Only the windows
  // hear it; nothing of a record changed, so the service's own listeners (§H) do not. The door's first location (C6.3's
  // walk, M4) is announced only for the records a read answered while it was not known, or every record where a list
  // did: an announcement of a record nobody was told an unknown door for would make its readers read again on account of
  // another record's read.
  const announceDoor = (was: DoorState) => {
    if (stopped) return;
    const every = was.known || listedUnknown;
    for (const [session, entry] of entries) if (every || toldUnknown.has(session)) deps.emit('sheet.changed', { session, summary: entry.summary });
    toldUnknown.clear();
    listedUnknown = false;
  };

  // The door's state, located again only while it is not known to be available, or at a put; one location at a time,
  // its probe bounded by `probeMs` (less when a put has less left).
  function locate(probeMs = timing.probeMs): Promise<Located> {
    locating ??= (async () => {
      const located = await locateSminos({ env: deps.env, shell: await deps.shell.read(), shellAnswered: deps.shell.answered(), configHome: await deps.configHome, home: home!, proofs, probeMs, ...deps.locate });
      const was = doorState;
      doorState = located.ok ? { known: true, available: true } : { known: true, available: false, reason: located.detail };
      if (!sameDoor(was, doorState)) announceDoor(was);
      if (!located.ok && located.reason === 'no-answer' && again === null && !stopped) {
        again = setTimeout(() => {
          again = null;
          lookAgain();
        }, timing.doorAgainMs);
        again.unref();
      }
      return located;
    })().finally(() => {
      locating = null;
    });
    return locating;
  }

  // A door that gave no answer (a busy Mac, or one looked for without the shell's own PATH) is looked for again by itself:
  // a read would do it, but a window that was told of no door asks for none. After the location under way, which began
  // with what was known then.
  let again: NodeJS.Timeout | null = null;
  function lookAgain(): void {
    void (locating ?? Promise.resolve())
      .then(() => (!stopped && home !== null && doorState.known && !doorState.available ? locate() : null))
      .catch(() => {});
  }
  const offShell = deps.shell.onAnswer(lookAgain);

  // A location within what is left of a put's budget: null when the budget ran out first (a location already under way,
  // a read's, is not waited on past it).
  async function locateWithin(deadline: number): Promise<Located | null> {
    const left = deadline - Date.now();
    if (left <= 0) return null;
    let timer: NodeJS.Timeout | undefined;
    const outOfTime = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), left);
    });
    try {
      return await Promise.race([locate(Math.min(timing.probeMs, left)), outOfTime]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * `model` as a read answers it, its door located: where it can be answered and the door is not known. `wait`, the
   * phone's page (C6.3's walk): a door never located is waited on before the answer, within the page's bound; the probe
   * keeps its own (the machine's state, which a shorter one would record as a failure for every reader). Past the bound
   * the page was told the door unknown, so the first location is announced for it as for a read behind it. Else located
   * behind the answer: the read answers within the host's deadline whatever the probe does, the door's state as it
   * stands until the probe ends.
   */
  async function located(session: string, model: SheetModel | null, wait: boolean): Promise<SheetModel | null> {
    if (model === null || !answerable(model) || (doorState.known && doorState.available)) return model;
    if (wait && !doorState.known) {
      await within(locate(), timing.cardsDoorMs).catch(() => null);
      if (!doorState.known) toldUnknown.add(session);
      return model;
    }
    if (!doorState.known) toldUnknown.add(session);
    void locate().catch(() => {});
    return model;
  }

  // `promise`, or null once `ms` passed first (the promise goes on).
  async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
    let timer: NodeJS.Timeout | undefined;
    const outOfTime = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms);
    });
    try {
      return await Promise.race([promise, outOfTime]);
    } finally {
      clearTimeout(timer);
    }
  }

  // QS9: the record whose directory `storage` names, never resolved as an address
  async function readStored(storage: string): Promise<StoredRead> {
    if (!isSheetSession(storage)) return NO_STORED;
    await ready;
    if (home === null) return NO_STORED;
    const entry = entries.get(storage);
    // the files' stamp, as the poll compares it: unchanged since the entry's read, the entry is what the disk holds
    if (entry !== undefined && entry.stamp !== null && entry.stamp === (await stampOf(storage).catch(() => null))) return storedOf(entry);
    return refresh(storage);
  }

  // M4: a press's calls of the door (./press.ts), under the same home, shell and locator as `put`
  const presses = createSheetPresses({ home: deps.home, shell: deps.shell, env: deps.env, configHome: deps.configHome, ...(deps.locate === undefined ? {} : { locate: deps.locate }), timing: { probeMs: timing.probeMs, putMs: timing.putMs } });

  async function modelOf(session: string): Promise<SheetModel | null> {
    if (!entries.has(session)) await refresh(session);
    return entries.get(session)?.model ?? null;
  }

  // A body of the record under `session` (its storage session), as `model` names it: an upload from the record's files
  // alone (served only from a record, as it is taken only into one); a reference only of a question open in `model`; a
  // text only of an outcome pending in it.
  async function bodyFrom(session: string, model: SheetModel | null, of: SheetBodyRequest): Promise<SheetBody> {
    const record = join(sheetRoot(home!), session);
    if ('upload' in of) {
      if (!(await isRecord(record))) return GONE;
      const name = of.upload.slice('uploads/'.length);
      return readBody(record, 'uploads', name, imageTypeOfName(name) ?? '');
    }
    if (model === null) return GONE;
    if ('ref' in of) {
      // C9, Track V (E4): a video is never a body. Its hash is refused here, before `references` is looked at, so the
      // refusal does not rest on the lookup's finding no reference by it; the bytes are only `file`'s
      if (isVideoHash(model, of.ref)) return GONE;
      const reference = model.open.flatMap((question) => question.references).find((candidate) => candidate.sha256 === of.ref);
      if (reference === undefined) return GONE;
      return readBody(record, 'refs', reference.sha256, reference.kind === 'text' ? 'text' : (reference.mediaType ?? ''));
    }
    const file = `texts/${of.text}.txt`;
    if (!model.pending.some((outcome) => (outcome as { textFile?: unknown }).textFile === file)) return GONE;
    return readBody(record, 'texts', `${of.text}.txt`, 'text');
  }

  return {
    resolve,

    async list() {
      await ready;
      if (!doorState.known) listedUnknown = true; // the list's door, as it stands
      return [...entries.values()].map((entry) => entry.summary).sort((a, b) => (a.session < b.session ? -1 : a.session > b.session ? 1 : 0));
    },

    async read(session, options) {
      if (!isSheetSession(session)) return null;
      await ready;
      if (home === null) return null;
      const storage = storageOf(session);
      await refresh(storage);
      return located(storage, entries.get(storage)?.model ?? null, options?.locate === true);
    },

    async readVerified(session, options) {
      if (!isSheetSession(session)) return { fresh: true, model: null };
      await ready;
      if (home === null) return { fresh: true, model: null };
      const storage = storageOf(session);
      const verified = verifiedOf(await refresh(storage));
      // the phone's page draws a verified model and states its door as `read` would; an admission locates nothing
      if (verified.fresh && options?.locate === true) await located(storage, verified.model, true);
      return verified;
    },

    readStored,

    async keys(storage, keys) {
      if (!isSheetSession(storage)) return { is: 'busy' };
      await ready;
      if (home === null) return { is: 'busy' };
      return storedKeys(join(sheetRoot(home), storage), await readStored(storage), keys);
    },

    doorSet: () => presses.doorSet(),
    start: (storage) => presses.start(storage),
    stage: (storage, name, from, judged) => presses.stage(storage, name, from, judged),
    pressPut: (storage, lines, judged, token, stands) => presses.put(storage, lines, judged, token, stands),

    async readStatus(session) {
      if (!isSheetSession(session)) return NO_RECORD;
      await ready;
      if (home === null) return NO_RECORD;
      await refresh(storageOf(session));
      // C8 (N22): the role as the record reads now; a predecessor is launched without the sheet whatever it holds
      const now = resolve(session);
      if (now?.role === 'predecessor') {
        const model = entries.get(now.storage)?.model;
        return { status: 'predecessor', keeper: model?.fallback?.successor ?? now.keeper };
      }
      return found.get(now?.storage ?? session) ?? NO_RECORD;
    },

    async put(session, lines, judged) {
      if (!isSheetSession(session)) return refused('A sheet’s session is named by its engine session id.');
      if (lines.length === 0) return refused('A put carries at least one inbox line.');
      if (lines.length > SEND_MAX_LINES) return refused(`A put carries at most ${SEND_MAX_LINES} inbox lines.`);
      // Each line a surface's, as the wire holds it (no `delivered`, no field the door fills), for a caller in the
      // process too (C4's page through `SpineRoot.sheet`); then the rules across its fields. The parsed copies are what
      // is written, and written again on a retry: the caller's array, still theirs, may change across the awaits below.
      const parsed: SheetLine[] = [];
      for (const [i, line] of lines.entries()) {
        const surface = SheetLineSchema.safeParse(line);
        if (!surface.success) return refused(`Line ${i + 1} is not a surface’s inbox line.`);
        const why = lineError(surface.data);
        if (why !== null) return refused(`Line ${i + 1} is not an inbox line: ${why}.`);
        parsed.push(surface.data);
      }
      // One budget for the probe and the door, inside the wire's: the door gets what the location left of it.
      const deadline = Date.now() + timing.putMs;
      await ready;
      if (home === null) return { ok: false, why: 'unavailable', message: 'This Mac has no sminos home to answer in.' };
      // Nothing is located or run for a session with no record (X2). A removal racing this check is the door's to
      // settle: it answers 3, read as no-sheet. C8: the record is the one the address has a role on; the door is asked
      // under the address itself, resolves it again under the record's lock, and names it in its result.
      const storage = storageOf(session);
      const record = join(sheetRoot(home), storage);
      if (!(await isRecord(record))) return NO_SHEET;
      // Confinement (§C): an inbox that is a link or not a regular file is refused before anything runs, as the reader
      // refuses to read it; the writer's own check is not relied on.
      if (!(await isInboxConfined(record))) return refused('The sheet’s inbox is a link or not a regular file.');
      if (judged) {
        for (const path of new Set(parsed.flatMap((line) => line.images ?? []))) {
          if (!(await hasUpload(record, path))) return refused('A picture is missing from the sheet. Paste it again.');
        }
      }
      const send = async (): Promise<SheetPutResult> => {
        const located = await locateWithin(deadline);
        if (located === null) return OUT_OF_TIME;
        if (!located.ok) return { ok: false, why: 'unavailable', message: located.detail };
        const left = deadline - Date.now();
        return left <= 0 ? OUT_OF_TIME : putLines(located.cli, session, parsed, left, judged);
      };
      let result = await send();
      if (!result.ok && result.message === DOOR_NOT_STARTED) {
        // A plugin update removed the old version's directory: the command is found and proven again, and the lines,
        // which nothing appended, sent once more.
        proofs.clear();
        result = await send();
      }
      void refresh(storage);
      return result;
    },

    async body(asked, of) {
      if (!isSheetSession(asked) || !SheetBodyRequestSchema.safeParse(of).success) return GONE;
      await ready;
      if (home === null) return GONE;
      const session = storageOf(asked);
      return bodyFrom(session, 'upload' in of ? null : await modelOf(session), of);
    },

    async picture(asked, ref, offset) {
      if (!isSheetSession(asked) || !SHA256.test(ref) || !Number.isSafeInteger(offset) || offset < 0) return { ok: false };
      await ready;
      if (home === null) return { ok: false };
      const storage = storageOf(asked);
      const read = await readStored(storage);
      if (!read.fresh || read.is !== 'model') return { ok: false };
      const { model } = read;
      const kept = { keeper: keeperOf(model), keeperGen: model.keeperGen ?? 0, ...(model.fallback !== undefined && { fellBack: true as const }) };
      const image = !isVideoHash(model, ref) && model.open.flatMap(q => q.references).find(r => r.kind === 'image' && r.sha256 === ref);
      if (!image) return { ok: false, ...kept };
      const page = await picturePage(join(sheetRoot(home), storage), ref, offset);
      return page && page.mediaType === image.mediaType && page.bytes === image.bytes ? { ...page, ...kept } : { ok: false, ...kept };
    },

    async file(asked, video, offset, length) {
      if (!isSheetSession(asked) || !SHA256.test(video) || !Number.isInteger(offset) || offset < 0 || !Number.isInteger(length) || length < 1 || length > ATTACHED_PAGE_BYTES) return FILE_GONE;
      await ready;
      if (home === null) return FILE_GONE;
      const session = storageOf(asked);
      // each page admitted by a model whose files' stamp is the disk's, as `readStored` gives it: a question closed since
      // the cache's read names no video, though its file stays on the disk until the watcher sees it (the review of M5)
      const read = await readStored(session);
      if (!read.fresh) return FILE_FAILED; // the record mid-write: no model proves the video's question open now
      const model = read.is === 'model' ? read.model : null;
      const found = model?.open.flatMap(filesOf).find((file): file is SheetVideo => file.kind === 'video' && file.sha256 === video);
      return found === undefined ? FILE_GONE : readVideo(join(sheetRoot(home), session), found, offset, length);
    },

    async closed(session) {
      if (!isSheetSession(session)) return null;
      await ready;
      return home === null ? null : readClosed(home, storageOf(session), io);
    },

    async closedQuestion(session, id) {
      if (!isSheetSession(session)) return null;
      await ready;
      return home === null ? null : readClosedQuestion(home, storageOf(session), id, io);
    },

    async closedBody(session, id, ref) {
      if (!isSheetSession(session)) return GONE;
      await ready;
      return home === null ? GONE : readClosedBody(home, storageOf(session), id, ref, io);
    },

    async current(session) {
      if (!isSheetSession(session)) return null;
      await ready;
      if (home === null) return { keeper: session, keeperGen: 0 };
      const storage = storageOf(session);
      const entry = entries.get(storage);
      // the files' stamp, as the poll compares it: unchanged since the entry's read, the entry is what the disk holds
      if (entry === undefined || entry.stamp === null || entry.stamp !== (await stampOf(storage).catch(() => null))) {
        if (!(await refresh(storage)).fresh) return null;
      }
      const now = resolve(session);
      if (now === null) return { keeper: session, keeperGen: 0 }; // no record: the session keeps itself
      if (now.unreadable === true) return null;
      return provenanceOf(now);
    },

    stale(session) {
      if (!isSheetSession(session) || home === null) return false;
      const storage = storageOf(session);
      const entry = entries.get(storage);
      if (entry === undefined) return false;
      return entry.stamp === null || entry.stamp !== recordStampSync(home, storage); // null: its last read could not pair
    },

    async verifiedBody(asked, of, admits) {
      if (!isSheetSession(asked) || !SheetBodyRequestSchema.safeParse(of).success) return { fresh: true, model: null, body: GONE };
      await ready;
      if (home === null) return { fresh: true, model: null, body: GONE };
      for (let reads = 0; reads < 2; reads++) {
        const storage = storageOf(asked);
        const verified = verifiedOf(await refresh(storage));
        if (!verified.fresh) return { fresh: false };
        const model = verified.model;
        if (model !== null && admits !== undefined && !admits(model)) return { fresh: true, model, body: null };
        // the branch review: a read that verified no model (no record, or one this build cannot read) gives no bytes, an
        // upload's included, so nothing goes out under the default pair a record no read verified would be given
        if (model === null) return { fresh: true, model: null, body: GONE };
        const body = await bodyFrom(storage, model, of);
        // the bytes are the record's that read verified only while the address names that record, its provenance as read
        const now = entries.get(storage)?.model ?? null;
        if (storageOf(asked) === storage && sameProvenance(now, model)) return { fresh: true, model, body };
      }
      return { fresh: false };
    },

    async upload(session, image) {
      if (!isSheetSession(session)) return { ok: false, why: 'A sheet’s session is named by its engine session id.' };
      await ready;
      if (home === null) return { ok: false, why: 'This Mac has no sminos home to answer in.' };
      const record = join(sheetRoot(home), storageOf(session));
      if ('data' in image) return writeUpload(record, image.mediaType, image.data);
      const saved = await stageUpload(record, image.name, image.bytes, image.judged);
      return saved === 'staged' ? { ok: true, path: image.name } : { ok: false, why: saved === 'moved' ? 'The sheet moved. Check the question and send again.' : 'The picture could not be saved.' };
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    verified: (session) => entries.get(session)?.model ?? null,

    summary: (session) => entries.get(session)?.summary ?? null,

    held() {
      if (inventory === null) return null;
      const records = new Map<string, string | null>();
      for (const session of inventory.listed) records.set(session, entries.get(session)?.stamp ?? null);
      for (const [session, entry] of entries) records.set(session, entry.stamp);
      return { complete: inventory.complete, records };
    },

    onInventory(listener) {
      inventoryListeners.add(listener);
      return () => inventoryListeners.delete(listener);
    },

    ready,

    door: () => doorState,

    stop() {
      stopped = true;
      offShell();
      if (again !== null) clearTimeout(again);
      presses.stop();
      offSessions();
      watcher?.close();
      watcher = null;
      if (poll !== null) clearInterval(poll);
      if (rootPoll !== null) clearInterval(rootPoll);
      for (const timer of debounces.values()) clearTimeout(timer);
      debounces.clear();
      listeners.clear();
      inventoryListeners.clear();
    },
  };
}

type SheetCommand = 'sheet.list' | 'sheet.read' | 'sheet.put' | 'sheet.body' | 'sheet.picture' | 'sheet.uploadPart' | 'sheet.upload' | 'sheet.file' | 'sheet.closed' | 'sheet.closedQuestion' | 'sheet.closedBody';
type Register = <N extends SheetCommand>(name: N, handler: ServiceHandler<N>) => void;

/**
 * The wire's handlers (§D): `sheet.put` stamps `by: 'maws'` on every line of a local caller; the service refuses what it
 * must. The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P3): a request that
 * came through the endpoint (`context.remote`, which `mawsd`'s front sets, never a request's args) writes only as a
 * claimed act admitted for its device class, its lines stamped from that class; and it reads no model. Only a claimed part can
 * add an image from another machine, on the keeper that part was judged on.
 */
export function registerSheet(service: SheetService, register: Register): void {
  register('sheet.list', async () => ({ sessions: await service.list(), door: service.door() }));
  register('sheet.read', async ({ session }, context) => {
    if (context.remote) return { model: null, door: NEUTRAL_DOOR };
    const model = await service.read(session);
    return { model: model === null ? null : wireModel(model), door: service.door() }; // H4: as a peer of another build parses it
  });
  register('sheet.put', async ({ session, lines, bound, judged }, context) => {
    if (!context.remote) return service.put(session, lines.map((line) => ({ ...line, by: 'maws' as const }))); // a local caller's `bound` and `judged` are not read
    const op = context.op;
    if (op === undefined) return refused('A remote put is a claimed act.');
    // The C6 recomposition (the branch review): a record this build cannot read is shown to another device as that alone,
    // so it takes no line from one either. `current` brings the inventory up to the disk first (after the first scan, the
    // record read again where its files moved), so the word is the record's now. The phone's put is refused already, in
    // its own words, since its check finds no model (`admitPut`)
    if (op.clientClass === 'native-mac') {
      await service.current(session);
      if (service.summary(service.resolve(session)?.storage ?? session)?.unreadable === true) return refused(UNREADABLE_PUT);
    }
    // C6.3 (V8): the phone's lines checked against a model this act's own read verified, before the door
    const refusal = await admitPut(op.clientClass, () => service.readVerified(session), lines, bound);
    if (refusal !== null) return refusal;
    const by = byOf(op.clientClass!); // admitted: a claim of a native device's or the phone's class; the lines go without the bound
    // C8 (N28): the keeper and generation the endpoint judged this put on, which the endpoint sets in the args it forwards
    // on every put (M4); one that names none was judged on nobody, and goes nowhere
    if (judged === undefined) return refused('A remote put names the keeper it was judged on.');
    return service.put(session, lines.map((line) => ({ ...line, by })), judged);
  });
  // C8 (N21; M4's fix round): a remote caller's body comes of one verified read of the record, and names that read's
  // provenance; a record that cannot be verified now gives none (the endpoint answers `unavailable`)
  register('sheet.picture', ({ session, ref, offset }) => service.picture(session, ref, offset));
  register('sheet.body', async ({ session, of }, context) => {
    if (!context.remote) return service.body(session, of);
    const read = await service.verifiedBody(session, of);
    if (!read.fresh) throw new Error('The sheet is being written: its body cannot be verified now.');
    return { ...(read.body ?? GONE), ...keptOf(service, session, read.model) };
  });
  // C9, Track V (E4): a video's bytes are this machine's windows' alone; a remote caller, which the endpoint offers no row
  // for, is answered `gone` before anything is read, the model included
  register('sheet.file', async ({ session, video, offset, length }, context) => (context.remote ? FILE_GONE : service.file(session, video, offset, length)));
  // C11: the previous questions are this machine's windows' alone; a remote caller, which the endpoint offers no row for,
  // is answered none before anything is read
  register('sheet.closed', async ({ session }, context) => ({ closed: context.remote ? null : await service.closed(session) }));
  register('sheet.closedQuestion', async ({ session, id }, context) => ({ question: context.remote ? null : await service.closedQuestion(session, id) }));
  register('sheet.closedBody', async ({ session, id, ref }, context) => (context.remote ? GONE : service.closedBody(session, id, ref)));
  const pictures = new IncomingParts(UPLOAD_MAX_BYTES);
  register('sheet.uploadPart', async ({ session, mediaType, part, judged }, context) => {
    const op = context.op;
    if (!context.remote || op?.clientClass !== 'native-mac' || !judged) return { ok: false, why: 'This device cannot add an image to a sheet.' };
    const current = await service.current(session);
    const record = service.resolve(session);
    if (record && service.summary(record.storage)?.unreadable) return { ok: false, why: UNREADABLE_PUT };
    if (!current || !record || current.keeper !== judged.keeper || current.keeperGen !== judged.keeperGen) return { ok: false, why: 'The sheet moved. Check the question and send again.' };
    try {
      const bytes = pictures.accept(op, { session, storage: record.storage, judged, mediaType }, part);
      if (!Buffer.isBuffer(bytes)) return bytes;
      return service.upload(record.storage, { bytes, name: pressUploadName(part.sha256, mediaType), judged });
    } catch (error) {
      return { ok: false, why: error instanceof Error ? error.message : 'The picture could not be saved.' };
    }
  });
  register('sheet.upload', async ({ session, mediaType, data }, context) =>
    context.remote ? { ok: false as const, why: 'This device cannot add an image to a sheet.' } : service.upload(session, { mediaType, data }),
  );
}
