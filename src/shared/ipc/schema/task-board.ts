// X2 `taskBoard.*` (the Task Board's B3, M1; docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §16, Q3): the
// owner's Task Board as this machine's spine reads it and hands it lines for the door (src/services/task-board/). Owned
// by `machine`, which the wire manifest carries, so a change here moves WIRE_MINOR.
//
// What crosses is what B2's service answers (@shared/task-board/model): the reader's snapshot, the closed tasks, one
// task, and the door's verdicts. A window hands `taskBoard.act` each line as the text it wrote, and the service's own
// reading of it is the only one (B2's P10): more than fifty lines, a line `readLine` refuses and a deliverer's `shown`
// or `tell` are the service's refusals, answered `{ ok: false, why: 'refused' }`, so no bound is set here (a refusal is
// an answer, not a malformed input). No remote caller reaches these in this child: each is graded by effect with a
// `no-rule` row (src/endpoint/by-effect.ts) until B4 reads what each does for one.
//
// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y18 to Y22): a file's bytes
// read in pages (`taskBoard.file`), and a staging as an upload in pieces (`taskBoard.stage`), both through the service,
// which runs `sminos task file` and `sminos task stage`. Each piece and each page is at most ATTACHED_PAGE_BYTES, base64.
//
// The Task Board's B8 (M2; docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §41, L14 to L16): what crosses gains
// a task's and an outcome's `deferred`, a read's `defers` and `taskBoard.act`'s `deferred`, each an optional property of
// the model's answers; a defer and an undefer are lines like any, strings the service reads. B8's M5 (the same document's
// §46, L35 and L36): a closing's `by` and `dismissed`, an outcome's `by`, a task's `closings`, a read's `dismisses` and
// `taskBoard.act`'s `dismissed`, each optional likewise; a dismiss is a line like any.
//
// The Task Board's B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51, N17, N18): a page of a
// linked copy's bytes (`taskBoard.linked`), as a file's is read but of any of the nine kinds; and what crosses gains a
// task's and a comment's `links` and a read's `links`, each an optional property of the model's answers.
import * as z from 'zod';
import { ATTACHED_PAGE_BYTES } from '../../attached-files/kinds';
import { BoardActResultSchema, BoardFileReadSchema, BoardLinkedReadSchema, BoardReadSchema, BoardStageSchema, BoardUnreadableSchema, TaskReadSchema } from '../../task-board/model';
import type { CommandSpec } from './common';

/**
 * The board as the spine's watch last read it, which `taskBoard.state` answers and `taskBoard.changed` carries (§16).
 * `seq` is the store's at the last snapshot read (null: no read was answered yet), and moves at every write, a `shown`
 * and a `seen` among them, so a window knows to read again where no count moved. `counts` are B2's `boardCounts` over
 * every open task of that snapshot, whatever its asker's state (N8); null, with `why`, where the board could not be read.
 * `wakesMaws`: MAWS on this machine starts a MAWS-run session an act asked to wake (Q7).
 */
export const BoardStateSchema = z.discriminatedUnion('on', [
  z.strictObject({ on: z.literal(false) }),
  z.strictObject({
    on: z.literal(true),
    seq: z.number().int().min(0).nullable(),
    counts: z.strictObject({ open: z.number().int().min(0), blocking: z.number().int().min(0) }).nullable(),
    why: BoardUnreadableSchema.nullable(),
    wakesMaws: z.boolean(),
  }),
]);
export type BoardState = z.infer<typeof BoardStateSchema>;

const none = z.strictObject({});

// A piece of an upload: base64 of 1 to ATTACHED_PAGE_BYTES bytes, in whole quads with at most two `=` at its end. Read by
// a loop, not a pattern: a pattern's repeated group over 1.4 million characters is a backtracking stack the engine bounds
const isBase64 = (text: string): boolean => {
  if (text.length === 0 || text.length % 4 !== 0) return false;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  for (let i = 0; i < text.length - padding; i += 1) {
    const c = text.charCodeAt(i);
    if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47)) return false;
  }
  return true;
};
const decodedBytes = (text: string): number => (text.length / 4) * 3 - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0);
const PIECE_MAX = Math.ceil(ATTACHED_PAGE_BYTES / 3) * 4; // the base64 of ATTACHED_PAGE_BYTES
const Piece = z
  .string()
  .max(PIECE_MAX)
  .refine((text) => isBase64(text) && decodedBytes(text) <= ATTACHED_PAGE_BYTES, `base64 of 1 to ${ATTACHED_PAGE_BYTES} bytes`);
const Upload = z.string().max(64);

/** `taskBoard.stage`'s steps (B7's §32): begin an upload, append a piece to it, commit it to `sminos task stage`, or drop it. */
export const BoardStageStepSchema = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('begin') }),
  z.strictObject({ step: z.literal('append'), upload: Upload, content: Piece }),
  z.strictObject({ step: z.literal('commit'), upload: Upload }),
  z.strictObject({ step: z.literal('drop'), upload: Upload }),
]);
export type BoardStageStep = z.infer<typeof BoardStageStepSchema>;

export const commands = {
  'taskBoard.state': { input: none, output: BoardStateSchema, owner: 'machine' },
  'taskBoard.board': { input: none, output: BoardReadSchema, owner: 'machine' }, // sminos task list --json
  'taskBoard.closed': { input: none, output: BoardReadSchema, owner: 'machine' }, // sminos task list --closed --json
  'taskBoard.task': { input: z.strictObject({ task: z.string() }), output: TaskReadSchema, owner: 'machine' }, // sminos task show <id> --json; an id that is no task's form is no task
  'taskBoard.act': { input: z.strictObject({ lines: z.array(z.string()) }), output: BoardActResultSchema, owner: 'machine' }, // each string one line of the door, as the window wrote it
  // B7: a page of a file's bytes, through `sminos task file`; an id that is no file's form is `gone`
  'taskBoard.file': { input: z.strictObject({ id: z.string(), offset: z.number().int().min(0), length: z.number().int().min(1).max(ATTACHED_PAGE_BYTES) }), output: BoardFileReadSchema, owner: 'machine' },
  'taskBoard.stage': { input: BoardStageStepSchema, output: BoardStageSchema, owner: 'machine' }, // B7: a staging, an upload in pieces, through `sminos task stage`
  // B9: a page of a linked copy's bytes, through `sminos task file`; an id that is no copy's form is `gone`
  'taskBoard.linked': { input: z.strictObject({ id: z.string(), offset: z.number().int().min(0), length: z.number().int().min(1).max(ATTACHED_PAGE_BYTES) }), output: BoardLinkedReadSchema, owner: 'machine' },
} as const satisfies Record<`taskBoard.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  // To every window of this machine: the board's state, at a change of it (a write to the store, a read that failed or
  // recovered, the counts or a target moved)
  'taskBoard.changed': BoardStateSchema,
} as const satisfies Record<`taskBoard.${string}`, z.ZodType>;
