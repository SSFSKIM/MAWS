// One rule for a card (the Task Board's B6, M3; docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md
// §26, W14): the read a card draws its task from, whether the door the reads came from takes a reopen (§28, M5), and the
// reader that queues a board store's reads. The local page's
// store (apps/sheet-page/src/board/store.ts; B2's §12, P21) and the app's (src/renderer/src/stores/task-board.ts; B3's
// §18, Q5) each held a copy of both; each now calls these and keeps its own exports.
import { readNamesDeferral, readTakesFiles, readTakesLinks, setTakesDismiss, setTakesReopen, showsLater, type BoardRead, type BoardTask, type TaskRead } from './model';

// What a store knows of an applied read: when it was started, in one order that only grows and that every kind of read
// shares (never the order answers arrive in, which a held request can reverse), and the generation of the connection it
// was started and applied in with the connection open, null where it was not
export interface ReadMark {
  at: number;
  fresh: number | null;
}

/** A read the connection did not answer: the machine's services away, or anything else. */
export type ReadTrouble = 'unavailable' | 'failed';

/** A store's reads, as a card is drawn from them. */
export interface CardReads {
  live: number | null; // the generation of the open connection, null while none is open
  board: BoardRead | null; // the snapshot
  closed: BoardRead | null; // the closed tasks
  tasks: Readonly<Record<string, TaskRead>>; // one task's reads, by the id asked
  marks: { board: ReadMark | null; closed: ReadMark | null; tasks: Readonly<Record<string, ReadMark>> };
}

/**
 * The task a card draws, from the one read it draws from: whichever read carries it at the later `seq` (the snapshot,
 * its own read or the closed tasks'), and of two at one `seq` the one started later: a task's `seq` does not move when
 * its asker stops, so equal `seq`s are the rule, and a read held from before must not win by arriving last. `seq` is
 * that read's, which a `seen` names; `current` is that same read's (B2's P21): started and applied in the open
 * connection's generation. A task drawn from the closed list is never current: it offers no act. `set` is that same
 * read's too, where its reader printed one (B6's §27): what of the task the card may draw (W18). `files` is true where that
 * same read allows the task's files (B7's Y23: its `set` 7 or more, and its service said it reads and stages files) and
 * is of the open connection's generation, a closed task's read too: a read held from a connection gone says nothing of the
 * daemon that answers now, which a file's call would reach. `links` is the same rule for a task's linked copies (the Task
 * Board's B9, N17): that same read's `set` is 11 or more and its service said it reads linked copies, and it is of the
 * open connection's generation, so a card kept across a reconnection to a daemon that knows no linked read offers none.
 */
export function cardOf(reads: CardReads, id: string): { task: BoardTask; seq: number; current: boolean; set?: number; files?: true; links?: true; namesDeferral?: true } | null {
  const drawn: { seq: number; task: BoardTask | undefined; mark: ReadMark | null; acts: boolean; set: number | undefined; files: boolean; links: boolean; names: boolean }[] = [];
  if (reads.board?.ok) drawn.push({ seq: reads.board.board.seq, task: reads.board.board.tasks.find((task) => task.id === id), mark: reads.marks.board, acts: true, set: reads.board.board.set, files: readTakesFiles(reads.board.board.set, reads.board.files), links: readTakesLinks(reads.board.board.set, reads.board.links), names: readNamesDeferral(reads.board.board.set, reads.board.namesDeferral) });
  const own = reads.tasks[id];
  if (own?.ok && own.task !== null) drawn.push({ seq: own.seq, task: own.task, mark: reads.marks.tasks[id] ?? null, acts: true, set: own.set, files: readTakesFiles(own.set, own.files), links: readTakesLinks(own.set, own.links), names: readNamesDeferral(own.set, own.namesDeferral) });
  if (reads.closed?.ok) drawn.push({ seq: reads.closed.board.seq, task: reads.closed.board.tasks.find((task) => task.id === id), mark: reads.marks.closed, acts: false, set: reads.closed.board.set, files: readTakesFiles(reads.closed.board.set, reads.closed.files), links: readTakesLinks(reads.closed.board.set, reads.closed.links), names: false });
  let best: (typeof drawn)[number] | null = null;
  for (const read of drawn) {
    if (read.task === undefined) continue;
    if (best === null || read.seq > best.seq || (read.seq === best.seq && (read.mark?.at ?? 0) > (best.mark?.at ?? 0))) best = read;
  }
  if (best === null) return null;
  const fresh = reads.live !== null && best.mark?.fresh === reads.live;
  return { task: best.task!, seq: best.seq, current: best.acts && fresh, ...(best.set !== undefined && { set: best.set }), ...(best.files && fresh && { files: true as const }), ...(best.links && fresh && { links: true as const }), ...(best.names && fresh && { namesDeferral: true as const }) };
}

/**
 * Whether the door beside the reader takes a reopen (B6's §28, W19): the last snapshot read applied carries the set's
 * version 6 or more and was started and applied in the open connection's present generation. A read kept from before a
 * reconnect does not vouch for a door that may have been replaced by an older one meanwhile, and a task's own read or the
 * closed list does not stand in for the snapshot, which every connection reads first and keeps reading while the board
 * shows: the latest word on the door is the snapshot's.
 */
export function takesReopenOf(reads: Pick<CardReads, 'live' | 'board' | 'marks'>): boolean {
  return reads.live !== null && reads.board?.ok === true && setTakesReopen(reads.board.board.set) && reads.marks.board?.fresh === reads.live;
}

