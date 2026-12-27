// The engine host's status for one live process (charter §4.4; C3 execution document, Interfaces "Process table and
// status"): what `session.status` and `engine.sessions` answer and C8's Session info and C12's budget read, and
// `toSessionRecordPatch`, what C4's index applies from a status. Strict: an app shape.
import * as z from 'zod';
import { AUTO_MODE_REFUSAL_CODES, ExitCauseSchema, PermissionModeSchema } from '../graph/enums';
import { CreatedPullSchema } from '../graph/pull-request';
import { AppSessionIdSchema, EventIdSchema, MessageUuidSchema, SessionIdSchema, TaskIdSchema } from '../graph/ids';
import type { SessionRecord } from '../graph/session';
import { EffortSchema } from './launch-spec';
import { MawsToolSetSchema } from '../maws/tool-set'; // the question sheet's C7
import { ObservedRouteSchema, RouteSchema } from './route'; // P5 O7 M9

// C12 start: what a live process holds that an exit would lose or interrupt (charter §4.4 as amended 2026-09-29; C12
// execution document, Interfaces "X6 status"): an open turn, host work in flight without one (`busy`), background tasks
// or workflows, a pending request, queued messages, a held peer message, a listed stateful MCP server connected or
// connecting. Session grants are not one: the snapshot re-applies on resume.
export const HardReasonSchema = z.enum(['turn', 'busy', 'background_tasks', 'pending_request', 'queued_messages', 'held_peer_message', 'stateful_mcp']);
export type HardReason = z.infer<typeof HardReasonSchema>;
// C12 end

