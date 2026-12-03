// The live run's support (docs/doperpowers/plans/2026-11-24-question-sheet-c4-local-page.md, M5 and its Concrete Steps):
// a real terminal session, a real model and the real `sminos`, beside a private `mawsd` that serves the built page on a
// port of its own. Set up as C2's live check sets its sessions up (doperpowers' sminos/tests/mods/live-sheet-check.py):
// one scratch root under /tmp whose HOME holds the engine's config directory, one scratch sminos home, a scratch project
// and profile, the terminal's `claude` in a tmux server of this run's own, loading the checkout's plugin with function
// hooks and the sheet's setting on. The page's own registration is the surface the session finds: C2's stand-in surface
// is not started. Nothing here names a machine, an account or a home: every location comes from the run's environment.
import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { request } from 'node:http';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { refuseOnceHalted, settle, until } from '../../../test/support/live-waits';

export const ROOT = resolve(import.meta.dirname, '../../..');
export const MAWSD = join(ROOT, 'out/main/mawsd.js');
export const BARRIER = join(ROOT, 'test/support/sminos-barrier.sh');
export const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';
export const NO_SURFACE = 'No surface can show these questions right now; they wait on the sheet and show when one returns.';

/** What the run is given: the doperpowers checkout, where its evidence goes, the terminal's engine and model, the port. */
export interface LiveConfig {
  doperpowers: string; // SHEET_LIVE_DOPERPOWERS: a checkout at C2's merge (its sminos plugin and command)
  out: string; // SHEET_LIVE_OUT: a new directory outside the repository, for the pictures, panes, records and steps.jsonl
  claude: string; // SHEET_LIVE_CLAUDE, else `claude` on PATH
  model: string; // SHEET_LIVE_MODEL, else haiku
  port: number; // SHEET_LIVE_PORT, else 47591: never the default daemon's 47590
  until: number; // SHEET_LIVE_UNTIL: the last step to run (a partial run), else every step
  gateway: Record<string, string>; // the model gateway's variables of the run's environment, for the terminal alone
}

/** What the daemon and the terminals read of a run's configuration: the Task Board's live run (board-live.ts) has its own. */
export type RunConfig = Pick<LiveConfig, 'claude' | 'model' | 'port'>;

// C2's live check's GATEWAY_KEYS and BASE_KEYS (live-bridge-check.py): what of the caller's environment the terminal gets
const GATEWAY_KEYS = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY'] as const;
export const BASE_KEYS = ['PATH', 'LANG', 'USER', 'LOGNAME'] as const; // not TMPDIR: the run's children get a scratch one

export function liveConfig(env: NodeJS.ProcessEnv = process.env): LiveConfig {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`the page's live run needs ${name} (sheet-live.rig.ts's header says what each names)`);
    return value;
  };
  const doperpowers = need('SHEET_LIVE_DOPERPOWERS');
  for (const part of ['sminos/bin/sminos', 'sminos/.claude-plugin']) if (!existsSync(join(doperpowers, part))) throw new Error(`SHEET_LIVE_DOPERPOWERS has no ${part}`);
  const claude = env.SHEET_LIVE_CLAUDE ?? onPath('claude', env.PATH ?? '');
  if (claude === null) throw new Error('no `claude` on PATH: name the terminal’s engine in SHEET_LIVE_CLAUDE');
  const port = Number(env.SHEET_LIVE_PORT ?? 47591);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 47590) throw new Error('SHEET_LIVE_PORT names a port of its own: 1024 to 65535, not 47590');
  const gateway = Object.fromEntries(GATEWAY_KEYS.flatMap((key) => (env[key] ? [[key, env[key]!]] : [])));
  return { doperpowers, out: freshUnderTemp(need('SHEET_LIVE_OUT')), claude, model: env.SHEET_LIVE_MODEL ?? 'haiku', port, until: Number(env.SHEET_LIVE_UNTIL ?? 99), gateway };
}

