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
import * as z from 'zod';
import { BoardActResultSchema, BoardReadSchema, BoardUnreadableSchema, TaskReadSchema } from '../../task-board/model';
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

export const commands = {
  'taskBoard.state': { input: none, output: BoardStateSchema, owner: 'machine' },
  'taskBoard.board': { input: none, output: BoardReadSchema, owner: 'machine' }, // sminos task list --json
  'taskBoard.closed': { input: none, output: BoardReadSchema, owner: 'machine' }, // sminos task list --closed --json
  'taskBoard.task': { input: z.strictObject({ task: z.string() }), output: TaskReadSchema, owner: 'machine' }, // sminos task show <id> --json; an id that is no task's form is no task
  'taskBoard.act': { input: z.strictObject({ lines: z.array(z.string()) }), output: BoardActResultSchema, owner: 'machine' }, // each string one line of the door, as the window wrote it
} as const satisfies Record<`taskBoard.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  // To every window of this machine: the board's state, at a change of it (a write to the store, a read that failed or
  // recovered, the counts or a target moved)
  'taskBoard.changed': BoardStateSchema,
} as const satisfies Record<`taskBoard.${string}`, z.ZodType>;
