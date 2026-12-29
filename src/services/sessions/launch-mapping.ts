// Intent or record → LaunchSpec (C10 execution document, Interfaces "Trust" (attestation mapping, trust bootstrap) and
// "Session service" (Resume)): the exact X6 spec a session, its resume or its trust bootstrap launches with. C10 never
// spawns the engine; everything here ends in C3's `session.launch`.
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §E): a spec carries the set of MAWS's
// tools it is given (the set the attempt serves, served-set.ts), and none at the full set.
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { PermissionMode } from '@shared/graph/enums';
import type { LaunchedBy, SessionRecord } from '@shared/graph/session';
import { EffortSchema, type Effort, type LaunchedBySpec, type LaunchSpec } from '@shared/engine/launch-spec';
import { readRecordedRoute, type Route } from '@shared/engine/route'; // P5 O7 M9
import type { SetupIntent, TrustDecision } from '@shared/sessions/intent';
import type { TrustState } from '@shared/sessions/trust';
import { appMcpConfig, type AppMcpServer } from '@shared/engine/app-mcp-servers'; // P4-R8
import { profileSettings, userScopeProfile, type LaunchProfile } from '@shared/engine/launch-profile'; // P4-A2
import { NATIVE_TO_HUMAN_ENV, SUBAGENT_MESSAGES_ENV, TO_HUMAN_SUPPLEMENT, TO_HUMAN_SUPPLEMENT_ENGINE, TO_HUMAN_SUPPLEMENT_SHEET } from '@shared/owner/contract'; // P2-C (2026-10-09); board ticket 421: supplement 4; the question sheet's C5: supplement 5
import type { Advertisement } from '@shared/owner/draws'; // UX wave U2b
import { FULL_MAWS_TOOL_SET, isFullSet, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421
import { FOLD_SUMMARIES_ENV, FOLD_SUMMARIES_OFF } from '@shared/owner/folds'; // UX wave U2b

export type Attestation = { accepted: true; directory: string };
type Gateway = LaunchSpec['gateway'];

// ---- the settings seam (Consumed asks of C11) ---------------------------------------------------------------------
// Settings v3 is C11's; until it lands C10 reads these defaults here, so nothing changes when C11 lands but the source.
// P5 O7 M9: `gateway.route`, the machine's default route resolved (machine-route.json's choice, else the rule over
// `defaultRoute`, which stays the legacy field); absent, the legacy field alone says it, as before M9.
export interface C10Settings {
  gateway: { defaultRoute: Gateway; relayUnreachable: 'ask' | 'direct' | 'wait'; route?: Route };
  // P4-R8: the app's MCP servers (settings v16); P4-A2: the launch profile every launch runs under (settings v17)
  engine: { subagentModel: string | null; mcpServers: readonly AppMcpServer[]; launchProfile: LaunchProfile };
  permissions: { autoFallback: PermissionMode }; // W3: settings v6, the mode a refused auto falls back to
  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §E, D5): the machine's default set of
  // MAWS's tools, which seeds a new intent's
  mawsTools: MawsToolSet;
}
export const C10_SETTING_DEFAULTS: C10Settings = Object.freeze({
  gateway: Object.freeze({ defaultRoute: 'gateway', relayUnreachable: 'ask' }),
  engine: Object.freeze({ subagentModel: null, mcpServers: Object.freeze([]), launchProfile: Object.freeze(userScopeProfile()) }),
  permissions: Object.freeze({ autoFallback: 'acceptEdits' }),
  mawsTools: FULL_MAWS_TOOL_SET,
}) as C10Settings;

// W3 (charter D-18 and §5.1 as amended 2026-10-01): a session's permission mode when nothing chose one, the user's own
// `permissions.defaultMode`, else auto, MAWS's default.
export const seedPermissionMode = (defaults: { defaultMode: PermissionMode | null }): PermissionMode => defaults.defaultMode ?? 'auto';

