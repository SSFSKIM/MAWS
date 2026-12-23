// One app session's sheet as a MAWS window draws it (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md
// §H): the record its summary joins (`selectSheetSession`), its model read while something draws it (`watchSheet`), the
// window's memory of it with the update the components hand (`updateSheetMemory`), the app's host, and why Send is
// replaced, when the door is known not to run, and whether a process holds the session, from its summary. The side sheet, the Overview's card and the channel's waiting card read
// it alike, so a draft typed in one is the draft in the others.
// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md §Q5, Z13, Z15): a
// session of another machine finds its sheet by Z13, with what the sessions' store says of it (`useSheetKey`), and draws
// it from its view: the stubs it sent (`tooLarge`), its door in that machine's name, and `live` and `unreadable` from its
// summary where the machine holds one (none, for a sheet with nothing on it: not known, and readable).
import { useCallback, useEffect, useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import type { SheetModel } from '@shared/sheet/model';
import type { SheetTooLarge } from '@shared/sheet/view';
import { EMPTY_MEMORY, SHEET_WORDS, type SheetHost, type SheetMemory } from '../../sheet';
import { ipc } from '../../ipc/client';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { selectSheetMemory, selectSheetSummary, selectShownSheet, updateSheetMemory, useSheets, watchSheet } from '../../stores/sheet';
import { appSheetHost } from './host';
import { useSheetKnown } from './known';

export type SessionSheetState =
  | { shown: 'none' } // no record of this session here, or it was read and is gone
  | { shown: 'unreadable' } // a record this build cannot read
  | { shown: 'reading'; session: string }
  | {
      shown: 'sheet';
      session: string;
      model: SheetModel;
      memory: SheetMemory;
      onMemory(update: (current: SheetMemory) => SheetMemory): void;
      host: SheetHost;
      unavailable: string | null;
      live: boolean | null;
      tooLarge?: SheetTooLarge; // C6.2: another machine's view's stubs
    };

const NO_MEMORY_UPDATE = () => {};

/**
 * `watch`: keep the model read (a drawing on screen); false reads nothing new and draws what the store holds. `chosen`:
 * the sheet key to draw where a caller named one (board 940: the record an item came from, of a continued session's
 * two) while the session still owns it. The side panel follows the session on a rebind; a pinned inspection must
 * retire instead of watching or sending to a different record.
 */
export function useSessionSheet(appSessionId: AppSessionId, watch = true, chosen: string | null = null, onRebind: 'follow' | 'retire' = 'follow'): SessionSheetState {
  // a sheet key: this Mac's engine session id, another machine's address of it; the chosen one while it is this session's
  const known = useSheetKnown(appSessionId);
  const session = useSheets((s) => {
    const shown = selectShownSheet(s, appSessionId, known, chosen);
    return onRebind === 'retire' && chosen !== null && shown !== chosen ? null : shown;
  });
  const machine = session !== null && isAddress(session) ? machineOf(session) : null; // another machine's, or null for this Mac's
  const unreadable = useSheets((s) => selectSheetSummary(s, session)?.unreadable ?? false);
  const live = useSheets((s) => selectSheetSummary(s, session)?.live ?? null); // the summary's: the model does not carry it
  const model = useSheets((s) => (session === null ? null : s.models.get(session)));
  const memory = useSheets((s) => (session === null ? EMPTY_MEMORY : selectSheetMemory(s, session)));
  const door = useSheets((s) => (machine === null ? s.door : session === null ? null : (s.views.get(session)?.door ?? null)));
  const tooLarge = useSheets((s) => (machine === null || session === null ? undefined : s.views.get(session)?.tooLarge));
  const where = useMachines((s) => (machine === null ? null : (s.machines.get(machine)?.name ?? machine))); // the machine's name in the roster
  useEffect(() => (session === null || !watch ? undefined : watchSheet(session)), [session, watch]);
  const held = useSessions((s) => s.records.has(appSessionId)); // MAWS issue 1073: a relative path link resolves against its folder
  const host = useMemo(() => appSheetHost(appSessionId, ipc, held), [appSessionId, held]);
  const onMemory = useCallback((update: (current: SheetMemory) => SheetMemory) => (session === null ? NO_MEMORY_UPDATE() : updateSheetMemory(session, update)), [session]);
  if (session === null) return { shown: 'none' };
  if (unreadable) return { shown: 'unreadable' };
  if (model === undefined) return { shown: 'reading', session };
  if (model === null) return { shown: 'none' };
  const unavailable = door !== null && door.known && !door.available ? (where === null ? SHEET_WORDS.unavailable : SHEET_WORDS.unavailableOn(where)) : null;
  return { shown: 'sheet', session, model, memory, onMemory, host, unavailable, live, ...(tooLarge !== undefined && { tooLarge }) };
}
