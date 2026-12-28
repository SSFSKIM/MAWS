// Dragging a session onto a list's heading (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The
// sidebar"): Completed completes it, Snoozed asks until when, Working files what it said as dealt with, and Needs
// attention takes one back that was put away. A drop that cannot be says why, as a wait has to be answered.
import { useState, type DragEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { Place } from '@shared/triage/place';
import { useSessions } from '../stores/sessions';
import { complete, moveToWorking, takeBackToAttention, workingRefusal } from '../triage/acts';
import { placesStore } from '../triage/places';
import { openSnoozeMenu } from '../triage/SnoozeMenu';

export const SESSION_DRAG_TYPE = 'application/x-maws-session';
// A session this window holds no record of: a heading takes it, and a pane or a tab strip, which open records, does not
export const LISTED_DRAG_TYPE = 'application/x-maws-listed-session';

// The engine session its row is drawn with as it is picked up, where one is: a change of its channels is for that one alone
export const ENGINE_DRAG_TYPE = 'application/x-maws-engine-session';
export const carryEngine = (event: DragEvent, id: AppSessionId): void => event.dataTransfer.setData(ENGINE_DRAG_TYPE, useSessions.getState().records.get(id)?.engineSessionId ?? '');

export type DropPlace = Exclude<Place, 'none'>;

/** What a session's row carries, in any list: a heading takes it, and a pane where this window holds its record. */
export function carrySession(event: DragEvent, id: AppSessionId): void {
  const held = useSessions.getState().records.has(id);
  event.dataTransfer.setData(held ? SESSION_DRAG_TYPE : LISTED_DRAG_TYPE, id);
  carryEngine(event, id);
  event.dataTransfer.effectAllowed = held ? 'copyMove' : 'move';
}

/** Whether a drop there would move the session, for a heading that shows only while it can take what is dragged. */
export function couldTake(place: DropPlace, id: AppSessionId): boolean {
  const placed = placesStore.getState().of.get(id)?.placed;
  if (placed === undefined || (placed.place === place && !placed.quiet)) return false;
  if (place === 'attention') return placed.place === 'snoozed' || placed.place === 'completed';
  return place !== 'working' || workingRefusal(id) === null;
}

export function dropOn(place: DropPlace, id: AppSessionId, heading: HTMLElement): void {
  const placed = placesStore.getState().of.get(id)?.placed;
  if (placed === undefined || (placed.place === place && !placed.quiet)) return;
  switch (place) {
    case 'attention':
      return void takeBackToAttention(id);
    case 'working':
      return void moveToWorking(id);
    case 'snoozed':
      return openSnoozeMenu(id, heading, { returnTo: null });
    case 'completed':
      return void complete(id);
  }
}

/** A heading as a drop target: whether a session is over it, and the handlers. */
export function useDropTarget(place: DropPlace) {
  const [over, setOver] = useState(false);
  const takes = (event: DragEvent) => event.dataTransfer.types.includes(SESSION_DRAG_TYPE) || event.dataTransfer.types.includes(LISTED_DRAG_TYPE);
  return {
    over,
    handlers: {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!takes(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent<HTMLElement>) => {
        setOver(false);
        if (!takes(event)) return;
        event.preventDefault();
        const id = event.dataTransfer.getData(SESSION_DRAG_TYPE) || event.dataTransfer.getData(LISTED_DRAG_TYPE);
        if (id !== '') dropOn(place, id as AppSessionId, event.currentTarget);
      },
    },
  };
}