export const EngineSessionStatusSchema = z.strictObject({
  appSessionId: AppSessionIdSchema, engineSessionId: SessionIdSchema.nullable(), pid: z.number().int().nullable(), launchId: z.string(), launchedAt: z.string(),
  taskListId: z.string().nullable(), // C8's ask (M5): the launch env's CLAUDE_CODE_TASK_LIST_ID when set, else the engine session id once known; null before (SPEC 20:167–203)
  cwd: z.string(), // the launch spec's cwd, present from the reservation onward (C10 counts reservations by directory through engine.sessions)
  pendingPlan: z.string().nullable(), // a clear_and_implement plan kept for retry after the pre-plan mode could not be restored (M3 review)
  process: z.enum(['starting', 'initializing', 'ready', 'exiting', 'exited']),
  exit: z.strictObject({
    code: z.number().int().nullable(), signal: z.string().nullable(), reason: z.enum(['quit', 'stop', 'archive', 'crash', 'unknown', 'budget' /* C12 */, 'idle' /* E10 */]), at: z.string(),
    release: z.strictObject({ limitKiB: z.number().int(), totalKiB: z.number().int() }).nullable(), // C12: the budget and the sum at a release; non-null exactly when the reason is `budget` (E10: an `idle` release, the supervisor's, has none)
    cause: ExitCauseSchema.optional(), // P5 O16 M3b (D58a): an adopted engine's failed re-initialize after the handover
  }).nullable(),
  engineState: z.enum(['idle', 'running', 'requires_action', 'unknown']), // session_state_changed; 'unknown' before the first frame
  activity: z.enum(['compacting', 'requesting']).nullable(), // system/status
  turn: z.strictObject({ id: EventIdSchema /* the open turn's turn.started event id; C11 compares gateway.localLane.observedInTurn with it */, origin: z.enum(['human', 'engine']), startedAt: z.string(), acceptedAt: z.string().nullable(), userMessageUuids: z.array(MessageUuidSchema) }).nullable(), // startedAt: the engine's `started` lifecycle for the prompt (human) or system/init (engine); acceptedAt equals startedAt (coordinator ruling after M6)
  model: z.strictObject({ requested: z.string().nullable(), resolved: z.string().nullable() }),
  effort: EffortSchema.nullable(),
  permissionMode: z.strictObject({ requested: PermissionModeSchema, effective: PermissionModeSchema, refusal: z.enum(AUTO_MODE_REFUSAL_CODES).nullable() }),
  prePlanMode: PermissionModeSchema.nullable(),
  gateway: z.strictObject({
    mode: z.enum(['gateway', 'direct']), baseUrl: z.string().nullable(), verified: z.enum(['pending', 'routed', 'direct', 'mismatch']),
    autoModeServer: z.enum(['enabled', 'disabled', 'unknown']),
    localLane: z.strictObject({ observedInTurn: EventIdSchema, at: z.string() }).nullable(), // C11's correction (M4): the local auto-mode lane observed in the current turn; observedInTurn is that turn's turn.started event id; cleared at the next turn.started
    // P5 O7 M9 (Interfaces §U): on a machine-route launch, `route: 'machine'` and what get_status reported, named; `mode`
    // and `verified` keep their enums, written with the legacy route (`verified` routed or direct, never mismatch)
    route: RouteSchema.optional(),
    observed: ObservedRouteSchema.optional(),
  }),
  subagentModel: z.string().nullable(), modelOverrides: z.record(z.string(), z.string()), // ANTHROPIC_DEFAULT_*_MODEL in effect (names and values from the constructed env)
  engineVersion: z.string().nullable(), fileCheckpointing: z.boolean(),
  bin: z.string(), // W13: the real path this process was spawned from, as the journal's spawn row records it (a replay's: its fixture)
  fastMode: z.strictObject({ state: z.enum(['off', 'cooldown', 'on']).nullable(), disabledReason: z.string().nullable() }), // C11's ask: from initialize and every system/init (`fast_mode_state`, `fast_mode_disabled_reason`; pass2/real-settings seq 15 carries `off` / `sdk_opt_in_required`); nulls before the first frame
  plugins: z.array(z.strictObject({ name: z.string(), path: z.string(), source: z.string().nullable(), version: z.string().nullable() })), // system/init.plugins (real-settings lists eleven)
  pluginErrors: z.array(z.strictObject({ plugin: z.string(), type: z.string(), message: z.string(), path: z.string().nullable() })), // system/init.plugin_errors (SPEC 45 §45.10.2; absent when empty)
  pluginWarnings: z.array(z.strictObject({ plugin: z.string(), type: z.string(), message: z.string() })), // system/init.plugin_warnings; all three empty before the first frame
  // P2-A start (2026-10-09; X17): when this launch's system/init or a reload_plugins answer last reported the plugins;
  // null until one did, so an empty list before it is "not reported yet", never "the engine loaded no plugins" (a
  // no-prompt start sees no system/init: findings-pass3-p2-a-u1.txt)
  pluginsObservedAt: z.string().nullable(),
  // P2-A end
  // The UX wave's U8b (M5): `parentTaskId` is the subagent that started the task, as the engine's listing names it; absent
  // for the main loop's, and from a host before wire minor 40
  // `waiting`: an agent whose turn is over while work it started goes on, which the engine starts again when that ends
  // (src/engine-host/waiting-agents.ts); never on a task that runs, and from no host before wire minor 95
  backgroundTasks: z.array(z.strictObject({ taskId: TaskIdSchema, taskType: z.string(), description: z.string(), ambient: z.boolean(), parentTaskId: TaskIdSchema.optional(), waiting: z.literal(true).optional() })),
  grants: z.array(z.string()), // the snapshot's rule strings
  mcpServers: z.array(z.strictObject({ name: z.string(), status: z.string(), source: z.string().nullable() })),
  heldPeerMessages: z.array(z.strictObject({ messageUuid: z.string().nullable(), from: z.string(), fromName: z.string().nullable(), lane: z.string(), heldAt: z.string(), expiresAt: z.string() })),
  pendingRequests: z.number().int(), queue: z.strictObject({ length: z.number().int(), paused: z.boolean() }),
  keepAlive: z.array(HardReasonSchema), // C12: the hard reasons that keep this process live under the budget (§4.4 as amended)
  // C12 start: `busy`, the host has work in flight: the queue's own predicate (an open turn, a message written but not
  // yet started, a submission whose turn has not ended), a `!` command still running, or a held clear-and-implement.
  // `lastUsedAt`, when the human last used the session (the launch, a turn's end, any command the human sent): the
  // budget's least-recently-used order.
  busy: z.boolean(),
  lastUsedAt: z.string(),
  // C12 end
  memory: z.strictObject({ rssKiB: z.number().int().nullable(), treeRssKiB: z.number().int().nullable(), sampledAt: z.string().nullable() }),
  journalPath: z.string(), hostHooks: z.array(z.string()), lastEventSeq: z.number().int(),
  // C10 start (additive X6, flagged to the coordinator): `attested` iff the launch spec carried `trust`; `recorded` the
  // initialize response's `workspace_trust_recorded`, null before the response or when it carries none. Not copied to
  // the record by toSessionRecordPatch (the trust notice is the session's evidence).
  trust: z.strictObject({ attested: z.boolean(), recorded: z.boolean().nullable() }),
  // C10 end
  // R2 (additive X6): present while MAWS is attached to the engine as the remote surface "desktop" (`ui_attach`
  // answered, until `ui_detach` or the exit), naming the client it attached as; absent otherwise, and on an engine
  // without `ui_surface_v1`. The renderer asks the render sites only while it is present.
  // The mod client repair's U2, both absent from an earlier host: `places`, the components `session.ui.renderSite` asks
  // there; `textWithheld`, that it keeps none of the text a person types into a mod's field or the message box, or selects.
  uiSurface: z.strictObject({ clientId: z.string(), places: z.array(z.string()).optional(), textWithheld: z.literal(true).optional() }).optional(),
  // P5 O2 M2 start (additive X6): the background work the process holds beyond `backgroundTasks`, as the engine host reads
  // it (src/engine-host/work-state.ts): the session's crons as its last Stop listed them with its durable ones (the
  // project's scheduled-tasks file, P5 Decision Log 46), and why its work cannot be read
  // now (null: it can). `unknown` is a string, so a new reason is additive: 'resumed', 'adopted', 'dirty',
  // 'turn_ended_without_stop', 'stop_unreadable', 'durable_unreadable'. `kept`: the owner's Keep running mark
  // (`session.setKeep`), which exempts the session from the idle release only. Both optional for an older host.
  work: z.strictObject({
    crons: z.array(z.strictObject({ id: z.string(), schedule: z.string(), recurring: z.boolean(), prompt: z.string() })),
    unknown: z.string().nullable(),
    // O16 M5 (additive; docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, Interfaces §F): the processes under the engine
    // that are its work (every descendant but the registered infrastructure, src/engine-host/holder/descendants.ts), as
    // last read: 0 for a row with no process (a replay's), null while the tree cannot be read (`unknown` then names
    // `descendants_unreadable`). O16's unknowns beside O2's: 'observer_unhealthy', 'reap_term_ignored',
    // 'descendants_unreadable'. Optional for an older host.
    descendants: z.number().int().nullable().optional(),
    // P5 O17 M7 (additive; docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §E): holds the engine host is
    // told of rather than reads. `browser`: the session holds a headless tab in `mawsd`'s render host (`held`, from
    // `mawsd`'s last `host.browserWork` snapshot), or may hold one the engine host cannot read now (`unknown`: `mawsd`'s
    // link ended, or an adoption before the link's first snapshot); absent, none. Optional for an older host.
    holds: z.strictObject({ browser: z.enum(['held', 'unknown']).optional() }).optional(),
  }).optional(),
  kept: z.boolean().optional(),
  // P5 O2 M2 end
  // P5 E312 (additive X6): the last change this process's session published for review, from the engine's
  // `system/code_change_published` (a `gh pr` verb, a push to a PR's branch): its URL as the command printed it
  // (unverified), the verb, and when. It moves no ref the git watcher sees, so the PR row re-asks gh when `at` moves
  // rather than at its next poll. Absent before the first, and from an older host.
  published: z.strictObject({ url: z.string(), action: z.string().nullable(), at: z.string() }).optional(),
  // Every pull request this process's session created, oldest first: `published` keeps only the latest change, of any
  // verb. The index keeps them for good (the record's `pullRequests`). Absent before the first, and from an older host.
  created: z.array(CreatedPullSchema).min(1).optional(),
  // O16 M5 (additive): the idle and budget releases' reap (src/engine-host/holder/reap.ts) and the gate's observer of this
  // process (holder/gate.ts): `absent` while none was ever seen on it, `unhealthy` once one was seen and went silent or
  // away. Absent from an older host.
  reap: z.strictObject({ state: z.enum(['idle', 'arming', 'armed', 'signalled', 'term_ignored']), observer: z.enum(['absent', 'healthy', 'unhealthy']) }).optional(),
  // P5 O16 M2 (additive X6; docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, Interfaces §D): the session host the
  // process runs under on the daemon and detached shapes (`pid` the host's, the status's own `pid` the engine's;
  // `holderId` the launch id; `adopted` once a successor engine host re-attached to it, M3); null on a replay or
  // embedded launch; absent from an older host.
  holder: z.strictObject({ pid: z.number().int(), holderId: z.string(), adopted: z.boolean() }).nullable().optional(),
  // The direct tell (the charter's Decision Log, 2026-11-24; src/shared/maws/tell.ts): true while the engine lists the
  // built-in mod's tool server connected, which `plugins` and `mcpServers` leave out (the host's own channel, never the
  // person's plugin or connector); absent from an older host and where the engine took no mod.
  tell: z.literal(true).optional(),
  // The question sheet's C7, the flip (additive X6; docs/doperpowers/specs/2026-11-23-question-sheet-design.md, C7): the
  // set of MAWS's tools this launch is served, the one its `maws` server lists by (a launch's from its spec, an adoption's
  // from its spawn row), the full set included; absent from an older host. A resume whose sheet holds questions is
  // served the engine's question tool whatever the session's set says, so this may differ from the set its record keeps
  // (D1), and toSessionRecordPatch does not copy it.
  mawsTools: MawsToolSetSchema.optional(),
  // RW6, contract X4 (additive): where the conversation stands (src/shared/sessions/point.ts). `name` null: this host
  // can't say; `mark` null too while a turn runs or anything waits to enter. Absent from an older host and before ready.
  conversation: z.strictObject({ name: z.string().nullable(), mark: z.string().nullable() }).optional(),
});
export type EngineSessionStatus = z.infer<typeof EngineSessionStatusSchema>;

