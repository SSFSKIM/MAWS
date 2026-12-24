// The login shell's environment (charter §4.1, X6): a Dock-launched app has none of the shell's exports, so each host
// asks `$SHELL -ilc 'env -0'` and builds every child's environment from the answer (C3's engine host through
// `buildLaunch`; C9's PTY host runs the same capture so terminals match). NUL-separated so multi-line values survive; a
// chatty rc file that prints before the first pair is tolerated. P5 O2 M8: under a LaunchAgent or a systemd user unit the
// environment is minimal, so the shell is `$SHELL`, else the passwd entry's (`os.userInfo().shell`), else the platform's
// default (`loginShell`).
//
// One owner a process (`shellEnvironment()`), since a busy Mac can take minutes to start a shell: nobody is given a value
// that stays wrong for as long as the process runs.
// - `read()`, for a value used and let go: the shell's answer, or after a short wait the best known, and the shell's as
//   soon as it has spoken. Ask at each use; never keep it.
// - `lasting()`, for what a consumer keeps for its life (the engine's config folder, the sminos home, a switch): waits
//   longer where nothing is remembered, and `onMoved` tells when the shell then names something else.
// - `onAnswer`, for what failed meanwhile and would not ask again soon by itself.
// The best known is the host's own environment with what the shell last said of `KEPT_NAMES`, remembered in the profile's
// folder. Those names alone: the rest of a person's environment holds keys.
//
// One shell at a time, and one that is only slow is read on: starting it over would add to the load that slows it. One
// that failed is asked again by the first who needs it a minute later.
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';

export const SHELL_CAPTURE_TIMEOUT_MS = 5_000; // how long after the shell was asked a reader goes on without it
export const SHELL_START_TIMEOUT_MS = 20_000; // the same for a lasting value, while nothing is remembered
export const SHELL_READ_LIMIT_MS = 10 * 60_000; // when a shell still silent is taken as hung and ended
export const SHELL_FAILED_KEPT_MS = 60_000; // how long after a failure the shell is not asked again
export const SHELL_CAPTURE_GRACE_MS = 250; // after the SIGKILL, before the capture gives up on the child
const MAX_CAPTURE_BYTES = 16 * 1024 * 1024;

export type Environment = Record<string, string>;

/** What a lasting consumer may take from the shell: folders and MAWS's own switches. */
const LASTING_NAMES = ['CLAUDE_CONFIG_DIR', 'SMINOS_HOME', 'DAEMON_HOME', 'MAWS_TASK_BOARD', 'MAWS_TASK_BOARD_WAKE', 'MAWS_SHEET_PAGE', 'MAWS_SHEET_PORT'] as const;
/** What is remembered of an answer. No name whose value can be a secret is ever added. */
export const KEPT_NAMES = ['PATH', ...LASTING_NAMES] as const;
type Kept = Partial<Record<(typeof KEPT_NAMES)[number], string>>;
export const SHELL_MEMORY_FILE = 'shell-environment.json'; // in the profile's folder

/** The login shell's environment as its consumers are given it. */
export interface ShellSource {
  read(): Promise<Environment>;
  lasting(): Promise<Environment>;
  /**
   * Whether the shell has said what it will: its own environment, or that it fails, which leaves what is known as the
   * definite answer. Until then nothing is known to be missing from the person's PATH.
   */
  answered(): boolean;
  /** Told at each answer of the shell, and once where it fails instead. */
  onAnswer(listener: () => void): () => void;
}

export interface LoginShellOptions {
  shell?: () => string; // default loginShell
  host?: () => NodeJS.ProcessEnv; // the host's own environment; default process.env
  file?: () => string | null; // where the kept names are remembered; null: nowhere
  limitMs?: number;
  now?: () => number;
}

export class LoginShell implements ShellSource {
  private answer: Environment | null = null;
  private asked: { at: number; ended: Promise<void>; said: boolean } | null = null; // the shell running now
  private failedAt: number | null = null;
  private stale = false; // the next reader asks again
  private taken: Kept | null = null; // what a lasting value was first given
  private moved = false;
  private readonly answerListeners = new Set<() => void>();
  private readonly movedListeners = new Set<() => void>();
  private readonly now: () => number;