// /tmp, resolved: the only place the run writes (its scratch, its evidence, Playwright's own output). Not the
// environment's temporary directory, which TMPDIR can point anywhere, a home included; and never the checkout.
export const TEMP_ROOTS = [realpathSync('/tmp')];
const CHECKOUT = realpathSync(ROOT);
const underTemp = (real: string) => TEMP_ROOTS.some((root) => real.startsWith(root + sep)) && !(real === CHECKOUT || real.startsWith(CHECKOUT + sep));

/** A path that does not exist yet and, resolved, lies under a temporary directory: one run's evidence each. */
export function freshUnderTemp(out: string): string {
  const path = resolve(out);
  if (existsSync(path)) throw new Error(`SHEET_LIVE_OUT must name a directory that does not exist yet (${path} does)`);
  const real = (p: string): string => (existsSync(p) ? realpathSync(p) : join(real(dirname(p)), p.slice(dirname(p).length + 1)));
  if (!underTemp(real(path))) throw new Error(`SHEET_LIVE_OUT must lie under a temporary directory (${TEMP_ROOTS.join(' or ')}); copy the pictures off afterwards`);
  return path;
}

/** Playwright's own output for the run, which it clears before the test body: a directory made here, fresh. */
export const runnerOutput = (): string => mkdtempSync(join(TEMP_ROOTS[0]!, 'qs4-runner.'));

export function onPath(name: string, path: string): string | null {
  for (const dir of path.split(delimiter)) if (dir && existsSync(join(dir, name))) return join(dir, name);
  return null;
}

// The waits and the run's stop fence live in test/support/live-waits.ts, where the unit project holds them: `until`
// (a step's wait, which stops once the run does), `settle` (a teardown's wait, which never does) and the fence.
export { haltWaitsWhen, refuseOnceHalted, settle, until } from '../../../test/support/live-waits';

export const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** The run's scratch: HOME (whose .claude is the config directory), the sminos home, the project, the profile, the env file. */
export interface Scratch {
  root: string;
  home: string;
  config: string;
  sminosHome: string;
  work: string;
  profile: string;
  envFile: string;
  sminos: string;
  plugin: string | null; // the plugin the terminal loads by --plugin-dir; null: the configuration's installed plugins alone
}

/** README.md of the scratch project: the file a question references. */
export const README = ['# Harbour timetable', '', 'Imports the ferry timetable and prints the week’s sailings.', '', 'The importer reads one CSV per route.', ''].join('\n');

export function writeScratch(cfg: LiveConfig): Scratch {
  // short, under /tmp, as C2's (a bridge's socket path under the sminos home must fit 103 bytes), by its real path
  const root = realpathSync(mkdtempSync('/tmp/qs4.'));
  try {
    return scratchIn(root, cfg);
  } catch (error) {
    rmSync(root, { recursive: true, force: true }); // what it wrote, the gateway's environment included, goes with it
    throw error;
  }
}

