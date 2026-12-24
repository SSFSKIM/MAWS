// The question sheet's model: what a reader computes from a record (C2's I4, `sminos sheet show --json`), the record
// it is computed from, an inbox line as a surface writes it, and the shapes a surface exchanges with the machine that
// holds a record (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §B). Field for field as the pinned
// set's `schema/show.schema.json`, `state.schema.json` and `inbox-line.schema.json` state them
// (test/fixtures/sheet/set), each pattern matched against the whole string and each length counted in code points.
//
// Record-sourced shapes are loose objects (S5): a later sminos that adds a field does not blank a sheet. A record whose
// `v` is not 1 is not read at all (read.ts). The schemas the surfaces write (a line, a body request) are closed.
import * as z from 'zod';
import { AppSessionIdSchema } from '@shared/graph/ids';
import { codePoints } from './text';

const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
const KEY = /^[A-Za-z0-9._:-]{8,128}$/;
const ID = /^q[1-9][0-9]{0,8}$/;
const HANDLE = /^q[1-9][0-9]{0,8}(@[1-9][0-9]*)?$/;
const UPLOAD = /^uploads\/[A-Za-z0-9._-]{1,250}\.(png|jpg|jpeg|gif|webp)$/;
const SHA256 = /^[0-9a-f]{64}$/;
const TEXT_FILE = /^texts\/[0-9a-f]{64}\.txt$/;

/** An engine session id in the form `sminos sheet` takes, and the name of a record's directory. */
export const SheetSessionIdSchema = z.string().regex(SESSION);
export type SheetSessionId = z.infer<typeof SheetSessionIdSchema>;
/** The one rule for a session's name in the sheet: every path made from a session is made only when this holds. */
export const isSheetSession = (value: string): boolean => SESSION.test(value);

/**
 * C6.3 (V1): the mark `sheet.session` sets on its failure (the error's `issues`) when the bindings were ready and the named
 * session's binding could not be read, so the endpoint tells that from the machine's condition in the one request it makes.
 */
export const SHEET_BINDING_UNREAD = { binding: 'unread' } as const;
export const isBindingUnread = (issues: unknown): boolean => (issues as { binding?: unknown } | null | undefined)?.binding === SHEET_BINDING_UNREAD.binding;

const Time = z.string().regex(TIME);
const Key = z.string().regex(KEY);
const QuestionId = z.string().regex(ID);
const Upload = z.string().regex(UPLOAD);
const Int0 = z.number().int().min(0);
const Int1 = z.number().int().min(1);
const atMost = (max: number) => z.string().refine((text) => codePoints(text) <= max, `at most ${max} characters`);

export const SheetBySchema = z.enum(['page', 'maws', 'desk', 'cli']);
export type SheetBy = z.infer<typeof SheetBySchema>;

const agent = (name: z.ZodType<string>) => z.looseObject({ agentId: z.string().min(1).pipe(atMost(128)), name });
export const SheetAskerSchema = z.union([z.literal('main'), agent(z.string())]);
export type SheetAsker = z.infer<typeof SheetAskerSchema>;
const CutAsker = z.union([z.literal('main'), agent(atMost(200))]);
const Recipient = z.union([z.literal('main'), z.looseObject({ agentId: z.string().min(1).pipe(atMost(128)) })]);

export const SheetOptionSchema = z.looseObject({
  label: z.string(),
  description: z.string().optional(),
  preview: z.string().optional(),
  recommended: z.boolean().optional(),
});
export type SheetOption = z.infer<typeof SheetOptionSchema>;

/**
 * Whether an option's preview is one HTML document (the question sheet's C9, its MAWS plan's E2; the sminos side's V9):
 * the exact marker `previewFormat: "html"`, with a preview. Any other value, and a marker with no preview, is Markdown or
 * nothing. The marker needs no schema: an option is a loose object, which carries it as sent, and this is its one reader.
 */
export const isHtmlPreview = (option: SheetOption): boolean => option.previewFormat === 'html' && option.preview !== undefined;

