// The wire's handlers over the board (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §16, §17; Q3): the
// state is the watch's; the reads and the door are B2's service's, called directly, so every answer is the command's.
// A window's lines are handed to the service as the strings it sent, and the service's reading of them is the only one
// (B2's P10): nothing here parses a line or writes one again. A board read a window made feeds the watch, so a window's
// own clock keeps the state, and the marks read from it, fresh while a board shows.
import type { ServiceHandler } from '@shared/spine/bus';
import type { TaskBoardService } from './service';
import type { BoardWatch } from './watch';

type TaskBoardCommand = 'taskBoard.state' | 'taskBoard.board' | 'taskBoard.closed' | 'taskBoard.task' | 'taskBoard.act';
type Register = <N extends TaskBoardCommand>(name: N, handler: ServiceHandler<N>) => void;

export function registerTaskBoard(service: TaskBoardService, watch: BoardWatch, register: Register): void {
  register('taskBoard.state', () => watch.state());
  register('taskBoard.board', async () => {
    const read = await service.board();
    watch.feed(read);
    return read;
  });
  register('taskBoard.closed', () => service.closed());
  register('taskBoard.task', ({ task }) => service.task(task));
  register('taskBoard.act', ({ lines }) => service.act(lines));
}
