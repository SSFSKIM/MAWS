// X2 `engine.*`. C1 ships the ping and the host-state snapshot; C3 fills the rest of the namespace.
import * as z from 'zod';
// C3 start
import { RelayHealthSchema } from '../../engine/relay-health';
import { EngineSessionStatusSchema } from '../../engine/status';
// C3 end
// C10 start
import { ModelCatalogueSchema } from '../../sessions/models';
// C10 end
import { HostPingSchema, HostStateSchema, type CommandSpec } from './common';
// C12 start
import { AppSessionIdSchema, SessionIdSchema } from '../../graph/ids';
import { HardReasonSchema } from '../../engine/status';
// C12 end
// C11 start
import { AbsolutePathSchema } from './settings';
// C11 end
import { ObservedFactsAnswerSchema } from '../../engine/observed-facts'; // P2-A
import { RouteSchema } from '../../engine/route'; // P5 O7 M9
import { SHEET_OWED_MAX } from '../../maws/sheet-ring'; // the question sheet's C5, M4

// C3 start: the engine host level (C3 execution document, Interfaces "X2 — commands and events"): the binary, the
// relay, the process table and shutdown. Owner engine-host.
// W13 (charter D-1 as amended 2026-10-01): `path` is the real path the next launch spawns (the installed Claude Code
// unless Settings names a binary), `version` its `--version`, `testedVersion` the version MAWS was verified
// against (E11: its live sittings; the replay fixtures are this release or older; information, never a refusal); `ok` false only for a missing binary or one that prints no version.
export const BinaryInfoSchema = z.strictObject({
  path: z.string(), testedVersion: z.string(), version: z.string().nullable(), ok: z.boolean(), error: z.string().nullable(),
  // P2-C start (2026-10-09; additive, the P2-C document, Design §2 "The flag's availability"): whether the binary's bytes
  // carry `--system-prompt-snapshot <on|off>`, which its help does not list; main asks for "off" only when true. Optional
  // so an older host's answer still parses (absent reads as false).
  declaresSystemPromptSnapshot: z.boolean().optional(),
  // P2-C end
});
export type BinaryInfo = z.infer<typeof BinaryInfoSchema>;

const c3Commands = {
  'engine.binaryInfo': { input: z.void(), output: BinaryInfoSchema, owner: 'engine-host' }, // resolved per call; `--version` cached by file (W13)
  'engine.relayHealth': { input: z.strictObject({ force: z.boolean() }), output: RelayHealthSchema, owner: 'engine-host' },
  'engine.sessions': { input: z.void(), output: z.array(EngineSessionStatusSchema), owner: 'engine-host' },
  'engine.shutdown': { input: z.strictObject({ graceMs: z.number().int().nonnegative() }), output: z.strictObject({ stopped: z.number().int(), forced: z.number().int() }), owner: 'engine-host' }, // C5's quit path
} as const;

export const C3_ENGINE_COMMANDS = Object.keys(c3Commands) as (keyof typeof c3Commands)[];
export const C3_ENGINE_EVENTS: string[] = []; // the engine host's events are per session (`session.*`)
// C3 end

