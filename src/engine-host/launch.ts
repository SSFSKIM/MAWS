// X6 in code (charter §4.1, §13 X6, D-19; C3 execution document, Interfaces "X6 — launch spec and the launch
// function"): the pure function from a LaunchSpec and the captured login-shell environment to the exact process the
// charter describes: the binary by its real path (resolved per launch by binary-info.ts, W13), the fixed flag set in
// order, a constructed environment (allowlist, exclusions, the gateway variables) and the `--settings` JSON with the
// host's protected keys applied last. Nothing here spawns; `transport.ts` runs the plan.
// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, Interfaces §C): the plan carries the set of
// MAWS's tools the launch serves (the spec's, else the full set); MAWS's two ask flags are passed only when its
// question tool is `maws`, and the spawn row records the set, from which an adopter takes it.
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { canonicalize } from 'org-protocol';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import { appInitialize } from '@shared/engine/initialize';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import { GATEWAY_KEYS, readRoute, type LegacyRoute, type Route } from '@shared/engine/route'; // P5 O7 M9
import type { SessionId } from '@shared/graph/ids';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421
import { TELL_MOD } from '@shared/maws/tell'; // the direct tell
import { belowModFloor } from './engine-compat'; // board ticket 1114: the sheet's floor

// C11: the relay's URL and its dev-only override live in relay-url.ts (P5 O7 M9: off launch.ts, so mawsd reads it
// without this module's graph); re-exported for this module's readers.
export { RELAY_URL, relayUrlFrom } from './relay-url';

// The host's one binary configuration (C11's ask, M5): the binary path the owner chose in Settings, sent by main through
// `engine.configure`; null, the installed Claude Code (W13: binary-info.ts resolves it at every launch). The binary
// probe reads it; a process already spawned keeps the path its plan carries.
export interface BinaryConfig { binaryPath: string | null }
let binaryConfig: BinaryConfig = { binaryPath: null };

export function setBinaryConfig(cfg: BinaryConfig): void {
  if (cfg.binaryPath !== null && !isAbsolute(cfg.binaryPath)) throw new Error(`the engine binary path must be absolute, never resolved through PATH: ${cfg.binaryPath}`);
  binaryConfig = { ...cfg };
}

export function getBinaryConfig(): BinaryConfig {
  return { ...binaryConfig };
}

// P2-C2: the server whose `ask` replaces the native tool, and the native tool's name (the engine's `--disallowedTools`)
const MAWS_SERVER = 'maws';
export const NATIVE_ASK_TOOL = 'AskUserQuestion';
export const MAWS_ASK_TOOL = `mcp__${MAWS_SERVER}__ask`;

export const GATEWAY_AUTH_TOKEN = 'claudeusage-local-gateway'; // D-19: a non-secret marker; the relay substitutes the real token
export const CHARTER_PIN = '87f8c7881119ea670901205dae35917d3751459c'; // the parent pin this child was authored against

// §4.1 launch line, verbatim and in this order. `--strict-mcp-config` is never passed: the user's MCP servers must load
// as in the terminal. `--allow-dangerously-skip-permissions` (the owner's observation set 4, 2026-11-27): every session
// can be switched to Bypass permissions later through the control protocol; it still starts in the mode it is launched
// in and asks as that mode asks (spikes/protocol-probe/findings-uxwave-obs4-bypass.txt).
export const ENGINE_FLAGS: readonly string[] = Object.freeze([
  '-p',
  '--input-format', 'stream-json',
  '--output-format', 'stream-json',
  '--verbose',
  '--permission-prompt-tool', 'stdio',
  '--allow-dangerously-skip-permissions',
  '--include-partial-messages',
  '--forward-subagent-text',
  '--replay-user-messages',
  '--include-hook-events',
  '--setting-sources', 'user,project,local',
]);

export const AWAIT_INITIALIZE_FLAG = '--await-initialize'; // P5 O16 M2