function scratchIn(root: string, cfg: LiveConfig): Scratch {
  const home = join(root, 'home');
  const config = join(home, '.claude');
  const s: Scratch = { root, home, config, sminosHome: join(root, 's'), work: join(root, 'work'), profile: join(root, 'p'), envFile: join(root, 'env'), sminos: join(cfg.doperpowers, 'sminos/bin/sminos'), plugin: join(cfg.doperpowers, 'sminos') };
  mkdirSync(config, { recursive: true });
  mkdirSync(s.sminosHome, { mode: 0o700 });
  mkdirSync(s.work);
  mkdirSync(s.profile);
  const tmp = join(root, 'tmp'); // the children's TMPDIR, under the run's scratch
  mkdirSync(tmp);
  writeFileSync(join(s.work, 'README.md'), README);
  writeFileSync(join(s.work, 'routes.csv'), 'route,from,to\nR1,North Quay,Isle Pier\nR2,Isle Pier,South Mole\n');
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [s.work]: { hasTrustDialogAccepted: true } } }));
  // the sheet's tool and the reads and listings a "keep working" turn makes run without a prompt
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { allow: [SHEET_TOOL, 'Bash(ls:*)', 'Read', 'Glob', 'Grep', 'LS'] } }));
  // git with the scratch HOME and no system or global configuration: nothing of the account's configuration runs
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', s.work], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  const env: Record<string, string> = {
    ...Object.fromEntries(BASE_KEYS.flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : []))),
    ...cfg.gateway,
    TMPDIR: tmp,
    PATH: [dirname(cfg.claude), process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
    SHELL: '/bin/bash',
    TERM: 'xterm-256color',
    HOME: home,
    CLAUDE_CONFIG_DIR: config,
    SMINOS_HOME: s.sminosHome,
    CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1',
    SMINOS_QUESTION_SHEET: '1',
    DISABLE_AUTOUPDATER: '1',
  };
  const fd = openSync(s.envFile, 'wx', 0o600);
  writeSync(fd, Object.entries(env).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `export ${k}=${quote(v)}\n`).join(''));
  closeSync(fd);
  const init = sminos(s, ['project', 'init', '--name', 'qsc4live']);
  if (init.status !== 0) throw new Error(`sminos project init failed: ${init.stderr}`);
  return s;
}

