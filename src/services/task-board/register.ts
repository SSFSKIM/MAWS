// The wire's handlers over the board (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §16, §17; Q3): the
// state is the watch's; the reads and the door are B2's service's, called directly, so every answer is the command's.
// A window's lines are handed to the service as the strings it sent, and the service's reading of them is the only one
// (B2's P10): nothing here parses a line or writes one again. A board read a window made feeds the watch, so a window's
// own clock keeps the state, and the marks read from it, fresh while a board shows.
//
// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32): a page of a file's bytes,
// and a staging's steps, each the service's; an upload's piece is handed on as the bytes its base64 says. The Task Board's
// B9 (M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51): a page of a linked copy's bytes, the
// service's.
//
// B7c (MAWS issue 1055): a closed list and a task's read a window made are handed to the board's named text too
// (./texts.ts), so the closed tasks a window drew are known without a read of their own.
import type { ServiceHandler } from '@shared/spine/bus';
import type { TaskBoardFiles, TaskBoardService } from './service';
import type { TaskTexts } from './texts';
import type { BoardWatch } from './watch';

type TaskBoardCommand = 'taskBoard.state' | 'taskBoard.board' | 'taskBoard.closed' | 'taskBoard.task' | 'taskBoard.act' | 'taskBoard.file' | 'taskBoard.stage' | 'taskBoard.linked';
type Register = <N extends TaskBoardCommand>(name: N, handler: ServiceHandler<N>) => void;

export function registerTaskBoard(service: TaskBoardService & TaskBoardFiles, watch: BoardWatch, register: Register, texts?: Pick<TaskTexts, 'takeClosed' | 'takeTask'>): void {
  register('taskBoard.state', () => watch.answer());
  register('taskBoard.board', async () => {
    const read = await service.board();
    watch.feed(read);
    return read;
  });
  register('taskBoard.closed', async () => {
    const read = await service.closed();
    texts?.takeClosed(read);
    return read;
  });
  register('taskBoard.task', async ({ task }) => {
    const read = await service.task(task);
    texts?.takeTask(read);
    return read;
  });
  register('taskBoard.act', ({ lines }) => service.act(lines));
  register('taskBoard.file', ({ id, offset, length }) => service.file(id, offset, length));
  register('taskBoard.linked', ({ id, offset, length }) => service.linked(id, offset, length));
  register('taskBoard.stage', async (input) => {
    switch (input.step) {
      case 'begin':
        return service.stageBegin();
      case 'append':
        return service.stageAppend(input.upload, Buffer.from(input.content, 'base64'));
      case 'commit':
        return service.stageCommit(input.upload);
      case 'drop':
        service.stageDrop(input.upload);
        return { ok: true };
    }
  });
}
