// The Task Board's model (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §7): what the reader prints
// (`sminos task list --json`, `show --json`, `waiting --json`), the door's lines and verdicts (`sminos task act`), and
// the three answers the board's service gives a surface. Field for field as the pinned set's schemas state them
// (test/fixtures/task-board/set/schema), each pattern matched against the whole string and each length counted in code
// points, as the set's README says.
//
// What MAWS reads is parsed openly: a field the model does not know, on a task, a target, an outcome or a verdict, is
// dropped and never an error, since a newer sminos adds fields; a field it knows must be of its type. A field a later
// version of the set added (`project_name` in version 3; an outcome's `retold` and a due sending's `seq` in version 4;
// a waiting row's `shown` and `retold` in version 5; a reader's `set`, a task's `updatedAt` and `reopens` and an
// outcome's `form` in version 6) is optional where MAWS reads it, so one build reads a sminos of either side of it. What
// MAWS sends is exact: a line is the pin's closed shape, and its strings are well formed.
//
// The Task Board's B6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §25, W10 to W12): from the
// set's version 6 every reader's answer says which set it implements (`set`), and a surface reads a task's `updatedAt`
// and `reopens`, and offers a reopen, only from an answer whose `set` says so (`setTakesReopen`), never from a field's
// presence: a reader older than 6 hands on an `updatedAt` a newer command stored and it has not kept current.
//
// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y21 to Y23): from the set's
// version 7 a task, a comment and an outcome carry `files`, a comment may be `wordless`, a line of the human's done,
// decline or comment may name staged files, and the door may refuse one `file-missing`. A surface takes a task's files
// only from a read whose `set` is 7 or more and whose service said it reads and stages files (`files: true`), never from
// the fields' presence: a reader older than 7 hands on the `files` a newer command stored.
//
// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41, L14 to L16): from the set's
// version 8 a task carries `deferred`, the deferral that stands at the read as its reader judged it by the machine's
// date, and an outcome its own `deferred`, the day a deferral named; the door takes a `defer` and an `undefer`, whose
// verdicts ride `deferred` beside the others. A reader older than 8 hands on a stored `deferred` unjudged, so the board's
// service drops both from a read whose `set` is under 8 (L14), and a read says the service takes deferrals (`defers`).
//
// The Task Board's B8 (M5; the same document's §46, L35 and L36): from the set's version 9 a closing says who made it, a
// session's done its closer (`by`) and the human's dismissal `dismissed`; an outcome another session made names it
// (`by`); a task keeps in `closings` the closings that made no outcome, which no reopen touches; and the door takes a
// `dismiss`, whose verdicts ride `dismissed` beside the others. Each is a fact of a step that no reader judges and no
// later step changes, so a reader older than 9 hands it on as stored and the service drops none of it. Because such a
// reader hands on what the store holds unchecked, a `by` that does not read is read as none (absent on a closing, null
// on an outcome) and an entry of `closings` that does not read is left out, where any other malformed member still
// fails the parse: who closed a task is never worth an unreadable board. Each is read exactly as the pin's readers read
// it (`closer_reads`, `closing_entry`), so a store reads alike through either.
//
// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, N17 to N20): from the
// set's version 11 a task and an agent's comment carry `links`, the records of the files their words linked, each copied
// to the board as it was then. A surface takes them only from a read whose `set` is SET_LINKS or more and whose service
// said it reads linked copies (`links: true`), never from the field's presence: a reader older than 11 hands on the
// `links` a newer command stored, and a daemon of before B9 drops them. A `links` that is no list is read as none and an
// entry that does not read is left out (N20), as the pin's readers leave one out (`is_link_record`): a linked copy is
// never worth an unreadable board.
//
// The Task Board's B10 (M2; docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T9): from the set's version
// 10 every reader gives each outcome its `delivery`, what became of a notice sent for it as the reader judged it at its
// read from sminos's own record (delivered, woken, owed, not delivered, or no longer owed with nothing kept), or null
// where nothing was sent as a notice or the machine cannot judge. It is computed at the read and never stored, so no
// reader older than 10 hands one on and no `set` or word of the service is asked: an outcome that carries one was
// judged. A `delivery` that does not read is read as absent, as a reader that gives none: what became of a notice is
// never worth an unreadable board. A sent notice's `event`, the log's event it appended, is the store's and MAWS reads
// none of it.
//
// The hosted store's H8 (T7; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4): from the set's version
// 12 an act can say when it was pressed and which deferral it was drawn over. The readers give the pressed time (`press`)
// beside `at` on each record an act makes; `actedAt` is when the owner did it, and `at` goes on ordering and counting
// everything. A `press` that does not read is read as none. A `defer` and an `undefer` may name the deferral their card
// showed (`deferral`, `deferralShown`), which a surface writes only under `readNamesDeferral`; an undefer over another is
// `stale`, a verdict of its own schema (`undeferStale`). `press` is never a surface's: a line's pressed time is given to the
// door by the machine that hands on a press which waited (H3's `doorText`), so the line a surface sends holds none.
import * as z from 'zod';
import { ATTACHED_KINDS } from '@shared/attached-files/kinds';
import { LINKED_KINDS } from '@shared/attached-files/linked';
import { codePoints, hasLoneSurrogate } from '@shared/sheet/text';
import { DATE, isCalendarDay } from './day';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TASK_ID = /^t[1-9][0-9]*$/;
const OUTCOME_KEY = /^t[1-9][0-9]*\.[1-9][0-9]*$/;
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
const TAG = /^[a-z0-9-]{1,32}$/;
const AGENT_ID = /^[A-Za-z0-9_.@-]{1,128}$/;
const AGENT_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

