// X2 `sheet.*` (the question sheet's C3, M2; docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §D): the
// machine's question sheets as its spine's service reads and answers them (src/services/sheet/). Owned by `machine`,
// which the wire manifest carries, so a change here moves WIRE_MINOR.
//
// A session is named by the engine's session id in the form `sminos sheet` takes (`SheetSessionIdSchema`), never by
// MAWS's own `SessionIdSchema`, which takes any non-empty string: a record's directory is named by this value. What a
// record holds is parsed loosely (`@shared/sheet/model`, S5); what a window writes is closed. `sheet.put` stamps
// `by: 'maws'` on every line, and the service refuses a call of more than fifty lines, or a line `lineError` refuses,
// before any process starts, as `{ ok: false, why: 'refused' }` (so no count bound here: a refusal is an answer, not a
// malformed input). No remote caller reaches these in this child: each is graded by effect with a `no-rule` row
// (src/endpoint/by-effect.ts) until C6 reads what each does for one.
//
// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P2): what a remote
// caller reads in place of the model, `sheet.view` (a page of the view, `@shared/sheet/view`) and `sheet.lookup` (named
// keys' fates and questions' closings), and the endpoint's own read of the index, `sheet.session` (main-only, `internal`:
// which app session's record names an engine session now, and its spawner; it fails while the index is unavailable).
// The door's state is defined beside the view's page, which carries it, and re-exported here.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q2): the phone's cut of
// a view, `sheet.cards` (each pending outcome its receipt), and one reference's body where its question is open now,
// `sheet.cardsBody`, each main-only and `internal` (the endpoint asks them for a request it has already admitted); and
// `sheet.put`'s `bound`, what a phone's put says beside its lines (`@shared/sheet/bound`), which the machine side checks
// for the phone's class alone.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, §T7): a session
// named here may be a record's storage session, its keeper or a former keeper, and resolves to the one record; a model
// and a summary carry the record's keeper members where it holds them; `sheet.put`'s `judged`, read for a remote caller
// alone, is the keeper and generation the endpoint judged it on, and a put so judged may be answered `moved`. M4 (N21):
// every answer the endpoint hands a remote caller (`sheet.view`, `sheet.lookup`, `sheet.body`, `sheet.cards`,
// `sheet.cardsBody`) says the keeper and generation of the record as it was read for that answer, and `sheet.session`
// names the keeper of the record the session has a role on where that is another session, whose binding it answers.
//
// The question sheet's C9, Track V (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E1, E3, E4, §I2): a question
// carries its `videos` as they were sent (`@shared/sheet/model`); a video's bytes are `sheet.file`'s, in pages, never a
// body, and for a window of this machine alone: graded by effect with a `no-rule` row, offered by no row of the endpoint,
// and answered `gone` to a remote caller before anything is read.
//
// The question sheet's C11 (its §3, §8 "Previous questions"): a record's closed questions as its sheet lists them
// (`sheet.closed`), one as it stood when it closed (`sheet.closedQuestion`), and a text or an image that one captured
// (`sheet.closedBody`, whose question the caller names, so it is served only while that question's own file names it);
// for a window of this machine alone, as `sheet.file` is. An image pasted into its answer is an upload, `sheet.body`'s.
import * as z from 'zod';
import { ATTACHED_PAGE_BYTES } from '../../attached-files/kinds';
import { AppSessionIdSchema } from '../../graph/ids';
import {
  SheetBodyRequestSchema,
  SheetBodySchema,
  SheetFileReadSchema,
  SheetImageTypeSchema,
  SheetJudgedSchema,
  SheetKeptShape,
  SheetLineSchema,
  SheetWireModelSchema,
  SheetProvenanceSchema,
  SheetPutResultSchema,
  SheetSessionIdSchema,
  SheetSummarySchema,
} from '../../sheet/model';
import { DoorStateSchema, SheetLookupIdsSchema, SheetLookupKeysSchema, SheetLookupSchema, SheetViewPageSchema } from '../../sheet/view';
import { SHEET_BOUND_MAX, SheetBoundSchema } from '../../sheet/bound';
import { SheetClosedLineSchema, SheetClosedQuestionSchema } from '../../sheet/closed';
import { MoreSchema, SavePartSchema } from './files';
import type { CommandSpec } from './common';

export { DoorStateSchema, type DoorState } from '../../sheet/view';

/** An image a window pasted, as base64, for `uploads/` of a record. */
export const SheetUploadOutputSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), path: z.string() }),
  z.strictObject({ ok: z.literal(false), why: z.string() }),
]);
export type SheetUploadOutput = z.infer<typeof SheetUploadOutputSchema>;

export const SHEET_PICTURE_BYTES = 5 * 1024 ** 2;
const session = { session: SheetSessionIdSchema };

// C8 (M4): a body as a remote caller is answered it, with the keeper and generation of the record that gave it
const [textBody, imageBody, goneBody] = SheetBodySchema.options;
const SheetBodyAnswerSchema = z.discriminatedUnion('kind', [textBody.extend(SheetKeptShape), imageBody.extend(SheetKeptShape), goneBody.extend(SheetKeptShape)]);

