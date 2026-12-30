// X2 `host.*` (P1 interface ledger §5; E10 execution document, Interfaces "X2 additions"): the supervisor. The engine
// host owns its own facts (`host.supervisorStatus`, command and event on every change) and the levers main pulls on it
// (`host.configure`, `host.stopAll`, `host.exitWhenIdle`; P5 O2 M2: `host.interest`), which only main may send: main's transport must know
// a stop it asked for from a crash. Main owns what the app shows (`host.status`, the last SupervisorStatus composed with
// main's own facts) and the two actions behind the Settings and Diagnostics rows and the banners (`host.restart`,
// `host.openLog`). The main-owned half never crosses the socket, so only the engine-host half is in the wire fingerprint.
import * as z from 'zod';
import { SPACE_WRITES } from '../names/spaces';
import { AppSessionIdSchema } from '../../graph/ids';
import { IpcErrorSchema } from '../errors';
import { HostStateSchema, JsonValueSchema, LaunchContextSchema, type CommandSpec } from './common';
import { DaemonStatusSchema } from './daemon'; // P5 O2 M7
import { MAX_IDLE_MINUTES } from './settings';

// The supervisor's idle time: settings' 1 to MAX_IDLE_MINUTES minutes, in ms, or null for never. Capped on the wire
// because past 2^31 - 1 ms Node clamps a timer to 1 ms, which would make both idle clocks fire at once and spin.
export const MAX_IDLE_EXIT_MS = MAX_IDLE_MINUTES * 60_000;
// perf-under-load M12: the wire minor whose readers know `host.interest`'s `shown` (src/shared/ipc/wire.ts)
export const INTEREST_SHOWN_MINOR = 77;
// perf-under-load M14: the wire minor whose readers know `host.interest`'s `attended` (src/shared/ipc/wire.ts)
export const INTEREST_ATTENDED_MINOR = 79;
const IdleExitMsSchema = z.number().int().positive().max(MAX_IDLE_EXIT_MS).nullable();

export const SupervisorStatusSchema = z.strictObject({
  mode: z.enum(['detached', 'utility']),
  pid: z.number().int(),
  startedAt: z.string(),
  buildId: z.string(), // the first 16 hex of the SHA-1 of the engine-host entry file
  protocol: z.number().int(), // the socket layer's SOCKET_PROTOCOL
  wire: z.string(), // the wire fingerprint
  liveSessions: z.number().int(), // rows whose process has not exited
  rows: z.number().int(), // rows in the process table, exited ones included
  idleExitMs: IdleExitMsSchema, // null: never
  idleExitAt: z.string().nullable(), // when the idle clock fires, while it runs
  exitWhenIdle: z.boolean(),
  socketPath: z.string().nullable(), // null in utility mode
  logPath: z.string().nullable(), // null in utility mode
  orphansKilled: z.number().int(), // engines of a dead predecessor this supervisor stopped at its start
  // P5 O2 M2 (additive): the idle release's role and idle time (a laptop's the idle exit's, null for never; a server's
  // 24 hours); optional for an older supervisor
  // O16 M5 (additive; docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, Interfaces §F): `gate`, the live rows by their
  // reap and observer: `armed`, rows whose observer holds the reap's fence; `observed`, rows whose observer is healthy;
  // `unhealthy`, rows held because the observer seen on them is silent or gone; `absent`, rows on which none was ever seen
  release: z.strictObject({
    role: z.enum(['laptop', 'server']), idleMs: z.number().int().positive().nullable(),
    gate: z.strictObject({ armed: z.number().int(), observed: z.number().int(), unhealthy: z.number().int(), absent: z.number().int() }).optional(),
  }).optional(),
  // P5 O16 (additive; docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, Interfaces §D): the session hosts of the live
  // rows (`hosts`), those a successor re-attached to and those it could not (`adopted`, `failed`, M3), the gate's socket
  // (M5: null while it is not served) and a handover under way (M3); `mawsd`'s `daemon.status` counts from it. Optional
  // for an older supervisor. P5 O16 M3b: `adopting`, true until the start's adoptions have ended (a detached host's), so
  // main counts the re-adopted sessions of a crash once they are known (the crash toast); optional for an older one.
  // P5 O16 M3c fix wave 2 (D63; additive, optional for an older one): `inFlight`, the MAWS tool calls the hosted rows hold
  // in flight through their answers' delivery (what a handover drains), and `tool`, the first one's name, so an update
  // waits for its first quiet report (inFlight 0) before it asks the handover, and says what it waits for; `detached`,
  // true once a handover's drain has settled and every row's detach has ended, which only a planned exit says
  holder: z.strictObject({
    hosts: z.number().int(), adopted: z.number().int(), failed: z.number().int(), gate: z.string().nullable(), handover: z.enum(['none', 'draining']), adopting: z.boolean().optional(),
    inFlight: z.number().int().nonnegative().optional(), tool: z.string().optional(), detached: z.boolean().optional(),
  }).optional(),
});
export type SupervisorStatus = z.infer<typeof SupervisorStatusSchema>;

