// A reply to another machine's session from outside a tab: a row's hover card, the status over Fleet (RW10 G3). The session
// is followed from when the field has the keyboard until its message has gone, two at most and no row for being on
// screen: one MAWS runs there by main (`remote.replying`, src/main/lane-b/replying.ts), a terminal's by this window's own
// watch. Before that nothing here says what it takes, so the field is open wherever its machine can be reached, and what
// the machine then says closes it, in its words.
import { useEffect, useRef, type FocusEvent } from 'react';
import { create } from 'zustand';
import { plainWaitedText } from '@shared/sessions/waited';
import { catchingUpWords } from '@shared/machine/view-words';
import { neutraliseGrant } from '@shared/engine/grant';
import type { AppSessionId } from '@shared/graph/ids';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import type { HumanPromptResult } from '../composer/submit/send-human-prompt';
import { ipc } from '../ipc/client';
import { isRemoteLaneA, remoteMachineName, useRemoteLaneA } from '../lane-a/remote-session';
import { watchLaneA } from '../lane-a/watches';
import { accessGone, useAccessGone } from '../lane-b/access';
import { isRemoteLaneB, remoteLaneBStateOf, useIsRemoteLaneB, useRemoteLaneB, useRemoteLaneBState } from '../lane-b/remote-session';
import { sendToSession } from '../session/controls/controls-for';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useLaneA } from '../stores/lane-a';
import { useSessions } from '../stores/sessions';
import { STATUS } from './copy';

const REPLIES = 2; // of either kind together; as many as main follows of all windows'
/** How long from the press a session is waited for before the reply is refused: nothing goes out by itself for one who was away longer. */
export const REACH_MS = 5_000;

const useHeld = create<{ of: ReadonlyMap<AppSessionId, number> }>(() => ({ of: new Map() })); // the newest last
/** Whether a reply's field holds the session: its record may come meanwhile, and nothing drawn around the field changes for it. */
export const useHeldToReply = (id: AppSessionId): boolean => useHeld((s) => s.of.has(id));
function hold(id: AppSessionId, by: 1 | -1): number {
  const of = new Map(useHeld.getState().of);
  const count = (of.get(id) ?? 0) + by;
  if (by === 1) of.delete(id);
  if (count > 0) of.set(id, count);
  else of.delete(id);
  useHeld.setState({ of });
  return count;
}
const watches = new Map<AppSessionId, () => void>();
let said = '';
let saying: Promise<unknown> = Promise.resolve();
function follow(): void {
  const newest = [...useHeld.getState().of.keys()].slice(-REPLIES);
  const terminals = newest.filter(isRemoteLaneA);
  for (const [id, off] of watches) {
    if (terminals.includes(id)) continue;
    watches.delete(id);
    off();
  }
  for (const id of terminals) if (!watches.has(id)) watches.set(id, watchLaneA(id, () => {}));
  const to = newest.filter(isRemoteLaneB);
  if (to.join('\n') === said) return;
  said = to.join('\n');
  saying = ipc.invoke('remote.replying', { to }).catch(() => {});
}

/** Follows the session, of another machine, until the returned function is called. */
export function followToReply(id: AppSessionId): () => void {
  if (!isRemoteLaneA(id) && !isRemoteLaneB(id)) return () => {};
  hold(id, 1);
  follow();
  let over = false;
  return () => {
    if (over) return;
    over = true;
    if (hold(id, -1) === 0) follow();
  };
}

/** Whether what the session takes is known here now: `remote.session` has said since it was last followed. */
const known = (state: ReturnType<typeof remoteLaneBStateOf>): boolean => state !== null && state.stream !== 'opening' && state.stream !== 'ended';
const heard = (bridge: LaneAState['bridge'] | undefined): boolean => bridge !== undefined && bridge !== 'starting';
// A reopened terminal can report a live bridge just before it vouches for the view. Wait for that
// same launch to finish catching up, not for an offline machine, a replacement or a refused command.
const terminalOf = (id: AppSessionId) => useLaneA.getState().states.get(id);

