// The board's service on the spine (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §8; P4 to P6, P9,
// P10, P22): the part of MAWS that runs the `sminos task` commands, the reader's two and the door, for the page server
// in process (`SpineRoot.taskBoard`) and for B3's wire later. It holds nothing of the board: every answer is the
// command's, read under the model (@shared/task-board/model), and every change is lines handed to the door.
//
// Making it starts nothing (no timer, no watch, no command): the command is found with C3's locator, with a proof cache
// of the board's own, only when a board is first asked for. A `sminos` that knows the Task Board knows the sheet, so the
// sheet's probe proves the launcher; whether it knows the `task` verbs is read from a reader's exit 2. Every command
// runs without the parent session's variables (./cli.ts). The door is handed each line as the text the caller gave,
// never one written again from its parse, after `readLine` has read a copy of it.
import { BOARD_ACT_MAX, readLine } from '@shared/task-board/lines';
import { BoardShownSchema, BoardSnapshotSchema, BoardVerdictSchema, isTaskId, type BoardActResult, type BoardRead, type BoardUnreadable, type BoardVerdict, type TaskRead } from '@shared/task-board/model';
import { locateSminos, type LocateDeps, type Located, type ProofCache } from '../sheet/locate';
import { SHEET_TIMING } from '../sheet/timing';
import { boardEnvironment, runBoard, type BoardRun } from './cli';
import { BOARD_TIMING, type BoardTiming } from './timing';

export interface TaskBoardServiceDeps {
  home: Promise<string>; // the sminos home, as the sheet's service gets it
  shell: Promise<Record<string, string>>; // the login shell's environment
  env: Record<string, string | undefined>; // MAWS's own (MAWS_SMINOS_CLI is read from it)
  configHome: Promise<string>; // the engine's config home, where the plugin's installation is read
  timing?: Partial<BoardTiming>; // the tests' seam, over BOARD_TIMING
  locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>; // the tests' seam: the locator's own
}

export interface TaskBoardService {
  board(): Promise<BoardRead>; // sminos task list --json (P9)
  closed(): Promise<BoardRead>; // sminos task list --closed --json (P17; P9's rule, a run of its own)
  task(id: string): Promise<TaskRead>; // sminos task show <id> --json; an id not whole t[1-9][0-9]* is no task, and runs nothing
  // sminos task act: each line's own text, one a line (P10). `allowed`, where given, is asked immediately before the
  // door is started, each start included: false there and nothing runs, answered refused (the page's route: the browser
  // still paired, since finding the command can take seconds and an unpair meanwhile must start nothing)
  act(lines: readonly string[], allowed?: () => boolean): Promise<BoardActResult>;
  stop(): void;
}

type Cannot = { ok: false; why: BoardUnreadable; detail: string };

// Each a sentence a card can show, holding no path.
const DETAIL = {
  oldSminos: 'The installed sminos is older than the Task Board.',
  notStarted: 'The sminos command could not be started.',
  unreadable: 'The board’s store on this Mac could not be read.',
  answer: 'sminos answered the board in a form MAWS does not read.',
  tooLarge: 'The board is too large to read here.',
  noAnswer: 'sminos did not answer in time.',
  failed: 'sminos could not read the board.',
  stopped: 'The board is not served now.',
  noHome: 'MAWS could not find the sminos home or the login shell’s environment.',
} as const;
const MESSAGE = {
  none: 'An act carries at least one line.',
  tooMany: `An act carries at most ${BOARD_ACT_MAX} lines.`,
  line: (n: number) => `Line ${n} is not a line the board sends; nothing was applied.`,
  refused: 'sminos refused the lines; nothing was applied.',
  busy: 'The board was busy; send again.',
  noAnswer: 'sminos did not answer in time; send again.',
  answer: 'sminos answered in a form MAWS does not read; send again.',
  failed: 'sminos could not apply the act; send again.',
  notAllowed: 'The act is no longer allowed from here; nothing was applied.',
} as const;

// A location that failed, as the board says it: a sminos older than the sheet is older than the Task Board too.
const cannotOf = (located: Extract<Located, { ok: false }>): Cannot =>
  located.reason === 'no-sheet-verbs' ? { ok: false, why: 'old-sminos', detail: DETAIL.oldSminos } : { ok: false, why: located.reason, detail: located.detail };