/** A task's id as the door and the readers take it: `t` and a positive integer with no leading zero and no cap. */
export const isTaskId = (value: string): boolean => TASK_ID.test(value);

const Uuid = z.string().regex(UUID);
const TaskId = z.string().regex(TASK_ID);
const OutcomeKey = z.string().regex(OUTCOME_KEY);
const Time = z.string().regex(TIME);
const Int0 = z.number().int().min(0);
const Int1 = z.number().int().min(1);
const text = (min: number, max: number) => z.string().refine((value) => codePoints(value) >= min && codePoints(value) <= max, `${min} to ${max} characters`);
const nullable = <T extends z.ZodType>(schema: T) => z.union([schema, z.null()]);
const TaskState = z.enum(['open', 'done', 'declined', 'withdrawn']);

// The set's version 7: a file as a task, a comment or an outcome holds it (§29). Its id is the SHA-256 of its bytes; its
// name the one it was attached under: 1 to 100 code points, no `/` or `\\`, no control character, no lone surrogate, not
// `.` or `..` (Y5).
const FILE_ID = /^[0-9a-f]{64}$/;
// eslint-disable-next-line no-control-regex -- the control characters are what is refused
const FILE_NAME = /^(?!\.\.?$)[^/\\\x00-\x1f\x7f-\x9f]+$/;
const FileId = z.string().regex(FILE_ID);
const FileName = text(1, 100).refine((name) => FILE_NAME.test(name) && !hasLoneSurrogate(name), 'a file’s name');

/** Whether a string is a file's id as the store names it: 64 lower-case hex. */
export const isFileId = (value: string): boolean => FILE_ID.test(value);

/** A file's record, as a reader gives it on a task, a comment and an outcome. */
export const BoardFileSchema = z.object({ id: FileId, name: FileName, kind: z.enum(ATTACHED_KINDS), bytes: Int0 });
export type BoardFile = z.infer<typeof BoardFileSchema>;
const TaskFiles = z.array(BoardFileSchema).max(20);
const ActFiles = z.array(BoardFileSchema).max(8);

/** The set's version from which the door takes a line's files and the readers give a task's, a comment's and an outcome's. */
export const SET_FILES = 7;

/** Whether a read whose answer carried `set` is of a command that keeps files and takes a line that names them. */
export const setTakesFiles = (set: number | undefined): boolean => set !== undefined && set >= SET_FILES;

/**
 * Whether a read may be drawn with its files and a card attach under it (Y23): the reader's `set` is 7 or more, and the
 * service that answered said it reads and stages files. Nothing else decides it: a daemon of before B7 hands on the
 * reader's `set` 7 with every file dropped, and knows neither `taskBoard.file` nor `taskBoard.stage`.
 */
export const readTakesFiles = (set: number | undefined, files: boolean | undefined): boolean => files === true && setTakesFiles(set);

/** The set's version from which the door takes a `defer` and an `undefer` and a reader judges a task's `deferred` (B8). */
export const SET_DEFERS = 8;

/** Whether a read whose answer carried `set` is of a command that judges a deferral and takes a `defer` and an `undefer`. */
export const setTakesDefer = (set: number | undefined): boolean => set !== undefined && set >= SET_DEFERS;

// The set's version 8: a day as the pin writes it, YYYY-MM-DD. Whether it has come is never the model's to say (§41).
const Day = z.string().regex(DATE);

export { isCalendarDay }; // ./day.ts's, which imports nothing, so the live rigs' notice reader can load it

/** The set's version from which the door takes a `dismiss` and a reader gives who closed a task (B8's M5). */
export const SET_DISMISS = 9;

/** Whether a read whose answer carried `set` is of a command that says who closed a task and takes a `dismiss`. */
export const setTakesDismiss = (set: number | undefined): boolean => set !== undefined && set >= SET_DISMISS;

/** The set's version from which the readers give a task's and an agent's comment's linked copies (`links`, B9). */
export const SET_LINKS = 11;

/** Whether a read whose answer carried `set` is of a command that copies a linked file and gives its record. */
export const setTakesLinks = (set: number | undefined): boolean => set !== undefined && set >= SET_LINKS;

/**
 * Whether a read may be drawn with its linked copies (N17): the reader's `set` is SET_LINKS or more, and the service that
 * answered said it reads linked copies. Nothing else decides it: a daemon of before B9 hands on the reader's `set` 11 with
 * every `links` dropped, and knows no `taskBoard.linked`.
 */
export const readTakesLinks = (set: number | undefined, links: boolean | undefined): boolean => links === true && setTakesLinks(set);

// A time in the store's form that the calendar and the clock have, as the pin's `_stamp_reads` reads one: year one onward,
// a day its month has, no hour past 23 and no second past 59 (the round trip refuses each; the year is checked apart,
// since year zero round-trips)
const isStoreTime = (value: string): boolean => {
  if (!TIME.test(value) || Number(value.slice(0, 4)) < 1) return false;
  const at = new Date(value);
  return !Number.isNaN(at.getTime()) && at.toISOString() === value;
};

/** The set's version from which the door takes a line's `press` and `deferral` (the hosted store's H8, T7). */
export const SET_PRESSED = 12;

/** Whether a read whose answer carried `set` is of a door that takes the deferral a `defer` or an `undefer` was drawn over. */
export const setNamesDeferral = (set: number | undefined): boolean => set !== undefined && set >= SET_PRESSED;

/**
 * Whether a line drawn from a read may name its deferral: the reader's `set` is SET_PRESSED or more, and the service that
 * answered said it hands such a line on (`namesDeferral`). Nothing else decides it: a daemon of before H8 refuses the whole
 * call over a member it does not know, and so does an older door.
 */
export const readNamesDeferral = (set: number | undefined, namesDeferral: boolean | undefined): boolean => namesDeferral === true && setNamesDeferral(set);

