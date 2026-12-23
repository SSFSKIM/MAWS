// The Task Board's B3 M2 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q1, Q6): the one way to open
// the board in a window, shared by the sidebar's Tasks row and, from M3, every Open of a task on another surface. The
// board is a page beside the sidebar, as the library is (./artifacts.ts), and the task it shows is the page's own field:
// opening at a task is an address, which writes nothing to the board (a `seen` goes only for the person's own press in
// the card, B2's P13). A task of another Mac's (the hosted store's H8) is addressed with its machine; one of this Mac's
// names none, as before there were others.
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { useLayout } from '../stores/layout';

export function openTaskBoard(task: string | null = null, machine: string | null = null): void {
  const elsewhere = task !== null && machine !== null && machine !== ipc.localMachine;
  useLayout.getState().openDestination({ kind: 'taskBoard', task, ...(elsewhere && { machine: machine as MachineRef }) });
}