// A captured file: a text with Read's own line facts, or an image with its media type. The record stores it; the model
// adds `changed` (C2's I4 step 5). Each variant's shape is written out whole, so narrowing on `kind` gives a text its
// line facts as numbers and an image its media type as a string (a shape spread from a generic one typed them as absent).
const referenceBase = {
  path: z.string().min(1),
  abs: z.string().min(1),
  sha256: z.string().regex(SHA256),
  bytes: Int0,
  size: Int0,
  mtimeMs: Int0,
  lines: z.tuple([Int1, Int1]).optional(),
};
const textReference = { ...referenceBase, kind: z.literal('text'), startLine: Int1, numLines: Int0, totalLines: Int0, mediaType: z.string().optional() };
const imageReference = { ...referenceBase, kind: z.literal('image'), mediaType: z.string(), startLine: Int1.optional(), numLines: Int0.optional(), totalLines: Int0.optional() };
const changed = { changed: z.boolean().nullable() };
export const StoredReferenceSchema = z.discriminatedUnion('kind', [z.looseObject(textReference), z.looseObject(imageReference)]);
export type StoredReference = z.infer<typeof StoredReferenceSchema>;
export const SheetReferenceSchema = z.discriminatedUnion('kind', [z.looseObject({ ...textReference, ...changed }), z.looseObject({ ...imageReference, ...changed })]);
export type SheetReference = z.infer<typeof SheetReferenceSchema>;

/** The three types a captured video is (the set's version 6), each told by its bytes: `kindOfBytes`'s video kinds. */
export const SheetVideoTypeSchema = z.enum(['video/mp4', 'video/quicktime', 'video/webm']);
export type SheetVideoType = z.infer<typeof SheetVideoTypeSchema>;
// A captured video (the set's version 6, §S1): where it was, its hash and length, its type, and its place among the
// entry's references as written, from 1. The record stores it under `videos`; the model adds `changed`.
const video = {
  place: Int1,
  path: z.string().min(1),
  abs: z.string().min(1),
  sha256: z.string().regex(SHA256),
  bytes: Int1,
  kind: z.literal('video'),
  mediaType: SheetVideoTypeSchema,
  size: Int0,
  mtimeMs: z.number().int(), // the set's schemas state no minimum for a video's (a file's time may be before 1970)
};
export const StoredVideoSchema = z.looseObject(video);
export type StoredVideo = z.infer<typeof StoredVideoSchema>;
/** A video as `filesOf` reads it from a question: `changed` null where the build that sent it said nothing (E1). */
export const SheetVideoSchema = z.looseObject({ ...video, ...changed });
export type SheetVideo = z.infer<typeof SheetVideoSchema>;
/** A file of a question: one of its references or one of its videos. */
export type SheetFile = SheetReference | SheetVideo;

const question = {
  id: QuestionId,
  revision: Int1,
  asker: SheetAskerSchema,
  question: z.string(),
  header: z.string().optional(),
  options: z.array(SheetOptionSchema),
  multiSelect: z.boolean(),
  context: z.string().optional(),
  askedAt: Time,
  callId: z.string().min(1),
  importedFrom: z.looseObject({ callId: z.string().min(1), index: Int0 }).optional(),
};
// The question sheet's C9, Track V (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E1, §I1): a question's videos,
// beside its references, as the wire carries them: a list of plain objects, each taken as it was sent and nothing of an
// entry required or defaulted, since a build before Track V copies `videos` through as stored with no `changed` and a
// validator of the wire never transforms. An entry is checked and never rebuilt: a loose object's parse is a copy, which
// drops an own `__proto__` member, so the value accepted would not be the value sent. `filesOf` is their one reader; an
// entry it does not know is left out there.
const plainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const videos = { videos: z.array(z.custom<Record<string, unknown>>(plainObject, { message: 'A video entry is an object.' })).optional() };
export const StoredQuestionSchema = z.looseObject({ ...question, references: z.array(StoredReferenceSchema), ...videos });

