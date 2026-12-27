// X2 `triage.*` (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored state"): what the person did with
// each session last, kept in the index of the machine they sit at, whose process is its only writer. A session is named
// by `session`, a plain string the codec lifts nothing in: this machine's by its bare app id, another's by its address
// (`triageKey`), so an act on another machine's session needs no record of it here, and is never sent there.
import * as z from 'zod';
import { ProjectIdSchema } from '../../graph/ids';
import { CoversSchema, TriageSchema } from '../../triage/state';
import type { CommandSpec } from './common';

const SessionKeySchema = z.string().min(1).max(200).refine((key) => !key.startsWith('unbound:'));
const RevisionSchema = z.number().int().positive();

// `revision` counts the session's acts, whoever made them; `undoable`, whether the act before this one is kept to go back to.
export const TriageEntrySchema = TriageSchema.extend({ session: SessionKeySchema, revision: RevisionSchema, undoable: z.boolean() });
export type TriageEntry = z.infer<typeof TriageEntrySchema>;

// The terminal mod: `folder` is where it is copied to; `taken`, that something else is there; `missing`, that this build has none to copy.
export const TerminalModSchema = z.strictObject({ state: z.enum(['off', 'on', 'taken', 'missing']), folder: z.string() });
export type TerminalMod = z.infer<typeof TerminalModSchema>;

export const commands = {
  'triage.list': { input: z.void(), output: z.strictObject({ entries: z.array(TriageEntrySchema) }), owner: 'machine' },
  // `covers`: what the acting window showed of the session, which the act does not come back for. An act that already
  // holds changes nothing (`changed` false). `standing`: the revision the window sees still holding, or none.
  'triage.act': {
    input: z.strictObject({ session: SessionKeySchema, state: z.enum(['snoozed', 'completed', 'open']), until: z.iso.datetime().nullable(), covers: CoversSchema, standing: RevisionSchema.nullable().optional() }),
    output: z.strictObject({ entry: TriageEntrySchema, changed: z.boolean() }),
    owner: 'machine',
  },
  // Goes back to what stood before the act of `revision`, only while that is the session's last one; otherwise nothing
  // changes and `entry` says what holds now (null: nothing is kept of the session).
  'triage.undo': {
    input: z.strictObject({ session: SessionKeySchema, revision: RevisionSchema }),
    output: z.strictObject({ entry: TriageEntrySchema.nullable(), undone: z.boolean() }),
    owner: 'machine',
  },
  // A whole team at once (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acts"): one write, all of them or none.
  // `standing` as `triage.act`'s: one that holds already is left as it is, and is not among `entries`.
  'triage.completeAll': {
    input: z.strictObject({ sessions: z.array(z.strictObject({ session: SessionKeySchema, covers: CoversSchema, standing: RevisionSchema.nullable() })).min(1).max(1_000) }),
    output: z.strictObject({ entries: z.array(TriageEntrySchema) }),
    owner: 'machine',
  },
  // Takes that back, only while every one of these revisions is its session's last; otherwise nothing changes. `entries`: what holds now.
  'triage.undoAll': {
    input: z.strictObject({ acts: z.array(z.strictObject({ session: SessionKeySchema, revision: RevisionSchema })).min(1).max(1_000) }),
    output: z.strictObject({ entries: z.array(TriageEntrySchema), undone: z.boolean() }),
    owner: 'machine',
  },
  // The sessions an earlier build hid until their next turn (`sidebar.hidden`): each snoozed until the person wakes it,
  // where nothing is kept of it yet, and only the first time any window asks (`taken`).
  'triage.takeHidden': { input: z.strictObject({ sessions: z.array(SessionKeySchema).max(5_000) }), output: z.strictObject({ taken: z.boolean() }), owner: 'machine' },
  // Which of this machine's projects have lost their folder, read from the disk at each call. One that cannot be told (its
  // volume is not mounted, it may not be read) is not among them.
  'triage.folders': { input: z.void(), output: z.strictObject({ gone: z.array(ProjectIdSchema) }), owner: 'machine' },
  // /complete and /snooze in the person's own terminal sessions: whether the mod is in their Claude Code, and its switch.
  'triage.terminalMod': { input: z.void(), output: TerminalModSchema, owner: 'machine' },
  'triage.setTerminalMod': { input: z.strictObject({ on: z.boolean() }), output: TerminalModSchema, owner: 'machine' },
} as const satisfies Record<`triage.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'triage.changed': z.strictObject({ entry: TriageEntrySchema }),
} as const satisfies Record<`triage.${string}`, z.ZodType>;
