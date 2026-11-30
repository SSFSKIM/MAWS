// RED stub of the board's watch (§17): the interface, doing nothing.
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { BoardRead, BoardSnapshot } from '@shared/task-board/model';
import type { TaskBoardService } from './service';

export const BOARD_WATCH = { stampMs: 500, idleMs: 30_000 } as const;

export interface BoardWatchDeps {
  service: Pick<TaskBoardService, 'board'>;
  home: Promise<string>;
  on: Promise<boolean>;
  wakes(): boolean;
  emit(state: BoardState): void;
  clock?: { now(): number; every(ms: number, run: () => void): () => void };
}

export interface BoardWatch {
  state(): BoardState;
  snapshot(): BoardSnapshot | null;
  onRead(listener: (snapshot: BoardSnapshot | null) => void): () => void;
  onStamp(listener: () => void): () => void;
  feed(read: BoardRead): void;
  stop(): void;
}

export function watchBoard(_deps: BoardWatchDeps): BoardWatch {
  return { state: () => ({ on: false }), snapshot: () => null, onRead: () => () => {}, onStamp: () => () => {}, feed: () => {}, stop: () => {} };
}
