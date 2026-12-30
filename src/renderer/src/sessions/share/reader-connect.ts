// When what this page learnt of the member's reach on another member's session is asked afresh (board 525; ./reader.ts):
// - the session's listing moves (its revision or policy revision) or another member signs in: what was learnt of it is
//   forgotten, and a lane B session main ended as `READ_REFUSED` is opened again (`retryRemoteSession`);
// - a pane opens the session again (its first holder): the same, for that session.
// - another member signs in: the prompts this app sent are forgotten with it (they were the previous member's), and what the
//   previous member wrote for a session of another machine and never sent (RW4; the same member's stays for their return).
// - each record main says of another machine's session notes it served for the reader now (`served-for.ts`).
// Nothing polls. Also the member's own prompts to such a session that entered lane A by a delivery main followed (a send
// whose fate `laneA.send` could not name in time), kept as theirs; and a send the host queued, kept as theirs when its
// queue entry is submitted and has its message uuid.
import { useEffect } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../../ipc/client';
import { READ_REFUSED } from '@shared/org/reader';
import { forgetUnsent } from '../../lane-b/access-forget';
import { retryRemoteSession } from '../../lane-b/remote-connect';
import { remoteLaneBStateOf, useRemoteLaneB } from '../../lane-b/remote-session';
import { useHubAccess } from '../../stores/hub-access';
import { useLayout } from '../../stores/layout';
import { chatVisible, setChatReader } from '../chat-member';
import { closeDialog, useDialogs } from '../dialogs';
import { dropTarget, restoreHeldAttempts, useRemoteSpawn } from '../spawn-target';
import { useSetup } from '../store';
import { useLaneA } from '../../stores/lane-a';
import { useQueueStore } from '../../stores/queue';
import { useSessions, type ListedSession } from '../../stores/sessions';
import { connectServedRecords } from './served-for';
import { forgetOwnPrompts, forgetReaderGrade, learntStands, noteOwnPrompt, othersRow, useReader } from './reader';

const refusedRead = (appSessionId: AppSessionId): boolean => {
  const state = remoteLaneBStateOf(appSessionId);
  return state?.reason === READ_REFUSED && state.stream === 'ended';
};
const moved = (now: ListedSession | undefined, before: ListedSession | undefined) => now?.revision !== before?.revision || now?.policyRev !== before?.policyRev;

export function connectReaderGrades(retry: () => void = retryRemoteSession): () => void {
  // org.rows alone names a member, not which org or device. A changing account can reach the two
  // lists in either order. Until both agree, no previous member's New chat is part of this window.
  let writer = useSessions.getState().member;
  let account: string | null | undefined;
  const lastWriter = 'maws.chat.lastWriter';
  let lastAccount = localStorage.getItem(lastWriter);
  const visible = (tab: AppSessionId) => {
    const setup = useSetup.getState();
    // A failed first read is not proof that an unknown local tab was a local chat. Keep its space until the next read.
    if (!setup.loaded && !setup.intents.has(tab) && isAddress(tab) && machineOf(tab) === ipc.localMachine && !useSessions.getState().records.has(tab)) return false;
    return chatVisible(tab) && !setup.withheld.has(tab);
  };
  const project = () => useLayout.getState().showChats(visible);
  let changing = false;
  const offSetup = useSetup.subscribe((s, before) => {
    if (s.removed !== before.removed) {
      for (const id of before.withheld.keys()) if (s.removed.has(id)) useLayout.getState().dropSession(id);
    }
    if (changing) return; // reveal only once the chat's target, not this Mac, is in place
    if (s.loaded !== before.loaded || (s.withheld !== before.withheld && (s.withheld.size > 0 || before.withheld.size > 0))) project();
  });
  const read = () => {
    const hub = useHubAccess.getState();
    // Sign-out removes access, not this Mac's drafts. The stored registration still names whose they are;
    // compare it to the last confirmed account so a fresh signed-out profile cannot take unmarked chats.
    const signedOut = hub.standing === 'signed-out' && hub.account === lastAccount;
    const next = (hub.member !== null || signedOut) && hub.member === useSessions.getState().member ? hub.account : null;
    if (next === account) return;
    if (account != null && useDialogs.getState().open?.kind === 'remoteSetup') closeDialog(); // the card names that member’s folder
    if (next !== null) {
      if (lastAccount !== null && lastAccount !== next && (writer === null || writer === hub.member)) forgetUnsent(); // launched signed out, or same member id on another org or device
      if (lastAccount !== next) localStorage.setItem(lastWriter, next);
      lastAccount = next;
    }
    account = next;
    setChatReader(next);
    changing = true;
    restoreHeldAttempts();
    useSetup.getState().changeReader();
    changing = false;
    project();
    for (const tab of useRemoteSpawn.getState().chosen.keys()) if (!chatVisible(tab, true)) dropTarget(tab);
  };
  const offHub = useHubAccess.subscribe(read);
  read();
  const offSessions = useSessions.subscribe((s, before) => {
    if (s.member !== before.member) read();
    if (s.member !== null && s.member !== writer) {
      if (writer !== null) forgetUnsent();
      writer = s.member;
    }
    if (s.listed === before.listed && s.member === before.member) return;
    if (s.member !== before.member) forgetOwnPrompts(); // what this app sent was the previous member's
    for (const [appSessionId, learnt] of useReader.getState().learnt) if (!learntStands(learnt, othersRow(s.listed, appSessionId), s.member)) forgetReaderGrade(appSessionId);
    const again = [...useRemoteLaneB.getState().states.keys()].some((id) => refusedRead(id) && (s.member !== before.member || moved(s.listed.get(id), before.listed.get(id))));
    if (again) retry();
  });
  const offLaneA = useLaneA.subscribe((s, before) => {
    if (s.states === before.states) return;
    for (const [appSessionId, state] of s.states) {
      if (state === before.states.get(appSessionId)) continue;
      for (const delivery of state.deliveries) if (delivery.state === 'entered') noteOwnPrompt(appSessionId, delivery.uuid);
    }
  });
  // a send the host queued: its entry gets its message uuid when it is submitted, and is then noted as the member's own
  const offQueue = useQueueStore.subscribe((s, before) => {
    if (s.bySession === before.bySession) return;
    for (const [appSessionId, queued] of useReader.getState().queued) {
      const queue = s.bySession.get(appSessionId);
      if (queue === undefined || queue === before.bySession.get(appSessionId)) continue;
      for (const entry of queue.entries) if (queued.has(entry.queueId)) noteOwnPrompt(appSessionId, entry.messageUuid);
    }
  });
  const offServed = connectServedRecords(); // Peers (scalpel-1#1): a record main read of another machine's session, for the reader now
  return () => {
    offHub();
    offSetup();
    offSessions();
    setChatReader(null);
    offLaneA();
    offQueue();
    offServed();
  };
}

const panes = new Map<AppSessionId, number>();

/** A pane showing the session: its first opening asks afresh what was learnt of it. */
export function useReaderPane(appSessionId: AppSessionId, retry: () => void = retryRemoteSession): void {
  useEffect(() => {
    const held = panes.get(appSessionId) ?? 0;
    if (held === 0) {
      forgetReaderGrade(appSessionId);
      if (refusedRead(appSessionId)) retry();
    }
    panes.set(appSessionId, held + 1);
    return () => {
      const left = (panes.get(appSessionId) ?? 1) - 1;
      if (left > 0) panes.set(appSessionId, left);
      else panes.delete(appSessionId);
    };
  }, [appSessionId, retry]);
}

// Tests: no pane holds any session.
export function resetReaderPanes(): void {
  panes.clear();
}
