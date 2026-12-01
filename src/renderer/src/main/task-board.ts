// The Task Board's B3 M2 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q1, Q6): the one way to open
// the board in a window, shared by the sidebar's Tasks row and, from M3, every Open of a task on another surface. The
// board is a page beside the sidebar, as the library is (./artifacts.ts), and the task it shows is the page's own field:
// opening at a task is an address, which writes nothing to the board (a `seen` goes only for the person's own press in
// the card, B2's P13).
import { useLayout } from '../stores/layout';

export function openTaskBoard(task: string | null = null): void {
  useLayout.getState().openDestination({ kind: 'taskBoard', task });
}
