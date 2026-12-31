// A sheet as a record of the hosted store, the `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// QS5 to QS8 and Interfaces, "The record"; the composite's sections 8 and 10): the body a record carries, the files it
// names, and the notice its envelope asks for. The kind that sends them is
// the endpoint's (src/endpoint/question/); Fleet View's sheet place reads a body with `QuestionBodySchema`. And (M4, QS10
// and QS11; Interfaces, "The press") a Send as a press: its lines as signed, its own bound, the receipt a door's run
// becomes, the name a pasted picture is staged under, and `questionPressError`, the kind's whole reading of a press.
//
// Pure: no Node builtin and no DOM, so a page can import it.
import * as z from 'zod';
import { isStoreStub, STORE_FILE_MAX_BYTES, STORE_RECORD_MAX_FILES, type DeviceClass, type Press, type StoreBytes, type StoreNotice, type StoreRead } from 'org-protocol';
import type { StorePress } from '@shared/store-host/host';
import { waitingIds } from './cards';
import {
  filesOf,
  isSheetSession,
  SheetImageTypeSchema,
  SheetMarkSchema,
  SheetQuestionSchema,
  SheetSentSchema,
  SheetSessionIdSchema,
  type SheetBody,
  type SheetImageType,
  type SheetLine,
  type SheetMark,
  type SheetModel,
  type SheetQuestion,
  type SheetReference,
  type SheetSent,
  type SheetSummary,
} from './model';
import { pressLineError, summaryOf as modelSummary } from './read';
import type { SheetShown } from './store-host';
import { SEND_MAX_LINES } from './words';
import { modelOfView, NEUTRAL_DOOR, SheetViewItemSchema, SheetViewPageSchema, viewItems, withdrawnOf, type SheetTooLarge, type SheetViewItem, type SheetWithdrawn } from './view';

export const QUESTION_KIND = 'question'; // STORE_KINDS.question
/** The revision of what a record holds, and of which sheets are records. In the stamp, so a change of either reaches a
 *  machine that synced before it. 2: a private session's sheet is a record like any other. 3: the body's mark, its
 *  session in MAWS and whether that is archived (H8). 4: an open question's videos among its files (section 10a). */
export const QUESTION_PROJECTION = 4;
/** The sheet's set a door must know to take a press: the components' own (`./store-host.ts`, H7's `sheetTakes`). */
export { QUESTION_DOOR_SET } from './store-host';

/** A notice's line: at most this many UTF-16 units (the envelope's guard, `isStoreNotice`). */
const LINE_MAX = 240;
const NUMBER = /^q([1-9][0-9]{0,8})$/;

const Int0 = z.number().int().min(0);
const Keeper = z.string().min(1);
const QuestionId = SheetQuestionSchema.shape.id;

/** A `question` record's body. Its envelope is QS5's. */
export type QuestionBody =
  | {
      v: 1;
      session: string; // the storage session: the envelope's id
      keeper: string;
      keeperGen: number;
      formerKeepers: string[]; // oldest first; empty where no move touched the record
      fellBack?: true; // the record fell back: it takes no more answers. The successor is never named
      seq: number;
      items: SheetViewItem[]; // viewItems(model), whole; each reference's `changed` null, no `notDelivered.successor`
      withdrawn?: SheetWithdrawn[]; // withdrawnOf(model), where there are any
      digests: Record<string, string>; // by question id, for each open question: questionDigest
      mark?: SheetMark; // H8: of the read `items` are from; absent where the record has no nonce
      appSessionId?: string; // H8: the MAWS session its keeper runs as, where MAWS runs it
      archived?: true; // H8: that session, or the terminal session the index holds for it, is archived in MAWS
    }
  | { v: 1; session: string; keeper: string; keeperGen: number; unreadable: true };

