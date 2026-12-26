// Rows have no action controls. The single inspected article is the focus owner for X4; its Open button
// is separate from the article so navigating or opening a session can never trigger a request shortcut.
import { useEffect, type KeyboardEvent } from 'react';
import { Tip } from '../ui/tip';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { useSlot } from '../app/slots';
import { GlyphMark } from '../attention/GlyphMark';
import { waitingItem } from '../attention/derive';
import { glyphFor, listedGlyph } from '../attention/glyph'; // P5 O7 M6: listedGlyph
import { ipc } from '../ipc/client';
import { useSessionControls } from '../session/controls/controls-for'; // P5 O9 M6
import { placeWords } from '../sessions/gone-folder';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useSessions } from '../stores/sessions';
import { CHATS } from '../triage/places';
import { useGroupNames, useListing } from '../triage/use-places';
import { cardActivity, cardFacts } from './derive';
import { ReleasedMark } from '../budget/ReleasedMark'; // C12
import { BUDGET } from '../budget/copy';
import { displayTitle, listedTitle } from '../sessions/title';
import { previewLine } from '@shared/owner/preview'; // P5 O7 M6
import { isActionable } from '@shared/attention/kinds'; // P5 O7 M6
import { phaseWords, useMachineMark } from '../app/machine-mark'; // P5 O7 M6
import { machineOf } from '@shared/machine/address';
import { questionOfItem } from '@shared/attention/sheet-item'; // the question sheet's C3 M4
import { askedOnce } from '@shared/attention/waiting';
import { SheetInPlace } from '../tools/sheet/SheetInPlace';
import { storedOn } from '../tools/sheet/stored';
import { selectSheetHeldKey, sheetKey, useSheets } from '../stores/sheet';
import { isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { useRegisteredActions } from '../transcript/view/registry'; // the Task Board's B3 M3
import { TaskLine } from '../attention/other-board'; // the Task Board's B3 M3

type PaneIndex = 0 | 1;

// Tasks have their own board lines, even when one predates a request. Held peer messages have no form.
export function requestFor(pending: AttentionItem[]) {
  const waiting = waitingItem(pending.filter((item) => !isBoardItem(item.id)));
  return waiting?.tier === 1 ? waiting.oldest : null;
}

function useOverviewSession(appSessionId: AppSessionId) {
  const record = useSessions((s) => s.records.get(appSessionId));
  const digest = useSessions((s) => s.digests.get(appSessionId) ?? null);
  const project = useSessions((s) => record?.projectId ? s.projects.get(record.projectId)?.name : null);
  const listed = useSessions((s) => s.listed.get(appSessionId));
  const heldKey = useSheets((s) => selectSheetHeldKey(s, appSessionId)); // the record a receipt belongs to
  const held = heldKey !== null;
  const machine = useMachineMark(appSessionId);
  const pending = useAttention((s) => selectPendingOf(s, appSessionId));
  if (!record && !listed) return null;
  const request = requestFor(pending);
  const first = request ?? waitingItem(pending)?.oldest;
  const glyph = record ? glyphFor(record, digest, pending, listed) : listedGlyph(listed!.state, pending);
  const activity = record ? cardActivity(record, digest, pending, listed)
    : first && isActionable(first) && first.kind === 'permission' ? 'Waiting for approval' : glyph.label;
  const title = record ? displayTitle(record) : listedTitle(listed!);
  const summary = first?.summary ? previewLine(first.summary, 200) ?? first.summary : null;
  const facts = [...cardFacts(digest), ...(digest?.released ? [BUDGET.markTitle(digest.released)] : [])].join(' · ');
  return { record, digest, project, held, heldKey, machine, pending, request, glyph, activity, title, summary, facts, taskSummary: first && isBoardItem(first.id) };
}

interface RowProps {
  appSessionId: AppSessionId;
  needs: boolean;
  selected: boolean;
  stop: boolean;
  onSelect(here: boolean): void;
  onKeyDown(event: KeyboardEvent<HTMLButtonElement>): void;
}

export function SessionRow({ appSessionId, needs, selected, stop, onSelect, onKeyDown }: RowProps) {
  const session = useOverviewSession(appSessionId);
  if (!session) return null;
  const { record, digest, project, held, machine, pending, glyph, activity, title, summary, facts } = session;
  const waiting = askedOnce(pending).length;
  const answer = digest?.lastAssistantLine;
  const reason = needs ? summary ?? activity ?? glyph.label : null;
  const place = !machine.local ? machine.name : project;
  const description = [reason, needs && place, needs && activity, facts].filter(Boolean).join(' · ');
  return (
    <Tip content={facts} description={description}>
      <button
        type="button"
        data-overview-row={appSessionId}
        aria-label={title}
        aria-current={selected || undefined}
        tabIndex={stop ? 0 : -1}
        onKeyDown={onKeyDown}
        onClick={(event) => onSelect(event.metaKey)}
        className={`grid w-full min-w-0 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 rounded-md px-2.5 py-2 text-left text-ui text-fg outline-accent focus-visible:outline-2 ${selected ? 'bg-bg-active' : 'hover:bg-bg-hover'}`}
      >
        <GlyphMark glyph={glyph} />
        <span className="truncate font-medium">{reason ?? title}</span>
        <span className="flex items-center gap-1.5 text-ui-sm text-fg-muted">
          {waiting > 1 && <span aria-label={`${waiting} waiting`}>+{waiting - 1}</span>}
          <ReleasedMark released={digest?.released} toldByRow />
          {record?.unread && <span role="img" aria-label="Unread" className="size-1.5 rounded-full bg-info" />}
        </span>
        {needs ? (
          <>
            <span className="col-span-2 col-start-2 truncate text-ui-sm text-fg-muted">{title}{place && ` · ${place}`}</span>
            {activity && reason !== activity && <span data-testid="card-activity" className="col-span-2 col-start-2 truncate text-ui-sm text-fg-muted">{activity}</span>}
          </>
        ) : (
          <>
            {activity && <span data-testid="card-activity" className="col-span-2 col-start-2 truncate text-ui-sm text-fg-muted">{activity}</span>}
            {held && <span className="col-span-2 col-start-2 truncate text-ui-sm text-info">Question sheet</span>}
            {answer && <span data-testid="card-answer" className="col-span-2 col-start-2 truncate text-ui-sm text-fg-muted">{answer}</span>}
          </>
        )}
      </button>
    </Tip>
  );
}

interface SessionCardProps {
  target: { id: AppSessionId; itemId: AttentionItem['id'] | null; requestId: AttentionItem['request']['requestId'] };
  paneIndex: PaneIndex;
  onOpen(here: boolean): void;
}

export function SessionCard({ target, paneIndex, onOpen }: SessionCardProps) {
  const appSessionId = target.id;
  const session = useOverviewSession(appSessionId);
  const controlled = useSessionControls(appSessionId) !== null;
  const listing = useListing(appSessionId);
  const nameOf = useGroupNames();
  const actions = useRegisteredActions();
  const onRow = useAttention((s) => storedOn(s, appSessionId).join('\n')); // H8
  const stored = onRow === '' ? [] : onRow.split('\n');
  if (!session) return null;
  const { record, digest, project, held, heldKey, machine, pending, request, glyph, activity, title, summary, facts } = session;
  // another machine's session has no project of this Mac's: the one the lists hold it under, by its name there
  const elsewhere = machine.local || listing === undefined || listing.group === CHATS ? null : nameOf(listing.group);
  const place = project ?? (elsewhere === machine.name ? null : elsewhere);
  const tasks = pending.filter((item) => isBoardItem(item.id));
  const branch = record ? placeWords(record) : null;
  const link = phaseWords(machine.phase, machine.name);
  // Retire a departing prompt, never replace its buttons under the pointer or inherit the article's keyboard focus.
  const changed = request !== null && (request.id !== target.itemId || request.request.requestId !== target.requestId);
  // Pin the storage record even after attention settles: a queued answer's Take back belongs there too.
  const question = target.itemId === null ? null : questionOfItem(target.itemId);
  const chosen = question ? sheetKey(machineOf(appSessionId), question.session, ipc.localMachine) : heldKey;
  // A held answer stays in view, on its own record, whatever request arrives or is selected. In the article when that
  // record is the one inspected (its question, or no request), so arriving work never moves it; else beside the article,
  // outside the key owner a request card binds (digits, Enter, Escape), so a key pressed in it answers nothing there.
  // Another record's pending question is drawn only once deliberately selected (`chosen` retires any other record).
  // H8: a sheet the store draws, of a Mac that is offline, stays so while an answer to it is under way.
  const kept = chosen !== null && (chosen === heldKey || stored.includes(chosen));
  const showSheet = (record || stored.length > 0) && (question ? kept || (request !== null && !changed) : target.itemId === null && held);
  const receipt = record && held && !(showSheet && chosen === heldKey);
  const card = record && controlled && request && !changed && !question ? <CardRequest key={request.id} item={request} paneIndex={paneIndex} /> : null;
  // A missing sheet may leave its summary, never an actionable request or a different record.
  const summaryLine = !changed && !card && summary && !session.taskSummary && <p data-testid="card-summary" className="m-0 text-ui text-fg [overflow-wrap:anywhere]">{summary}</p>;
  return (
    <div className="flex min-h-0 min-w-0 flex-col overflow-auto overscroll-contain">
      <div className="flex items-start gap-3 px-4 pt-4 pb-3 @[640px]/overview:px-5">
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-prose font-semibold text-fg [overflow-wrap:anywhere]">{title}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ui-sm text-fg-muted [overflow-wrap:anywhere]">
            {place && <span>{place}</span>}
            <span className={link ? 'text-warning' : ''}>{link ?? machine.name}</span>
            {branch && <span>⎇ {branch}</span>}
          </div>
        </div>
        <button
          type="button"
          onClick={(event) => onOpen(event.metaKey)}
          className="shrink-0 rounded-sm border border-border-strong bg-bg-raised px-2.5 py-1.5 text-ui-sm font-medium text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2"
        >
          Open session
        </button>
      </div>
      <article
        key={JSON.stringify([target.itemId, target.requestId])}
        aria-label={title}
        tabIndex={0}
        data-card={appSessionId}
        data-overview-detail=""
        data-listed-card={!record || undefined}
        className="flex min-w-0 flex-1 flex-col gap-3 px-4 pb-5 outline-accent focus-visible:outline-2 focus-visible:-outline-offset-2 @[640px]/overview:px-5"
      >
        <div className="flex items-start gap-2 text-ui-sm text-fg-muted">
          <GlyphMark glyph={glyph} className="w-4 shrink-0" />
          <span data-testid={activity ? 'card-activity' : undefined} className="[overflow-wrap:anywhere]">{activity ?? glyph.label}</span>
          <ReleasedMark released={digest?.released} toldByRow />
        </div>
        {changed && <p role="status" className="m-0 rounded-sm bg-bg-hover p-3 text-ui text-fg">The request changed. Select this session again to review it.</p>}
        {!showSheet && summaryLine}
        {tasks.map((task) => <TaskLine key={task.id} item={task} actions={actions} />)}
        {card}
        {showSheet && <SheetInPlace appSessionId={appSessionId} chosen={chosen} className={REQUEST_FRAME} fallback={summaryLine} />}
        {digest?.lastAssistantLine && (
          <div className="border-t border-border pt-3">
            <p className="m-0 mb-1 text-ui-sm text-fg-muted">Last reply</p>
            <p data-testid="card-answer" className="m-0 text-prose whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{digest.lastAssistantLine}</p>
          </div>
        )}
        {facts && <p className="m-0 text-ui-sm text-fg-muted">{facts}</p>}
      </article>
      {receipt && (
        <div className="px-4 pb-5 @[640px]/overview:px-5">
          <SheetInPlace appSessionId={appSessionId} chosen={heldKey} className={REQUEST_FRAME} />
        </div>
      )}
    </div>
  );
}

const REQUEST_FRAME = 'min-w-0 rounded-md border border-border bg-bg-raised p-3';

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
