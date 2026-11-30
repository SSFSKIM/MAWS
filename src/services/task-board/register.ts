// RED stub of the taskBoard handlers (§17).
import type { ServiceHandler } from '@shared/spine/bus';
import type { TaskBoardService } from './service';
import type { BoardWatch } from './watch';

type TaskBoardCommand = 'taskBoard.state' | 'taskBoard.board' | 'taskBoard.closed' | 'taskBoard.task' | 'taskBoard.act';
type Register = <N extends TaskBoardCommand>(name: N, handler: ServiceHandler<N>) => void;

export function registerTaskBoard(_service: TaskBoardService, _watch: BoardWatch, _register: Register): void {}