  constructor(private readonly options: LoginShellOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  async read(waitMs = SHELL_CAPTURE_TIMEOUT_MS): Promise<Environment> {
    this.ask();
    const asked = this.asked;
    if (asked !== null && !(await settledBy(asked.ended, asked.at + waitMs - this.now())) && !asked.said) {
      asked.said = true;
      console.warn(`[host] the login shell has not answered after ${waitMs} ms (${this.shell()} -ilc 'env -0'); going on with what is known, and reading on`);
    }
    return this.known();
  }

  async lasting(): Promise<Environment> {
    const env = await this.read(this.answer !== null || this.remembered() !== null ? SHELL_CAPTURE_TIMEOUT_MS : SHELL_START_TIMEOUT_MS);
    this.taken ??= keptOf(env);
    return env;
  }

  answered(): boolean {
    return this.answer !== null || this.failedAt !== null;
  }

  onAnswer(listener: () => void): () => void {
    this.answerListeners.add(listener);
    return () => void this.answerListeners.delete(listener);
  }

  /** The shell names another folder or switch than a lasting value was given: told once, at once where it is so already. */
  onMoved(listener: () => void): void {
    if (this.moved) listener();
    else this.movedListeners.add(listener);
  }

  /**
   * The next reader asks the shell again, the answer it gave standing meanwhile (E10, §Design 1 "Long-lived host hygiene":
   * a client connected, so the person is back, perhaps with a changed shell). A shell still running is that asking.
   */
  askAgain(): void {
    if (this.asked === null) this.stale = true;
  }

  private known(): Environment {
    if (this.answer !== null) return this.answer;
    const host = stringsOnly((this.options.host ?? (() => process.env))());
    const remembered = this.remembered();
    if (remembered !== null) for (const name of KEPT_NAMES) delete host[name]; // one the shell unsets is remembered by its absence
    return { ...host, ...remembered };
  }

  private shell(): string {
    return (this.options.shell ?? loginShell)();
  }

  private ask(): void {
    if (this.asked !== null || (this.answer !== null && !this.stale)) return;
    if (this.failedAt !== null && this.now() - this.failedAt < SHELL_FAILED_KEPT_MS) return;
    this.stale = false;
    const shell = this.shell();
    const ended = runShellCapture({ shell, timeoutMs: this.options.limitMs ?? SHELL_READ_LIMIT_MS }).then(
      (env) => {
        this.asked = null;
        this.took(env);
      },
      (error: unknown) => {
        this.asked = null;
        this.stale = this.answer !== null;
        const first = this.answer === null && this.failedAt === null;
        this.failedAt = this.now();
        if (first) for (const listener of [...this.answerListeners]) listener();
        console.warn(`[host] shell environment capture failed (${shell} -ilc 'env -0'): ${messageOf(error)}; going on with what is known`);
      },
    );
    this.asked = { at: this.now(), ended, said: false };
  }

  private took(env: Environment): void {
    this.answer = env;
    this.failedAt = null;
    const names = keptOf(env);
    const kept = this.remember(names);
    for (const listener of [...this.answerListeners]) listener();
    const { taken } = this;
    if (taken === null || this.moved) return;
    const others = LASTING_NAMES.filter((name) => names[name] !== taken[name]);
    if (others.length === 0) return;
    // a consumer mends itself by starting over, and would be given the same wrong value where nothing was written
    if (!kept) return console.warn(`[host] the login shell names another ${others.join(', ')} than was used here, which could not be remembered`);
    console.warn(`[host] the login shell names another ${others.join(', ')} than was used here`);
    this.moved = true;
    for (const listener of [...this.movedListeners]) listener();
  }

  // Read again at each need while the shell is silent: another process of the same profile may have had its answer.
  private remembered(): Kept | null {
    const file = this.file();
    if (file === null) return null;
    try {
      const said = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
      const kept: Kept = {};
      for (const name of KEPT_NAMES) if (typeof said?.[name] === 'string') kept[name] = said[name];
      return kept.PATH ? kept : null;
    } catch {
      return null; // none yet, or unreadable: the shell's next answer writes it
    }
  }

  private remember(names: Kept): boolean {
    const file = this.file();
    if (file === null) return false;
    const now = this.remembered();
    if (now !== null && KEPT_NAMES.every((name) => now[name] === names[name])) return true;
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify(names)}\n`, { mode: 0o600 });
      chmodSync(temporary, 0o600); // one a crash left keeps its own mode
      renameSync(temporary, file);
      return true;
    } catch (error) {
      rmSync(temporary, { force: true });
      console.warn(`[host] the login shell's PATH was not remembered: ${messageOf(error)}`);
      return false;
    }
  }

  private file(): string | null {
    return (this.options.file ?? profileFile)();
  }
}

