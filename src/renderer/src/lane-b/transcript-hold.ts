// A remote lane B session's tab holds its transcript's key while it is mounted (P5 O15 M2b, docs/doperpowers/plans/
// 2026-11-10-p5-o15-recomposition.md, Decision Log 39), so a pane unmounted while its tab stays (the floating card taking
// the session) leaves the key attached, its subscription live through the link's loss: at the machine's return a
// `replay` opening delivers what the loss held back into the subscription, and a pane mounted again joins it rather than
// reading the whole history. What a loss kept from being read whole is the source's to read again at the return
// (`readAgainAtReturn`, ../transcript/source/ipc.ts), as is a stream that came back with a gap.
//
// - The hold keeps an attachment and never makes one: it joins only what a pane attached while the roster says the
//   machine is `up`. A tab that has only shown the phase's words (restored at launch, opened while offline) holds nothing,
//   and its pane hydrates at `up` as before.
// - A key detached to nothing is released and read whole again at the next mount.
// - A socket-linked profile's sessions are no lane B session here (./remote-session.ts) and a local session's never are:
//   their tabs hold nothing.
import { useEffect } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import { useMachines } from '../stores/machines';
import { useTranscriptStore } from '../stores/transcript';
import { useIsRemoteLaneB } from './remote-session';

/** Holds the session's transcript key from when a pane attached it with the machine `up`; the returned function lets go. */
export function holdRemoteTranscript(appSessionId: AppSessionId): () => void {
  // The session's key, as its source names it (../transcript/source/ipc.ts). The hold brings no source of its own: it keeps
  // the pane's attachment as one more holder (the store's `hold`), so a tab mounted long before its pane (offline past
  // the source cache's grace) never puts an expired source in place of the one the pane attached (perf-under-load M4,
  // round 2, board 951).
  const key: string = appSessionId;
  const machine = machineOf(appSessionId);
  const transcripts = () => useTranscriptStore.getState();
  let release: (() => void) | null = null; // the hold on the pane's attachment, once acquired
  let offs: (() => void)[] = [];
  const stop = () => offs.splice(0).forEach((off) => off());
  const check = () => {
    if (release !== null || useMachines.getState().machines.get(machine)?.state !== 'up' || !transcripts().attached(key)) return;
    stop();
    release = transcripts().hold(key); // the pane's attachment, counted once more
  };
  offs = [useTranscriptStore.subscribe(check), useMachines.subscribe(check)];
  check();
  return () => {
    stop();
    release?.();
  };
}

/** The tab's hold, while it is mounted, its session is lane B on another machine and (RW4) `open`: access to it was not taken away. */
export function useRemoteTranscriptHold(appSessionId: AppSessionId, open = true): void {
  const remote = useIsRemoteLaneB(appSessionId) && open;
  useEffect(() => (remote ? holdRemoteTranscript(appSessionId) : undefined), [appSessionId, remote]);
}
