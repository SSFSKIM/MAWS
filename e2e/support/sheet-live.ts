// The question sheet's live check (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md, M6 and S17): a real
// terminal session, a real model and the real `sminos`, set up as C2's own live check sets its sessions up
// (doperpowers' sminos/tests/mods/live-sheet-check.py): one scratch root whose HOME holds the engine's config directory,
// one scratch sminos home, a scratch project, C2's stand-in surface, and the terminal's `claude` in a tmux server of
// this run's own, loading the doperpowers checkout's plugin with function hooks and the sheet's setting on. The app the
// rig starts shares the config directory and the sminos home, so it sees the terminal's session and its record.
// Nothing here names a machine, an account or a home: every location comes from the run's environment (`liveConfig`).
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { request } from 'node:http';
import { hostname, userInfo } from 'node:os';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import { remainingNames, scrubTranscript, type ScrubNames } from '../../test/support/transcript-scrub';
import { REPO_ROOT } from './launch';

export const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';

/** What the run is given: the doperpowers checkout, where its pictures and logs go, the terminal's engine and model. */
export interface LiveConfig {
  doperpowers: string; // SHEET_LIVE_DOPERPOWERS: a checkout at C2's merge (its sminos plugin, its command, its stand-in)
  out: string; // SHEET_LIVE_OUT: a directory outside the repository for the pictures, panes, records and the transcript
  claude: string; // SHEET_LIVE_CLAUDE, else `claude` on PATH: the terminal's engine
  model: string; // SHEET_LIVE_MODEL, else haiku (C2's live check's)
  gateway: Record<string, string>; // the model gateway's variables of the run's environment, for the terminal alone
  keep: boolean; // SHEET_LIVE_KEEP=1: the scratch root is left in place (the env file removed)
}

// C2's live check's GATEWAY_KEYS and BASE_KEYS (live-bridge-check.py): what of the caller's environment the terminal gets.
const GATEWAY_KEYS = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY'] as const;
const BASE_KEYS = ['PATH', 'LANG', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR'] as const;

export function liveConfig(env: NodeJS.ProcessEnv = process.env): LiveConfig {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`the sheet's live check needs ${name} (the rig's header says what each variable names)`);
    return value;
  };
  const doperpowers = need('SHEET_LIVE_DOPERPOWERS');
  for (const part of ['sminos/bin/sminos', 'sminos/tests/sheet_surface.py', 'sminos/.claude-plugin']) {
    if (!existsSync(join(doperpowers, part))) throw new Error(`SHEET_LIVE_DOPERPOWERS has no ${part}: not a doperpowers checkout with the sheet`);
  }
  const claude = env.SHEET_LIVE_CLAUDE ?? onPath('claude', env.PATH ?? '');
  if (claude === null) throw new Error('no `claude` on PATH: name the terminal’s engine in SHEET_LIVE_CLAUDE');
  const gateway = Object.fromEntries(GATEWAY_KEYS.flatMap((key) => (env[key] ? [[key, env[key]!]] : [])));
  return { doperpowers, out: freshOutside(need('SHEET_LIVE_OUT'), REPO_ROOT), claude, model: env.SHEET_LIVE_MODEL ?? 'haiku', gateway, keep: env.SHEET_LIVE_KEEP === '1' };
}

/**
 * SHEET_LIVE_OUT as an absolute path that does not exist yet and lies outside the checkout: a run never mixes its evidence
 * with an earlier run's, and never writes a transcript into the tree.
 */
export function freshOutside(out: string, checkout: string): string {
  const path = resolve(out);
  if (existsSync(path)) throw new Error(`SHEET_LIVE_OUT must name a directory that does not exist yet (${path} does): one run’s evidence each`);
  const real = (p: string): string => (existsSync(p) ? realpathSync(p) : join(real(dirname(p)), p.slice(dirname(p).length + 1)));
  const tree = realpathSync(checkout) + sep;
  if ((real(path) + sep).startsWith(tree)) throw new Error(`SHEET_LIVE_OUT must lie outside the checkout (${path} is inside ${tree})`);
  return path;
}

function onPath(name: string, path: string): string | null {
  for (const dir of path.split(delimiter)) if (dir && existsSync(join(dir, name))) return join(dir, name);
  return null;
}

/** The run's scratch: HOME (whose .claude is the config directory), the sminos home, the project, the terminal's env file. */
export interface Scratch {
  root: string;
  home: string;
  config: string;
  sminosHome: string;
  work: string;
  envFile: string;
  sminos: string; // the checkout's command, as the app's MAWS_SMINOS_CLI names it
  plugin: string; // the checkout's plugin directory, as the terminal's --plugin-dir names it
}

