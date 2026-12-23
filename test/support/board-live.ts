// What the Task Board's live run (apps/sheet-page/e2e/board-live.rig.ts; docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md, M5) decides without a browser, an engine or a daemon: its variables, the
// checks that it is pointed at no real home, how it reads a process's environment, the plugins' listing, the project's
// log by identity and a transcript, the spend its cap watches, the bounds of its timed steps and step 9's evidence.
// Pure, so the unit project holds each to a test (board-live.test.ts); the rig and its support
// (apps/sheet-page/e2e/board-live.ts) do the running, and board-live-lifecycle.ts decides about its processes.
import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { RELAY_URL } from '../../src/engine-host/relay-url';
import { DISPLAY_LOCALE, formatDateTime, formatShortDate } from '../../src/shared/app/date-format';
import { budgetVerdict, type MachineLoad } from './latency-budget';
import { noticeIs, readNotice, type NoticeWant } from './task-notice';

/** Where the run clones doperpowers from when BOARD_LIVE_DOPERPOWERS names nothing: the public repository. */
export const DOPERPOWERS_SOURCE = 'https://github.com/SSFSKIM/doperpowers.git';
/** The marketplace the clone declares, and the two plugins the scratch configuration installs from it at user scope. */
export const MARKETPLACE = 'doperpowers';
export const PLUGINS = ['sminos@doperpowers', 'task@doperpowers'] as const;
/** Never the default daemon's port (47590) nor the sheet's live run's default (47591). */
export const DEFAULT_PORT = 47592;
/** launch.ts's GATEWAY_AUTH_TOKEN (D-19): a non-secret marker the relay replaces with the real token. */
export const RELAY_TOKEN = 'claudeusage-local-gateway';

/** The engine's variables that choose and authorize its model: what of the run's environment the sessions get. */
export const MODEL_KEYS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY', 'ENABLE_TOOL_SEARCH'] as const;
export const CREDENTIAL_KEYS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'];

/** The dry run's last step: a run that stops before its kind's last step (BOARD_LIVE_UNTIL) is partial, and no acceptance. 12 to 19 are B6's, 20 to 29 B7's, 30 to 37 B8's M3's, 38 to 45 its M6's, 46 B10's and 47 to 54 B9's M3's, the dry run's alone. */
export const LAST_STEP = 54;
/** A live run's last step: B6's steps never run in one (M6's Decisions), so a live run that reaches 11 is whole. */
export const LIVE_LAST_STEP = 11;

/** Whether a run that stops after `until` stops short of its kind's last step: a dry run's `last.dry`, a live one's `last.live`. */
export const partialOf = (until: number, dry: boolean, last: { live: number; dry: number }): boolean => until < (dry ? last.dry : last.live);
/** The model every session of the run uses: Haiku, pinned, with no variable that names another. */
export const PINNED_MODEL = 'haiku';

/** What the run is given, every field with a default but the evidence's freshness. */
export interface BoardLiveConfig {
  doperpowers: string; // BOARD_LIVE_DOPERPOWERS: a git source (URL or path) the run clones; DOPERPOWERS_SOURCE
  ref: string; // BOARD_LIVE_DOPERPOWERS_REF: the branch or commit checked out; main
  out: string; // BOARD_LIVE_OUT: a new directory for the evidence; <checkout>/test-results/board-live
  claude: string; // BOARD_LIVE_CLAUDE: the engine every session runs; `claude` on PATH, else ~/.local/bin/claude
  model: string; // PINNED_MODEL, always: BOARD_LIVE_MODEL may only say it again
  budget: number; // BOARD_LIVE_BUDGET: US$, the run's own cap on the sessions' spend, watched while they run; 1
  port: number; // BOARD_LIVE_PORT: DEFAULT_PORT
  until: number; // BOARD_LIVE_UNTIL: the last step to run; LAST_STEP
  partial: boolean; // until short of the kind's last step (partialOf): the evidence says so and the run fails its acceptance
  dry: boolean; // BOARD_LIVE_DRY=1: everything the run does that calls no model, no session started; never an acceptance
  route: 'environment' | 'relay'; // the model's: the run's own variables (MODEL_KEYS), else ClaudeUsage's relay
  modelEnv: Record<string, string>; // what every session and the daemon get of it, the model pinned in it
}

export interface ConfigDeps {
  root: string; // the checkout
  home: string; // the account's home, for the engine's usual place
  tempRoots: string[]; // the real paths of the temporary directories an evidence directory may lie under
  exists(path: string): boolean;
  real(path: string): string; // a path's real form, its missing tail kept
  onPath(name: string): string | null;
}

export function boardLiveConfig(env: Record<string, string | undefined>, deps: ConfigDeps): BoardLiveConfig {
  const port = Number(env.BOARD_LIVE_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 47590) throw new Error('BOARD_LIVE_PORT names a port of its own: 1024 to 65535, not 47590');
  const budget = Number(env.BOARD_LIVE_BUDGET ?? 1);
  if (!Number.isFinite(budget) || budget <= 0) throw new Error('BOARD_LIVE_BUDGET is the run’s cap in US$, a positive number');
  const until = Number(env.BOARD_LIVE_UNTIL ?? LAST_STEP);
  if (!Number.isInteger(until) || until < 0 || until > LAST_STEP) throw new Error(`BOARD_LIVE_UNTIL is the last step to run, a whole number from 0 to ${LAST_STEP}`);
  if (env.BOARD_LIVE_MODEL && env.BOARD_LIVE_MODEL !== PINNED_MODEL) throw new Error(`BOARD_LIVE_MODEL names ${env.BOARD_LIVE_MODEL}: the run's model is ${PINNED_MODEL}, pinned, and no variable names another`);
  const model = PINNED_MODEL;
  if (env.BOARD_LIVE_DRY && env.BOARD_LIVE_DRY !== '1') throw new Error('BOARD_LIVE_DRY is 1 for a dry run, or unset');
  const claude = engineOf('BOARD_LIVE_CLAUDE', env.BOARD_LIVE_CLAUDE, deps);
  const present = MODEL_KEYS.flatMap((key) => (env[key] ? [[key, env[key]!] as const] : []));
  const route = present.some(([key]) => CREDENTIAL_KEYS.includes(key)) ? 'environment' : 'relay';
  // the model pinned for every session, the woken one and its subagents included, whatever its launch names
  const pin = { ANTHROPIC_MODEL: model, CLAUDE_CODE_SUBAGENT_MODEL: model };
  const modelEnv = { ...(route === 'environment' ? Object.fromEntries(present) : { ANTHROPIC_BASE_URL: RELAY_URL, ANTHROPIC_AUTH_TOKEN: RELAY_TOKEN, ENABLE_TOOL_SEARCH: 'true' }), ...pin };
  const out = freshEvidence('BOARD_LIVE_OUT', env.BOARD_LIVE_OUT, 'test-results/board-live', deps);
  const dry = env.BOARD_LIVE_DRY === '1';
  return { doperpowers: env.BOARD_LIVE_DOPERPOWERS || DOPERPOWERS_SOURCE, ref: env.BOARD_LIVE_DOPERPOWERS_REF || 'main', out, claude, model, budget, port, until, partial: partialOf(until, dry, { live: LIVE_LAST_STEP, dry: LAST_STEP }), dry, route, modelEnv };
}

/**
 * The run's engine: `named` (its variable, `name`), else `claude` on PATH, else the installer's ~/.local/bin/claude;
 * refused when there is none.
 */
export function engineOf(name: string, named: string | undefined, deps: ConfigDeps): string {
  const usual = resolve(deps.home, '.local/bin/claude');
  const claude = named || deps.onPath('claude') || (deps.exists(usual) ? usual : null);
  if (claude === null) throw new Error(`no \`claude\` on PATH nor in ~/.local/bin: name the run’s engine in ${name}`);
  return claude;
}

/**
 * The run's evidence directory: `named` (its variable, `name`), else `fallback`, from the checkout; it must not exist
 * yet (one run's evidence each) and must lie under the checkout's test-results/ (ignored by git, which the gate tool
 * copies off the Mac) or a temporary directory, never anywhere a commit could take it from.
 */
export function freshEvidence(name: string, named: string | undefined, fallback: string, deps: ConfigDeps): string {
  const out = resolve(deps.root, named || fallback);
  if (deps.exists(out)) throw new Error(`${name} must name a directory that does not exist yet (${out} does)`);
  const realOut = deps.real(out);
  const results = deps.real(resolve(deps.root, 'test-results'));
  if (!(deps.tempRoots.some((root) => within(realOut, root, false)) || within(realOut, results, false))) {
    throw new Error(`${name} must lie under the checkout’s test-results/ (ignored by git) or a temporary directory: ${out}`);
  }
  return out;
}

/**
 * Which run this is: a live gate's under MAWS_LIVE=1, or a dry one under `dry`=1 (BOARD_LIVE_DRY, B2's run's; B3's run
 * names its own). Neither is refused: the run's one test would skip, and its job pass having run nothing, in a run the
 * plan admits the group to without --live (gate.yml's DRY_E2E). Both are refused too: a job its launcher calls live
 * would pass as a dry one, having proved nothing.
 */
export function runKind(env: Record<string, string | undefined>, dry = 'BOARD_LIVE_DRY'): 'live' | 'dry' {
  const live = env.MAWS_LIVE === '1';
  const isDry = env[dry] === '1';
  if (live && isDry) throw new Error(`MAWS_LIVE=1 (a live gate) and ${dry}=1 (a dry run) are both set: a run is one or the other`);
  if (isDry) return 'dry';
  if (live) return 'live';
  throw new Error(`the board’s live run runs under MAWS_LIVE=1 (a live gate: ci-gate.sh --live) or ${dry}=1 (a dry run, which spends nothing): neither is set`);
}

