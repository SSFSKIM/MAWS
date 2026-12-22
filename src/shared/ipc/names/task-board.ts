// X2 `taskBoard.*` names without their schemas, which the preload bridges (`../names.ts`). Exactly the keys of
// `../schema/task-board.ts`. The Task Board's B3, M1.
export const commands = ['taskBoard.state', 'taskBoard.board', 'taskBoard.closed', 'taskBoard.task', 'taskBoard.act', 'taskBoard.file' /* B7 */, 'taskBoard.stage' /* B7 */, 'taskBoard.linked' /* B9 */] as const;

export const events = ['taskBoard.changed'] as const;
