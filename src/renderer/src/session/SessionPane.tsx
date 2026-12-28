// A session tab's content (§5.4; C10's ask of C5). A session with a record reads as the transcript slot over the
// composer zone: the composer slot, and nothing under it (W2: §5.5 as amended 2026-10-01, the status line is gone). UX
// wave U1b: a waiting request is drawn in the session's transcript (its call's row, or the transcript's end), never in
// the composer zone. A session with no controls port (P5 O9 M4: a foreign-live one, held by a terminal or a background
// job) gets the holder notice in place of the composer (D-12); P5 O9 M5: a foreign-live session whose sminos bridge is
// live gets lane A's port, so the composer, and the notice only while it has none, with the reason its bridge gave when
// one answered but can't be driven. A session with no record yet is unstarted: the `newSession` slot
// (C10's heading and setup) with the composer frame centred beneath it and nothing else; it swaps to the ordinary pane
// when the record arrives. Only a session known to be unstarted gets it: one with neither a record nor a setup intent (a
// restored tab whose machine's sessions are not read yet) shows a quiet wait and no composer, which would invite typing
// into what looks like an empty new chat. In both placements the composer sits in the column the transcript's rows use
// (`.thread-column`, W2: §5.4 as amended 2026-10-01, Codex's shared class), so the frame is exactly the transcript's
// width. P5 O9 M9: another machine's terminal session (a listed lane A row) has no record and reads as started: its
// transcript from its machine's plane, its composer driven through the lane A port.
// P5 O7 M2: another machine's lane B session is started once main has read its record there (main emits it as
// `session.changed`, so the pane is a record's like a local one's); until then it reads "Opening on <machine>…", and
// "<machine> can't place this session" (or whatever reason main says) with Try again once main gave up. The pane's mount
// is its announcement to main (lane-b/remote-connect.ts), so a reloaded page or a second window gets the session again.
// Board 525: another member's session on either lane whose read its machine refused at the member's grade (Can message)
// reads as what the member can do there and whom to ask for View, with no transcript and no composer; a pane opening the
// session asks afresh (sessions/share/reader-connect.ts).
// UX wave U1b (M5; acceptance 10): the compact composer of a closed floating card, which shows no transcript, has one
// line above it while requests of the session wait, "Waiting for you N" (the word cut, N113); its click opens the card and goes to the oldest
// of them. The composer's own toolbar is not touched (the architect's ruling A4).
// Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9): a sminos thread Peers showed reads "Ended" in
// its composer's place once known ended, and, with no process running it, says above the composer that a send restarts it
// in MAWS (sessions/thread-standing.ts).
import { useRef, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { SurfaceViewportProvider } from '../engine-surface/viewport';
import { LookBackdrop } from '../look/LookBackdrop'; // mod client repair, U6
import { LookLine } from '../look/LookLine';
import { useSlot } from '../app/slots';
import { useLaneAState } from '../stores/lane-a'; // P5 O9 M5
import { useSessions } from '../stores/sessions';
import { useRemoteLaneA } from '../lane-a/remote-session'; // P5 O9 M9
import { useTerminalRecordOpening } from '../lane-a/terminal-records';
import { retryRemoteSession, useRemotePaneOpening } from '../lane-b/remote-connect'; // P5 O7 M2
import { useIsRemoteLaneB, useRemoteLaneBState } from '../lane-b/remote-session'; // P5 O7 M2
import { useMachineMark } from '../app/machine-mark'; // P5 O7 M2
import { useSetup } from '../sessions/store';
import { QuietSpinner } from '../ui/spinner';
import { LOADING_SESSION } from './copy';
import { IntentLines, LinesUnder } from '../intents/IntentLines';
import { HolderNotice } from './HolderNotice';
import { useSessionControls } from './controls/controls-for'; // P5 O9 M4
import { SessionTabNotes } from '../sessions/SessionDialogs'; // C10
import { ViewSwitch } from '../owner/view/Switch'; // UX wave U2b
import { READ_REFUSED } from '@shared/org/reader'; // board 525
import { READER } from '../sessions/share/copy'; // board 525
import { useCantRead, useWhomToAsk } from '../sessions/share/reader'; // board 525
import { useReaderPane } from '../sessions/share/reader-connect'; // board 525
import { ComputerUseStrip } from '../computer-use/Strip'; // UX wave U12a
import { BtwCard } from '../side/BtwCard'; // UX wave U4a
import { BesidePrompt } from '../composer/frame/BesidePrompt'; // the mod client repair's U4
import { selectWaitingRequests, useAttention } from '../stores/attention'; // UX wave U1b
import { isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3: the waiting line names its tasks
import { showWaiting, waitingBoardTask } from '../request-card/show-waiting'; // UX wave U1b; the Task Board's B3: waitingBoardTask
import { openCard } from '../shell/floating'; // UX wave U1b
import { WAITING } from '../request-card/copy'; // the word cut, N113
import { Tip } from '../ui/tip'; // the word cut, N113
import { STANDING_COPY, useTabStanding } from '../sessions/thread-standing'; // Peers M3
import { useAccessGone } from '../lane-b/access'; // RW4
import { LinkMiddleWords } from '../lane-b/link-status'; // RW4

type PaneIndex = 0 | 1;

// The column the composer, and what docks with it, sit in: the transcript's (W2).
export function ComposerColumn({ children }: { children: ReactNode }) {
  return <div className="thread-column flex flex-col gap-3">{children}</div>;
}

interface SessionPaneProps {
  appSessionId: AppSessionId;
  paneIndex: PaneIndex;
  compact?: boolean;
}

/** The session's pane, wherever it is drawn (a tab, the floating card, the bar, a side chat); RW4: why there is none, once access to it was taken away. */
export function SessionPane(props: SessionPaneProps) {
  const gone = useAccessGone(props.appSessionId);
  return gone === null ? <OpenPane {...props} /> : <LinkMiddleWords phase="removed" words={gone} />;
}

function OpenPane({ appSessionId, paneIndex, compact = false }: SessionPaneProps) {
  const record = useSessions((s) => s.records.get(appSessionId));
  const remote = useRemoteLaneA(appSessionId); // P5 O9 M9
  const remoteB = useIsRemoteLaneB(appSessionId); // P5 O7 M2
  useRemotePaneOpening(appSessionId); // P5 O7 M2
  useReaderPane(appSessionId); // board 525
  const cantRead = useCantRead(appSessionId); // board 525
  useTerminalRecordOpening(appSessionId, remote && !record && !cantRead); // 2026-12-23: the right sidebar's record of it
  const envelope = useRef<HTMLDivElement>(null);
  // Mod client repair, U6: a mod's scene lies under the pane's content, inside the pane's own layer; whose look it is, under it
  return <div ref={envelope} data-conversation={appSessionId} className="relative flex h-full min-h-0 min-w-0 flex-col has-[>[data-look-backdrop]]:isolate"><LookBackdrop appSessionId={appSessionId} /><div className="min-h-0 flex-1"><SurfaceViewportProvider element={envelope}>
    {cantRead ? <LinesUnder appSessionId={appSessionId}><CantReadPane appSessionId={appSessionId} /></LinesUnder> : record || remote ? <StartedPane appSessionId={appSessionId} record={record ?? null} paneIndex={paneIndex} compact={compact} /> : remoteB ? <LinesUnder appSessionId={appSessionId}><OpeningRemotePane appSessionId={appSessionId} /></LinesUnder> : <UnstartedPane appSessionId={appSessionId} paneIndex={paneIndex} compact={compact} />}
  </SurfaceViewportProvider></div><LookLine appSessionId={appSessionId} /></div>;
}

// P5 O7 M2: another machine's lane B session whose record main hasn't read there yet, or couldn't: main's reason (opening,
// can't place, the device refused, the link closed), with Try again once it gave up, unless the machine removed this device.
function OpeningRemotePane({ appSessionId }: { appSessionId: AppSessionId }) {
  const state = useRemoteLaneBState(appSessionId);
  const machine = useMachineMark(appSessionId).name;
  const ended = state?.stream === 'ended';
  const retry = ended && state.link.refusal === null;
  // board 525: main's refused read on a session the member owns is the machine not placing it yet (one word for both)
  const reason = state?.reason === READ_REFUSED ? (ended ? `${machine} can’t place this session` : null) : (state?.reason ?? null);
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div role="status" className="flex flex-col items-center gap-3 text-ui text-fg-muted">
        <p className="m-0">{reason ?? `Opening on ${machine}…`}</p>
        {retry && (
          <button type="button" onClick={() => retryRemoteSession()} className="rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

// Board 525: another member's session the member can't read (its machine refused the read at their grade).
function CantReadPane({ appSessionId }: { appSessionId: AppSessionId }) {
  const whom = useWhomToAsk(appSessionId);
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div role="status" aria-label="Your access" className="flex max-w-md flex-col items-center gap-1 text-center text-ui text-fg-muted">
        <p className="m-0 text-fg">{READER.cantRead}</p>
        <p className="m-0">{READER.askForView(whom)}</p>
      </div>
    </div>
  );
}

// Whether a session with no record is one that has not started: it was created in this window, has a setup intent, or
// this window sent its start (whose intent may go before its record arrives).
function useKnownUnstarted(appSessionId: AppSessionId): boolean {
  const openedHere = useSessions((s) => s.unstarted.has(appSessionId));
  const setUp = useSetup((s) => s.intents.has(appSessionId) || s.followed.has(appSessionId));
  return openedHere || setUp;
}

function UnstartedPane({ appSessionId, paneIndex, compact }: { appSessionId: AppSessionId; paneIndex: PaneIndex; compact: boolean }) {
  const NewSession = useSlot('newSession');
  const Composer = useSlot('composer');
  const unstarted = useKnownUnstarted(appSessionId);
  return (
    <div className={`flex h-full flex-col justify-center-safe overflow-auto ${compact ? "py-2" : "py-6"}`}>
      <ComposerColumn>
        {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
        {!compact && <NewSession appSessionId={appSessionId} /> /* also while unknown: it closes the tab of a session that turns out gone */}
        {unstarted ? (
          // eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render
          <Composer appSessionId={appSessionId} paneIndex={paneIndex} />
        ) : (
          <>
            <div role="status" aria-label={LOADING_SESSION} data-session-loading className="flex justify-center">
              <QuietSpinner label={LOADING_SESSION} />
            </div>
            <IntentLines appSessionId={appSessionId} boxless />
          </>
        )}
      </ComposerColumn>
    </div>
  );
}

function StartedPane({ appSessionId: id, record, paneIndex, compact }: { appSessionId: AppSessionId; record: SessionRecord | null; paneIndex: PaneIndex; compact: boolean }) {
  const Transcript = useSlot('transcript');
  const Composer = useSlot('composer');
  const holder = record?.holder ?? null;
  const readOnly = useSessionControls(id) === null; // P5 O9 M4: no port drives the session
  const bridgeReason = useLaneAState(id)?.reason ?? null; // P5 O9 M5: a bridge that answered but can't be driven
  const noticed = readOnly && holder !== null && (holder.kind === 'terminal' || holder.kind === 'background_job'); // the holder notice stands in the composer's place
  // Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9, R9): a sminos thread Peers showed. Ended, it
  // draws "Ended" where its composer was; with no process running it, the composer says first that a send restarts it in
  // MAWS, which runs it from then on (the tab's deliberate hand-off)
  const thread = useTabStanding(id);

  return (
    <div className="relative flex h-full flex-col">
      {!compact && <ComputerUseStrip appSessionId={id} /> /* UX wave U12a: no height, its line over the transcript's top edge */}
      {/* UX wave U4a (M7): a positioned box around the transcript's scroller, so the session's `/btw` card is a layer of the
          pane over the transcript's bottom right corner and not of the scroller. UX wave U1b (the branch review's rule of
          2026-11-15 UTC): inside the floating card (`[data-pane="card"]`), while the session has a request waiting that
          its transcript draws, in its call's row or at its end (both carry `[data-request-waiting]`), the box keeps
          200 px, so the request's form is not clipped by the transcript's scroller at the card's minimum size; the card's
          body then scrolls between it and the composer. A main pane, a card with no request waiting and the compact pane
          (which draws no transcript) lay out as before. */}
      {!compact && <div className="relative flex min-h-0 flex-1 flex-col in-data-[pane=card]:has-[[data-request-waiting]]:min-h-50">
        <div className="scroll-gutter-scope min-h-0 flex-1 overflow-auto">
          {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
          <Transcript appSessionId={id} agentId={null} paneIndex={paneIndex} waiting={noticed ? undefined : 'stacked'} /* UX wave U4a: the composer's stack draws a waiting message */ />
        </div>
        <BtwCard appSessionId={id} />
      </div>}
      <div className={`shrink-0 ${compact ? "py-2" : "scroll-gutter-under pt-4 pb-4"}`}>
        <ComposerColumn>
          {compact && <WaitingLine appSessionId={id} /* UX wave U1b: no transcript here, so the count above the composer */ />}
          {compact && <BtwCard appSessionId={id} placement="flow" /* UX wave U4a: no transcript here, so directly above the frame */ />}
          {/* C10 start: an interrupted delete's Finish deleting or Keep, and the card a resume waits on */}
          <SessionTabNotes appSessionId={id} />
          {/* C10 end */}
          {noticed ? (
            // C10: the notice carries the session's id for its actions; UX wave U2b: the view's switch stands above it,
            // as it stands above the composer's prompt, since nothing mounted in the composer is drawn here
            <>
              <ViewSwitch appSessionId={id} />
              <IntentLines appSessionId={id} boxless /* RW6: as above the composer */ />
              <HolderNotice appSessionId={id} holder={holder} reason={bridgeReason} />
            </>
          ) : thread === 'ended' ? (
            <>
              <IntentLines appSessionId={id} boxless resend={null} />
              <p role="status" data-thread-standing="ended" className="m-0 py-2 text-center text-ui text-fg-muted">
                {STANDING_COPY.ended}
              </p>
            </>
          ) : (
            <>
              {thread === 'stopped' && (
                <p role="status" data-thread-standing="stopped" className="m-0 px-2 text-ui-sm text-fg-muted">
                  {STANDING_COPY.stopped}
                </p>
              )}
              {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
              <Composer appSessionId={id} paneIndex={paneIndex} />
            </>
          )}
        </ComposerColumn>
      </div>
      {!compact && !noticed && thread !== 'ended' && <BesidePrompt appSessionId={id} /> /* the mod client repair's U4: a layer over the pane, whose place it reads off the footer before it */}
    </div>
  );
}

// UX wave U1b (M5): how many requests of the session wait, as one line above the compact composer; the card opens on a
// click, and the oldest of them is shown in its transcript once that mounts, its row taking the keyboard (the card's
// composer is not handed it). The word cut (N113): "Waiting for you 2", the count bare and named by what it counts, that
// meaning also the line's tooltip (and not its description: the name already says it, so the open tooltip is not
// handed to the button as one). The line stays a worded button and is the count's one focusable owner, since a bare
// count that takes focus itself (`ui/count.tsx`) cannot sit inside a button.
function WaitingLine({ appSessionId }: { appSessionId: AppSessionId }) {
  const waiting = useAttention((s) => selectWaitingRequests(s, appSessionId).length);
  const tasks = useAttention((s) => selectWaitingRequests(s, appSessionId).filter((item) => isBoardItem(item.id)).length); // the Task Board's B3
  if (waiting === 0) return null;
  const go = () => {
    // the Task Board's B3 (Q12): this machine's task, oldest, opens the board at it, and no chat
    if (waitingBoardTask(appSessionId, null) === null) openCard(false);
    showWaiting(appSessionId, null);
  };
  const meaning = WAITING.countName(waiting, tasks);
  return (
    <Tip content={meaning}>
      <button type="button" aria-describedby={undefined} data-waiting-count={waiting} onClick={go} className="flex w-full min-w-0 items-center gap-1.5 rounded-sm px-2 py-1 text-left text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
        {WAITING.title}{' '}
        <span role="img" aria-label={meaning} className="text-fg-muted tabular-nums">
          {waiting}
        </span>
      </button>
    </Tip>
  );
}