/** A body as the kind sends it and a page reads it: closed at its top, each item as the sheet's view states it. */
export const QuestionBodySchema = z.union([
  z.strictObject({
    v: z.literal(1),
    session: SheetSessionIdSchema,
    keeper: Keeper,
    keeperGen: Int0,
    formerKeepers: z.array(Keeper),
    fellBack: z.literal(true).optional(),
    seq: Int0,
    items: z.array(SheetViewItemSchema),
    withdrawn: SheetViewPageSchema.shape.withdrawn.unwrap().min(1).optional(),
    digests: z.record(QuestionId, z.string().regex(/^[0-9a-f]{64}$/)),
    mark: SheetMarkSchema.optional(),
    appSessionId: z.string().min(1).optional(),
    archived: z.literal(true).optional(),
  }),
  z.strictObject({ v: z.literal(1), session: SheetSessionIdSchema, keeper: Keeper, keeperGen: Int0, unreadable: z.literal(true) }),
]);

const numberOf = (id: string): number => {
  const match = NUMBER.exec(id);
  return match === null ? 0 : Number(match[1]);
};

/**
 * The newest question the record ever asked: the highest question number among its open, hidden, pending and closed
 * entries, which only a new ask can raise (sminos numbers questions from `nextId`, never reuses one, and keeps a closed
 * entry for the record's life). Null: it asked none.
 */
export function newestQuestion(model: SheetModel): string | null {
  const ids = [...model.open.map((q) => q.id), ...model.hidden.map((h) => h.id), ...model.pending.map((o) => o.id), ...Object.keys(model.closed)];
  let newest = 0;
  for (const id of ids) newest = Math.max(newest, numberOf(id));
  return newest === 0 ? null : `q${newest}`;
}

