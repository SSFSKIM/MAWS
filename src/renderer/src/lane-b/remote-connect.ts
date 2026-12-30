// Another machine's lane B sessions in this window (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md,
// "Subscriptions follow the tabs", "The record"; Interfaces §J, §K).
// - A click on a listed lane B row opens the session's tab (lane B's opener in O8's registry). The renderer asks main for
//   nothing else: main subscribes to a remote lane B session while a tab holds its address, reads its record (emitted as
//   `session.changed`, so the pane takes its started branch) and streams it as the events a local session's pane reads.
//   A session main could not place ("<machine> can't place this session") is tried again by a click, or the pane's Try
//   again: any write of `main.tabs` makes main open every held address again (M2b's "as built", item 3).
// - A pane's opening read. Main says what it holds of a session (its record, its last parts, its `remote.session`) once,
//   to the windows open then; a page that reloads, or a second window, would have none of it. A pane's own `session.get`
//   of a held remote session makes main say it all again (M2b's fix wave, item 4), so the pane asks only once this page
//   listens for every event the answer is followed by: `connectShell` subscribes them (`ipc/events.ts`, `remote.session`
//   into ./remote-session.ts's store), and this connection is mounted after it. A pane announced before then waits.
// - Its read marks, in this app's memory (./read-marks.ts), shown on the records the stores hold; P5 O8 M6a: and on a
//   machine that keeps each member's own reading, written there (./remote-reading.ts).
// - `remote.gap` is the transcript's own (transcript/source/ipc.ts), heard in order with the session's event batches.
import { useEffect } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { READ_REFUSED } from '@shared/org/reader';
import { useMachineMark } from '../app/machine-mark';
import { ipc } from '../ipc/client';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { useLayout } from '../stores/layout';
import { writeAgain } from '../stores/layout-persist';
import { connectRemoteReadMarks } from './read-marks';
import { connectRemoteReading } from './remote-reading';
import { remoteLaneBStateOf, useIsRemoteLaneB, useRemoteLaneBState } from './remote-session';

let connected: MawsBridge | null = null;
const waiting = new Set<AppSessionId>(); // panes announced before the page listened

function readSession(client: MawsBridge, appSessionId: AppSessionId): void {
  // The answer is not applied here: main says the record as `session.changed` (with its revision), now or once it has read
  // it; the read is the pane's announcement.
  void client.invoke('session.get', { appSessionId });
}

/** A pane of a remote lane B session is open: main is asked for its session, for what it says again. */
export function announceRemotePane(appSessionId: AppSessionId): void {
  if (connected === null) waiting.add(appSessionId);
  else readSession(connected, appSessionId);
}

/** The pane's announcement, once per session it shows while that session is lane B on another machine. */
export function useRemotePaneOpening(appSessionId: AppSessionId): void {
  const remote = useIsRemoteLaneB(appSessionId);
  useEffect(() => {
    if (remote) announceRemotePane(appSessionId);
  }, [appSessionId, remote]);
}

/** Try again for a session main could not place: the tabs written again, which makes main open every held address. They are
    written as every change of the layout is, all of one moment together: alone, they would be read as the older build's. */
export const retryRemoteSession = (): void => writeAgain('main.tabs');

/** What a pane says of a session whose record main hasn't read there yet, or couldn't: main's reason, and another try once it gave up, unless the machine removed this device. */
export function useRemoteOpening(appSessionId: AppSessionId): { words: string; retry: (() => void) | null; ended: boolean } {
  const state = useRemoteLaneBState(appSessionId);
  const machine = useMachineMark(appSessionId).name;
  const ended = state?.stream === 'ended';
  // board 525: main's refused read on a session the member owns is the machine not placing it yet (one word for both)
  const reason = state?.reason === READ_REFUSED ? (ended ? `${machine} can’t place this session` : null) : (state?.reason ?? null);
  return { words: reason ?? `Opening on ${machine}…`, retry: ended && state.link.refusal === null ? retryRemoteSession : null, ended };
}

export function connectRemoteLaneB(client: MawsBridge = ipc): () => void {
  const offOpener = registerRemoteOpener('B', (listed, how) => {
    useLayout.getState().openSession(listed.appId, { here: how?.here });
    if (remoteLaneBStateOf(listed.appId)?.stream === 'ended') retryRemoteSession();
  });
  const offReadMarks = connectRemoteReadMarks();
  const offReading = connectRemoteReading(client);
  connected = client;
  for (const appSessionId of waiting) readSession(client, appSessionId);
  waiting.clear();
  return () => {
    offOpener();
    offReadMarks();
    offReading();
    if (connected === client) connected = null;
  };
}
