// This machine's board as a session's own surfaces read it: the session's open tasks for its cards, and the numbers of
// its messages (transcript/view/markdown/task-mentions.tsx).
//
// Whose a task is, is the task's target: the session its outcomes go to, by engine session id, as the reader computed
// it. It is what marks a session with a blocking task (@shared/attention/board-item, `boardItemsOf`), found among the
// window's records as the spine finds it in its index (`sessionOfEngine`: the record with that engine session, else the
// one that went on from it). So after a `/clear` a task moves to the session that follows with its answers, a session
// that continued under a new id keeps its tasks, and a fork, a session of its own, has none of the original's. Unlike
// that mark, which asks for attention, a session's card lists its tasks when it has ended or is archived too: they are
// open, and still the person's to close.
import { isAddress, machineOf } from '@shared/machine/address';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { isDeferred, type BoardTask } from '@shared/task-board/model';
import { boardOrder } from '@shared/task-board/order';
import { ipc } from '../ipc/client';
import type { SessionsState } from '../stores/sessions';
import { boardOnOf, taskBoard, useTaskBoard } from '../stores/task-board';
import type { BoardTasks } from '../transcript/view/markdown/task-mentions';
import { sessionOfEngine } from './host';

/** The session's open tasks for the person, in the board's order; a deferred one waits for its day, as on the board. */
export function sessionTasksOf(open: readonly BoardTask[], id: AppSessionId, { records, listed }: Pick<SessionsState, 'records' | 'listed'>, machine: MachineRef): BoardTask[] {
  const record = records.get(id);
  const listing = listed.get(id);
  // the engine sessions it is or was; another machine's terminal session with no record is its listing's
  const own = new Set<string>(record ? [...(record.engineSessionId === null ? [] : [record.engineSessionId]), ...(record.continuedFrom ?? [])] : listing?.lane === 'A' ? [listing.session] : []);
  return boardOrder(
    open.filter((task) => {
      if (task.state !== 'open' || isDeferred(task) || !own.has(task.target.session)) return false;
      const holder = sessionOfEngine(task.target.session, records, machine);
      return holder === null || holder === id;
    }),
  );
}

/** The board the numbers in a session's messages are read against: a number means a task of the session's own machine. */
export const windowBoardTasks: BoardTasks = {
  titleOf(task, session) {
    const board = useTaskBoard.getState();
    if (session === null || !boardOnOf(board) || (isAddress(session) && machineOf(session) !== ipc.localMachine)) return null;
    return board.titles.get(task) ?? null;
  },
  subscribe(listener) {
    const release = taskBoard.watch({ closed: true });
    const off = useTaskBoard.subscribe(listener);
    return () => {
      off();
      release();
    };
  },
};
