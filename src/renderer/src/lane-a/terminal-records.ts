// The record of a session a terminal holds on another machine, as its machine gives it
// (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md; main's src/main/lane-b/remote-terminal.ts says
// `remote.terminal`). It is kept here, apart from the sessions store's records: there, "listed as a terminal's and no
// record" is how the window knows such a session, and its sends, controls and agents are chosen by it.
//
// Who reads what: a surface that shows a session's files, git, tasks, artifacts or facts reads its record here
// (`heldRecord`, `useHeldRecord`), which is the sessions store's for every other session; one that finds none for a
// session a terminal holds elsewhere has the reason (`useTerminalStanding`).
import { useEffect } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { EventPayload, MawsBridge } from '@shared/ipc/schema';
import type { TerminalStanding } from '@shared/ipc/schema/remote';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';

export type TerminalRecord = { standing: TerminalStanding; record: SessionRecord | null };

export const useTerminalRecords = create<{ sessions: ReadonlyMap<AppSessionId, TerminalRecord> }>()(() => ({ sessions: new Map() }));

/** Main's word on one session. */
export function applyRemoteTerminal({ appSessionId, standing, record }: EventPayload<'remote.terminal'>): void {
  const id = appSessionId as AppSessionId;
  useTerminalRecords.setState((s) => ({ sessions: new Map(s.sessions).set(id, { standing, record: record as SessionRecord | null }) }));
}

/** RW4: access to these sessions was taken away (../lane-b/access.ts). */
export function forgetTerminalRecords(of: (appSessionId: AppSessionId) => boolean): void {
  useTerminalRecords.setState((s) => ({ sessions: new Map([...s.sessions].filter(([id]) => !of(id))) }));
}

export function resetTerminalRecords(): void {
  useTerminalRecords.setState({ sessions: new Map() });
}

/** The session's record: this window's, else (a terminal's on another machine) the one its machine gave. */
export const heldRecord = (appSessionId: AppSessionId | null): SessionRecord | null =>
  appSessionId === null ? null : (useSessions.getState().records.get(appSessionId) ?? useTerminalRecords.getState().sessions.get(appSessionId)?.record ?? null);

export function useHeldRecord(appSessionId: AppSessionId | null): SessionRecord | null {
  const own = useSessions((s) => (appSessionId === null ? null : (s.records.get(appSessionId) ?? null)));
  const theirs = useTerminalRecords((s) => (appSessionId === null ? null : (s.sessions.get(appSessionId)?.record ?? null)));
  return own ?? theirs;
}

/** Whether, and why not, the session's machine gave its record; null for a session that is no terminal's elsewhere. */
export const useTerminalStanding = (appSessionId: AppSessionId | null): TerminalStanding | null =>
  useTerminalRecords((s) => (appSessionId === null ? null : (s.sessions.get(appSessionId)?.standing ?? null)));

/**
 * A pane's opening ask: main answers from what it holds, with no word to the machine, and says `remote.terminal` again,
 * so a reloaded page or a second window has what was said before it listened.
 */
export function useTerminalRecordOpening(appSessionId: AppSessionId, terminal: boolean, client: MawsBridge = ipc): void {
  useEffect(() => {
    if (terminal && !useTerminalRecords.getState().sessions.has(appSessionId)) void client.invoke('session.get', { appSessionId }).catch(() => {});
  }, [appSessionId, terminal, client]);
}
