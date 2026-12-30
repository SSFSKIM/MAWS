// Process transport (charter §4.2; C3 execution document, Interfaces "Transport"): spawns the plan `buildLaunch`
// produced and speaks NDJSON with it at the frame level. Stdout is decoded with a UTF-8 StringDecoder and cut on `\n`
// (blank lines dropped, a leading BOM stripped, a trailing `\r` tolerated); an unterminated line over the budget is a
// transport error that kills the process, and a line that fails JSON.parse is reported as an item, never thrown, so
// the session goes on. Stdin has one serialised writer: `write()` resolves when the bytes reached the OS pipe, which
// is the §4.6 delivery truth. `keep_alive` is never sent (the engine drops it); U+2028/2029 are not escaped (the
// engine's reader splits on `\n` only). Nothing here journals: the session journals what it reads and writes.
import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { StdinFrame } from '@shared/wire/frames';
import { argvOf, type LaunchPlan } from './launch';

export const MAX_LINE_CHARS = 64 * 1024 * 1024; // the engine's own budget is 256 Mi; ours protects the host's memory
const PARSE_ERROR_PREVIEW_CHARS = 4_096;
const CLOSE_AFTER_EXIT_GRACE_MS = 2_000;

export interface TransportProblem {
  // replay_*: the replay transport only (M2; debt wave 3). P5 O16 M2: host_lost and host_gap, the hosted transport only
  // (holder/transport.ts): its session host died with the session's process, or a reconnect to a live one found output
  // gone from its ring
  // P5 O16 M3: host_caught_up, an adoption's replay of the host's ring is over (not a problem: the session's barrier)
  kind: 'parse_error' | 'line_budget' | 'spawn_error' | 'stalled_write' | 'replay_mismatch' | 'replay_unrecorded_read' | 'host_lost' | 'host_gap' | 'host_caught_up';
  message: string;
  length: number; // characters of the offending line (0 for a spawn error or a replay item)
  typeGuess: string | null; // the `"type"` a malformed line seemed to carry
  replay?: { expected: string; got: string }; // the held out row and the unrecorded write, for the `meta replay_mismatch` row
  read?: { subtype: string; requestId: string }; // the unrecorded read the replay answered empty, for the `meta replay_unrecorded_read` row
  gap?: { holderId: string; fence: number; frontier: number; firstSeq: number; lostFrom: number }; // host_gap: the `meta host_attach {replayed: 'gap'}` row's fields, and the first sequence lost
}

// One stdout line: a parsed frame, or a problem with the raw preview. `raw` is the whole line for a frame and at most
// PARSE_ERROR_PREVIEW_CHARS for a problem, so a garbage line never pins its bytes in the journal. P5 O16 M2: `hseq`, the
// session host's sequence of the line (a frame or a parse problem read through one; absent on the direct and replay
// transports), which the session maps to the line's journal row before writing it (holder/checkpoint.ts).
export type TransportItem =
  | { frame: unknown; raw: string; error: null; hseq?: number }
  | { frame: null; raw: string; error: TransportProblem; hseq?: number };

// One stderr line; `hseq` as on a TransportItem (P5 O16 M2).
export interface StderrItem { text: string; hseq?: number }

