// The writer's door (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §E; S1; X2): every change MAWS
// makes to a sheet is inbox lines appended by `sminos sheet put --session <id>`, the one code path that holds the
// record's lock. The command runs with `execFile`, no shell, the lines as compact JSON on standard input, one a line;
// each exit is read as C2's I3 and the set's README give it. What became of an act is read from the model's `sent`
// (S15), never from this: the door's results are only its first word.
//
// After `busy` or `failed` a surface sends the same inbox lines again, under the same keys: after a timeout nobody
// knows whether the lines were appended, and the key is what makes a resend the same act (composite §4.2).
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, §T5, §T7, N28):
// the session asked may be a record's keeper or a former keeper, which the door resolves; exit 5 (the record fell back:
// nothing appended) is a refusal that names where the conversation went (`successor`, from the door's printed object); and a put the
// endpoint judged names the keeper and generation it was judged for, which the door appends under only while they are
// the record's (exit 6, `moved`, with the record's pair, nothing appended).
import { execFile } from 'node:child_process';
import { SheetPutEntrySchema, isSheetSession, type SheetJudged, type SheetLine, type SheetPutResult } from '@shared/sheet/model';

/** A `sminos` MAWS found, with the environment it runs under: the login shell's, `SMINOS_HOME` the reader's home. */
export interface SminosCli {
  path: string;
  env: Record<string, string>;
  source: 'named' | 'plugin';
}

/** What a run of the command came to. */
export type SminosRun =
  | { started: false } // the executable could not be started (missing, not executable)
  | { started: true; code: number | null; timedOut: boolean; stdout: string; stderr: string };

const OUTPUT_MAX = 4 * 1024 * 1024; // the door prints one result per line it took, at most fifty

const KILL_GRACE_MS = 500; // after the bound's SIGTERM, how long the command has before SIGKILL

/**
 * Runs the command once, with `input` on standard input. At `timeoutMs` it answers timed out whatever the command does,
 * sends it SIGTERM, and SIGKILL after a short grace: a launcher that ignores SIGTERM, or a child of it that holds the
 * pipes open, does not hold the caller past its bound. Never rejects.
 */
export function runSminos(cli: Pick<SminosCli, 'path' | 'env'>, args: readonly string[], input: string, timeoutMs: number): Promise<SminosRun> {
  return new Promise((resolve) => {
    let settled = false; // `settle` runs only from callbacks, after `bound` is set
    const settle = (run: SminosRun) => {
      if (settled) return;
      settled = true;
      clearTimeout(bound);
      resolve(run);
    };
    const child = execFile(cli.path, args, { env: cli.env, maxBuffer: OUTPUT_MAX, encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
      if (error === null) return settle({ started: true, code: 0, timedOut: false, stdout, stderr });
      const code = (error as NodeJS.ErrnoException & { code?: unknown }).code;
      // A spawn failure carries the system's code (`ENOENT`, `EACCES`); an exit, its number.
      if (typeof code === 'string' && child.pid === undefined) return settle({ started: false });
      settle({ started: true, code: typeof code === 'number' ? code : null, timedOut: false, stdout, stderr });
    });
    const bound = setTimeout(() => {
      settle({ started: true, code: null, timedOut: true, stdout: '', stderr: '' });
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, KILL_GRACE_MS).unref();
    }, timeoutMs);
    child.stdin?.on('error', () => {}); // a command that exits before reading its input closes the pipe: its exit says why
    child.stdin?.end(input);
  });
}

/** Why a put failed when the command itself could not be started; the service locates the command again on it. */
export const DOOR_NOT_STARTED = 'The sminos command could not be started.';

const firstLine = (text: string): string => text.split('\n').find((line) => line.trim() !== '')?.trim() ?? '';

/** Why a put was not appended to a record that fell back (exit 5), naming nobody. */
export const FELL_BACK = 'This sheet’s conversation moved on to another session; its sheet takes no more answers.';

/** Why a put the endpoint judged was not appended: another session keeps the record now (exit 6). */
export const DOOR_MOVED = 'Another session keeps this sheet now; nothing was appended.';

/**
 * One call of the door: the lines appended as one act (one batch when there are several), and its first word on each.
 * `judged` (C8): the keeper and generation a remote put was judged on, passed as `--keeper` and `--keeper-gen`.
 */