// Observation set 4's review: whether the machine's ceiling refuses a mode to a session started from another machine
// (Endpoint.aboveCeiling, as mawsd hands it; absent, every mode refused). A launch held to it falls back from a refused auto
// to the loosest mode above neither the owner's fallback nor the ceiling (the ceiling's order, src/endpoint/policy.ts),
// `plan` where the ceiling allows none: every launch admits Bypass permissions later (engine-host/launch.ts), so the
// owner's fallback would otherwise give another machine a mode its ceiling refuses.
export type CeilingCheck = (mode: string) => boolean;
const FALLBACKS_TIGHTEST_FIRST: readonly PermissionMode[] = ['plan', 'default', 'acceptEdits', 'dontAsk', 'bypassPermissions'];
function fallbackUnder(fallback: PermissionMode, aboveCeiling: CeilingCheck): PermissionMode {
  for (let at = FALLBACKS_TIGHTEST_FIRST.indexOf(fallback); at >= 0; at--) if (!aboveCeiling(FALLBACKS_TIGHTEST_FIRST[at]!)) return FALLBACKS_TIGHTEST_FIRST[at]!;
  return 'plan';
}

export function readSettings(): C10Settings {
  return C10_SETTING_DEFAULTS;
}

// P5 O7 M9: the machine's default route as a carrier's `route`, only when the settings carry one (a new intent's, a fork
// of a session never verified), and the default route itself, `route` read before the legacy field
export const routeOfSettings = (settings: C10Settings): { route?: Route } => (settings.gateway.route === undefined ? {} : { route: settings.gateway.route });
export const defaultRouteOf = (settings: C10Settings): Route => settings.gateway.route ?? settings.gateway.defaultRoute;

// Board ticket 421 (D3): a set as a carrier's `mawsTools` (an intent's, a record's, a spec's), only when it is not the full
// set, so a default session's files and wire are what they were before the choice existed
export const mawsToolsOf = (set: MawsToolSet): { mawsTools?: MawsToolSet } => (isFullSet(set) ? {} : { mawsTools: set });

// ---- the base mapping ---------------------------------------------------------------------------------------------
export interface LaunchInput {
  appSessionId: AppSessionId;
  cwd: string;
  additionalDirectories: readonly string[];
  model: string | null;
  effort: Effort | null;
  permissionMode: PermissionMode | null;
  gateway: Gateway;
  route?: Route; // P5 O7 M9: read before `gateway`; the service writes the spec each host is sent (machine-route.ts)
  trust: Attestation | null;
  resume: { sessionId: SessionId; fork: boolean } | null;
  sessionId: SessionId | null;
  inheritGrantsFrom: AppSessionId | null;
  replay: string | null;
  // E13 (the in-app browser spec of 2026-10-08, "Socket and lifecycle"): the session's cua socket, which the engine, its
  // subagents and the cua_repl shims they start inherit as CUA_BROWSER_BACKENDS; null when there is none
  browserBackend?: string | null;
  // UX wave U12a (Interfaces §F): the session's title for the computer-use plugin's on-screen cursor, which the engine
  // passes on as CUA_CURSOR_LABEL; null: none (the plugin falls back as before)
  cursorLabel?: string | null;
  // P5 O12 M11 (Interfaces §H): the launched session's own spawner, with the file its proof is written to; null for every
  // session a remote member did not spawn, a fork and the trust bootstrap
  launchedBy?: LaunchedBySpec | null;
  // Board ticket 421 (Interfaces §E, D8): the set this attempt serves, resolved once before the launch (served-set.ts);
  // absent, the full set. The spec carries it only when it is not the full set (D3)
  mawsTools?: MawsToolSet;
  // The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F4, §R): the sminos home
  // MAWS's reader reads; written (as SMINOS_HOME in the settings' env) only where the set's question tool is `engine`
  sminosHome?: string;
  // Observation set 4's review: the ceiling a launch started or asked from another machine is held to; null or absent, none
  ceiling?: CeilingCheck | null;
  enter?: string[]; // RW9 F6: the start is in one certain folder (start-folder.ts)
}