// C10 start: the model catalogue before any session exists (C10 execution document, X2 additions; Interfaces
// "Catalogue cache"). Owner engine-host: `refresh` asks the most recently launched ready session's `list_models`;
// `gateway` (debt wave 3, optional) names the route the caller will launch under, whose catalogue is answered; `cwd`
// (debt wave 5, optional, read only with `gateway`) the directory, whose settings may set a model environment of its own.
// `route` (P5 O7 M9, optional) is read before `gateway` (src/shared/engine/route.ts), which keeps the legacy route.
// The UX wave (obs 4): another machine's endpoint answers one with no route, and no refresh, with the catalogue of that
// machine's default route (the one a spawn there starts on), once its handshake lists ENGINE_MODELS_CAPABILITY.
export const ENGINE_MODELS_CAPABILITY = 'rl2.engine-models';
const c10Commands = {
  'engine.models': { input: z.strictObject({ refresh: z.boolean(), gateway: z.enum(['gateway', 'direct']).optional(), route: RouteSchema.optional(), cwd: AbsolutePathSchema.optional() }), output: ModelCatalogueSchema, owner: 'engine-host' },
} as const;
// C10 end
// C11 start: the host's binary configuration (C11 execution document, Interfaces "X2 additions"; C3's BinaryConfig in
// src/engine-host/launch.ts). Sent by main after the settings load, on every change of settings.engine and whenever the
// engine host is ready again; answers engine.binaryInfo's shape for the configured path. A live process keeps its binary.
// W13: the path only (null, the installed Claude Code); the expected version is gone, since no version refuses.
export const EngineBinaryConfigSchema = z.strictObject({ binaryPath: AbsolutePathSchema.nullable() });
export type EngineBinaryConfig = z.infer<typeof EngineBinaryConfigSchema>;
const c11Commands = {
  'engine.configure': { input: EngineBinaryConfigSchema, output: BinaryInfoSchema, owner: 'engine-host' },
} as const;
// C11 end

// C12 start: the memory budget (C12 execution document, Interfaces "X2 additions"; charter §4.4). Owner engine-host.
// `engine.policy.set` is pushed by main from settings (the budget in KiB and the stateful MCP servers by exact name) and
// evaluates at once; `engine.budget` answers the table's budget state, and the event of the same name carries it
// whenever any field but `sampledAt` changes and at every release (perf-under-load M10: `totalKiB` once it moved by 2% or
// more of the last published total). `overWithoutCandidate` is the host's two-sample
// flag (over budget with no candidate on two consecutive samples); the renderer never counts samples.
// W7 start: `enabled` is settings' `engine.memoryBudget.enabled` (charter §4.4 as amended 2026-10-01). Off, the host
// releases nothing and `over` and `overWithoutCandidate` read false, while it keeps sampling and the state keeps the
// totals; the limit still travels, so turning it on again needs nothing else. The state echoes the policy's `enabled`.
// W7 end
export const BudgetPolicyInputSchema = z.strictObject({ enabled: z.boolean() /* W7 */, limitKiB: z.number().int().positive(), statefulMcpServers: z.array(z.string()).max(64) });
export const BudgetStateSchema = z.strictObject({
  enabled: z.boolean(), // W7
  limitKiB: z.number().int(), totalKiB: z.number().int(), sampledAt: z.string().nullable(),
  over: z.boolean(), overWithoutCandidate: z.boolean(), candidates: z.number().int(), settling: z.number().int(),
  releasing: AppSessionIdSchema.nullable(),
  blocked: z.array(z.strictObject({ appSessionId: AppSessionIdSchema, reasons: z.array(HardReasonSchema) })),
  lastRelease: z.strictObject({ appSessionId: AppSessionIdSchema, at: z.string(), totalKiB: z.number().int() }).nullable(),
});
export type BudgetState = z.infer<typeof BudgetStateSchema>;
const c12Commands = {
  'engine.policy.set': { input: BudgetPolicyInputSchema, output: BudgetStateSchema, owner: 'engine-host' },
  'engine.budget': { input: z.void(), output: BudgetStateSchema, owner: 'engine-host' },
} as const;
// C12 end
// P2-A start (2026-10-09; X17, the P2 interface ledger §1): the observed facts of one session, owner engine-host and
// called by main only (`session.observedFacts` relays it); a deadline shape `bounded` (src/engine-host/ipc.ts)
const p2aCommands = {
  'engine.observedFacts': { input: z.strictObject({ appSessionId: AppSessionIdSchema }), output: ObservedFactsAnswerSchema.nullable(), owner: 'engine-host' },
} as const;
// P2-A end
// P5 O10 start (docs/doperpowers/plans/2026-10-27-p5-o10-endpoint.md, Decision Log: lane B's pending counts): every
// session's count of broker items that wait on an answer (`waitsOnAnswer`), sessions with none left out, never the items
// (src/engine-host/pending-counts.ts states the size bound; a card's items are `session.pendingItems`'s). The endpoint
// reads it at each link to the engine host as the whole set, so `notify`'s lane B counts are restated with no
// subscription and no per-session read. Owner engine-host; immediate; sent from `mawsd`, never a window.
const o10Commands = {
  'engine.pendingItems': {
    input: z.void(),
    output: z.strictObject({ sessions: z.array(z.strictObject({ appSessionId: AppSessionIdSchema, waiting: z.number().int().positive() })) }),
    owner: 'engine-host',
  },
} as const;
export const O10_ENGINE_COMMANDS = Object.keys(o10Commands) as (keyof typeof o10Commands)[];
// P5 O10 end
// Ticket 851, M2 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, R4-6): a prestart's hidden row by its engine
// session, told as it becomes hidden, is committed (adopted) or ends; a client's welcome (the connect burst) restates the
// hidden set, which `engine.prestarts` also answers. Internal: the endpoint's (M4), never a window.
export const PrestartHiddenSchema = z.strictObject({ appSessionId: AppSessionIdSchema, engineSessionId: SessionIdSchema.nullable() });
export const EnginePrestartSchema = z.strictObject({ appSessionId: AppSessionIdSchema, engineSessionId: SessionIdSchema.nullable(), state: z.enum(['hidden', 'committed', 'ended']) });
// The xhigh panel (scalpel-3, finding 5): `engine.relayHealth.cached`, the relay's last check while it is fresh, never a
// probe (null: none fresh), which the spine's prestart reads while its person types. Internal: the spine's.
const prestartCommands = {
  'engine.prestarts': { input: z.void(), output: z.strictObject({ hidden: z.array(PrestartHiddenSchema).max(1) }), owner: 'engine-host' },
  'engine.relayHealth.cached': { input: z.void(), output: RelayHealthSchema.nullable(), owner: 'engine-host' },
} as const;

