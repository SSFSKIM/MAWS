// A selected session, beside its project's list: what it is called, what it said since the person last looked, what it
// waits for, a reply, and its acts. It only reads. Nothing here shows the session or marks it read; Open does.
import { useEffect, useState } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import { questionOfItem } from '@shared/attention/sheet-item';
import { isBoardItem } from '@shared/attention/board-item';
import { machineOf } from '@shared/machine/address';
import { plainLine } from '@shared/owner/plain-line';
import { previewLine } from '@shared/owner/preview';
import { workingBranch } from '@shared/sessions/working-folder';
import { phaseWords, useMachineMark } from '../app/machine-mark';
import { useSlot } from '../app/slots';
import { BoardLine } from '../attention/BoardLine';
import { ipc } from '../ipc/client';
import { requestFor } from '../overview/SessionCard';
import { useSessionControls } from '../session/controls/controls-for';
import { branchLabel } from '../sessions/branch-label';
import { PRIMARY, SECONDARY } from '../sessions/ui';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useSessions } from '../stores/sessions';
import { selectSheetHeldKey, sheetKey, useSheets } from '../stores/sheet';
import { SheetInPlace } from '../tools/sheet/SheetInPlace';
import { storedOn } from '../tools/sheet/stored';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { useRegisteredActions } from '../transcript/view/registry';
import { archive, complete, wake } from '../triage/acts';
import { ACT_KEYS, ACT_WORDS } from '../triage/copy';
import type { Listing } from '../triage/places';
import { PlaceMark, usePlaceWord } from '../triage/PlaceMark';
import { openSnoozeMenu } from '../triage/SnoozeMenu';
import { NamedGlyph } from '../ui/glyph';
import { CloseIcon } from '../ui/icons';
import { QuietSpinner } from '../ui/spinner';
import { STATUS } from './copy';
import { openSessionTab } from './open';
import { ReplyField } from './ReplyField';
import { useAgents, useLine, useTitle, useWhen } from './session-words';
import { useUnread } from './unread';

const LAST_MAX = 600;
const FRAME = 'min-w-0 rounded-md border border-border bg-bg-raised p-3';

export function SessionStatus({ listing, onClose }: { listing: Listing; onClose(): void }) {
  const { id, placed } = listing;
  const title = useTitle(id);
  const word = usePlaceWord(listing);
  const when = useWhen(listing);
  const agents = useAgents(id);
  const branch = useSessions((s) => {
    const record = s.records.get(id);
    return record === undefined ? null : branchLabel(workingBranch(record));
  });
  const machine = useMachineMark(id);
  const link = phaseWords(machine.phase, machine.name);
  const away = placed.place === 'snoozed' || placed.place === 'completed';
  return (
    <aside
      aria-label={STATUS.region}
      data-session-status={id}
      className="flex w-[360px] shrink-0 flex-col border-l border-border bg-bg @max-[999px]/projects:absolute @max-[999px]/projects:inset-y-0 @max-[999px]/projects:right-0 @max-[999px]/projects:z-30 @max-[999px]/projects:max-w-full @max-[999px]/projects:shadow-(--shadow-float)"
    >
      <header className="flex shrink-0 items-start gap-2 px-5 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-[16px] leading-[22px] font-semibold text-fg [overflow-wrap:anywhere]">{title}</h2>
          <p className="m-0 mt-1 flex items-center gap-1.5 text-ui-sm text-fg-muted">
            <PlaceMark listing={listing} />
            <span>{[word, when].filter(Boolean).join(' · ')}</span>
          </p>
        </div>
        <NamedGlyph label={STATUS.close} shortcut="Esc" onClick={onClose}><CloseIcon className="size-4" /></NamedGlyph>
      </header>
      {/* What is long scrolls, so the reply and the acts stay in sight; what is short has them right under it. */}
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-5 empty:hidden">
        <Waits listing={listing} title={title} />
        <Words listing={listing} />
      </div>
      <div className="flex shrink-0 flex-col gap-4 px-5 pt-4 pb-5">
        <ReplyField id={id} title={title} waits={placed.why === 'blocked'} />
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-[5px] text-ui">
          <dt className="text-fg-faint">{STATUS.subagents}</dt>
          <dd className="m-0 text-fg">{agents > 0 ? STATUS.running(agents) : STATUS.noSubagents}</dd>
          {branch !== null && <><dt className="text-fg-faint">{STATUS.branch}</dt><dd className="m-0 text-fg [overflow-wrap:anywhere]">{branch}</dd></>}
          {!machine.local && <><dt className="text-fg-faint">{STATUS.machine}</dt><dd className={`m-0 ${link === null ? 'text-fg' : 'text-warning'}`}>{link ?? machine.name}</dd></>}
        </dl>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={(event) => openSessionTab(id, event.metaKey)} className={PRIMARY}>{STATUS.open} <span aria-hidden className="opacity-65">↩</span></button>
          {away ? (
            <button type="button" onClick={() => void wake(id)} className={SECONDARY}>{placed.place === 'snoozed' ? ACT_WORDS.wake : ACT_WORDS.reopen}</button>
          ) : (
            <button type="button" aria-haspopup="menu" aria-keyshortcuts="Control+S" title={ACT_KEYS.snooze} onClick={(event) => openSnoozeMenu(id, event.currentTarget)} className={SECONDARY}>{ACT_WORDS.snooze}</button>
          )}
          {placed.place === 'completed' ? (
            <button type="button" onClick={() => void archive(id)} className={SECONDARY}>{ACT_WORDS.archive}</button>
          ) : (
            <button type="button" aria-keyshortcuts="Control+X" title={ACT_KEYS.complete} onClick={() => void complete(id)} className={SECONDARY}>{ACT_WORDS.complete}</button>
          )}
        </div>
      </div>
    </aside>
  );
}