// The question sheet's C5 (F4): the settings' env key under which a launch whose question tool is the engine's names the
// sminos home, so that its sminos writes the record where MAWS's reader reads it. The engine host reads the same key to
// make the launch a sheet launch (src/engine-host/launch.ts).
export const SMINOS_HOME_ENV = 'SMINOS_HOME';

export function toLaunchSpec(input: LaunchInput, settings: C10Settings = readSettings()): LaunchSpec {
  return {
    appSessionId: input.appSessionId,
    cwd: input.cwd,
    additionalDirectories: [...new Set(input.additionalDirectories)], // `--add-dir` once per directory
    model: input.model,
    effort: input.effort,
    permissionMode: input.permissionMode,
    permissionFallback: input.permissionMode !== 'auto' ? null : input.ceiling ? fallbackUnder(settings.permissions.autoFallback, input.ceiling) : settings.permissions.autoFallback, // W3
    gateway: input.gateway,
    ...(input.route !== undefined && { route: input.route }), // P5 O7 M9
    subagentModel: settings.engine.subagentModel,
    resume: input.resume,
    sessionId: input.sessionId,
    trust: input.trust,
    mcpConfig: appMcpConfig(settings.engine.mcpServers), // P4-R8: every launch MAWS owns passes the app's MCP servers
    extraSettings: extraSettingsOf(input, settings),
    maxBudgetUsd: null,
    replay: input.replay,
    inheritGrantsFrom: input.inheritGrantsFrom,
    ...(input.launchedBy ? { launchedBy: input.launchedBy } : {}), // P5 O12 M11
    ...mawsToolsOf(input.mawsTools ?? FULL_MAWS_TOOL_SET), // board ticket 421
    ...(input.enter !== undefined && { enter: input.enter }),
  };
}

// P5 O12 M11 (Interfaces §H): a launch's `launchedBy`, from its own session's (the intent's at the start, the record's at
// a resume) less the sealed action, which goes to `proofFile`, the file the spine writes before the launch; none when the
// session has none or the caller names no file.
function spawnerOf(appSessionId: AppSessionId, launchedBy: LaunchedBy | undefined, proofFile: string | null | undefined): LaunchedBySpec | null {
  if (launchedBy === undefined || !proofFile) return null;
  return { appSessionId, member: launchedBy.member, device: launchedBy.device, opId: launchedBy.opId, proofFile };
}

// The launch's own `--settings` keys before the host's: the launch profile's (P4-A2: flag-level keys, none for the user
// scope, so a user-scope launch is what it was before the profile existed), the session's cua socket and its cursor's
// label (UX wave U12a). The engine's environment is an allowlist (engine-host/launch.ts): `--settings` env is the one way
// to add a variable. The label is therefore kept where the launch's settings are: the session's state file and the
// journal's `spawn` row, which records the engine's argument list.
// The question sheet's C5 (F4): the sminos home, for a launch whose question tool is the engine's.
function extraSettingsOf(input: LaunchInput, settings: C10Settings): Record<string, unknown> | null {
  const sheetHome = input.mawsTools?.question === 'engine' && input.sminosHome ? { [SMINOS_HOME_ENV]: input.sminosHome } : {};
  const env = { ...(input.browserBackend ? { CUA_BROWSER_BACKENDS: input.browserBackend } : {}), ...(input.cursorLabel ? { CUA_CURSOR_LABEL: input.cursorLabel } : {}), ...sheetHome };
  const merged = { ...profileSettings(settings.engine.launchProfile), ...(Object.keys(env).length > 0 ? { env } : {}) };
  return Object.keys(merged).length > 0 ? merged : null;
}

// UX wave U12a (Interfaces §F): a record's title as the cursor's label: none for a title whose source is `none`; control
// characters removed, trimmed, and cut at 64 characters (by code point), which only keeps a long title short in the
// engine's argument list, since the plugin cuts it to 24 with its own ellipsis; none when nothing is left.
const CURSOR_LABEL_MAX = 64;
function cursorLabelOf(title: SessionRecord['title']): string | null {
  if (title.source === 'none') return null;
  const text = title.text.replace(/\p{Cc}/gu, '').trim();
  return text.length === 0 ? null : Array.from(text).slice(0, CURSOR_LABEL_MAX).join('');
}

