// The Task Board's pinned examples as the board's suites read them (test/fixtures/task-board/set/examples): read through
// Vite's glob, so the board's suites, the page's and desk-web's share one reading and no Node builtin.
import { BoardSnapshotSchema, type BoardTask, type BoardTarget } from '@shared/task-board/model';

const EXAMPLES = import.meta.glob<string>('../../../../../test/fixtures/task-board/set/examples/list.json', { query: '?raw', import: 'default', eager: true });

/**
 * The pin's `examples/list.json`: t1 blocking and Updated, its asker running; t2 needed, its asker stopped and held; t3
 * optional, reopened by the human from its asker's withdrawal (the set's version 6).
 */
export const PIN_LIST = BoardSnapshotSchema.parse(JSON.parse(Object.values(EXAMPLES)[0]!));

/** A task of the pin's list (t1 unless named), with what a test changes of it and of its target. */
export function pinTask(changes: Partial<Omit<BoardTask, 'target'>> & { target?: Partial<BoardTarget> } = {}, id = 't1'): BoardTask {
  const task = PIN_LIST.tasks.find((entry) => entry.id === id)!;
  const { target, ...rest } = changes;
  return { ...task, ...rest, target: { ...task.target, ...target } };
}