/** README.md of the scratch project: the file the agent's second question references. */
export const README = ['# Harbour timetable', '', 'Imports the ferry timetable and prints the week’s sailings.', '', 'The importer reads one CSV per route.', ''].join('\n');

/**
 * The run's scratch root: short, under /tmp, as C2's (a bridge's socket path under the sminos home must fit 103 bytes);
 * by its real path, the one the engine runs in (macOS's /tmp is a link) and so the one its trust and its transcript's
 * folder are keyed by. Made apart from its contents, so its removal is registered before anything is written in it.
 */
export function scratchRoot(): string {
  return realpathSync(mkdtempSync('/tmp/qsl.'));
}

export function writeScratch(cfg: LiveConfig, root: string): Scratch {
  const home = join(root, 'home');
  const config = join(home, '.claude');
  const sminosHome = join(root, 's');
  const work = join(root, 'work');
  const sminos = join(cfg.doperpowers, 'sminos/bin/sminos');
  mkdirSync(config, { recursive: true });
  mkdirSync(sminosHome, { mode: 0o700 });
  mkdirSync(work);
  writeFileSync(join(work, 'README.md'), README);
  writeFileSync(join(work, 'routes.csv'), 'route,from,to\nR1,North Quay,Isle Pier\n');
  const trusted = { hasTrustDialogAccepted: true };
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [work]: trusted } }));
  // the sheet's tool and the reads and listings a "keep working" turn makes run without a prompt, so nothing but the
  // sheet's questions waits on the person while the steps run
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { allow: [SHEET_TOOL, 'Bash(ls:*)', 'Read', 'Glob', 'Grep', 'LS'] } }));
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', work]);
  const scratch: Scratch = { root, home, config, sminosHome, work, envFile: join(root, 'env'), sminos, plugin: join(cfg.doperpowers, 'sminos') };
  const env: Record<string, string> = {
    ...Object.fromEntries(BASE_KEYS.flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : []))),
    ...cfg.gateway,
    PATH: [dirname(cfg.claude), process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
    TERM: 'xterm-256color',
    HOME: home,
    CLAUDE_CONFIG_DIR: config,
    SMINOS_HOME: sminosHome,
    CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1',
    SMINOS_QUESTION_SHEET: '1',
    DISABLE_AUTOUPDATER: '1',
  };
  const fd = openSync(scratch.envFile, 'wx', 0o600);
  writeSync(fd, Object.entries(env).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `export ${k}=${quote(v)}\n`).join(''));
  closeSync(fd);
  const init = sminosRun(scratch, ['project', 'init', '--name', 'qslive'], { cwd: work });
  if (init.status !== 0) throw new Error(`sminos project init failed: ${init.stderr}`);
  return scratch;
}