// E11 §2.7: main's own build as electron.vite.config.ts stamps it (the package version, the commit, the build time),
// shown in Diagnostics apart from the supervisor; not the engine-host bundle's `appBuildId`.
export const MainBuildSchema = z.strictObject({ version: z.string(), commit: z.string(), builtAt: z.string() });
export type MainBuild = z.infer<typeof MainBuildSchema>;

// P5 O2 M7 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M7 "Status"): `transport` is `daemon` when the engine host
// is reached through the machine daemon, whose own `daemon.status` is `daemon` (null in the embedded shape, and until
// the daemon first answers); `daemonUnavailable` says why a launch whose setting asks for the daemon runs embedded (no
// unit installed for an unpackaged run, a unit the system refuses), null otherwise. On the daemon shape `matches` compares
// the engine host's build with the one the daemon would start (`daemon.build.engineHostBuildId`).
export const HostStatusSchema = z.strictObject({
  transport: z.enum(['utility', 'detached', 'daemon']),
  state: HostStateSchema.shape.state,
  supervisor: SupervisorStatusSchema.nullable(), // null while none is connected
  appBuildId: z.string(),
  appWire: z.string(),
  mainBuild: MainBuildSchema, // E11 §2.7: which main is answering
  matches: z.enum(['same', 'build', 'wire', 'protocol']).nullable(), // null while no supervisor is connected
  reason: z.enum(['incompatible', 'held_lock']).nullable(), // why `crashed`, when it is
  // while `incompatible`: the sessions the refusing supervisor said it runs (the banner's N); null otherwise
  waitingLiveSessions: z.number().int().nonnegative().nullable(),
  // the last unexpected exit this app run; code and signal only for a supervisor this run spawned
  // P5 O16 M3b: `adopted`, the sessions its successor re-adopted (the crash toast's count), when a session host held any
  lastExit: z.strictObject({ code: z.number().int().nullable(), signal: z.string().nullable(), at: z.string(), interrupted: z.number().int(), adopted: z.number().int().optional() }).nullable(),
  daemon: DaemonStatusSchema.nullable(), // P5 O2 M7
  daemonUnavailable: z.string().nullable(), // P5 O2 M7
  // P5 O3-A (docs/doperpowers/plans/2026-10-28-p5-o3-spine.md §2): why this run does not run the machine's services and
  // writes none of its files (another live process holds the profile's spine.lock, named by pid and build); null while
  // it holds the lock. Optional, so the status of a build before O3-A (another profile's, over O6's link) still reads.
  spineRefused: z.string().nullable().optional(),
  // P5 O16 M3c fix wave 2 (D63): an update of the engine host under way that waits for MAWS tool calls to finish (the
  // calls in flight and the first one's tool): the waiting phase, while the old build serves on, and a deferred handover;
  // from main's own transport on the embedded shape, from `mawsd`'s `daemon.engineHandover` on the daemon shape. Absent
  // when none waits.
  handover: z.strictObject({ inFlight: z.number().int().nonnegative(), tool: z.string().optional() }).optional(),
});
export type HostStatus = z.infer<typeof HostStatusSchema>;

