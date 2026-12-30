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
//
// B3's M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20) adds what MAWS's waker asks of it: the
// reader `waiting`, the deliverer's `tell` (lines `readTellLine` reads, which `act` goes on refusing), and the version
// of the published set the installed command ships beside itself (`setVersion`), read from a file and never by running
// the command. A board read carries `wakesMaws` where the spine gives the waker's answer.
//
// The Task Board's B6 (M2; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §25, W11 and W12): a
// surface may hand `act` the human's reopen, which goes to the door as its own bytes like any line; its verdict is read
// under the reopen's own schema and answered in `reopened`, beside the others' `verdicts`. Every reader's `set` is passed
// on as the command printed it, `task` carrying it beside the task.
//
// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y19 to Y23): every board
// read and task read says the service reads and stages files (`files: true`). A file's bytes are read once through
// `sminos task file` into a nameless copy of the service's own and answered in pages from it (./files.ts); a staging is
// an upload in pieces, handed whole to `sminos task stage -`. Both copies live under the daemon's own directory
// (`copies`). A file is read where sminos keeps it, by the place its published set gives, and through the command where it
// is not found there (./files.ts, since 2026-12-25); nothing else under the sminos home is opened, and nothing written. A line's files go to the door as the bytes given,
// like any line, and a `file-missing` verdict is read under its own schema and answered by its key in `fileMissing`.
//
// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41, L14 to L16): a `defer` and an
// `undefer` go to the door as their bytes like any line, and their verdicts are read under their own schema and answered
// in `deferred`. A reader older than the set's version 8 hands on a stored `deferred` it did not judge (a day that has
// come, a task an older door closed and the human reopened), so every task of a read whose `set` is absent or under 8
// loses its `deferred`, and so does each of its outcomes, here, before the reader's answer is parsed (a damaged record
// it handed on then costs nothing); every read answered says the service does so (`defers: true`).
//
// The Task Board's B8 (M5; the same document's §46, L35 and L36): a `dismiss` goes to the door as its bytes like any
// line, and its verdict is read under its own schema and answered in `dismissed`. Who closed a task (a closing's `by` and
// `dismissed`, an outcome's `by`, a task's `closings`) passes as the model parsed it, whatever the reader's `set`: no reader
// judges it, so an older one hands on what the store holds; every read answered says the service sends a dismissal
// (`dismisses: true`).
//
// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, N17 to N19): every board
// read and task read says the service hands on linked copies and reads their bytes (`links: true`); a task's and a
// comment's `links` pass as the model parsed them, whatever the reader's `set`, since whether a surface draws them is the
// read's `set` and this word together (`readTakesLinks`). A linked copy's bytes come from `sminos task file`, which prints
// a file or a linked copy by its id, into the same held copies a file's do: one run of the command a copy, whichever read
// asked first. `linked` answers any of the nine kinds; `file` answers the seven alone, as it always has.
//
// The hosted store's H8 (T7; docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 4): every board read and
// task read says a `defer` and an `undefer` may name the deferral their card showed (`namesDeferral: true`), which a
// surface writes only where the read's `set` takes it too (`readNamesDeferral`); an undefer's `stale` is read under its own
// schema and answered in `undeferStale`.
//
// The hosted store's H3 (M2; docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T3, T7, T9): what the board's
// kind syncs and presses through, apart from the two interfaces above (`TaskBoardStore`). `whole` is one run of
// `sminos task list --all --json`, each task handed on as the parsed object the reader printed, never under the
// model, which drops what it does not know and is pinned at an older version of the set than an installed sminos prints.
// `handLine` is one run of the door with one line, never sent again and unread: its exit and what it printed.
import { constants } from 'node:fs';
import { open, readFile, realpath, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ATTACHED_KINDS, ATTACHED_PAGE_BYTES, extensionOf, VIDEO_MAX } from '@shared/attached-files/kinds';
import { isAttachedKind } from '@shared/attached-files/linked';
import type { ShellSource } from '@shared/host/shell-env';
import { BOARD_ACT_MAX, readLine, readTellLine } from '@shared/task-board/lines';
import { BoardDeferVerdictSchema, BoardDismissVerdictSchema, BoardFileMissingSchema, BoardReopenVerdictSchema, BoardShownSchema, BoardSnapshotSchema, BoardStagedSchema, BoardUndeferStaleSchema, BoardVerdictSchema, BoardWaitingSchema, isFileId, isTaskId, setTakesDefer, type BoardActLine, type BoardActResult, type BoardDeferVerdict, type BoardDismissVerdict, type BoardFileRead, type BoardLinkedRead, type BoardRead, type BoardReopenVerdict, type BoardStageRefusal, type BoardStaged, type BoardUnreadable, type BoardUndeferStale, type BoardVerdict, type BoardTellResult, type TaskRead, type WaitingRead } from '@shared/task-board/model';
import { locateCommand, locateSminos, type LocateDeps, type Located, type ProofCache, type SminosCli } from '../sheet/locate';
import { SHEET_TIMING } from '../sheet/timing';
import { boardEnvironment, runBoard, type BoardInput, type BoardRun, type BoardSink } from './cli';
import { createHeldCopies, createUploads, FILE_TIMING, UPLOAD_WORDS, writeAll, type Fetched, type OpenCopy } from './files';
import { BOARD_TIMING, type BoardTiming } from './timing';
import { WAKE } from './waker';
import type { TaskHanded, TaskWhole } from '@shared/task-store/source';

