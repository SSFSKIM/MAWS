// The remote view of a sheet (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P1; the composite's §4 and Y2): what of a model can be acted on, as one sequence of items cut into pages by their
// encoded size, every collection in it and no item split, so that no content of a record can make its sheet unreadable
// over a bounded channel. A model holds every verdict and every closed question for the record's life; a view holds
// none of that history, which a lookup answers by name. Pure: no Node builtin, no DOM (as read.ts). Sizes are the UTF-8
// bytes of `JSON.stringify`.
import * as z from 'zod';
import {
  SheetBodySchema,
  SheetBySchema,
  SheetClosedSchema,
  SheetLineSchema,
  SheetModelSchema,
  SheetOutcomeSchema,
  SheetQuestionSchema,
  SheetSessionIdSchema,
  SheetWireSentSchema,
  type SheetAsker,
  type SheetBody,
  type SheetBy,
  type SheetClosed,
  type SheetModel,
  type SheetOutcome,
  type SheetQuestion,
  type SheetSent,
  type SheetWireSent,
} from './model';
import { codePoints, cut } from './text';

/** The most a page's items encode to: inside the channel's 4 MiB and the 1 MiB of credit the phone's cards give. */
export const SHEET_VIEW_PAGE_BYTES = 512 * 1024;
/** The most keys, and the most ids, one lookup names. */
export const SHEET_LOOKUP_MAX = 200;
/** An entry of a lookup's answer that encodes to more than this is answered as too large. */
export const SHEET_LOOKUP_ENTRY_BYTES = 4096;
// What a page keeps beside an item, and what every stub stays under: an item larger than a page less this is a stub.
const STUB_BYTES = 4096;

// What is known now of the command MAWS appends with: nothing yet (nothing was answerable), or whether it can. Defined
// here and re-exported by the wire's module (`@shared/ipc/schema/sheet`), which takes the view's page from here too.
export const DoorStateSchema = z.union([
  z.strictObject({ known: z.literal(false) }),
  z.strictObject({ known: z.literal(true), available: z.literal(true) }),
  z.strictObject({ known: z.literal(true), available: z.literal(false), reason: z.string() }),
]);
export type DoorState = z.infer<typeof DoorStateSchema>;

/** The door as a caller is told it where its own read would not have moved it (N23). */
export const NEUTRAL_DOOR: DoorState = { known: false };

type StubAsker = 'main' | { agentId: string; name: string };
export type SheetViewItem =
  | { part: 'pending'; outcome: SheetOutcome }
  | { part: 'hidden'; hidden: { id: string; key: string } }
  | { part: 'sent'; sent: SheetWireSent } // a queued line: an entry of the model's `sent` whose state is `queued`
  | { part: 'open'; question: SheetQuestion } // with `queued` on it where the model has it
  | { part: 'stub'; of: 'open'; id: string; revision: number; handle: string; header?: string; asker: SheetAsker; askedAt: string; callId: string; multiSelect: boolean }
  | {
      part: 'stub';
      of: 'pending';
      key: string;
      id: string;
      revision: number;
      kind: 'answer' | 'dismiss';
      by: SheetBy;
      at: string;
      acceptedAt: string;
      batch?: string;
      recipient: 'main' | { agentId: string };
      taken: boolean;
      acrossStop: boolean;
      header?: string;
      asker: SheetAsker;
      askedAt: string;
      multiSelect: boolean;
      // the question sheet's C8 (H17): what the move made of the outcome, which a stub keeps (never the successor's id)
      seam?: number;
      notDelivered?: { at: string; sent?: true };
    };
type OpenStub = Extract<SheetViewItem, { part: 'stub'; of: 'open' }>;
type PendingStub = Extract<SheetViewItem, { part: 'stub'; of: 'pending' }>;

const encoder = new TextEncoder();
const sizeOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

