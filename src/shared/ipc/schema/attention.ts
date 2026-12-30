// X2 `attention.*` (charter §12 C1 *IPC registry composition*). Owner main: answered by C3's attention service in main
// (ruling 1 of the wave-2 ledger); C5 adds `attention.notified` and `attention.navigate` as its own block.
import * as z from 'zod';
// C3 start
import { SurfaceNotificationSchema } from '../../engine/surface'; // the mod client repair's U4
import { AttentionItemSchema } from '../../graph/attention';
import { SessionEventSchema } from '../../graph/events';
import { AppSessionIdSchema, RequestIdSchema } from '../../graph/ids';
// C3 end
import { AttentionIdSchema } from '../../graph/ids'; // C5
import type { CommandSpec } from './common';
import { LaneAAskedSchema } from './lane-a'; // RW10 G1

// C3 start: the Needs-you surface (C3 execution document, Interfaces "Broker" and "X2"): every session's merged items,
// one session's whole list on each change, and the originating request event of a broker item.
const AttentionLaunchesSchema = z.record(AttentionIdSchema, z.string());
const c3Commands = {
  'attention.list': { input: z.void(), output: z.array(AttentionItemSchema), owner: 'machine' }, // every session's pending and delivered items
  'attention.request': { input: z.strictObject({ appSessionId: AppSessionIdSchema, requestId: RequestIdSchema }), output: z.strictObject({ event: SessionEventSchema.nullable(), asked: LaneAAskedSchema.optional() }), owner: 'machine' }, // answered through session.pendingRequest; `asked` (RW10 G1): a terminal session's
} as const;
const c3Events = {
  // the session's whole merged list: replace. P5 O3-D (D13): `silent`, the ids among `items` the notifier must not announce
  // (persisted items the attention service restored at its start, and owner-channel items it was told are silent), so a
  // reader in another process (main's mirror) hears the restored marks in band; an emitter that restores nothing omits it.
  // RW10 X8: `launches`, of the items a terminal session's process raised, the launch it raised each under (absent for one
  // whose bridge names none): who may be sent such a request is judged on that launch (docs/protocol/whose-session.md).
  'attention.changed': z.strictObject({ appSessionId: AppSessionIdSchema, items: z.array(AttentionItemSchema), silent: z.array(AttentionIdSchema).optional(), launches: AttentionLaunchesSchema.optional() }),
} as const;
// C3 end

// C5 start: the notifier's events and the queued navigation (C5 execution document, Interfaces "X2 — attention.*"). Owner
// main.
// A notification click (or a menu item): the renderer opens the session.
export const AttentionNavigateSchema = z.strictObject({ appSessionId: AppSessionIdSchema, attentionId: AttentionIdSchema.nullable(), source: z.enum(['notification', 'menu']) });
export type AttentionNavigate = z.infer<typeof AttentionNavigateSchema>;
const c5Commands = {
  'attention.viewing': { input: z.strictObject({ appSessionId: AppSessionIdSchema.nullable() }), output: z.void(), owner: 'main' },
  // Snapshot in C1's pattern: the navigation main queued while no page could hear it, cleared on read. The renderer
  // subscribes to `attention.navigate` first, then calls this once; the call also tells main this page is listening.
  'attention.pendingNavigate': { input: z.void(), output: z.strictObject({ navigate: AttentionNavigateSchema.nullable() }), owner: 'main' },
} as const satisfies Record<`attention.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const c5Events = {
  // A notification was posted (or would have been: `fallback`, the unsigned-binary case); also what the smoke observes.
  'attention.notified': z.strictObject({ appSessionId: AppSessionIdSchema, attentionId: AttentionIdSchema.nullable(), delivery: z.enum(['os', 'fallback', 'in-app']), at: z.string(), error: z.string().optional(), mod: SurfaceNotificationSchema.optional() /* a mod's own notification, `attentionId` null */ }),
  'attention.navigate': AttentionNavigateSchema,
} as const satisfies Record<`attention.${string}`, z.ZodType>;
// C5 end

// E11 F2b (plan 2.4; owner decision 1): an error item seen in its opened session leaves Needs you (`seen`: confirmed,
// its notice still shown in the session) and Dismiss retires it (`dismissed`); either way the session keeps the fact
// ("Ended with an error") until its next human turn. Only error items are acknowledged; anything else is left as is.
const e11Commands = {
  'attention.acknowledge': { input: z.strictObject({ appSessionId: AppSessionIdSchema, attentionId: AttentionIdSchema, how: z.enum(['seen', 'dismissed']) }), output: z.void(), owner: 'machine' },
} as const satisfies Record<`attention.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P2): the endpoint's
// read for its attention feed, main-only: the items `attention.list` answers and, of them, the ids the service holds
// silent, so a device that subscribes after the first scan learns which were there all along.
const c61Commands = {
  'attention.snapshot': { input: z.strictObject({}), output: z.strictObject({ items: z.array(AttentionItemSchema), silent: z.array(AttentionIdSchema), launches: AttentionLaunchesSchema.optional() }), owner: 'machine' },
} as const satisfies Record<`attention.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

// perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52; taken from M14): what a page
// draws now, for the engine host's release of a quiet follow. `shown`: this machine's sessions it draws while it is not
// hidden, focused or not, the whole set, replacing the page's last, and ending with the page.
const m12Commands = {
  'attention.onScreen': { input: z.strictObject({ shown: z.array(AppSessionIdSchema).max(1_000) }), output: z.void(), owner: 'main' },
} as const satisfies Record<`attention.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

// Ticket 979: whether the asking page's native window is the focused one, which its document cannot tell while the in-app
// browser holds the keys. The snapshot, then each change, to that page alone (src/main/attention/window-focus.ts).
const WindowFocusSchema = z.strictObject({ focused: z.boolean() });
const windowFocusCommands = {
  'attention.windowFocus': { input: z.void(), output: WindowFocusSchema, owner: 'main' },
} as const satisfies Record<`attention.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
const windowFocusEvents = {
  'attention.windowFocusChanged': WindowFocusSchema,
  'attention.showAsked': z.strictObject({ appSessionId: AppSessionIdSchema }), // the Messages page's word to this machine's own app: bring its window forward on the session
} as const satisfies Record<`attention.${string}`, z.ZodType>;

export const commands = {
  ...c3Commands, // C3
  ...c5Commands, // C5
  ...e11Commands, // E11 F2b
  ...c61Commands, // the question sheet's C6.1
  ...m12Commands, // perf-under-load M12
  ...windowFocusCommands, // ticket 979
} as const satisfies Record<`attention.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  ...c3Events, // C3
  ...c5Events, // C5
  ...windowFocusEvents, // ticket 979
} as const satisfies Record<`attention.${string}`, z.ZodType>;