// The set's version 12: when an act was pressed, beside the `at` the board recorded it at. What does not read is read as
// absent, as the pin's readers give none: when an act was pressed is never worth an unreadable board
const PressSchema = z.object({ at: Time.refine(isStoreTime, 'a time the calendar and the clock have') });
const Pressed = z.preprocess((value) => (value === null || PressSchema.safeParse(value).success ? value : undefined), nullable(PressSchema).optional());

/**
 * When the owner did what a record says: the time it was pressed, where it waited to be applied, else the time the board
 * recorded it. What a surface draws. Order, `updatedAt`, a closed task's thirty days and every other count go by `at`.
 */
export const actedAt = (record: { at: string; press?: { at: string } | null | undefined }): string => record.press?.at ?? record.at;

// eslint-disable-next-line no-control-regex -- the control characters are what is refused
const LINK_PATH = /^[^\x00-\x1f\x7f-\x9f]+$/;
/**
 * The set's version 11: a linked copy's record (§48), read as the pin's `is_link_record` reads one: the link's path, 1 to
 * 1,024 code points with no control character and no lone surrogate; the copy's id, 64 hex; its kind, one of the nine;
 * its size; and when it was made, a time the calendar and the clock have.
 */
export const BoardLinkSchema = z.object({
  path: text(1, 1_024).refine((path) => LINK_PATH.test(path) && !hasLoneSurrogate(path), 'a link’s path'),
  id: FileId,
  kind: z.enum(LINKED_KINDS),
  bytes: Int0,
  at: Time.refine(isStoreTime, 'a time the calendar and the clock have'),
});
export type BoardLink = z.infer<typeof BoardLinkSchema>;
// A task's or a comment's `links`, where it is there: `[]` where it is no list, and every entry that does not read left
// out (N20), as the pin's `links_of` reads them
const Links = z.preprocess((value) => (Array.isArray(value) ? value.filter((entry) => BoardLinkSchema.safeParse(entry).success) : []), z.array(BoardLinkSchema)).optional();

const AgentSchema = z.object({ id: z.string().regex(AGENT_ID), name: nullable(z.string().regex(AGENT_NAME)) });
const AskerSchema = z.object({ thread: nullable(Uuid), session: Uuid, alias: nullable(z.string()), agent: nullable(AgentSchema) });
const CommentSchema = z.object({
  n: Int1,
  seq: Int1,
  by: z.union([z.literal('human'), z.object({ session: Uuid, alias: nullable(z.string()), agent: nullable(AgentSchema) })]),
  at: Time,
  text: text(1, 10_000),
  outcome: nullable(OutcomeKey),
  files: ActFiles.optional(), // the set's version 7: an agent's own, a human's those of its outcome
  wordless: z.boolean().optional(), // the set's version 7: the text is the store's "(1 file)", not the human's words (Y13)
  links: Links, // the set's version 11: an agent's own linked copies, a human's none; read only under readTakesLinks (N17)
  press: Pressed, // the set's version 12: a human's comment's pressed time; null where none, and on an agent's
});
/**
 * The set's version 9: the session a session's done or reopen records (§43's `closer_reads`): its thread or null, the
 * session, and its alias and project each a string or null, every member there.
 */
export const BoardCloserSchema = z.object({ thread: nullable(Uuid), session: Uuid, alias: nullable(z.string()), project: nullable(z.string()) });
export type BoardCloser = z.infer<typeof BoardCloserSchema>;
const closerReads = (value: unknown): boolean => BoardCloserSchema.safeParse(value).success;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
// A closing as stored and as a reader gives it; from the set's version 9 with its closer (`by`), a session's done's, and
// `dismissed`, the human's dismissal's. A `by` that does not read is the human's: it is read as absent (L35)
const ClosedSchema = z.preprocess(
  (value) => (isRecord(value) && 'by' in value && !closerReads(value.by) ? Object.fromEntries(Object.entries(value).filter(([name]) => name !== 'by')) : value),
  z.object({ how: z.enum(['done', 'declined', 'withdrawn']), seq: Int1, at: Time, text: text(0, 10_000), by: BoardCloserSchema.optional(), dismissed: z.boolean().optional(), press: Pressed }),
);
// An outcome's and a waiting row's `by` (the set's version 9): the closer of another session's done or reopen, null for
// the human's acts and wherever it does not read (L35)
const OutcomeBy = z.preprocess((value) => (value === undefined || value === null || closerReads(value) ? value : null), nullable(BoardCloserSchema).optional());
// A text of the store that a reader's schema admits: at most 10,000 code points, with no lone surrogate
const wellFormedText = text(0, 10_000).refine((value) => !hasLoneSurrogate(value), 'a lone surrogate');
const entryOf = { how: z.literal('done'), seq: Int1, at: Time.refine(isStoreTime, 'a time the calendar and the clock have'), text: wellFormedText, press: Pressed };
/**
 * An entry of a task's `closings` (the set's version 9), read as the pin's `closing_entry` reads it, a decoder of its own
 * and not ClosedSchema: a done's closing with a positive `seq`, an `at` that is a real time and a well formed note, that is
 * the human's dismissal (`dismissed` true; a `by` beside it dropped, its note being the human's) or a session's done (a
 * `by` that reads; given without `dismissed`). A dismissal wins where both are there.
 */
export const BoardClosingEntrySchema = z.union([z.object({ ...entryOf, dismissed: z.literal(true) }), z.object({ ...entryOf, by: BoardCloserSchema })]);
export type BoardClosingEntry = z.infer<typeof BoardClosingEntrySchema>;
// A task's `closings`: every entry that does not read as one is left out, never failing the board (L35)
const Closings = z.preprocess((value) => (Array.isArray(value) ? value.filter((entry) => BoardClosingEntrySchema.safeParse(entry).success) : value), z.array(BoardClosingEntrySchema));
/**
 * The set's version 8: the deferral that stands on a task (§38): the step's `seq` and time, the day it returns or null,
 * the note, and the key of the outcome that told of it.
 */