/** The view's items of a model, in one order: pending outcomes, hidden questions, queued lines, open questions. */
export function viewItems(model: SheetModel): SheetViewItem[] {
  return [
    ...model.pending.map((outcome): SheetViewItem => ({ part: 'pending', outcome })),
    ...model.hidden.map((hidden): SheetViewItem => ({ part: 'hidden', hidden })),
    ...model.sent.filter((sent): sent is SheetWireSent => sent.state === 'queued').map((sent): SheetViewItem => ({ part: 'sent', sent })),
    ...model.open.map((question): SheetViewItem => ({ part: 'open', question })),
  ];
}

// A stub's asker: an agent's id and name alone (a record's asker is a loose object), its name cut.
const stubAsker = (asker: SheetAsker): StubAsker => (asker === 'main' ? 'main' : { agentId: asker.agentId, name: cut(asker.name, 200) });
const optionalHeader = (header: string | undefined) => (header === undefined ? {} : { header: cut(header, 60) });

// The stub of an item too large for a page, its strings cut: a header to 60 code points, an agent's name to 200, a call
// id to 256; an agent's id is 128 at most by the record's schema. At six bytes a code point (a control character's
// escape) a stub with every string at its bound encodes to about 4,080 bytes: under 4 KiB, and far inside any page.
function stubOf(item: Extract<SheetViewItem, { part: 'open' | 'pending' }>): OpenStub | PendingStub {
  if (item.part === 'open') {
    const q = item.question;
    return { part: 'stub', of: 'open', id: q.id, revision: q.revision, handle: q.handle, ...optionalHeader(q.header), asker: stubAsker(q.asker), askedAt: q.askedAt, callId: cut(q.callId, 256), multiSelect: q.multiSelect };
  }
  const o = item.outcome;
  return {
    part: 'stub',
    of: 'pending',
    key: o.key,
    id: o.id,
    revision: o.revision,
    kind: o.kind,
    by: o.by,
    at: o.at,
    acceptedAt: o.acceptedAt,
    ...(o.batch === undefined ? {} : { batch: o.batch }),
    recipient: o.recipient === 'main' ? 'main' : { agentId: o.recipient.agentId },
    taken: o.taken,
    acrossStop: o.acrossStop,
    ...optionalHeader(o.question.header),
    asker: stubAsker(o.question.asker),
    askedAt: o.question.askedAt,
    multiSelect: o.question.multiSelect,
    ...dispositionOf(o),
  };
}

// C8 (H17): an outcome's disposition as its stub keeps it: held at a keeper change, or not delivered (whether a subagent
// had been its recipient), and nothing of the session the conversation moved on to
function dispositionOf(o: { seam?: number; notDelivered?: { at: string; sent?: boolean } }): { seam?: number; notDelivered?: { at: string; sent?: true } } {
  return {
    ...(o.seam === undefined ? {} : { seam: o.seam }),
    ...(o.notDelivered === undefined ? {} : { notDelivered: { at: o.notDelivered.at, ...(o.notDelivered.sent === true ? { sent: true as const } : {}) } }),
  };
}

/**
 * The items cut into pages: each page filled greedily, in order, to at most `pageBytes` of encoded items, no item split.
 * An open question or a pending outcome that alone encodes to more than `pageBytes - 4096` is replaced by its stub before
 * it is placed, and the items after it are still placed. At least one page, empty for no items.
 */
export function cutPages(items: readonly SheetViewItem[], pageBytes: number = SHEET_VIEW_PAGE_BYTES): SheetViewItem[][] {
  const pages: SheetViewItem[][] = [[]];
  let used = 2; // the page's brackets
  for (const item of items) {
    let placed = item;
    let size = sizeOf(placed);
    if ((placed.part === 'open' || placed.part === 'pending') && size > pageBytes - STUB_BYTES) {
      placed = stubOf(placed);
      size = sizeOf(placed);
    }
    const page = pages.at(-1)!;
    const more = size + (page.length > 0 ? 1 : 0); // and its comma
    if (page.length > 0 && used + more > pageBytes) {
      pages.push([placed]);
      used = 2 + size;
    } else {
      page.push(placed);
      used += more;
    }
  }
  return pages;
}

