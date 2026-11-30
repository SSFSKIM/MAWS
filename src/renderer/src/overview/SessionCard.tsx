// One Overview card (§5.2; residue *Overview card*): the title row (glyph, title, the project when the card sits in
// the Needs-you group, the branch, an unread dot), the activity line, the last answer on its own line, the pending
// request through the X4 slot (`placement: 'card'`), and its facts (context, cost since seen, running agents), which the
// word cut (W110) moved from a footer to the card's tooltip and description; an idle card has no activity line (W107). A
// click opens the session, a ⌘-click opens it in the split. A foreign-live card shows its holder and holds no control
// but itself (D-12); P5 O9 M6: unless MAWS drives it through its bridge (it has a controls port), when its request is
// answered from the card as any session's.
// P5 O7 M6 (M6c fix wave 1): another machine's session with no record (no tab was opened) waiting in Needs you is carded
// from what the page has, its listing and its item: the glyph, the title, its machine in the project's place, what it
// waits for and the item's summary; no branch, digest or footer. A click opens it through its lane's opener (M2's pane).
// The question sheet's C3 M4 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H; frame 5): where the
// request the card would mount is a sheet question, the session's sheet stands there instead, compact, once: a stopped
// session's too, since a sheet is answered without its process (an answer is queued). M4's review: it stays while the
// sheet holds something the person acted on (`selectSheetHeld`), once no question of it waits, so a queued answer and
// its Take back, or a note that another surface answered first, read where they were sent.
// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md N9, Q12; frame 6): each open
// blocking task of the session is one bordered line under its last line, with Open, which shows the board at the task
// (only where that board is this machine's: a listed session's card draws the lines too); the mark and "Task for you"
// are the glyph's, and the activity line's where the glyph is the task's. A task is no request the card mounts: the
// request is the oldest of the rest.
import { useEffect, type KeyboardEvent, type MouseEvent } from 'react';
import { Tip } from '../ui/tip';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { useSlot } from '../app/slots';
import { GlyphMark } from '../attention/GlyphMark';
import { waitingItem } from '../attention/derive';
import { glyphFor, listedGlyph } from '../attention/glyph'; // P5 O7 M6: listedGlyph
import { ipc } from '../ipc/client';
import { useSessionControls } from '../session/controls/controls-for'; // P5 O9 M6
import { branchLabel } from '../sessions/branch-label';
import { workingBranch } from '@shared/sessions/working-folder'; // UX wave U8c-2
import { selectPendingOf, useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions, type ListedSession } from '../stores/sessions'; // P5 O7 M6: ListedSession
import { cardActivity, cardFacts } from './derive';
import { ReleasedMark } from '../budget/ReleasedMark'; // C12
import { BUDGET } from '../budget/copy';
import { displayTitle, listedTitle } from '../sessions/title';
import { previewLine } from '@shared/owner/preview'; // P5 O7 M6
import { isActionable } from '@shared/attention/kinds'; // P5 O7 M6
import { useMachineMark } from '../app/machine-mark'; // P5 O7 M6
import { openListed } from '../sessions/remote-openers'; // P5 O7 M6
import { isSheetItem } from '@shared/attention/sheet-item'; // the question sheet's C3 M4
import { SheetInPlace } from '../tools/sheet/SheetInPlace';
import { selectSheetHeld, useSheets } from '../stores/sheet';
import { isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { waits } from '@shared/attention/kinds'; // the Task Board's B3 M3
import { useRegisteredActions } from '../transcript/view/registry'; // the Task Board's B3 M3
import { BoardLine } from '../attention/BoardLine'; // the Task Board's B3 M3

type PaneIndex = 0 | 1;

export interface SessionCardProps {
  appSessionId: AppSessionId;
  paneIndex: PaneIndex;
  showProject: boolean;
  stop: boolean; // the board's one tab stop
  onFocus(): void;
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
}

// A click that lands on a control inside the card (the request slot's buttons) belongs to that control.
const onControl = (event: MouseEvent<HTMLElement>) =>
  (event.target as HTMLElement).closest('button, a, input, textarea, select, [role="button"]') !== null && event.target !== event.currentTarget;

export function SessionCard({ appSessionId, paneIndex, showProject, stop, onFocus, onKeyDown }: SessionCardProps) {
  const record = useSessions((s) => s.records.get(appSessionId));
  const digest = useSessions((s) => s.digests.get(appSessionId) ?? null);
  const project = useSessions((s) => (record?.projectId ? (s.projects.get(record.projectId)?.name ?? null) : null));
  const pending = useAttention((s) => selectPendingOf(s, appSessionId));
  const controlled = useSessionControls(appSessionId) !== null; // P5 O9 M6: none for a session held elsewhere with no live bridge
  const listed = useSessions((s) => s.listed.get(appSessionId)); // P5 O7 M6: a session with no record carded by it; P5 O7 M10: a remote lane B record's state
  const held = useSheets((s) => selectSheetHeld(s, appSessionId)); // C3 M4's review
  const actions = useRegisteredActions(); // the Task Board's B3 M3: a task line's Open
  if (!record) return listed ? <ListedCard listed={listed} showProject={showProject} stop={stop} onFocus={onFocus} onKeyDown={onKeyDown} /> : null;

  const waiting = waitingItem(pending.filter((item) => !isBoardItem(item.id))); // the Task Board's B3 M3: a task is a line of its own
  const tasks = pending.filter((item) => isBoardItem(item.id) && waits(item));
  const asked = waiting?.tier === 1 && isSheetItem(waiting.oldest.id) ? waiting.oldest : null; // C3 M4: a sheet question first
  const request = controlled && waiting?.tier === 1 && asked === null ? waiting.oldest : null;
  const title = displayTitle(record);
  const branch = branchLabel(workingBranch(record)); // W9 (H2); UX wave U8c-2: the working folder's
  // board ticket 815: the released mark's when and why join the card's facts, which keyboard focus shows
  const facts = [...cardFacts(digest), ...(digest?.released ? [BUDGET.markTitle(digest.released)] : [])].join(' · ');
  const activity = cardActivity(record, digest, pending, listed);

  return (
    <Tip content={facts} description={facts}>
      <article
        aria-label={title}
        tabIndex={stop ? 0 : -1}
        data-card={appSessionId}
        onFocus={(event) => event.target === event.currentTarget && onFocus()}
        onKeyDown={onKeyDown}
        onClick={(event) => {
          if (onControl(event)) return;
          useLayout.getState().openSession(appSessionId, { split: event.metaKey });
        }}
        className="flex min-w-0 cursor-default flex-col gap-1.5 rounded-md border border-border bg-bg-raised p-3 outline-accent hover:border-border-strong focus-visible:outline-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <GlyphMark glyph={glyphFor(record, digest, pending, listed)} className="shrink-0" />
          <span className="truncate font-medium text-fg">{title}</span>
          {showProject && project && <span className="shrink-0 text-ui-sm text-fg-muted">{project}</span>}
          {branch && <span className="shrink-0 rounded-sm border border-border px-1.5 text-ui-sm text-fg-muted">⎇ {branch}</span>}
          <ReleasedMark released={digest?.released} toldByRow /> {/* C12: the memory budget's released mark */}
          {record.unread && <span role="img" aria-label="Unread" className="ml-auto block size-[5px] shrink-0 rounded-full bg-info" />}
        </div>
        {activity !== null && (
          <p data-testid="card-activity" className="m-0 truncate text-ui-sm text-fg">
            {activity}
          </p>
        )}
        {digest?.lastAssistantLine && (
          <p data-testid="card-answer" className="m-0 truncate text-ui-sm text-fg-muted">
            {digest.lastAssistantLine}
          </p>
        )}
        {tasks.map((task) => <BoardLine key={task.id} item={task} local={ipc.localMachine} actions={actions} className="mt-1" />)}
        {request && <CardRequest item={request} paneIndex={paneIndex} />}
        {(asked !== null || held) && <SheetInPlace appSessionId={appSessionId} className={REQUEST_FRAME} fallback={asked !== null && controlled && <CardRequest item={asked} paneIndex={paneIndex} />} />}
      </article>
    </Tip>
  );
}

// P5 O7 M6: a listed session's card (the comment at the top).
function ListedCard({ listed, showProject, stop, onFocus, onKeyDown }: Omit<SessionCardProps, 'appSessionId' | 'paneIndex'> & { listed: ListedSession }) {
  const appSessionId = listed.appId;
  const pending = useAttention((s) => selectPendingOf(s, appSessionId));
  const machine = useMachineMark(appSessionId);
  const actions = useRegisteredActions();
  const glyph = listedGlyph(listed.state, pending);
  const waiting = waitingItem(pending.filter((item) => !isBoardItem(item.id)));
  const tasks = pending.filter((item) => isBoardItem(item.id) && waits(item));
  const activity = waiting !== null && isActionable(waiting.oldest) && waiting.oldest.kind === 'permission' ? 'Waiting for approval' : glyph.label;
  const summary = waiting === null || waiting.oldest.summary === '' ? null : (previewLine(waiting.oldest.summary, 200) ?? waiting.oldest.summary);
  const title = listedTitle(listed);
  return (
    <article
      aria-label={title}
      tabIndex={stop ? 0 : -1}
      data-card={appSessionId}
      data-listed-card
      onFocus={(event) => event.target === event.currentTarget && onFocus()}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        if (onControl(event)) return;
        if (event.metaKey || !openListed(appSessionId)) useLayout.getState().openSession(appSessionId, { split: event.metaKey });
      }}
      className="flex min-w-0 cursor-default flex-col gap-1.5 rounded-md border border-border bg-bg-raised p-3 outline-accent hover:border-border-strong focus-visible:outline-2"
    >
      <div className="flex min-w-0 items-center gap-2">
        <GlyphMark glyph={glyph} className="shrink-0" />
        <span className="truncate font-medium text-fg">{title}</span>
        {showProject && <span className="shrink-0 text-ui-sm text-fg-muted">{machine.name}</span>}
      </div>
      <p data-testid="card-activity" className="m-0 truncate text-ui-sm text-fg">
        {activity}
      </p>
      {summary && (
        <p data-testid="card-summary" className="m-0 truncate text-ui-sm text-fg-muted">
          {summary}
        </p>
      )}
      {tasks.map((task) => <BoardLine key={task.id} item={task} local={ipc.localMachine} actions={actions} className="mt-1" />)}
    </article>
  );
}

const REQUEST_FRAME = 'mt-1 rounded-sm border border-border bg-bg p-2.5';

function CardRequest({ item, paneIndex }: { item: AttentionItem; paneIndex: PaneIndex }) {
  const Card = useSlot('requestCard');
  const request = useAttention((s) => s.requests.get(item.id) ?? null);
  useEffect(() => void useAttention.getState().loadRequest(ipc, item), [item]);
  return (
    <div className={REQUEST_FRAME}>
      {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
      <Card item={item} request={request} placement="card" paneIndex={paneIndex} />
    </div>
  );
}