export const BoardDeferralSchema = z.object({ seq: Int1, at: Time, until: nullable(Day), text: text(0, 10_000), outcome: OutcomeKey, press: Pressed });
export type BoardDeferral = z.infer<typeof BoardDeferralSchema>;
// An outcome's `deferred` (the set's version 8): the day a deferral named, null on any other outcome
const OutcomeDeferred = nullable(z.object({ until: nullable(Day) })).optional();

// The set's version 6: the human's reopen of a closed task, with its reason ("" for none) and the closing it undid
const ReopenSchema = z.object({ seq: Int1, at: Time, text: text(0, 10_000), was: ClosedSchema, press: Pressed });
export type BoardReopen = z.infer<typeof ReopenSchema>;

/** The set's version from which the door takes a reopen and a reader gives a task's `updatedAt` and `reopens`. */
export const SET_REOPENS = 6;

/**
 * Whether a read whose answer carried `set` (absent: a reader older than the set's version 6) is of a command that
 * takes a reopen and keeps a task's `updatedAt` and `reopens`. Nothing else decides it (W10, W18).
 */
export const setTakesReopen = (set: number | undefined): boolean => set !== undefined && set >= SET_REOPENS;

/** What was sent for an outcome and what sminos answered then: a report of the sending, never of a reading. */
export const BoardSendSchema = nullable(
  z.discriminatedUnion('state', [
    z.object({ state: z.literal('due'), since: Time, seq: Int1.optional() }), // `seq` from the set's version 4: the sending's identity
    z.object({ state: z.literal('sent'), how: z.enum(['tell', 'notice']), at: Time, session: Uuid, agent: nullable(z.string()), liveOnly: z.boolean(), project: nullable(z.string()), answer: z.string() }),
    z.object({ state: z.literal('none'), at: Time, why: z.enum(['not-addressable', 'no-writer', 'log-refused']) }),
  ]),
);
export type BoardSend = z.infer<typeof BoardSendSchema>;

/**
 * The set's version 10: what became of the notice sent for an outcome, as the reader judged it at its read (B10's §53):
 * its state, the time sminos's receipt or the sending's own push gives (null for one still owed or no longer owed with
 * nothing kept), and sminos's own word for the settlement (`sent?` and `woken?` among them; null where none is kept).
 */
// its time one the calendar and the clock have, since the line formats it (a shape alone lets `2026-13-01T…` through to a NaN)
export const BoardDeliverySchema = z.object({ state: z.enum(['delivered', 'woken', 'owed', 'not-delivered', 'unknown']), at: nullable(Time.refine(isStoreTime, 'a time the calendar and the clock have')), answer: nullable(z.string()) });
export type BoardDelivery = z.infer<typeof BoardDeliverySchema>;
// An outcome's `delivery` (the set's version 10): the reader's judgment, or null; one that does not read is read as absent
const OutcomeDelivery = z.preprocess((value) => (value === undefined || value === null || BoardDeliverySchema.safeParse(value).success ? value : undefined), nullable(BoardDeliverySchema).optional());

const OutcomeSchema = z.object({
  key: OutcomeKey,
  seq: Int1,
  kind: z.enum(['done', 'declined', 'comment']),
  at: Time,
  revision: Int1,
  text: text(0, 10_000),
  wake: z.boolean(),
  shown: nullable(z.object({ at: Time, session: Uuid })),
  retold: nullable(Time).optional(), // the set's version 4: when a deliverer's `tell` reopened the sending; null while unset
  send: BoardSendSchema,
  endedLine: nullable(Time),
  form: Int1.optional(), // the set's version 6: the notice's form its telling takes (1 where the store has none)
  files: ActFiles.optional(), // the set's version 7: the files the human attached to the act
  deferred: OutcomeDeferred, // the set's version 8: a deferral's day; dropped by the service from a read under 8 (L14)
  by: OutcomeBy, // the set's version 9: who made another session's done or reopen; null for the human's and where it does not read
  delivery: OutcomeDelivery, // the set's version 10: what became of the notice sent for it, judged at the read; absent where it does not read
  press: Pressed, // the set's version 12: when the act was pressed; null where it was applied as it was made
});
export type BoardOutcome = z.infer<typeof OutcomeSchema>;

/** The session a task's outcomes go to now, as the reader computed it at its read. */
export const BoardTargetSchema = z.object({
  session: Uuid,
  thread: nullable(Uuid),
  project: nullable(z.string()),
  project_name: nullable(z.string()).optional(),
  state: z.enum(['running', 'stopped', 'ended', 'gone', 'unknown']),
  runner: z.enum(['terminal', 'maws']),
  wake: nullable(z.enum(['woken', 'held'])),
  why: z.string(),
  via: z.enum(['self', 'cleared']),
});
export type BoardTarget = z.infer<typeof BoardTargetSchema>;