/** A queued answer that stands on an open question: the first such line of the inbox's tail. */
export const SheetQueuedSchema = z.looseObject({
  key: Key,
  kind: z.literal('answer'),
  picks: z.array(z.string()),
  text: z.string(),
  images: z.array(Upload),
  revision: Int1,
  by: SheetBySchema,
  at: Time.optional(),
});
export type SheetQueued = z.infer<typeof SheetQueuedSchema>;

/** An open question as the model lists it: the record's, with its handle, each reference's `changed`, and `queued`. */
export const SheetQuestionSchema = z.looseObject({
  ...question,
  references: z.array(SheetReferenceSchema),
  ...videos,
  handle: z.string().regex(HANDLE),
  queued: SheetQueuedSchema.optional(),
});
export type SheetQuestion = z.infer<typeof SheetQuestionSchema>;

/**
 * A question's files (E1, §I1): its references and its videos as one list, in the entry's order, each video at its
 * `place` among the entry's references and the references in their order around them. The one reader of `videos` for a
 * component, a host or the service: an entry that is no video this build knows (one with no hash, a type outside the
 * three) is left out, never a reason to refuse the question, and a missing `changed` is null, not known (a build before
 * Track V sends none).
 */
export function filesOf(question: Pick<SheetQuestion, 'references' | 'videos'>): SheetFile[] {
  // Every entry with a place holds it, known or not, so dropping an unknown one moves nothing it stood among (the review
  // of M5); one with no place stands nowhere
  const placed = (question.videos ?? [])
    .flatMap((entry) => {
      const place = Int1.safeParse(entry.place);
      if (!place.success) return [];
      const read = SheetVideoSchema.safeParse({ changed: null, ...entry });
      return [{ place: place.data, video: read.success ? read.data : null }];
    })
    .sort((a, b) => a.place - b.place);
  const laid: (SheetFile | null)[] = [];
  for (let r = 0, v = 0; r < question.references.length || v < placed.length; ) {
    if (v < placed.length && (placed[v]!.place <= laid.length + 1 || r === question.references.length)) laid.push(placed[v++]!.video);
    else laid.push(question.references[r++]!);
  }
  return laid.filter((file): file is SheetFile => file !== null);
}

/** Whether `hash` is one an open question's video carries, a video this build knows or not (E4): never a body's. */
export const isVideoHash = (model: Pick<SheetModel, 'open'>, hash: string): boolean => model.open.some((question) => (question.videos ?? []).some((entry) => entry.sha256 === hash));

// A pending outcome: the record holds it whole; the model cuts its question's strings and adds `places` (I4 step 7).
const outcome = <Q extends z.ZodType, A extends z.core.$ZodLooseShape>(snapshot: Q, answer: A) => {
  const base = {
    key: Key,
    id: QuestionId,
    revision: Int1,
    by: SheetBySchema,
    at: Time,
    acceptedAt: Time,
    batch: Key.optional(),
    recipient: Recipient,
    taken: z.boolean(),
    acrossStop: z.boolean(),
    question: snapshot,
    // The question sheet's C8 (§T1): held at a keeper change until its delivery before it is settled (the generation of
    // that change), and marked not delivered by the fallback, with `sent` where a subagent had been its recipient
    seam: Int1.optional(),
    // M4's fix round: `successor` is left out where a remote caller's standing does not admit the successor's sheet
    notDelivered: z.looseObject({ at: Time, successor: z.string().min(1).optional(), sent: z.literal(true).optional() }).optional(),
  };
  return z.discriminatedUnion('kind', [
    z.looseObject({ ...base, kind: z.literal('answer'), images: z.array(Upload), textFile: z.string().regex(TEXT_FILE).optional(), ...answer }),
    z.looseObject({ ...base, kind: z.literal('dismiss') }),
  ]);
};
const snapshot = { multiSelect: z.boolean(), askedAt: Time };
const StoredOutcomeSchema = outcome(
  z.looseObject({ ...snapshot, asker: SheetAskerSchema, question: z.string(), header: z.string().optional(), options: z.array(z.string()) }),
  { picks: z.array(z.string()), text: z.string() },
);
// `receiptCut` is the phone's alone: where the endpoint sends the receipt as the text (`cardsOutcome`), it says the
// answer ran past it, so the card draws the cut (the owner's look, 2026-12-01). The record never holds it.
export const SheetOutcomeSchema = outcome(
  z.looseObject({ ...snapshot, asker: CutAsker, question: atMost(2000), header: atMost(60).optional(), options: z.array(atMost(200)) }),
  {
    picks: z.array(atMost(200)),
    text: atMost(20000),
    places: z.array(Int1),
    textCut: z.literal(true).optional(),
    receiptCut: z.literal(true).optional(),
  },
);
export type SheetOutcome = z.infer<typeof SheetOutcomeSchema>;

