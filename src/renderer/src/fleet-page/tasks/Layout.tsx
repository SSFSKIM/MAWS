// The board as the Fleet page lays it out (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Tasks"): its list in
// columns, and the chosen task's card in a popup over the window.
import { useRef } from 'react';
import { usePlaced } from '../../app/shown';
import { TaskList, type BoardLayoutProps } from '../../task-board';
import { TaskColumns } from './Columns';
import { TaskPopup } from './TaskPopup';

export function TaskLayout({ list, chosen, title, children, onClose }: BoardLayoutProps) {
  const board = useRef<HTMLDivElement>(null);
  const placed = usePlaced(); // a tab in a hidden sidebar keeps its task, and draws nothing over the window
  // The keyboard goes to the row the card was opened from; where that has gone, or the card was opened from elsewhere, to the list
  const giveBack = (task: string) => {
    const row = board.current?.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(task)}"] button`);
    (row ?? board.current)?.focus({ preventScroll: true });
  };
  return (
    <div ref={board} data-task-board="columns" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg text-ui text-fg outline-none">
      <TaskList {...list} rows={TaskColumns} />
      {chosen !== null && placed && (
        <TaskPopup title={title} onClose={onClose} onClosed={() => giveBack(chosen)}>
          {children}
        </TaskPopup>
      )}
    </div>
  );
}