export function removeScratch(s: Scratch): void {
  rmSync(s.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** The environment the run's own `sminos` calls get: the scratch homes over the runner's PATH. */
const sminosEnv = (s: Scratch): Record<string, string> => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, CLAUDE_CONFIG_DIR: s.config, SMINOS_HOME: s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' });

export function sminos(s: Scratch, args: string[]) {
  return spawnSync(s.sminos, args, { cwd: s.work, env: sminosEnv(s), encoding: 'utf8', timeout: 60_000 });
}

/** `sminos sheet surfaces --json`: the registrations as C2's reader judges them. */
export function surfaces(s: Scratch): { name: string; url: string; reach: string; alive: boolean }[] {
  const r = sminos(s, ['sheet', 'surfaces', '--json']);
  if (r.status !== 0) throw new Error(`sheet surfaces exited ${r.status}: ${r.stderr}`);
  return (JSON.parse(r.stdout) as { surfaces: { name: string; url: string; reach: string; alive: boolean }[] }).surfaces;
}

// ---- the private mawsd ---------------------------------------------------------------------------------------------
/** The plan's `D`: a private `mawsd` under the switch, on the run's port, the scratch homes, the real `sminos` as its door. */
export class Daemon {
  private child: ChildProcess | null = null;
  output = '';
  constructor(
    private readonly cfg: RunConfig,
    private readonly s: Scratch,
  ) {}

  /** D's environment, `extra` over it: what its own command line runs under (the C6.1 rig's enrolment reads it too). */
  env(extra: Record<string, string> = {}): Record<string, string> {
    return {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      LANG: process.env.LANG ?? 'en_US.UTF-8',
      HOME: this.s.home,
      SHELL: '/bin/sh', // the login shell the daemon captures: this scratch's, never the runner's
      MAWS_USER_DATA: this.s.profile,
      CLAUDE_CONFIG_DIR: this.s.config,
      SMINOS_HOME: this.s.sminosHome,
      MAWS_SHEET_PAGE: '1',
      MAWS_SHEET_PORT: String(this.cfg.port),
      MAWS_SMINOS_CLI: this.s.sminos,
      ...extra,
    };
  }

  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  /** Started (with `extra` over D's environment: the barrier's three), and listening on the run's port. */
  async start(extra: Record<string, string> = {}): Promise<void> {
    refuseOnceHalted('mawsd');
    if (this.child !== null && this.child.exitCode === null && this.child.signalCode === null) throw new Error(`mawsd ${this.child.pid} still runs: stop it before another start`);
    this.output = '';
    const running = spawn(process.execPath, ['--disable-sigusr1', MAWSD, 'run', '--private', '--dir', join(this.s.profile, 'mawsd')], { env: this.env(extra), stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = running;
    running.stdout!.on('data', (chunk: Buffer) => void (this.output += chunk.toString()));
    running.stderr!.on('data', (chunk: Buffer) => void (this.output += chunk.toString()));
    await until('the sheet page to listen', 60_000, async () => {
      if (running.exitCode !== null) throw new Error(`mawsd exited ${running.exitCode}:\n${this.output}\n${this.log()}`);
      const page = (await this.status())?.sheetPage;
      return page?.state === 'listening' && page.url === `http://sheet.localhost:${this.cfg.port}`;
    }, () => `${this.output}\n${this.log().slice(-4_000)}`);
  }

  log(): string {
    try {
      return readFileSync(join(this.s.profile, 'mawsd', 'mawsd.log'), 'utf8');
    } catch {
      return '';
    }
  }

  cli(...args: string[]): Promise<{ code: number; out: string; err: string }> {
    return new Promise((done) => execFile(process.execPath, [MAWSD, ...args], { env: this.env(), timeout: 30_000 }, (error, out, err) => done({ code: error ? Number((error as { code?: unknown }).code ?? 1) : 0, out, err })));
  }

  async status(): Promise<{ sheetPage?: { state: string; url: string | null; browsers?: number; connections?: number | null } } | null> {
    const { code, out } = await this.cli('status', '--json');
    return code === 0 ? (JSON.parse(out) as { sheetPage?: { state: string; url: string | null } }) : null;
  }

  /** SIGTERM, a clean stop: the registration is removed. SIGKILL after 15 s; an exit not seen 10 s after that throws. */
  async stop(): Promise<void> {
    await this.end('SIGTERM', 15_000);
  }

  /** SIGKILL: a death, after which the registration stands; an exit not seen within 10 s throws. */
  async kill(): Promise<void> {
    await this.end('SIGKILL', 0);
  }

  private async end(first: NodeJS.Signals, grace: number): Promise<void> {
    const running = this.child;
    if (running === null) return;
    if (running.exitCode !== null || running.signalCode !== null) return void (this.child === running && (this.child = null));
    const exited = new Promise<boolean>((done) => running.once('exit', () => done(true)));
    const within = (ms: number) => Promise.race([exited, new Promise<boolean>((done) => setTimeout(() => done(false), ms).unref())]);
    running.kill(first);
    if (first !== 'SIGKILL' && !(await within(grace))) running.kill('SIGKILL');
    if (!(await within(10_000))) throw new Error(`mawsd ${running.pid} did not exit after SIGKILL`);
    if (this.child === running) this.child = null; // a start since then holds its own process: the one who ended this clears only this
  }
}

// ---- the terminal ----------------------------------------------------------------------------------------------------
/**
 * Where and how one pane starts, beyond the scratch's defaults: its directory (else the project), variables exported over
 * the env file's, the plugin it loads (else the scratch's), the engine's debug log, and `hop`, which gives the pane's
 * argv for the shell script that starts it, run elsewhere (C6.4's SSH hop, test/live/support/ssh-hop.ts); without one
 * the script runs under `env -i` in the pane itself.
 */
export interface PaneOptions {
  cwd?: string;
  env?: Record<string, string>;
  plugin?: string;
  debugFile?: string;
  hop?: (script: string) => string[];
}

/** The terminal sessions of this run, in a tmux server of its own, each started from the env file alone (`env -i`). */
export class Terminals {
  private readonly tmux: string[];
  // tmux and the server it starts run with the scratch HOME and /bin/sh as their shell: the server's default shell is
  // what runs a pane's command string, so no startup file of the account's shell runs before the pane's own `env -i`
  private readonly env: Record<string, string>;
  private readonly engines = new Map<number, string>();
  constructor(
    private readonly cfg: RunConfig,
    private readonly s: Scratch,
    private readonly permissionMode = 'default', // the terminal's; a session the door may wake must run in one that asks for nothing
  ) {
    this.tmux = ['-L', `qs4-${process.pid}`, '-f', '/dev/null'];
    const sockets = join(s.root, 'tmux'); // the server's socket under the run's scratch, never the account's
    mkdirSync(sockets, { mode: 0o700, recursive: true });
    this.env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.home, SHELL: '/bin/sh', TERM: 'xterm-256color', LANG: process.env.LANG ?? 'en_US.UTF-8', TMUX_TMPDIR: sockets };
  }

  private tmuxSync(args: string[]): string {
    return execFileSync('tmux', [...this.tmux, ...args], { env: this.env, encoding: 'utf8', timeout: 10_000 });
  }

  /** A pane that starts from the env file alone (`env -i`, no startup file) in the project, then execs `command`. */
  private launch(name: string, command: string, options: PaneOptions = {}): void {
    refuseOnceHalted(`the terminal ${name}`);
    for (const name of Object.keys(options.env ?? {})) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`the pane ${name === '' ? 'refuses an empty name' : `refuses ${JSON.stringify(name)}`}: an export's name is a shell identifier`);
    const exports = Object.entries(options.env ?? {}).map(([k, v]) => `export ${k}=${quote(v)}; `).join('');
    const inner = `set -e; . ${quote(this.s.envFile)}; ${exports}cd ${quote(options.cwd ?? this.s.work)}; exec ${command}`;
    const argv = options.hop?.(inner) ?? ['/usr/bin/env', '-i', '/bin/bash', '--noprofile', '--norc', '-c', inner];
    // the pane's command as an argv, which tmux runs without a shell; the server's own default shell is /bin/sh besides
    this.tmuxSync(['new-session', '-d', '-s', name, '-x', '200', '-y', '50', ...argv]);
  }

  /** A pane running `claude` in the project with the checkout's plugin; its session id once its bridge answers. */
  async open(name: string, args: string[] = [], options: PaneOptions = {}): Promise<{ sid: string; pid: number }> {
    refuseOnceHalted(`the terminal ${name}`);
    const known = new Set(presences(this.s).map((p) => p.pid));
    const dir = options.plugin ?? this.s.plugin;
    const plugin = dir === null ? '' : ` --plugin-dir ${quote(dir)}`;
    const debug = options.debugFile === undefined ? '' : ` --debug-file ${quote(options.debugFile)}`;
    this.launch(name, `${quote(this.cfg.claude)}${plugin} --model ${quote(this.cfg.model)} --permission-mode ${quote(this.permissionMode)}${debug} ${args.map(quote).join(' ')}`, options);
    // a background host's worker or spare (the question sheet's C8: a moved session's) is never the pane's own session
    const { pid, sid } = await until(`${name}'s session`, 120_000, () => presences(this.s).find((p) => !known.has(p.pid) && p.kind !== 'bg') ?? null, () => this.pane(name));
    const identity = processIdentity(pid);
    if (identity !== null) this.engines.set(pid, identity);
    await until(`${name}'s bridge`, 90_000, () => ping(this.s, sid), () => this.pane(name));
    return { sid, pid };
  }

  /**
   * The same launch with an inert command in the engine's place (a run that starts no session: the board's dry run): it
   * writes what its environment holds to `out` (`key=value` lines) and stays, as `sleep`, until closeAll ends it.
   */
  async openInert(name: string, out: string, options: PaneOptions = {}): Promise<Record<string, string>> {
    const facts = ['pid=$$', 'home=$HOME', 'config=$CLAUDE_CONFIG_DIR', 'sminos_home=$SMINOS_HOME', 'tmpdir=$TMPDIR', 'path0=$(printf %s "$PATH" | cut -d: -f1)', 'pwd=$(pwd)']
      .concat(['ssh_connection=$SSH_CONNECTION', 'ssh_tty=$SSH_TTY', 'stdin_tty=$(if [ -t 0 ]; then echo yes; else echo no; fi)'])
      .concat(['claude', 'sminos', 'task'].map((c) => `${c}=$(command -v ${c} || true)`));
    const script = `{ ${facts.map((f) => `echo "${f}";`).join(' ')} } > ${quote(`${out}.part`)} && mv ${quote(`${out}.part`)} ${quote(out)} && exec sleep 3600`;
    this.launch(name, `/bin/sh -c ${quote(script)}`, options);
    const seen = await until(`${name}'s inert command`, 30_000, () => (existsSync(out) ? Object.fromEntries(readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) : null), () => this.pane(name));
    const pid = Number(seen.pid);
    // held once it is the sleep, whose command no later exec changes: closeAll waits for this process's exit
    const identity = await until(`${name}'s inert command waiting`, 10_000, () => {
      const id = processIdentity(pid);
      return id !== null && / sleep 3600$/.test(id) ? id : null;
    });
    this.engines.set(pid, identity);
    return seen;
  }

  /**
   * A pane running `claude attach <session>`, a client of a background session, as a person reopens one that
   * `/background` took off its terminal (the question sheet's C8). The engine finds the session by the first eight
   * characters of its id, and refuses the whole id. The client registers no session of its own, so nothing is waited
   * for here; closeAll's end of the tmux server ends it.
   */
  attach(name: string, session: string, options: PaneOptions = {}): void {
    this.launch(name, `${quote(this.cfg.claude)} attach ${quote(session.slice(0, 8))}`, options);
  }

  /** Text typed into the pane and sent, as a person types a prompt. */
  async say(name: string, text: string): Promise<void> {
    refuseOnceHalted(`a prompt to ${name}`);
    this.tmuxSync(['send-keys', '-t', name, '-l', text]);
    await new Promise((wake) => setTimeout(wake, 600));
    refuseOnceHalted(`a prompt to ${name}`); // the run may have begun to stop while the text was typed
    this.tmuxSync(['send-keys', '-t', name, 'Enter']);
  }

  /** Keys sent to the pane by tmux's names (`Escape`, `Enter`), as a person presses them. */
  keys(name: string, ...keys: string[]): void {
    this.tmuxSync(['send-keys', '-t', name, ...keys]);
  }

  pane(name: string): string {
    return spawnSync('tmux', [...this.tmux, 'capture-pane', '-p', '-J', '-t', name], { env: this.env, encoding: 'utf8', timeout: 10_000 }).stdout ?? '';
  }

  close(name: string): void {
    spawnSync('tmux', [...this.tmux, 'kill-session', '-t', name], { env: this.env, timeout: 10_000 });
  }

  /** The tmux server ended and each pane's engine seen to exit, SIGKILL after 20 s; one whose exit is not seen 10 s later throws. */
  async closeAll(): Promise<void> {
    spawnSync('tmux', [...this.tmux, 'kill-server'], { env: this.env, timeout: 10_000 });
    const running = () => {
      for (const [pid, identity] of this.engines) if (processIdentity(pid) !== identity) this.engines.delete(pid);
      return this.engines.size;
    };
    // the teardown's own waits: unfenced, since the run's stop is latched by the time it closes the terminals
    try {
      await settle('the terminals’ engines ended', 20_000, () => running() === 0);
    } catch {
      for (const [pid, identity] of this.engines) {
        try {
          if (processIdentity(pid) === identity) process.kill(pid, 'SIGKILL');
        } catch {
          // exited meanwhile
        }
      }
      await settle('the terminals’ engines killed', 10_000, () => running() === 0);
    }
  }
}

/**
 * (pid, session id, kind) of each live process's presence record in the config directory, as the engine writes it; `kind`
 * is `bg` for a background host's worker or spare.
 */
export function presences(s: Scratch): { pid: number; sid: string; kind?: string }[] {
  const dir = join(s.config, 'sessions');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    try {
      const rec = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { pid?: number; sessionId?: string; kind?: string };
      return rec.pid && rec.sessionId && alive(rec.pid) ? [{ pid: rec.pid, sid: rec.sessionId, ...(typeof rec.kind === 'string' ? { kind: rec.kind } : {}) }] : [];
    } catch {
      return [];
    }
  });
}