// Every process of MAWS is told its profile's folder so (session-variables.ts); one with none remembers nothing.
const profileFile = (): string | null => (process.env.MAWS_USER_DATA ? join(process.env.MAWS_USER_DATA, SHELL_MEMORY_FILE) : null);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// The kept names an environment sets; an empty value is none, as every consumer of them reads it.
function keptOf(env: Environment): Kept {
  const kept: Kept = {};
  for (const name of KEPT_NAMES) if (env[name]) kept[name] = env[name];
  return kept;
}

async function settledBy(promise: Promise<void>, ms: number): Promise<boolean> {
  if (ms <= 0) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(resolve, ms, false);
  });
  try {
    return await Promise.race([promise.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

const own = new LoginShell();

/** This process's one owner of the login shell's environment. */
export const shellEnvironment = (): LoginShell => own;

/** The login shell's environment for one use (`read`): ask again at the next. */
export const captureShellEnvironment = (): Promise<Environment> => shellEnvironment().read();

export const invalidateShellEnvironment = (): void => shellEnvironment().askAgain();

// The user's login shell: $SHELL, else the passwd entry's shell, else /bin/zsh on macOS and /bin/sh elsewhere (P5 O2
// M8's capture under a unit, whose environment may name no SHELL).
export function loginShell(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, passwd: () => string | null = passwdShell): string {
  return env.SHELL || passwd() || (platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
}

function passwdShell(): string | null {
  try {
    return userInfo().shell || null;
  } catch {
    return null; // no passwd entry for this uid
  }
}

const ENV_PAIR = /^[A-Za-z_][A-Za-z0-9_]*=/;

// Parses `env -0` output. Everything before the first `\0`-terminated `KEY=` pair is rc-file noise and is skipped by
// scanning that first chunk for the last line that starts a pair.
export function parseNulSeparatedEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  const chunks = text.split('\0');
  let first = true;
  for (let chunk of chunks) {
    if (first) {
      first = false;
      if (!ENV_PAIR.test(chunk)) {
        const lines = chunk.split('\n');
        const start = lines.findIndex((line) => ENV_PAIR.test(line));
        if (start < 0) continue;
        chunk = lines.slice(start).join('\n');
      }
    }
    if (chunk.length === 0 || !ENV_PAIR.test(chunk)) continue;
    const eq = chunk.indexOf('=');
    env[chunk.slice(0, eq)] = chunk.slice(eq + 1);
  }
  return env;
}

function stringsOnly(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (typeof value === 'string') out[key] = value;
  return out;
}

// Runs the capture once, without caching or fallback; rejects on any failure. It settles by `timeoutMs` plus a short
// grace whatever the shell does (whole-branch review): stdin is closed, so an rc file that reads it sees end of input;
// the timeout kills with SIGKILL, since an interactive zsh ignores SIGTERM; and the capture gives up on its own timer,
// since a child the rc file started can hold the output pipe open after the shell is gone.
export function runShellCapture(opts: { shell: string; timeoutMs: number }): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(opts.shell, ['-ilc', 'env -0'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    const timedOut = () => new Error(`timed out after ${opts.timeoutMs} ms`);
    const finish = (error: Error | null, env?: Record<string, string>) => {
      if (settled) return;
      settled = true;
      clearTimeout(kill);
      clearTimeout(giveUp);
      process.removeListener('exit', end);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      child.stdout?.destroy(); // a grandchild may still hold the pipes; the host lets go of them
      child.stderr?.destroy();
      if (error) reject(error);
      else resolve(env!);
    };
    const end = () => void child.kill('SIGKILL');
    process.once('exit', end); // a host that ends leaves no slow shell behind it
    const kill = setTimeout(end, opts.timeoutMs);
    const giveUp = setTimeout(() => finish(timedOut()), opts.timeoutMs + SHELL_CAPTURE_GRACE_MS);
    child.stdout!.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_CAPTURE_BYTES) finish(new Error(`capture printed more than ${MAX_CAPTURE_BYTES} bytes`));
      else chunks.push(chunk);
    });
    child.stderr!.resume(); // an rc file's chatter is drained, never read
    child.on('error', (error) => finish(error));
    child.on('close', (code, signal) => {
      if (signal !== null) return finish(signal === 'SIGKILL' ? timedOut() : new Error(`the shell ended on ${signal}`));
      if (code !== 0) return finish(new Error(`the shell exited ${code}`));
      const env = parseNulSeparatedEnv(Buffer.concat(chunks).toString('utf8'));
      if (!('PATH' in env)) return finish(new Error('capture printed no PATH'));
      finish(null, env);
    });
  });
}
