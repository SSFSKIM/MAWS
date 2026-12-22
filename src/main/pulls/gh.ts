// The one way MAWS speaks to GitHub about pull requests: this Mac's own `gh`, with its login, under the owner's
// login-shell environment (src/services/scm/remote-env.ts). `gh` gets a fixed argument list; the query and everything a
// person wrote go in as JSON on its input, where nothing is an option, a file or a placeholder. A REST read's path is
// built here from a checked repository name and numbers alone.
//
// Each end is told apart by what it says of the request: whether GitHub answered, refused, or may have taken it and
// never said (`sent: 'maybe'`), which an act must know before it calls itself done or tries again. An answer's allowance
// is kept, and reads stop on their own while little of it is left; acts go on until it is spent.
import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import type { PullTrouble } from '@shared/ipc/schema/pulls';
import { childEnvironment } from '../../services/scm/remote-env';
import { ghProgram } from '../../services/scm/which';

export const READ_TIMEOUT_MS = 30_000;
export const ACT_TIMEOUT_MS = 60_000;
const KILL_AFTER_MS = 2_000;
const ANSWER_BYTES = 32 * 1024 * 1024;
export const LOG_BYTES = 256 * 1024; // what is kept of a log: its end
const AT_ONCE = 4;
const RESERVE = 0.1; // the share of the hour's allowance reads leave
const SLOWED_MS = 60_000; // how long reads rest after GitHub asks for a pause and names no time

export type SpawnFn = (program: string, argv: readonly string[], options: { cwd: string; env: Record<string, string>; detached: true; stdio: ['pipe', 'pipe', 'pipe'] }) => ChildProcess;

export interface GraphError { type: string | null; path: readonly (string | number)[]; message: string }
export type Sent = 'no' | 'maybe';
export type GraphEnd =
  | { ok: true; data: Record<string, unknown>; errors: readonly GraphError[] }
  | { ok: false; trouble: PullTrouble; sent: Sent };
export type RestEnd<T> = { ok: true; value: T } | { ok: false; trouble: PullTrouble; sent: Sent };

interface Run { exitCode: number | null; stdout: Buffer; stderr: string; failure: 'timeout' | 'overflow' | string | null; cut: boolean }

export interface GhDeps {
  captured(): Promise<Record<string, string>>; // the login-shell capture
  env: NodeJS.ProcessEnv; // MAWS_GH alone
  spawn?: SpawnFn;
  kill?(pid: number, signal: NodeJS.Signals): void; // with `spawn`: a fake child's pid is no process group
  now?(): number;
}

const killGroup = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
};

export class Gh {
  private readonly now: () => number;
  private running = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly children = new Set<ChildProcess>();
  private closed = false;
  private allowance: { limit: number; remaining: number; resetAt: number } | null = null;
  private slowedUntil = 0;

  constructor(private readonly deps: GhDeps) {
    this.now = deps.now ?? Date.now;
  }

  // What stops a read before it is made: little allowance left, or a pause GitHub asked for.
  held(): PullTrouble | null {
    const now = this.now();
    if (now < this.slowedUntil) return allowanceTrouble('GitHub asked for a pause in requests', this.slowedUntil);
    const left = this.allowance;
    if (left === null || now >= left.resetAt || left.remaining > left.limit * RESERVE) return null;
    return allowanceTrouble(`${left.remaining} of ${left.limit} requests are left this hour`, left.resetAt);
  }

  async read(query: string, variables: Record<string, unknown>): Promise<GraphEnd> {
    const held = this.held();
    return held === null ? this.graph(query, variables, READ_TIMEOUT_MS) : { ok: false, trouble: held, sent: 'no' };
  }

  // An act, or a read an act rests on: it may use the reserve.
  act(query: string, variables: Record<string, unknown>): Promise<GraphEnd> {
    return this.graph(query, variables, ACT_TIMEOUT_MS);
  }

  private async graph(query: string, variables: Record<string, unknown>, timeoutMs: number): Promise<GraphEnd> {
    const run = await this.run(['api', 'graphql', '--hostname', 'github.com', '--method', 'POST', '--input', '-'], JSON.stringify({ query, variables }), timeoutMs, ANSWER_BYTES, 'all');
    if (!('exitCode' in run)) return { ok: false, trouble: run, sent: 'no' };
    const answer = parse(run);
    if (answer === null || !('data' in answer || Array.isArray(answer.errors))) return this.failed(run, answer);
    const errors = errorsOf(answer.errors);
    const spent = errors.find(({ type, message }) => type === 'RATE_LIMITED' || isRateWords(message));
    const data = record(answer.data) ?? {};
    this.count(data.rateLimit);
    if (spent !== undefined) {
      const until = this.slow();
      return { ok: false, trouble: allowanceTrouble(spent.message, until), sent: 'no' };
    }
    return { ok: true, data, errors };
  }