export function processIdentity(pid: number): string | null {
  const ps = spawnSync('/bin/ps', ['-o', 'lstart=,command=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' } });
  const line = ps.status === 0 ? ps.stdout.trim() : '';
  return line === '' ? null : line;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The bridge's ping (C2's live check's): its state, or null while no bridge answers for the session. */
export function ping(s: Scratch, sid: string): Promise<{ mainTurn: unknown } | null> {
  return new Promise((done) => {
    const body = JSON.stringify({ op: 'ping' });
    const req = request({ socketPath: join(s.sminosHome, 'bridge', `${sid}.sock`), method: 'POST', path: '/command?wait=8000', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: 15_000 }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => {
        try {
          const answer = JSON.parse(text) as { ok?: boolean; result?: { state?: { mainTurn: unknown } } };
          done(res.statusCode === 200 && answer.ok && answer.result?.state ? answer.result.state : null);
        } catch {
          done(null);
        }
      });
    });
    req.on('error', () => done(null));
    req.on('timeout', () => req.destroy());
    req.end(body);
  });
}

/** The session idle for three seconds running: no main turn, by its bridge. */
export async function idle(s: Scratch, sid: string, ms = 240_000): Promise<void> {
  let calm: number | null = null;
  await until('the session idle', ms, async () => {
    const state = await ping(s, sid);
    if (state === null || state.mainTurn !== null) {
      calm = null;
      return false;
    }
    calm ??= Date.now();
    return Date.now() - calm >= 3_000;
  });
}