/** A task as stored (B1's §1), with the reader's `target` and `updated` beside it. */
export const BoardTaskSchema = z.object({
  id: TaskId,
  revision: Int1,
  state: TaskState,
  class: z.enum(['blocking', 'needed', 'optional']),
  title: text(1, 200),
  body: text(0, 20_000),
  due: nullable(z.string().regex(DATE)),
  tags: z.array(z.string().regex(TAG)).max(8),
  project: nullable(z.string()),
  project_name: nullable(z.string()).optional(),
  askers: z.array(AskerSchema).min(1),
  born: Int1,
  createdAt: Time,
  agentSeq: Int1,
  seenSeq: Int0,
  comments: z.array(CommentSchema),
  closed: nullable(ClosedSchema),
  acts: Int0,
  outcomes: z.array(OutcomeSchema),
  target: BoardTargetSchema,
  updated: z.boolean(),
  updatedAt: Time.optional(), // the set's version 6: when the task last changed; read only under setTakesReopen
  reopens: z.array(ReopenSchema).optional(), // the set's version 6: the human's reopens, oldest first; likewise
  files: TaskFiles.optional(), // the set's version 7: the task's files; read only under readTakesFiles
  deferred: nullable(BoardDeferralSchema).optional(), // the set's version 8: the deferral that stands; the service drops it from a read under 8 (L14)
  closings: Closings.optional(), // the set's version 9: the closings that made no outcome, oldest first; an entry that does not read left out (L35)
  links: Links, // the set's version 11: the body's linked copies; an entry that does not read left out (N20); read only under readTakesLinks (N17)
});
export type BoardTask = z.infer<typeof BoardTaskSchema>;

/** Whether a task is deferred (B8's L17): its `deferred` is there and not null, which the service's rule makes safe to test. */
export const isDeferred = (task: Pick<BoardTask, 'deferred'>): boolean => task.deferred !== undefined && task.deferred !== null;

/**
 * What a `defer` or an `undefer` pressed on a card drawn from `task` names as the deferral it showed: that deferral's
 * outcome's key, or null for none (the set's version 12).
 */
export const deferralShown = (task: Pick<BoardTask, 'deferred'>): string | null => task.deferred?.outcome ?? null;

/** `sminos task list --json`, and `list --closed --json`. */
export const BoardSnapshotSchema = z.object({ v: z.literal(1), seq: Int0, tasks: z.array(BoardTaskSchema), set: Int1.optional() });
export type BoardSnapshot = z.infer<typeof BoardSnapshotSchema>;

/** `sminos task show <id> --json`. */
export const BoardShownSchema = z.object({ v: z.literal(1), seq: Int0, task: BoardTaskSchema, set: Int1.optional() });
export type BoardShown = z.infer<typeof BoardShownSchema>;

/**
 * `sminos task waiting --json`: every outcome no start has shown, and from the set's version 5 every shown one still owed
 * a telling. B3 reads it; nothing of B2 does.
 */
export const BoardWaitingSchema = z.object({
  v: z.literal(1),
  seq: Int0,
  // From the set's version 5 a row is also a shown outcome still owed a telling (its `wake` true, `retold` null, `send`
  // null or `none`), told apart from an unshown one by its `shown`.
  waiting: z.array(
    z.object({
      key: OutcomeKey,
      task: TaskId,
      state: TaskState,
      kind: z.enum(['done', 'declined', 'comment']),
      seq: Int1,
      at: Time,
      wake: z.boolean(),
      shown: nullable(z.object({ at: Time, session: Uuid })).optional(),
      send: BoardSendSchema,
      retold: nullable(Time).optional(),
      target: BoardTargetSchema,
      form: Int1.optional(), // the set's version 6
      deferred: OutcomeDeferred, // the set's version 8
      by: OutcomeBy, // the set's version 9
      press: Pressed, // the set's version 12
    }),
  ),
  set: Int1.optional(), // the set's version 6
});
export type BoardWaiting = z.infer<typeof BoardWaitingSchema>;

// A line's text: well formed (no lone surrogate, which the door refuses and JSON.stringify would write back as an
// escape) and at most the pin's length, in code points.
const actText = (min: number) => text(min, 10_000).refine((value) => !hasLoneSurrogate(value), 'a lone surrogate');
const Wake = nullable(z.boolean());
const head = { v: z.literal(1), key: Uuid, task: TaskId };
// The set's version 7: what a line names of each file it carries, a staged file's id and the name the human's act gives
// it, one to eight, the names distinct; absent where there is none, so a line with none is the line it was before
const LineFiles = z
  .array(z.strictObject({ id: FileId, name: FileName }))
  .min(1)
  .max(8)
  .refine((files) => new Set(files.map((file) => file.name)).size === files.length, 'distinct names')
  .optional();

// The set's version 12: the deferral a line was drawn over; absent, the line is judged as before that version
const LineDeferral = nullable(OutcomeKey).optional();

/**
 * One line of the door a surface may send: the pin's act-line, closed, with its `shown` and `tell` members left out,
 * since each is a deliverer's (a `shown` says it told a session of an outcome, a `tell` that it brought the target up
 * and asks the door to send again) and a surface that draws the board is no deliverer (P10); and with no `press`, which is
 * the machine's to give (above).
 */
