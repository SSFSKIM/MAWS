// UX wave U1b (docs/doperpowers/plans/2026-11-15-ux-wave-U1b-requests-in-transcript.md, Interfaces §E `EndRegion`;
// decisions 13, 19 and 20): what a transcript's end row draws through the host seam. One element, `[data-request-end]`,
// in the transcript's column, holding the open card (`WaitingView.open`) and, while more wait, "Also waiting" with one
// line per other request: its kind's glyph in its tone, its summary, who asked when an agent did. Choosing a line goes
// through the transcript's one operation (`show`), which opens that card; the region keeps no selection of its own. Under
// them, each settling receipt held for this end as one status line with no control. The open card is a prompt whose
// chords are the pane's (`keys="pane"`, Interfaces §F, M4); at a child transcript's end, its own row's alone, under the
// same guard (`keys="row"`), so that in one pane at most one end takes a press from the composer or from no focus. The frame is the owner's card 1 of
// "The look" ("Column width, bordered"): `END_FRAME`, the one place it is set. While a request stands there (not a
// settling line alone) it carries `data-request-waiting`, as a row's waiting form does: the floating card's floor reads it.
// Peers M3: `readOnly`, a peer's read-only mount (§7): no open card, and every waiting request a line of words, no control.
import { useLayoutEffect, useRef } from 'react';
import { headingOf } from '@shared/attention/headings';
import type { AgentId, AppSessionId, AttentionId } from '@shared/graph/ids';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { useAttention } from '../stores/attention';
import { useTranscriptStore } from '../transcript';
import { useEndSettling, useWaitingView } from '../transcript/view/waiting-view';
import { Muted, TONE_CLASS } from './controls';
import { requesterName } from './requester';
import { RequestCard } from './RequestCard';
import { OwnPart } from '../ui/own-look'; // mod client repair, U6

// The owner's card 1 (closed 2026-11-15: "Column width, bordered"): the docked frame's box, the transcript column's
// width, bordered and raised.
const END_FRAME = 'flex flex-col rounded-lg border border-border-strong bg-bg-raised p-3';
const WORDS = 'flex w-full min-w-0 items-center gap-1.5 rounded-sm border border-border px-2.5 py-1.5 text-ui-sm text-fg';

export function EndRegion({ appSessionId, agentId, readOnly = false }: { appSessionId: AppSessionId; agentId: AgentId | null; readOnly?: boolean }) {
  const view = useWaitingView();
  const settling = useEndSettling();
  const deliveries = useAttention((s) => s.deliveries);
  const rows = useTranscriptStore((s) => s.entries[appSessionId]?.rows);
  const atEnd = view.placed.filter((p) => p.place === 'end' && deliveries.get(p.item.id)?.phase !== 'closed').map((p) => p.item);
  const open = readOnly ? null : (atEnd.find((item) => item.id === view.open) ?? null);
  const others = atEnd.filter((item) => item !== open);

  const frame = useRef<HTMLDivElement>(null);
  const ids = atEnd.map((item) => item.id).join('\n');
  const { track } = view;
  useLayoutEffect(() => {
    const element = frame.current;
    const held = ids === '' ? [] : (ids.split('\n') as AttentionId[]);
    for (const id of held) track(id, element);
    return () => {
      for (const id of held) track(id, null);
    };
  }, [ids, track]);

  if (atEnd.length === 0 && settling.length === 0) return null;
  return (
    <OwnPart ref={frame} data-request-end={agentId === null ? appSessionId : `${appSessionId}:${agentId}`} data-request-waiting={atEnd.length > 0 ? '' : undefined} className={END_FRAME}>
      {open !== null && <RequestCard key={open.id} item={open} request={null} placement="inline" region="end" keys={agentId === null ? 'pane' : 'row'} askInPlace paneIndex={null} />}
      {others.length > 0 && (
        <div className={`flex flex-col gap-1 ${readOnly ? '' : 'border-t border-border pt-2'} ${open !== null ? 'mt-3' : ''}`} data-also-waiting="">
          <Muted className="pb-0.5">{readOnly ? 'Waiting' : 'Also waiting'}</Muted>
          {others.map((item) => {
            const heading = headingOf(item);
            const from = item.request.agentId === null ? null : requesterName(rows ?? [], item.request.agentId as AgentId);
            const words = (
              <>
                <span aria-hidden className={TONE_CLASS[heading.tone]}>
                  <AttentionSymbol char={heading.char} />
                </span>
                <span className="min-w-0 flex-1 truncate">{item.summary}</span>
                {from !== null && <span className="shrink-0 text-fg-muted">from {from}</span>}
              </>
            );
            return readOnly ? (
              <p key={item.id} className={`m-0 ${WORDS}`} data-waiting-line={item.id}>
                {words}
              </p>
            ) : (
              <button key={item.id} type="button" className={`${WORDS} text-left outline-accent hover:bg-bg-hover focus-visible:outline-2`} data-waiting-line={item.id} onClick={() => view.show(item.id)}>
                {words}
              </button>
            );
          })}
        </div>
      )}
      {settling.map((entry) => (
        <p key={entry.id} role="status" data-settling={entry.id} className={`m-0 text-ui-sm text-fg-muted ${open !== null || others.length > 0 ? 'mt-3' : ''}`}>
          {entry.summary} · {entry.words}
        </p>
      ))}
    </OwnPart>
  );
}