/** Once it is known how the session stands: null; else, in words, that its machine did not say. */
async function reached(id: AppSessionId, settled: () => boolean, until: number): Promise<string | null> {
  if (!isRemoteLaneA(id) && !isRemoteLaneB(id)) return null;
  if (isRemoteLaneB(id)) await Promise.race([saying, new Promise((resolve) => setTimeout(resolve, REACH_MS))]);
  if (performance.now() < until && settled()) return null;
  return new Promise((resolve) => {
    const end = (words: string | null) => {
      clearTimeout(timer);
      for (const off of offs) off();
      resolve(words);
    };
    const look = () => settled() && end(null);
    const timer = setTimeout(() => end(STATUS.notReached(remoteMachineName(id))), Math.max(0, until - performance.now()));
    const offs = [useRemoteLaneB.subscribe(look), useSessions.subscribe(look), useLaneA.subscribe(look), useAttention.subscribe(look)];
  });
}

/** The reply, sent as any message is once the session is followed, if the person who wrote it is still who is here (`theirs`). */
export async function sendReplyTo(id: AppSessionId, words: string, theirs: () => boolean = () => true): Promise<HumanPromptResult> {
  const done = followToReply(id);
  try {
    const until = performance.now() + REACH_MS;
    // UX wave U1c: the one-writer rule (shared/engine/grant.ts `neutraliseGrant`).
    const text = neutraliseGrant(words);
    if (isRemoteLaneA(id)) {
      const pressedAt = Date.now();
      const plain = plainWaitedText(words);
      let launch: string | null = null;
      const question = () => terminalOf(id)?.pending.some((p) => p.tool === 'AskUserQuestion') ||
        selectPendingOf(useAttention.getState(), id).some((item) => item.kind === 'question');
      const eligible = () => theirs() && isRemoteLaneA(id) && accessGone(id) === null && !question()
        && (launch === null || terminalOf(id)?.launch === launch);
      const settled = () => {
        const state = terminalOf(id);
        launch ??= state?.launch ?? null; // even a starting bridge or one already live, before intent.begin
        if (!eligible()) return true;
        if (!state || !heard(state.bridge)) return false;
        return !plain || !launch || state.link?.reason !== catchingUpWords(remoteMachineName(id));
      };
      // The field can close and its line can take the words before B answers. A press holds its
      // own watch through laneA.send: the last unwatch would make main forget the live session.
      const following = { ready: reached(id, settled, until), done: followToReply(id) };
      const current = () => Date.now() - pressedAt < REACH_MS && performance.now() < until && eligible()
        && terminalOf(id)?.launch === launch;
      return await sendToSession(id, text, { origin: 'reply', following, current });
    }
    const why = await reached(id, () => accessGone(id) !== null || (known(remoteLaneBStateOf(id)) && useSessions.getState().records.has(id)), until);
    if (why !== null || !theirs()) return { disposition: 'refused', started: false, reason: why ?? STATUS.notSent };
    return await sendToSession(id, text, { origin: 'reply' });
  } finally {
    done();
  }
}

/** Whether a field for a reply is open though nothing here says yet what the session takes. */
export function useOpenToReply(id: AppSessionId): boolean {
  const lane = useIsRemoteLaneB(id);
  const state = useRemoteLaneBState(id);
  const terminal = useRemoteLaneA(id);
  const bridge = useLaneA((s) => s.states.get(id)?.bridge);
  const gone = useAccessGone(id) !== null;
  return !gone && ((lane && !known(state)) || (terminal && !heard(bridge)));
}

/** What a reply's form does as the keyboard comes and goes; from its field to its Send it hasn't gone. */
export function useFollowWhileTyping(id: AppSessionId): { onFocus(): void; onBlur(event: FocusEvent): void } {
  const release = useRef<(() => void) | null>(null);
  const end = () => {
    release.current?.();
    release.current = null;
  };
  useEffect(() => end, [id]);
  return { onFocus: () => (release.current ??= followToReply(id)), onBlur: (event) => void (event.currentTarget.contains(event.relatedTarget) || end()) };
}