// ---- the record --------------------------------------------------------------------------------------------------------
export interface RecordState {
  questions: { id: string; revision: number; callId?: string; question: string; header?: string; options?: { label: string }[]; references?: { path: string }[]; recommended?: unknown }[];
  closed: Record<string, { how: string; key?: string; receipt?: string; deliveredAt?: string }>;
  verdicts: Record<string, { verdict: string; how?: string; id?: string }>;
}
export const recordDir = (s: Scratch, sid: string) => join(s.sminosHome, 'sheet', sid);
export const hasRecord = (s: Scratch, sid: string) => existsSync(join(recordDir(s, sid), 'state.json'));
export const recordState = (s: Scratch, sid: string): RecordState => JSON.parse(readFileSync(join(recordDir(s, sid), 'state.json'), 'utf8')) as RecordState;
export function inboxLines(s: Scratch, sid: string): Record<string, unknown>[] {
  const file = join(recordDir(s, sid), 'inbox.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').flatMap((line) => {
    try {
      return line.trim() === '' ? [] : [JSON.parse(line) as Record<string, unknown>];
    } catch {
      return [];
    }
  });
}
export const inboxBytes = (s: Scratch, sid: string) => (existsSync(join(recordDir(s, sid), 'inbox.jsonl')) ? readFileSync(join(recordDir(s, sid), 'inbox.jsonl'), 'utf8') : '');
export const uploadsOf = (s: Scratch, sid: string) => (existsSync(join(recordDir(s, sid), 'uploads')) ? readdirSync(join(recordDir(s, sid), 'uploads')).sort() : []);