/** One page of a session's view, as `sheet.view` answers it. */
export interface SheetViewPage {
  v: 1;
  session: string;
  exists: boolean; // false: no readable sheet for this session; then seq is 0, items is empty, pages is 1
  seq: number; // the model's, for a reader's log; never the cut's identity
  cut: string; // 32 hex characters: the first 16 bytes of SHA-256 over JSON.stringify(cutPages(viewItems(model)))
  page: number; // from 0
  pages: number; // of this cut, at least 1
  items: SheetViewItem[];
  door: DoorState;
  withdrawn?: SheetWithdrawn[]; // C8: page 0 alone, where the record's fallback withdrew questions
}

/** Every page of one cut, as one view. */
export interface SheetViewWhole {
  session: string;
  exists: boolean;
  seq: number;
  cut: string;
  items: SheetViewItem[];
  door: DoorState;
  withdrawn?: SheetWithdrawn[]; // page 0's
}

/** The pages a surface holds of one cut, or none. */
export type HeldPages = { cut: string; pages: number; got: Map<number, SheetViewItem[]>; first: SheetViewPage } | null;

/**
 * How a surface holds pages: a page of the held cut takes its number's place (a page read again replaces the one held);
 * a page of another cut starts a new holding when it is page 0 and is dropped otherwise. `whole` is the view exactly
 * when, after the page is taken, every page of its cut is held; its `door`, `seq` and `exists` are page 0's. A caller
 * that gets `whole: null` keeps the model it shows: a part of a view is never handed to the components as the whole.
 */
export function takePage(held: HeldPages, page: SheetViewPage): { held: HeldPages; whole: SheetViewWhole | null } {
  let next: HeldPages;
  if (held !== null && held.cut === page.cut) {
    if (page.page >= held.pages) return { held, whole: wholeOf(held) }; // past the cut's end: nothing of it to hold
    const got = new Map(held.got).set(page.page, page.items);
    next = { ...held, got, first: page.page === 0 ? page : held.first };
  } else if (page.page === 0) {
    next = { cut: page.cut, pages: page.pages, got: new Map([[0, page.items]]), first: page };
  } else {
    return { held, whole: null };
  }
  return { held: next, whole: wholeOf(next) };
}

function wholeOf(held: NonNullable<HeldPages>): SheetViewWhole | null {
  const items: SheetViewItem[] = [];
  for (let n = 0; n < held.pages; n += 1) {
    const page = held.got.get(n);
    if (page === undefined) return null;
    items.push(...page);
  }
  const { session, exists, seq, door, withdrawn } = held.first;
  return { session, exists, seq, cut: held.cut, items, door, ...(withdrawn === undefined ? {} : { withdrawn }) };
}

/**
 * C8 (the branch review): a question the record's fallback withdrew, as a view lists it. A view holds no closed history,
 * but these are what a sheet that fell back still says ("Withdrawn: the conversation moved to another session"), so a
 * surface with nothing remembered draws them. Page 0 lists them, at most `SHEET_LOOKUP_MAX`, each header cut to 60:
 * about 30 KiB at most, inside any page's room beside its items.
 */
export interface SheetWithdrawn {
  id: string;
  revision: number;
  at: string;
  header?: string;
}

/** The questions a record's fallback withdrew (`reason: 'moved'`), in the record's order, bounded as a view sends them. */
export function withdrawnOf(model: SheetModel): SheetWithdrawn[] {
  const listed: SheetWithdrawn[] = [];
  for (const [id, entry] of Object.entries(model.closed)) {
    if (listed.length === SHEET_LOOKUP_MAX) break;
    if (entry.how === 'withdrawn' && entry.reason === 'moved') listed.push({ id, revision: entry.revision, at: entry.at, ...optionalHeader(entry.header) });
  }
  return listed;
}

