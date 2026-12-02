// What the window knows of an app session beside the sheet store, which the store's selector is handed to find another
// machine's sheet with no summary (the question sheet's C6.2, docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md
// Z13): whether it is a terminal session (a listed lane A row, whose id's bare part is its engine session id), and the
// engine session its record names (board 940: and those it named before). The store reads neither itself: it imports no session store, so desk-web bundles it.
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useSessions } from '../../stores/sessions';
import { selectSheetSession, useSheets, type SheetSessionKnown } from '../../stores/sheet';

/** What the sessions' store says of the session now. */
export function sheetKnownOf(appSessionId: AppSessionId): SheetSessionKnown {
  const sessions = useSessions.getState();
  const record = sessions.records.get(appSessionId);
  return { terminal: sessions.listed.get(appSessionId)?.lane === 'A', engineSession: record?.engineSessionId ?? null, chain: record?.continuedFrom ?? [] };
}

/** The same, followed. */
export function useSheetKnown(appSessionId: AppSessionId | null): SheetSessionKnown {
  const terminal = useSessions((s) => appSessionId !== null && s.listed.get(appSessionId)?.lane === 'A');
  const engineSession = useSessions((s) => (appSessionId === null ? null : (s.records.get(appSessionId)?.engineSessionId ?? null)));
  // board 940: the engine sessions the record had before, which a continued session's earlier sheet record is under
  const chain = useSessions((s) => (appSessionId === null ? '' : (s.records.get(appSessionId)?.continuedFrom ?? []).join('\n')));
  return useMemo(() => ({ terminal, engineSession, chain: chain === '' ? [] : chain.split('\n') }), [terminal, engineSession, chain]);
}

/** The session's sheet key (Z13), followed. */
export function useSheetKey(appSessionId: AppSessionId | null): string | null {
  const known = useSheetKnown(appSessionId);
  return useSheets((s) => (appSessionId === null ? null : selectSheetSession(s, appSessionId, known)));
}