export async function putLines(cli: SminosCli, session: string, lines: readonly SheetLine[], timeoutMs: number, judged?: SheetJudged): Promise<SheetPutResult> {
  const input = lines.map((line) => `${JSON.stringify(line)}\n`).join('');
  const keeper = judged === undefined ? [] : ['--keeper', judged.keeper, '--keeper-gen', String(judged.keeperGen)];
  const run = await runSminos(cli, ['sheet', 'put', '--session', session, ...keeper], input, timeoutMs);
  if (!run.started) return { ok: false, why: 'failed', message: DOOR_NOT_STARTED };
  if (run.timedOut) return { ok: false, why: 'failed', message: 'The sminos command did not answer in time; send again.' };
  switch (run.code) {
    case 0:
      return resultsOf(run.stdout, session, lines);
    case 2:
      return { ok: false, why: 'refused', message: firstLine(run.stderr) || 'The sminos command refused the lines; nothing was appended.' };
    case 3:
      return { ok: false, why: 'no-sheet', message: 'This session has no question sheet on this Mac.' };
    case 5: // C8: the record fell back. The session the conversation moved on to is taken from the door's printed object
      // (`successor`), never from its standard error, so each caller is told it as it may see it: the endpoint names it
      // only to a caller who views that session's sheet. The door checks a stale judged pair (exit 6) before this exit.
      return fellBackOf(run.stdout, session);
    case 6: // C8: only a put that named a keeper is answered so
      return judged === undefined ? FAILED : movedOf(run.stdout, session);
    case 75:
      return { ok: false, why: 'busy', message: 'The sheet was busy; send again.' };
    default:
      return FAILED;
  }
}

// Exit 5's standard output: `{ session, fallback: { successor, why } }`. The successor is taken only when the output
// names the session asked and a successor in a session's form; otherwise the refusal names nobody.
function fellBackOf(stdout: string, session: string): SheetPutResult {
  const refusal: SheetPutResult = { ok: false, why: 'refused', message: FELL_BACK };
  let printed: unknown;
  try {
    printed = JSON.parse(stdout);
  } catch {
    return refusal;
  }
  const { session: named, fallback } = (printed ?? {}) as { session?: unknown; fallback?: { successor?: unknown } };
  const successor = fallback?.successor;
  return named === session && typeof successor === 'string' && isSheetSession(successor) ? { ...refusal, successor } : refusal;
}

const FAILED: SheetPutResult = { ok: false, why: 'failed', message: 'The sminos command could not append the lines; send again.' };

// Exit 6's standard output: `{ session, keeper, keeperGen }`, the record's pair, taken only when it names the session
// asked and a pair in the form a keeper takes; anything else is no answer to this call, and nothing was appended.
function movedOf(stdout: string, session: string): SheetPutResult {
  let printed: unknown;
  try {
    printed = JSON.parse(stdout);
  } catch {
    return FAILED;
  }
  const { session: named, keeper, keeperGen } = (printed ?? {}) as { session?: unknown; keeper?: unknown; keeperGen?: unknown };
  if (named !== session || typeof keeper !== 'string' || !isSheetSession(keeper) || typeof keeperGen !== 'number' || !Number.isInteger(keeperGen) || keeperGen < 0) return FAILED;
  return { ok: false, why: 'busy', message: DOOR_MOVED, moved: { keeper, keeperGen } };
}

// Exit 0's standard output: `{ session, results }`, one result a line taken. Taken only when it names the session asked
// for and holds one result for each line sent, matched by key: anything else is not an answer to this call.
function resultsOf(stdout: string, session: string, lines: readonly SheetLine[]): SheetPutResult {
  const unreadable: SheetPutResult = { ok: false, why: 'failed', message: 'The sminos command answered in a form MAWS does not read; send again.' };
  let printed: unknown;
  try {
    printed = JSON.parse(stdout);
  } catch {
    return unreadable;
  }
  const { session: named, results } = (printed ?? {}) as { session?: unknown; results?: unknown };
  if (named !== session || !Array.isArray(results)) return unreadable;
  const parsed = results.map((entry) => SheetPutEntrySchema.safeParse(entry));
  if (!parsed.every((entry) => entry.success)) return unreadable;
  const entries = parsed.map((entry) => entry.data!);
  const keys = (keyed: readonly { key: string }[]) => keyed.map(({ key }) => key).sort().join('\n');
  if (keys(entries) !== keys(lines)) return unreadable;
  return { ok: true, results: entries };
}