// P2-C start (2026-10-09): the owner channel's launch decision applied to a spec (the P2-C document, Design §2, §3;
// src/services/owner/launch.ts decides). While the lane is on, MAWS_NATIVE_TO_HUMAN (the contract version) joins the
// settings env beside CUA_BROWSER_BACKENDS: the engine applies settings env to its process at startup, so a plugin's
// hooks read it, and a toggle takes effect at the next launch. The supplement beside the plugin's style (P2-C2) is
// appended and "off" passed as decided. P4-R7z: MAWS appends no contract of its own any more, and P4-R7y's SessionStart
// alias and P4-A2's appended copy of it are gone; the caller's hooks pass as they are. The UX wave, U2b
// (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md, §A and §M): the variable carries the decided
// advertisement, 9 where the mod draws the view and 8 where MAWS does, and TO_HUMAN_FOLD_SUMMARIES=off joins it in every
// launch decided while the summaries' switch is off, whatever the lane; a caller's value of either name is replaced.
// Board ticket 421 (Interfaces §F): `supplement-engine`, supplement 4, for a session asking with the engine's question tool.
// The question sheet's C5 (F6): `supplement-sheet`, supplement 5, for such a session on a host that makes it a sheet launch
export type AppendedText = 'supplement' | 'supplement-engine' | 'supplement-sheet';
const APPENDED: Record<AppendedText, string> = { supplement: TO_HUMAN_SUPPLEMENT, 'supplement-engine': TO_HUMAN_SUPPLEMENT_ENGINE, 'supplement-sheet': TO_HUMAN_SUPPLEMENT_SHEET };

export interface OwnerChannelFlags {
  advertisement: Advertisement; // MAWS_NATIVE_TO_HUMAN's value; null: none (the lane off)
  append: AppendedText | null; // --append-system-prompt <the supplement>
  snapshotOff: boolean; // --system-prompt-snapshot off
  summariesOff: boolean; // TO_HUMAN_FOLD_SUMMARIES=off
}

export function withOwnerChannel(spec: LaunchSpec, flags: OwnerChannelFlags): LaunchSpec {
  const { appendSystemPrompt: _append, systemPromptSnapshot: _snapshot, extraSettings, ...rest } = spec;
  void _append;
  void _snapshot;
  const { env: callerEnv, ...settings } = extraSettings ?? {};
  const env: Record<string, unknown> = { ...(callerEnv as Record<string, unknown> | undefined) };
  delete env[NATIVE_TO_HUMAN_ENV];
  delete env[SUBAGENT_MESSAGES_ENV];
  if (flags.advertisement !== null) {
    env[NATIVE_TO_HUMAN_ENV] = String(flags.advertisement);
    env[SUBAGENT_MESSAGES_ENV] = '1';
  }
  delete env[FOLD_SUMMARIES_ENV];
  if (flags.summariesOff) env[FOLD_SUMMARIES_ENV] = FOLD_SUMMARIES_OFF;
  const merged = { ...settings, ...(Object.keys(env).length > 0 ? { env } : {}) };
  return {
    ...rest,
    extraSettings: Object.keys(merged).length > 0 ? merged : null,
    ...(flags.append !== null ? { appendSystemPrompt: APPENDED[flags.append] } : {}),
    ...(flags.snapshotOff ? { systemPromptSnapshot: 'off' as const } : {}),
  };
}
// P2-C end

// ---- attestation --------------------------------------------------------------------------------------------------
// Only an `accepted` decision given for this trust key attests, and the directory attested is the trust key (the
// engine persists trust only when `directory` matches the cwd's key, SPEC §45 18.2; a worktree's key is its repository
// root). A bootstrap launch is needed first when the key is not trusted yet, is not the home directory (whose trust the
// engine keeps per session only: the real launch attests it, every launch), and this attempt has not recorded it.
export function trustMapping(
  decision: { decision: TrustDecision; decisionKey: string | null; trustRecorded: boolean },
  state: Pick<TrustState, 'trustKey' | 'trusted' | 'isHome'>,
): { attestation: Attestation | null; bootstrap: boolean } {
  if (decision.decision !== 'accepted' || decision.decisionKey !== state.trustKey) return { attestation: null, bootstrap: false };
  return { attestation: { accepted: true, directory: state.trustKey }, bootstrap: !state.isHome && !state.trusted && !decision.trustRecorded };
}

