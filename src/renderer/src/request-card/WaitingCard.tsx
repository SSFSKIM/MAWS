// UX wave U1b (docs/doperpowers/plans/2026-11-15-ux-wave-U1b-requests-in-transcript.md, Interfaces §E `WaitingCard`;
// acceptance 6 and 7): the card column's first card, registered in U8b's slot `sessionCardWaiting`, which the column
// mounts only while a request of the session waits. "Waiting for you", with the count when more than one waits (the word
// cut, N111: a bare count, "Waiting for you 2", named by what it counts); one line
// per request of the session's list, oldest first: its kind's glyph in its tone, its summary, who asked when an agent
// did, how long it has waited, the summary in full as the line's tooltip. A line goes to its request (`showWaiting`), and
// so does "Review" under it. A permission the card shows whole (./whole-request.ts) has Allow and Deny there instead
// (./CardConsent.tsx; the charter's Decision Log, 2026-12-23), and a task of this machine's board Open and Done
// (../task-board-app/TaskActs.tsx). A settling receipt is no request and no line.
// The question sheet's C3 M4 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H; the composite's §8.1;
// frame 4): a sheet question's line is its calm mark, the question's sentence, "from <agent>" when a subagent asked
// (named by the transcript's rows, else by the sheet), and its age; where the card is too narrow for all four, "from
// <agent>" gives way before the question does, whole or not at all (SheetLine). Choosing it opens the session's sheet at the question.
// The question sheet's C6.2 (Z13): a session of another machine's sheet is found by its sheet key, as the side sheet finds it.
// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md N10, Q12; frame 6): a task is one
// line, its mark, its title cut with an ellipsis and how long it has waited, among the others by age; choosing it shows
// this machine's board at the task. Another machine's task has no board here: its line reads the same and opens nothing.
import { useEffect, useMemo, type ReactNode } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import { headingOf } from '@shared/attention/headings';
import { localTaskOf, taskOfItem } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { boardOpenOf } from '../attention/BoardLine'; // the Task Board's B3 M3
import { ipc } from '../ipc/client';
import { questionOfItem } from '@shared/attention/sheet-item';
import type { SheetModel } from '@shared/sheet/model';
import { useHoldsWhileShown } from '../app/shown';
import { useNow } from '../app/use-now';
import { itemAge } from '../sidebar/derive';
import { selectWaitingRequests, useAttention } from '../stores/attention';
import { selectSheetModel, useSheets, watchSheet } from '../stores/sheet';
import { taskBoard, useTaskBoard } from '../stores/task-board';
import { TaskActs } from '../task-board-app/TaskActs';
import { useSheetKey } from '../tools/sheet/known';
import { useTranscriptStore } from '../transcript';
import { registeredActions, useRegisteredActions } from '../transcript/view/registry';
import { BareCount } from '../ui/count';
import { Tip } from '../ui/tip'; // board ticket 815
import { CardConsent, type PermissionRequest } from './CardConsent';
import { CardButton, TONE_CLASS } from './controls';
import { WAITING } from './copy';
import { agentNameIn, requesterName } from './requester';
import { showWaiting } from './show-waiting';
import { wholeRequest } from './whole-request';

const LINE = 'flex h-7 w-full min-w-0 items-center gap-1.5 px-2.5 text-left text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2';

// The asker's name of a subagent's sheet question, from the session's sheet.
function sheetAsker(model: SheetModel | null, questionId: string): string | null {
  const asker = model?.open.find((question) => question.id === questionId)?.asker;
  return asker === undefined || asker === 'main' ? null : asker.name;
}

export function WaitingCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const items = useAttention((s) => selectWaitingRequests(s, appSessionId));
  const rows = useTranscriptStore((s) => s.entries[appSessionId]?.rows);
  const now = useNow();
  // A subagent's sheet question is named by its sheet where the rows do not know the subagent: the sheet is read while a line needs it
  const sheet = useSheetKey(appSessionId);
  const model = useSheets((s) => selectSheetModel(s, sheet));
  const asksByAgent = items.some((item) => item.request.agentId !== null && questionOfItem(item.id) !== null && agentNameIn(rows ?? [], item.request.agentId as AgentId) === null);
  useEffect(() => (sheet !== null && asksByAgent ? watchSheet(sheet) : undefined), [sheet, asksByAgent]);
  if (items.length === 0) return null;
  return (
    <section aria-label={WAITING.title} className="m-1 shrink-0 rounded-lg border border-warning/45 text-ui text-fg">
      <h3 className="m-0 flex min-w-0 items-center gap-1.5 px-2.5 pt-2 text-ui-sm font-medium text-warning">
        {WAITING.title}
        {items.length > 1 && ' '}
        {items.length > 1 && <BareCount count={items.length} meaning={WAITING.countName(items.length, items.filter((item) => taskOfItem(item.id) !== null).length)} />}
      </h3>
      <div className="flex min-w-0 flex-col divide-y divide-border">
        {items.map((item) => {
          const question = questionOfItem(item.id);
          if (question !== null) {
            const choose = () => registeredActions().openSheet(appSessionId, question.questionId, question.session);
            return (
              <Item key={item.id}>
                <SheetLine item={item} from={sheetFrom(item, question.questionId)} age={itemAge(item, now)} onChoose={choose} />
                <Review onClick={choose} />
              </Item>
            );
          }
          if (taskOfItem(item.id) !== null) return <TaskItem key={item.id} item={item} age={itemAge(item, now)} />;
          const from = item.request.agentId === null ? null : requesterName(rows ?? [], item.request.agentId as AgentId);
          return <RequestItem key={item.id} appSessionId={appSessionId} item={item} from={from} age={itemAge(item, now)} />;
        })}
      </div>
    </section>
  );

  function sheetFrom(item: AttentionItem, questionId: string): string | null {
    if (item.request.agentId === null) return null;
    return agentNameIn(rows ?? [], item.request.agentId as AgentId) ?? sheetAsker(model, questionId) ?? requesterName([], item.request.agentId as AgentId);
  }
}

