// A Stop on its way, and a Stop that failed (the UX wave, U9: S-01; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-
// machines.md, M3). The composer's Stop and Esc and the app's ⌘. (composer/ComposerAppKeys.tsx) each make one interrupt
// through the session's controls port and hand it here, on every route. A Stop still out after 300 ms makes the button
// read "Stopping…", disabled, until every Stop out for the session has settled: on another machine an act made while the
// link is down waits under the link's hold for up to a minute, and a button that kept reading Stop would invite more
// presses, each another held act. There the press shows at once (the remote workstation, RW4), since nothing else can change before a
// round trip, and stays so past the machine's answer until the turn's end is heard, which comes after it. A failed one shows one notice per session, the mechanism End and Resume use: for a
// session on another machine main's own sentence (UC-7.5, worded by main for the lane's interrupt, the pending sentence
// included), on this Mac and on a socket-linked machine "Not stopped: " and the error. One decision closes every Stop,
// the button's and the shortcuts' alike: none is made while one is out for the session, or while its machine is offline
// (the button reads so; Esc and ⌘. send nothing).
import { useEffect } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandResult } from '@shared/ipc/schema';
import { toast } from '../stores/notices';
import { isOverRl2 } from './remote-session';
import { offlineActs, remoteStandingOf } from './remote-standing';

export const STOPPING_AFTER_MS = 300;
/** How long after another machine took a Stop its turn may still be seen to run before the button reads Stop again. */
export const TURN_END_MS = 2_000;

type Phase = 'out' | 'taken'; // not settled; or settled as done on another machine, whose turn's end is not heard yet
const useStops = create<{ stopping: ReadonlyMap<AppSessionId, Phase> }>()(() => ({ stopping: new Map() }));
const out = new Map<AppSessionId, number>(); // the Stops out per session

const shown = (appSessionId: AppSessionId, phase: Phase | null) =>
  useStops.setState((s) => {
    if ((s.stopping.get(appSessionId) ?? null) === phase) return s;
    const stopping = new Map(s.stopping);
    if (phase !== null) stopping.set(appSessionId, phase);
    else stopping.delete(appSessionId);
    return { stopping };
  });
const ends = new Map<AppSessionId, ReturnType<typeof setTimeout>>(); // the last taken Stop's TURN_END_MS, per session
const untaken = (appSessionId: AppSessionId) => (useStops.getState().stopping.get(appSessionId) === 'taken' ? shown(appSessionId, null) : undefined);

/** A failed Stop's sentence on the session's route. */
export const stopFailedWords = (appSessionId: AppSessionId, message: string): string => (isOverRl2(appSessionId) ? message : `Not stopped: ${message}`);

/** Whether a Stop may go now: none out for the session or taken with its turn's end not heard yet, and its machine not offline. */
export const stopOpen = (appSessionId: AppSessionId): boolean => !out.has(appSessionId) && !useStops.getState().stopping.has(appSessionId) && offlineActs(remoteStandingOf(appSessionId)) === null;

/**
 * Makes one Stop, if one may go now (`stopOpen`), and follows it: "Stopping…" past 300 ms (at once on another machine),
 * one notice if it fails.
 * `interrupt` makes it through the session's controls port.
 */
export function followStop(appSessionId: AppSessionId, interrupt: () => Promise<CommandResult<'session.interrupt'>> | undefined): void {
  if (!stopOpen(appSessionId)) return;
  const act = interrupt();
  if (act === undefined) return;
  out.set(appSessionId, (out.get(appSessionId) ?? 0) + 1);
  clearTimeout(ends.get(appSessionId));
  const remote = isOverRl2(appSessionId);
  const timer = remote ? undefined : setTimeout(() => (out.has(appSessionId) ? shown(appSessionId, 'out') : undefined), STOPPING_AFTER_MS);
  if (remote) shown(appSessionId, 'out');
  const settled = (failure: string | null) => {
    clearTimeout(timer);
    const left = (out.get(appSessionId) ?? 1) - 1;
    if (left > 0) out.set(appSessionId, left);
    else {
      out.delete(appSessionId);
      const taken = remote && failure === null;
      shown(appSessionId, taken ? 'taken' : null);
      if (taken) ends.set(appSessionId, setTimeout(() => untaken(appSessionId), TURN_END_MS));
    }
    if (failure !== null) toast({ id: `stop-failed:${appSessionId}`, level: 'warning', text: stopFailedWords(appSessionId, failure), actions: [], dismissible: true });
  };
  void act.then(
    (result) => settled(result.ok ? null : result.error.message),
    (error: unknown) => settled(error instanceof Error ? error.message : String(error)),
  );
}

/** Whether the session's Stop reads "Stopping…"; `running`: whether its turn is seen to run. */
export function useStopping(appSessionId: AppSessionId, running: boolean): boolean {
  const phase = useStops((s) => s.stopping.get(appSessionId) ?? null);
  useEffect(() => {
    if (phase === 'taken' && !running) untaken(appSessionId); // the turn ended: the next one's Stop is its own
  }, [appSessionId, phase, running]);
  return phase === 'out' || (phase === 'taken' && running);
}

/** For tests: no Stop out. */
export function resetStops(): void {
  out.clear();
  useStops.setState({ stopping: new Map() });
}