export const BoardActLineSchema = z.discriminatedUnion('act', [
  z.strictObject({ ...head, act: z.literal('done'), revision: Int1, text: actText(0), wake: Wake, files: LineFiles }),
  z.strictObject({ ...head, act: z.literal('decline'), revision: Int1, text: actText(1), wake: Wake, files: LineFiles }),
  // a comment says something, or carries a file (the set's version 7, Y13)
  z.strictObject({ ...head, act: z.literal('comment'), text: actText(0), wake: Wake, files: LineFiles }).refine((line) => line.text !== '' || line.files !== undefined, 'a comment says something or carries a file'),
  z.strictObject({ ...head, act: z.literal('seen'), seq: Int0 }),
  // The set's version 6 (W11): the human's reopen of a closed task, naming the revision its card showed, with a reason
  // that may be empty and no `wake`, there being nobody to wake. A door older than 6 refuses the whole call that holds one.
  z.strictObject({ ...head, act: z.literal('reopen'), revision: Int1, text: actText(0) }),
  // The set's version 8 (§38): the human's deferral, naming the revision the card showed, with a note that may be empty,
  // the day it returns (a day the calendar has, or null for no date) and the wake choice; and the undefer, naming the
  // task alone. Whether the day is still to come is the door's verdict, never the line's. A door older than 8 refuses the
  // whole call that holds either. From version 12 each may name the deferral the card showed (`deferralShown`), null for
  // none; a door older than 12 refuses the whole call that holds one that does.
  z.strictObject({ ...head, act: z.literal('defer'), revision: Int1, text: actText(0), until: nullable(Day.refine(isCalendarDay, 'a day the calendar has')), wake: Wake, deferral: LineDeferral }),
  z.strictObject({ ...head, act: z.literal('undefer'), deferral: LineDeferral }),
  // The set's version 9 (§43): the human's dismissal, closing an open task as done with nobody told, naming the revision
  // the card showed, with a note that may be empty, and no wake and no files. A door older than 9 refuses the whole call
  // that holds one.
  z.strictObject({ ...head, act: z.literal('dismiss'), revision: Int1, text: actText(0) }),
]);
export type BoardActLine = z.infer<typeof BoardActLineSchema>;

/** The door takes at most this many outcome keys in one `tell` line (the pin's act-line). */
export const TELL_KEYS_MAX = 1_000;

/**
 * A deliverer's `tell` (the set's version 4; B3's §20): the line MAWS's waker sends, after bringing the target up or
 * finding it running, asking the door to send the board's notice for outcomes of one task it sent nothing for. The
 * pin's act-line's `tell` member, closed. It stands beside BoardActLineSchema, which goes on leaving it out: a surface
 * sends none.
 */
export const BoardTellLineSchema = z.strictObject({ v: z.literal(1), key: Uuid, act: z.literal('tell'), task: TaskId, session: Uuid, keys: z.array(OutcomeKey).min(1).max(TELL_KEYS_MAX) });
export type BoardTellLine = z.infer<typeof BoardTellLineSchema>;

const where = { task: TaskId, revision: Int1, state: TaskState };
/** One verdict the door prints: what the door decided, which does not change. */
export const BoardVerdictSchema = z.union([
  z.object({ v: z.literal(1), key: Uuid, act: z.enum(['done', 'decline', 'comment']), verdict: z.literal('applied'), ...where, outcome: OutcomeKey, told: z.enum(['now', 'wake', 'next-start', 'ended', 'maws']) }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('seen'), verdict: z.literal('applied'), ...where }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('shown'), verdict: z.literal('applied'), ...where, keys: z.array(OutcomeKey) }),
  z.object({ v: z.literal(1), key: Uuid, act: z.enum(['done', 'decline']), verdict: z.literal('stale'), ...where }),
  z.object({ v: z.literal(1), key: Uuid, act: z.enum(['done', 'decline', 'comment']), verdict: z.literal('closed'), ...where }),
  // A deliverer's `tell` (the set's version 4): the keys it reopened, or why it reopened none. A surface sends none.
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('tell'), verdict: z.literal('applied'), ...where, told: z.literal('now'), keys: z.array(OutcomeKey) }),
  z.object({ v: z.literal(1), key: Uuid, act: z.enum(['done', 'decline', 'comment', 'seen', 'shown', 'tell']), verdict: z.literal('unknown'), task: TaskId }),
  z.object({ v: z.literal(1), key: Uuid, act: z.enum(['done', 'decline', 'comment', 'seen', 'shown', 'tell']), verdict: z.literal('refused'), reason: z.enum(['key-reused']) }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('tell'), verdict: z.literal('refused'), reason: z.enum(['not-target', 'not-running', 'not-addressable']) }),
]);
export type BoardVerdict = z.infer<typeof BoardVerdictSchema>;

/**
 * The door's verdict on a reopen (the set's version 6, §23): applied and `open` (it was open already) with the task's
 * revision and its state, open; `stale` (reopened and closed again since the card was read) with its revision and closed
 * state; `unknown`; refused, `too-many-open` or `key-reused`. It stands apart from BoardVerdictSchema, whose members it
 * would change, since the wire takes a changed union for a break (W12): it rides `reopened`, beside the verdicts.
 */
export const BoardReopenVerdictSchema = z.union([
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('reopen'), verdict: z.enum(['applied', 'open']), task: TaskId, revision: Int1, state: z.literal('open') }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('reopen'), verdict: z.literal('stale'), task: TaskId, revision: Int1, state: z.enum(['done', 'declined', 'withdrawn']) }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('reopen'), verdict: z.literal('unknown'), task: TaskId }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('reopen'), verdict: z.literal('refused'), reason: z.enum(['too-many-open', 'key-reused']) }),
]);
export type BoardReopenVerdict = z.infer<typeof BoardReopenVerdictSchema>;

/**
 * The door's verdicts on a `defer` and an `undefer` (the set's version 8, §38). A defer applied makes an outcome and says
 * how its asker is told; `stale` names an open task at another revision; `until-past` refuses a day that has come. An
 * undefer applied, or `open` (no deferral stood), names the open task. Either is `closed` on a closed task, `unknown`
 * for no such task, and `key-reused`. They stand apart from BoardVerdictSchema, as a reopen's do, since a changed member
 * of that union would break the wire (L15): they ride `deferred`, beside the verdicts.
 */