// P5 O10 M7 (RL4; Interfaces §H): lane B's operation ledger, which the endpoint in `mawsd` reaches for a remote device's
// action. `host.op` claims the action's `opId` in `<profile>/supervisor/ops.jsonl`, rechecks its context (the launch and
// engine session it was sealed for) and an answer's request digest against the session now, runs the named engine-host
// command through the host's own handler table and keeps its result; a known id answers what the ledger holds and runs
// nothing. `host.opQuery` is RL4's query, which tombstones an absent id when asked, so `not-received` is said only once a
// late copy can no longer run. Neither is bridged to a window: only the endpoint sends them (`internal`).
export const OpIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/); // sminos's OP_ID_RE, as org-protocol's action has it
export const OpBindingShape = { member: z.string().min(1), device: z.string().min(1), fingerprint: z.string().min(1) };
export const OpRequestDigestSchema = z.strictObject({ session: z.string(), request: z.string(), tool: z.string(), input_sha256: z.string().regex(/^[0-9a-f]{64}$/) });
// P5 O7 M5a (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M5 "The `artifact` target rule", Interfaces §O):
// the artifact the endpoint resolved an artifact-targeted act to, `artifact:<id>`, or `artifact:` alone for the orphan
// form (`artifacts.create`, which names none yet). Kept beside the claim and answered by the ledger's query as the
// binding's `target` in place of a session id, so a query re-places the artifact through the endpoint's rule.
export const OpTargetSchema = z.string().regex(/^artifact:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?$/);
export const HostOpInputSchema = z.strictObject({
  opId: OpIdSchema,
  opCreated: z.string(),
  ...OpBindingShape,
  name: z.string().min(1),
  input: JsonValueSchema, // the action's args, which crossed the channel as JSON: never undefined, so no JSON copy drops it
  context: LaunchContextSchema,
  requestDigest: OpRequestDigestSchema.optional(),
});
// P5 O7 M5a (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M5 "Artifact writes are engine-host acts with no
// session"): an act on no session (an artifact write) under the same ledger: `host.op`'s claim with no `context` and no
// `requestDigest`, and the artifact the endpoint resolved as `target`. A command of its own, since OX1 classes a required
// property made optional (`host.op`'s `context`) as breaking; `host.opQuery` answers its ops as `host.op`'s.
// The commands `host.artifactOp` runs, and nothing else (fail closed): the artifact writes of the spec's §L M5a act row,
// each keyed by artifact and naming no session. The endpoint's offer rows with the `artifact` target and kind `act` are
// exactly these (test/endpoint/artifact-rows.test.ts holds the two together). A read is a call, never an act.
export const ARTIFACT_OP_COMMANDS = [
  ...SPACE_WRITES,
  'artifacts.update',
  'artifacts.delete',
  'artifacts.duplicate',
  'artifacts.saveVersion',
  'artifacts.nameVersion',
  'artifacts.restore',
  'artifacts.pruneVersions',
  'artifacts.acceptSuggestion',
  'artifacts.rejectSuggestion',
  'artifacts.uploadAsset',
  'artifacts.copyAsset',
  'artifacts.rereadDatasetFile',
  'artifacts.create',
  'artifacts.undelete', // UX wave U10b (docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §C.3)
] as const;
export const HostArtifactOpInputSchema = z.strictObject({
  opId: OpIdSchema,
  opCreated: z.string(),
  ...OpBindingShape,
  target: OpTargetSchema,
  name: z.string().min(1),
  input: JsonValueSchema, // may hold bytes in json-bytes' tagged form, which the ledger decodes for the run
});
// `result` is the command's own answer as the ledger keeps it: `{ok: true, value}` (no `value` for a command that answers
// nothing, as a JSON copy of an undefined one reads) or `{ok: false, error}`.
export const HostOpResultSchema = z.union([z.strictObject({ ok: z.literal(true), value: z.unknown().optional() }), z.strictObject({ ok: z.literal(false), error: IpcErrorSchema })]);
export const HostOpOutputSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('done'), result: HostOpResultSchema, ledger: z.string().optional() }),
  z.strictObject({ state: z.literal('refused'), reason: z.string(), ledger: z.string().optional() }), // `ledger` on any state: why the ledger is closed
  z.strictObject({ state: z.literal('in-progress'), ledger: z.string().optional() }), // RW6: with `ledger`, it ran and its result could not be kept
]);
export const HostOpQueryOutputSchema = z.strictObject({
  state: z.enum(['done', 'in-progress', 'not-received', 'expired', 'unavailable']),
  outcome: z.unknown().optional(),
  member: z.string().optional(),
  device: z.string().optional(),
  fingerprint: z.string().optional(),
  target: z.string().nullable().optional(), // the appSessionId the op acts on; P5 O7 M5a: a host.artifactOp's `artifact:` target
  name: z.string().optional(), // the command it ran
  ledger: z.string().optional(), // on any state: why the ledger is closed (op-ledger.ts's word)
  tombstoned: z.literal(true).optional(), // RW10 G2: on `not-received`, that it was said before: a copy is refused
  ledgerName: z.string().optional(), // RW6: on `not-received`, the name of the ledger that says it
});

const host = <I extends z.ZodType, O extends z.ZodType>(input: I, output: O) => ({ input, output, owner: 'engine-host' as const });
const main = <I extends z.ZodType, O extends z.ZodType>(input: I, output: O) => ({ input, output, owner: 'main' as const });