// The direct tell (the charter's Decision Log, 2026-11-24; src/shared/maws/tell.ts): the built-in mod's folder, beside the
// build the engine host runs from, as the session host's binary is (holder/files.ts): a packaged app's
// `Contents/Resources/mods/` (electron-builder's extraResources), else `<root>/mods/` of a checkout (entries are emitted
// to <root>/out/main/). `installedTellMod` is that folder when it is there (a `mawsd` release ships none), else null.
export function tellModDir(entryFile: string = process.argv[1] ?? ''): string {
  const archive = /^(.*?)[/\\][^/\\]+\.asar(?:[/\\]|$)/.exec(entryFile);
  if (archive) return join(archive[1]!, 'mods', TELL_MOD);
  return join(resolve(dirname(entryFile), '..', '..'), 'mods', TELL_MOD);
}
export function installedTellMod(entryFile?: string): string | null {
  const dir = tellModDir(entryFile);
  return existsSync(join(dir, '.claude-plugin', 'plugin.json')) ? dir : null;
}

export interface LaunchPlan {
  bin: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  flagSettings: Record<string, unknown>;
  launchId: string;
  sessionId: SessionId;
  gateway: 'gateway' | 'direct'; // additive to the X6 shape: the spawn meta row and the status read it without re-deriving it from env
  // P5 O7 M9: present on a machine-route launch alone (`gateway` is then the spec's legacy route, what an older reader of
  // the spawn row acts on); the session's status, its gateway check and an adopter's plan read it
  route?: Extract<Route, 'machine'>;
  engineVersion: string; // the binary's `--version` at this launch (W13); the spawn meta row records it per session
  // P5 O16 M3a fix wave 1 (D58): an adopter's plan, whose `env` was rebuilt as this build would build it now (the spawn
  // row names only its keys): never the engine's real environment, so nothing attests or resolves against it
  environmentRebuilt?: true;
  // Board ticket 421 (Interfaces §C): the set of MAWS's tools this launch serves (the spec's, else the full set); the
  // spawn row records it, from which an adopter takes it
  mawsTools: MawsToolSet;
}

// An `extraSettings` (or spec field) that would displace something X6 guarantees. `session.launch` answers
// `refused { reason: 'settings_conflict' }` without spawning (M5).
export class LaunchSpecConflict extends Error {
  constructor(readonly key: string, detail: string) {
    super(`launch spec conflict on ${key}: ${detail}`);
    this.name = 'LaunchSpecConflict';
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Environment

const ALLOWED_KEYS = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TZ', 'LANG', 'SSH_AUTH_SOCK',
  'ENABLE_TOOL_SEARCH', 'MCP_TIMEOUT', 'MCP_CONNECT_TIMEOUT_MS', 'MAX_THINKING_TOKENS',
]);
const ALLOWED_PREFIXES = ['LC_', 'XDG_', 'HOMEBREW_', 'GIT_', 'CLAUDE_', 'ANTHROPIC_', 'DISABLE_', 'OTEL_'];

// Excluded whatever the capture holds: what a parent Claude session injects into its children (pass 2 had to scrub
// them for a clean child), the git worktree pins, and the host's own runtime noise.
const EXCLUDED_KEYS = new Set([
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE',
  'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_PID',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_EFFORT', 'CLAUDECODE',
  'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS', 'CLAUDE_CODE_ENTRYPOINT',
  'NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE',
  'MAWS_LAUNCHED_BY', // P5 O12 M11: only the spec names a spawner (buildEnvironment)
]);
const EXCLUDED_PREFIXES = ['CMUX_', 'ELECTRON_'];



function isAllowed(key: string): boolean {
  if (EXCLUDED_KEYS.has(key) || EXCLUDED_PREFIXES.some((p) => key.startsWith(p))) return false;
  return ALLOWED_KEYS.has(key) || ALLOWED_PREFIXES.some((p) => key.startsWith(p));
}

// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F2, F32, §R): a sheet launch
// carries MAWS_QUESTION_SHEET, `<form>:<the session id buildLaunch resolved>`, the value under which sminos's tool takes
// the session's sheet with runner `maws`. The form names the delivery: 2, the tool delivers and MAWS rings (the
// composite's §5.4); a plugin that knows no form 2 passes the value over, and the session keeps the engine's own
// question tool. A sheet launch is one whose set's question tool is `engine` and whose spec names the sminos home
// MAWS's reader reads (`SMINOS_HOME` in the settings' env, which the spine writes: SMINOS_HOME_ENV,
// src/services/sessions/launch-mapping.ts): a sheet whose record MAWS could not find is one nobody could answer. An engine
// below the sheet's floor makes none (board ticket 1114, sheetBelowFloor).
export const QUESTION_SHEET_ENV = 'MAWS_QUESTION_SHEET';
export const QUESTION_SHEET_FORM = 2; // the delivery's form: the tool delivers, MAWS rings (composite §5.4)
// The question sheet's C7: an engine started ahead of use (a prestart, ticket 851) is marked `1` under this name, so
// sminos holds its sheet's start, and makes no record, until the engine's first prompt (an adoption's Send). It is set by
// the launcher on a hidden launch's plan, never on the spec an adoption compares; it stays once the engine is adopted.
export const PRESTART_ENV = 'MAWS_PRESTART';
const SHEET_HOME_SETTING = 'SMINOS_HOME'; // the settings' env key the spine names the home under

/** MAWS #974: the sminos home a launch's argument list names in its `--settings` env, or null where it names none. */
export function launchSminosHome(args: readonly string[]): string | null {
  const at = args.lastIndexOf('--settings');
  if (at === -1 || at + 1 >= args.length) return null;
  try {
    const env = (JSON.parse(args[at + 1]!) as { env?: Record<string, unknown> }).env;
    const home = env?.[SHEET_HOME_SETTING];
    return typeof home === 'string' && home !== '' ? home : null;
  } catch {
    return null;
  }
}

// sminos's home variables, in its rule's order (services/lane-a/discovery.ts `sminosHome`)
export const SMINOS_HOME_KEYS = ['SMINOS_HOME', 'DAEMON_HOME'] as const;

/**
 * MAWS #1131: which of sminos's home variables a launch's `--settings` env names, whatever their values; null where
 * that argument is not JSON (a settings file's path, which is not read here).
 */
export function launchHomeKeys(args: readonly string[]): string[] | null {
  const at = args.lastIndexOf('--settings');
  if (at === -1) return [];
  let settings: unknown;
  try {
    settings = JSON.parse(args[at + 1] ?? '');
  } catch {
    return null;
  }
  const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!record(settings) || !Object.hasOwn(settings, 'env') || !record(settings.env)) return [];
  const env = settings.env;
  return SMINOS_HOME_KEYS.filter((key) => Object.hasOwn(env, key));
}

// Whether `spec` is a sheet launch (above): its set's question tool is the engine's and its settings name the home.
function isSheetLaunch(spec: LaunchSpec): boolean {
  if ((spec.mawsTools ?? FULL_MAWS_TOOL_SET).question !== 'engine') return false;
  const env = spec.extraSettings?.env;
  const home = env !== null && typeof env === 'object' && !Array.isArray(env) ? (env as Record<string, unknown>)[SHEET_HOME_SETTING] : undefined;
  return typeof home === 'string' && home !== '';
}

// Board ticket 1114: the sheet runs on sminos's mod, whose `session.start` throws before it registers the sheet's tool on
// an engine without the mod API it calls (2.1.312; its newest members arrived in 2.1.326). The sheet's floor is MAWS's
// one floor for the mods it runs on, the built-in mods' (engine-compat.ts, MOD_FLOOR_ENGINE_VERSION), so 2.1.326 and
// 2.1.327 are held below it by choice. A sheet launch below it (`engineVersion`, the binary probe's at this launch) is
// made as a launch without the sheet: no MAWS_QUESTION_SHEET, so the session asks with the engine's own question tool,
// which supplement 5 names where sminos's is not listed, and the session says so once (session.ts). A version that does
// not parse is not below it.
export function sheetBelowFloor(spec: LaunchSpec, engineVersion: string): boolean {
  return isSheetLaunch(spec) && belowModFloor(engineVersion);
}