const closed = { at: Time, revision: Int1, asker: SheetAskerSchema, header: z.string().optional() };
/** How a closed question closed, at which revision, and an answered one's receipt (I4 step 6). */
export const SheetClosedSchema = z.discriminatedUnion('how', [
  z.looseObject({ ...closed, how: z.literal('answered'), receipt: z.string(), places: z.array(Int1), deliveredAt: Time.optional() }),
  z.looseObject({ ...closed, how: z.literal('dismissed'), deliveredAt: Time.optional() }),
  z.looseObject({ ...closed, how: z.literal('withdrawn'), reason: z.string().optional() /* C8: `moved`, the fallback's */ }),
]);
export type SheetClosed = z.infer<typeof SheetClosedSchema>;

// A key's first verdict, as the record keeps it for its life (I2), each variant with its own fields.
const answerOrDismiss = z.enum(['answer', 'dismiss']);
const verdicts = {
  applied: { verdict: z.literal('applied'), kind: answerOrDismiss, at: Time, id: QuestionId },
  appliedDelivered: { verdict: z.literal('applied'), kind: z.literal('delivered'), at: Time },
  stale: { verdict: z.literal('stale'), kind: z.literal('answer'), at: Time, id: QuestionId, current: Int1 },
  closed: { verdict: z.literal('closed'), kind: answerOrDismiss, at: Time, id: QuestionId, how: z.enum(['answered', 'dismissed', 'withdrawn', 'unknown']) },
  retracted: { verdict: z.literal('retracted'), kind: answerOrDismiss, at: Time, id: QuestionId },
  retractedRetract: { verdict: z.literal('retracted'), kind: z.literal('retract'), at: Time, target: Key },
  retractedUnseen: { verdict: z.literal('retracted'), kind: z.literal('unseen'), at: Time, by: Key },
  tooLate: { verdict: z.literal('too-late'), kind: z.literal('retract'), at: Time, target: Key },
  // The set's version 4 (README, "A bound"): a press's dismissal whose bound no longer meets its question. Version 3
  // states `stale` as an answer's alone, so only `laterVerdicts` holds this one, never `verdicts`
  staleDismissal: { verdict: z.literal('stale'), kind: z.literal('dismiss'), at: Time, id: QuestionId, current: Int1 },
};
export const SheetVerdictSchema = z.union([
  z.looseObject(verdicts.applied),
  z.looseObject(verdicts.appliedDelivered),
  z.looseObject(verdicts.stale),
  z.looseObject(verdicts.closed),
  z.looseObject(verdicts.retracted),
  z.looseObject(verdicts.retractedRetract),
  z.looseObject(verdicts.retractedUnseen),
  z.looseObject(verdicts.tooLate),
]);
export type SheetVerdict = z.infer<typeof SheetVerdictSchema>;

export const SheetSentStateSchema = z.enum(['queued', 'accepted', 'delivered', 'stale', 'closed', 'retracted', 'too-late']);
export type SheetSentState = z.infer<typeof SheetSentStateSchema>;

/** Whether a line's verdict, as a machine's answer names it, is one this build reads (`SheetVerdictSchema`'s words). */
export const readsVerdict = (verdict: unknown): boolean => verdict === 'applied' || verdict === 'stale' || verdict === 'closed' || verdict === 'retracted' || verdict === 'too-late';