export const BoardDeferVerdictSchema = z.union([
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('defer'), verdict: z.literal('applied'), task: TaskId, revision: Int1, state: z.literal('open'), outcome: OutcomeKey, told: z.enum(['now', 'wake', 'next-start', 'ended', 'maws']) }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('defer'), verdict: z.literal('stale'), task: TaskId, revision: Int1, state: z.literal('open') }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('undefer'), verdict: z.enum(['applied', 'open']), task: TaskId, revision: Int1, state: z.literal('open') }),
  z.object({ v: z.literal(1), key: Uuid, act: z.enum(['defer', 'undefer']), verdict: z.literal('closed'), task: TaskId, revision: Int1, state: z.enum(['done', 'declined', 'withdrawn']) }),
  z.object({ v: z.literal(1), key: Uuid, act: z.enum(['defer', 'undefer']), verdict: z.literal('unknown'), task: TaskId }),
  z.object({ v: z.literal(1), key: Uuid, act: z.enum(['defer', 'undefer']), verdict: z.literal('refused'), reason: z.literal('key-reused') }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('defer'), verdict: z.literal('refused'), reason: z.literal('until-past') }),
]);
export type BoardDeferVerdict = z.infer<typeof BoardDeferVerdictSchema>;

/**
 * The door's `stale` on an `undefer` (the set's version 12): the deferral that stands is not the one the line named. It
 * stands apart from BoardDeferVerdictSchema, whose union it would change, which the wire takes for a break (L15): it rides
 * `undeferStale`, beside the verdicts. Only a line that names a deferral is answered so, and only a surface that knows
 * this verdict writes one.
 */
export const BoardUndeferStaleSchema = z.object({ v: z.literal(1), key: Uuid, act: z.literal('undefer'), verdict: z.literal('stale'), task: TaskId, revision: Int1, state: z.literal('open') });
export type BoardUndeferStale = z.infer<typeof BoardUndeferStaleSchema>;

/**
 * The door's verdicts on a `dismiss` (the set's version 9, §43): applied, the task `done` at its revision, with no outcome
 * and nobody told; `stale` names an open task at another revision; `closed` a closed one; `unknown`; and `key-reused`. They
 * stand apart from BoardVerdictSchema, as a reopen's and a defer's do, since a changed member of that union would break the
 * wire (L36): they ride `dismissed`, beside the verdicts.
 */
export const BoardDismissVerdictSchema = z.union([
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('dismiss'), verdict: z.literal('applied'), task: TaskId, revision: Int1, state: z.literal('done') }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('dismiss'), verdict: z.literal('stale'), task: TaskId, revision: Int1, state: z.literal('open') }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('dismiss'), verdict: z.literal('closed'), task: TaskId, revision: Int1, state: z.enum(['done', 'declined', 'withdrawn']) }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('dismiss'), verdict: z.literal('unknown'), task: TaskId }),
  z.object({ v: z.literal(1), key: Uuid, act: z.literal('dismiss'), verdict: z.literal('refused'), reason: z.literal('key-reused') }),
]);
export type BoardDismissVerdict = z.infer<typeof BoardDismissVerdictSchema>;

/**
 * The door's refusal of a line that names a file the store does not hold (the set's version 7, Y12), kept by its key. It
 * stands apart from BoardVerdictSchema as a reopen's verdict does, since a changed member of that union would break the
 * wire (Y21): a line answered so is named by its key in `fileMissing`, beside the verdicts.
 */
export const BoardFileMissingSchema = z.object({ v: z.literal(1), key: Uuid, act: z.enum(['done', 'decline', 'comment']), verdict: z.literal('refused'), reason: z.literal('file-missing') });
export type BoardFileMissing = z.infer<typeof BoardFileMissingSchema>;

/** What `sminos task stage` prints (the set's version 7, `schema/stage.schema.json`): the file copied into the store. */
export const BoardStagedSchema = z.object({ v: z.literal(1), set: Int1, file: z.object({ id: FileId, kind: z.enum(ATTACHED_KINDS), bytes: Int0 }) });
export type BoardStaged = z.infer<typeof BoardStagedSchema>;

/** Why the board could not be read: no sminos, one that cannot run, one older than the board, a store or an answer that cannot be read, or no answer. */
export const BoardUnreadableSchema = z.enum(['not-installed', 'not-runnable', 'old-sminos', 'unreadable', 'failed']);
export type BoardUnreadable = z.infer<typeof BoardUnreadableSchema>;

/** `sminos task waiting --json` as the service answers it to the waker (B3's §20), or why it could not be read. */
export type WaitingRead = { ok: true; waiting: BoardWaiting } | { ok: false; why: BoardUnreadable; detail: string };

// `detail` and `message` are one sentence a card can show, and hold no path.
const cannot = { ok: z.literal(false), why: BoardUnreadableSchema, detail: z.string() };

// B7's Y23: the service that answered reads and stages files; absent from a service of before B7
const takesFiles = z.literal(true).optional();
// B8's L16: the service that answered judges and sends deferrals; absent from a service of before B8
const takesDefers = z.literal(true).optional();
// B8's L36: the service that answered sends dismissals; absent from a service of before B8's M5
const takesDismisses = z.literal(true).optional();
// B9's N17: the service that answered hands on a task's and a comment's linked copies and reads their bytes; absent from a
// service of before B9
const takesLinks = z.literal(true).optional();
// H8's T7: the service that answered hands on a `defer` and an `undefer` that name their deferral, and reads the verdict
// one may bring; absent from a service of before it
const namesDeferral = z.literal(true).optional();

/**
 * The board, or why it cannot be read. `wakesMaws`: MAWS on this machine starts a MAWS-run session an act asked to
 * wake (P12); absent in everything B2 builds, and read as no. B3's service fills it. `files` (B7): the service reads and
 * stages files. `defers` (B8): the service hands on a task's deferral only from a reader that judged it, and sends a
 * `defer` and an `undefer`. `dismisses` (B8's M5): the service sends a `dismiss`. `links` (B9): the service hands on
 * linked copies and reads their bytes (`taskBoard.linked`). `namesDeferral` (H8): the service takes a line that names the
 * deferral it was drawn over.
 */