/** Whether `path` is `dir` or lies under it (`orEqual` false: strictly under it). */
export function within(path: string, dir: string, orEqual = true): boolean {
  const rel = relative(resolve(dir), resolve(path));
  if (rel === '') return orEqual;
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Why the run must not start, or null: each scratch home (the engine's configuration, the sminos home, MAWS's profile,
 * the browser's, HOME itself) must lie under the run's own scratch root, and neither that root nor any of them may be,
 * hold or lie under a real home (the account's home, its engine configuration, its sminos home, its MAWS profile).
 */
export function scratchRefusal(root: string, homes: Record<string, string>, real: string[]): string | null {
  for (const r of real) if (within(root, r) || within(r, root)) return `the scratch root ${root} and the real home ${r} overlap`;
  for (const [name, path] of Object.entries(homes)) {
    if (!within(path, root, false)) return `the scratch ${name} (${path}) is not under the run’s scratch root`;
    for (const r of real) if (within(path, r) || within(r, path)) return `the scratch ${name} (${path}) and the real home ${r} overlap`;
  }
  return null;
}

/**
 * Whether one line of `ps -E -ww -o command=` (the command, then the environment it was started with, each `KEY=value`
 * after a space) holds `key` at `value`. The values the run asks about are its own scratch paths and model variables,
 * none of which holds a space.
 */
export function envHas(line: string, key: string, value: string): boolean {
  const needle = ` ${key}=${value}`;
  for (let at = line.indexOf(needle); at !== -1; at = line.indexOf(needle, at + 1)) {
    const after = line[at + needle.length];
    if (after === undefined || after === ' ' || after === '\n') return true;
  }
  return false;
}

/** The value of `key` in such a line where it is one of the run's own (no space in it), else null. */
export function envValue(line: string, key: string): string | null {
  return new RegExp(` ${key}=(\\S*)`).exec(line)?.[1] ?? null;
}

/** What is wrong with `claude plugin list --json` for the run's plugins: each installed at user scope and enabled. */
export function pluginProblems(listing: unknown, required: readonly string[] = PLUGINS): string[] {
  const rows = Array.isArray(listing) ? (listing as { id?: unknown; scope?: unknown; enabled?: unknown; installPath?: unknown }[]) : null;
  if (rows === null) return ['`claude plugin list --json` did not answer a list'];
  return required.flatMap((id) => {
    const row = rows.find((r) => r?.id === id && r.scope === 'user');
    if (row === undefined) return [`${id} is not installed at user scope`];
    if (row.enabled !== true) return [`${id} is installed but not enabled`];
    if (typeof row.installPath !== 'string' || row.installPath === '') return [`${id} names no install path`];
    return [];
  });
}

/**
 * The directories a plugin of the scratch's own marketplace may run its commands from: its install path (the cache copy
 * `installPath` names), and its source in the marketplace clone, where the engine puts a directory marketplace's plugin
 * `bin` on PATH from (the first live run's finding: `command -v` found `<clone>/sminos/bin/sminos`). The source is the
 * marketplace's own `source` for the plugin, a path inside the clone; any other kind of source gives none.
 */
export function pluginDirs(listing: unknown, marketplace: unknown, clone: string, id: string): string[] {
  const name = id.split('@')[0];
  const source = (marketplace as { plugins?: { name?: unknown; source?: unknown }[] } | null)?.plugins?.find((p) => p?.name === name)?.source;
  const inClone = typeof source === 'string' && source.startsWith('./') ? resolve(clone, source) : null;
  return [installPathOf(listing, id), ...(inClone !== null && within(inClone, clone, false) ? [inClone] : [])];
}

/**
 * What is wrong with the lines a session's `command -v` printed for the run's commands: exactly one line per command and
 * no other line, each the installed plugin's own, `<dir>/bin/<command>` for one of that plugin's directories
 * (pluginDirs). Both that path and the one found are taken by their real paths (`real` resolves every link), and each
 * must lie inside the scratch's root: a link out of it, on either side, is a problem, as is any other path.
 */
export function commandProblems(found: string[], wanted: { command: string; dirs: string[] }[], real: (path: string) => string, root: string): string[] {
  const top = real(root);
  const inside = (path: string) => isAbsolute(path) && within(real(path), top, false);
  const ours = (line: string, command: string) => line.endsWith(`/${command}`);
  const problems = found.filter((line) => !wanted.some(({ command }) => ours(line, command))).map((line) => `the session's shell printed a line that is none of the commands: ${line}`);
  for (const { command, dirs } of wanted) {
    const allowed = new Set(dirs.map((dir) => `${dir}/bin/${command}`).filter(inside).map(real));
    const mine = found.filter((line) => ours(line, command));
    if (mine.length === 0) problems.push(`the session's shell found no ${command}`);
    else if (mine.length > 1) problems.push(`the session's shell found ${command} ${mine.length} times: ${mine.join(', ')}`);
    else if (!inside(mine[0]!)) problems.push(`${command} at ${mine[0]} is outside the scratch (${real(mine[0]!)})`);
    else if (!allowed.has(real(mine[0]!))) problems.push(`${command} at ${mine[0]} is no installed plugin's own (${[...allowed].join(' or ') || 'none of its directories lies inside the scratch'})`);
  }
  return problems;
}

/**
 * `claude --bg` hands a session to a background engine daemon of its configuration, which keeps a directory under
 * `/tmp/cc-daemon-<uid>/` (by uid, outside any HOME or TMPDIR, with no variable to move it) named by the first 8 hex of
 * the sha256 of the configuration directory's resolved path, NFC (paid run 2's woken session made `6a6876c4`, its
 * scratch configuration's). That name makes an entry the run's by construction.
 */
export const engineDaemonEntry = (config: string): string => createHash('sha256').update(resolve(config).normalize('NFC')).digest('hex').slice(0, 8);

/**
 * What changed in that directory between the run's start and now: whether the run's own entry (`ours`) is new, the
 * other new entries (`foreign`, never the run's to delete), and the entries that went (`gone`: a starting daemon removes
 * a stale sibling whose socket is dead).
 */
export function daemonEntryChanges(before: readonly string[], after: readonly string[], ours: string): { ours: boolean; foreign: string[]; gone: string[] } {
  const had = new Set(before);
  const has = new Set(after);
  return { ours: has.has(ours) && !had.has(ours), foreign: after.filter((name) => !had.has(name) && name !== ours), gone: before.filter((name) => !has.has(name)) };
}

/**
 * What is wrong with an engine daemon's environment, read from its `ps -E` line: the door's check (doorEnvProblems). A
 * daemon's environment is its first launcher's, here the door's, and its sessions take the model's route from it (a
 * session process's own `ps -E` shows only the spare worker's start, without the model's variables).
 */
export function daemonEnvProblems(line: string, want: DoorEnvWant, deps: DoorEnvDeps): string[] {
  const keys = ['HOME', 'CLAUDE_CONFIG_DIR', 'SMINOS_HOME', 'CLAUDE_CODE_ENABLE_FUNCTION_HOOKS', 'PATH', 'CLODEX_SETTINGS', 'CLAUDE_CODE_SESSION_ID', ...Object.keys(want.modelEnv)];
  const env = Object.fromEntries(keys.flatMap((key) => {
    const value = envValue(line, key);
    return value === null ? [] : [[key, value]];
  }));
  return doorEnvProblems(env, want, deps);
}

/** Whether an engine daemon's log names the session's bg job (`bg claimed-spare <short>`, `bg spawned <short>`), its short the id's first 8. */
export function daemonLogNames(log: string, sid: string): boolean {
  const short = sid.slice(0, 8);
  return log.split('\n').some((line) => new RegExp(`\\bbg (claimed-spare|spawned) ${short} `).test(line));
}

/**
 * `text` with each of `secrets` (the non-empty ones) replaced, for a log copied into the evidence: one pass, the longest
 * first, so a secret that holds another is taken whole and no replacement is read again.
 */
export function redacted(text: string, secrets: readonly string[]): string {
  const all = [...new Set(secrets.filter((secret) => secret !== ''))].sort((a, b) => b.length - a.length);
  if (all.length === 0) return text;
  return text.replace(new RegExp(all.map((secret) => secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g'), '[redacted]');
}

/**
 * What stops the wake before the Done, from the scratch configuration's engine daemon: its check's problems, and a
 * control socket in the scratch's entry whose owner is no running daemon proven the scratch's (an owner that cannot be
 * identified or read never counts as no daemon).
 */
export function preWakeDaemonProblems(seen: { socket: boolean; verdict: { running: boolean; problems: string[] } }): string[] {
  const problems = [...seen.verdict.problems];
  if (seen.socket && !seen.verdict.running) problems.push('the scratch’s engine entry has a control socket whose owner is no running daemon proven the scratch’s');
  return problems;
}

/** What is wrong with the woken session's model calls: none at all, or one on a model other than the pinned one. */
export function pinnedModelProblems(rows: Row[], pinned: string): string[] {
  const { calls, models } = modelCalls(rows);
  if (calls === 0) return ['no model call in the woken session’s rows'];
  return models.filter((model) => !model.includes(pinned)).map((model) => `a call on ${model}, not the pinned ${pinned}`);
}

/**
 * The daemon's SHELL in the run. MAWS captures `$SHELL -ilc 'env -0'` and runs the door, and from it sminos's wake, with
 * what that prints; a login shell runs the machine's profile into it (paid run 2: macOS's path_helper put the system's
 * directories ahead of the scratch's engine, and the woken session ran with none of the run's model variables). This runs
 * the captured command with no profile, so the capture is the daemon's own environment; any other use goes to /bin/sh
 * as it came.
 */
export const CAPTURE_SHELL = [
  '#!/bin/sh',
  '# The Task Board live run\'s SHELL for its daemon (test/support/board-live.ts, CAPTURE_SHELL): the capture with no profile.',
  'if [ "$#" -eq 2 ] && [ "$1" = -ilc ]; then exec /bin/sh -c "$2"; fi',
  'exec /bin/sh "$@"',
  '',
].join('\n');

/** `env -0`'s output: each NUL-terminated `KEY=value`, split at its first `=`. */
export function parseEnv0(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of text.split('\0')) {
    const at = pair.indexOf('=');
    if (at > 0) out[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return out;
}

export interface DoorEnvDeps {
  real(path: string): string; // a path's real form
  exists(path: string): boolean;
  firstOnPath(name: string, path: string): string | null; // the first `name` a PATH finds
}

/** The scratch's and the run's, as the door's environment must name them. */
export interface DoorEnvWant {
  home: string;
  config: string;
  sminosHome: string;
  bin: string;
  claude: string;
  modelEnv: Record<string, string>;
}

/**
 * What is wrong with the environment the door ran with (the barrier's record of it), which a session the door wakes
 * inherits: the scratch's HOME, configuration and sminos home; every model variable the run's; function hooks on; the
 * scratch's engine directory first on PATH and its `claude` the first found; no gateway settings for sminos's wake to
 * drop the model's variables by (CLODEX_SETTINGS, or `.claude/clodex-settings.json` under HOME); no session's id. Names
 * keys, never values, since a value may be a credential.
 */
export function doorEnvProblems(env: Record<string, string>, want: DoorEnvWant, deps: DoorEnvDeps): string[] {
  const problems: string[] = [];
  const same = (value: string | undefined, path: string) => value !== undefined && value !== '' && deps.real(value) === deps.real(path);
  for (const [key, path] of [['HOME', want.home], ['CLAUDE_CONFIG_DIR', want.config], ['SMINOS_HOME', want.sminosHome]] as const) if (!same(env[key], path)) problems.push(`${key} is not the scratch’s`);
  for (const [key, value] of Object.entries(want.modelEnv)) if (env[key] !== value) problems.push(`${key} is not the run’s`);
  if (env.CLAUDE_CODE_ENABLE_FUNCTION_HOOKS !== '1') problems.push('CLAUDE_CODE_ENABLE_FUNCTION_HOOKS is not 1');
  const path = env.PATH ?? '';
  if (!same(path.split(':')[0], want.bin)) problems.push('PATH’s first entry is not the scratch’s engine directory');
  const claude = deps.firstOnPath('claude', path);
  if (claude === null || !same(claude, want.claude)) problems.push('the first claude on PATH is not the scratch’s');
  if (env.CLODEX_SETTINGS !== undefined) problems.push('CLODEX_SETTINGS is set');
  if (env.HOME && deps.exists(`${env.HOME}/.claude/clodex-settings.json`)) problems.push('HOME holds .claude/clodex-settings.json');
  if (env.CLAUDE_CODE_SESSION_ID !== undefined) problems.push('CLAUDE_CODE_SESSION_ID is set');
  return problems;
}

/**
 * What is wrong with what a terminal's inert command saw (Terminals.openInert's `key=value` lines): it ran with the
 * scratch's HOME, configuration, sminos home and temporary directory, in the project, with the scratch's own engine
 * directory first on PATH and its `claude` the one PATH finds. Paths are compared by their real paths.
 */
export function inertProblems(seen: Record<string, string>, want: { home: string; config: string; sminosHome: string; tmp: string; work: string; bin: string; claude: string }, real: (path: string) => string): string[] {
  const same = (key: string, path: string) => (seen[key] && real(seen[key]) === real(path) ? [] : [`${key} is ${JSON.stringify(seen[key] ?? null)}, not ${path}`]);
  return [
    ...(/^[1-9][0-9]*$/.test(seen.pid ?? '') ? [] : [`no pid: ${JSON.stringify(seen.pid ?? null)}`]),
    ...same('home', want.home), ...same('config', want.config), ...same('sminos_home', want.sminosHome), ...same('tmpdir', want.tmp), ...same('pwd', want.work), ...same('path0', want.bin), ...same('claude', want.claude),
  ];
}

/** The install path of a plugin in that listing (pluginProblems found none). */
export const installPathOf = (listing: unknown, id: string): string => (listing as { id: string; scope: string; installPath: string }[]).find((r) => r.id === id && r.scope === 'user')!.installPath;

/** The doperpowers commit the pinned set was copied from, read from the pin's PROVENANCE.md. */
export function pinnedCommit(provenance: string): string {
  const commit = /\|\s*`set\/`\s*\|\s*`([0-9a-f]{40})`/.exec(provenance)?.[1];
  if (commit === undefined) throw new Error('PROVENANCE.md names no merge commit for set/');
  return commit;
}

/** The line above the prompt as the tasks' mod writes it (doperpowers' sminos/hooks/mods/tasks-model.tsx, taskBandLine). */
export function taskLine(count: number, blocking: number, url: string): string {
  return `${count} task${count === 1 ? '' : 's'} for the human${blocking > 0 ? ` (${blocking} blocking)` : ''} · ${url}`;
}

/**
 * Each line of `--json` output that parses; a blank one is left out, and a broken one too unless `strict`, when it is an
 * error naming it: a reader whose silence is a finding (the log's, B6's) cannot drop the line that would have spoken.
 */
export function jsonLines<T = Record<string, unknown>>(text: string, { strict = false }: { strict?: boolean } = {}): T[] {
  return text.split('\n').flatMap((line, i) => {
    if (line.trim() === '') return [];
    try {
      return [JSON.parse(line) as T];
    } catch {
      if (strict) throw new Error(`line ${i + 1} of the output does not parse: ${line.slice(0, 200)}`);
      return [];
    }
  });
}

/** A project log's event, as `sminos chat --json` prints it: known by its writer and its `seq`. */
export interface LogEvent {
  writer: string;
  seq: number | null;
  kind: string;
  text?: unknown;
  notice?: unknown;
  to?: unknown;
}
export const eventId = (e: LogEvent): string => `${e.writer}#${e.seq}`;

/** The events of `after` that `baseline` does not hold, by writer and seq. */
export function newEvents(baseline: LogEvent[], after: LogEvent[]): LogEvent[] {
  const known = new Set(baseline.map(eventId));
  return after.filter((e) => !known.has(eventId(e)));
}

/** Whether a log event is the Task Board's notice (a `human` event marked `notice: "tasks"`) addressed to `session`. */
export function isNoticeTo(e: LogEvent, session: string): boolean {
  return e.kind === 'human' && e.notice === 'tasks' && Array.isArray(e.to) && e.to.some((r: { session?: unknown }) => r?.session === session);
}

/** Every string anywhere in a value: where a note's text would be if an event carried it. */
export function textsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(textsOf);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(textsOf);
  return [];
}

// ---- a transcript -------------------------------------------------------------------------------------------------
/** A transcript row, as much of it as the run reads. */
export interface Row {
  type?: string;
  timestamp?: string;
  attachment?: { type?: string; hookName?: string; hookEvent?: string; content?: unknown; stdout?: unknown };
  message?: { id?: string; role?: string; model?: string; content?: unknown; usage?: Record<string, number | undefined> };
}

const blocks = (row: Row): Record<string, unknown>[] => (Array.isArray(row.message?.content) ? (row.message.content as Record<string, unknown>[]) : []);
export const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.flatMap((b: { type?: string; text?: string; content?: unknown }) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : b?.type === 'tool_result' ? [textOf(b.content)] : [])).join('\n') : '';

/** The first message a person or sminos put to the session at or after row `from`: a user row that is no tool result. */
export function firstMessageFrom(rows: Row[], from: number): { index: number; text: string } | null {
  for (let i = from; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.type !== 'user') continue;
    if (blocks(row).some((b) => b.type === 'tool_result')) continue;
    const text = textOf(row.message?.content);
    if (text.trim() !== '') return { index: i, text };
  }
  return null;
}

/**
 * The context hooks added at or after row `from`: a SessionStart hook's plain output, which the engine records as a
 * `hook_success` attachment (its `content`, else its `stdout`), and a hook's JSON `additionalContext`
 * (`hook_additional_context`). `saved`: the engine kept an output too large for the row in a file, the row holding only
 * a "saved to:" pointer to it.
 */
export function hookContextFrom(rows: Row[], from: number): { hook: string; text: string; saved: boolean }[] {
  return rows.slice(from).flatMap((row) => {
    const a = row.type === 'attachment' ? row.attachment : undefined;
    if (a === undefined) return [];
    const content = a.type === 'hook_additional_context' ? a.content : a.type === 'hook_success' && a.hookEvent === 'SessionStart' ? (a.content ?? a.stdout) : undefined;
    return (Array.isArray(content) ? content : [content]).flatMap((text) => (typeof text === 'string' ? [{ hook: a.hookName ?? '', text: text.trim(), saved: /\bsaved to: /.test(text) }] : []));
  });
}

/** The rows after `from`, one JSON line each: its type, its attachment's type, hook and event, and the first 300 characters of its text, `secrets` redacted. */
export function rowsDiagnostic(rows: Row[], from: number, secrets: readonly string[]): string {
  return rows.slice(from).map((row) => {
    const a = row.attachment;
    const content = a ? (a.content ?? a.stdout) : row.message?.content;
    const text = a ? (Array.isArray(content) ? content.filter((t) => typeof t === 'string').join('\n') : typeof content === 'string' ? content : '') : textOf(content);
    return JSON.stringify({ type: row.type ?? null, attachment: a?.type ?? null, hookName: a?.hookName ?? null, hookEvent: a?.hookEvent ?? null, text: redacted(text, secrets).slice(0, 300) });
  }).join('\n');
}

/** The Bash calls at or after row `from`: each command and its result's text (null while it runs). */
export function bashCallsFrom(rows: Row[], from: number): { command: string; result: string | null }[] {
  const results = new Map<string, string>();
  const calls: { id: string; command: string }[] = [];
  for (const row of rows.slice(from)) {
    for (const b of blocks(row)) {
      if (b.type === 'tool_use' && b.name === 'Bash') calls.push({ id: String(b.id), command: String((b.input as { command?: unknown })?.command ?? '') });
      else if (b.type === 'tool_result') results.set(String(b.tool_use_id), textOf(b.content));
    }
  }
  return calls.map(({ id, command }) => ({ command, result: results.get(id) ?? null }));
}

/** The model calls of a transcript: each assistant message counted once, by its id, at its last row. */
export function modelCalls(rows: Row[]): { calls: number; models: string[]; usage: Record<string, number> } {
  const last = new Map<string, Record<string, number | undefined>>();
  const models = new Set<string>();
  for (const row of rows) {
    const id = row.message?.id;
    if (row.type !== 'assistant' || id === undefined || !row.message?.usage) continue;
    if (row.message.model && row.message.model !== '<synthetic>') models.add(row.message.model);
    last.set(id, row.message.usage);
  }
  const usage: Record<string, number> = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  for (const counted of last.values()) for (const key of Object.keys(usage)) usage[key]! += counted[key] ?? 0;
  return { calls: last.size, models: [...models], usage };
}

// ---- the spend --------------------------------------------------------------------------------------------------
/** US$ per million tokens: input, output, cache write, cache read. */
type Rate = [number, number, number, number];
/**
 * What the Haiku models the `haiku` alias may name cost, by the name the transcript gives (Anthropic's list prices): a
 * billed call of any other model, another family's above all, is unpriced, and the cap counts unpriced spend as past
 * it. Claude Haiku 5.5's rate is its rate for a prompt of up to 100,000 tokens; a call whose prompt is longer is
 * priced at its longer rate.
 */
export const PRICES: { model: RegExp; rate: Rate; long?: { over: number; rate: Rate } }[] = [
  { model: /^claude-haiku-5-5(-|$)/, rate: [0.1, 0.5, 0.125, 0.01], long: { over: 100_000, rate: [0.5, 2.5, 0.625, 0.05] } },
  { model: /^claude-haiku-4-5(-|$)/, rate: [1, 5, 1.25, 0.1] },
];

export interface Spend {
  usd: number; // what the priced calls cost
  calls: number; // the model calls, each assistant message once
  models: string[];
  unpriced: string[]; // the models of calls with usage that PRICES does not price
  broken: number; // transcript rows that do not parse, each a call the count cannot see
}

const TOKENS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const;

/**
 * The spend of the rows of every transcript the run's sessions wrote: each assistant message's usage counted once, by
 * its id, at its last row, priced by its own model. A row the engine made itself (`<synthetic>`) that used no tokens is
 * no call; any other call whose model is missing or not in PRICES is unpriced.
 */
export function spendOf(rows: Row[], broken = 0): Spend {
  const last = new Map<string, { model: string; usage: Record<string, number | undefined> }>();
  for (const row of rows) {
    const id = row.message?.id;
    if (row.type !== 'assistant' || id === undefined || !row.message?.usage) continue;
    last.set(id, { model: row.message.model ?? '', usage: row.message.usage });
  }
  let usd = 0;
  let calls = 0;
  const models = new Set<string>();
  const unpriced = new Set<string>();
  for (const { model, usage } of last.values()) {
    const tokens = TOKENS.map((key) => usage[key] ?? 0);
    if (model === '<synthetic>' && tokens.every((n) => n === 0)) continue;
    calls += 1;
    models.add(model);
    const price = PRICES.find((p) => p.model.test(model));
    if (price === undefined) {
      unpriced.add(model || '(no model named)');
      continue;
    }
    const prompt = tokens[0]! + tokens[2]! + tokens[3]!;
    const rate = price.long && prompt > price.long.over ? price.long.rate : price.rate;
    usd += tokens.reduce((sum, n, i) => sum + n * rate[i]!, 0) / 1e6;
  }
  return { usd, calls, models: [...models], unpriced: [...unpriced], broken };
}

/**
 * A transcript's rows, and how many of its lines do not parse. While its session runs (`live`), a last line with no
 * newline after it may be one the engine is still writing, and is left out unread; every other line, and that one too
 * once nothing writes, is a row or a broken one.
 */
export function transcriptRows(text: string, live: boolean): { rows: Row[]; broken: number } {
  const lines = text.split('\n');
  const open = lines.pop() ?? ''; // the text after the last newline: '' when the file ends with one
  const rows: Row[] = [];
  let broken = 0;
  const read = (line: string, mayBeOpen: boolean) => {
    if (line.trim() === '') return;
    try {
      rows.push(JSON.parse(line) as Row);
    } catch {
      if (!mayBeOpen) broken += 1;
    }
  };
  for (const line of lines) read(line, false);
  read(open, live);
  return { rows, broken };
}

/** Why the spend stops the run, or null: a row it cannot read or a call no price is known for (the cap fails closed), or the cap passed. */
export function spendBreach(spend: Spend, budget: number): string | null {
  if (spend.broken > 0) return `${spend.broken} transcript row${spend.broken === 1 ? '' : 's'} of the sessions do not parse, so their calls cannot be counted: the run counts that as past its cap`;
  if (spend.unpriced.length > 0) return `the sessions called a model the run cannot price (${spend.unpriced.join(', ')}), which it counts as past its cap`;
  if (spend.usd > budget) return `the sessions' spend, US$${spend.usd.toFixed(4)}, passed the run's cap of US$${budget}`;
  return null;
}

// ---- the timed steps and step 9's evidence ------------------------------------------------------------------------
/** A bound timed from a moment the run saw (`from`): what is left of it, and how long since. */
export function boundFrom(from: number, bound: number, now: () => number = Date.now) {
  return {
    left: () => Math.max(1, bound - (now() - from)),
    elapsed: () => now() - from,
  };
}

/**
 * What is wrong with the log's events since the baseline, step 9's: exactly one, the Done's notice, to the asker alone,
 * its text a notice of the second form (the pinned grammar's, ./task-notice.ts) for that act with the human's words whole
 * and the clause expected.
 */
export function doneNoticeProblems(fresh: LogEvent[], want: { notice: NoticeWant; session: string }): string[] {
  if (fresh.length !== 1) return [`the log holds ${fresh.length} new events, not one: ${fresh.map((e) => `${eventId(e)} (${e.kind})`).join(', ') || 'none'}`];
  const e = fresh[0]!;
  const problems: string[] = [];
  if (e.kind !== 'human' || e.notice !== 'tasks') problems.push(`the new event is a ${e.kind} event marked ${JSON.stringify(e.notice)}, not the board's notice`);
  const read = typeof e.text === 'string' ? readNotice(e.text) : null;
  if (read === null || !noticeIs(read, want.notice)) problems.push(`its text ${JSON.stringify(e.text)} is not the notice of ${JSON.stringify(want.notice)}`);
  const to = Array.isArray(e.to) ? (e.to as { session?: unknown }[]) : [];
  if (to.length !== 1 || to[0]?.session !== want.session) problems.push(`it is addressed to ${JSON.stringify(e.to)}, not the asker ${want.session} alone`);
  return problems;
}

/** An outcome of a task, as `sminos task show --json` holds it. */
export interface Outcome {
  key: string;
  kind: string;
  text?: string;
  wake?: boolean | null;
  shown?: { session: string } | null;
  send?: Record<string, unknown> | null;
}

/** The answers a woken asker's notice may get from its delivery: sminos's PUSHED, those of a wake. */
export const WOKEN_ANSWERS = ['woken', 'woken?'];

/**
 * What is wrong with the outcome a verdict named (its `outcome`), step 9's: the act's own kind and note, shown to the
 * asker, and, where the act woke it, sent as a notice, not for the live alone, to the asker, answered by a wake.
 */
export function outcomeProblems(outcome: Outcome | undefined, want: { key: string; kind: string; text: string; session: string; woke: boolean }): string[] {
  if (outcome === undefined) return [`no outcome ${want.key}`];
  const problems: string[] = [];
  if (outcome.kind !== want.kind || outcome.text !== want.text) problems.push(`${want.key} is a ${outcome.kind} with ${JSON.stringify(outcome.text)}, not a ${want.kind} with ${JSON.stringify(want.text)}`);
  if (outcome.shown?.session !== want.session) problems.push(`${want.key} is shown to ${JSON.stringify(outcome.shown ?? null)}, not ${want.session}`);
  if (want.woke) {
    const send = outcome.send ?? {};
    const expected: Record<string, unknown> = { state: 'sent', how: 'notice', liveOnly: false, session: want.session };
    for (const [key, value] of Object.entries(expected)) if (send[key] !== value) problems.push(`${want.key}'s send has ${key} ${JSON.stringify(send[key])}, not ${JSON.stringify(value)}`);
    if (!WOKEN_ANSWERS.includes(String(send.answer))) problems.push(`${want.key}'s send was answered ${JSON.stringify(send.answer)}, not a wake (${WOKEN_ANSWERS.join(' or ')})`);
  }
  return problems;
}

// ---- B6's steps (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6) -------------------------
/**
 * The set's version from which the B6 steps run: the board's SET_REOPENS (src/shared/task-board/model.ts, held equal by
 * the test). A later set keeps every field and line of 6, so the check is "6 or more" everywhere.
 */
export const SET_B6 = 6;

/**
 * Why the installed command's reader (`sminos task list --json`'s output) is no set the steps can run on, `floor` or
 * later (B6's, or B8's SET_B8); null when it is.
 */
export function readerSetProblem(stdout: string, floor = SET_B6): string | null {
  let read: unknown;
  try {
    read = JSON.parse(stdout);
  } catch {
    return `the installed reader's answer is not JSON: ${JSON.stringify(stdout.slice(0, 200))}`;
  }
  const set = (read as { set?: unknown } | null)?.set;
  if (typeof set !== 'number' || !Number.isInteger(set)) return 'the installed reader gives no set: it is older than the set’s version 6';
  return set >= floor ? null : `the installed reader gives set ${set}, older than the set’s version ${floor}`;
}

/**
 * The command hooks a plugin's hooks.json gives a SessionStart from `source`, in order: each entry whose matcher, a
 * pattern read whole as the engine reads it, matches the source (no matcher, "" and "*" match every source), and each
 * hook of it whose type is `command`.
 */
export function startHookCommands(hooks: unknown, source: string): string[] {
  const entries = (hooks as { hooks?: { SessionStart?: unknown } } | null)?.hooks?.SessionStart;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry: unknown) => {
    const { matcher, hooks: list } = (entry ?? {}) as { matcher?: unknown; hooks?: unknown };
    const pattern = typeof matcher === 'string' ? matcher : '';
    if (pattern !== '' && pattern !== '*' && !new RegExp(`^(?:${pattern})$`).test(source)) return [];
    return (Array.isArray(list) ? list : []).flatMap((hook: unknown) => {
      const { type, command } = (hook ?? {}) as { type?: unknown; command?: unknown };
      return type === 'command' && typeof command === 'string' ? [command] : [];
    });
  });
}

/**
 * The engine's record of a running session, the fields sminos reads of what the engine writes under
 * `<config>/sessions/<pid>.json`: the rig stands in for it, so the plugin's start hooks find the session as an engine's.
 */
export function standInRecord(o: { pid: number; session: string; cwd: string; startedAt: number; inbox?: string }): Record<string, unknown> {
  // B10: an inbox where one is given, named as an engine names its own (`uds:` and the socket's path; sminos's socket_path_of)
  return { pid: o.pid, sessionId: o.session, cwd: o.cwd, startedAt: o.startedAt, kind: 'interactive', entrypoint: 'cli', status: 'idle', ...(o.inbox !== undefined && { messagingSocketPath: `uds:${o.inbox}` }) };
}

/** What the engine hands a SessionStart hook on its standard input. */
export function startPayload(o: { session: string; transcript: string; cwd: string; source: string }): string {
  return JSON.stringify({ session_id: o.session, transcript_path: o.transcript, cwd: o.cwd, hook_event_name: 'SessionStart', source: o.source });
}

/** A task as `sminos task show --json` reads it, as far as what was sent for its outcomes. */
export interface SendingTask {
  id: string;
  outcomes?: { key: string; send?: unknown; shown?: unknown; retold?: unknown }[];
}
/** Each task's outcomes by key, each with what was sent for it (its send, its showing and its retelling, as JSON). */
export type Sendings = Record<string, Record<string, string>>;

export function sendingsOf(tasks: SendingTask[]): Sendings {
  return Object.fromEntries(tasks.map((t) => [t.id, Object.fromEntries((t.outcomes ?? []).map((o) => [o.key, JSON.stringify({ send: o.send ?? null, shown: o.shown ?? null, retold: o.retold ?? null })]))]));
}

/** The board's notices in a project's log: `human` events marked `notice: "tasks"`, whoever they are to. */
export const tasksNotices = (events: LogEvent[]): LogEvent[] => events.filter((e) => e.kind === 'human' && e.notice === 'tasks');

/**
 * What a reopen made that it must not (the composite's A13, by outcome and message, never by equal output): an outcome
 * key a task did not have, one it no longer has, an outcome whose send, showing or retelling moved, and a `tasks`
 * notice, by writer and seq, the log did not hold. [] for none.
 */
export function reopenMadeProblems(before: { sendings: Sendings; log: LogEvent[] }, after: { sendings: Sendings; log: LogEvent[] }): string[] {
  const problems: string[] = [];
  for (const [task, outcomes] of Object.entries(before.sendings)) {
    for (const [key, sent] of Object.entries(outcomes)) {
      const now = after.sendings[task]?.[key];
      if (now === undefined) problems.push(`${task} no longer has its outcome ${key}`);
      else if (now !== sent) problems.push(`${key}: what was sent for it moved, from ${sent} to ${now}`);
    }
  }
  for (const [task, outcomes] of Object.entries(after.sendings)) {
    for (const key of Object.keys(outcomes)) if (before.sendings[task]?.[key] === undefined) problems.push(`${task} has an outcome it did not have: ${key}`);
  }
  for (const e of newEvents(tasksNotices(before.log), tasksNotices(after.log))) problems.push(`the log holds a tasks notice it did not hold: ${eventId(e)}`);
  return problems;
}

/** The writer and seq `sminos say` printed for what it recorded (`recorded <writer>:<seq> in <project>`), or null. */
export function recordedOf(stdout: string): { writer: string; seq: number } | null {
  const m = /^recorded (\S+):(\d+) in /m.exec(stdout);
  return m === null ? null : { writer: m[1]!, seq: Number(m[2]) };
}

/**
 * The log reader's positive control: the rig's own message, said from its shell between the two reads, is what the
 * reader must find after, by writer and seq and its text whole, and not before. Without it, a reader that sees nothing
 * would prove "no new notice" of every reopen. [] when it holds.
 */
export function logControlProblems(before: LogEvent[], after: LogEvent[], control: { writer: string; seq: number; text: string }): string[] {
  const id = `${control.writer}#${control.seq}`;
  if (before.some((e) => eventId(e) === id)) return [`the baseline already held the rig’s own message ${id}, written after it was read`];
  const seen = after.find((e) => eventId(e) === id);
  if (seen === undefined) return [`the log reader did not see the rig’s own message ${id}: what it reads proves nothing about a notice`];
  if (seen.text !== control.text) return [`${id} reads “${String(seen.text)}”, not the rig’s own message`];
  return [];
}

/** The asker in `sminos list --json`'s rows, a stopped member, or what it is instead; null when it is one. */
export function memberProblem(members: { session: string; state: string }[], sid: string): string | null {
  const m = members.find((row) => row.session === sid);
  if (m === undefined) return `${sid} is no member of the scratch project`;
  if (m.state !== 'stopped') return `${sid} is a member but ${m.state}, not stopped: a human’s act on its tasks would not wait for its next start`;
  return null;
}

/**
 * A time the run measured from a press or a command's return, judged against its bound through the load-aware budget
 * (./latency-budget.ts, which e2e/support/latency.ts holds the app's other bounds to): the bound itself on a quiet
 * machine, its loose ceiling on a loaded one, with why. `problem`: the miss, or null.
 */
export function latencyVerdict(label: string, ms: number, budget: number, machine: MachineLoad, started: number, env: Record<string, string | undefined> = process.env) {
  const { ceiling, reason } = budgetVerdict(label, ms, budget, machine, started, env);
  return { ms, ceiling, loosened: reason, problem: ms > ceiling ? `${label}: ${ms} ms, past ${ceiling} ms` : null };
}

/**
 * A reopened withdrawal's history as a card draws it (each event's `data-task-event` and text): the withdrawal, its
 * reason kept, then the reopen, last. Null when it holds; a history holding the reopen alone does not.
 */
export function withdrawnThenReopenedProblem(events: { kind: string | null; text: string }[], want: { reason: string; reopened: string }): string | null {
  const ends = events.slice(-2);
  if (ends.length < 2 || ends[0]!.kind !== 'withdrawn') return `the history ends ${events.slice(-2).map((e) => e.kind).join(', ')}, not withdrawn then the reopen`;
  if (!ends[0]!.text.includes(want.reason)) return `the withdrawal does not keep its reason, “${want.reason}”`;
  if (!ends[1]!.text.includes(want.reopened)) return 'the last event is not the reopen';
  return null;
}

/** `sminos task show`'s text for a reopened withdrawal: a withdrawn line holding its reason, then a reopened line; null when so. */
export function showHistoryProblem(text: string, reason: string): string | null {
  const lines = text.split('\n');
  const withdrawn = lines.findIndex((line) => /^\s+withdrawn\s/.test(line));
  const reopened = lines.findIndex((line) => /^\s+reopened\s/.test(line));
  if (withdrawn < 0) return 'no withdrawn line';
  if (reopened < 0) return 'no reopened line';
  if (withdrawn > reopened) return 'the withdrawn line is not before the reopened one';
  if (!lines[withdrawn]!.includes(reason)) return `the withdrawn line does not keep its reason, “${reason}”`;
  return null;
}

/**
 * A card's head as the board draws it for a task the reader gives (K23): both times in full, from the command's own
 * `createdAt` and `updatedAt`, in the board's words (`words`: its BOARD_WORDS, which the rigs import).
 */
export const cardTimesOf = (task: { createdAt: string; updatedAt?: string | null }, words: { createdAt(when: string): string; updatedAt(when: string): string }): string =>
  `${words.createdAt(formatDateTime(Date.parse(task.createdAt)))} · ${words.updatedAt(formatDateTime(Date.parse(task.updatedAt ?? task.createdAt)))}`;

/**
 * The log's writer ids made fit for evidence that leaves the machine. sminos names a writer `<machine>/<human or a
 * session>`, and a gate uploads the run's output, so no file, step line or assertion's diagnostic carries one raw: each
 * writer the run met has one alias for the whole run (the human's `human-writer`, a session's `session-writer-<n>`), and
 * the machine's name reads `this-machine`. Comparisons stay on the raw ids, in memory; `text` rewrites what is written.
 */
export function writerAliases() {
  const aliases = new Map<string, string>();
  const machines = new Set<string>();
  let sessions = 0;
  const of = (writer: string): string => {
    let alias = aliases.get(writer);
    if (alias === undefined) {
      const at = writer.lastIndexOf('/');
      if (at > 0) machines.add(writer.slice(0, at));
      const human = writer.slice(at + 1) === 'human';
      alias = human && ![...aliases.values()].includes('human-writer') ? 'human-writer' : `${human ? 'human' : 'session'}-writer-${++sessions}`;
      aliases.set(writer, alias);
    }
    return alias;
  };
  const events = (list: LogEvent[]): LogEvent[] => list.map((e) => ({ ...e, writer: of(e.writer) }));
  const text = (written: string): string => {
    let out = written;
    for (const [writer, alias] of [...aliases].sort(([a], [b]) => b.length - a.length)) out = out.split(writer).join(alias);
    for (const machine of [...machines].sort((a, b) => b.length - a.length)) out = out.split(machine).join('this-machine');
    return out;
  };
  return { of, events, text };
}

/**
 * What a reopen step writes of its reads (both rigs' `*-sendings.json`): the sending records and the log before and
 * after, and the rig's own line, every writer id aliased (writerAliases), so the file holds none raw.
 */
export function reopenEvidence(writers: ReturnType<typeof writerAliases>, before: { sendings: Sendings; log: LogEvent[] }, after: { sendings: Sendings; log: LogEvent[] }, ownLine: { writer: string; seq: number; text: string }): string {
  const read = (r: { sendings: Sendings; log: LogEvent[] }) => ({ sendings: r.sendings, log: writers.events(r.log) });
  const shown = { before: read(before), after: read(after), ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
  return writers.text(JSON.stringify(shown, null, 2));
}

/**
 * The run's soft checks that failed (Playwright's `test.info().errors` while the steps ran) as the run's failure, or null:
 * a soft check lets the later steps gather their evidence, and the recorded verdict (`accepted`, `dryPassed`) is still red.
 */
export function softFailure(errors: readonly { message?: string }[]): Error | null {
  if (errors.length === 0) return null;
  return new Error(`${errors.length} soft check${errors.length === 1 ? '' : 's'} failed: ${errors.map((e) => e.message?.split('\n')[0] ?? '(no message)').join('; ')}`);
}

/**
 * What a Done pressed on a stopped asker's card asks of the door, by what the card drew (R/task-board/memory.ts,
 * `wakeChoice`): a wake box, cleared, asks none, and the door tells the asker at its next start; no box, as for an
 * asker whose wake is held (no transcript to resume), sends `wake: null`, which the door reads by the task's class, so
 * a blocking one is told `wake` and the wake stays held.
 */
export const doneFromCard = (boxDrawn: boolean): { wake: false | null; told: 'next-start' | 'wake' } => (boxDrawn ? { wake: false, told: 'next-start' } : { wake: null, told: 'wake' });

/** The lines of `ps -Ao pid=,command=` whose command names `sid`, trimmed: a process started for that session. */
export function namingProcesses(ps: string, sid: string): string[] {
  return ps.split('\n').map((line) => line.trim()).filter((line) => line !== '' && line.includes(sid));
}

// ---- B7's steps (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8) ------------------------------------
/**
 * The name the run's browser, and the app's main by its hook, take for 127.0.0.1, where the rig's https server answers
 * (M8's step 4): a public-looking name, so a frame's fetch of it is a request to the web as a policy judges one.
 */
export const PROBE_NAME = 'board-probe.example';

/** The pinned set's version and digest, as PROVENANCE.md's row for set/ names them (its last two cells). */
export function pinnedSet(provenance: string): { set: number; digest: string } {
  const row = /\|\s*`set\/`\s*\|[^|\n]*\|[^|\n]*\|\s*(\d+)\s*\|\s*`([0-9a-f]{64})`\s*\|/.exec(provenance);
  if (row === null) throw new Error('PROVENANCE.md names no version and digest for set/');
  return { set: Number(row[1]), digest: row[2]! };
}

/**
 * The sets after the pinned one that keep every act of it, each taken only under its own digest: B7's steps run on one
 * as on the pin. B8's M2 moved the pin to set 8 (doperpowers pull request #747, sminos 1.79.0), which B7's steps ran on
 * as a later set before, and B8's M5 to set 9 (#780, sminos 1.90.0). Sets 10 (the Task Board's B10, its M1: doperpowers
 * #786, sminos 1.92.0, what became of a notice) and 11 (B9's M1: #792, sminos 1.94.0, a file a task's words link to
 * copied to the board) were named here under set 9's pin, each changing no act, verdict or line of set 9's; B10's M2
 * moved the pin to set 11, and the hosted store's H8 (T7) to set 12 (#968, sminos 1.132.0, when an act was pressed and
 * which deferral it was drawn over); none is named after it. A set is added here by its digest, never by a range of versions,
 * since a later set may drop or change an act.
 */
export const LATER_SETS: readonly { set: number; digest: string }[] = [];

/**
 * Why the installed board is not one the run holds it to, or null (M8's refusal): its reader (`sminos task list
 * --json`'s output) gives the version of one of the `held` sets (the pin, then LATER_SETS), and the set its plugin
 * ships (`types/tasks/MANIFEST.json`) is of that version under that set's digest. Never a plugin's version: a later
 * release may ship the same set.
 */
export function releasedSetProblem(reader: string, manifest: string, held: readonly { set: number; digest: string }[]): string | null {
  const names = held.map((h) => h.set).join(' or ');
  let read: unknown;
  try {
    read = JSON.parse(reader);
  } catch {
    return `the installed reader’s answer is not JSON: ${JSON.stringify(reader.slice(0, 200))}`;
  }
  const set = (read as { set?: unknown } | null)?.set;
  if (typeof set !== 'number' || !Number.isInteger(set)) return 'the installed reader gives no set';
  const want = held.find((h) => h.set === set);
  if (want === undefined) return `the installed reader gives set ${set}, not ${names}`;
  let shipped: { version?: unknown; digest?: unknown } | null;
  try {
    shipped = JSON.parse(manifest) as { version?: unknown; digest?: unknown } | null;
  } catch {
    return 'the installed plugin’s types/tasks/MANIFEST.json is not JSON';
  }
  if (shipped?.version !== want.set) return `the installed set is of version ${String(shipped?.version)}, not the reader’s ${want.set}`;
  if (shipped.digest !== want.digest) return `the installed set’s digest ${String(shipped.digest)}, not set ${want.set}’s ${want.digest}`;
  return null;
}

/**
 * The last sminos release before B7's M1 (sminos 1.73.0, the set at version 6): its release commit in doperpowers, the
 * merge of pull request #702, whose sminos/ the rigs take from their clone by `git archive` and run by path (M8's step
 * 10, Z.l: a real older sminos over a store the released one wrote).
 */
export const OLDER_SMINOS = { version: '1.73.0', commit: 'd2e1c5e9ff2a294d017c862231fd11c5b709a1ef', set: 6 } as const;

/** An older sminos release a rig runs by path: its plugin.json's version, its release commit in doperpowers, its set's version. */
export interface OlderRelease {
  readonly version: string;
  readonly commit: string;
  readonly set: number;
}

/** Why an archived sminos is not `which` (OLDER_SMINOS unless another is named), or null: its plugin.json's version, and the version of the set it ships. */
export function olderSminosProblem(plugin: string, manifest: string, which: OlderRelease = OLDER_SMINOS): string | null {
  let version: unknown;
  let set: unknown;
  try {
    version = (JSON.parse(plugin) as { version?: unknown } | null)?.version;
    set = (JSON.parse(manifest) as { version?: unknown } | null)?.version;
  } catch {
    return 'the archived plugin.json or its set’s MANIFEST.json is not JSON';
  }
  if (version !== which.version) return `the archived sminos is ${String(version)}, not ${which.version}`;
  if (set !== which.set) return `the archived sminos ships the set’s version ${String(set)}, not ${which.set}`;
  return null;
}

/** The path `sminos task show`'s text prints for the file `id`, under the sminos home `home` it was run over, or null. */
export function shownFilePath(text: string, home: string, id: string): string | null {
  const escaped = `${home}/tasks/files/${id}.`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)(${escaped}[a-z0-9]+)(?=\\s|$)`, 'm').exec(text)?.[1] ?? null;
}

// ---- B8's steps (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M3's Concrete Steps) ---------------------
/**
 * The set's version from which B8's steps run: the board's SET_DEFERS (src/shared/task-board/model.ts, held equal by
 * the test), the door that takes `defer` and `undefer` and readers that give a deferral.
 */
export const SET_B8 = 8;

/**
 * The two zones of the day's turn (L22), each a whole number of hours from UTC with no summer time: a deferral made
 * from the rig's shell under the first, until the day after its date, stands while the daemon reads under the first,
 * and has come under the second, whose date is always at least one day on (26 hours ahead of the first).
 */
export const ZONES = { behind: { name: 'Etc/GMT+12', hours: -12 }, ahead: { name: 'Pacific/Kiritimati', hours: 14 } } as const;

/** The date, YYYY-MM-DD, at the moment `now` in the zone `hours` from UTC. */
export const dayInZone = (now: number, hours: number): string => new Date(now + hours * 3_600_000).toISOString().slice(0, 10);

/** How long from `now` until the date turns in the zone `hours` from UTC: a step that must not see it turn waits that out. */
export const msToZoneMidnight = (now: number, hours: number): number => 86_400_000 - ((((now + hours * 3_600_000) % 86_400_000) + 86_400_000) % 86_400_000);

/** The calendar day after `day` (YYYY-MM-DD). */
export const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * The day's turn at `now` (L22): the date under each zone, and the day the deferral names, the day after the first
 * zone's. `turns`: the deferral stands under the first zone (its day after that zone's date) and has come under the
 * second (its day not after that zone's date), which a 26 hours' lead always gives.
 */
export function zoneTurn(now: number): { behind: string; ahead: string; until: string; turns: boolean } {
  const behind = dayInZone(now, ZONES.behind.hours);
  const ahead = dayInZone(now, ZONES.ahead.hours);
  const until = dayAfter(behind);
  return { behind, ahead, until, turns: until > behind && until <= ahead };
}

/** An outcome of a deferral, as `sminos task show --json` holds it (§38). */
export interface DeferOutcome extends Outcome {
  form?: number;
  deferred?: { until: string | null } | null;
}

/**
 * What is wrong with the outcome a `defer` made (§38): a comment's kind with the note, form 4, its `deferred` naming
 * the day; and what was sent for it, as `sent` says: `live`, a notice sent to the asker for the live alone (a running
 * asker told `now`, the line's wake not true); `none`, nothing sent and nothing due (an asker told at its next start).
 */
export function deferOutcomeProblems(outcome: DeferOutcome | undefined, want: { key: string; until: string | null; text: string; session: string; sent: 'live' | 'none' }): string[] {
  if (outcome === undefined) return [`no outcome ${want.key}`];
  const problems: string[] = [];
  if (outcome.kind !== 'comment' || outcome.text !== want.text) problems.push(`${want.key} is a ${outcome.kind} with ${JSON.stringify(outcome.text)}, not a deferral’s comment with ${JSON.stringify(want.text)}`);
  if (outcome.form !== 4) problems.push(`${want.key} is of form ${JSON.stringify(outcome.form ?? null)}, not 4`);
  if (outcome.deferred?.until !== want.until) problems.push(`${want.key}’s deferral names ${JSON.stringify(outcome.deferred ?? null)}, not until ${JSON.stringify(want.until)}`);
  if (want.sent === 'none') {
    if (outcome.send !== null && outcome.send !== undefined) problems.push(`${want.key} has a sending, ${JSON.stringify(outcome.send)}, where nothing is sent or due`);
    return problems;
  }
  const send = outcome.send ?? {};
  const expected: Record<string, unknown> = { state: 'sent', how: 'notice', liveOnly: true, session: want.session };
  for (const [key, value] of Object.entries(expected)) if (send[key] !== value) problems.push(`${want.key}'s send has ${key} ${JSON.stringify(send[key])}, not ${JSON.stringify(value)}`);
  return problems;
}

/**
 * What is wrong with a start line's text (the plugin's start hooks' output, or a session's start context): each act it
 * must name named whole (`deferred t9`, `marked t7 done`: not a longer id's), and none of `forbidden` (titles, notes).
 */
export function startNamesProblems(text: string, named: readonly string[], forbidden: readonly string[]): string[] {
  const whole = (act: string) => new RegExp(`(?<![\\w])${act.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`).test(text);
  return [...named.filter((act) => !whole(act)).map((act) => `it does not name “${act}”`), ...forbidden.filter((words) => words !== '' && text.includes(words)).map((words) => `it holds “${words}”`)];
}

/**
 * What a row under Later says of a deferral to `day` (K47), as the surface draws it on this machine's clock and zone at
 * `now`: the board's `untilRow` words (BOARD_WORDS's, which a rig hands in: this module stays out of the renderer's
 * project) over the day's short date, "Dec 10", its year where that is not `now`'s, as the board's `laterDay` makes it.
 */
export function untilRowOf(day: string, now: number, untilRow: (shown: string) => string): string {
  const [year, month, date] = day.split('-').map(Number);
  return untilRow(formatShortDate(new Date(year!, month! - 1, date!).getTime(), now));
}

/** The page's title over `blocking` open blocking tasks (K18): `(2) Tasks`, or `Tasks` alone over none. */
export const pageTitleOf = (blocking: number): string => (blocking > 0 ? `(${blocking}) Tasks` : 'Tasks');

/**
 * The last line of a door verb's standard output as its verdict (`sminos task defer` and `undefer`, as `human_act`
 * prints it), or null where that line is no JSON object: a verb that prints words, as `revise` does, has no verdict.
 */
export function verdictLine(stdout: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(stdout.trim().split('\n').at(-1) ?? '');
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A command of B8's terminal step and what it must answer: its exit, and its verdict's members or the line it prints. */
export interface ShellDeferral {
  name: string;
  args: string[];
  asAsker: boolean; // run inside the asker's session (a revise), not from the terminal the door verbs need
  asSecond?: boolean; // run inside the second member's session (a door verb it is refused), M6's
  exit: number;
  verdict?: Record<string, unknown>;
  printed?: string;
}

/**
 * B8's terminal step (Concrete Steps' 8), the same in both rigs: `defer` applied, `undefer` applied, `undefer` again
 * answered `open` (exit 3), a revise by the asker printing its revision, then `defer` at the read revision answered
 * `stale` at the new one, and a past day answered `until-past`.
 */
export const shellDeferrals = (task: string, until: string, title: string): ShellDeferral[] => [
  { name: 'defer', args: ['task', 'defer', `${task}@1`, '--until', until], asAsker: false, exit: 0, verdict: { act: 'defer', verdict: 'applied', task } },
  { name: 'undefer', args: ['task', 'undefer', task], asAsker: false, exit: 0, verdict: { act: 'undefer', verdict: 'applied', task } },
  { name: 'undefer-again', args: ['task', 'undefer', task], asAsker: false, exit: 3, verdict: { act: 'undefer', verdict: 'open', task } },
  { name: 'revise', args: ['task', 'revise', task, '--title', title], asAsker: true, exit: 0, printed: `${task} revision 2` },
  { name: 'stale', args: ['task', 'defer', `${task}@1`], asAsker: false, exit: 3, verdict: { act: 'defer', verdict: 'stale', task, revision: 2 } },
  { name: 'until-past', args: ['task', 'defer', `${task}@2`, '--until', '2020-01-01'], asAsker: false, exit: 3, verdict: { act: 'defer', verdict: 'refused', reason: 'until-past' } },
];

/** What a command of the terminal step answered that it should not have: its exit, then its verdict's members or its printed line. */
export function shellDeferralProblems(want: ShellDeferral, got: { status: number | null; stdout: string; stderr: string }): string[] {
  const problems: string[] = [];
  if (got.status !== want.exit) problems.push(`${want.name}: exit ${got.status}, not ${want.exit}${got.stderr.trim() === '' ? '' : ` (${got.stderr.trim().split('\n').at(-1)})`}`);
  if (want.printed !== undefined && got.stdout.trim().split('\n').at(-1) !== want.printed) problems.push(`${want.name}: printed ${JSON.stringify(got.stdout.trim())}, not ${JSON.stringify(want.printed)}`);
  if (want.verdict !== undefined) {
    const answer = verdictLine(got.stdout);
    if (answer === null) problems.push(`${want.name}: no verdict on its last line`);
    else for (const [name, value] of Object.entries(want.verdict)) if (answer[name] !== value) problems.push(`${want.name}: ${name} ${JSON.stringify(answer[name])}, not ${JSON.stringify(value)}`);
  }
  return problems;
}

/** What a shell command of a terminal step answered: its exit, its verdict where its last line is one, and that line. */
export type ShellRan = Record<string, { status: number | null; answer: Record<string, unknown> | null; printed: string }>;

/**
 * A terminal step's commands run through a rig's shell, in order, each held to its own exit and answer
 * (`shellDeferralProblems`), each in the session it names (the asker's, or the second member's) or none; `after` runs
 * once the command named `afterName` has returned (the board read within two seconds of it). Answers what each command
 * answered, as evidence, and stops at the first command that answered wrong.
 */
export async function runShellSteps<T>(
  shell: (args: string[], extra: Record<string, string>) => Promise<{ status: number | null; stdout: string; stderr: string }>,
  wants: readonly ShellDeferral[],
  o: { asker: Record<string, string>; second?: Record<string, string>; afterName: string; after(returnedAt: number): Promise<T> },
): Promise<{ ran: ShellRan; after: T }> {
  const ran: ShellRan = {};
  let after: { value: T } | null = null;
  for (const want of wants) {
    const got = await shell(want.args, want.asAsker ? o.asker : want.asSecond === true ? (o.second ?? {}) : {});
    const returnedAt = Date.now();
    ran[want.name] = { status: got.status, answer: verdictLine(got.stdout), printed: got.stdout.trim().split('\n').at(-1) ?? '' };
    const problems = shellDeferralProblems(want, got);
    if (problems.length > 0) throw new Error(`the terminal step: ${problems.join('; ')}`);
    if (want.name === o.afterName) after = { value: await o.after(returnedAt) };
  }
  return { ran, after: after!.value };
}

/**
 * B8's terminal step run through a rig's shell, in order, each command's answer held to `shellDeferrals`'; `afterDefer`
 * runs once the first `defer` has returned (the board read within two seconds of it).
 */
export async function runShellDeferrals<T>(
  shell: (args: string[], extra: Record<string, string>) => Promise<{ status: number | null; stdout: string; stderr: string }>,
  o: { task: string; until: string; title: string; asker: Record<string, string>; afterDefer(returnedAt: number): Promise<T> },
): Promise<{ ran: ShellRan; afterDefer: T }> {
  const { ran, after } = await runShellSteps(shell, shellDeferrals(o.task, o.until, o.title), { asker: o.asker, afterName: 'defer', after: o.afterDefer });
  return { ran, afterDefer: after };
}

// ---- B8's M6 steps (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M6's Concrete Steps) -----------------
/**
 * The set's version from which M6's steps run: the board's SET_DISMISS (src/shared/task-board/model.ts, held equal by
 * the test), the door that takes a `dismiss`, a session's `done` and any session's `reopen`, and readers that say who
 * closed a task.
 */
export const SET_B8_CLOSERS = 9;

/** The session a session's done or reopen records (§43): its thread, the session, its alias and project. */
export interface Closer {
  thread: string | null;
  session: string;
  alias: string | null;
  project: string | null;
}

/** A closing as `sminos task show --json` gives it: from the set's version 9 with its closer and the dismissal's mark. */
export interface StoreClosing {
  how: string;
  seq: number;
  at: string;
  text: string;
  by?: Closer;
  dismissed?: boolean;
}

/** An outcome as `show --json` gives it at the set's version 9: who made another session's done or reopen, null for the human's. */
export interface CloserOutcome extends DeferOutcome {
  revision?: number;
  by?: Closer | null;
}

/** A task as `show --json` gives it at the set's version 9, as far as how it closed and who closed it. */
export interface ClosedStoreTask {
  id: string;
  state: string;
  revision: number;
  closed?: StoreClosing | null;
  closings?: StoreClosing[];
  outcomes?: CloserOutcome[];
  deferred?: unknown;
}

/** How `sminos task show` writes a session (`_who`): its alias, or the first eight of its id in brackets. */
export const showWho = (by: Pick<Closer, 'session' | 'alias'>): string => by.alias ?? `[${by.session.slice(0, 8)}]`;

/**
 * What is wrong with a task a session marked done (§43): done, its closing the session's with the note; where the
 * session was its target (`own`), no outcome made and the closing last in `closings`; else one outcome made that
 * `before` (the task's outcome keys before the done) did not hold, answered as `made`.
 */
export function sessionDoneProblems(task: ClosedStoreTask, want: { session: string; text: string; own: boolean; before: readonly string[] }): { problems: string[]; made: CloserOutcome | null } {
  const problems: string[] = [];
  if (task.state !== 'done') problems.push(`${task.id} is ${task.state}, not done`);
  const c = task.closed ?? null;
  if (c === null || c.how !== 'done' || c.text !== want.text) problems.push(`${task.id}’s closing is ${JSON.stringify(c)}, not a done with ${JSON.stringify(want.text)}`);
  if (c?.by?.session !== want.session) problems.push(`${task.id}’s closing names ${JSON.stringify(c?.by ?? null)}, not the session ${want.session}`);
  if (c?.dismissed === true) problems.push(`${task.id}’s closing is marked dismissed`);
  const fresh = (task.outcomes ?? []).filter((o) => !want.before.includes(o.key));
  if (want.own) {
    if (fresh.length > 0) problems.push(`${task.id}, the session’s own done, made outcomes: ${fresh.map((o) => o.key).join(', ')}`);
    const last = (task.closings ?? []).at(-1);
    if (last === undefined || last.by?.session !== want.session || last.text !== want.text || (c !== null && last.seq !== c.seq)) problems.push(`${task.id}’s last closing kept is ${JSON.stringify(last ?? null)}, not the session’s own done`);
    return { problems, made: null };
  }
  if (fresh.length !== 1) problems.push(`${task.id} has ${fresh.length} new outcomes, not one: ${fresh.map((o) => o.key).join(', ') || 'none'}`);
  return { problems, made: fresh.length === 1 ? fresh[0]! : null };
}

/**
 * What is wrong with the outcome another session's done or reopen made (§43): a done's with the note, form 5, or a
 * reopen's, a comment's kind with no words and no wake, form 6 at `revision`; its `by` the session; and sent to the
 * asker as a notice, for the live alone where `liveOnly` (a reopen's always, a done's of a task that is not blocking),
 * else one that can wake.
 */
export function sessionOutcomeProblems(o: CloserOutcome | null | undefined, want: { kind: 'session-done'; by: string; asker: string; text: string; blocking: boolean } | { kind: 'session-reopen'; by: string; asker: string; revision: number }): string[] {
  if (o === null || o === undefined) return ['no outcome was made'];
  const problems: string[] = [];
  const done = want.kind === 'session-done';
  const expected: Record<string, unknown> = done ? { kind: 'done', text: want.text, form: 5, wake: want.blocking } : { kind: 'comment', text: '', form: 6, wake: false, revision: want.revision };
  for (const [key, value] of Object.entries(expected)) if ((o as unknown as Record<string, unknown>)[key] !== value) problems.push(`${o.key} has ${key} ${JSON.stringify((o as unknown as Record<string, unknown>)[key])}, not ${JSON.stringify(value)}`);
  if (o.by?.session !== want.by) problems.push(`${o.key} names ${JSON.stringify(o.by ?? null)}, not the session ${want.by}`);
  const send = o.send ?? {};
  const sent: Record<string, unknown> = { state: 'sent', how: 'notice', session: want.asker, liveOnly: done ? !want.blocking : true };
  for (const [key, value] of Object.entries(sent)) if (send[key] !== value) problems.push(`${o.key}'s send has ${key} ${JSON.stringify(send[key])}, not ${JSON.stringify(value)}`);
  return problems;
}

/**
 * What is wrong with a task the human dismissed (§43): done, its closing marked dismissed with the note and no closer,
 * the same closing last in `closings`, and no deferral standing.
 */
export function dismissedProblems(task: ClosedStoreTask, want: { text: string }): string[] {
  const problems: string[] = [];
  if (task.state !== 'done') problems.push(`${task.id} is ${task.state}, not done`);
  const c = task.closed ?? null;
  if (c === null || c.how !== 'done' || c.dismissed !== true || c.text !== want.text) problems.push(`${task.id}’s closing is ${JSON.stringify(c)}, not a dismissal with ${JSON.stringify(want.text)}`);
  if (c?.by !== undefined) problems.push(`${task.id}’s dismissal names a session, ${JSON.stringify(c.by)}`);
  const last = (task.closings ?? []).at(-1);
  if (last === undefined || last.dismissed !== true || last.text !== want.text || (c !== null && last.seq !== c.seq)) problems.push(`${task.id}’s last closing kept is ${JSON.stringify(last ?? null)}, not the dismissal`);
  if (task.deferred !== undefined && task.deferred !== null) problems.push(`${task.id} still holds a deferral`);
  return problems;
}

/**
 * What `sminos task show`, as text, must say of how a task closed (§43): another session's or a session's own done,
 * "done by" the session as it writes one and the history's done line by it with the note; a dismissal, that the human
 * dismissed it and nobody was told, and its history line with the note.
 */
export function showClosedProblems(text: string, want: { who: string; note: string } | { dismissed: true; note: string }): string[] {
  const quoted = `"${want.note}"`;
  const lines = text.split('\n');
  if ('dismissed' in want) {
    const problems = text.includes('done, dismissed by the human: nobody was told') ? [] : ['it does not say the human dismissed it and nobody was told'];
    if (!lines.some((line) => /^\s*dismissed\s/.test(line) && line.endsWith(quoted))) problems.push(`no history line “dismissed … ${quoted}”`);
    return problems;
  }
  const problems = text.includes(`, done by ${want.who}`) ? [] : [`its second line does not say “done by ${want.who}”`];
  if (!lines.some((line) => /^\s*done\s/.test(line) && line.includes(`  by ${want.who}  `) && line.endsWith(quoted))) problems.push(`no history line “done … by ${want.who} ${quoted}”`);
  return problems;
}

/** The outcome keys `after` holds that `before` did not, task by task (what an act made). */
export function newOutcomeKeys(before: Sendings, after: Sendings): { task: string; key: string }[] {
  return Object.entries(after).flatMap(([task, outcomes]) => Object.keys(outcomes).filter((key) => before[task]?.[key] === undefined).map((key) => ({ task, key })));
}

/** What moved of what was sent for the outcomes `before` held: one gone, or its send, showing or retelling changed. [] for none. */
export function movedSendingProblems(before: Sendings, after: Sendings): string[] {
  return Object.entries(before).flatMap(([task, outcomes]) =>
    Object.entries(outcomes).flatMap(([key, sent]) => {
      const now = after[task]?.[key];
      return now === undefined ? [`${task} no longer has its outcome ${key}`] : now !== sent ? [`${key}: what was sent for it moved, from ${sent} to ${now}`] : [];
    }),
  );
}

/** The events whose text holds any of `words` (a session's note or comment, which no notice and no event quotes): each by writer and seq. */
export function wordsInLogProblems(events: LogEvent[], words: readonly string[]): string[] {
  return events.flatMap((e) => (typeof e.text === 'string' ? words.filter((w) => w !== '' && (e.text as string).includes(w)).map((w) => `${eventId(e)} holds “${w}”`) : []));
}

/** What a step reads before and after an act: every task's sendings and the log, read together. */
export interface MadeReading {
  sendings: Sendings;
  log: LogEvent[];
}

/** The rig's own line, said from its shell between a step's two readings (logControlProblems). */
export interface ControlLine {
  writer: string;
  seq: number;
  text: string;
}

/** The one outcome key `task` holds that `before` did not (what an act made of it), or what is wrong instead. */
export function oneMadeKey(before: Sendings, task: SendingTask): { key: string | null; problems: string[] } {
  const made = (task.outcomes ?? []).map((o) => o.key).filter((key) => before[task.id]?.[key] === undefined);
  return made.length === 1 ? { key: made[0]!, problems: [] } : { key: null, problems: [`${task.id} has ${made.length} new outcomes, not one: ${made.join(', ') || 'none'}`] };
}

/**
 * What is wrong where an act must have made nothing between two readings (M6's steps 4 to 7, both rigs): the log
 * reader calibrated by the rig's own line (logControlProblems), and no outcome key, sending record or `tasks` notice
 * made or moved (reopenMadeProblems). [] for none.
 */
export function nothingMadeProblems(before: MadeReading, after: MadeReading, ownLine: ControlLine): string[] {
  return [...logControlProblems(before.log, after.log, ownLine), ...reopenMadeProblems(before, after)];
}

/**
 * What is wrong with what another session's done or reopen made between two readings (M6's steps 3 and 7, both rigs):
 * the outcome `key` of `task` and no other, no sending record moved, the log reader calibrated by the rig's own line,
 * and one new `tasks` notice, the act's form for `task`, to the asker alone (doneNoticeProblems). [] for none.
 */
export function sessionActMadeProblems(before: MadeReading, after: MadeReading, ownLine: ControlLine, want: { task: string; key: string; kind: 'session-done' | 'session-reopen'; asker: string }): string[] {
  const made = newOutcomeKeys(before.sendings, after.sendings);
  const one = made.length === 1 && made[0]!.task === want.task && made[0]!.key === want.key;
  return [
    ...(one ? [] : [`the outcomes made are ${JSON.stringify(made)}, not ${want.key} of ${want.task} alone`]),
    ...movedSendingProblems(before.sendings, after.sendings),
    ...logControlProblems(before.log, after.log, ownLine),
    ...doneNoticeProblems(tasksNotices(newEvents(before.log, after.log)), { notice: { kind: want.kind, task: want.task, words: '', clause: 'asker', agent: null }, session: want.asker }),
  ];
}

/** A card's history entry as a rig reads it from the drawn card: its kind, its closer where it has one, its text, and whether a line on a sending stands under it. */
export interface DrawnEntry {
  kind: string | null;
  closer: string | null;
  text: string;
  sent: boolean;
}

/**
 * What is wrong with the history of a task another session reopened (K56, K59): an entry for the closing the reopen
 * undid, of `closer` and holding each of `closing`'s words; after it, the reopen's comment; and under that, where
 * `sent`, the line on what was sent. [] when it reads so.
 */
export function reopenedHistoryProblems(history: readonly DrawnEntry[], want: { closer: string; closing: readonly string[]; comment: string; sent?: boolean }): string[] {
  const drawn = history.map((e) => (e.closer === null ? e.kind : `${e.kind} (${e.closer})`)).join(', ') || 'nothing';
  const closedAt = history.findIndex((e) => e.kind === 'closed' && e.closer === want.closer && want.closing.every((w) => e.text.includes(w)));
  const commentAt = history.findIndex((e) => e.kind === 'agent' && e.text.includes(want.comment));
  if (closedAt < 0) return [`no ${want.closer} closing holding ${JSON.stringify(want.closing)} in the history: ${drawn}`];
  if (commentAt < 0) return [`no comment holding “${want.comment}” in the history: ${drawn}`];
  if (commentAt < closedAt) return [`the comment stands before the closing it undid: ${drawn}`];
  if (want.sent === true && !history[commentAt]!.sent) return ['no line on what was sent stands under the comment'];
  return [];
}

/**
 * What is wrong with a start line's sentence that begins `head` ("Other sessions marked tasks you assigned done: ", …):
 * the line is there and its list names each of `named` whole (the ids, before ". Read one" or "(and …"); and no
 * sentence of the text names any of `absent` as a whole id.
 */
export function startSentenceProblems(text: string, head: string, named: readonly string[], absent: readonly string[] = []): string[] {
  const line = text.split('\n').find((l) => l.includes(head));
  const problems: string[] = [];
  if (line === undefined) problems.push(`no sentence “${head.trim()}”`);
  else {
    const list = line.slice(line.indexOf(head) + head.length).split(/\. Read one| \(and /)[0]!.split('; ').map((id) => id.trim());
    for (const id of named) if (!list.includes(id)) problems.push(`“${head.trim()}” does not name ${id}: ${JSON.stringify(list)}`);
  }
  for (const id of absent) if (new RegExp(`(?<![\\w])${id}(?![\\w])`).test(text)) problems.push(`it names ${id}`);
  return problems;
}

/** The start line's sentences for other sessions' acts (§44), as sminos writes them. */
export const OTHERS_DONE = 'Other sessions marked tasks you assigned done: ';
export const OTHERS_REOPENED = 'Other sessions reopened tasks you assigned: ';

/**
 * M6's terminal step (Concrete Steps' 8), the same in both rigs: the human's `dismiss` of the task reopened at revision
 * 2, applied; again, `closed`; the second member's `dismiss` refused inside its session (exit 3, no verdict); the asker's
 * revise of the third task, printing its revision 3; then a `dismiss` of it at revision 2 answered `stale` at 3.
 */
export const shellDismissals = (o: { dismissed: string; refused: string; stale: string }): ShellDeferral[] => [
  { name: 'dismiss', args: ['task', 'dismiss', `${o.dismissed}@2`], asAsker: false, exit: 0, verdict: { act: 'dismiss', verdict: 'applied', task: o.dismissed, state: 'done' } },
  { name: 'dismiss-again', args: ['task', 'dismiss', `${o.dismissed}@2`], asAsker: false, exit: 3, verdict: { act: 'dismiss', verdict: 'closed', task: o.dismissed } },
  { name: 'dismiss-in-a-session', args: ['task', 'dismiss', o.refused], asAsker: false, asSecond: true, exit: 3 },
  { name: 'revise', args: ['task', 'revise', o.stale, '--title', 'x'], asAsker: true, exit: 0, printed: `${o.stale} revision 3` },
  { name: 'stale', args: ['task', 'dismiss', `${o.stale}@2`], asAsker: false, exit: 3, verdict: { act: 'dismiss', verdict: 'stale', task: o.stale, revision: 3 } },
];

// ---- B10's step (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2's Gate) ---------------------------
/**
 * The set's version from which B10's step runs: the readers give each outcome its `delivery` (B10's M1, doperpowers
 * #786).
 */
export const SET_B10 = 10;

/** A delivery as a reader of the set's version 10 or more gives it on an outcome. */
export interface StoreDelivery {
  state: string;
  at: string | null;
  answer: string | null;
}

const STORE_TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;

/**
 * What is wrong with a notice's outcome once delivered, as `task show --json` gives it (the step's middle): its sending a
 * notice to `asker`, recorded `sent`, and its `delivery` delivered, at a time in the store's form no earlier than the act
 * (the outcome's own time: a push made inside the door's call is settled before the sending's time is stamped), with
 * sminos's word for a push (`sent`, or `sent?` where the push could not be confirmed).
 */
export function deliveredProblems(o: { key: string; at?: string; send?: Record<string, unknown> | null; delivery?: StoreDelivery | null } | undefined, want: { asker: string }): string[] {
  if (o === undefined) return ['no such outcome'];
  const problems: string[] = [];
  const send = o.send ?? null;
  if (send === null || send.state !== 'sent' || send.how !== 'notice' || send.session !== want.asker) problems.push(`${o.key}'s send is ${JSON.stringify(send)}, not a notice sent to ${want.asker}`);
  const d = o.delivery ?? null;
  if (d === null) return [...problems, `${o.key} carries no delivery`];
  if (d.state !== 'delivered') problems.push(`${o.key}'s delivery is ${d.state}, not delivered`);
  if (typeof d.at !== 'string' || !STORE_TIME.test(d.at)) problems.push(`${o.key}'s delivery has no time in the store's form: ${JSON.stringify(d.at)}`);
  else if (typeof o.at === 'string' && d.at < o.at) problems.push(`${o.key} was delivered at ${d.at}, before its act at ${o.at}`);
  if (d.answer !== 'sent' && d.answer !== 'sent?') problems.push(`${o.key}'s delivery says ${JSON.stringify(d.answer)}, not sminos's word for a push`);
  return problems;
}

/** A time as `sminos task show` prints a delivery's (sminos_tasks.local_time): `YYYY-MM-DD HH:MM` in the machine's zone. */
export function showTime(iso: string): string {
  const at = new Date(Date.parse(iso));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

/**
 * The line a card draws under an act whose notice was delivered at `at` to `who` (B10's K68), as a pattern of the whole
 * line: its clock time where `at` is `now`'s day, else its day and clock time, as the history's times are drawn, both in
 * `timeZone` (the drawing renderer's; this process's where none is given); any space in the time matched by any space,
 * since an ICU build may write a narrow one before AM or PM.
 */
export function deliveredLine(line: (who: string, at: string) => string, who: string, at: string, now: number = Date.now(), timeZone?: string): RegExp {
  const ms = Date.parse(at);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = day.format(ms) === day.format(now);
  // date-format.ts's clock and dayTime, in the zone asked
  const time = new Intl.DateTimeFormat(DISPLAY_LOCALE, { timeZone, ...(today ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' }).format(ms);
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const [head, tail] = line(who, '\u0000').split('\u0000') as [string, string];
  return new RegExp(`^${escape(head)}${escape(time).replace(/\s/g, '\\s')}${escape(tail)}$`);
}

// ---- B9's steps (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3's Concrete Steps) ---------------
/**
 * The set's version from which B9's steps run: the board's SET_LINKS (src/shared/task-board/model.ts, held equal by the
 * test), the writer that copies a file a task's words link (`<id>.linked`) and readers that give its records.
 */
export const SET_B9 = 11;

/**
 * The sminos of the commit before B9's M1 merged (N16: the set's version before the links version, whatever it is):
 * the first parent of doperpowers' merge of pull request #792, sminos 1.93.0 at the set's version 10, which B9's step 8
 * takes from the rigs' clone by `git archive` and runs by path over the store the released one wrote.
 */
export const PRE_LINKS_SMINOS: OlderRelease = { version: '1.93.0', commit: '81c864839b7e675f800c2d2cf750b4f9b923149b', set: 10 };

/** The reason §49 gives for a place the board never copies from. */
export const NEVER_COPIED = 'the board never copies from there';

/**
 * The first task's body (Concrete Steps' 1): a link to the report at its third line; the console's picture as a Markdown
 * image, unless `picture` is false (step 7's revise, which leaves the picture's copy named by nothing); and links to a
 * file that is not there, a folder, the key under the home and the project's `.env`, none of which the writer copies.
 */
export const b9Body = (picture = true): string =>
  [
    'Read [the report](docs/report.md#L3) before the review.',
    '',
    ...(picture ? ['![the console](shots/console.png)', ''] : []),
    'These stay on this Mac: [the gone notes](notes/gone.md), [the build](build/), [the key](~/.ssh/config) and [the env](.env).',
    '',
  ].join('\n');

/** The comment of step 4: the recording by its absolute path, and the PDF by a relative one. */
export const b9Comment = (recording: string): string => `The [recording](${recording}) of the run, and [the paper](paper.pdf).`;

/** What a command's standard error said of the files its words link (§49's lines), each kind in the order said. */
export interface LinkedSaid {
  copied: string[]; // the paths the `copied` line names
  notCopied: { path: string; why: string }[]; // a line each for a link not copied, with its reason
  kept: string[]; // a line each for a copy kept from before, the file not read now (a revise's, N14)
  other: string[]; // a `linked:` line of none of these forms
}

/** §49's lines read from a command's standard error; a line that does not begin `linked: ` is not one of them. */
export function linkedSaid(stderr: string): LinkedSaid {
  const said: LinkedSaid = { copied: [], notCopied: [], kept: [], other: [] };
  for (const line of stderr.split('\n')) {
    if (!line.startsWith('linked: ')) continue;
    const notCopied = /^linked: not copied, (.+?): (.+)\. Its link opens in the MAWS app only$/.exec(line);
    const kept = /^linked: kept the copy of (.+?) made .+?: the file could not be read now \(.*\)$/.exec(line);
    if (line.startsWith('linked: copied ')) said.copied.push(...[...line.slice('linked: copied '.length).matchAll(/(.+?) \([^)]*\)(?:, |$)/g)].map((m) => m[1]!));
    else if (notCopied) said.notCopied.push({ path: notCopied[1]!, why: notCopied[2]! });
    else if (kept) said.kept.push(kept[1]!);
    else said.other.push(line);
  }
  return said;
}

/** A link not copied as step 1 and step 5 expect it: its path, and its reason without the error's text in brackets. */
export const notCopiedOf = (said: LinkedSaid) => said.notCopied.map((n) => [n.path, n.why.replace(/ \(.*\)$/, '')]);

/** The four links of b9Body that are never copied, with the reasons §49 gives, in the order they stand. */
export const B9_NOT_COPIED = [
  ['notes/gone.md', 'it could not be read'],
  ['build/', 'it is a folder'],
  ['~/.ssh/config', NEVER_COPIED],
  ['.env', NEVER_COPIED],
];