export type SessionRecordPatch = Partial<Pick<SessionRecord, 'engineSessionId' | 'engineVersion' | 'gateway' | 'model' | 'effort' | 'permissionMode' | 'holder'>>;

// What C4's index applies from a status. The holder is `self` while this app holds a process and is left out once it
// has exited (the index decides what holds it then); the gateway is left out until `get_status` verified it. The
// record's permission mode requires a refusal exactly when requested and effective differ, so a mode the engine moved
// to on its own (plan mode entered by a tool, the pre-plan mode restored) reads as the requested mode there.
export function toSessionRecordPatch(s: EngineSessionStatus): SessionRecordPatch {
  const { effective, refusal } = s.permissionMode;
  const patch: SessionRecordPatch = {
    engineSessionId: s.engineSessionId,
    engineVersion: s.engineVersion,
    model: { ...s.model },
    effort: s.effort,
    permissionMode: refusal === null ? { requested: effective, effective, refusal } : { ...s.permissionMode },
  };
  if (s.gateway.verified !== 'pending') {
    const { route, observed } = s.gateway; // P5 O7 M9: carried when the host wrote them
    patch.gateway = { routed: s.gateway.verified === 'routed', baseUrl: s.gateway.baseUrl, autoModeServer: s.gateway.autoModeServer, ...(route !== undefined && { route }), ...(observed !== undefined && { observed }) };
  }
  if (s.process !== 'exited') patch.holder = { kind: 'self' };
  return patch;
}

// W7: whether a live process can end without losing work when a foreign writer has taken its session (the yield, and
// `session.stop { ifIdle }`): ready, and nothing holds it but its own queue (which survives the exit in the state file)
// and a stateful MCP server (whose state the other writer has already overtaken).
const YIELDS_OVER: ReadonlySet<HardReason> = new Set(['queued_messages', 'stateful_mcp']);
export const canYield = (status: Pick<EngineSessionStatus, 'process' | 'keepAlive'>): boolean => status.process === 'ready' && status.keepAlive.every((reason) => YIELDS_OVER.has(reason));