// `spawnerPid`: the process that spawns the engine, which is the engine's parent (sminos membership, below). P5 O16 M2:
// `holder`, a launch under a session host (holder/transport.ts): the gate's socket for the observer bridge, and
// `spawnerPid` a placeholder the launcher replaces with the session host's pid once it has started (the engine's parent).
// The question sheet's C5: `sessionId`, the id the launch runs under (buildLaunch's, resolved), which a sheet launch's
// MAWS_QUESTION_SHEET names. Board ticket 1114: `engineVersion`, the binary probe's (null, none known), below whose floor
// a sheet launch names none (sheetBelowFloor).
export function buildEnvironment(spec: LaunchSpec, captured: Record<string, string>, relayUrl: string, spawnerPid: number, holder: { gateSocket: string } | null, sessionId: SessionId, engineVersion: string | null = null): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(captured)) if (isAllowed(key)) env[key] = value;
  env.CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES = 'false';
  env.CLAUDE_CODE_ENTRYPOINT = OWN_ENTRYPOINT; // the probe's identity; every fixture was recorded under it
  env.CLAUDE_CODE_FORK_SUBAGENT = 'true'; // C12: kept (D9, ruled at M5): the terminal's interactive default; probe fixtures pass3/launch-env-{terminal,fork,unset}
  env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING = '1';
  env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS = '1'; // C12: session_state_changed on the wire (a host-facing option, C12 M5 probe)
  // P4-A2 (X35; the architect's pre-landing ruling): the API streams a tool input's text as it is written only under
  // this variable; without it a string value arrives whole once it closes, and the provisional layer draws once, after
  // the call (the live runs of 2026-10-20, the execution document's Surprise 10). Claude Desktop sets it for every
  // session (~/claude-desktop-re/readable/app-2.42304.0/main-process/index.chunk-CB6cNSrW.js:19623-19625, behind its
  // gate 714014285). A host-facing wire option, as the one above; an explicit value from the owner's environment is kept.
  env.CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING ??= '1';
  // E1 (P1 A-17; E0a Q4): AskUserQuestion previews as HTML fragments, which the request card draws in its scriptless
  // sandboxed frame and the engine validates before any permission request; set over an owner's export, since nothing
  // on the wire tells the host which format is in effect
  env.CLAUDE_CODE_QUESTION_PREVIEW_FORMAT = 'html';
  // sminos membership (2026-10-18, the owner's approval): the session is a member of the sminos project it works in, as
  // a terminal session is, though the `sdk-ts` entrypoint above reads to sminos as another tool's headless run. sminos
  // reads the mark only inside this session's process tree (its hooks, its bridge child, a verb its tools run), never
  // from the engine's session registry, and admits the session only while the value names its engine's parent, so the
  // copy every process under the engine inherits (a tool's own `claude -p`) speaks for nothing. The value must stay the
  // engine's direct parent: `transport.ts` spawns the binary itself, and a shell or wrapper put between would drop the
  // membership silently.
  env.SMNS_MEMBER = String(spawnerPid);
  // P5-O12 (the lane B marker, P5 Decision Log 16): this host controls the session, so sminos's bridge only observes it
  // and refuses every control, the desk's and `sminos steer`'s alike, rather than racing this host. sminos honours it
  // only together with SMNS_MEMBER's parent check above, so a `claude` a tool starts under the engine, which inherits
  // both, stays a session of its own. Set over any value the capture holds (`MAWS_*` never passes the allowlist anyway).
  env.MAWS_LANE = 'B';
  // P5 O12 M11 (Interfaces §H): the spawner of a session a remote member spawned, which sminos's record takes from its
  // first SessionStart under the same parent check, the proof in the file it names. Set over any value the capture
  // holds, and never passed from it: a mawsd started from a MAWS-launched session's shell holds that session's, which
  // would hand every session this host launches that shell's spawner.
  if (spec.launchedBy !== undefined) env.MAWS_LAUNCHED_BY = canonicalize(spec.launchedBy);
  // P5 O16 M2 (Interfaces §E): where the observer bridge asks the engine host's gate (OX10); a refused connect is no gate
  // (nothing listens until M5). Never set without a session host, and never from the capture (`MAWS_*` fails the allowlist).
  if (holder !== null) env.MAWS_HOLDER_SOCKET = holder.gateSocket;
  // The question sheet's C5 (F2): a sheet launch's form and session, never from the capture (`MAWS_*` fails the allowlist);
  // board ticket 1114: none on an engine below the sheet's floor
  if (isSheetLaunch(spec) && !belowModFloor(engineVersion)) env[QUESTION_SHEET_ENV] = `${QUESTION_SHEET_FORM}:${sessionId}`;
  env.TERM = 'dumb';
  env.DISABLE_AUTOUPDATER = '1'; // W13: MAWS's processes never race the user's own updater; Settings › Engine offers the update
  if (spec.subagentModel !== null) env.CLAUDE_CODE_SUBAGENT_MODEL = spec.subagentModel;
  // P5 O7 M9 (M9 "The route"): `route` before the legacy field; the machine route sets and deletes nothing of the gateway
  // keys, so the captured ANTHROPIC_* and CLAUDE_* keys reach the engine as the allowlist passed them, as in the terminal
  const route = readRoute(spec);
  if (route === 'gateway') {
    env.ANTHROPIC_BASE_URL = relayUrl;
    env.ANTHROPIC_AUTH_TOKEN = GATEWAY_AUTH_TOKEN;
    env.ENABLE_TOOL_SEARCH = 'true';
  } else if (route === 'direct') {
    for (const key of GATEWAY_KEYS) delete env[key]; // the `--settings` env override does the rest (pass 2 verified)
  }
  return env;
}

