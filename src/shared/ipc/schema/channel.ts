// X2 `channel.*` (P5 O8 M7b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, Interfaces §O): the to-human
// entries this machine's sessions wrote, per org project, as the spine's journal keeps them (src/services/channel/). A
// project is sminos's project id (OX3's `smnsId`). Lane B's entries are read from the owner channel's event batches
// through the one extraction (`@shared/owner/to-human-items`); lane A's are sminos's sub-less RL10 host messages, which the
// endpoint hands in. `history` pages them newest first; `changed` carries each entry once, as it is recorded. Owned by the
// machine and main-only: main (the channel's machines, O8 M7b Task 3) and the endpoint (its view-filtered offer and feed,
// Task 2) read them, never a window. Additive on the wire (WIRE_MINOR 30).
import * as z from 'zod';
import { AppSessionIdSchema, SessionIdSchema } from '../../graph/ids';
import type { CommandSpec } from './common';

export const HISTORY_LIMIT_MAX = 200; // a page's bound, and its size when none is asked

// One entry. `id` is the journal's, a cursor for `history`'s `before`; `src` is the entry's origin, unique in the
// journal (lane A: the host event's `<project>/<writer>/<seq>`; lane B: `<project>/lane-b/<appSessionId>/<anchor>`; a
// sheet's question and its outcome, by either lane: `sheetSrc`), so a resend or a replay records nothing new. `at` is
// when it was said (a question asked, an answer given), normalized to ISO-8601 in UTC.
export const HostEntrySchema = z.strictObject({
  id: z.string().min(1),
  project: z.string().min(1),
  appSessionId: AppSessionIdSchema.nullable(), // lane B's session; null on lane A, whose sessions MAWS holds no record of
  engineSessionId: SessionIdSchema.nullable(),
  lane: z.enum(['A', 'B']),
  kind: z.enum(['message', 'question', 'answered']),
  text: z.string(),
  choices: z.array(z.string()).optional(), // a question's options, in order
  at: z.iso.datetime({ offset: true }),
  src: z.string().min(1),
});
export type HostEntry = z.infer<typeof HostEntrySchema>;
// The question sheet's C5 (F25, §Z): a sheet question's entry and its outcome's, whichever lane tells it first and
// whoever holds the session (lane B from the live call and the record, lane A from sminos's `sheet:<session>:<id>`):
// `<project>/sheet/<engine session>/<id>` and `…/answered`, the engine session the record's storage session (C8), each
// part URI-encoded as lane B's anchors are, so the journal's unique `src` keeps the first arrival of each.
export const sheetSrc = (project: string, engineSessionId: string, id: string, kind: 'question' | 'answered'): string =>
  [project, 'sheet', engineSessionId, id, ...(kind === 'answered' ? ['answered'] : [])].map(encodeURIComponent).join('/');

/** The parts of a `sheetSrc`, decoded; null for any other src. */
export function sheetOfSrc(src: string): { project: string; engineSessionId: string; id: string; kind: 'question' | 'answered' } | null {
  const parts = src.split('/');
  if (parts[1] !== 'sheet' || !(parts.length === 4 || (parts.length === 5 && parts[4] === 'answered'))) return null;
  try {
    const [project, , engineSessionId, id] = parts.map(decodeURIComponent);
    return { project: project!, engineSessionId: engineSessionId!, id: id!, kind: parts.length === 4 ? 'question' : 'answered' };
  } catch {
    return null; // not of the encoding sheetSrc writes
  }
}

// The question sheet's C7 (one wording): what became of a sheet question, as structure, on the entry of its outcome
// (`sheetSrc`'s `answered`) a lane hands the journal: an answer, whole while the record holds it pending (its picks and
// its text) or by the closed question's receipt (the record's own cut); a dismissal; a withdrawal; a removal with its
// sheet (lane A's alone: sminos's `closed`). The journal's boundary words it, the same for either lane, and keeps only
// the words (`sheetOutcomeWords`, src/services/channel/register.ts).
export const SheetOutcomeFactsSchema = z.union([
  z.strictObject({ how: z.literal('answered'), picks: z.array(z.string()), text: z.string() }),
  z.strictObject({ how: z.literal('answered'), receipt: z.string() }),
  z.strictObject({ how: z.enum(['dismissed', 'withdrawn', 'removed']) }),
]);
export type SheetOutcomeFacts = z.infer<typeof SheetOutcomeFactsSchema>;

// What a source hands the journal: everything but the journal's own id, and a sheet outcome's structure where the lane
// has it (never stored).
// `call` (the Messages page, docs/doperpowers/specs/2026-12-24-messages-page-design.md): the id of the tool call the entry
// was, by which an answer names its question. Kept in the journal's row for this machine's own page, and never on an entry.
export const NewHostEntrySchema = HostEntrySchema.omit({ id: true }).extend({ outcome: SheetOutcomeFactsSchema.optional(), call: z.string().min(1).max(200).optional() });
export type NewHostEntry = z.infer<typeof NewHostEntrySchema>;

export const commands = {
  // Newest first, at most `limit` (HISTORY_LIMIT_MAX when absent), from before the entry `before` names when it is given;
  // `more` when older entries remain. A `before` the journal no longer holds (pruned past the bounds) answers none.
  'channel.history': {
    input: z.strictObject({ project: z.string().min(1), before: z.string().min(1).optional(), limit: z.number().int().min(1).max(HISTORY_LIMIT_MAX).optional() }),
    output: z.strictObject({ entries: z.array(HostEntrySchema), more: z.boolean() }),
    owner: 'machine',
  },
} as const satisfies Record<`channel.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'channel.changed': z.strictObject({ project: z.string().min(1), entry: HostEntrySchema }),
} as const satisfies Record<`channel.${string}`, z.ZodType>;
