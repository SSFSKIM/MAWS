// A machine's board as a store's copy gives it (the hosted store's H7, M3: docs/doperpowers/plans/2026-12-06-hosted-
// store-h7-components.md, "The board's rules for a press and a copy", S11, S13, S14): the part's reads, its stubs and its
// cards, from the records of kind `task` the copy holds for one machine and that kind's status. A host runs this to make
// a `BoardPart`; no component imports it but for a type, since it may import the protocol package's values
// (test/support/protocol-guard.test.ts).
//
// A body is H3's `TaskBody` (src/shared/task-store/body.ts): its `task` is read by MAWS's model of a task, as a
// board read's tasks are; a stub (`StoreStub`) is a row of its own, blocking where its envelope keeps the notice H3
// gives an open blocking task. One record this build cannot read fails no board: it is counted in `unread`, which the
// part's line says. A copy carries no `seq` of the store, so a card's `seq` is its task's `agentSeq` (S11), and the
// reads' is the largest of those.
import { isStoreStub, type StoreRead } from 'org-protocol';
import type { TaskBody } from '@shared/task-store/body';
import { SET_PRESSED, BoardTaskSchema, readTakesFiles, readTakesLinks, setNamesDeferral, setTakesDefer, setTakesDismiss, type BoardRead, type BoardTask } from './model';
import type { BoardStub } from './presses';

/** A part's reads, what the board offers of each task, and what the part says of itself. */
export type CopiedBoard = {
  board: BoardRead; // the open tasks, deferred among them, under `status.set` as the read's `set`
  closed: BoardRead; // the rest
  stubs: BoardStub[]; // `blocking` where the record's envelope carries a notice (S13)
  unread: number; // records that are neither a task this build reads nor a stub: left out, and counted
  takesFiles?: boolean;
  takesDismiss?: boolean; // the machine reads a dismissal as a press, by every record it sent
  wakesMaws: boolean; // the records' `wakesMaws`, one for the machine as of its sync; false where none says
  card(task: string): { task: BoardTask; seq: number; set?: number; files: boolean; links: boolean } | { stub: BoardStub } | 'none';
};

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A task's linked copies, the task's and each comment's, kept only where the record's envelope carries their bytes: a
 *  link past the files' cap, or one a machine older than the set its status advertises never named, has none at the hub. */
function carried(task: BoardTask, bytes: readonly { sha256: string }[]): BoardTask {
  const held = new Set(bytes.map((entry) => entry.sha256));
  const keep = <T extends { links?: { id: string }[] }>(holder: T): T => (holder.links === undefined || holder.links.every((link) => held.has(link.id)) ? holder : { ...holder, links: holder.links.filter((link) => held.has(link.id)) });
  const comments = task.comments.map(keep);
  const kept = keep(task);
  return comments.every((comment, i) => comment === task.comments[i]) ? kept : { ...kept, comments };
}

/**
 * M3. A part's reads from the records of kind `task` the copy holds for one machine, and that kind's status. The reads
 * carry `defers` and `dismisses` where the set's reader prints them (B8's `BoardReadSchema`), without which Later never
 * draws; what a card offers stays the host's (S14). A card's `files` is `readTakesFiles(set, true)`, and its `links`
 * `readTakesLinks(set, true)`: a machine's record from a reader of SET_LINKS or more names the task's linked copies among
 * its bytes (H3's `taskRecord`, B9's J11), so the hub holds what a link opens, as a door's read that says it gives
 * linked copies; a link whose bytes the record's envelope does not carry is left out of the task (`carried`).
 */
export function boardOfCopy(records: readonly Pick<StoreRead, 'envelope' | 'body'>[], status: { on: boolean; readOnly: boolean; set: number | null }): CopiedBoard {
  const tasks: BoardTask[] = [];
  const stubs: BoardStub[] = [];
  let unread = 0;
  let takesFiles = status.set !== null && status.set >= SET_PRESSED;
  let takesDismiss = setTakesDismiss(status.set ?? undefined);
  let wakesMaws: boolean | null = null;
  for (const { envelope, body } of records) {
    if (isStoreStub(body)) {
      stubs.push({ id: envelope.id, title: body.title, state: body.state, blocking: envelope.notice !== undefined });
      continue;
    }
    const read = body.v === 1 && typeof body.wakesMaws === 'boolean' && isObj(body.task) ? BoardTaskSchema.safeParse((body as TaskBody).task) : null;
    if (read?.success !== true) {
      unread += 1;
      continue;
    }
    tasks.push(carried(read.data, envelope.bytes));
    takesFiles &&= (body as TaskBody).takesFiles === true;
    takesDismiss &&= (body as TaskBody).takesDismiss === true;
    wakesMaws ??= (body as TaskBody).wakesMaws;
  }
  const set = status.set ?? undefined;
  const seq = tasks.reduce((most, task) => Math.max(most, task.agentSeq), 0);
  const readOf = (shown: BoardTask[]): BoardRead => ({
    ok: true,
    board: { v: 1, seq, tasks: shown, ...(set !== undefined && { set }) },
    ...(setTakesDefer(set) && { defers: true as const }),
    ...(setTakesDismiss(set) && { dismisses: true as const }),
    ...(setNamesDeferral(set) && { namesDeferral: true as const }),
  });
  const files = readTakesFiles(set, true);
  const links = readTakesLinks(set, true);
  return {
    board: readOf(tasks.filter((task) => task.state === 'open')),
    closed: readOf(tasks.filter((task) => task.state !== 'open')),
    stubs,
    unread,
    ...(takesFiles && tasks.length > 0 && { takesFiles: true }),
    ...(takesDismiss && tasks.length > 0 && { takesDismiss: true }),
    wakesMaws: wakesMaws ?? false,
    card(id) {
      const stub = stubs.find((entry) => entry.id === id);
      if (stub !== undefined) return { stub };
      const task = tasks.find((entry) => entry.id === id);
      return task === undefined ? 'none' : { task, seq: task.agentSeq, ...(set !== undefined && { set }), files, links };
    },
  };
}
