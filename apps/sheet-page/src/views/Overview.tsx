// The overview in the page (frame 2; §P): C3's `SheetOverview` as it stands in one centred column, each row an anchor
// to its session's sheet that a plain click follows without a load. What stands when nothing is listed is the page's
// own: two lines in the column's middle. Before the first snapshot nothing is drawn. A row's Dismiss is one put of the
// card's own line for each of its open questions, made only while the list is the present connection's (`listed`) and MAWS can be written to; a row
// that counts a question no sheet holds (an ask) has none, since those are not dismissed here.
import type { DoorState } from '@shared/ipc/schema/sheet';
import type { SheetSummary } from '@shared/sheet/model';
import { SEND_MAX_LINES } from '@shared/sheet/words';
import { SHEET_WORDS, SheetOverview, type RowDismissal, type SheetHost } from '../../../../src/renderer/src/sheet';
import type { Api } from '../api';
import type { Connection } from '../live';
import { SEND, VIEWS } from '../copy';
import { pathOf } from '../route';
import { listed as holds } from '../summaries';

/** What the page can dismiss a row through: absent while nothing can be sent. */
export function dismissalBy(api: Pick<Api, 'put'>, host: Pick<SheetHost, 'by' | 'newKey'>, listed: () => boolean, connection: Connection, door: DoorState | null): ((summary: SheetSummary) => RowDismissal | null) | undefined {
  if (connection !== 'connected' || (door?.known === true && !door.available)) return undefined;
  return ({ session, open, openIds }) => {
    if (openIds === undefined || openIds.length === 0 || openIds.length !== open) return null;
    const ids = openIds.slice(0, SEND_MAX_LINES);
    return {
      ids,
      async send() {
        if (!listed()) return SHEET_WORDS.notSentNote(SEND.notConnected);
        const put = await api.put(session, ids.map((id) => ({ v: 1, key: host.newKey(), kind: 'dismiss', id, by: host.by })));
        return put.ok ? null : SHEET_WORDS.notSentNote(put.message);
      },
    };
  };
}

export function Overview({ sessions, dismissal, open }: { sessions: readonly SheetSummary[] | null; dismissal?: (summary: SheetSummary) => RowDismissal | null; open(session: string): void }) {
  if (sessions === null) return null;
  if (!sessions.some(holds))
    return (
      <div data-sheet-empty="" className="flex flex-1 flex-col items-center justify-center gap-1 p-6 text-center text-fg-muted">
        <p className="m-0">{VIEWS.noQuestions}</p>
        <p className="m-0 text-ui-sm text-fg-muted">{VIEWS.noQuestionsNote}</p>
      </div>
    );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="thread-column py-4">
        <SheetOverview sessions={sessions} dismissal={dismissal} onOpen={open} hrefOf={(session) => pathOf({ at: 'sheet', session })} />
      </div>
    </div>
  );
}