/**
 * What became of each key the reader knows (I4 step 4): `queued` lines by kind (an answer or a dismissal with its `id`
 * and `cancelled` where a queued retract names it, a retract with its `target`, a `delivered` line with neither), and
 * every key with a verdict as its verdict's fields under its state.
 *
 * These are the entries a reader of the set's version 3 lists, and what the wire carries (`sheet.read`, `sheet.lookup`,
 * a view's queued lines): a peer of another build of this wire's major parses them so, and so does every remote client
 * of before the hosted store's H4. `SheetSentSchema` is the reader's, with version 4's one entry more.
 */
export const SheetWireSentSchema = z.union([
  z.looseObject({ key: Key, state: z.literal('queued'), kind: answerOrDismiss, id: QuestionId, cancelled: z.literal(true).optional() }),
  z.looseObject({ key: Key, state: z.literal('queued'), kind: z.literal('retract'), target: Key }),
  z.looseObject({ key: Key, state: z.literal('queued'), kind: z.literal('delivered') }),
  z.looseObject({ key: Key, ...verdicts.applied, state: z.enum(['accepted', 'delivered']) }),
  z.looseObject({ key: Key, ...verdicts.appliedDelivered, state: z.literal('delivered') }),
  z.looseObject({ key: Key, ...verdicts.stale, state: z.literal('stale') }),
  z.looseObject({ key: Key, ...verdicts.closed, state: z.literal('closed') }),
  z.looseObject({ key: Key, ...verdicts.retracted, state: z.literal('retracted') }),
  z.looseObject({ key: Key, ...verdicts.retractedRetract, state: z.literal('retracted') }),
  z.looseObject({ key: Key, ...verdicts.retractedUnseen, state: z.literal('retracted') }),
  z.looseObject({ key: Key, ...verdicts.tooLate, state: z.literal('too-late') }),
]);
export type SheetWireSent = z.infer<typeof SheetWireSentSchema>;

/**
 * What became of each key a reader of the set's version 4 knows: the wire's entries and a dismissal's `stale`, which
 * the wire leaves out (`wireModel`, read.ts) since its schema has no shape for it (the set's README, "What a mix does",
 * version 4; §W10's row 9).
 */
export const SheetSentSchema = z.union([...SheetWireSentSchema.options, z.looseObject({ key: Key, ...verdicts.staleDismissal, state: z.literal('stale') })]);
export type SheetSent = z.infer<typeof SheetSentSchema>;

/**
 * The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, §T1): a record's
 * keeper, the generation of its keeper, its keepers before that one (oldest first), and, on a record that fell back,
 * the session the conversation moved on to. Each present only where the record holds it, so the model of a record no move
 * touched is what it was before C8. The record's directory and `session` never change.
 */
const keeping = {
  keeper: z.string().min(1).optional(),
  keeperGen: Int1.optional(),
  formerKeepers: z.array(z.string().min(1)).min(1).optional(),
  fallback: z.looseObject({ successor: z.string().min(1), at: Time, why: z.enum(['asked', 'today']) }).optional(),
};

/**
 * What `sheet.read` carries: the model with the wire's `sent` (`SheetWireSentSchema`), as a peer of another build of
 * this wire's major parses it.
 */
export const SheetWireModelSchema = z.looseObject({
  v: z.literal(1),
  session: z.string().min(1),
  seq: Int0,
  open: z.array(SheetQuestionSchema),
  hidden: z.array(z.looseObject({ id: QuestionId, key: Key })),
  sent: z.array(SheetWireSentSchema),
  pending: z.array(SheetOutcomeSchema),
  closed: z.record(z.string(), SheetClosedSchema),
  ...keeping,
});
export type SheetWireModel = z.infer<typeof SheetWireModelSchema>;

/**
 * What a reader of the set's version 4 computes from a record: `sminos sheet show --json` (I4). A press's line the
 * step has not judged is queued in `sent` and on its question (`open[n].queued` and `pending[n]` carry the line's
 * `press`, which the loose shapes keep).
 */
