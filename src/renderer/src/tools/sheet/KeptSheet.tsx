// A sheet that stays drawn between its two roads (the hosted store's H8): as its Mac goes or comes back, the store has let
// it go before the link has read it, or the other way about. What was drawn last stands until then, over the memory as it
// is now, so what is typed meanwhile is kept, in the same field. A Send made meanwhile goes the way of what is drawn, once:
// the memory's one slot for a Send is the same on both roads, and the other road shows it under way.
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { EMPTY_MEMORY } from '../../sheet';
import { selectSheetMemory, useSheets } from '../../stores/sheet';
import { otherMacs } from '../../task-board-app/other-macs';
import { useSheetInView } from './in-view';
import { hubUnavailable } from './stored';
import type { SessionSheetState, SheetMount } from './use-session-sheet';

export type DrawnSheet = Extract<SessionSheetState, { shown: 'sheet' }>;

/** `keep`: draw the last sheet while there is none to draw. `children` is given the sheet to draw, or null. */
export function KeptSheet({ sheet, keep, inView, children }: { sheet: SessionSheetState; keep: boolean; inView: boolean; children(drawn: DrawnSheet | null): ReactNode }) {
  const [last, setLast] = useState(sheet.shown === 'sheet' ? sheet : null);
  if (sheet.shown === 'sheet' && sheet !== last) setLast(sheet);
  const kept = sheet.shown === 'sheet' ? null : keep && last !== null && (sheet.shown !== 'reading' || sheet.session === last.session) ? last : null;
  const memory = useSheets((s) => (kept === null ? EMPTY_MEMORY : selectSheetMemory(s, kept.session)));
  const connection = useSyncExternalStore(otherMacs.subscribe, otherMacs.connection);
  const drawn = sheet.shown === 'sheet' ? sheet : kept === null ? null : { ...kept, mount: { ...kept.mount, memory, ...('press' in kept.host && { unavailable: hubUnavailable(connection) }) } as SheetMount };
  useSheetInView(drawn?.session ?? null, inView);
  return children(drawn);
}