export interface TaskBoardServiceDeps {
  home: Promise<string>; // the sminos home, as the sheet's service gets it
  shell: ShellSource; // the login shell's environment, read at each run
  env: Record<string, string | undefined>; // MAWS's own (MAWS_SMINOS_CLI is read from it)
  configHome: Promise<string>; // the engine's config home, where the plugin's installation is read
  copies: string; // B7: the daemon's own directory where the nameless copies of files and uploads are made, never under the sminos home
  timing?: Partial<ServiceTiming>; // the tests' seam, over BOARD_TIMING, the waker's WAKE.doorAgainMs and FILE_TIMING
  locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>; // the tests' seam: the locator's own
  openCopy?: OpenCopy; // the tests' seam: how a copy's or an upload's file is opened (namelessFile)
  // B3's M4 (Q7): whether MAWS starts a MAWS-run session an act asked to wake, which a board read carries as `wakesMaws`;
  // null, or absent (B2's page with no waker, the wake switch off), and a read carries none
  wakes?: () => boolean | null;
}

type ServiceTiming = BoardTiming & { doorAgainMs: number } & { [K in keyof typeof FILE_TIMING]: number };

/** What a staging's commit answers: the file staged, or why not (B7's §32). */
export type BoardStageCommit = { ok: true; file: BoardStaged['file'] } | BoardStageRefusal;

export interface TaskBoardService {
  board(): Promise<BoardRead>; // sminos task list --json (P9)
  closed(): Promise<BoardRead>; // sminos task list --closed --json (P17; P9's rule, a run of its own)
  task(id: string): Promise<TaskRead>; // sminos task show <id> --json; an id not whole t[1-9][0-9]* is no task, and runs nothing
  // sminos task act: each line's own text, one a line (P10). `allowed`, where given, is asked immediately before the
  // door is started, each start included: false there and nothing runs, answered refused (the page's route: the browser
  // still paired, since finding the command can take seconds and an unpair meanwhile must start nothing)
  act(lines: readonly string[], allowed?: () => boolean): Promise<BoardActResult>;
  // B3's M4 (§20): sminos task waiting --json, a run of its own (P9's rule)
  waiting(): Promise<WaitingRead>;
  // B3's M4 (§20): one call of the door with the waker's `tell` lines, each its own text: at most BOARD_ACT_MAX, each
  // read by `readTellLine`. A call the door did not answer, or answered busy or failed, is sent again as the same bytes,
  // twice more, `doorAgainMs` apart; what was last heard is answered. It mints nothing and writes no line again. Each
  // line's result is its own: a verdict the door printed for a line before the call failed or was cut short is that
  // line's, and a line with none is null, unknown, with `failure` the last sending's answer that left it so.
  tell(lines: readonly string[]): Promise<BoardTellResult>;
  // B3's M4 (§20): the `version` of the published set the installed command ships beside itself
  // (`<plugin>/types/tasks/MANIFEST.json`, two directories up from the launcher's real path), for the command the locator
  // finds where it is (`locateCommand`) and never runs; null where none is there or it does not read. No process is
  // started and nothing under the sminos home is read.
  setVersion(): Promise<number | null>;
  stop(): void;
}

/**
 * B7's §32: what the service does with files, apart from TaskBoardService so that a part that serves no file (the page
 * server until B7's M3) is handed only what it uses.
 */