/** The first `max` UTF-16 units of a string, one fewer where the cut would split a surrogate pair. */
function cutUnits(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** A question's line (QS7): its header, else its text, cut to the envelope's bound; `Question` where both are empty. */
export function questionLine(question: Pick<SheetQuestion, 'header' | 'question'>): string {
  const text = question.header !== undefined && question.header !== '' ? question.header : question.question;
  return text === '' ? 'Question' : cutUnits(text, LINE_MAX);
}

/**
 * QS7: a notice while any question of the sheet waits (open, with no queued answer), none otherwise. Its id is the newest
 * question the record ever asked, so an older question that comes to be the newest one waiting is no news and an id never
 * goes back; its line is the newest waiting question's.
 */
export function questionNotice(model: SheetModel): StoreNotice | undefined {
  const waiting = new Set(waitingIds(model));
  let newest: SheetQuestion | null = null;
  for (const question of model.open) {
    if (!waiting.has(question.id)) continue;
    if (newest === null || numberOf(question.id) > numberOf(newest.id)) newest = question;
  }
  const id = newestQuestion(model);
  if (newest === null || id === null) return undefined;
  return { id, line: questionLine(newest) };
}

const IMAGE_TYPES: ReadonlySet<string> = new Set(SheetImageTypeSchema.options);

/**
 * QS6: the files a record names, for each open question its reference bodies, each by the hash the record keeps it under, its
 * `bytes` and its type: an image of the sheet's four types by its own, a text as `text/plain`, any other image as plain
 * bytes; then its videos the machine holds (`videos`). At most `STORE_RECORD_MAX_FILES` distinct hashes, the first in the
 * sheet's order; a file past the store's bound is named by none, and keeps its entry in the body.
 */
export function questionBytes(model: SheetModel, videos: readonly string[] = []): StoreBytes[] {
  const out = new Map<string, StoreBytes>();
  for (const question of model.open) {
    for (const file of [...question.references, ...filesOf(question).filter((each) => each.kind === 'video' && videos.includes(each.sha256))]) {
      if (out.size === STORE_RECORD_MAX_FILES) return [...out.values()];
      if (out.has(file.sha256) || file.bytes > STORE_FILE_MAX_BYTES) continue;
      const type = file.kind === 'text' ? 'text/plain' : file.kind === 'video' || IMAGE_TYPES.has(file.mediaType) ? file.mediaType : 'application/octet-stream';
      out.set(file.sha256, { sha256: file.sha256, size: file.bytes, type });
    }
  }
  return [...out.values()];
}

/** H8: what a body says beside the model: the mark of the read that made it, and what MAWS on this machine holds of its session. */
export type QuestionBeside = { mark: SheetMark | null; appSessionId: string | null; archived: boolean };
const NO_BESIDE: QuestionBeside = { mark: null, appSessionId: null, archived: false };

/**
 * QS5: a readable record's body: the keeper, its generation and its former keepers; the view's items whole, each
 * reference's and video's `changed` sent null (it is computed from a file outside the record) and no outcome naming the successor
 * (`notDelivered` keeps `at` and `sent`); the fallback's withdrawn list; a digest for each open question (`digests`, which
 * the caller awaited); and H8's `beside`, each where there is one. Held to `QuestionBodySchema`.
 */
export function questionBody(model: SheetModel, keeper: string, digests: Record<string, string>, beside: QuestionBeside = NO_BESIDE): QuestionBody {
  const items = viewItems(model).map((item): SheetViewItem => {
    if (item.part === 'open') {
      const { references, videos } = item.question;
      return { part: 'open', question: { ...item.question, references: references.map((reference) => ({ ...reference, changed: null })), ...(videos !== undefined && { videos: videos.map((video) => ({ ...video, changed: null })) }) } };
    }
    if (item.part === 'pending' && item.outcome.notDelivered !== undefined) {
      const notDelivered = { ...item.outcome.notDelivered };
      delete notDelivered.successor;
      return { part: 'pending', outcome: { ...item.outcome, notDelivered } };
    }
    return item;
  });
  const withdrawn = withdrawnOf(model);
  const body: QuestionBody = {
    v: 1,
    session: model.session,
    keeper,
    keeperGen: model.keeperGen ?? 0,
    formerKeepers: model.formerKeepers ?? [],
    ...(model.fallback === undefined ? {} : { fellBack: true as const }),
    seq: model.seq,
    items,
    ...(withdrawn.length === 0 ? {} : { withdrawn }),
    digests,
    ...(beside.mark === null ? {} : { mark: beside.mark }),
    ...(beside.appSessionId === null ? {} : { appSessionId: beside.appSessionId }),
    ...(beside.archived ? { archived: true as const } : {}),
  };
  QuestionBodySchema.parse(body); // a body out of shape throws, and the read that made it gives no list
  return body;
}

/** One line of a question press as it is signed: the set's press line (§W2) less `by`, `press`, `at` and `batch`. */
export type QuestionPressLine = {
  v: 1;
  key: string;
  kind: 'answer' | 'dismiss' | 'retract';
  id?: string;
  revision?: number;
  picks?: string[];
  text?: string;
  images?: string[]; // each `uploads/store-<sha256>.<ext>`, the hash among the press's `bytes`
  target?: string; // a retract's
  bound?: { id: string; revision: number; digest: string }; // an answer's and a dismissal's; never a retract's
};
/** A question press's own `bound`: for the page's use. No machine reads it beyond its shape. */
export type QuestionPressBound = { keeper: string; keeperGen: number } | null;

/** What the door's run on a press became (QS11, QS13): `running` and `startSet` both or neither. */
export type QuestionReceipt =
  | { sheet: 'appended'; lines: number; running?: boolean; startSet?: number | null }
  | { sheet: 'fell-back'; fallback: { why: 'asked' | 'today'; successor?: string } }
  | { sheet: 'none' };

const UPLOAD_EXTENSION: Record<SheetImageType, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const UPLOAD_NAME = /^uploads\/store-([0-9a-f]{64})\.(?:png|jpg|gif|webp)$/;

/**
 * QS10: the name a press's pasted picture is staged under, `uploads/store-<sha256>.<ext>`: the line is signed before the
 * machine can name an upload, so the picture is named by its hash, and the same name on a retry is the same file.
 */
export const pressUploadName = (sha256: string, type: SheetImageType): string => `uploads/store-${sha256}.${UPLOAD_EXTENSION[type]}`;
/** The hash an image of a press's line names, where it is in `pressUploadName`'s form exactly; else null. */
export const pressUploadHash = (image: string): string | null => UPLOAD_NAME.exec(image)?.[1] ?? null;

/**
 * The `by` a press's line is stamped with: `desk` for `web-cards`, `maws` for `native-mac`. A test holds it equal to the
 * service's `byOf` (`src/services/sheet/remote.ts`), which the endpoint module cannot import.
 */
export const pressBy = (deviceClass: DeviceClass): 'maws' | 'desk' => (deviceClass === 'web-cards' ? 'desk' : 'maws');

/** What a caller's line may not name: the machine adds `by` and `press`, the door `at` and `batch`. */
const ADDED_BY_OTHERS = ['by', 'press', 'at', 'batch'] as const;
/** A `press` stand-in for reading a signed line as the door will take it: only its shape is read. */
const SOME_PRESS = { at: '2000-01-01T00:00:00.000Z' };

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isPressBound = (bound: Record<string, unknown>): boolean => {
  const keys = Object.keys(bound).sort();
  return keys.length === 2 && keys[0] === 'keeper' && keys[1] === 'keeperGen' && typeof bound.keeper === 'string' && isSheetSession(bound.keeper) && isCount(bound.keeperGen);
};

/**
 * Why a press is not a question press in shape, or null: `admit`'s whole reading of it (Interfaces, "The press"). In this
 * order: `record` is a sheet's session id; `bound` is null or exactly `QuestionPressBound`; no line names `by`, `press`,
 * `at` or `batch`; each line, with `by` and a `press` added, is a press's line (`pressLineError`); every image a line
 * names is `pressUploadName`'s form with its hash among the press's `bytes`; every hash of `bytes` is named by a line.
 * The reason names a field and a line's place, never a value of the press.
 */
export function questionPressError(press: Press): string | null {
  if (typeof press.record !== 'string' || !isSheetSession(press.record)) return "record is a sheet's session id";
  if (press.bound !== null && !isPressBound(press.bound)) return 'bound is null or {keeper, keeperGen}';
  if (press.lines.length > SEND_MAX_LINES) return `a press carries at most ${SEND_MAX_LINES} lines`;
  const bytes = new Set(press.bytes);
  const named = new Set<string>();
  for (const [i, line] of press.lines.entries()) {
    const field = ADDED_BY_OTHERS.find((name) => Object.hasOwn(line, name));
    if (field !== undefined) return `line ${i + 1} names ${field}, which the machine or the door adds`;
    const why = pressLineError({ ...line, by: 'desk', press: SOME_PRESS }, false);
    if (why !== null) return `line ${i + 1}: ${why}`;
    for (const image of (line.images as readonly string[] | undefined) ?? []) {
      const hash = pressUploadHash(image);
      if (hash === null || !bytes.has(hash)) return `line ${i + 1} names an image that is not uploads/store-<sha256>.<ext> of a file the press brings`;
      named.add(hash);
    }
  }
  if (press.bytes.some((hash) => !named.has(hash))) return 'every file a press brings is named by a line';
  return null;
}

// The hosted store's H7, M4 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The sheet's rules for a
// press and a copy"; S16, S18): a record of the kind as the sheet's components read it, a Send as a press signs it, an
// overview's row, the records an address names, and a reference's bytes as the viewer takes them. A host runs these;
// a component imports this module for a type alone.

/**
 * M4. Each line's verdict the presses hold (`fate.verdicts`, by line key), as the model's `sent` entry: the verdict's own
 * fields with the line's key, `applied` as `accepted` and any other under its own name, through `SheetSentSchema`; one
 * that does not parse is left out.
 */
export function sentOfVerdicts(presses: readonly StorePress<SheetLine>[]): SheetSent[] {
  const sent: SheetSent[] = [];
  for (const { standing } of presses) {
    if (standing.state !== 'answered' || !('verdicts' in standing)) continue;
    for (const [key, verdict] of Object.entries(standing.verdicts)) {
      if (typeof verdict.verdict !== 'string') continue;
      const read = SheetSentSchema.safeParse({ ...verdict, key, state: verdict.verdict === 'applied' ? 'accepted' : verdict.verdict });
      if (read.success) sent.push(read.data);
    }
  }
  return sent;
}

/** One record of kind `question` as the components read it. `session` is the envelope's id, `keeper` the envelope's
 *  `whose.session`, both there for a stub too. */
export type CopiedSheet =
  | { is: 'sheet'; session: string; keeper: string; keeperGen: number; formerKeepers: string[]; fellBack: boolean; model: SheetModel; tooLarge: SheetTooLarge; shown: SheetShown; settling: ReadonlyMap<string, 'applied' | 'other'> }
  | { is: 'unreadable'; session: string; keeper: string; keeperGen: number }
  | { is: 'too-large'; session: string; keeper: string; title: string };

/**
 * A record's body through `QuestionBodySchema`, or `StoreStub` through `isStoreStub`; null: neither. The model is
 * `modelOfView`'s over the body's items, with `known.sent` from `sentOfVerdicts` of the presses of this record. Where a
 * line's key has a verdict there, or a retract's verdict `retracted` names it as its target, the copy lags the press,
 * and the key is struck wherever the body still carries it: its
 * queued `sent` entry is left out, and its question's `queued` is cleared unless the verdict is `applied`. `settling`
 * names, by question id, each question the body still shows queued or hidden under such a key: `applied`, or any other
 * verdict on a hidden row, whose question the body does not hold to draw; and `applied` each question an applied line
 * names that the body still shows open with no queue, older than the line's queueing. `shown` is what this body would have the sheet
 * draw (S16): its keeper and generation, and each open question's revision with the body's digest of it.
 */
export function sheetOfRecord(read: Pick<StoreRead, 'envelope' | 'body'>, presses: readonly StorePress<SheetLine>[]): CopiedSheet | null {
  const { envelope, body } = read;
  const session = envelope.id;
  const keeper = envelope.whose.of === 'session' ? envelope.whose.session : session;
  if (isStoreStub(body)) return { is: 'too-large', session, keeper, title: body.title };
  const parsed = QuestionBodySchema.safeParse(body);
  if (!parsed.success) return null;
  const record = parsed.data;
  if ('unreadable' in record) return { is: 'unreadable', session, keeper, keeperGen: record.keeperGen };
  const sent = sentOfVerdicts(presses.filter((press) => press.record === record.session));
  const decided = new Map(sent.map((entry) => [entry.key, entry.state === 'accepted' ? ('applied' as const) : ('other' as const)]));
  // a retract that took its line back strikes that line too, which the body still carries until it catches up; one too
  // late strikes nothing, the line standing
  for (const entry of sent) if (entry.state === 'retracted' && entry.kind === 'retract' && !decided.has(entry.target)) decided.set(entry.target, 'other');
  const settling = new Map<string, 'applied' | 'other'>();
  const items = record.items.flatMap((item): SheetViewItem[] => {
    if (item.part === 'sent') return decided.has(item.sent.key) ? [] : [item];
    if (item.part === 'hidden') {
      const verdict = decided.get(item.hidden.key);
      if (verdict !== undefined) settling.set(item.hidden.id, verdict);
      return [item];
    }
    if (item.part !== 'open' || item.question.queued === undefined) return [item];
    const verdict = decided.get(item.question.queued.key);
    if (verdict === undefined) return [item];
    if (verdict === 'applied') {
      settling.set(item.question.id, 'applied');
      return [item];
    }
    const question = { ...item.question };
    delete question.queued;
    return [{ part: 'open', question }];
  });
  // A line applied whose question the body still shows open with no queue at all: the copy is older than the line's
  // queueing, and the card says it is updating all the same (KS11)
  for (const entry of sent) {
    if (entry.state !== 'accepted' || !('id' in entry) || settling.has(entry.id)) continue;
    if (items.some((item) => item.part === 'open' && item.question.id === entry.id && item.question.queued === undefined)) settling.set(entry.id, 'applied');
  }
  const made = modelOfView({ session: record.session, exists: true, seq: record.seq, cut: '', items, door: NEUTRAL_DOOR, ...(record.withdrawn === undefined ? {} : { withdrawn: record.withdrawn }) }, { sent, closed: {} })!;
  const questions: Record<string, { revision: number; digest: string }> = {};
  for (const question of made.model.open) {
    const digest = record.digests[question.id];
    if (digest !== undefined && Object.hasOwn(record.digests, question.id)) questions[question.id] = { revision: question.revision, digest };
  }
  return {
    is: 'sheet',
    session,
    keeper,
    keeperGen: record.keeperGen,
    formerKeepers: record.formerKeepers,
    fellBack: record.fellBack === true,
    model: made.model,
    tooLarge: made.tooLarge,
    shown: { keeper: record.keeper, keeperGen: record.keeperGen, questions },
    settling,
  };
}

/**
 * S16: the lines of one Send as a press signs them: no `by`, `at` or `batch`; an answer's and a dismissal's `bound`
 * (`id`, `revision`, `digest`) from `shown.questions`, never from a copy read at signing. Null where a line's question is
 * not there, or where an answer names another revision than the one drawn (the door would refuse it as malformed).
 */
export function pressLinesOf(lines: readonly SheetLine[], shown: SheetShown): QuestionPressLine[] | null {
  const signed: QuestionPressLine[] = [];
  for (const line of lines) {
    const rest: Omit<SheetLine, 'by'> & { by?: SheetLine['by'] } = { ...line };
    delete rest.by;
    if (line.kind === 'retract') {
      signed.push(rest);
      continue;
    }
    const id = line.id;
    const drawn = id !== undefined && Object.hasOwn(shown.questions, id) ? shown.questions[id] : undefined;
    if (id === undefined || drawn === undefined) return null;
    if (line.kind === 'answer' && line.revision !== drawn.revision) return null;
    signed.push({ ...rest, bound: { id, revision: drawn.revision, digest: drawn.digest } });
  }
  return signed;
}

/** An overview's row for a sheet. `title`: the host's, null where it has none. A copy does not say whether a process
 *  holds the session, so `live` is null; a record that fell back says it moved and names nobody. */
export function summaryOf(sheet: Extract<CopiedSheet, { is: 'sheet' | 'unreadable' }>, title: string | null): SheetSummary {
  const keeper = sheet.keeper !== sheet.session && isSheetSession(sheet.keeper) ? { keeper: sheet.keeper } : {};
  if (sheet.is === 'unreadable') return { session: sheet.session, appSessionId: null, title, live: null, seq: 0, open: 0, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: true, ...keeper };
  return { ...modelSummary(sheet.model, { appSessionId: null, title, live: null }), ...keeper, ...(sheet.fellBack ? { moved: true as const } : {}) };
}

/**
 * S18: the records of one machine an address's `<id>` (V2) names, by role: the record stored under it; those it keeps
 * now; those that list it among their former keepers. An address opens `own`, else the first of `keeps`, else the first
 * of `kept`. A record that keeps itself is `own` alone.
 */
export function sheetsAt(sheets: readonly CopiedSheet[], id: string): { own: string | null; keeps: string[]; kept: string[] } {
  return {
    own: sheets.find((sheet) => sheet.session === id)?.session ?? null,
    keeps: sheets.filter((sheet) => sheet.session !== id && sheet.keeper === id).map((sheet) => sheet.session),
    kept: sheets.filter((sheet) => sheet.is === 'sheet' && sheet.formerKeepers.includes(id)).map((sheet) => sheet.session),
  };
}

const IMAGE_BODY_TYPES: ReadonlySet<string> = new Set(SheetImageTypeSchema.options);

/**
 * A reference's bytes as the viewer takes them, read by the reference's own `kind` and `mediaType` and never by the type
 * the store served them under (a text comes back as plain bytes): UTF-8 text for `kind: 'text'`; base64 with its
 * `mediaType` for an image of one of `SheetBody`'s four types; `{ kind: 'gone' }` for any other image, as the door's own
 * reader answers one.
 */
export function bodyOfBytes(reference: SheetReference, bytes: Uint8Array): SheetBody {
  if (reference.kind === 'text') return { kind: 'text', text: new TextDecoder().decode(bytes) };
  return IMAGE_BODY_TYPES.has(reference.mediaType) ? imageBody(reference.mediaType as SheetImageType, bytes) : { kind: 'gone' };
}

/** A picture's bytes as the viewer takes them. */
export function imageBody(mediaType: SheetImageType, bytes: Uint8Array): SheetBody {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return { kind: 'image', mediaType, data: btoa(binary) };
}
