// "Waiting on you" at the stream's foot (P5 O8 M7a, *The waiting cards*; Q5, P5 Decision Log 11): the project's sessions'
// questions and permission cards that wait now, from every machine, as attention holds them (this Mac's and O7 M6's
// feeds), each the request card attention shows, under its session's title and machine chip. Answering goes through the
// card's own path, so a card answered here is answered everywhere; a MAWS ask answers in place too, through the Question
// sheet's body (`askInPlace`), not by opening its sheet.
// The question sheet's C3 M4 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H): a session's sheet
// questions together are one card, the session's sheet in place, compact, where its first one stands; a session whose
// sheet this window cannot read keeps a card per question, as today. The section says what waits on the person (the
// composite's writer, 2026-11-27, over M4's review): a session's card stays once its questions no longer wait only while
// its sheet holds a Send still in the air or an act whose note waits (`heldSheets`), after the waiting ones; a queued
// answer, a queued dismissal and an accepted outcome leave with the card, Take back staying in the side sheet.
// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md N9, Q12): a task is N9's bordered
// line under its session's title, with Open, in place of a request card; a session's tasks make no sheet card.
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { isSheetItem } from '@shared/attention/sheet-item';
import { isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { BoardLine } from '../attention/BoardLine'; // the Task Board's B3 M3
import { useRegisteredActions } from '../transcript/view/registry'; // the Task Board's B3 M3
import { MachineChip } from '../app/MachineChip';
import { ipc } from '../ipc/client';
import { RequestCard } from '../request-card';
import { displayTitle, listedTitle } from '../sessions/title';
import { useAttention } from '../stores/attention';
import { selectOrgIndex } from '../stores/org-projects';
import { selectListRecords, useSessions } from '../stores/sessions';
import { selectSheetHeld, useSheets } from '../stores/sheet';
import { SheetInPlace } from '../tools/sheet/SheetInPlace';
import { CHANNEL } from './copy';
import { heldSheets, waitingFor } from './project';
import { readable, useWhileShown } from '../app/shown'; // perf-under-load M7
const attentionStore = readable(useAttention); // perf-under-load M7: read while shown (`useWhileShown`)
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

export function Waiting({ project }: { project: string }) {
  const bySession = useWhileShown(attentionStore, (s) => s.bySession);
  const greyed = useWhileShown(attentionStore, (s) => s.greyed);
  const answerable = useWhileShown(attentionStore, (s) => s.answerable); // H8
  const records = useWhileShown(sessionsStore, (s) => selectListRecords(s).records); // perf-under-load M7 (board 951): the row a record files under, which no append moves
  const projects = useWhileShown(sessionsStore, (s) => s.projects);
  const listed = useWhileShown(sessionsStore, (s) => s.listed);
  const index = useWhileShown(sessionsStore, (s) => selectOrgIndex(s, ipc.localMachine));
  const summaries = useSheets((s) => s.summaries);
  const memories = useSheets((s) => s.memories);
  const items = waitingFor({ project, index, projects, records, listed, bySession, greyed, answerable });
  const held = heldSheets(items, { project, index, projects, records, listed, greyed, summaries, held: (id) => selectSheetHeld({ summaries, memories }, id, 'unsettled') });
  if (items.length === 0 && held.length === 0) return null;
  return (
    <section data-channel-waiting aria-label={CHANNEL.waiting} className="flex flex-col gap-3 border-t border-border pt-4">
      <h2 className="m-0 text-ui-sm font-medium text-fg-muted">{CHANNEL.waiting}</h2>
      {items.map((item, at) => {
        if (isBoardItem(item.id)) return <TaskCard key={item.id} item={item} />;
        if (!isSheetItem(item.id)) return <WaitingCard key={item.id} item={item} />;
        const first = items.findIndex((other) => other.appSessionId === item.appSessionId && isSheetItem(other.id)) === at;
        return first ? <SheetCard key={`sheet:${item.appSessionId}`} appSessionId={item.appSessionId} items={items.filter((other) => other.appSessionId === item.appSessionId && isSheetItem(other.id))} /> : null;
      })}
      {held.map((appSessionId) => (
        <SheetCard key={`sheet:${appSessionId}`} appSessionId={appSessionId} items={[]} />
      ))}
    </section>
  );
}

function WaitingCard({ item }: { item: AttentionItem }) {
  const title = useSessionTitle(item.appSessionId);
  return (
    <div data-channel-card={item.id} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 items-baseline gap-1.5 text-ui-sm">
        <span className="truncate font-medium text-fg">{title}</span>
        <MachineChip address={item.appSessionId} />
      </div>
      <RequestCard item={item} request={null} placement="inline" paneIndex={null} askInPlace />
    </div>
  );
}

// The Task Board's B3 M3: one task of a session, its line under the session's title
function TaskCard({ item }: { item: AttentionItem }) {
  const title = useSessionTitle(item.appSessionId);
  const actions = useRegisteredActions();
  return (
    <div data-channel-card={item.id} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 items-baseline gap-1.5 text-ui-sm">
        <span className="truncate font-medium text-fg">{title}</span>
        <MachineChip address={item.appSessionId} />
      </div>
      <BoardLine item={item} local={ipc.localMachine} actions={actions} />
    </div>
  );
}

// One session's sheet questions: its sheet in place under the session's title, else a card per question.
function SheetCard({ appSessionId, items }: { appSessionId: AppSessionId; items: AttentionItem[] }) {
  const title = useSessionTitle(appSessionId);
  return (
    <SheetInPlace
      appSessionId={appSessionId}
      className="flex min-w-0 flex-col gap-1.5"
      head={
        <div className="flex min-w-0 items-baseline gap-1.5 text-ui-sm">
          <span className="truncate font-medium text-fg">{title}</span>
          <MachineChip address={appSessionId} />
        </div>
      }
      fallback={items.map((item) => <WaitingCard key={item.id} item={item} />)}
    />
  );
}

function useSessionTitle(appSessionId: AppSessionId): string {
  return useWhileShown(sessionsStore, (s) => {
    const record = s.records.get(appSessionId);
    if (record !== undefined) return displayTitle(record);
    const listing = s.listed.get(appSessionId);
    return listing === undefined ? displayTitle(null) : listedTitle(listing);
  });
}
