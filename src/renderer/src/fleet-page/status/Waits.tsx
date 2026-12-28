// What a session waits for the person with, in its status: its question sheet whole, or the request it is stopped at,
// answered here where this window can answer it; and its tasks for them.
import { useEffect, useState } from 'react';
import type { AttentionItem } from '@shared/graph/attention';
import { isBoardItem } from '@shared/attention/board-item';
import { questionOfItem } from '@shared/attention/sheet-item';
import { machineOf } from '@shared/machine/address';
import { useSlot } from '../../app/slots';
import { TaskLine } from '../../attention/other-board';
import { ipc } from '../../ipc/client';
import { STATUS } from '../../projects/copy';
import { useLine } from '../../projects/session-words';
import { requestFor } from '../../request-card/request-for';
import { useSessionControls } from '../../session/controls/controls-for';
import { SECONDARY } from '../../sessions/ui';
import { incarnationOf, selectPendingOf, useAttention } from '../../stores/attention';
import { useSessions } from '../../stores/sessions';
import { selectSheetHeldKey, sheetKey, useSheets } from '../../stores/sheet';
import { SheetInPlace } from '../../tools/sheet/SheetInPlace';
import { storedOn } from '../../tools/sheet/stored';
import { useRegisteredActions } from '../../transcript/view/registry';
import type { Listing } from '../../triage/places';

const FRAME = 'min-w-0 rounded-md border border-border bg-bg-raised p-3';
const SHEET = '-mx-3 min-w-0'; // its cards stand on the status's own lines; as tall as what it holds, since the status scrolls

/** `onSheet`: whose sheet is drawn here, by its session; null while none is. */
export function Waits({ listing, title, onSheet }: { listing: Listing; title: string; onSheet(session: string | null): void }) {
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
  const [reviewed, setReviewed] = useState(request === null ? null : incarnationOf(request)); // a later launch can ask again under the same id
  if (reviewed === null && request !== null) setReviewed(incarnationOf(request));
  const changed = request !== null && reviewed !== null && incarnationOf(request) !== reviewed;
  const question = request === null || changed ? null : questionOfItem(request.id);
  const chosen = question === null ? heldKey : sheetKey(machineOf(id), question.session, ipc.localMachine);
  const answerable = known && controlled && request !== null && !changed && question === null;
  const waits = placed.why === 'blocked' || placed.why === 'error';
  const said = waits && !answerable && !changed && line !== null ? <p className={`m-0 text-prose [overflow-wrap:anywhere] ${placed.why === 'error' ? 'text-danger' : 'text-fg'}`}>{line}</p> : null;
  return (
    <>
      {pending.filter((item) => isBoardItem(item.id)).map((task) => <TaskLine key={task.id} item={task} actions={actions} />)}
      {changed && (
        <div role="status" className="flex items-center gap-2 rounded-sm bg-bg-hover px-3 py-2 text-ui text-fg">
          <span className="flex-1">{STATUS.another}</span>
          <button type="button" onClick={() => setReviewed(incarnationOf(request))} className={SECONDARY}>{STATUS.review}</button>
        </div>
      )}
      {answerable && (
        // the request card's keys are its own while the keyboard is on it
        <article key={incarnationOf(request)} tabIndex={0} aria-label={title} className="rounded-md outline-focus focus-visible:outline-2">
          <Request item={request} />
        </article>
      )}
      {(known || stored) && chosen !== null ? <SheetInPlace appSessionId={id} chosen={chosen} className={SHEET} density="full" fallback={said} onDrawn={onSheet} /> : !pending.some((item) => isBoardItem(item.id)) && said}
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