// A listed withdrawal as the closed entry the components read; its asker is not sent, and no surface draws it.
const closingOf = (entry: SheetWithdrawn): SheetClosed => ({ how: 'withdrawn', reason: 'moved', at: entry.at, revision: entry.revision, asker: 'main', ...(entry.header === undefined ? {} : { header: entry.header }) });

/** The items of a view that are stubs: question ids and outcome keys. */
export interface SheetTooLarge {
  questions: ReadonlySet<string>;
  outcomes: ReadonlySet<string>;
}

/** What a lookup answers: the named keys' fates, the named questions' closings, and the names too large to answer. */
export interface SheetLookup {
  seq: number;
  sent: SheetWireSent[];
  closed: Record<string, SheetClosed>;
  tooLarge: { keys: string[]; ids: string[] };
}

const stubQuestion = (stub: OpenStub): SheetQuestion => ({
  id: stub.id,
  revision: stub.revision,
  asker: stub.asker,
  question: '',
  ...(stub.header === undefined ? {} : { header: stub.header }),
  options: [],
  multiSelect: stub.multiSelect,
  askedAt: stub.askedAt,
  callId: stub.callId,
  references: [],
  handle: stub.handle,
});

function stubOutcome(stub: PendingStub): SheetOutcome {
  const base = {
    key: stub.key,
    id: stub.id,
    revision: stub.revision,
    by: stub.by,
    at: stub.at,
    acceptedAt: stub.acceptedAt,
    ...(stub.batch === undefined ? {} : { batch: stub.batch }),
    recipient: stub.recipient,
    taken: stub.taken,
    acrossStop: stub.acrossStop,
    question: { multiSelect: stub.multiSelect, askedAt: stub.askedAt, asker: stub.asker, question: '', ...(stub.header === undefined ? {} : { header: stub.header }), options: [] },
    ...dispositionOf(stub),
  };
  return stub.kind === 'answer' ? { ...base, kind: 'answer', images: [], picks: [], text: '', places: [] } : { ...base, kind: 'dismiss' };
}

/**
 * A model the components and `reconcile` take, from a whole view and what lookups said (null where no sheet exists):
 * `open`, `hidden` and `pending` from the view's items in their order, a stub standing as a question or an outcome its
 * schema takes (its own fields, and empty values for what was left out); `sent` as the lookups' entries followed by the
 * view's queued lines; `closed` the questions page 0 says the fallback withdrew (C8), with the lookups' closings over
 * them. `tooLarge` is the only thing that says which are stubs.
 */
export function modelOfView(whole: SheetViewWhole, known?: { sent: readonly SheetSent[]; closed: Record<string, SheetClosed> }): { model: SheetModel; tooLarge: SheetTooLarge } | null {
  if (!whole.exists) return null;
  const open: SheetQuestion[] = [];
  const pending: SheetOutcome[] = [];
  const hidden: { id: string; key: string }[] = [];
  const queued: SheetWireSent[] = [];
  const questions = new Set<string>();
  const outcomes = new Set<string>();
  for (const item of whole.items) {
    if (item.part === 'open') open.push(item.question);
    else if (item.part === 'pending') pending.push(item.outcome);
    else if (item.part === 'hidden') hidden.push(item.hidden);
    else if (item.part === 'sent') queued.push(item.sent);
    else if (item.of === 'open') {
      open.push(stubQuestion(item));
      questions.add(item.id);
    } else {
      pending.push(stubOutcome(item));
      outcomes.add(item.key);
    }
  }
  const closed: Record<string, SheetClosed> = { ...Object.fromEntries((whole.withdrawn ?? []).map((entry) => [entry.id, closingOf(entry)])), ...known?.closed };
  const model: SheetModel = { v: 1, session: whole.session, seq: whole.seq, open, hidden, sent: [...(known?.sent ?? []), ...queued], pending, closed };
  return { model, tooLarge: { questions, outcomes } };
}