/** The environment the run's own `sminos` calls get: the scratch homes over the runner's PATH. */
export function sminosEnv(s: Scratch): Record<string, string> {
  return { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' };
}

function sminosRun(s: Scratch, args: string[], opts: { cwd?: string; input?: string } = {}) {
  return spawnSync(s.sminos, args, { cwd: opts.cwd ?? s.work, env: sminosEnv(s), input: opts.input, encoding: 'utf8', timeout: 60_000 });
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// ---- the stand-in surface (C2's sminos/tests/sheet_surface.py) --------------------------------------------------------
/** C2's stand-in surface, heartbeating every 2 s under the scratch sminos home, as C2's live check runs it; not yet registered. */
export function spawnSurface(cfg: LiveConfig, s: Scratch): ChildProcess {
  const surface = spawn('python3', ['-B', join(cfg.doperpowers, 'sminos/tests/sheet_surface.py'), '--every', '2'], { env: sminosEnv(s), stdio: 'ignore' });
  // a spawn that fails (no python3) is an `error` event, which unhandled ends the runner; here the registration's wait says it
  surface.on('error', (error) => console.error('[sheet-live] the stand-in surface did not start', error));
  return surface;
}

/** The stand-in's registration written. */
export async function surfaceRegistered(s: Scratch): Promise<void> {
  await until('the stand-in surface’s registration', 10_000, () => existsSync(join(s.sminosHome, 'sheet', 'surfaces', 'standin.json')));
}

/** The stand-in stopped: SIGTERM (it removes its registration), and SIGKILL past 10 s; a child that never started is done. */
export async function stopSurface(surface: ChildProcess): Promise<void> {
  const done = () => surface.pid === undefined || surface.exitCode !== null || surface.signalCode !== null;
  if (done()) return;
  surface.kill('SIGTERM'); // through its handle: Node signals no process once its own child is reaped
  try {
    await until('the stand-in’s exit', 10_000, done);
  } catch {
    surface.kill('SIGKILL');
    await until('the stand-in killed', 5_000, done);
  }
}

// ---- the terminal ----------------------------------------------------------------------------------------------------
/** The terminal sessions of this run, in a tmux server of its own, each started from the env file alone (`env -i`). */
export class Terminals {
  private readonly tmux: string[];
  // every engine process a pane ran, by its pid and what `ps` said of it then, so the teardown waits for each to end and
  // signals a pid only while it is still that process (a pid freed on this machine can be another job's)
  private readonly engines = new Map<number, string>();
  constructor(private readonly cfg: LiveConfig, private readonly s: Scratch) {
    this.tmux = ['-L', `qsl-${process.pid}`, '-f', '/dev/null'];
  }

  /** A pane running `claude` in the project with the checkout's plugin; its session id once its bridge answers. */
  async open(name: string, args: string[] = []): Promise<{ sid: string; pid: number }> {
    const known = new Set(presences(this.s).map((p) => p.pid));
    const inner = `set -e; . ${quote(this.s.envFile)}; cd ${quote(this.s.work)}; exec ${quote(this.cfg.claude)} --plugin-dir ${quote(this.s.plugin)} --model ${quote(this.cfg.model)} --permission-mode default ${args.map(quote).join(' ')}`;
    this.run(['new-session', '-d', '-s', name, '-x', '200', '-y', '50', `env -i /bin/bash --noprofile --norc -c ${quote(inner)}`]);
    const { pid, sid } = await until(`${name}'s session`, 90_000, () => presences(this.s).find((p) => !known.has(p.pid)) ?? null, () => this.pane(name));
    const identity = processIdentity(pid);
    if (identity !== null) this.engines.set(pid, identity);
    await until(`${name}'s bridge`, 60_000, () => ping(this.s, sid), () => this.pane(name));
    return { sid, pid };
  }

  /** Text typed into the pane and sent, as a person types a prompt. */
  async say(name: string, text: string): Promise<void> {
    this.run(['send-keys', '-t', name, '-l', text]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    this.run(['send-keys', '-t', name, 'Enter']);
  }

  pane(name: string): string {
    return spawnSync('tmux', [...this.tmux, 'capture-pane', '-p', '-t', name], { encoding: 'utf8' }).stdout ?? '';
  }

  close(name: string): void {
    spawnSync('tmux', [...this.tmux, 'kill-session', '-t', name]);
  }

  /**
   * Every pane and the server itself, and the socket file a killed server leaves behind; returns once every engine a
   * pane ran has ended (an engine writes under its config directory as it exits, so the scratch is removed after it).
   */
  async closeAll(): Promise<void> {
    spawnSync('tmux', [...this.tmux, 'kill-server']);
    rmSync(join(process.env.TMUX_TMPDIR ?? '/tmp', `tmux-${process.getuid!()}`, this.tmux[1]!), { force: true });
    const running = () => {
      for (const [pid, identity] of this.engines) if (processIdentity(pid) !== identity) this.engines.delete(pid); // ended, or no longer ours
      return this.engines.size;
    };
    try {
      await until('the terminals’ engines ended', 20_000, () => running() === 0);
    } catch {
      for (const [pid, identity] of this.engines) if (processIdentity(pid) === identity) process.kill(pid, 'SIGKILL');
      await until('the terminals’ engines killed', 5_000, () => running() === 0);
    }
  }

  private run(args: string[]): void {
    execFileSync('tmux', [...this.tmux, ...args]);
  }
}

/** (pid, session id) of each live process's presence record in the config directory, as the engine writes it. */
export function presences(s: Scratch): { pid: number; sid: string }[] {
  const dir = join(s.config, 'sessions');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    try {
      const rec = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { pid?: number; sessionId?: string };
      return rec.pid && rec.sessionId && alive(rec.pid) ? [{ pid: rec.pid, sid: rec.sessionId }] : [];
    } catch {
      return [];
    }
  });
}

/** A process's start time and command line as `ps` gives them, or null when no such process runs. */
export function processIdentity(pid: number): string | null {
  const ps = spawnSync('/bin/ps', ['-o', 'lstart=,command=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' } });
  const line = ps.status === 0 ? ps.stdout.trim() : '';
  return line === '' ? null : line;
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The bridge's ping (C2's live check's): its state, or null while no bridge answers for the session. */
export function ping(s: Scratch, sid: string): Promise<{ mainTurn: unknown } | null> {
  return new Promise((resolve) => {
    const body = JSON.stringify({ op: 'ping' });
    const req = request({ socketPath: join(s.sminosHome, 'bridge', `${sid}.sock`), method: 'POST', path: '/command?wait=8000', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: 15_000 }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => {
        try {
          const answer = JSON.parse(text) as { ok?: boolean; result?: { state?: { mainTurn: unknown } } };
          resolve(res.statusCode === 200 && answer.ok && answer.result?.state ? answer.result.state : null);
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => req.destroy());
    req.end(body);
  });
}

/** The session idle for two seconds running: no main turn, by its bridge. */
export async function idle(s: Scratch, sid: string, ms = 240_000): Promise<void> {
  let calm: number | null = null;
  await until('the session idle', ms, async () => {
    const state = await ping(s, sid);
    if (state === null || state.mainTurn !== null) {
      calm = null;
      return false;
    }
    calm ??= Date.now();
    return Date.now() - calm >= 2_000;
  });
}

// ---- the record (the session's sheet directory) -----------------------------------------------------------------------
export interface RecordState {
  questions: { id: string; revision: number; callId?: string; question: string; header?: string; options?: { label: string }[]; references?: { path: string }[] }[];
  pending: { key: string; id: string }[];
  closed: Record<string, { how: string; key?: string; receipt?: string; deliveredAt?: string }>;
  verdicts: Record<string, { verdict: string; how?: string; id?: string }>;
  inbox: { offset: number };
}
export const recordDir = (s: Scratch, sid: string) => join(s.sminosHome, 'sheet', sid);
export const hasRecord = (s: Scratch, sid: string) => existsSync(join(recordDir(s, sid), 'state.json'));
export const recordState = (s: Scratch, sid: string): RecordState => JSON.parse(readFileSync(join(recordDir(s, sid), 'state.json'), 'utf8')) as RecordState;
export function inboxLines(s: Scratch, sid: string): Record<string, unknown>[] {
  const file = join(recordDir(s, sid), 'inbox.jsonl');
  if (!existsSync(file)) return [];
  // below the committed offset the door may have padded a cut inbox: those bytes are never lines (C2 as built)
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      return line.trim() === '' ? [] : [JSON.parse(line) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
}
/** `sminos sheet show --session <sid> --json`: the model, as the real command computes it. */
export function show(s: Scratch, sid: string): { open: { id: string }[]; pending: { key: string; id: string }[]; closed: Record<string, { how: string }>; sent: { key: string; state: string }[] } {
  const r = sminosRun(s, ['sheet', 'show', '--session', sid, '--json']);
  if (r.status !== 0) throw new Error(`sheet show exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout) as ReturnType<typeof show>;
}

/** The record as it stands, kept under `dir`: state.json, inbox.jsonl and `show --json`. */
export function keepRecord(s: Scratch, sid: string, dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const name of ['state.json', 'inbox.jsonl']) if (existsSync(join(recordDir(s, sid), name))) copyFileSync(join(recordDir(s, sid), name), join(dir, name));
  const r = sminosRun(s, ['sheet', 'show', '--session', sid, '--json']);
  writeFileSync(join(dir, 'show.json'), r.status === 0 ? r.stdout : `exit ${r.status}: ${r.stderr}`);
}

// ---- the transcript -------------------------------------------------------------------------------------------------
export type TranscriptRow = { type?: string; uuid?: string; parentUuid?: string | null; promptSource?: string; origin?: unknown; attachment?: { type?: string; hookName?: string; content?: unknown }; message?: { role?: string; content?: unknown } };

export function transcriptFile(s: Scratch, sid: string): string | null {
  const projects = join(s.config, 'projects');
  if (!existsSync(projects)) return null;
  for (const dir of readdirSync(projects)) if (existsSync(join(projects, dir, `${sid}.jsonl`))) return join(projects, dir, `${sid}.jsonl`);
  return null;
}

export function transcriptRows(s: Scratch, sid: string): TranscriptRow[] {
  const file = transcriptFile(s, sid);
  if (file === null) return [];
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      return line.trim() === '' ? [] : [JSON.parse(line) as TranscriptRow];
    } catch {
      return []; // a line the engine is still writing
    }
  });
}

const contentOf = (row: TranscriptRow): Record<string, unknown>[] => (Array.isArray(row.message?.content) ? (row.message.content as Record<string, unknown>[]) : []);
const textOf = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.flatMap((b: { type?: string; text?: string }) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n') : '';

/** The sheet tool's calls, in order: the call's id, its input and its result's text (null while it runs). */
export function sheetCalls(rows: TranscriptRow[]): { id: string; input: { ask?: Record<string, unknown>[]; withdraw?: string[] }; result: string | null }[] {
  const results = new Map<string, string>();
  const uses: { id: string; input: Record<string, unknown> }[] = [];
  for (const row of rows) {
    for (const block of contentOf(row)) {
      if (block.type === 'tool_use' && block.name === SHEET_TOOL) uses.push({ id: String(block.id), input: block.input as Record<string, unknown> });
      else if (block.type === 'tool_result') results.set(String(block.tool_use_id), textOf(block.content));
    }
  }
  return uses.map((use) => ({ ...use, result: results.get(use.id) ?? null }));
}

/** One `<sheet-delivery>` block of an envelope (C2's I7): its keys and the ids it answers and dismisses. */
export interface DeliveryBlock { keys: string[]; answered: { id: string; picks: number[]; text: string }[]; dismissed: string[] }
const BLOCK = /^<sheet-delivery>(.*)<\/sheet-delivery>$/;

/** The envelopes the transcript holds, as C2's live check reads them: a hook's added context, or the plugin's prompt. */
export function envelopes(rows: TranscriptRow[]): { index: number; parent: string | null; kind: string; text: string; blocks: DeliveryBlock[] }[] {
  return rows.flatMap((row, index) => {
    const texts: { kind: string; text: string }[] = [];
    if (row.type === 'attachment' && row.attachment?.type === 'hook_additional_context') {
      const content = row.attachment.content;
      for (const text of Array.isArray(content) ? content : [content]) if (typeof text === 'string') texts.push({ kind: row.attachment.hookName ?? 'hook', text });
    } else if (row.type === 'user' && JSON.stringify(row.origin) === JSON.stringify({ kind: 'plugin', name: 'sminos' })) {
      texts.push({ kind: 'plugin', text: textOf(row.message?.content) });
    }
    return texts.map(({ kind, text }) => ({ index, parent: row.parentUuid ?? null, kind, text, blocks: blocksOf(text) }));
  });
}

function blocksOf(text: string): DeliveryBlock[] {
  return text.split('\n').flatMap((line) => {
    const m = BLOCK.exec(line);
    if (!m) return [];
    try {
      const b = JSON.parse(m[1]!) as { keys?: string[]; answered?: { id: string; picks?: number[]; text?: string }[]; dismissed?: string[] };
      return [{ keys: b.keys ?? [], answered: (b.answered ?? []).map((a) => ({ id: a.id, picks: a.picks ?? [], text: a.text ?? '' })), dismissed: b.dismissed ?? [] }];
    } catch {
      return [];
    }
  });
}

/** Each assistant message after row `since`, its text blocks joined (the engine writes one row per content block). */
export function messagesAfter(rows: TranscriptRow[], since: number): string[] {
  const byMessage = new Map<string, string[]>();
  for (const row of rows.slice(since + 1)) {
    if (row.type !== 'assistant') continue;
    const id = String((row.message as { id?: string } | undefined)?.id ?? row.uuid);
    const text = textOf(row.message?.content);
    if (text !== '') byMessage.set(id, [...(byMessage.get(id) ?? []), text]);
  }
  return [...byMessage.values()].map((texts) => texts.join('\n'));
}

/**
 * The session's transcript kept under `dir`, scrubbed (test/support/transcript-scrub.ts): never the raw rows, so the
 * recording can be committed as it is. A name the scrub left in it fails the recording, naming it.
 */
export function recordTranscript(s: Scratch, sid: string, dir: string): void {
  const file = transcriptFile(s, sid);
  if (file === null) return;
  const names: ScrubNames = { project: s.work, scratch: s.root, home: userInfo().homedir, account: userInfo().username, host: hostname() };
  const rows = readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as Record<string, unknown>);
  const text = scrubTranscript(rows, names).map((row) => JSON.stringify(row)).join('\n') + '\n';
  const left = remainingNames(text, names);
  if (left.length > 0) throw new Error(`the recording still names ${left.length} of the account, the machine or the scratch after its scrub; not kept`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'session.jsonl'), text);
  if (existsSync(join(dirname(file), sid, 'subagents'))) writeFileSync(join(dir, 'SUBAGENTS'), 'the session ran subagents, whose rows are not recorded\n');
}

/** The scratch root removed, or, with `keep`, left with its env file (the gateway's variables) removed. */
export async function removeScratch(root: string, keep: boolean): Promise<void> {
  rmSync(join(root, 'env'), { force: true });
  if (keep) return;
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await new Promise((resolve) => setTimeout(resolve, 2_000)); // a late writer recreates what it writes under the root
  if (existsSync(root)) throw new Error(`the scratch root came back after its removal: ${readdirSync(root).join(', ')}`);
}

// ---- waiting ----------------------------------------------------------------------------------------------------------
/** `fn`'s first truthy answer, polled every 250 ms for `ms`; a timeout names `what` and, if given, what `context` reads. */
export async function until<T>(what: string, ms: number, fn: () => T | null | undefined | false | Promise<T | null | undefined | false>, context?: () => string): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}${context ? `\n--- context ---\n${context()}` : ''}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// ---- MAWS-run sessions (the question sheet's C5, M6) ------------------------------------------------------------------
// docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6: the app built from this checkout launches the
// pinned engine with the checkout's sminos, every engine under the run's scratch root in /tmp (F41). C3's readers above
// serve both drivers; what follows is the MAWS-run scene's own: its configuration, its scratch, the engine's wrapper,
// and the readers of the stand-in's requests and of MAWS's journal.

/** What the MAWS-run driver is given (its rig's header says what each variable names). */
export interface MawsLiveConfig {
  doperpowers: string; // SHEET_LIVE_DOPERPOWERS: doperpowers at the commit of `main` that holds M1
  doperpowersOld: string; // SHEET_LIVE_DOPERPOWERS_OLD: doperpowers before M1 (scene 16's plugin)
  out: string; // SHEET_LIVE_OUT
  engine: string; // SHEET_LIVE_ENGINE: the pinned engine's binary
  features: string | null; // SHEET_LIVE_FEATURES: a feature-gate cache for the scratch config, or none
  gateway: string; // SHEET_LIVE_GATEWAY: the real model's Messages API (scenes 12 and 13), else the relay's loopback address
  capUsd: number; // SHEET_LIVE_CAP_USD: what the real model may cost the run in all, else 0.5
  keep: boolean; // SHEET_LIVE_KEEP=1: the scratch root is left in place
}

export function mawsLiveConfig(env: NodeJS.ProcessEnv = process.env): MawsLiveConfig {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`the MAWS-run live check needs ${name} (e2e/sheet-maws-live.rig.ts's header says what each variable names)`);
    return value;
  };
  // every path the run hands on is absolute from here (Concrete Steps names the checkouts relative to the one run from,
  // and the scratch runs a checkout's sminos with a /tmp project as its working directory)
  const doperpowers = resolve(need('SHEET_LIVE_DOPERPOWERS'));
  const doperpowersOld = resolve(need('SHEET_LIVE_DOPERPOWERS_OLD'));
  for (const [name, dir] of [['SHEET_LIVE_DOPERPOWERS', doperpowers], ['SHEET_LIVE_DOPERPOWERS_OLD', doperpowersOld]] as const) {
    for (const part of ['sminos/bin/sminos', 'sminos/.claude-plugin/plugin.json']) if (!existsSync(join(dir, part))) throw new Error(`${name} has no ${part}: not a doperpowers checkout`);
  }
  const engine = resolve(need('SHEET_LIVE_ENGINE'));
  if (!existsSync(engine)) throw new Error(`SHEET_LIVE_ENGINE names no file: ${engine}`);
  const cap = Number(env.SHEET_LIVE_CAP_USD ?? '0.5');
  if (!(cap > 0 && cap <= 0.5)) throw new Error(`SHEET_LIVE_CAP_USD is above 0 and at most 0.5, not ${env.SHEET_LIVE_CAP_USD}`);
  return {
    doperpowers, doperpowersOld, engine, capUsd: cap,
    out: freshOutside(need('SHEET_LIVE_OUT'), REPO_ROOT),
    features: env.SHEET_LIVE_FEATURES ? resolve(env.SHEET_LIVE_FEATURES) : null,
    gateway: env.SHEET_LIVE_GATEWAY ?? 'http://127.0.0.1:8641',
    keep: env.SHEET_LIVE_KEEP === '1',
  };
}

/** The MAWS-run scene's scratch: one root under /tmp holding every directory an engine or the app is given. */
export interface MawsScratch {
  root: string;
  home: string; // the engines' HOME
  config: string; // CLAUDE_CONFIG_DIR, the app's and every engine's, the terminal's too
  sminosHome: string; // SMINOS_HOME, not the default's name
  userData: string; // the app's profile
  engine: string; // the wrapper MAWS_E2E_ENGINE_BIN names
  plugins: { main: string; old: string }; // copies of the two checkouts' sminos plugins under the root
  pluginFile: string; // which plugin the wrapper loads (scene 16 switches it)
  debug: string; // the engines' debug files, one per launch
  gates: string; // the files a scripted wait polls for
  projects: string[]; // the sessions' work folders, each trusted
}

const TMP_ROOT = /^\/(private\/)?tmp\//;

/**
 * Every path refused unless it is under /tmp, and never the invoking user's home or under it (F41): the driver's own
 * guard, run on the scratch before anything launches.
 */
export function refuseOutsideTmp(paths: Record<string, string>): void {
  const home = userInfo().homedir;
  for (const [name, path] of Object.entries(paths)) {
    const real = existsSync(path) ? realpathSync(path) : path;
    if (!TMP_ROOT.test(real) || real === home || real.startsWith(`${home}${sep}`)) throw new Error(`the live check refuses ${name} at ${real}: every engine's work folder, HOME, configuration directory and sminos home are under /tmp (F41)`);
  }
}

export const MAWS_PROJECTS = 27; // work folders p01..p27, one per session a scene starts

export function writeMawsScratch(cfg: MawsLiveConfig): MawsScratch {
  const root = realpathSync(mkdtempSync('/tmp/qsm.'));
  const s: MawsScratch = {
    root,
    home: join(root, 'home'),
    config: join(root, 'home', '.claude'),
    sminosHome: join(root, 's'),
    userData: join(root, 'u'),
    engine: join(root, 'bin', 'engine'),
    plugins: { main: join(root, 'plugins', 'sminos'), old: join(root, 'plugins', 'sminos-old') },
    pluginFile: join(root, 'bin', 'plugin'),
    debug: join(root, 'debug'),
    gates: join(root, 'gates'),
    projects: Array.from({ length: MAWS_PROJECTS }, (_, n) => join(root, `p${String(n + 1).padStart(2, '0')}`)),
  };
  for (const dir of [s.config, s.userData, dirname(s.engine), dirname(s.plugins.main), s.debug, s.gates, ...s.projects]) mkdirSync(dir, { recursive: true });
  mkdirSync(s.sminosHome, { mode: 0o700 });
  refuseOutsideTmp({ root, home: s.home, config: s.config, sminosHome: s.sminosHome, userData: s.userData, ...Object.fromEntries(s.projects.map((p, n) => [`project ${n + 1}`, p])) });
  // the plugins as copies under the root: every path an engine is given but its own binary is the run's
  execFileSync('/bin/cp', ['-R', join(cfg.doperpowers, 'sminos'), s.plugins.main]);
  execFileSync('/bin/cp', ['-R', join(cfg.doperpowersOld, 'sminos'), s.plugins.old]);
  writeFileSync(s.pluginFile, s.plugins.main);
  for (const [n, project] of s.projects.entries()) {
    writeFileSync(join(project, 'README.md'), `# Harbour timetable ${n + 1}\n\nImports the ferry timetable and prints the week’s sailings.\n`);
    execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', project]);
    // a sminos project, as C3's scratch has one: its .smns names the project both sminos's log and MAWS's org-project join
    // (the channel's project) take, which an unenrolled machine's checkout has no other way to derive
    execFileSync(join(cfg.doperpowers, 'sminos/bin/sminos'), ['project', 'init', '--name', basename(project)], { cwd: project, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' }, stdio: 'ignore', timeout: 60_000 });
  }
  const features = cfg.features === null ? {} : (JSON.parse(readFileSync(cfg.features, 'utf8')) as Record<string, unknown>);
  const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  writeFileSync(join(s.config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: Object.fromEntries(s.projects.map((p) => [p, trusted])), ...features }));
  // nothing but the sheet's questions waits on the person: the tools the scenes' scripts call run without a prompt
  writeFileSync(join(s.config, 'settings.json'), JSON.stringify({ permissions: { allow: [SHEET_TOOL, 'Bash', 'Read', 'Glob', 'Grep', 'LS', 'Agent', 'Task'], defaultMode: 'default' } }));
  writeEngineWrapper(cfg, s);
  return s;
}

/**
 * The engine the app launches (MAWS_E2E_ENGINE_BIN), as e2e/support/headless-browser.ts wraps one: a session's launch
 * (on the stream-json wire) runs the pinned binary with the plugin the pointer file names, function hooks on, the
 * scratch HOME and a debug file of its own (the mod's lines that say whether a ring was filled or dropped), by `exec`, so
 * the engine's parent is still the host (SMNS_MEMBER's check). It refuses a launch whose work folder is not under /tmp.
 * Any other run of the binary (a version probe, a CLI read) is the binary as it is.
 */
function writeEngineWrapper(cfg: MawsLiveConfig, s: MawsScratch): void {
  const q = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
  const script = `#!/bin/sh
engine=${q(cfg.engine)}
case " $* " in
  *" --input-format "*) ;;
  *) exec "$engine" "$@" ;;
esac
case "$PWD/" in
  /tmp/*|/private/tmp/*) ;;
  *) echo "the live check's engine refuses a work folder outside /tmp: $PWD" >&2; exit 64 ;;
esac
id=$$
prev=
for arg in "$@"; do
  case "$prev" in --session-id|--resume) id=$arg ;; esac
  prev=$arg
done
export HOME=${q(s.home)} CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1
exec "$engine" --plugin-dir "$(cat ${q(s.pluginFile)})" --debug-file ${q(s.debug)}/"$id-$$.log" "$@"
# The engine this wraps declares --system-prompt-snapshot <on|off>, which MAWS reads from a binary's bytes
# (src/engine-host/binary-info.ts): named here so a prompt recorded under an earlier supplement renders anew, as with
# the binary itself (C7's check of a resumed session).
`;
  writeFileSync(s.engine, script, { mode: 0o755 });
}

/** The mod's lines about rings in the engines' debug files of a session (its engine ids), oldest first by file. */
export function ringLines(s: MawsScratch, engineSessionIds: string | readonly string[]): string[] {
  if (!existsSync(s.debug)) return [];
  const ids = typeof engineSessionIds === 'string' ? [engineSessionIds] : engineSessionIds; // a /clear keeps the process: its file is the first id's
  return readdirSync(s.debug)
    .filter((name) => ids.some((id) => name.startsWith(`${id}-`)))
    .sort((a, b) => statSync(join(s.debug, a)).mtimeMs - statSync(join(s.debug, b)).mtimeMs)
    .flatMap((name) => readFileSync(join(s.debug, name), 'utf8').split('\n').filter((line) => line.includes('sheet: a ring is')))
    .map((line) => line.replace(/^.*?(sheet: a ring is)/, '$1'));
}

// ---- MAWS's journal ---------------------------------------------------------------------------------------------------
export type JournalRow = { seq?: number; direction: string; at?: string; frame: Record<string, unknown> };

/** Every row of a session's journals under the engine host (its launches, oldest file first). */
export function mawsJournal(userData: string, appSessionId: string): JournalRow[] {
  const dir = join(userData, 'engine-host', 'journal', appSessionId);
  if (!existsSync(dir)) return [];
  // one file per launch, named by its launch id (no order): the launches in the order their first rows were written
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.jsonl'))
    .map((file) => readFileSync(join(dir, file), 'utf8').split('\n').flatMap((line) => {
      try {
        return line.trim() === '' ? [] : [JSON.parse(line) as JournalRow];
      } catch {
        return []; // a line still being written
      }
    }));
  return files.filter((rows) => rows.length > 0).sort((a, b) => Date.parse(a[0]!.at ?? '') - Date.parse(b[0]!.at ?? '')).flat();
}
export const metaRows = (rows: JournalRow[], event: string) => rows.filter((r) => r.direction === 'meta' && r.frame.event === event);
export const spawnRows = (rows: JournalRow[]) => metaRows(rows, 'spawn').map((r) => r.frame as { launchId?: string; args?: string[]; envKeys?: string[]; mawsTools?: unknown; pid?: number });
export const ringRows = (rows: JournalRow[]) => metaRows(rows, 'sheet_ring').map((r) => String(r.frame.messageUuid));
/** The user frames MAWS wrote to the engine, with their text (a string, or the text blocks joined). */
export const outUsers = (rows: JournalRow[]) =>
  rows.filter((r) => r.direction === 'out' && r.frame.type === 'user').map((r) => ({ uuid: String(r.frame.uuid), text: textOf((r.frame.message as { content?: unknown } | undefined)?.content), at: r.at }));
/** The `--settings` JSON of a spawn row's arguments. */
export function settingsOfSpawn(spawn: { args?: string[] }): Record<string, unknown> | null {
  const args = spawn.args ?? [];
  const at = args.indexOf('--settings');
  if (at < 0) return null;
  try {
    return JSON.parse(args[at + 1]!) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// ---- the stand-in's requests ------------------------------------------------------------------------------------------
type Message = { role: string; content: unknown };
/** A request's messages. */
export const messagesOf = (body: Record<string, unknown>): Message[] => (Array.isArray(body.messages) ? (body.messages as Message[]) : []);
/** Every text a message carries (a string, its text blocks, and the text of its tool results). */
export function textsOf(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: { type?: string; text?: unknown; content?: unknown }) => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : block?.type === 'tool_result' ? textsOf(block.content) : []));
}
/** Every delivery block a request's history holds, each with the index of the message that carries it. */
export function deliveriesIn(body: Record<string, unknown>): (DeliveryBlock & { message: number })[] {
  return messagesOf(body).flatMap((m, message) => textsOf(m.content).flatMap((text) => blocksOf(text).map((block) => ({ ...block, message }))));
}
/** The text of a request's last user message, whole. */
export const lastUserText = (body: Record<string, unknown>): string => {
  const users = messagesOf(body).filter((m) => m.role === 'user');
  return users.length === 0 ? '' : textsOf(users.at(-1)!.content).join('\n');
};