export interface TaskBoardFiles {
  // B7 (§32, Y19): `length` bytes (at most ATTACHED_PAGE_BYTES) of the file `id` from `offset`, its kind read from its
  // bytes and `bytes` its size, from the service's own copy; one run of `sminos task file` a file while the copy is held.
  // An id that is not 64 hex runs nothing and is `gone`, as are a file the store does not hold and bytes of no kind or
  // past their bound
  file(id: string, offset: number, length: number): Promise<BoardFileRead>;
  // B9 (§51, N18): a page of the linked copy `id`, as `file` reads one, from the same held copies, its kind any of the
  // nine read from its bytes; `gone` for an id that is not 64 hex (nothing runs), a copy the store does not hold, and
  // bytes past their kind's bound (LINKED_MAX for text and other, a video's for a recording)
  linked(id: string, offset: number, length: number): Promise<BoardLinkedRead>;
  // B7 (§32, Y20): a staging, an upload in pieces handed whole to `sminos task stage -` at its commit. `allowed`, where
  // given, is asked immediately before the command starts, as `act`'s is
  stageBegin(): Promise<{ ok: true; upload: string } | BoardStageRefusal>;
  stageAppend(upload: string, piece: Uint8Array): Promise<{ ok: true } | BoardStageRefusal>;
  stageCommit(upload: string, allowed?: () => boolean): Promise<BoardStageCommit>;
  stageDrop(upload: string): void;
  stageBytes(bytes: Uint8Array, allowed?: () => boolean): Promise<BoardStageCommit>; // the three in one, for the page's route
}

/**
 * The hosted store's H3 (M2): what the board's kind reads and presses through, apart from TaskBoardService so that
 * nothing that serves the board's surfaces is handed it.
 */
export interface TaskBoardStore {
  // sminos task list --all --json: the open tasks and the closed ones its store keeps, from one read at one `seq`, each
  // as the parsed object the reader printed. Coalesced as the other readers are, and read by §8's table of exits; an
  // answer past BOARD_OUTPUT_MAX is unreadable, so a board too large for its reader gives no list
  whole(): Promise<({ ok: true } & TaskWhole) | { ok: false; why: BoardUnreadable; detail: string }>;
  // One run of the door with `text` as its one line, bounded by `actMs`, never sent again: its exit and every JSON object
  // it printed on standard output, one a line, unread. A text that holds a line break runs nothing. `stands` is asked
  // immediately before the door is started, once the command is found (T7: the kind's look, which the waits for the
  // spine and the command must not outlast); false there, and nothing runs, answered `moved`
  handLine(text: string, stands: () => boolean, verb?: 'act' | 'kept'): Promise<TaskHanded>;
  stageFrom(fd: number, allowed: () => boolean): Promise<BoardStageCommit>;
}

type Cannot = { ok: false; why: BoardUnreadable; detail: string };
// A line handed to the door, as its verdict is matched and read: by its key, under a reopen's schema, a defer's or an
// undefer's (B8, which keeps the act so a verdict of the other one is no answer), a dismiss's (B8's M5), or the others';
// one that names files may be answered `file-missing` (B7)
type ActLine = { key: string; reopen: boolean; defer?: 'defer' | 'undefer'; dismiss?: true; files?: boolean };
const namesFiles = (line: BoardActLine): boolean => (line.act === 'done' || line.act === 'decline' || line.act === 'comment') && line.files !== undefined;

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
// B7: what a staging's refusal says. Each a sentence a card can show, holding no path.
const STAGE_WORDS = {
  ...UPLOAD_WORDS,
  kind: 'The file is not a picture or a video the board takes.',
  full: 'The board’s files are full.',
  oldSminos: 'The installed sminos is older than the board’s files.',
  locked: 'The board was busy; try again.',
  notAllowed: 'Attaching is no longer allowed from here; nothing was attached.',
} as const;

// A location that failed, as the board says it: a sminos older than the sheet is older than the Task Board too, and one
// that did not answer (a busy Mac, a shell not read yet) is asked again, so it is no more than that.
const cannotOf = ({ reason, detail }: Extract<Located, { ok: false }>): Cannot =>
  reason === 'no-sheet-verbs' ? { ok: false, why: 'old-sminos', detail: DETAIL.oldSminos } : { ok: false, why: reason === 'no-answer' ? 'failed' : reason, detail };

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
const DOOR_SENDINGS = 3; // a call of `tell`: the first sending and two more
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