export interface EngineTransport {
  readonly pid: number | null;
  // Parsed stdout lines, in order. RW6 (experimental): `drained`, whether every one received has been processed (AsyncQueue)
  frames: AsyncIterable<TransportItem> & { readonly drained?: boolean };
  stderr: AsyncIterable<StderrItem>; // one line per item
  // Abort discards a queued frame; a partially written frame closes stdin and reports stalled_write for cleanup.
  // RW6 (experimental): `immediate`, a write handed on now or rejected, never held for a connection nor resent after a
  // reconnect (the session host's transport; the direct one writes every frame at once in order)
  write(frame: StdinFrame, signal?: AbortSignal, opts?: { immediate?: boolean }): Promise<void>; // resolves when the bytes reached the OS pipe; rejects on EPIPE/closed
  // RW6 (the direct and hosted transports): whether an `immediate` write asked now would be handed on
  // rather than refused, so a caller can refuse before anything it does in the same stretch
  writable?(): boolean;
  endInput(): void; // stdin.end()
  kill(signal: 'SIGTERM' | 'SIGKILL'): void;
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  // P5 O16 M2 (holder/transport.ts; absent on the direct and replay transports): the session host holding the process,
  // and the session's word that the row of the record with host sequence `seq` is on disk (or that the record makes no
  // row, D44), which advances the acknowledged frontier
  readonly holder?: { pid: number; holderId: string; fence: number };
  journaled?(seq: number): void;
  // P5 O16 M3a fix wave 1: an adoption given up before its first write lets the session host go without releasing it
  // or touching its engine, so the next start adopts both again; the stream ends here. P5 O16 M3b: the handover's
  // (`ack`) acknowledges the frontier first and ends the connection gracefully
  detach?(opts?: { ack?: boolean }): void;
  // Ticket 851, M1 (holder/transport.ts): a prestart's promotion, the host's answer once its roster entry is written
  // without the mark, or a refusal (its reason, no answer within the bound, no connection); never rejects. `withinMs`
  // shortens the bound (the host start's), never lengthens it
  promote?(opts?: { withinMs?: number }): Promise<Promotion>;
}

export type Promotion = { ok: true } | { ok: false; message: string };

export class TransportClosed extends Error {
  constructor(detail: string) {
    super(`engine transport closed: ${detail}`);
    this.name = 'TransportClosed';
  }
}

// A transport's positive refusal. An ordinary closed pipe cannot say whether the line got there.
export class NotWritten extends TransportClosed {}

export class LineBudgetExceeded extends Error {
  // `lines`: the complete lines the same chunk closed before the remainder passed the budget; they are valid and
  // must be delivered before the error, in order.
  constructor(readonly length: number, readonly maxLineChars: number, readonly lines: string[]) {
    super(`line budget exceeded: an unterminated stdout line reached ${length} characters (budget ${maxLineChars})`);
    this.name = 'LineBudgetExceeded';
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Framing

export class LineSplitter {
  private readonly decoder = new StringDecoder('utf8');
  private parts: string[] = [];
  private pendingChars = 0;

  constructor(private readonly maxLineChars: number) {}

  // Characters held back waiting for a newline.
  get pending(): number {
    return this.pendingChars;
  }

  // Returns the complete lines the chunk closed, cleaned; throws LineBudgetExceeded once the unterminated remainder
  // passes the budget, carrying the lines this chunk completed first (the remainder is dropped so a caller that
  // continues does not throw again on the same bytes).
  push(chunk: Buffer | string): string[] {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    const lines: string[] = [];
    let start = 0;
    for (;;) {
      const nl = text.indexOf('\n', start);
      if (nl < 0) break;
      let line = text.slice(start, nl);
      if (this.parts.length > 0) {
        this.parts.push(line);
        line = this.parts.join('');
        this.parts = [];
        this.pendingChars = 0;
      }
      const cleaned = cleanLine(line);
      if (cleaned !== null) lines.push(cleaned);
      start = nl + 1;
    }
    const rest = text.slice(start);
    if (rest.length > 0) {
      this.pendingChars += rest.length;
      if (this.pendingChars > this.maxLineChars) {
        const length = this.pendingChars;
        this.parts = [];
        this.pendingChars = 0;
        throw new LineBudgetExceeded(length, this.maxLineChars, lines);
      }
      this.parts.push(rest);
    }
    return lines;
  }

  // The unterminated remainder at end of stream, cleaned, or null when there is none.
  flush(): string | null {
    const tail = this.decoder.end();
    if (tail.length > 0) this.parts.push(tail);
    const line = this.parts.join('');
    this.parts = [];
    this.pendingChars = 0;
    return cleanLine(line);
  }
}

// A line as the engine host reads it: a leading BOM and a trailing `\r` dropped; null for a blank line (P5 O16: the
// hosted transport applies the same rule to each line its session host relays raw, D43).
export function cleanLine(line: string): string | null {
  let out = line;
  if (out.charCodeAt(0) === 0xfeff) out = out.slice(1);
  if (out.endsWith('\r')) out = out.slice(0, -1);
  return out.trim().length === 0 ? null : out;
}

function typeGuess(line: string): string | null {
  const match = /"type"\s*:\s*"([^"]*)"/.exec(line);
  return match ? match[1]! : null;
}