export const SheetModelSchema = SheetWireModelSchema.extend({ sent: z.array(SheetSentSchema) });
export type SheetModel = z.infer<typeof SheetModelSchema>;

/**
 * The questions of a record that wait on the person: listed, with no queued answer (a queued dismissal's is in `hidden`,
 * not in `open`). The one meaning of "open" wherever a question is an item, is counted or is named as open: the
 * attention items (`sheetItemsOf`), the summary's `open` and `openIds`, the counts and notices (`waitingIds`), and the
 * hosted store's body, whose open items are judged by it (H8, section 6).
 */
export const waitingQuestions = <Q extends { queued?: unknown }>(sheet: { open: readonly Q[] }): Q[] => sheet.open.filter((question) => question.queued === undefined);

/** The session that keeps a record (C8, §T7): its `keeper`, else its storage session, which keeps a record no move touched. */
export const keeperOf = (sheet: Pick<SheetModel, 'session' | 'keeper'> | Pick<SheetSummary, 'session' | 'keeper'>): string => sheet.keeper ?? sheet.session;

/**
 * One read of a record with what it found (the question sheet's C5, F5): its model; no record; `busy`, a read that could
 * not pair while the record moved (the service's `read` then answers the last verified model); a record this build
 * cannot read, with why; or (C8, N22) a session the record names a predecessor, with the session the conversation went
 * on in, which is launched without the sheet whatever the record holds.
 */
export type SheetRecordRead = { status: 'ok'; model: SheetModel } | { status: 'none' } | { status: 'busy' } | { status: 'unreadable'; why: string } | { status: 'predecessor'; keeper: string };

// A map keyed by inbox keys, every own key kept: `__proto__` is a valid key, and `z.record` would drop it (its output is
// built by assignment, which sets a prototype for that name). Only a plain object is a map: anything else, a list of
// pairs included, reaches the entries' schema as null and is refused. `Object.fromEntries` defines each key as its own.
const isPlainObject = (raw: unknown): raw is object =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw) && [Object.prototype, null].includes(Object.getPrototypeOf(raw));
const ownRecord = <V extends z.ZodType>(value: V) =>
  z
    .preprocess((raw) => (isPlainObject(raw) ? Object.entries(raw) : null), z.array(z.tuple([z.string(), value])))
    .transform((entries): Record<string, z.infer<V>> => Object.fromEntries(entries));

/**
 * A record's `state.json` (I2), as far as a reader reads it: what the model is computed from, with the structure the
 * set's state schema gives it and none of the tool input's bounds (an imported question keeps whatever it was asked
 * with). The parts a reader ignores (`nextId`, `calls`, `log`, `import`) are kept and not checked.
 */
export const SheetStateSchema = z.looseObject({
  v: z.literal(1),
  session: z.string().min(1),
  seq: Int0,
  inbox: z.looseObject({ offset: Int0 }),
  // The set's version 4 (README, "The press file"): how far a step read `press.jsonl`; absent, nothing of it was read
  press: z.looseObject({ offset: Int0, skipped: Int0 }).optional(),
  questions: z.array(StoredQuestionSchema),
  pending: z.array(StoredOutcomeSchema),
  closed: z.record(z.string(), SheetClosedSchema),
  verdicts: ownRecord(SheetVerdictSchema),
  // Version 4: the verdicts version 3 states no shape for (a dismissal's `stale`); a key's verdict is looked up here first
  laterVerdicts: ownRecord(z.looseObject(verdicts.staleDismissal)).optional(),
  ...keeping,
});
export type SheetState = z.infer<typeof SheetStateSchema>;
export type StoredQuestion = z.infer<typeof StoredQuestionSchema>;
export type StoredOutcome = z.infer<typeof StoredOutcomeSchema>;

/**
 * One inbox line as a surface writes it (composite §4.1; I3's bounds). A surface writes no `at` and no `batch`, which
 * the door fills, and no `delivered` line, which only a deliverer writes. The rules across fields (an answer names `id`
 * and `revision` and has picks or text; a dismissal names `id`; a retract names `target`) are `lineError`'s (read.ts).
 */