// H3 (M2): what the kind is handed of what a command printed: plain JSON objects, each as parsed
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const wholeOf = (printed: unknown): ({ ok: true } & TaskWhole) | null => {
  if (!isPlainObject(printed) || printed.v !== 1 || !Number.isSafeInteger(printed.seq) || (printed.seq as number) < 0) return null;
  const { tasks, set } = printed;
  if (!Array.isArray(tasks) || !tasks.every(isPlainObject)) return null;
  if (set !== undefined && !(Number.isSafeInteger(set) && (set as number) > 0)) return null;
  return { ok: true, seq: printed.seq as number, set: set === undefined ? null : (set as number), tasks };
};
// Every line of the door's standard output that is a JSON object, in order; any other line is passed over
const printedObjects = (stdout: string): Record<string, unknown>[] => stdout.split('\n').map(parsedJson).filter(isPlainObject);

// B8's L14: what a reader older than the set's version 8 printed, its tasks (`tasks`, or the one `task`) with no
// `deferred` of their own nor on any outcome. It goes before the answer is read: such a reader hands on whatever the
// store holds, so a damaged record would otherwise make the whole read unreadable. Anything not shaped as a reader's
// answer is left as it is, for the schema to refuse.
function unjudged(printed: unknown, holds: 'tasks' | 'task'): unknown {
  if (!isPlainObject(printed)) return printed;
  const set = printed.set;
  if (set !== undefined && (typeof set !== 'number' || setTakesDefer(set))) return printed;
  const task = (t: unknown): unknown => {
    if (!isPlainObject(t)) return t;
    const kept: Record<string, unknown> = { ...t };
    delete kept.deferred;
    if (Array.isArray(t.outcomes))
      kept.outcomes = t.outcomes.map((outcome: unknown) => {
        if (!isPlainObject(outcome)) return outcome;
        const without = { ...outcome };
        delete without.deferred;
        return without;
      });
    return kept;
  };
  const held = printed[holds];
  return { ...printed, [holds]: holds === 'tasks' ? (Array.isArray(held) ? held.map(task) : held) : task(held) };
}