export const commands = {
  'host.supervisorStatus': host(z.void(), SupervisorStatusSchema),
  'host.configure': host(z.strictObject({ idleExitMs: IdleExitMsSchema }), z.void()), // main-only sender
  // the supervisor exits after answering; a utility host answers engine.shutdown's body and main forks a fresh one
  'host.stopAll': host(z.strictObject({ graceMs: z.number().int().nonnegative() }), z.strictObject({ stopped: z.number().int(), forced: z.number().int() })),
  'host.exitWhenIdle': host(z.strictObject({ armed: z.boolean() }), z.void()),
  // P5 O16 M3b (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3; D9): the drain armed, then the exit that leaves
  // every session host and its engine running for the successor; `detaching` once the drain has settled (within
  // `graceMs`, default 10 s: how long the caller waits, never how long a call may run), else `deferred` with the calls
  // still in flight (P5 O16 M3c fix wave 2: and the first one's tool), the exit following later. Main-only (`mawsd` sends it).
  'host.handover': host(z.strictObject({ graceMs: z.number().int().nonnegative().max(600_000).optional() }), z.discriminatedUnion('state', [z.strictObject({ state: z.literal('detaching') }), z.strictObject({ state: z.literal('deferred'), inFlight: z.number().int().nonnegative(), tool: z.string().optional() /* P5 O16 M3c fix wave 2 */ })])),
  // P5 O2 M2: the sessions the asking connection holds interest in (main's: open session tabs and on-screen sessions),
  // the full set, replacing its last; it ends with the connection. Main-only (a remote viewer's arrives through mawsd).
  // perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Interfaces §G, DL-52): `shown`, the
  // sessions some window or reader draws now, a subset of `sessions`; absent, all of `sessions` is shown (an older
  // client). Sent only to a peer of its minor (INTEREST_SHOWN_MINOR). perf-under-load M14 (Design §3): `attended`, those
  // shown where the person is looking (the focused window, a reader whose page is visible), a subset of `sessions`;
  // absent (an older client), its whole set holds its rows, as before; present, on a laptop only the attended ones do.
  // Sent only to a peer of its minor (INTEREST_ATTENDED_MINOR).
  'host.interest': host(z.strictObject({ sessions: z.array(AppSessionIdSchema).max(10_000), shown: z.array(AppSessionIdSchema).max(10_000).optional(), attended: z.array(AppSessionIdSchema).max(10_000).optional() }), z.void()),
  'host.op': host(HostOpInputSchema, HostOpOutputSchema), // P5 O10 M7: the endpoint's only
  'host.artifactOp': host(HostArtifactOpInputSchema, HostOpOutputSchema), // P5 O7 M5a: the endpoint's only
  'host.opQuery': host(z.strictObject({ opId: OpIdSchema, opCreated: z.string(), tombstoneIfAbsent: z.boolean() }), HostOpQueryOutputSchema), // P5 O10 M7
  // P5 O3-D (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §D; O3X5): whether an app is attached, told
  // by a client that listed the capability `host.attachment` (ATTACHMENT_CAPABILITY), which only `mawsd` does; the engine
  // host keys its app-bound gates on it for such a client (served from O3-D M3). Main-only.
  // P5 O5 M4 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, Interfaces §F): `render`, additive, that the client
  // answers render requests (every post-O5 `mawsd`, whatever its render runtime's state; absent reads false), so the
  // capture and export bridges send their requests with no app attached; read by an engine host whose welcome lists
  // `host.render`.
  'host.attachment': host(z.strictObject({ attached: z.boolean(), render: z.boolean().optional() }), z.void()),
  // P5 O17 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §E; R4): the sessions `mawsd` holds browser
  // work for (a render host's tabs, or a creation in flight), the full set, replacing the last: sent first on every fresh
  // link of `mawsd`'s permanent client and at each change, answered once applied. Served by an engine host whose welcome
  // lists `host.browserWork` (HOST_BROWSER_WORK_CAPABILITY), from the declaring client alone; refused from any forwarded
  // caller. Main-only.
  'host.browserWork': host(z.strictObject({ held: z.array(AppSessionIdSchema).max(10_000) }), z.void()),
  'host.status': main(z.void(), HostStatusSchema),
  'host.restart': main(z.strictObject({ stopSessions: z.boolean() }), z.void()), // the banner's Restart now and Settings' Stop all
  'host.openLog': main(z.void(), z.void()), // shell.openPath on host.log
} as const satisfies Record<`host.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'host.supervisorStatus': SupervisorStatusSchema, // the engine host's, on every change and in the connect burst
  'host.status': HostStatusSchema, // main's, on every SupervisorStatus and every transport transition
  // P5 O17 (Interfaces §E; D20): to `mawsd`'s permanent link, the idle release found the session due but for its browser
  // hold; `mawsd` drops the session's headless tabs, and the next snapshot clears the hold
  'host.browserIdle': z.strictObject({ appSessionId: AppSessionIdSchema }),
} as const satisfies Record<`host.${string}`, z.ZodType>;