// What it waits for: the request, answered here where this window can answer it, and its tasks for the person.
function Waits({ listing, title }: { listing: Listing; title: string }) {
  const { id, placed } = listing;
  const pending = useAttention((s) => selectPendingOf(s, id));
  const known = useSessions((s) => s.records.has(id));
  const stored = useAttention((s) => storedOn(s, id).length > 0); // H8: its Mac is offline, and what it asks can be answered
  const heldKey = useSheets((s) => selectSheetHeldKey(s, id));
  const controlled = useSessionControls(id) !== null;
  const actions = useRegisteredActions();
  const line = useLine(listing);
  const request = requestFor(pending);
  // The request the person is looking at. One that takes its place is shown when they ask for it, never put under their pointer.
  const [reviewed, setReviewed] = useState(request?.id ?? null);
  if (reviewed === null && request !== null) setReviewed(request.id);
  const changed = request !== null && reviewed !== null && request.id !== reviewed;
  const question = request === null || changed ? null : questionOfItem(request.id);
  const chosen = question === null ? heldKey : sheetKey(machineOf(id), question.session, ipc.localMachine);
  const answerable = known && controlled && request !== null && !changed && question === null;
  const waits = placed.why === 'blocked' || placed.why === 'error';
  const said = waits && !answerable && !changed && line !== null ? <p className={`m-0 text-prose [overflow-wrap:anywhere] ${placed.why === 'error' ? 'text-danger' : 'text-fg'}`}>{line}</p> : null;
  return (
    <>
      {pending.filter((item) => isBoardItem(item.id)).map((task) => <BoardLine key={task.id} item={task} local={ipc.localMachine} actions={actions} />)}
      {changed && (
        <div role="status" className="flex items-center gap-2 rounded-sm bg-bg-hover px-3 py-2 text-ui text-fg">
          <span className="flex-1">{STATUS.another}</span>
          <button type="button" onClick={() => setReviewed(request.id)} className={SECONDARY}>{STATUS.review}</button>
        </div>
      )}
      {answerable && (
        // the request card's keys are its own while the keyboard is on it
        <article tabIndex={0} aria-label={title} className="rounded-md outline-focus focus-visible:outline-2">
          <Request key={request.id} item={request} />
        </article>
      )}
      {(known || stored) && chosen !== null ? <SheetInPlace appSessionId={id} chosen={chosen} className={FRAME} fallback={said} /> : !pending.some((item) => isBoardItem(item.id)) && said}
    </>
  );
}

function Request({ item }: { item: AttentionItem }) {
  const Card = useSlot('requestCard');
  const request = useAttention((s) => s.requests.get(item.id) ?? null);
  useEffect(() => void useAttention.getState().loadRequest(ipc, item), [item]);
  return (
    <div className={FRAME}>
      {/* eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render */}
      <Card item={item} request={request} placement="card" paneIndex={null} />
    </div>
  );
}

// What it said to the person since they looked, whole; with nothing unread, its last words in a line.
function Words({ listing }: { listing: Listing }) {
  const { id, placed, running } = listing;
  const unread = useUnread(id, running);
  const last = useSessions((s) => s.digests.get(id)?.lastAssistantLine ?? null);
  const line = useLine(listing);
  if (unread.status === 'reading') return <p className="m-0"><QuietSpinner label={STATUS.reading} /></p>;
  const more = unread.status === 'read' && unread.more && <p className="m-0 text-ui-sm text-fg-muted">{STATUS.more}</p>;
  if (unread.status === 'read' && unread.said.length > 0) {
    return (
      <>
        {more}
        <div data-unread className="-my-2.5 divide-y divide-border">
          {unread.said.map((said) => (
            <div key={said.id} className="transcript-answer text-prose text-fg"><Markdown markdown={said.text} live={false} cache /></div>
          ))}
        </div>
      </>
    );
  }
  const waits = placed.why === 'blocked' || placed.why === 'error';
  const words = last === null ? (waits ? null : line) : plainLine(previewLine(last, LAST_MAX) ?? last);
  return (
    <>
      {more}
      {words !== null && <p className="m-0 text-prose text-fg [overflow-wrap:anywhere]">{words}</p>}
      {unread.status === 'failed' && <p className="m-0 text-ui-sm text-fg-muted">{STATUS.unreadable}</p>}
    </>
  );
}