// ---------------------------------------------------------------------------------------------------------------------
// Flag settings

// The host's keys, applied after `extraSettings` so nothing a caller passes can displace them. A caller value that
// differs from the host's is a conflict, never an override; an equal value is accepted. `env.ANTHROPIC_*` is protected
// under both gateway modes (a settings-level base URL would silently re-route a gateway launch too), so under
// `gateway` the host's value for those two is "absent" and any caller value conflicts. P5 O7 M9: the machine route
// protects no env key and adds none, so the machine's own settings decide the inference, as in the terminal.
function protectedSettings(spec: LaunchSpec): { top: Record<string, unknown>; env: Record<string, string | undefined> } {
  const top: Record<string, unknown> = { dialogExpiry: 'never' };
  if (spec.effort !== null) top.effortLevel = spec.effort;
  const route = readRoute(spec);
  const env: Record<string, string | undefined> =
    route === 'machine'
      ? {}
      : route === 'direct'
        ? { ANTHROPIC_BASE_URL: '', ANTHROPIC_AUTH_TOKEN: '' }
        : { ANTHROPIC_BASE_URL: undefined, ANTHROPIC_AUTH_TOKEN: undefined };
  return { top, env };
}

// P5 O7 M9: the legacy route a plan records (the spawn row's `gateway`): the route itself for gateway and direct, the
// spec's legacy field for the machine route
function legacyOf(spec: LaunchSpec): LegacyRoute {
  const route = readRoute(spec);
  return route === 'machine' ? spec.gateway : route;
}

export function mergeFlagSettings(spec: LaunchSpec): Record<string, unknown> {
  const extra = spec.extraSettings ?? {};
  const merged: Record<string, unknown> = { ...extra };
  const { top, env } = protectedSettings(spec);

  for (const [key, value] of Object.entries(top)) {
    if (key in extra && extra[key] !== value) {
      throw new LaunchSpecConflict(key, `extraSettings sets ${JSON.stringify(extra[key])}, the host requires ${JSON.stringify(value)}`);
    }
    merged[key] = value;
  }

  const callerEnv = extra.env;
  if (callerEnv !== undefined && (typeof callerEnv !== 'object' || callerEnv === null || Array.isArray(callerEnv))) {
    throw new LaunchSpecConflict('env', 'extraSettings.env must be an object');
  }
  const mergedEnv: Record<string, unknown> = { ...((callerEnv as Record<string, unknown> | undefined) ?? {}) };
  for (const [key, value] of Object.entries(env)) {
    if (key in mergedEnv && mergedEnv[key] !== value) {
      throw new LaunchSpecConflict(
        `env.${key}`,
        value === undefined
          ? `extraSettings sets ${JSON.stringify(mergedEnv[key])}, the host routes a gateway launch through the environment`
          : `extraSettings sets ${JSON.stringify(mergedEnv[key])}, the host requires ${JSON.stringify(value)}`,
      );
    }
    if (value !== undefined) mergedEnv[key] = value;
  }
  if (Object.keys(mergedEnv).length > 0) merged.env = mergedEnv;
  return merged;
}