// The question sheet's C5, M4 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §V): the table of what
// each session's sheet shows owed, the spine's teller's (src/services/sheet/owed.ts), told whole each time it changes
// and at each welcome, as `host.interest` is told: a level, replacing the last; a session it does not name owes
// nothing. `main`: the keys of the answers pending for the main conversation, which a ring is for; `rest`: the other
// answers a start would hand it. `held`: each named session whose keys, both lists together, are not empty and are all
// in its Stop's hold; `unknown`: each named session with keys whose hold could not be read (it may or may not hold them, so
// the teller spends nothing and tries again; never in `held`; optional, read as empty when absent). It asks nothing about a ring and starts nothing. Internal: the spine's, never a window's.
const SheetKeySchema = z.string().min(1).max(128);
export const SheetOwedSessionSchema = z.strictObject({ appSessionId: AppSessionIdSchema, main: z.array(SheetKeySchema).max(SHEET_OWED_MAX), rest: z.array(SheetKeySchema).max(SHEET_OWED_MAX) });
export type SheetOwedSession = z.infer<typeof SheetOwedSessionSchema>;
const sheetCommands = {
  'engine.sheetOwed': { input: z.strictObject({ sessions: z.array(SheetOwedSessionSchema).max(SHEET_OWED_MAX) }), output: z.strictObject({ held: z.array(AppSessionIdSchema), unknown: z.array(AppSessionIdSchema).optional() }), owner: 'engine-host' },
} as const;

export const commands = {
  'engine.ping': { input: z.void(), output: HostPingSchema, owner: 'engine-host' },
  // Snapshot command, answered by the supervisor in main so a crashed host still reports; same name as the event.
  'engine.hostState': { input: z.void(), output: HostStateSchema, owner: 'main' },
  ...c3Commands, // C3
  ...c10Commands, // C10
  ...c11Commands, // C11
  ...c12Commands, // C12
  ...p2aCommands, // P2-A
  ...o10Commands, // P5 O10
  ...prestartCommands, // ticket 851, M2
  ...sheetCommands, // the question sheet's C5, M4
} as const satisfies Record<`engine.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'engine.hostState': HostStateSchema,
  'engine.budget': BudgetStateSchema, // C12
  'engine.prestart': EnginePrestartSchema, // ticket 851, M2
} as const satisfies Record<`engine.${string}`, z.ZodType>;