/**
 * Whether the door and the service beside the reader take files (the Task Board's B7, §37, Y23), as `takesReopenOf`
 * reads its own: the last snapshot read applied carries the set's version 7 or more and the service's word that it reads
 * and stages files (`readTakesFiles`), and was started and applied in the open connection's present generation. It is
 * the connection's, not a card's: a card's read held from a connection gone does not let a staging or a line with files
 * go out (Y35).
 */
export function takesFilesOf(reads: Pick<CardReads, 'live' | 'board' | 'marks'>): boolean {
  return reads.live !== null && reads.board?.ok === true && readTakesFiles(reads.board.board.set, reads.board.files) && reads.marks.board?.fresh === reads.live;
}

/**
 * Whether the door and the service beside the reader take a `defer` and an `undefer` (the Task Board's B8, §42, L16), as
 * `takesReopenOf` reads its own: the last snapshot read applied is one `showsLater` draws (the set's version 8 or more,
 * and the service's word that it judges and sends deferrals), started and applied in the open connection's present
 * generation. What is drawn under Later is the read's; what may be sent is this.
 */
export function takesDeferOf(reads: Pick<CardReads, 'live' | 'board' | 'marks'>): boolean {
  return reads.live !== null && showsLater(reads.board) && reads.marks.board?.fresh === reads.live;
}

/**
 * Whether the door and the service beside the reader take a `dismiss` (the Task Board's B8, §47, L36), as `takesDeferOf`
 * reads its own: the last snapshot read applied carries the set's version 9 or more and the service's word that it sends
 * dismissals, started and applied in the open connection's present generation. A daemon of B8a passes `set` 9 on and
 * says nothing of dismissals, and refuses the line in its own `readLine`.
 */
export function takesDismissOf(reads: Pick<CardReads, 'live' | 'board' | 'marks'>): boolean {
  return reads.live !== null && reads.board?.ok === true && reads.board.dismisses === true && setTakesDismiss(reads.board.board.set) && reads.marks.board?.fresh === reads.live;
}

/**
 * What a card is handed: the task with its read's `seq`, `set`, `files` and `links`, 'none' where the store read that it holds no such task, why it could not be read
 * where the task's own last read was not had (the connection's trouble before sminos's word), null while it is not read.
 */
export function chosenOf(
  reads: CardReads & { taskTrouble: Readonly<Record<string, ReadTrouble>> },
  id: string,
): { task: BoardTask; seq: number; set?: number; files?: true; links?: true; namesDeferral?: true } | 'none' | Extract<TaskRead, { ok: false }> | { trouble: ReadTrouble } | null {
  const card = cardOf(reads, id);
  if (card !== null) return { task: card.task, seq: card.seq, ...(card.set !== undefined && { set: card.set }), ...(card.files && { files: true as const }), ...(card.links && { links: true as const }), ...(card.namesDeferral && { namesDeferral: true as const }) };
  const trouble = reads.taskTrouble[id];
  if (trouble !== undefined) return { trouble };
  const own = reads.tasks[id];
  if (own === undefined) return null;
  if (!own.ok) return own;
  return own.task === null ? 'none' : null;
}

/** One kind of read: one in flight (`out`, its count) and one queued. */
export interface Serial {
  asked: number;
  applied: number;
  out: number | null;
  queued: boolean;
}

/** A read started: its place in the one order, and how its answer is taken when it lands. */
export interface Started {
  at: number;
  held(): boolean; // the store has not forgotten what it read since the read started: its answer may be applied
  mark(): ReadMark; // the mark of its answer applied now
}

/**
 * A store's reads. A kind of read keeps one in flight and one queued; an answer is applied only where no read of its kind
 * started after it has been; whether a read may go is asked when it is asked for and again when a queued one would start.
 * The reader holds the connection's generations and the one order reads are started in, which every kind shares.
 */
export interface Reader {
  next(): number; // a start or an end of the connection: a new generation, returned
  letGo(): void; // a connection's start: what was in flight before no longer holds a read of its kind back
  forget(): void; // the store lets go of everything it read: no read started before is applied, and every kind is free to read again
  serial(): Serial; // a kind of read
  start(): Started; // a read started outside a kind, in the same order
  run<T>(serial: Serial, may: () => boolean, ask: () => Promise<T>, apply: (answer: T, mark: ReadMark) => void): void;
}

/** A reader over the store's account of its open connection's generation (`live`, null while none is open). */
export function createReader(live: () => number | null): Reader {
  let generation = 0;
  let started = 0;
  let era = 0; // moved by each forget
  const serials: Serial[] = [];

  function start(): Started {
    started += 1;
    const at = { started, generation, era };
    return {
      at: at.started,
      held: () => at.era === era,
      mark: () => ({ at: at.started, fresh: at.generation === generation && live() === generation ? generation : null }),
    };
  }

  function letGo(): void {
    for (const serial of serials) {
      serial.out = null;
      serial.queued = false;
    }
  }

  function run<T>(serial: Serial, may: () => boolean, ask: () => Promise<T>, apply: (answer: T, mark: ReadMark) => void): void {
    if (!may()) return;
    if (serial.out !== null) return void (serial.queued = true);
    serial.asked += 1;
    const count = serial.asked;
    serial.out = count;
    const read = start();
    void ask().then((answer) => {
      if (!read.held()) return;
      if (count > serial.applied) {
        serial.applied = count;
        apply(answer, read.mark());
      }
      if (serial.out !== count) return; // let go of at a connection's start: a later read is the one in flight
      serial.out = null;
      if (serial.queued) {
        serial.queued = false;
        run(serial, may, ask, apply);
      }
    });
  }

  return {
    next: () => (generation += 1),
    letGo,
    forget() {
      era += 1;
      letGo();
    },
    serial() {
      const serial: Serial = { asked: 0, applied: 0, out: null, queued: false };
      serials.push(serial);
      return serial;
    },
    start,
    run,
  };
}