/** What a remote host hands the reference viewer (Y2): a body, or that it is too large to send to this device. */
export type RemoteSheetBody = SheetBody | { kind: 'too-large' };

// The wire's shapes: a strict object around each record-sourced shape, which stays loose (S5).
const Key = SheetLineSchema.shape.key;
const QuestionId = SheetQuestionSchema.shape.id;
const Revision = SheetQuestionSchema.shape.revision;
const Time = SheetQuestionSchema.shape.askedAt;
const Int0 = z.number().int().min(0);
// A stub's strings at the bounds `stubOf` cuts them to, the model's own for an outcome, so a stub that parses stands as
// a question or an outcome the model's schema takes. Refinements, which leave the wire's pinned JSON Schemas as they were.
const within = (max: number) => (text: string) => codePoints(text) <= max;
const atMost = (max: number, string = z.string()) => string.refine(within(max), `at most ${max} characters`);
const AgentId = atMost(128, z.string().min(1));
const StubAskerSchema = z.union([z.literal('main'), z.strictObject({ agentId: AgentId, name: atMost(200) })]);
const stubBase = { part: z.literal('stub'), id: QuestionId, revision: Revision, header: atMost(60).optional(), asker: StubAskerSchema, askedAt: Time, multiSelect: z.boolean() };

export const SheetViewItemSchema = z.union([
  z.strictObject({ part: z.literal('pending'), outcome: SheetOutcomeSchema }),
  z.strictObject({ part: z.literal('hidden'), hidden: SheetModelSchema.shape.hidden.element }),
  z.strictObject({ part: z.literal('sent'), sent: SheetWireSentSchema }),
  z.strictObject({ part: z.literal('open'), question: SheetQuestionSchema }),
  z.strictObject({ ...stubBase, of: z.literal('open'), handle: SheetQuestionSchema.shape.handle, callId: atMost(256, z.string().min(1)) }),
  z.strictObject({
    ...stubBase,
    of: z.literal('pending'),
    key: Key,
    kind: z.enum(['answer', 'dismiss']),
    by: SheetBySchema,
    at: Time,
    acceptedAt: Time,
    batch: Key.optional(),
    recipient: z.union([z.literal('main'), z.strictObject({ agentId: AgentId })]),
    taken: z.boolean(),
    acrossStop: z.boolean(),
    // C8 (H17): the outcome's disposition, kept by its stub; the successor's id is never in it
    seam: z.number().int().min(1).optional(),
    notDelivered: z.strictObject({ at: Time, sent: z.literal(true).optional() }).optional(),
  }),
]);

export const SheetViewPageSchema = z.strictObject({
  v: z.literal(1),
  session: SheetSessionIdSchema,
  exists: z.boolean(),
  seq: Int0,
  cut: z.string().regex(/^[0-9a-f]{32}$/),
  page: Int0,
  pages: z.number().int().min(1),
  items: z.array(SheetViewItemSchema),
  door: DoorStateSchema,
  // C8 (the branch review): page 0's list of the questions the fallback withdrew
  withdrawn: z.array(z.strictObject({ id: QuestionId, revision: Revision, at: Time, header: atMost(60).optional() })).max(SHEET_LOOKUP_MAX).optional(),
});

export const SheetLookupSchema = z.strictObject({
  seq: Int0,
  sent: z.array(SheetWireSentSchema),
  closed: z.record(z.string(), SheetClosedSchema),
  tooLarge: z.strictObject({ keys: z.array(Key), ids: z.array(QuestionId) }),
});

/** No registry schema: what C6.2's adapter and C6.3's host parse a remote body with. */
export const RemoteSheetBodySchema = z.union([SheetBodySchema, z.strictObject({ kind: z.literal('too-large') })]);

/** A lookup's names, as the wire bounds them. */
export const SheetLookupKeysSchema = z.array(Key).max(SHEET_LOOKUP_MAX);
export const SheetLookupIdsSchema = z.array(QuestionId).max(SHEET_LOOKUP_MAX);