// One cleaned stdout line as an item: its frame, or a parse problem with a bounded preview.
export function parseStdoutLine(line: string): TransportItem {
  try {
    return { frame: JSON.parse(line) as unknown, raw: line, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { frame: null, raw: line.slice(0, PARSE_ERROR_PREVIEW_CHARS), error: { kind: 'parse_error', message, length: line.length, typeGuess: typeGuess(line) } };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// A single-consumer async queue

export class AsyncQueue<T> implements AsyncIterable<T> {
  private readonly items: T[] = [];
  private readonly waiters: ((result: IteratorResult<T>) => void)[] = [];
  private done = false;

  push(item: T): void {
    if (this.done) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value: item, done: false });
    else this.items.push(item);
  }

  end(): void {
    if (this.done) return;
    this.done = true;
    for (const waiter of this.waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  // The consumer has finished with every item pushed: a `for await` asks for the next one only once its body is done with
  // the last, so it is waiting here exactly when nothing is buffered, handed over or in its body. False once ended.
  get drained(): boolean {
    return this.waiters.length > 0;
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length > 0) return Promise.resolve({ value: this.items.shift() as T, done: false });
        if (this.done) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
    };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The process

export function spawnEngine(plan: LaunchPlan, opts: { maxLineChars: number }): EngineTransport {
  const [file, ...args] = argvOf(plan);
  const child = spawn(file!, args, { cwd: plan.cwd, env: plan.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const frames = new AsyncQueue<TransportItem>();
  const stderr = new AsyncQueue<StderrItem>();
  const stdoutLines = new LineSplitter(opts.maxLineChars);
  const stderrLines = new LineSplitter(opts.maxLineChars);
  let ended = false; // every stream is done and `exited` settled
  let exitSeen: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  let stdinFailure: Error | null = null;

  let resolveExited!: (value: { code: number | null; signal: NodeJS.Signals | null }) => void;
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    resolveExited = resolve;
  });

  let stdoutEnded = false;
  const endFrames = () => {
    if (stdoutEnded) return;
    stdoutEnded = true;
    const tail = stdoutLines.flush();
    if (tail !== null) frames.push(parseStdoutLine(tail));
    frames.end();
  };

  let stalledWrite = false;
  let groupRetired = false;
  const signalGroup = (signal: 'SIGTERM' | 'SIGKILL') => {
    if (child.pid === undefined || groupRetired) return;
    try {
      process.kill(-child.pid, signal);
      if (signal === 'SIGKILL') groupRetired = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      groupRetired = true;
    }
  };
  // Graceful signals target the engine; a broken input pipe requires cleanup of the whole group.
  const kill = (signal: 'SIGTERM' | 'SIGKILL') => {
    if (exitSeen !== null || ended) return;
    if (signal === 'SIGTERM' && !stalledWrite) { child.kill(signal); return; }
    signalGroup(signal);
  };

  const finish = (exit: { code: number | null; signal: NodeJS.Signals | null }) => {
    if (ended) return;
    ended = true;
    endFrames();
    const errTail = stderrLines.flush();
    if (errTail !== null) stderr.push({ text: errTail });
    stderr.end();
    resolveExited(exit);
  };

  child.stdout.on('data', (chunk: Buffer) => {
    let lines: string[];
    try {
      lines = stdoutLines.push(chunk);
    } catch (error) {
      const budget = error as LineBudgetExceeded;
      for (const line of budget.lines) frames.push(parseStdoutLine(line)); // what the chunk completed before the overflow, in order
      frames.push({ frame: null, raw: '', error: { kind: 'line_budget', message: budget.message, length: budget.length, typeGuess: null } });
      child.stdout.destroy();
      kill('SIGKILL');
      return;
    }
    for (const line of lines) frames.push(parseStdoutLine(line));
  });
  child.stdout.on('end', endFrames);
  child.stdout.on('error', () => {
    /* a destroyed pipe after the line-budget kill; the exit follows */
  });

  child.stderr.on('data', (chunk: Buffer) => {
    let lines: string[];
    try {
      lines = stderrLines.push(chunk);
    } catch {
      return; // stderr noise over the budget is dropped, never fatal
    }
    for (const line of lines) stderr.push({ text: line });
  });
  child.stderr.on('error', () => {});

  child.stdin.on('error', (error: Error) => {
    stdinFailure = error; // EPIPE after the engine died; pending writes reject through their callbacks
  });

  child.on('error', (error: Error) => {
    // A spawn failure (ENOENT, EACCES): no exit event may follow.
    stdinFailure = stdinFailure ?? error;
    frames.push({ frame: null, raw: '', error: { kind: 'spawn_error', message: error.message, length: 0, typeGuess: null } });
    finish({ code: null, signal: null });
  });
  child.on('exit', (code, signal) => {
    exitSeen = { code, signal };
    // TERM gave the engine its flush opportunity. Retire any remaining members now, at the owned child's
    // exit event, not from a later close/grace timer that could target a recycled group id. Public kill()
    // stays closed after leader exit, and a group already killed (or observed absent) is never signalled again.
    if (stalledWrite) signalGroup('SIGKILL');
    groupRetired = true;
    // 'close' waits for every stdio pipe; a grandchild holding one must not keep the session in limbo.
    setTimeout(() => {
      if (!ended) {
        child.stdout.destroy();
        child.stderr.destroy();
        finish(exitSeen!);
      }
    }, CLOSE_AFTER_EXIT_GRACE_MS).unref();
  });
  child.on('close', (code, signal) => finish(exitSeen ?? { code, signal }));

  const stdinOpen = (): boolean => !ended && exitSeen === null && stdinFailure === null && !child.stdin.destroyed && !child.stdin.writableEnded;

  let chain: Promise<void> = Promise.resolve();
  const writeNow = (data: string): Promise<void> =>
    new Promise((resolve, reject) => {
      if (!stdinOpen()) {
        reject(new TransportClosed(stdinFailure ? stdinFailure.message : exitSeen ? 'the process exited' : 'stdin is closed'));
        return;
      }
      let waiting = 1;
      const settle = () => {
        waiting -= 1;
        if (waiting === 0) resolve();
      };
      const fail = (error: Error) => reject(error instanceof TransportClosed ? error : new TransportClosed(error.message));
      const accepted = child.stdin.write(data, (error) => (error ? fail(error) : settle()));
      if (!accepted) {
        waiting += 1;
        const onDrain = () => {
          child.stdin.off('error', onError);
          child.stdin.off('close', onClose);
          settle();
        };
        const onError = (error: Error) => {
          child.stdin.off('drain', onDrain);
          child.stdin.off('close', onClose);
          fail(error);
        };
        const onClose = () => {
          child.stdin.off('drain', onDrain);
          child.stdin.off('error', onError);
          fail(new TransportClosed('stdin closed before drain'));
        };
        child.stdin.once('drain', onDrain);
        child.stdin.once('error', onError);
        child.stdin.once('close', onClose);
      }
    });

  return {
    get pid() {
      return child.pid ?? null;
    },
    frames,
    stderr,
    writable: stdinOpen,
    write(frame, signal) {
      const data = JSON.stringify(frame) + '\n';
      return new Promise<void>((resolve, reject) => {
        let started = false;
        const onAbort = () => {
          if (started) {
            stalledWrite = true;
            child.stdin.destroy(); // never finish a partially written mutation after its deadline
            frames.push({ frame: null, raw: '', error: { kind: 'stalled_write', message: 'A stalled control write was aborted; ending the engine because its input is incomplete.', length: 0, typeGuess: null } });
          }
          reject(new TransportClosed('write aborted'));
        };
        if (signal?.aborted) { onAbort(); return; }
        signal?.addEventListener('abort', onAbort, { once: true });
        const turn = chain.then(async () => {
          if (signal?.aborted) return; // the caller already rejected; the frame never reaches stdin
          started = true;
          await writeNow(data);
        });
        chain = turn.catch(() => {}); // one failed write does not poison the chain
        void turn.then(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, (error: unknown) => {
          signal?.removeEventListener('abort', onAbort);
          reject(error);
        });
      });
    },
    endInput() {
      if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.end();
    },
    kill,
    exited,
  };
}