/**
 * A run shared by every caller that asks while it has not started (P9): a caller that arrives while one is out waits
 * for the next, which starts once that one ends, so a caller told of a change is never handed a read that began
 * before it asked.
 */
function coalesced<T>(run: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  let queued: Promise<T> | null = null;
  const start = (): Promise<T> => {
    const current = run().finally(() => {
      if (running === current) running = null;
    });
    running = current;
    return current;
  };
  return () => {
    if (queued !== null) return queued;
    if (running === null) return start();
    const next = running.then(
      () => undefined,
      () => undefined,
    ).then(() => {
      queued = null;
      return start();
    });
    queued = next;
    return next;
  };
}

const LATE = Symbol('late');

/** `promise`, or LATE once `deadline` passes first; it rejects as `promise` does. */
function within<T>(promise: Promise<T>, deadline: number): Promise<T | typeof LATE> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => resolve(LATE), Math.max(0, deadline - Date.now()));
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

const parsedJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

export function createTaskBoardService(deps: TaskBoardServiceDeps): TaskBoardService {
  const timing: BoardTiming = { ...BOARD_TIMING, ...deps.timing };
  const proofs: ProofCache = new Set();
  let stopped = false;
  // The inputs are promises the spine made (the sminos home's can reject, under a test runner, for a home under the
  // real ~/.claude); one is awaited only when a board is asked for, so each is handled here, where it is made, and a
  // board asked for then answers that it cannot be read.
  for (const input of [deps.home, deps.shell, deps.configHome]) input.catch(() => {});

  // The command found and run within one bound, `ms` for the whole call: the waits on the inputs and on the locator
  // are raced against it, and the deadline is read again before the command starts, so a call whose time ran out never
  // reaches the command afterwards, whatever an input or a probe still pending does later. A command that could not be
  // started empties the proof cache (a plugin update removes the old version's directory) and is found once more
  // before it is `not-runnable`.
  async function run(args: readonly string[], input: string, ms: number, allowed: () => boolean = () => true): Promise<Extract<BoardRun, { started: true }> | Cannot | 'not-allowed'> {
    const deadline = Date.now() + ms;
    const late: Cannot = { ok: false, why: 'failed', detail: DETAIL.noAnswer };
    for (let attempt = 1; ; attempt += 1) {
      const inputs = await within(Promise.all([deps.shell, deps.configHome, deps.home]), deadline).catch(() => null);
      if (inputs === null) return { ok: false, why: 'failed', detail: DETAIL.noHome };
      if (inputs === LATE) return late;
      const [shell, configHome, home] = inputs;
      const left = deadline - Date.now();
      if (left <= 0) return late;
      const located = await within(locateSminos({ env: deps.env, shell: boardEnvironment(shell), configHome, home, proofs, probeMs: Math.min(SHEET_TIMING.probeMs, left), ...deps.locate }), deadline).catch(() => null);
      if (located === LATE || Date.now() >= deadline) return late;
      if (located === null) return { ok: false, why: 'failed', detail: DETAIL.failed };
      if (!located.ok) return cannotOf(located);
      if (stopped) return { ok: false, why: 'failed', detail: DETAIL.stopped };
      if (!allowed()) return 'not-allowed';
      const ran = await runBoard(located.cli, args, input, deadline - Date.now());
      if (ran.started) return ran;
      proofs.clear();
      if (attempt === 2) return { ok: false, why: 'not-runnable', detail: DETAIL.notStarted };
    }
  }

  // A reader's run read by §8's table: 0 its output under the model, 2 a sminos older than the Task Board, 1 a store
  // that could not be read; an answer past the bound, or one that does not parse, unreadable; no answer, failed.
  async function read<T>(args: readonly string[], answer: (printed: unknown) => T | null, also?: { 3: T }): Promise<T | Cannot> {
    if (stopped) return { ok: false, why: 'failed', detail: DETAIL.stopped };
    const ran = await run(args, '', timing.readMs);
    if (ran === 'not-allowed') return { ok: false, why: 'failed', detail: DETAIL.failed }; // a reader is always allowed
    if ('ok' in ran) return ran;
    if (ran.overflowed) return { ok: false, why: 'unreadable', detail: DETAIL.tooLarge };
    if (ran.timedOut) return { ok: false, why: 'failed', detail: DETAIL.noAnswer };
    switch (ran.code) {
      case 0:
        return answer(parsedJson(ran.stdout)) ?? { ok: false, why: 'unreadable', detail: DETAIL.answer };
      case 1:
        return { ok: false, why: 'unreadable', detail: DETAIL.unreadable };
      case 2:
        return { ok: false, why: 'old-sminos', detail: DETAIL.oldSminos };
      case 3:
        if (also !== undefined) return also[3];
        return { ok: false, why: 'failed', detail: DETAIL.failed };
      default:
        return { ok: false, why: 'failed', detail: DETAIL.failed };
    }
  }

  const snapshot = (printed: unknown): BoardRead | null => {
    const parsed = BoardSnapshotSchema.safeParse(printed);
    return parsed.success ? { ok: true, board: parsed.data } : null;
  };
  const board = coalesced(() => read<BoardRead>(['task', 'list', '--json'], snapshot));
  const closed = coalesced(() => read<BoardRead>(['task', 'list', '--closed', '--json'], snapshot));

  // Exit 0's standard output: one verdict a line, each under the model, matched to the lines by key and returned in
  // the lines' order; anything else is not an answer to this call.
  function verdictsOf(stdout: string, keys: readonly string[]): BoardActResult {
    const unreadable: BoardActResult = { ok: false, why: 'failed', message: MESSAGE.answer };
    const printed = stdout.split('\n').filter((line) => line.trim() !== '');
    if (printed.length !== keys.length) return unreadable;
    const verdicts: (BoardVerdict | null)[] = printed.map((line) => {
      const parsed = BoardVerdictSchema.safeParse(parsedJson(line));
      return parsed.success ? parsed.data : null;
    });
    const ordered: BoardVerdict[] = [];
    const taken = new Set<number>();
    for (const key of keys) {
      const at = verdicts.findIndex((verdict, i) => verdict !== null && verdict.key === key && !taken.has(i));
      if (at < 0) return unreadable;
      taken.add(at);
      ordered.push(verdicts[at]!);
    }
    return { ok: true, verdicts: ordered };
  }

  return {
    board,
    closed,

    async task(id) {
      if (!isTaskId(id)) return { ok: true, task: null };
      return read<TaskRead>(
        ['task', 'show', id, '--json'],
        (printed) => {
          const parsed = BoardShownSchema.safeParse(printed);
          return parsed.success ? { ok: true, seq: parsed.data.seq, task: parsed.data.task } : null;
        },
        { 3: { ok: true, task: null } },
      );
    },

    async act(lines, allowed) {
      if (lines.length === 0) return { ok: false, why: 'refused', message: MESSAGE.none };
      if (lines.length > BOARD_ACT_MAX) return { ok: false, why: 'refused', message: MESSAGE.tooMany };
      // Each line read as it came, before anything runs; the keys are what the verdicts are matched by. A copy of the
      // caller's array, so what is handed to the door is what was checked.
      const texts = [...lines];
      const keys: string[] = [];
      for (const [i, text] of texts.entries()) {
        const line = readLine(text);
        if (line === null) return { ok: false, why: 'refused', message: MESSAGE.line(i + 1) };
        keys.push(line.key);
      }
      if (stopped) return { ok: false, why: 'failed', message: DETAIL.stopped };
      const ran = await run(['task', 'act'], texts.map((text) => `${text}\n`).join(''), timing.actMs, allowed);
      if (ran === 'not-allowed') return { ok: false, why: 'refused', message: MESSAGE.notAllowed };
      if ('ok' in ran) return { ok: false, why: ran.why === 'unreadable' ? 'failed' : ran.why, message: ran.detail };
      if (ran.timedOut) return { ok: false, why: 'failed', message: MESSAGE.noAnswer };
      switch (ran.code) {
        case 0:
          return verdictsOf(ran.stdout, keys);
        case 2:
          return { ok: false, why: 'refused', message: MESSAGE.refused };
        case 75:
          return { ok: false, why: 'busy', message: MESSAGE.busy };
        case 3:
          // The door refusing a session: unreachable while every command runs without the session's variables (P6).
          console.warn('[task-board] sminos task act refused MAWS as a session (exit 3), though MAWS runs it without the session’s variables');
          return { ok: false, why: 'failed', message: MESSAGE.failed };
        default:
          return { ok: false, why: 'failed', message: MESSAGE.failed };
      }
    },

    stop() {
      stopped = true;
    },
  };
}
