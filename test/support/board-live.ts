// What the Task Board's live run (apps/sheet-page/e2e/board-live.rig.ts; docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md, M5) decides without a browser, an engine or a daemon: its variables, the
// checks that it is pointed at no real home, how it reads a process's environment, the plugins' listing, the project's
// log by identity and a transcript. Pure, so the unit project holds each to a test (board-live.test.ts); the rig and
// its support (apps/sheet-page/e2e/board-live.ts) do the running.
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { RELAY_URL } from '../../src/engine-host/relay-url';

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
const CREDENTIAL_KEYS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'];

/** What the run is given, every field with a default but the evidence's freshness. */
export interface BoardLiveConfig {
  doperpowers: string; // BOARD_LIVE_DOPERPOWERS: a git source (URL or path) the run clones; DOPERPOWERS_SOURCE
  ref: string; // BOARD_LIVE_DOPERPOWERS_REF: the branch or commit checked out; main
  out: string; // BOARD_LIVE_OUT: a new directory for the evidence; <checkout>/test-results/board-live
  claude: string; // BOARD_LIVE_CLAUDE: the terminal's engine; `claude` on PATH, else ~/.local/bin/claude
  model: string; // BOARD_LIVE_MODEL: haiku
  budget: number; // BOARD_LIVE_BUDGET: US$, the run's own cap on the sessions' spend; 1
  port: number; // BOARD_LIVE_PORT: DEFAULT_PORT
  until: number; // BOARD_LIVE_UNTIL: the last step to run; every step
  route: 'environment' | 'relay'; // the model's: the run's own variables (MODEL_KEYS), else ClaudeUsage's relay
  modelEnv: Record<string, string>; // what every session and the daemon get of it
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
  const until = Number(env.BOARD_LIVE_UNTIL ?? 99);
  if (!Number.isInteger(until) || until < 0) throw new Error('BOARD_LIVE_UNTIL is the last step to run, a whole number');
  const usual = resolve(deps.home, '.local/bin/claude');
  const claude = env.BOARD_LIVE_CLAUDE || deps.onPath('claude') || (deps.exists(usual) ? usual : null);
  if (claude === null) throw new Error('no `claude` on PATH nor in ~/.local/bin: name the terminal’s engine in BOARD_LIVE_CLAUDE');
  const present = MODEL_KEYS.flatMap((key) => (env[key] ? [[key, env[key]!] as const] : []));
  const route = present.some(([key]) => CREDENTIAL_KEYS.includes(key)) ? 'environment' : 'relay';
  const modelEnv = route === 'environment' ? Object.fromEntries(present) : { ANTHROPIC_BASE_URL: RELAY_URL, ANTHROPIC_AUTH_TOKEN: RELAY_TOKEN, ENABLE_TOOL_SEARCH: 'true' };
  const out = resolve(deps.root, env.BOARD_LIVE_OUT || 'test-results/board-live');
  if (deps.exists(out)) throw new Error(`BOARD_LIVE_OUT must name a directory that does not exist yet (${out} does)`);
  const realOut = deps.real(out);
  const results = deps.real(resolve(deps.root, 'test-results'));
  if (!(deps.tempRoots.some((root) => within(realOut, root, false)) || within(realOut, results, false))) {
    throw new Error(`BOARD_LIVE_OUT must lie under the checkout’s test-results/ (ignored by git) or a temporary directory: ${out}`);
  }
  return { doperpowers: env.BOARD_LIVE_DOPERPOWERS || DOPERPOWERS_SOURCE, ref: env.BOARD_LIVE_DOPERPOWERS_REF || 'main', out, claude, model: env.BOARD_LIVE_MODEL || 'haiku', budget, port, until, route, modelEnv };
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

/** Each line of `--json` output that parses; a blank or broken one is left out. */
export function jsonLines<T = Record<string, unknown>>(text: string): T[] {
  return text.split('\n').flatMap((line) => {
    if (line.trim() === '') return [];
    try {
      return [JSON.parse(line) as T];
    } catch {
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
  attachment?: { type?: string; hookName?: string; content?: unknown };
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

/** The context hooks added at or after row `from`, each attachment's text. */
export function hookContextFrom(rows: Row[], from: number): { hook: string; text: string }[] {
  return rows.slice(from).flatMap((row) => {
    if (row.type !== 'attachment' || row.attachment?.type !== 'hook_additional_context') return [];
    const content = row.attachment.content;
    return (Array.isArray(content) ? content : [content]).flatMap((text) => (typeof text === 'string' ? [{ hook: row.attachment!.hookName ?? '', text }] : []));
  });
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