const Item = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 flex-col pb-2.5">{children}</div>;

// The way to what waits, said as a button for the pointer; the line above is the same way for the keyboard and a reader.
function Review({ onClick }: { onClick(): void }) {
  return (
    <div className="flex px-2.5 pt-1">
      <CardButton aria-hidden tabIndex={-1} className="text-ui-sm" onClick={onClick}>
        {WAITING.review}
      </CardButton>
    </div>
  );
}

// A request's line, and under it what the card may do with it: Allow and Deny beside the whole of what is asked, or Review.
function RequestItem({ appSessionId, item, from, age }: { appSessionId: AppSessionId; item: AttentionItem; from: string | null; age: string }) {
  const heading = headingOf(item);
  const permission = item.kind === 'permission';
  const request = useAttention((s) => s.requests.get(item.id));
  useEffect(() => {
    if (permission) void useAttention.getState().loadRequest(ipc, item);
  }, [permission, item]);
  const whole = useMemo(() => wholeRequest(request ?? null), [request]);
  const review = () => showWaiting(appSessionId, item.id);
  return (
    <Item>
      <button type="button" className={LINE} title={item.summary} data-waiting-card-line={item.id} onClick={review}>
        <span aria-hidden className={`shrink-0 ${TONE_CLASS[heading.tone]}`}>
          <AttentionSymbol char={heading.char} />
        </span>
        <span className="min-w-0 flex-1 truncate">{whole?.ask ?? item.summary}</span>
        {from !== null && <span className="max-w-[40%] shrink-0 truncate text-fg-muted">from {from}</span>}
        <span className="shrink-0 text-fg-muted tabular-nums">{age}</span>
      </button>
      {whole === null ? <Review onClick={review} /> : <CardConsent item={item} request={request as PermissionRequest} whole={whole} onReview={review} fallback={<Review onClick={review} />} />}
    </Item>
  );
}

// A sheet question's line: "from <agent>" is shown whole or not at all (the composite's writer, 2026-11-27). The
// question and the asker share a row that wraps and shows its first line only: the question counts there as its first
// twenty characters at least (its basis, never past its own width), so where the asker cannot stand whole beside those
// and the age it wraps out of sight, and the question takes the line. The line's accessible name keeps it, and so does
// its tip, which keyboard focus opens (board ticket 815: no system title); the name already says it, so no description.
function SheetLine({ item, from, age, onChoose }: { item: AttentionItem; from: string | null; age: string; onChoose(): void }) {
  const heading = headingOf(item);
  const asker = from === null ? null : WAITING.from(from);
  return (
    <Tip content={asker === null ? item.summary : `${item.summary} ${asker}`}>
      <button type="button" className={LINE} data-waiting-card-line={item.id} onClick={onChoose}>
        <span aria-hidden className={`shrink-0 ${TONE_CLASS[heading.tone]}`}>
          <AttentionSymbol char={heading.char} />
        </span>
        <span className="flex h-7 min-w-0 flex-1 flex-wrap content-start gap-x-1.5 overflow-hidden">
          <span className="min-w-0 max-w-max grow basis-[20ch] truncate leading-7">{item.summary}</span>
          {asker !== null && <span data-waiting-from="" className="shrink-0 leading-7 whitespace-nowrap text-fg-muted">{asker}</span>}
        </span>
        <span className="shrink-0 text-fg-muted tabular-nums">{age}</span>
      </button>
    </Tip>
  );
}

// A task's line (N10): the mark, the title cut with an ellipsis, and its age; choosing it shows this machine's board at
// the task, and under it stand Open and Done. Where there is no board to open (another machine's task, or a mount that
// registers no opener) it is drawn the same, as no control.
function TaskItem({ item, age }: { item: AttentionItem; age: string }) {
  const heading = headingOf(item);
  const open = boardOpenOf(useRegisteredActions(), item.id, ipc.localMachine);
  useHoldsWhileShown(open === null ? [] : ['board'], () => taskBoard.watch());
  const id = localTaskOf(item.id, ipc.localMachine);
  const task = useTaskBoard((s) => s.open.find((one) => one.id === id)) ?? null;
  const body = (
    <>
      <span aria-hidden className={`shrink-0 ${TONE_CLASS[heading.tone]}`}>
        <AttentionSymbol char={heading.char} />
      </span>
      <span className="min-w-0 flex-1 truncate">{item.summary}</span>
      <span className="shrink-0 text-fg-muted tabular-nums">{age}</span>
    </>
  );
  if (open === null) return <div className={LINE} title={item.summary} data-waiting-card-line={item.id}>{body}</div>;
  return (
    <Item>
      <button type="button" className={LINE} title={item.summary} aria-label={`${heading.text}: ${item.summary}, ${age}`} data-waiting-card-line={item.id} onClick={open}>
        {body}
      </button>
      <TaskActs task={task} onOpen={open} />
    </Item>
  );
}