  // A REST read of JSON, for what GraphQL does not carry (a file's lines).
  async json(path: string): Promise<RestEnd<unknown>> {
    const held = this.held();
    if (held !== null) return { ok: false, trouble: held, sent: 'no' };
    const run = await this.run(rest(path), null, READ_TIMEOUT_MS, ANSWER_BYTES, 'all');
    if (!('exitCode' in run)) return { ok: false, trouble: run, sent: 'no' };
    if (run.failure !== null || run.exitCode !== 0) return this.failed(run, parse(run));
    try {
      return { ok: true, value: JSON.parse(run.stdout.toString('utf8')) };
    } catch {
      return { ok: false, trouble: { kind: 'failed', detail: 'GitHub answered something MAWS cannot read', until: null }, sent: 'maybe' };
    }
  }

  // The end of a text answer (an Actions job's log), however long the whole is. A later `gh` prints a log with colours in
  // it only when told to, and an earlier one does not know the word, so it is said once `gh` asks for it.
  async tail(path: string): Promise<RestEnd<{ text: string; cut: boolean }>> {
    const held = this.held();
    if (held !== null) return { ok: false, trouble: held, sent: 'no' };
    const ask = (...more: string[]) => this.run([...rest(path), ...more], null, ACT_TIMEOUT_MS, LOG_BYTES, 'end');
    let run = await ask();
    if ('exitCode' in run && run.exitCode !== 0 && run.stderr.includes('--allow-escape-sequences')) run = await ask('--allow-escape-sequences');
    if (!('exitCode' in run)) return { ok: false, trouble: run, sent: 'no' };
    if (run.failure !== null || run.exitCode !== 0) return this.failed(run, parse(run));
    return { ok: true, value: { text: run.stdout.toString('utf8'), cut: run.cut } };
  }

  private failed(run: Run, answer: Record<string, unknown> | null): { ok: false; trouble: PullTrouble; sent: Sent } {
    const said = typeof answer?.message === 'string' ? answer.message : null;
    const words = plain(said ?? run.stderr);
    const status = Number(/\(HTTP (\d{3})\)/.exec(run.stderr)?.[1] ?? 0);
    const end = (kind: PullTrouble['kind'], sent: Sent, detail = words) => ({ ok: false as const, trouble: { kind, detail: detail || 'gh gave no reason', until: null }, sent });
    if (run.failure === 'timeout') return end('offline', 'maybe', 'GitHub did not answer in time');
    if (run.failure === 'overflow') return end('failed', 'maybe', 'GitHub answered more than MAWS reads');
    if (run.failure !== null) return end('gh_missing', 'no', run.failure);
    if (isRateWords(words) || status === 429) return { ok: false, trouble: allowanceTrouble(words, this.slow()), sent: 'no' };
    if (run.exitCode === 4 || status === 401 || /gh auth login/i.test(run.stderr)) return end('signed_out', 'no');
    if (status === 403 || status === 404 || status === 410 || status === 451) return end('no_access', 'no');
    if (status >= 500) return end('offline', 'maybe');
    if (status >= 400) return end('failed', 'no');
    // the name was never resolved, or nobody listened: nothing left this Mac
    if (/error connecting to|no such host|connection refused|network is unreachable|no route to host/i.test(run.stderr)) return end('offline', 'no');
    return end('offline', 'maybe');
  }

  private count(value: unknown): void {
    const rate = record(value);
    if (rate === null || typeof rate.limit !== 'number' || typeof rate.remaining !== 'number' || typeof rate.resetAt !== 'string') return;
    const resetAt = Date.parse(rate.resetAt);
    if (Number.isNaN(resetAt)) return;
    // answers come back out of order: within one hour the lowest count is the latest
    const same = this.allowance !== null && this.allowance.resetAt === resetAt;
    this.allowance = { limit: rate.limit, remaining: same ? Math.min(this.allowance!.remaining, rate.remaining) : rate.remaining, resetAt };
  }

  private slow(): number {
    const now = this.now();
    const reset = this.allowance !== null && this.allowance.remaining === 0 && this.allowance.resetAt > now ? this.allowance.resetAt : now + SLOWED_MS;
    this.slowedUntil = Math.max(this.slowedUntil, reset);
    return this.slowedUntil;
  }