export const SheetLineSchema = z.strictObject({
  v: z.literal(1),
  key: Key,
  kind: z.enum(['answer', 'dismiss', 'retract']),
  id: QuestionId.optional(),
  revision: Int1.optional(),
  picks: z.array(z.string()).max(12).optional(),
  text: atMost(20000).optional(),
  images: z.array(Upload).max(8).optional(),
  target: Key.optional(),
  by: SheetBySchema,
});
export type SheetLine = z.infer<typeof SheetLineSchema>;

/**
 * How far a record had come at one read of it (the hosted store's H8, section 6; docs/doperpowers/plans/
 * 2026-12-22-hosted-store-h8-app.md): the record's nonce (sminos's `.incarnation`), its `seq`, and the bytes of its inbox
 * and its press file together, all of the read the questions beside it came from. A line put to a stopped session grows
 * one of the two files and leaves `seq`, which a step alone raises. Within one nonce the later of two marks is the one of
 * the higher `seq`, then of more bytes; equal marks are of one state; marks of two nonces have no order. A record with
 * no nonce that can be read has no mark: sminos mints one at the record's first projection to the project log, just after
 * its first ask, and two records made at one path cannot be told apart without it.
 *
 * Accepted limit: sminos rewrites neither file and only appends, but a put whose write failed (a full disk) is cut back,
 * and a power loss can take appends not yet synced. Until the next line or step the earlier mark can then be the greater.
 */
export const SheetMarkSchema = z.object({ nonce: z.string().regex(/^[0-9a-f]{32}$/), seq: Int0, bytes: Int0 });
export type SheetMark = z.infer<typeof SheetMarkSchema>;

/** A machine's summary of one record: small enough to announce on every change (S7). */
export const SheetSummarySchema = z.object({
  session: SheetSessionIdSchema,
  appSessionId: AppSessionIdSchema.nullable(),
  title: z.string().nullable(),
  live: z.boolean().nullable(),
  seq: Int0,
  open: Int0, // listed questions with no queued answer
  queued: Int0, // listed questions with a queued answer
  pending: Int0, // accepted outcomes not yet delivered
  hidden: Int0, // questions hidden by a queued dismissal
  oldestAskedAt: Time.nullable(), // of the questions counted in `open`
  unreadable: z.boolean(),
  keeper: SheetSessionIdSchema.optional(), // C8 (N19): the session that keeps the record, where the record names one
  // C8 (N23): the outcomes the fallback marked not delivered, never counted in `pending`, where there are any; and the
  // session the conversation went on in, on a record that fell back, which keeps it listed for its life
  notDelivered: Int1.optional(),
  movedTo: SheetSessionIdSchema.optional(),
  // C8 (M4): in place of `movedTo` for a remote caller whose standing does not admit the successor's sheet: the
  // conversation moved, and nobody is named
  moved: z.literal(true).optional(),
  // The hosted store's H8 (section 6): the record's word on its questions, from the one read the counts are of. `openIds`:
  // the questions counted in `open` (`waitingQuestions`), absent only from an unreadable record and an older build;
  // `mark`, absent there too and where the record has no nonce
  mark: SheetMarkSchema.optional(),
  openIds: z.array(QuestionId).optional(),
});
export type SheetSummary = z.infer<typeof SheetSummarySchema>;

/**
 * What the door printed for one inbox line it appended (I3): `queued` when no verdict came back, else the verdict the
 * session's step gave it, with the verdict's fields. A surface reads what became of an act from the model's `sent`
 * (S15); this is only the door's first word.
 */
export const SheetPutEntrySchema = z.union([
  z.looseObject({ key: Key, state: z.literal('queued') }),
  z.looseObject({ key: Key, state: z.enum(['applied', 'stale', 'closed', 'retracted', 'too-late']), kind: z.string(), at: Time }),
]);
export type SheetPutEntry = z.infer<typeof SheetPutEntrySchema>;