// ---------------------------------------------------------------------------------------------------------------------
// Launch ids and the plan

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

// Eight base32 characters, minted per spawn: request ids are `${launchId}-${n}` (M2), so a journal reader tells the
// host's ids from the engine's UUIDs at a glance and ids never collide across a resume within one session's journals.
export function mintLaunchId(): string {
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i += 1) out += BASE32[bytes[i]! & 31];
  return out;
}

// `bin` and `engineVersion` are the binary probe's answer for this launch (W13): the real path and its `--version`.
// P2-C: `declaresSystemPromptSnapshot` is the probe's too; absent or false, the spec's "off" is not passed.
// P2-C2: `sdkMcpServers` is what this launch's initialize declares (the app's own list unless a test says otherwise).
// `spawnerPid`: the process that will spawn the plan, the engine's parent (`SMNS_MEMBER`); the launcher's own, since the
// host that builds a plan spawns it.
export function buildLaunch(
  spec: LaunchSpec,
  captured: Record<string, string>,
  opts: { relayUrl: string; bin: string; engineVersion: string; spawnerPid: number; declaresSystemPromptSnapshot?: boolean; sdkMcpServers?: readonly string[]; declaresAwaitInitialize?: boolean; holder?: { gateSocket: string }; tellMod?: string | null; sminosHome?: string | null /* MAWS #974 */ },
): LaunchPlan {
  if (spec.resume !== null && !spec.resume.fork && spec.sessionId !== null) {
    throw new LaunchSpecConflict('sessionId', '--session-id never co-occurs with a non-fork --resume; a resumed launch takes the resumed id');
  }
  const flagSettings = mergeFlagSettings(spec);
  // MAWS #974: the sminos home MAWS uses (services/sheet/release.ts `releaseHome`), named in the settings' env so the
  // engine's sminos registers the session where MAWS's `release`, its `--end` and its held listing look, and so the
  // engine's argument list (the spawn row, a session host's roster) records it for an adopter (launchSminosHome). A
  // caller's own (a sheet launch's) stands; the capture's value never passes the allowlist.
  if (opts.sminosHome) {
    const env = (flagSettings.env ?? {}) as Record<string, unknown>;
    if (env[SHEET_HOME_SETTING] === undefined) flagSettings.env = { ...env, [SHEET_HOME_SETTING]: opts.sminosHome };
  }
  // A new session and a fork are pinned (the fork's id is known from spawn, C10's ask); a plain resume keeps its id.
  const pinned = spec.resume === null || spec.resume.fork;
  const sessionId = (pinned ? (spec.sessionId ?? randomUUID()) : spec.resume!.sessionId) as SessionId;

  const args = [...ENGINE_FLAGS];
  // P5 O16 M2 (D20, D48): the engine reads nothing and runs no resurrected cron until `initialize` is answered, so an
  // engine host's hooks are registered before any turn; a hidden option, passed only to a binary whose bytes declare it
  if (opts.declaresAwaitInitialize === true) args.push(AWAIT_INITIALIZE_FLAG);
  // the direct tell: the built-in mod, for every session this host runs; its tool is offered to no model
  if (opts.tellMod) args.push('--plugin-dir', opts.tellMod);
  if (spec.model !== null) args.push('--model', spec.model);
  if (spec.permissionMode !== null) args.push('--permission-mode', spec.permissionMode);
  for (const dir of spec.additionalDirectories) args.push('--add-dir', dir);
  if (spec.resume !== null) {
    args.push('--resume', spec.resume.sessionId);
    if (spec.resume.fork) args.push('--fork-session'); // SPEC 35.16.5: --session-id is accepted beside --resume only with it
  }
  if (pinned) args.push('--session-id', sessionId);
  if (spec.mcpConfig !== null) args.push('--mcp-config', JSON.stringify(spec.mcpConfig));
  if (spec.maxBudgetUsd !== null) args.push('--max-budget-usd', String(spec.maxBudgetUsd));
  // P2-C start (2026-10-09): the owner channel's two flags (the P2-C document, Design §2); the undeclared flag never
  // reaches a binary that does not know it, so a launch is never broken by it (D-1)
  if (spec.appendSystemPrompt) args.push('--append-system-prompt', spec.appendSystemPrompt);
  if (spec.systemPromptSnapshot === 'off' && opts.declaresSystemPromptSnapshot === true) args.push('--system-prompt-snapshot', 'off');
  // P2-C end
  // P2-C2 (the P2 spec's Decision Log 33): where the launch offers the `maws` server, its `ask` is the one ask, so the
  // native AskUserQuestion is withdrawn from the model's view; without the server the native tool stays, the only ask.
  // The request-card path for native asks is untouched (imported and taken-over transcripts carry them).
  // The ask tool communicates with the human; asking permission to ask creates a redundant approval before the real
  // question (P4 acceptance defects 1/8). This exact tool alone is allowed, not the MAWS server. P4-R7z: the message
  // tool left the server; the to-human plugin's `mcp__to-human__message` needs no entry, since the plugin answers its
  // calls itself and the engine raises no permission request for them (doperpowers #415's live MAWS check).
  // Board ticket 421 (D6): a set whose question tool is the engine's lists no `ask` and leaves the engine's own question
  // tools as the engine offers them, so neither flag is passed.
  const mawsTools = spec.mawsTools ?? FULL_MAWS_TOOL_SET;
  if ((opts.sdkMcpServers ?? appInitialize().sdkMcpServers ?? []).includes(MAWS_SERVER) && mawsTools.question === 'maws') args.push('--disallowedTools', NATIVE_ASK_TOOL, '--allowedTools', MAWS_ASK_TOOL);
  args.push('--settings', JSON.stringify(flagSettings));

  return {
    bin: opts.bin,
    args,
    env: buildEnvironment(spec, captured, opts.relayUrl, opts.spawnerPid, opts.holder ?? null, sessionId, opts.engineVersion),
    cwd: spec.cwd,
    flagSettings,
    launchId: mintLaunchId(),
    sessionId,
    gateway: legacyOf(spec),
    ...(readRoute(spec) === 'machine' && { route: 'machine' as const }), // P5 O7 M9
    engineVersion: opts.engineVersion,
    mawsTools,
  };
}