/** The board's service, with what the hosted store's board kind reads and presses through (H3); the spine holds it whole. */
export function createTaskBoardService(deps: TaskBoardServiceDeps): TaskBoardService & TaskBoardFiles & TaskBoardStore {
  const timing: ServiceTiming = { ...BOARD_TIMING, doorAgainMs: WAKE.doorAgainMs, ...FILE_TIMING, ...deps.timing };
  const proofs: ProofCache = new Set();
  let stopped = false;
  // The inputs are promises the spine made (the sminos home's can reject, under a test runner, for a home under the
  // real ~/.claude); one is awaited only when a board is asked for, so each is handled here, where it is made, and a
  // board asked for then answers that it cannot be read.
  for (const input of [deps.home, deps.configHome]) input.catch(() => {});

  // The command found and run within one bound, `ms` for the whole call: the waits on the inputs and on the locator
  // are raced against it, and the deadline is read again before the command starts, so a call whose time ran out never
  // reaches the command afterwards, whatever an input or a probe still pending does later. A command that could not be
  // started empties the proof cache (a plugin update removes the old version's directory) and is found once more
  // before it is `not-runnable`.
  async function run(args: readonly string[], input: BoardInput, ms: number, allowed: () => boolean = () => true, sink?: BoardSink): Promise<Extract<BoardRun, { started: true }> | Cannot | 'not-allowed'> {
    const deadline = Date.now() + ms;
    for (let attempt = 1; ; attempt += 1) {
      const located = await locate(deadline);
      if (!located.ok) return located;
      if (stopped) return { ok: false, why: 'failed', detail: DETAIL.stopped };
      if (!allowed()) return 'not-allowed';
      const ran = await runBoard(located.cli, args, input, deadline - Date.now(), sink);
      if (ran.started) return ran;
      proofs.clear();
      if (attempt === 2) return { ok: false, why: 'not-runnable', detail: DETAIL.notStarted };
    }
  }

  // The command found, and proven by the locator's probe unless its proof is kept, within `deadline`
  async function locate(deadline: number): Promise<{ ok: true; cli: SminosCli } | Cannot> {
    const late: Cannot = { ok: false, why: 'failed', detail: DETAIL.noAnswer };
    const inputs = await within(Promise.all([deps.shell.read(), deps.configHome, deps.home]), deadline).catch(() => null);
    if (inputs === null) return { ok: false, why: 'failed', detail: DETAIL.noHome };
    if (inputs === LATE) return late;
    const [shell, configHome, home] = inputs;
    const left = deadline - Date.now();
    if (left <= 0) return late;
    const located = await within(locateSminos({ env: deps.env, shell: boardEnvironment(shell), shellAnswered: deps.shell.answered(), configHome, home, proofs, probeMs: Math.min(SHEET_TIMING.probeMs, left), ...deps.locate }), deadline).catch(() => null);
    if (located === LATE || Date.now() >= deadline) return late;
    if (located === null) return { ok: false, why: 'failed', detail: DETAIL.failed };
    if (!located.ok) return cannotOf(located);
    return located;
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

  // B7's Y23: every read this service answers says it reads and stages files; B8's L16, that it judges and sends
  // deferrals, a reader older than the set's version 8 losing every `deferred` it handed on (L14); B8's L36, that it
  // sends dismissals; B9's N17, that it hands on linked copies and reads them; and H8's T7, that it hands on a line that
  // names the deferral it was drawn over
  const snapshot = (printed: unknown): BoardRead | null => {
    const parsed = BoardSnapshotSchema.safeParse(unjudged(printed, 'tasks'));
    if (!parsed.success) return null;
    return { ok: true, board: parsed.data, files: true, defers: true, dismisses: true, links: true, namesDeferral: true };
  };
  const board = coalesced(() => read<BoardRead>(['task', 'list', '--json'], snapshot));
  const closed = coalesced(() => read<BoardRead>(['task', 'list', '--closed', '--json'], snapshot));
  const waiting = coalesced(() =>
    read<WaitingRead>(['task', 'waiting', '--json'], (printed) => {
      const parsed = BoardWaitingSchema.safeParse(printed);
      return parsed.success ? { ok: true, waiting: parsed.data } : null;
    }),
  );
  // H3 (M2): the whole board held to `{ v: 1, seq, tasks: [objects], set? }` and nothing more; `set` null where the
  // reader printed none (a sminos before the set's version 6), never 0
  const whole = coalesced(() => read<{ ok: true } & TaskWhole>(['task', 'list', '--all', '--json'], wholeOf));

  // Exit 0's standard output: one verdict a line, matched to the lines by key, each read under the schema of its line's
  // act (a reopen's under its own, a defer's and an undefer's under theirs and of that act, a dismiss's under its own),
  // and returned in the lines' order, a reopen's in `reopened`, a defer's and an undefer's in `deferred` (an undefer's
  // `stale` in `undeferStale`, H8), a dismiss's in `dismissed` and every other in `verdicts`; anything else is not an answer to this call.
  function verdictsOf(stdout: string, lines: readonly ActLine[]): BoardActResult {
    const unreadable: BoardActResult = { ok: false, why: 'failed', message: MESSAGE.answer };
    const printed = stdout.split('\n').filter((line) => line.trim() !== '');
    if (printed.length !== lines.length) return unreadable;
    const answers = printed.map(parsedJson);
    const verdicts: BoardVerdict[] = [];
    const reopened: BoardReopenVerdict[] = [];
    const deferred: BoardDeferVerdict[] = [];
    const undeferStale: BoardUndeferStale[] = [];
    const dismissed: BoardDismissVerdict[] = [];
    const fileMissing: string[] = [];
    const taken = new Set<number>();
    for (const { key, reopen, defer, dismiss, files } of lines) {
      const at = answers.findIndex((answer, i) => !taken.has(i) && typeof answer === 'object' && answer !== null && (answer as { key?: unknown }).key === key);
      if (at < 0) return unreadable;
      taken.add(at);
      if (reopen) {
        const parsed = BoardReopenVerdictSchema.safeParse(answers[at]);
        if (!parsed.success) return unreadable;
        reopened.push(parsed.data);
      } else if (defer !== undefined) {
        const stale = defer === 'undefer' ? BoardUndeferStaleSchema.safeParse(answers[at]) : null;
        const parsed = BoardDeferVerdictSchema.safeParse(answers[at]);
        if (stale?.success === true) undeferStale.push(stale.data);
        else if (parsed.success && parsed.data.act === defer) deferred.push(parsed.data);
        else return unreadable;
      } else if (dismiss === true) {
        const parsed = BoardDismissVerdictSchema.safeParse(answers[at]);
        if (!parsed.success) return unreadable;
        dismissed.push(parsed.data);
      } else {
        const parsed = BoardVerdictSchema.safeParse(answers[at]);
        if (parsed.success) verdicts.push(parsed.data);
        else if (files === true && BoardFileMissingSchema.safeParse(answers[at]).success) fileMissing.push(key);
        else return unreadable;
      }
    }
    return { ok: true, verdicts, ...(reopened.length > 0 && { reopened }), ...(fileMissing.length > 0 && { fileMissing }), ...(deferred.length > 0 && { deferred }), ...(dismissed.length > 0 && { dismissed }), ...(undeferStale.length > 0 && { undeferStale }) };
  }

  // Each line's verdict among what the door printed, by its key, or null: a reply cut short, or one with a line that
  // does not read, still answers the lines it holds verdicts for
  function heardOf(stdout: string, keys: readonly string[]): (BoardVerdict | null)[] {
    const byKey = new Map<string, BoardVerdict>();
    for (const line of stdout.split('\n')) {
      if (line.trim() === '') continue;
      const parsed = BoardVerdictSchema.safeParse(parsedJson(line));
      if (parsed.success && !byKey.has(parsed.data.key)) byKey.set(parsed.data.key, parsed.data);
    }
    return keys.map((key) => byKey.get(key) ?? null);
  }

  // One run of the door with `texts`, each one line, read by §8's table; `lines` are the lines' keys, and whether each is
  // a reopen, in their order
  async function door(texts: readonly string[], lines: readonly ActLine[], allowed?: () => boolean): Promise<BoardActResult> {
    return (await doorRun(texts, lines, allowed)).result;
  }

  // The door's run, and what it printed (empty where it did not run): `tell` reads each line's own verdict from it
  async function doorRun(texts: readonly string[], lines: readonly ActLine[], allowed?: () => boolean): Promise<{ result: BoardActResult; stdout: string }> {
    if (stopped) return { result: { ok: false, why: 'failed', message: DETAIL.stopped }, stdout: '' };
    const ran = await run(['task', 'act'], texts.map((text) => `${text}\n`).join(''), timing.actMs, allowed);
    if (ran === 'not-allowed') return { result: { ok: false, why: 'refused', message: MESSAGE.notAllowed }, stdout: '' };
    if ('ok' in ran) return { result: { ok: false, why: ran.why === 'unreadable' ? 'failed' : ran.why, message: ran.detail }, stdout: '' };
    return { result: doorResult(ran, lines), stdout: ran.overflowed ? '' : ran.stdout };
  }

  function doorResult(ran: Extract<BoardRun, { started: true }>, lines: readonly ActLine[]): BoardActResult {
    if (ran.timedOut) return { ok: false, why: 'failed', message: MESSAGE.noAnswer };
    switch (ran.code) {
      case 0:
        return verdictsOf(ran.stdout, lines);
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
  }

  // B7 (Y19): a file's bytes as `sminos task file` prints them, written into the copy as they come, at most VIDEO_MAX. A
  // file the store does not hold (3), a sminos that knows no `file` (2) and bytes past every bound are `gone`
  async function fetchFile(id: string, into: FileHandle): Promise<Fetched> {
    const ran = await run(['task', 'file', id], '', timing.fileMs, undefined, { max: VIDEO_MAX, write: (piece, at) => writeAll(into, piece, at) });
    if (ran === 'not-allowed' || 'ok' in ran || ran.timedOut) return { ok: false, why: 'failed' };
    if (ran.overflowed) return { ok: false, why: 'gone' };
    if (ran.code === 0) return { ok: true, bytes: ran.written ?? 0 };
    return ran.code === 2 || ran.code === 3 ? { ok: false, why: 'gone' } : { ok: false, why: 'failed' };
  }
  // The file where sminos keeps it, by its published set: `tasks/files/<id>.<extension>`, a linked copy's `<id>.linked`,
  // each written once and never changed. A link in its place, or anything but a regular file, is none
  async function openStored(id: string): Promise<FileHandle | null> {
    const files = join(await deps.home, 'tasks', 'files');
    for (const extension of [...ATTACHED_KINDS.map(extensionOf), 'linked']) {
      const handle = await open(join(files, `${id}.${extension}`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
      if (handle === null) continue;
      if ((await handle.stat()).isFile()) return handle;
      await handle.close();
    }
    return null;
  }
  const held = createHeldCopies({ dir: deps.copies, idleMs: timing.heldIdleMs, stored: openStored, fetch: fetchFile, waitMs: timing.fillWaitMs, ...(deps.openCopy && { open: deps.openCopy }) });
  // A page of a held copy, a file's or a linked copy's: an id that is not 64 hex runs nothing and is `gone`
  async function heldPage(id: string, offset: number, length: number): Promise<BoardLinkedRead> {
    if (!isFileId(id)) return { ok: false, why: 'gone' };
    if (stopped || !Number.isInteger(offset) || offset < 0 || !Number.isInteger(length) || length < 1 || length > ATTACHED_PAGE_BYTES) return { ok: false, why: 'failed' };
    return held.page(id, offset, length);
  }
  const uploads = createUploads({ dir: deps.copies, idleMs: timing.uploadIdleMs, ...(deps.openCopy && { open: deps.openCopy }) });

  // B7 (Y20): the bytes of `fd`, read from its start, handed to `sminos task stage -`, its exit read by §32's table: 2
  // with the bound named is too large, 2 from a sminos that knows no `stage` is an older sminos, any other 2 is no kind;
  // 3 is full
  async function stageFrom(fd: number, allowed?: () => boolean): Promise<BoardStageCommit> {
    if (stopped) return { ok: false, why: 'failed', message: DETAIL.stopped };
    const ran = await run(['task', 'stage', '-'], { fd }, timing.actMs, allowed);
    if (ran === 'not-allowed') return { ok: false, why: 'failed', message: STAGE_WORDS.notAllowed };
    if ('ok' in ran) return ran.why === 'old-sminos' ? { ok: false, why: 'old-sminos', message: STAGE_WORDS.oldSminos } : { ok: false, why: 'failed', message: ran.detail };
    if (ran.timedOut || ran.overflowed) return { ok: false, why: 'failed', message: STAGE_WORDS.failed };
    switch (ran.code) {
      case 0: {
        const parsed = BoardStagedSchema.safeParse(parsedJson(ran.stdout));
        return parsed.success ? { ok: true, file: parsed.data.file } : { ok: false, why: 'failed', message: STAGE_WORDS.failed };
      }
      case 2:
        if (/invalid choice: 'stage'/.test(ran.stderr)) return { ok: false, why: 'old-sminos', message: STAGE_WORDS.oldSminos };
        return / larger than /.test(ran.stderr) ? { ok: false, why: 'too-large', message: STAGE_WORDS.tooLarge } : { ok: false, why: 'kind', message: STAGE_WORDS.kind };
      case 3:
        return { ok: false, why: 'full', message: STAGE_WORDS.full };
      case 75: // the store's lock not had for the publish
        return { ok: false, why: 'busy', message: STAGE_WORDS.locked };
      default:
        return { ok: false, why: 'failed', message: STAGE_WORDS.failed };
    }
  }

  // A staging's commit: the upload's file handed to `sminos task stage -` unless a piece's write failed, when nothing is
  // started; the file is closed, and its place freed, whatever the command answered
  async function commit(upload: string, allowed?: () => boolean): Promise<BoardStageCommit> {
    const taken = await uploads.take(upload);
    if (taken === null) return { ok: false, why: 'gone', message: STAGE_WORDS.gone };
    try {
      if (taken.failed) return { ok: false, why: 'failed', message: STAGE_WORDS.failed };
      return await stageFrom(taken.handle.fd, allowed);
    } finally {
      await taken.close();
    }
  }

  return {
    async board() {
      const answer = await board();
      const wakes = deps.wakes?.() ?? null;
      return answer.ok && wakes !== null ? { ...answer, wakesMaws: wakes } : answer; // `files` is the snapshot's (Y23)
    },
    closed,
    waiting,

    async task(id) {
      if (!isTaskId(id)) return { ok: true, task: null };
      return read<TaskRead>(
        ['task', 'show', id, '--json'],
        (printed) => {
          const parsed = BoardShownSchema.safeParse(unjudged(printed, 'task'));
          if (!parsed.success) return null;
          const { seq, task, set } = parsed.data;
          return { ok: true, seq, task, ...(set !== undefined && { set }), files: true, defers: true, dismisses: true, links: true, namesDeferral: true };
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
      const read: ActLine[] = [];
      for (const [i, text] of texts.entries()) {
        const line = readLine(text);
        if (line === null) return { ok: false, why: 'refused', message: MESSAGE.line(i + 1) };
        read.push({ key: line.key, reopen: line.act === 'reopen', ...((line.act === 'defer' || line.act === 'undefer') && { defer: line.act }), ...(line.act === 'dismiss' && { dismiss: true as const }), ...(namesFiles(line) && { files: true }) });
      }
      return door(texts, read, allowed);
    },

    async tell(lines) {
      if (lines.length === 0) return { ok: false, why: 'refused', message: MESSAGE.none };
      if (lines.length > BOARD_ACT_MAX) return { ok: false, why: 'refused', message: MESSAGE.tooMany };
      const texts = [...lines];
      const keys: string[] = [];
      for (const [i, text] of texts.entries()) {
        const line = readTellLine(text);
        if (line === null) return { ok: false, why: 'refused', message: MESSAGE.line(i + 1) };
        keys.push(line.key);
      }
      // The same bytes each time: a sending whose answer was lost is answered, when it is next sent, with what the door
      // did the first time. A verdict heard, a reply cut short's among them, is that line's; a sending again carries
      // only the lines still unknown, each as its own bytes, and a line unknown after the last is null.
      const heard: (BoardVerdict | null)[] = texts.map(() => null);
      let failure: Extract<BoardActResult, { ok: false }> | null;
      for (let sending = 1; ; sending += 1) {
        const open = heard.flatMap((verdict, i) => (verdict === null ? [i] : []));
        const openKeys = open.map((i) => keys[i]!);
        const { result, stdout } = await doorRun(open.map((i) => texts[i]!), openKeys.map((key) => ({ key, reopen: false })));
        const answered = result.ok ? result.verdicts : heardOf(stdout, openKeys);
        for (const [at, i] of open.entries()) heard[i] = answered[at] ?? null;
        failure = result.ok ? null : result;
        if (heard.every((verdict) => verdict !== null)) break;
        if (failure === null || (failure.why !== 'busy' && failure.why !== 'failed') || sending >= DOOR_SENDINGS || stopped) break;
        await sleep(timing.doorAgainMs);
        if (stopped) break;
      }
      if (failure === null) return { ok: true, verdicts: heard };
      return heard.every((verdict) => verdict === null) ? failure : { ok: true, verdicts: heard, failure };
    },

    async setVersion() {
      if (stopped) return null;
      // where the command is, found and never run: no process, and nothing read under the sminos home
      const deadline = Date.now() + timing.readMs;
      const inputs = await within(Promise.all([deps.shell.read(), deps.configHome]), deadline).catch(() => null);
      if (inputs === null || inputs === LATE) return null;
      const [shell, configHome] = inputs;
      const found = await within(locateCommand({ env: deps.env, shell: boardEnvironment(shell), configHome, ...deps.locate }), deadline).catch(() => null);
      if (found === null || found === LATE || 'reason' in found) return null;
      try {
        const launcher = await realpath(found.path);
        const manifest = JSON.parse(await readFile(join(dirname(dirname(launcher)), 'types', 'tasks', 'MANIFEST.json'), 'utf8')) as { version?: unknown };
        return Number.isInteger(manifest.version) && (manifest.version as number) > 0 ? (manifest.version as number) : null;
      } catch {
        return null;
      }
    },

    async file(id, offset, length) {
      const page = await heldPage(id, offset, length);
      if (!page.ok) return page;
      return isAttachedKind(page.kind) ? { ...page, kind: page.kind } : { ok: false, why: 'gone' }; // a linked copy of text or another kind is no file
    },

    linked: heldPage,

    whole,

    stageFrom,
    async handLine(text, stands, verb = 'act') {
      if (/[\r\n]/.test(text)) return { ran: false, why: 'not-one-line' };
      if (stopped) return { ran: false, why: 'stopped' };
      const ran = await run(['task', verb], `${text}\n`, timing.actMs, stands);
      if (ran === 'not-allowed') return { ran: false, why: 'moved' };
      if ('ok' in ran) return { ran: false, why: ran.why };
      if (ran.timedOut || ran.overflowed) return { ran: true, code: null, printed: [] };
      return { ran: true, code: ran.code, printed: printedObjects(ran.stdout) };
    },

    stageBegin: () => uploads.begin(),
    stageAppend: (upload, piece) => uploads.append(upload, piece),
    stageCommit: commit,
    stageDrop: (upload) => uploads.drop(upload),
    // The page's route stages a whole body as one upload of one piece, so it takes a place as any upload does. Each write
    // is at its position, so the file's offset, which the command reads from, stays 0
    async stageBytes(bytes, allowed) {
      if (bytes.length > VIDEO_MAX) return { ok: false, why: 'too-large', message: STAGE_WORDS.tooLarge };
      const begun = await uploads.begin();
      if (!begun.ok) return begun;
      const appended = await uploads.append(begun.upload, bytes);
      if (!appended.ok) return appended;
      return commit(begun.upload, allowed);
    },

    stop() {
      stopped = true;
      held.stop();
      uploads.stop();
    },
  };
}