// ---- the transcript -------------------------------------------------------------------------------------------------
export type TranscriptRow = { type?: string; uuid?: string; parentUuid?: string | null; promptSource?: string; origin?: unknown; attachment?: { type?: string; hookName?: string; content?: unknown }; message?: { role?: string; model?: string; content?: unknown; usage?: Usage } };
export interface Usage { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }

export function transcriptRows(s: Scratch, sid: string): TranscriptRow[] {
  const projects = join(s.config, 'projects');
  if (!existsSync(projects)) return [];
  const rows: TranscriptRow[] = [];
  for (const dir of readdirSync(projects)) {
    // the session's own transcript, and its subagents' beside it
    const file = join(projects, dir, `${sid}.jsonl`);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      try {
        if (line.trim() !== '') rows.push(JSON.parse(line) as TranscriptRow);
      } catch {
        // a line the engine is still writing
      }
    }
  }
  return rows;
}

const contentOf = (row: TranscriptRow): Record<string, unknown>[] => (Array.isArray(row.message?.content) ? (row.message.content as Record<string, unknown>[]) : []);
export const textOf = (content: unknown): string =>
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

export interface DeliveryBlock {
  keys: string[];
  answered: { id: string; picks: number[]; text: string }[];
  dismissed: string[];
}
const BLOCK = /^<sheet-delivery>(.*)<\/sheet-delivery>$/;

