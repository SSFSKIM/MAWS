// Where a sminos thread Peers has shown stands, before anything in this window starts an engine for it (the Peers spec,
// docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9, R9; M3).
//
// - Marks. Peers marks every peer it shows that is a thread (`markThread`), with what its answer said of it. A session
//   MAWS runs is never marked, so its restarts stay as fast as they are. Marks last for the window's life.
// - The guard. The renderer's one command client asks `launchRefusal` before it sends any command that starts or
//   resumes an engine (`LAUNCH_RULES`), whoever sends it: the composer's send, an edit's resend, a setup card, the route
//   switch in Session info. For a marked session with no running process it asks main where the thread stands
//   (`peers.standing`), which main answers from a read of sminos made for that ask, never from a kept listing. Ended
//   refuses the command, and so does an answer main could not give (a session known to be a thread is not restarted on
//   a guess); stopped or live lets it go, which is the tab's deliberate hand-off (MAWS runs the thread from then on).
//   An unmarked session, and a marked one whose process runs, add no call and no wait.
// - A send or a steer resumes a session only in main (the remote lane B adapter, on another machine), at the act's turn
//   behind the sends before it, when what this window saw at Send may be gone. So for a marked session it goes with the
//   rule `resume: 'standing'`, which main judges at that resume by the same read and the same refusals (`ResumeSchema`);
//   the window asks nothing first. A rule the caller set (the Peers panel's `never`) is left as it is. Main's refusal for
//   an ended thread is heard here, so the tab draws Ended.
// - What the tab reads. A marked session known to be ended draws "Ended" where its composer was; a marked session of
//   this Mac with no running process says, above its composer, that sending restarts it in MAWS.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { ipcError, type IpcError } from '@shared/ipc/errors';
import type { CommandName, CommandOutput, MawsBridge } from '@shared/ipc/schema';
import { RESUME_REFUSED } from '@shared/ipc/schema/session';
import { guardLaunches, onCommandRefused } from '../ipc/client';
import { useSessions, type SessionsState } from '../stores/sessions';

export type Standing = CommandOutput<'peers.standing'>['standing'];

export const STANDING_COPY = {
  ended: RESUME_REFUSED.ended, // the tab of an ended peer, where its composer was; a refused start's words
  stopped: 'Stopped. Sending restarts it in MAWS, which runs it from then on', // above the tab's composer
  unknown: RESUME_REFUSED.unknown, // a refused start whose standing main could not read; the composer's retry tries again
} as const;

// The renderer's launching commands (`LAUNCHES`, app/supervisor-notices.ts), each guarded here, judged at main's resume
// (`at-resume`: sent with the standing rule), or exempt with its reason. A test fails on a launching command that is none.
export const LAUNCH_RULES: Readonly<Partial<Record<CommandName, 'guarded' | 'at-resume' | { exempt: string }>>> = {
  'session.start': 'guarded', // the route switch in Session info starts a session itself
  'session.send': 'at-resume', // main resumes a released session of another machine for a send
  'session.steer': 'at-resume', // and for a steer
  'session.acquire': 'guarded', // the composer's send, an edit's resend, a setup card
  'session.takeOver': 'guarded', // resumes the session under MAWS
  'session.launch': 'guarded', // the dev-only Resume live launcher
  'session.fork': { exempt: 'a fork makes a new session and restarts none' },
};
const ruled = (kind: 'guarded' | 'at-resume'): ReadonlySet<string> => new Set(Object.entries(LAUNCH_RULES).flatMap(([name, rule]) => (rule === kind ? [name] : [])));
const GUARDED = ruled('guarded');
const AT_RESUME = ruled('at-resume');

interface ThreadStanding {
  marked: ReadonlySet<AppSessionId>;
  known: ReadonlyMap<AppSessionId, Standing>; // what Peers' answers or the last ask said
}

export const useThreadStanding = create<ThreadStanding>()(() => ({ marked: new Set(), known: new Map() }));

/** Peers shows `appSessionId`, a thread; `standing`, what its answer says of it now. */
export function markThread(appSessionId: AppSessionId, standing?: Exclude<Standing, 'unknown'>): void {
  const { marked, known } = useThreadStanding.getState();
  const mark = marked.has(appSessionId) ? marked : new Set(marked).add(appSessionId);
  const note = standing === undefined || known.get(appSessionId) === standing ? known : new Map(known).set(appSessionId, standing);
  if (mark !== marked || note !== known) useThreadStanding.setState({ marked: mark, known: note });
}

