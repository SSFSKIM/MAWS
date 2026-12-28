// X2 `fleet.*` (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Contracts"). Three halves:
//
// - A window asks and main answers (owner `main`): the teams, channels and words of the sessions its person may see, one
//   snapshot with a revision, off the one listing Peers reads (src/main/peers); a line at sminos's channel door for one
//   session of this Mac; and "Where the work stands", written on a press.
// - A window asks and this machine's `mawsd` answers: where the person put sessions by hand, and what was written for them.
// - Main alone asks `mawsd`: the door itself, which proves the session again just before the line, and keeps what was written.
import * as z from 'zod';
import { AppSessionIdSchema } from '../../graph/ids';
import { ChannelOutcomeSchema, FleetReadSchema, SessionKeySchema, StandEntrySchema, StandSchema, WrittenSchema } from '../../teams/model';
import type { CommandSpec } from './common';

const EngineSessionSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const ChannelIdSchema = z.string().min(1).max(200);
const KeySchema = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/); // the press's own, kept across a retry
const LineSchema = z.strictObject({ op: z.enum(['join', 'leave']), channel: ChannelIdSchema, key: KeySchema });
const RevisionSchema = z.number().int().positive();

export const commands = {
  'fleet.read': { input: z.void(), output: FleetReadSchema, owner: 'main' }, // while the window watches; `known` false otherwise
  'fleet.watch': { input: z.strictObject({ on: z.boolean() }), output: z.void(), owner: 'main' }, // the window is shown, or no longer
  // `session`: the engine session the window drew the row with; the line is sent for no other, its successor included
  'fleet.channel': { input: z.strictObject({ appSessionId: AppSessionIdSchema, session: EngineSessionSchema, line: LineSchema }), output: ChannelOutcomeSchema, owner: 'main' },
  // What became of a line that was `passed`, by its key
  'fleet.fate': { input: z.strictObject({ appSessionId: AppSessionIdSchema, line: LineSchema }), output: ChannelOutcomeSchema, owner: 'main' },
  'fleet.write': {
    input: z.strictObject({ appSessionId: AppSessionIdSchema }),
    output: z.discriminatedUnion('ok', [z.strictObject({ ok: z.literal(true), written: WrittenSchema }), z.strictObject({ ok: z.literal(false), why: z.string().min(1).max(1_000) })]),
    owner: 'main',
  },

  // The stands there are, up to the revision `through`: one the asker knows by it or an earlier one, and that is not here, was taken away
  'fleet.kept': { input: z.void(), output: z.strictObject({ stands: z.array(StandEntrySchema), through: z.number().int().nonnegative(), written: z.array(WrittenSchema) }), owner: 'machine' },
  // `heir`: only where nothing was ever kept of it, for the session a hand-off made, which takes its predecessor's place over.
  // `from`: only while that is the session's last revision, else nothing changes and `entry` says what holds (null: nothing kept)
  'fleet.stand': {
    input: z.strictObject({ session: SessionKeySchema, stand: StandSchema.nullable(), from: RevisionSchema.optional(), heir: z.literal(true).optional() }),
    output: z.strictObject({ entry: StandEntrySchema.nullable(), changed: z.boolean() }),
    owner: 'machine',
  },

  // only main may send
  'fleet.press': { input: z.strictObject({ session: EngineSessionSchema, line: LineSchema }), output: ChannelOutcomeSchema, owner: 'machine' },
  'fleet.pressed': { input: z.strictObject({ line: LineSchema }), output: ChannelOutcomeSchema, owner: 'machine' },
  // The names of these channels, sminos having no list of them: each asked for alone; one that could not be read is left out
  'fleet.channels': { input: z.strictObject({ ids: z.array(ChannelIdSchema).max(500) }), output: z.strictObject({ channels: FleetReadSchema.shape.channels }), owner: 'machine' },
  'fleet.keep': { input: WrittenSchema, output: z.void(), owner: 'machine' },
} as const satisfies Record<`fleet.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'fleet.changed': z.strictObject({ revision: z.number().int().nonnegative(), reader: z.boolean() }), // to every window: `reader`, what its person may see could have shrunk
  'fleet.keptChanged': z.strictObject({ stand: StandEntrySchema.optional(), written: WrittenSchema.optional() }),
} as const satisfies Record<`fleet.${string}`, z.ZodType>;