/** The envelopes the transcript holds, as C2's live check reads them: a hook's added context, or the plugin's prompt. */
export function envelopes(rows: TranscriptRow[]): { index: number; kind: string; text: string; blocks: DeliveryBlock[] }[] {
  return rows.flatMap((row, index) => {
    const texts: { kind: string; text: string }[] = [];
    if (row.type === 'attachment' && row.attachment?.type === 'hook_additional_context') {
      const content = row.attachment.content;
      for (const text of Array.isArray(content) ? content : [content]) if (typeof text === 'string') texts.push({ kind: row.attachment.hookName ?? 'hook', text });
    } else if (row.type === 'user' && JSON.stringify(row.origin) === JSON.stringify({ kind: 'plugin', name: 'sminos' })) {
      texts.push({ kind: 'plugin', text: textOf(row.message?.content) });
    }
    return texts.map(({ kind, text }) => ({ index, kind, text, blocks: blocksOf(text) }));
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

/** The assistant's text messages after a row. */
export const messagesAfter = (rows: TranscriptRow[], index: number): string[] => rows.slice(index + 1).filter((row) => row.type === 'assistant').map((row) => textOf(row.message?.content)).filter((text) => text !== '');

/**
 * What the run's model calls used, from every transcript under the config directory (each assistant message's usage,
 * counted once by its message id, at its last row), and the models that answered. The price is applied by the caller.
 */
export function usageOf(s: Scratch): { models: string[]; usage: Required<Usage> } {
  const usage: Required<Usage> = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const models = new Set<string>();
  const last = new Map<string, Usage>(); // a message's rows repeat its usage; the last row's is the final count
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.jsonl')) {
        for (const line of readFileSync(path, 'utf8').split('\n')) {
          let row: TranscriptRow & { message?: { id?: string } };
          try {
            row = JSON.parse(line) as typeof row;
          } catch {
            continue;
          }
          const id = row.message?.id;
          if (row.type !== 'assistant' || !row.message?.usage || id === undefined) continue;
          if (row.message.model) models.add(row.message.model);
          last.set(id, row.message.usage);
        }
      }
    }
  };
  walk(join(s.config, 'projects'));
  for (const counted of last.values()) for (const key of Object.keys(usage) as (keyof Usage)[]) usage[key] += counted[key] ?? 0;
  return { models: [...models], usage };
}

// What a small model's tokens cost, per million, by the model the transcript names (input, output, cache write, cache read)
const PRICES: [RegExp, [number, number, number, number]][] = [
  [/haiku-4-5/, [1, 5, 1.25, 0.1]],
  [/haiku-5-5/, [0.1, 0.5, 0.125, 0.01]],
];

/** usageOf priced: null where it cannot be (a model the table does not hold, or more than one). */
export function spendOf(s: Scratch): { models: string[]; usd: number | null; usage: ReturnType<typeof usageOf>['usage'] } {
  const { models, usage } = usageOf(s);
  const price = models.length === 1 ? PRICES.find(([match]) => match.test(models[0]!))?.[1] : undefined;
  if (models.length === 0) return { models, usd: 0, usage };
  if (price === undefined) return { models, usd: null, usage };
  const usd = (usage.input_tokens * price[0] + usage.output_tokens * price[1] + usage.cache_creation_input_tokens * price[2] + usage.cache_read_input_tokens * price[3]) / 1e6;
  return { models, usd, usage };
}