export const SheetPutResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), results: z.array(SheetPutEntrySchema) }),
  // C8 (N28, §T7): `moved`, a put judged for a keeper that no longer keeps the record (the door's exit 6), nothing
  // appended; only a put that carried `judged` is answered so, and only the endpoint hears it. Its `why` is `busy`, which
  // a reader that knows no `moved` reads as "send again" (an enum's new value is no minor's change), and no other `why`
  // carries it (a check the wire's rendering does not show, so the manifest is as it was)
  z
    .object({
      ok: z.literal(false),
      why: z.enum(['unavailable', 'no-sheet', 'refused', 'busy', 'failed']),
      message: z.string(),
      moved: z.strictObject({ keeper: SheetSessionIdSchema, keeperGen: Int0 }).optional(),
      // C8 (the branch review): a put refused because the record fell back (the door's exit 5) names the session the
      // conversation moved on to, from the door's printed object; the endpoint tells it only to a caller who views that
      // session's sheet. Only a `refused` refusal carries it
      successor: SheetSessionIdSchema.optional(),
    })
    .refine((refusal) => refusal.moved === undefined || refusal.why === 'busy', { message: 'Only a busy refusal names where the record moved.', path: ['moved'] })
    .refine((refusal) => refusal.successor === undefined || refusal.why === 'refused', { message: 'Only a refused put names where the conversation went.', path: ['successor'] }),
]);
export type SheetPutResult = z.infer<typeof SheetPutResultSchema>;

/**
 * C8 (N28): the keeper and generation a remote put was judged for, which the door appends it under only while they are
 * the record's (`--keeper`, `--keeper-gen`). Set by the endpoint alone; a local put names none.
 */
export const SheetJudgedSchema = z.strictObject({ keeper: SheetSessionIdSchema, keeperGen: Int0 });
export type SheetJudged = z.infer<typeof SheetJudgedSchema>;
/**
 * C8 (N21, §T7): what an answer the endpoint hands a remote caller (a view, a lookup, a body, a card's page) says of the
 * record it read: its keeper and generation, both or neither; the endpoint hands over none that names neither.
 */
export const SheetKeptShape = { keeper: SheetSessionIdSchema.optional(), keeperGen: Int0.optional(), fellBack: z.literal(true).optional() /* M4's fix round: the record fell back */ };
/** C8 (M4's fix round): a record's provenance as `sheet.session` verified it on the disk at an answer's hand-over. */
export const SheetProvenanceSchema = z.strictObject({ keeper: SheetSessionIdSchema, keeperGen: Int0, fellBack: z.literal(true).optional() });

export const SheetImageTypeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export type SheetImageType = z.infer<typeof SheetImageTypeSchema>;

/**
 * A body a surface asks the record's machine for: a captured reference by its hash, an uploaded image by the path a
 * line names it with (`uploads/<name>`), or a long answer's text file by its hash. Each is resolved against the
 * record, never against a path a surface sent.
 */
export const SheetBodyRequestSchema = z.union([
  z.strictObject({ ref: z.string().regex(SHA256) }),
  z.strictObject({ upload: Upload }),
  z.strictObject({ text: z.string().regex(SHA256) }),
]);
export type SheetBodyRequest = z.infer<typeof SheetBodyRequestSchema>;

export const SheetBodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string() }),
  z.object({ kind: z.literal('image'), mediaType: SheetImageTypeSchema, data: z.string() }), // base64
  z.object({ kind: z.literal('gone') }),
]);
export type SheetBody = z.infer<typeof SheetBodySchema>;

/**
 * A page of a video's bytes (the question sheet's C9, Track V, §I2): its type as read from the bytes, its whole length and
 * the page, base64; or why there is none: `gone`, no video of an open question by that hash, or bytes that are not that
 * video's; `failed`, it could not be read now. Every page of one read carries the same `kind` and `bytes`.
 */
export const SheetFileReadSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), kind: SheetVideoTypeSchema, bytes: Int1, content: z.string() }),
  z.strictObject({ ok: z.literal(false), why: z.enum(['gone', 'failed']) }),
]);
export type SheetFileRead = z.infer<typeof SheetFileReadSchema>;
