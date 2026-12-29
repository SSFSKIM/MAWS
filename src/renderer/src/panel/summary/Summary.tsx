// The cards of a session (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md; UX wave U8b's placement, which the shell
// owns): one scrolling list, outcome first. Now; what waits on the person (their requests, U1b's slot; calls auto mode
// blocked, board ticket 703; tasks, ./SessionTasks.tsx); its agents; what it made; its pull requests; what runs in the
// background; then the quiet lines, Environment and Context, folded as `cards.open` says; and last what speaks only when
// something is wrong. A card with nothing in it draws nothing. Under the list, outside it, the foot (U4b's slot). The same
// list stands in the column and over a tab (../CardsLine.tsx), and in a session with no record here (another machine's
// that runs outside MAWS) with what its listing gives. What the cards read is held only while they are on screen.
import type { FunctionComponent } from 'react';
import { waitsOnAnswer } from '@shared/attention/kinds';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { CardId } from '@shared/ipc/schema/layout';
import { workingFolder } from '@shared/sessions/working-folder';
import { useGone } from '../../sessions/gone-folder';
import { useHoldsWhileShown } from '../../app/shown';
import { useSlot } from '../../app/slots';
import { BlockedCard } from '../../blocked-call/BlockedCard'; // board ticket 703
import { cardsSpeakOf } from '../../app/shell-view';
import { useIsSavedShown } from '../../lane-b/saved-copy'; // RW5
import { checkoutKey, machineFor } from '../../ipc/machine';
import { useHeldRecord } from '../../lane-a/terminal-records';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useGit } from '../../stores/git';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { useTaskGraph } from '../../tools/agents/store';
import { AgentsCard } from './Agents';
import { BackgroundCard } from './BackgroundWork';
import { CardBoundary } from './CardBoundary';
import { Context } from './Context';
import { Environment } from './Environment';
import type { CardFold } from './FloatingCard';
import { ListedSessionCard } from './ListedSessionCard';
import { MadeCard } from './Made';
import { NowCard } from './Now';
import { PullsCard } from './Pulls';
import { SessionTasksCard } from './SessionTasks';
import { ConnectorCard, LimitCards } from './Trouble';

export interface SummaryProps {
  appSessionId: AppSessionId | null;
}

// Existing host API, also named for the shell's floating placement. No position or full-height reservation: it fits a
// narrow viewport and scrolls within the height the caller gives it. A session the column cannot speak of draws nothing.
export const FloatingSummary: FunctionComponent<SummaryProps> = ({ appSessionId }) => {
  const saved = useIsSavedShown(appSessionId);
  const known = useSessions((s) => cardsSpeakOf(s, appSessionId, saved));
  if (!appSessionId || !known) return null;
  return <SessionCards key={appSessionId} appSessionId={appSessionId} />;
};

export const Summary = FloatingSummary;

function SessionCards({ appSessionId }: { appSessionId: AppSessionId }) {
  const record = useHeldRecord(appSessionId);
  const Waiting = useSlot('sessionCardWaiting');
  const Foot = useSlot('sessionCardFoot');
  // UC-1: the one predicate of a request that waits (U1b may replace this line with the selector it supplies).
  const waiting = useAttention((s) => selectPendingOf(s, appSessionId).some(waitsOnAnswer));
  useHoldsWhileShown([appSessionId], (key) => useTaskGraph.getState().watch(key as AppSessionId)); // M8 decision 1: a listed session's too
  const open = useLayout((s) => s.cardsOpen);
  const fold = (card: CardId): CardFold => ({ open: open.includes(card), onToggle: () => useLayout.getState().setCardOpen(card, !open.includes(card)) });
  return (
    <div className="flex h-full w-full min-w-0 min-h-0 flex-col">
      <div aria-label="Session cards" role="group" className="flex min-h-0 flex-col gap-1 overflow-y-auto p-1">
        <CardBoundary name="Now"><NowCard appSessionId={appSessionId} /></CardBoundary>
        {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
        {waiting && <CardBoundary name="Waiting requests"><Waiting appSessionId={appSessionId} /></CardBoundary>}
        <CardBoundary name="Blocked calls"><BlockedCard appSessionId={appSessionId} /></CardBoundary>
        <CardBoundary name="Tasks for you"><SessionTasksCard appSessionId={appSessionId} /></CardBoundary>
        <CardBoundary name="Agents"><AgentsCard appSessionId={appSessionId} /></CardBoundary>
        <CardBoundary name="Made"><MadeCard appSessionId={appSessionId} /></CardBoundary>
        {record !== null && <CardBoundary name="Pull requests"><PullsCard appSessionId={appSessionId} /></CardBoundary>}
        <CardBoundary name="Background"><BackgroundCard appSessionId={appSessionId} /></CardBoundary>
        {record !== null ? <RecordCards appSessionId={appSessionId} record={record} fold={fold} /> : <CardBoundary name="Environment"><ListedSessionCard appSessionId={appSessionId} fold={fold('environment')} /></CardBoundary>}
      </div>
      {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
      <CardBoundary name="Foot"><Foot appSessionId={appSessionId} /></CardBoundary>
    </div>
  );
}

// UX wave U8c-2 (§H): the selector's answer once; every card's folder is the working folder, and Environment draws the
// agent's folder and where the session was launched beside it.
function RecordCards({ appSessionId, record, fold }: { appSessionId: AppSessionId; record: SessionRecord; fold: (card: CardId) => CardFold }) {
  const folder = workingFolder(record);
  const gone = useGone(record);
  const directory = folder.path; // watched when it is gone too: git's answer there is how it is known to be back
  const machine = machineFor(appSessionId);
  // P5 O7 M4: made from the session. perf-under-load M7 (board 951): held while the cards are shown, the change line read
  // once when they are shown again
  useHoldsWhileShown(directory === '' ? [] : [`${checkoutKey(machine, directory)}\n${appSessionId}`], () => useGit.getState().watch(machine, directory, appSessionId, 'cards'));
  return (
    <>
      <CardBoundary name="Environment"><Environment appSessionId={appSessionId} record={record} folder={folder} gone={gone} fold={fold('environment')} /></CardBoundary>
      <CardBoundary name="Context"><Context appSessionId={appSessionId} directory={directory} fold={fold('context')} /></CardBoundary>
      <CardBoundary name="Usage limits"><LimitCards record={record} /></CardBoundary>
      <CardBoundary name="Connectors"><ConnectorCard appSessionId={appSessionId} /></CardBoundary>
    </>
  );
}