const RUNNING: ReadonlySet<string> = new Set(['starting', 'initializing', 'ready']);

/** Whether a process runs the session now: MAWS's engine, starting or ready, or a terminal's or a job's that holds it. */
export function runsIn(state: Pick<SessionsState, 'records' | 'engine'>, appSessionId: AppSessionId): boolean {
  const holder = state.records.get(appSessionId)?.holder.kind;
  if (holder === 'terminal' || holder === 'background_job') return true;
  const process = state.engine.get(appSessionId)?.process;
  return process !== undefined && RUNNING.has(process);
}

/** Where a session stands before a launching command: not marked, or, for a marked one with no running process, main's answer. */
export async function standingBeforeStart(appSessionId: AppSessionId, client: MawsBridge): Promise<'not-marked' | Standing> {
  if (!useThreadStanding.getState().marked.has(appSessionId)) return 'not-marked';
  if (runsIn(useSessions.getState(), appSessionId)) return 'live';
  const answer = await client.invoke('peers.standing', { appSessionId });
  if (!answer.ok) return 'unknown';
  const { standing } = answer.value;
  if (standing !== 'unknown') markThread(appSessionId, standing);
  return standing;
}

const sessionOf = (input: unknown): AppSessionId | null => {
  const value = input as { appSessionId?: unknown; spec?: { appSessionId?: unknown } } | null | undefined;
  const id = value?.appSessionId ?? value?.spec?.appSessionId;
  return typeof id === 'string' ? (id as AppSessionId) : null;
};

/**
 * The client's guard (`guardLaunches`): null at once, nothing asked, for a command that launches nothing, or a session
 * that is unmarked or has a running process; a marked session's send or steer at once with the standing rule, unless
 * its caller set one; otherwise main's standing, a refusal for ended or unknown.
 */
export function launchRefusal(name: CommandName, input: unknown, client: MawsBridge): Promise<IpcError | null> | { input: unknown } | null {
  if (AT_RESUME.has(name)) {
    const appSessionId = sessionOf(input);
    if (appSessionId === null || !useThreadStanding.getState().marked.has(appSessionId) || (input as { resume?: unknown }).resume !== undefined) return null;
    return { input: { ...(input as object), resume: 'standing' } };
  }
  if (!GUARDED.has(name)) return null;
  const appSessionId = sessionOf(input);
  if (appSessionId === null || !useThreadStanding.getState().marked.has(appSessionId) || runsIn(useSessions.getState(), appSessionId)) return null;
  return standingBeforeStart(appSessionId, client).then((standing) => {
    if (standing === 'ended') return ipcError('internal', STANDING_COPY.ended, { standing });
    if (standing === 'unknown') return ipcError('internal', STANDING_COPY.unknown, { standing });
    return null;
  });
}

/** The guard in the window's command client, and main's word that a resume found a thread ended, from now until the returned disconnect (App.tsx). */
export function connectThreadStanding(): () => void {
  const unguard = guardLaunches(launchRefusal);
  const unhear = onCommandRefused((name, error, _machine, input) => {
    const appSessionId = AT_RESUME.has(name) ? sessionOf(input) : null;
    if (appSessionId !== null && (error.issues as { standing?: unknown } | undefined)?.standing === 'ended') markThread(appSessionId, 'ended');
  });
  return () => {
    unguard();
    unhear();
  };
}

/** The tab's word on a marked session: ended, stopped (this Mac's, no process runs it), or none. */
export function useTabStanding(appSessionId: AppSessionId): 'ended' | 'stopped' | null {
  const marked = useThreadStanding((s) => s.marked.has(appSessionId));
  const ended = useThreadStanding((s) => s.known.get(appSessionId) === 'ended');
  const stopped = useSessions((s) => s.records.has(appSessionId) && !runsIn(s, appSessionId));
  if (!marked) return null;
  if (ended) return 'ended';
  return stopped ? 'stopped' : null;
}

/** Tests: no session marked. */
export function resetThreadStanding(): void {
  useThreadStanding.setState({ marked: new Set(), known: new Map() });
}