// ---- the three launches -------------------------------------------------------------------------------------------
// An intent's real launch: its chips, the id pinned at its first attempt, and for a fork the source it resumes with
// `--fork-session` (pinned too: C3's buildLaunch emits `--session-id` beside a fork's resume) and the grants it inherits.
// P5 O12 M11: `ctx.proofFile`, where the spine writes the session's proof; the spec names its spawner only with it.
// Board ticket 421: `ctx.mawsTools`, the set the attempt serves (the intent's, a fork's source's, or the full set on an
// older host: served-set.ts), never read from the intent here, so the record, the supplement and the line share it.
// The question sheet's C5 (F4): `ctx.sminosHome`, the home MAWS's reader reads, named only where the set's question tool is
// `engine`; the prestart and Send pass the same, so their specs are equal under the prestart's comparison.
export function intentLaunchSpec(intent: SetupIntent, ctx: { cwd: string; trust: Attestation | null; replay: string | null; browserBackend?: string | null; proofFile?: string | null; mawsTools?: MawsToolSet; sminosHome?: string | null; ceiling?: CeilingCheck | null; enter?: string[] }, settings: C10Settings = readSettings()): LaunchSpec {
  const fork = intent.kind === 'fork' ? intent.source : null;
  return toLaunchSpec(
    {
      appSessionId: intent.appSessionId,
      cwd: ctx.cwd,
      additionalDirectories: intent.additionalDirectories,
      model: intent.model,
      effort: intent.effort,
      permissionMode: intent.permissionMode,
      gateway: intent.gateway,
      ...(intent.route !== undefined && { route: intent.route }), // P5 O7 M9
      trust: ctx.trust,
      resume: fork ? { sessionId: fork.engineSessionId, fork: true } : null,
      sessionId: intent.progress.engineSessionId,
      inheritGrantsFrom: fork?.appSessionId ?? null,
      replay: ctx.replay,
      browserBackend: ctx.browserBackend ?? null,
      launchedBy: spawnerOf(intent.appSessionId, intent.launchedBy, ctx.proofFile), // P5 O12 M11: a fork's intent carries none
      ...(ctx.mawsTools !== undefined && { mawsTools: ctx.mawsTools }), // board ticket 421
      ceiling: ctx.ceiling ?? null,
      ...(ctx.sminosHome ? { sminosHome: ctx.sminosHome } : {}), // the question sheet's C5 (F4)
      ...(ctx.enter !== undefined && { enter: ctx.enter }), // RW9 F6
    },
    settings,
  );
}

export type ResumeOptions = Partial<{ gateway: Gateway; route: Route; model: string | null; effort: Effort | null }>;

// P5 O7 M9: a resume's route: the caller's (`route`, else an older caller's `gateway`), else the record's last one
// (`route` before `routed`), else, for a record never verified, the machine's default; and the legacy field beside it
// (the service writes a machine route's from the resolved base URL before the launch, machine-route.ts)
export function resumeRouteOf(record: Pick<SessionRecord, 'gateway'>, options: Pick<ResumeOptions, 'gateway' | 'route'>, settings: C10Settings): { route: Route; gateway: Gateway } {
  const route = options.route ?? options.gateway ?? readRecordedRoute(record.gateway) ?? defaultRouteOf(settings);
  if (route !== 'machine') return { route, gateway: route };
  const routed = record.gateway.routed;
  return { route, gateway: routed === true ? 'gateway' : routed === false ? 'direct' : settings.gateway.defaultRoute };
}