export const commands = {
  'sheet.list': { input: z.strictObject({}), output: z.strictObject({ sessions: z.array(SheetSummarySchema), door: DoorStateSchema }), owner: 'machine' },
  'sheet.read': { input: z.strictObject(session), output: z.strictObject({ model: SheetWireModelSchema.nullable() /* H4: a reader of version 4's model less a dismissal's stale */, door: DoorStateSchema }), owner: 'machine' },
  'sheet.put': {
    input: z.strictObject({ ...session, lines: z.array(SheetLineSchema), bound: z.array(SheetBoundSchema).max(SHEET_BOUND_MAX).optional() /* C6.3 */, judged: SheetJudgedSchema.optional() /* C8 */ }),
    output: SheetPutResultSchema,
    owner: 'machine',
  },
  'sheet.picture': {
    input: z.strictObject({ ...session, ref: SheetBodyRequestSchema.options[0].shape.ref, offset: z.number().int().nonnegative() }),
    output: z.discriminatedUnion('ok', [
      z.strictObject({ ok: z.literal(true), bytes: z.number().int().positive(), offset: z.number().int().nonnegative(), mediaType: SheetImageTypeSchema, data: z.string(), ...SheetKeptShape }),
      z.strictObject({ ok: z.literal(false), ...SheetKeptShape }),
    ]),
    owner: 'machine',
  },
  'sheet.body': { input: z.strictObject({ ...session, of: SheetBodyRequestSchema }), output: SheetBodyAnswerSchema, owner: 'machine' },
  // Only the endpoint sends parts. It supplies the keeper it judged this part on, not one named by the sender.
  'sheet.uploadPart': {
    input: z.strictObject({ ...session, mediaType: SheetImageTypeSchema, part: SavePartSchema.extend({ bytes: z.number().int().positive().max(SHEET_PICTURE_BYTES) }), judged: SheetJudgedSchema.optional() }),
    output: z.union([MoreSchema, SheetUploadOutputSchema]),
    owner: 'machine',
  },
  'sheet.upload': { input: z.strictObject({ ...session, mediaType: SheetImageTypeSchema, data: z.string() }), output: SheetUploadOutputSchema, owner: 'machine' },
  // C9, Track V (E3, §I2): a page of a video's bytes, a window's of this machine alone (a remote caller is answered `gone`)
  'sheet.file': {
    input: z.strictObject({ ...session, video: SheetBodyRequestSchema.options[0].shape.ref, offset: z.number().int().min(0), length: z.number().int().min(1).max(ATTACHED_PAGE_BYTES) }),
    output: SheetFileReadSchema,
    owner: 'machine',
  },
  // C11: a record's previous questions, a window's of this machine alone (null: no record here, or no closing of that id)
  'sheet.closed': { input: z.strictObject(session), output: z.strictObject({ closed: z.array(SheetClosedLineSchema).nullable() }), owner: 'machine' },
  'sheet.closedQuestion': { input: z.strictObject({ ...session, id: SheetClosedLineSchema.shape.id }), output: z.strictObject({ question: SheetClosedQuestionSchema.nullable() }), owner: 'machine' },
  'sheet.closedBody': { input: z.strictObject({ ...session, id: SheetClosedLineSchema.shape.id, ref: SheetBodyRequestSchema.options[0].shape.ref }), output: SheetBodySchema, owner: 'machine' },
  // C6.1 (§P2): a page of the view (a page past the cut's end answers no items, with the cut and its count of pages)
  'sheet.view': { input: z.strictObject({ ...session, page: z.number().int().min(0).optional() }), output: SheetViewPageSchema.extend(SheetKeptShape), owner: 'machine' },
  'sheet.lookup': { input: z.strictObject({ ...session, keys: SheetLookupKeysSchema.optional(), ids: SheetLookupIdsSchema.optional() }), output: SheetLookupSchema.extend(SheetKeptShape), owner: 'machine' },
  'sheet.session': {
    // M4's fix round: `verify`, at an answer's hand-over: `verified`, the record's provenance as the disk holds it then
    // (null where it cannot be verified now)
    input: z.strictObject({ session: SheetSessionIdSchema.optional(), verify: z.literal(true).optional() }),
    output: z.strictObject({ placement: z.strictObject({ appSessionId: AppSessionIdSchema, launchedBy: z.strictObject({ member: z.string().min(1) }).optional() }).nullable(), keeper: SheetSessionIdSchema.optional() /* C8 */, verified: SheetProvenanceSchema.nullable().optional() }),
    owner: 'machine',
  },
  // C6.3 (§Q2): the phone's cut of a page, and whether the service holds the record as unreadable
  'sheet.cards': { input: z.strictObject({ ...session, page: z.number().int().min(0).optional() }), output: z.strictObject({ page: SheetViewPageSchema, unreadable: z.boolean(), fresh: z.boolean().optional(), ...SheetKeptShape }), owner: 'machine' },
  // C6.3 (V4): a reference's body only where its hash is a reference of a question open now
  'sheet.cardsBody': {
    input: z.strictObject({ ...session, ref: SheetBodyRequestSchema.options[0].shape.ref }),
    output: z.discriminatedUnion('allowed', [z.strictObject({ allowed: z.literal(false), ...SheetKeptShape }), z.strictObject({ allowed: z.literal(true), body: SheetBodySchema, ...SheetKeptShape })]),
    owner: 'machine',
  },
} as const satisfies Record<`sheet.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  // To every window of this machine: a record appeared, changed or went (null). Small on purpose (S7): a window reads a
  // model with `sheet.read` only for a session it shows.
  'sheet.changed': z.strictObject({ ...session, summary: SheetSummarySchema.nullable() }),
} as const satisfies Record<`sheet.${string}`, z.ZodType>;