export const BoardReadSchema = z.union([z.object({ ok: z.literal(true), board: BoardSnapshotSchema, wakesMaws: z.boolean().optional(), files: takesFiles, defers: takesDefers, dismisses: takesDismisses, links: takesLinks, namesDeferral }), z.object(cannot)]);
export type BoardRead = z.infer<typeof BoardReadSchema>;

/**
 * Whether a board read is drawn with its deferred tasks apart, under Later (B8's L16, K43): it was answered, by a service
 * that said it judges deferrals (`defers`), over a reader of the set's version 8 or more. It is the read's own word, kept
 * whatever the connection has become since, so a lost connection hides no task; whether a deferral can be sent is the
 * connection's (`takesDeferOf`).
 */
export const showsLater = (read: BoardRead | null): boolean => read !== null && read.ok && read.defers === true && setTakesDefer(read.board.set);

/** One task, none (the store holds no such task), or why it cannot be read. */
export const TaskReadSchema = z.union([z.object({ ok: z.literal(true), seq: Int0, task: BoardTaskSchema, set: Int1.optional(), files: takesFiles, defers: takesDefers, dismisses: takesDismisses, links: takesLinks, namesDeferral }), z.object({ ok: z.literal(true), task: z.null() }), z.object(cannot)]);
export type TaskRead = z.infer<typeof TaskReadSchema>;

/**
 * What became of a call of the door: a verdict for each line, or why none was given. A reopen's verdict is in `reopened`
 * and every other in `verdicts`, each list in its lines' order; `reopened` is absent where the call held no reopen (W12).
 * B7's Y21: the keys of the lines the door refused `file-missing` are in `fileMissing`, in their lines' order, and absent
 * where none was. B8's L15: a `defer`'s and an `undefer`'s verdicts are in `deferred`, in their lines' order, absent where
 * the call held neither. B8's L36: a `dismiss`'s verdicts are in `dismissed`, in their lines' order, absent where the
 * call held none. H8's T7: an `undefer`'s `stale` is in `undeferStale`, apart from `deferred`, absent where none was.
 */
export const BoardActResultSchema = z.union([
  z.object({ ok: z.literal(true), verdicts: z.array(BoardVerdictSchema), reopened: z.array(BoardReopenVerdictSchema).optional(), fileMissing: z.array(Uuid).optional(), deferred: z.array(BoardDeferVerdictSchema).optional(), dismissed: z.array(BoardDismissVerdictSchema).optional(), undeferStale: z.array(BoardUndeferStaleSchema).optional() }),
  z.object({ ok: z.literal(false), why: z.enum(['refused', 'busy', 'failed', 'not-installed', 'not-runnable', 'old-sminos']), message: z.string() }),
]);
export type BoardActResult = z.infer<typeof BoardActResultSchema>;
// B3's M4 (§20): what the waker's `tell` hears of one call. A verdict the door printed for a line is that line's own,
// whatever became of the call after it; a line with none (null) has an unknown result, sent again as the same bytes.
// `failure`, beside some verdicts: what the last sending answered that left the null lines unknown (a command that could
// not be started among them, which the waker asks the probe again for).
export type BoardTellResult = { ok: true; verdicts: (BoardVerdict | null)[]; failure?: Extract<BoardActResult, { ok: false }> } | Extract<BoardActResult, { ok: false }>;

// B7's §32: a page of a file's bytes, as the service read them through `sminos task file` and holds them, or why it has
// none. `kind` is read from the bytes and `bytes` is the file's whole size; `content` is the page, base64. `gone`: no such
// file, or bytes of no kind or past their kind's bound; `failed`: it could not be read now.
export const BoardFileReadSchema = z.union([
  z.object({ ok: z.literal(true), kind: z.enum(ATTACHED_KINDS), bytes: Int0, content: z.string() }),
  z.object({ ok: z.literal(false), why: z.enum(['gone', 'failed']) }),
]);
export type BoardFileRead = z.infer<typeof BoardFileReadSchema>;

// B9's §51: a page of a linked copy's bytes, as the service read them through `sminos task file` and holds them, or why
// it has none: as a file's page, but of any of the nine kinds, read from the bytes. `gone`: no such copy, or bytes past
// their kind's bound; `failed`: it could not be read now.
export const BoardLinkedReadSchema = z.union([
  z.object({ ok: z.literal(true), kind: z.enum(LINKED_KINDS), bytes: Int0, content: z.string() }),
  z.object({ ok: z.literal(false), why: z.enum(['gone', 'failed']) }),
]);
export type BoardLinkedRead = z.infer<typeof BoardLinkedReadSchema>;

/** Why a step of a staging was refused (§32): each with a sentence a card can show, holding no path. */
export const BoardStageRefusalSchema = z.object({ ok: z.literal(false), why: z.enum(['busy', 'gone', 'too-large', 'kind', 'full', 'old-sminos', 'failed']), message: z.string() });
export type BoardStageRefusal = z.infer<typeof BoardStageRefusalSchema>;

/**
 * B7's §32: what a step of a staging answers: a commit the file staged, a begin the upload's name, an append and a drop
 * nothing more; or why it was refused. The three answers are closed, so each takes only its own shape: a malformed `file`
 * or `upload` is no bare `{ ok: true }`.
 */
export const BoardStageSchema = z.union([
  z.strictObject({ ok: z.literal(true), file: z.strictObject(BoardStagedSchema.shape.file.shape) }),
  z.strictObject({ ok: z.literal(true), upload: z.string() }),
  z.strictObject({ ok: z.literal(true) }),
  BoardStageRefusalSchema,
]);
export type BoardStage = z.infer<typeof BoardStageSchema>;