// A record's resume: a non-fork `--resume` of the engine id the record is bound to now (after a `/clear`, the new
// transcript), else a fresh session C3 pins; `--add-dir` is not persisted by the engine, so the record's directories
// are re-passed. The route is the record's last one unless the caller says otherwise, and a record whose route was
// never verified (every discovered session) takes D-19's default rather than reading null as a routing fact. `model`
// and `effort` are C11's route-switch overrides for this launch; C3 re-applies the session's own grants by app id.
// P5 O12 M11: the record's spawner, as at its start, with `ctx.proofFile`. Board ticket 421: `ctx.mawsTools`, the set
// the attempt serves, which is the record's own (D1; served-set.ts refuses rather than serve another), or the record's
// with the engine's question tool where it holds a sheet (the question sheet's C5, F5; served-set.ts's `sheetOverride`).
// The question sheet's C5 (F4): `ctx.sminosHome`, as at an intent's launch.
export function resumeLaunchSpec(record: SessionRecord, options: ResumeOptions, ctx: { trust: Attestation | null; replay: string | null; browserBackend?: string | null; proofFile?: string | null; mawsTools?: MawsToolSet; sminosHome?: string | null; ceiling?: CeilingCheck | null; blank?: boolean; enter?: string[] }, settings: C10Settings = readSettings()): LaunchSpec {
  const route = resumeRouteOf(record, options, settings); // P5 O7 M9
  const recordEffort = EffortSchema.safeParse(record.effort);
  return toLaunchSpec(
    {
      appSessionId: record.appId,
      cwd: record.directory,
      additionalDirectories: record.additionalDirectories,
      model: 'model' in options ? (options.model ?? null) : record.model.requested,
      effort: 'effort' in options ? (options.effort ?? null) : recordEffort.success ? recordEffort.data : null,
      permissionMode: record.permissionMode.requested,
      ...route,
      trust: ctx.trust,
      resume: record.engineSessionId && ctx.blank !== true ? { sessionId: record.engineSessionId, fork: false } : null,
      sessionId: ctx.blank === true ? record.engineSessionId : null, // RW9 F6: no conversation yet (resume.ts)
      inheritGrantsFrom: null,
      replay: ctx.replay,
      browserBackend: ctx.browserBackend ?? null,
      cursorLabel: cursorLabelOf(record.title), // UX wave U12a
      launchedBy: spawnerOf(record.appId, record.launchedBy, ctx.proofFile),
      ...(ctx.mawsTools !== undefined && { mawsTools: ctx.mawsTools }), // board ticket 421
      ceiling: ctx.ceiling ?? null,
      ...(ctx.sminosHome ? { sminosHome: ctx.sminosHome } : {}), // the question sheet's C5 (F4)
      ...(ctx.enter !== undefined && { enter: ctx.enter }), // RW9 F6
    },
    settings,
  );
}

// The trust bootstrap (Trust, "Trust bootstrap"): an initialize-only launch that records trust for the key, under a
// bootstrap id minted for it alone, never the conversation's, so no index record ever hears of it. C3 mints its pin.
// P4-R8: it serves no turn, so it connects none of the app's MCP servers. P5 O12 M11: nor does it name a spawner, whatever
// its conversation's record carries: it is no session of anyone's.
export function bootstrapSpec(
  input: { bootstrapId: AppSessionId; cwd: string; additionalDirectories: readonly string[]; gateway: Gateway; route?: Route /* P5 O7 M9 */; trustKey: string; replay: string | null; enter?: string[] },
  settings: C10Settings = readSettings(),
): LaunchSpec {
  return toLaunchSpec(
    {
      appSessionId: input.bootstrapId,
      cwd: input.cwd,
      additionalDirectories: input.additionalDirectories,
      model: null,
      effort: null,
      permissionMode: null,
      gateway: input.gateway,
      ...(input.route !== undefined && { route: input.route }), // P5 O7 M9
      trust: { accepted: true, directory: input.trustKey },
      resume: null,
      sessionId: null,
      inheritGrantsFrom: null,
      replay: input.replay,
      ...(input.enter !== undefined && { enter: input.enter }),
    },
    { ...settings, engine: { ...settings.engine, mcpServers: [] } },
  );
}
