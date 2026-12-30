// The handover at the seam (RW10 P4): as the reader moves on towards the present, and the row at the top of their view
// is one the present draws too, with the same messages from there on (./join.ts), the present is brought to stand
// exactly as the window stands, under it and out of sight, and takes its place in one step. Where every row in view is not
// at the same place in both to the pixel, nothing is handed over: it is tried again as they read on, and the window
// ends with the line that the conversation goes on now.
import { flushSync } from 'react-dom';
import type { AppSessionId } from '@shared/graph/ids';
import { VOLATILE } from '../../lane-a/view/keep-place';
import { useTranscriptStore } from '../../stores/transcript';
import type { RowId } from '../model/rows';
import { mountedList, type MountedList } from '../view/scroll-carry';
import { meetingAt } from './join';
import { leaveFar } from './store';
import type { FarWindow } from './window';

/** By how much a row may stand elsewhere after it. */
const WITHIN_PX = 1;

export interface RowInView { id: RowId; top: number; bottom: number }

/** The rows a scroller shows any of, from the top. */
export function rowsInView(scroller: HTMLElement): RowInView[] {
  const view = scroller.getBoundingClientRect();
  return [...scroller.querySelectorAll<HTMLElement>('[data-row-id]')]
    .map((element) => ({ id: element.dataset.rowId as RowId, rect: element.getBoundingClientRect() }))
    .filter(({ rect }) => rect.height > 0 && rect.bottom > view.top + 1 && rect.top < view.bottom - 1)
    .sort((a, b) => a.rect.top - b.rect.top)
    .map(({ id, rect }) => ({ id, top: rect.top, bottom: rect.bottom }));
}

/** Whether the rows in view of the one stand at the same places in the other, each cut by its own scroller's edges. */
export function standAlike(window: readonly RowInView[], present: readonly RowInView[]): boolean {
  const at = new Map(present.map((row) => [row.id, row]));
  return window.length > 0 && window.every(({ id, top }) => Math.abs((at.get(id)?.top ?? Infinity) - top) <= WITHIN_PX);
}

export type Seam = 'apart' | 'waiting' | 'joined';

/** How the window meets the present at the first row in view that names a message; `waiting`: the present is being read. */
export function seamAt(tab: AppSessionId, window: FarWindow, scroller: HTMLElement): { seam: Seam; row: RowInView | null } {
  const { entries, attached, bringWhole } = useTranscriptStore.getState();
  const [far, now] = [entries[window.key], entries[tab]];
  const row = rowsInView(scroller).find(({ id }) => !VOLATILE.test(id)) ?? null;
  if (far === undefined || now === undefined || row === null) return { seam: 'apart', row };
  if (now.phase !== 'live' || !attached(tab)) return { seam: 'waiting', row };
  const meeting = meetingAt(row.id, { state: far.state, part: window.held.pieces }, now.state);
  if (meeting.is === 'light') void bringWhole(tab, meeting.events);
  return { seam: meeting.is === 'light' ? 'waiting' : meeting.is, row };
}

/** Whether the reader is in the middle of something in the window that a change under them would end: a selection, words being written, a search. */
function busy(root: HTMLElement): boolean {
  if (root.querySelector('[data-transcript-find]') !== null) return true;
  const selection = document.getSelection();
  if (selection !== null && !selection.isCollapsed && root.contains(selection.anchorNode)) return true;
  const active = document.activeElement;
  return active !== null && root.contains(active) && active.matches('input, textarea, [contenteditable="true"]');
}

const focusableOf = (row: Element | null | undefined): HTMLElement | null => (row === null || row === undefined ? null : row.querySelector<HTMLElement>('.transcript-row'));
const rowOf = (list: MountedList, id: string) => list.element?.querySelector(`[data-row-id="${CSS.escape(id)}"]`);

/** Lets the present take the window's place, if it can stand as the window does. It may have been moved where it couldn't. */
export function handOver(tab: AppSessionId, window: FarWindow, root: HTMLElement, scroller: HTMLElement, row: RowInView): boolean {
  const present = mountedList(tab);
  if (present === null || busy(root)) return false;
  flushSync(() => useTranscriptStore.getState().carryChoices(window.key, tab));
  if (Math.abs(present.stand(row.id, row.top) ?? Infinity) > WITHIN_PX) return false;
  if (present.element === null || !standAlike(rowsInView(scroller), rowsInView(present.element))) return false;
  const focused = root.contains(document.activeElement) ? document.activeElement?.closest('[data-row-id]')?.getAttribute('data-row-id') : undefined;
  flushSync(() => leaveFar(tab));
  present.settle();
  if (focused !== undefined) (focusableOf(focused === null ? null : rowOf(present, focused)) ?? focusableOf(rowOf(present, row.id)))?.focus({ preventScroll: true });
  return true;
}