  private async run(argv: readonly string[], input: string | null, timeoutMs: number, bytes: number, keep: 'all' | 'end'): Promise<Run | PullTrouble> {
    const captured = await this.deps.captured();
    const env = childEnvironment(captured, 'remote');
    const program = await ghProgram(env, this.deps.env);
    if (program === null) return { kind: 'gh_missing', detail: 'gh is not installed', until: null };
    while (this.running >= AT_ONCE) await new Promise<void>((resolve) => this.waiting.push(resolve));
    if (this.closed) return { kind: 'failed', detail: 'MAWS is quitting', until: null };
    this.running += 1;
    try {
      return await this.child(program, argv, env, input, timeoutMs, bytes, keep);
    } finally {
      this.running -= 1;
      this.waiting.shift()?.();
    }
  }

  private child(program: string, argv: readonly string[], env: Record<string, string>, input: string | null, timeoutMs: number, bytes: number, keep: 'all' | 'end'): Promise<Run> {
    return new Promise((resolve) => {
      const { spawn = nodeSpawn as SpawnFn, kill = killGroup } = this.deps;
      const child = spawn(program, argv, { cwd: '/', env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
      this.children.add(child);
      let chunks: Buffer[] = [];
      let size = 0;
      let cut = false;
      let stderr = '';
      let failure: string | null = null;
      let settled = false;
      const stop = () => {
        const { pid } = child;
        if (pid === undefined) return;
        kill(pid, 'SIGTERM');
        setTimeout(() => kill(pid, 'SIGKILL'), KILL_AFTER_MS).unref();
      };
      const timer = setTimeout(() => {
        failure = 'timeout';
        stop();
      }, timeoutMs);
      const settle = (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.children.delete(child);
        const stdout = Buffer.concat(chunks);
        resolve({ exitCode, stdout: keep === 'end' && stdout.length > bytes ? stdout.subarray(stdout.length - bytes) : stdout, stderr, failure, cut: cut || (keep === 'end' && stdout.length > bytes) });
      };
      child.stdout?.on('data', (data: Buffer) => {
        chunks.push(data);
        size += data.length;
        if (keep === 'all' && size > bytes) {
          failure ??= 'overflow';
          chunks = [];
          size = 0;
          stop();
        } else if (keep === 'end') {
          while (chunks.length > 1 && size - chunks[0]!.length >= bytes) {
            size -= chunks.shift()!.length;
            cut = true;
          }
        }
      });
      child.stderr?.on('data', (data: Buffer) => {
        if (stderr.length < 64 * 1024) stderr += data.toString('utf8');
      });
      child.on('error', (error: Error) => {
        failure ??= `could not start gh: ${error.message}`;
        settle(null);
      });
      child.on('close', (code: number | null) => settle(failure === null ? code : null));
      child.stdin?.on('error', () => {}); // gh ended before it read its input: its exit says why
      child.stdin?.end(input ?? '');
    });
  }

  // The app is quitting: what runs is stopped, and nothing more starts.
  close(): void {
    this.closed = true;
    for (const child of this.children) if (child.pid !== undefined) (this.deps.kill ?? killGroup)(child.pid, 'SIGTERM');
    for (const go of this.waiting.splice(0)) go();
  }
}

const rest = (path: string): string[] => ['api', '--hostname', 'github.com', '--method', 'GET', path];
const isRateWords = (words: string): boolean => /rate limit/i.test(words);
const allowanceTrouble = (detail: string, until: number): PullTrouble => ({ kind: 'allowance', detail, until: new Date(until).toISOString() });

function parse(run: Run): Record<string, unknown> | null {
  try {
    return record(JSON.parse(run.stdout.toString('utf8')));
  } catch {
    return null;
  }
}

export const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

function errorsOf(value: unknown): GraphError[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const error = record(entry);
    if (error === null) return [];
    return [{ type: typeof error.type === 'string' ? error.type : null, path: Array.isArray(error.path) ? (error.path as (string | number)[]) : [], message: typeof error.message === 'string' ? plain(error.message) : 'GitHub gave no reason' }];
  });
}

// gh's and GitHub's words as one plain sentence: no `gh:` before it, no status after, one line.
function plain(words: string): string {
  const line = words.split('\n').find((each) => each.trim() !== '')?.trim() ?? '';
  return line.replace(/^gh: /, '').replace(/\s*\(HTTP \d{3}\)$/, '').slice(0, 500);
}
