// The card column (UX wave U8b; UC-9 and its execution document, Interfaces §D). The shell owns its placement. A
// scrolling list holds the waiting requests' card (U1b's slot) first, while a request of the session waits, and the
// blocked calls' card under it, while a call auto mode blocked waits for a grant (board ticket 703), and its
// other open tasks for the person under both, while it has some (./SessionTasks.tsx); then the three
// cards a record feeds, each folded as `cards.open` says, or for a session with no record (another machine's that runs
// outside MAWS, only listed) its listing's one card in their place; then the two cards for running work (M8), each drawn only
// while something runs; under the list, outside it, the foot (U4b's slot). The two come and go last, so their coming
// and going moves no other card. The column watches the session's task graph while it is drawn.
import { useEffect, type FunctionComponent } from 'react';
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
import { checkoutKey, machineFor } from '../../ipc/machine';
import { useHeldRecord } from '../../lane-a/terminal-records';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useGit } from '../../stores/git';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { useTaskGraph } from '../../tools/agents/store';
import { BackgroundTasksCard } from './BackgroundWork';
import { CardBoundary } from './CardBoundary';
import { Connectors } from './Connectors';
import { Context } from './Context';
import { Environment } from './Environment';
import type { CardFold } from './FloatingCard';
import { ListedSessionCard } from './ListedSessionCard';
import { SessionTasksCard } from './SessionTasks';
import { SubagentsCard } from './Subagents';

export interface SummaryProps {
  appSessionId: AppSessionId | null;
}

// Existing host API, also named for the shell's floating placement. No position or full-height reservation: it fits a
// narrow viewport and scrolls within the height the caller gives it. A session the column cannot speak of draws nothing.
export const FloatingSummary: FunctionComponent<SummaryProps> = ({ appSessionId }) => {
  const record = useHeldRecord(appSessionId);
  const known = useSessions((s) => cardsSpeakOf(s, appSessionId));
  if (!appSessionId || !known) return null;
  return <SessionCards key={appSessionId} appSessionId={appSessionId} record={record} />;
};

export const Summary = FloatingSummary;

function SessionCards({ appSessionId, record }: { appSessionId: AppSessionId; record: SessionRecord | null }) {
  const Waiting = useSlot('sessionCardWaiting');
  const Foot = useSlot('sessionCardFoot');
  // UC-1: the one predicate of a request that waits (U1b may replace this line with the selector it supplies).
  const waiting = useAttention((s) => selectPendingOf(s, appSessionId).some(waitsOnAnswer));
  useEffect(() => useTaskGraph.getState().watch(appSessionId), [appSessionId]); // M8 decision 1: a listed session's too
  return (
    <div className="flex h-full w-70 max-w-full min-h-0 flex-col">
      <div aria-label="Session cards" className="flex min-h-0 flex-col gap-1.5 overflow-y-auto p-1">
        {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
        {waiting && <CardBoundary name="Waiting requests"><Waiting appSessionId={appSessionId} /></CardBoundary>}
        <CardBoundary name="Blocked calls"><BlockedCard appSessionId={appSessionId} /></CardBoundary>
        <CardBoundary name="Tasks for you"><SessionTasksCard appSessionId={appSessionId} /></CardBoundary>
        {record ? <RecordCards appSessionId={appSessionId} record={record} /> : <CardBoundary name="Session"><ListedSessionCard appSessionId={appSessionId} /></CardBoundary>}
        <CardBoundary name="Agents"><SubagentsCard appSessionId={appSessionId} /></CardBoundary>
        <CardBoundary name="Background"><BackgroundTasksCard appSessionId={appSessionId} /></CardBoundary>
      </div>
      {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
      <CardBoundary name="Foot"><Foot appSessionId={appSessionId} /></CardBoundary>
    </div>
  );
}

// UX wave U8c-2 (§H): the selector's answer once; every card's folder is the working folder, and Environment draws the
// agent's folder and where the session was launched beside it.
function RecordCards({ appSessionId, record }: { appSessionId: AppSessionId; record: SessionRecord }) {
  const folder = workingFolder(record);
  const gone = useGone(record);
  const directory = folder.path; // watched when it is gone too: git's answer there is how it is known to be back
  const machine = machineFor(appSessionId);
  // P5 O7 M4: made from the session. perf-under-load M7 (board 951): held while the cards are shown, the change line read
  // once when they are shown again
  useHoldsWhileShown(directory === '' ? [] : [`${checkoutKey(machine, directory)}\n${appSessionId}`], () => useGit.getState().watch(machine, directory, appSessionId, 'cards'));
  const open = useLayout((s) => s.cardsOpen);
  const fold = (card: CardId): CardFold => ({ open: open.includes(card), onToggle: () => useLayout.getState().setCardOpen(card, !open.includes(card)) });
  return (
    <>
      <CardBoundary name="Environment"><Environment appSessionId={appSessionId} record={record} folder={folder} gone={gone} fold={fold('environment')} /></CardBoundary>
      <CardBoundary name="Context"><Context appSessionId={appSessionId} directory={directory} fold={fold('context')} /></CardBoundary>
      <CardBoundary name="Connectors"><Connectors appSessionId={appSessionId} fold={fold('connectors')} /></CardBoundary>
    </>
  );
}