// The journal's `spawn` meta row (X8): written before `spawn()` returns so a launch that dies instantly still leaves a
// journal. Env values are never journaled; the row lists key names.
// P5 O16 M2: `holder`, the session host a hosted launch runs under, beside `bin`, the engine it runs.
export function spawnMeta(plan: LaunchPlan, opts: { appVersion: string; holder?: { pid: number; holderId: string; binary: string } }): {
  event: 'spawn';
  bin: string;
  args: string[];
  envKeys: string[];
  cwd: string;
  gateway: 'gateway' | 'direct';
  route?: 'machine'; // P5 O7 M9: a machine-route launch's; an older adopter reads `gateway`, the legacy route
  engineVersion: string;
  appVersion: string;
  charterPin: string;
  launchId: string;
  sessionId: string;
  holder?: { pid: number; holderId: string; binary: string };
  mawsTools: MawsToolSet; // board ticket 421: every launch's, the full set included; an older adopter ignores it
} {
  return {
    event: 'spawn',
    bin: plan.bin,
    args: plan.args,
    envKeys: Object.keys(plan.env).sort(),
    cwd: plan.cwd,
    gateway: plan.gateway,
    ...(plan.route && { route: plan.route }), // P5 O7 M9
    engineVersion: plan.engineVersion,
    appVersion: opts.appVersion,
    charterPin: CHARTER_PIN,
    launchId: plan.launchId,
    sessionId: plan.sessionId,
    ...(opts.holder && { holder: { ...opts.holder } }),
    mawsTools: { ...plan.mawsTools },
  };
}
