// The `/btw` card (UX wave U4a, decision 26; the child's O-20): a small side chat over the bottom right corner of the
// session's pane, in place of the Side pane's question view. The header "Side chat" folds it to a chip in the same corner
// or closes it until the next `/btw`; the exchanges are drawn as the view draws them (`Exchange`), each pending one with
// the transcript's own live thinking words, counting ("Thinking · 8s", from ten seconds "Still thinking · 12s"); the
// field asks ("Ask a quick question…", then "Follow up…"; Enter asks, Shift+Enter breaks the line); Clear and "Continue as
// a side thread" are the view's. The chip shows the newest waiting line while an answer is awaited and a dot for one that
// settled unseen. The session's pane mounts it as a layer over the transcript's corner (`corner`: 56 px above the
// transcript's foot, which clears the jump-to-latest control, 12 px from the right, 320 px wide or the pane less 24 px,
// up to 360 px tall); the compact pill, which draws no transcript, in the flow above its composer (`flow`). It draws
// nothing while its session's card is closed. Its state is the window's (side/store.ts, `useBtwCards`), never stored.
// The owner, 2026-12-01: the card over the corner is resized from its free edges (the left, the top and the corner between
// them), and the foot's card from its top edge; one size for every side chat, kept across launches (`btw-size.ts`,
// `BtwResize.tsx`). Undragged, it is as before.
// UX wave U4b (M2; docs/doperpowers/plans/2026-11-15-ux-wave-U4b-composer-integrations.md, decisions 4 and 5, Interfaces
// B): while the card column is drawn for the session the card is the column's foot (`BtwCardFoot`, registered in the
// column's slot), at the column's bottom, as wide as the cards and in their surface, and the corner draws nothing; where
// the column is not drawn for it, the corner draws it as before. One function says which (`useBtwPlace`), so the card is
// drawn once. A move between the two is a remount, as a fold is: what it must keep (the field's text, the start in flight
// and its refusal, the promotion in flight) is the store's.
import { useEffect, useId, useLayoutEffect, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { SideExchange } from '@shared/side/question';
import { Icon, IconButton } from '../app/IconButton';
import { useWindowWidth } from '../app/regions';
import { FIELD } from '../sessions/ui';
import { liveThinkingLabel } from '../transcript/model/copy';
import { duration } from '../transcript/model/time';
import { useTicker } from '../transcript/view/rows/parts';
import { answerFiles, Exchange, SideActions, useSideAsk } from './BtwView';
import { TranscriptActionsProvider } from '../transcript/view/context'; // UX wave U6b-4b (R4): a path in an answer opens for this session
import { SIDE_COPY } from './copy';
import { visibleSessions } from '../session/visibility';
import { useFloatingCard } from '../shell/floating';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { btwCardOf, btwUnseen, closeBtwCard, foldBtwCard, markBtwSeen, openBtwCard, refreshSide, setBtwQuestion, setBtwRefusal, setBtwStarting, sideChildrenShown, sidePaneOf, useBtwCards, useSidePane, waitingSince } from './store';
import { useBtwPlace } from './btw-place';
import { BTW_WIDTH_DEFAULT, useBtwSize } from './btw-size';
import { BtwHandles } from './BtwResize';
import { Tip } from '../ui/tip'; // board ticket 815

const COPY = SIDE_COPY.btw;
export type BtwCardPlacement = 'corner' | 'flow' | 'foot';

// Above the transcript and its jump-to-latest control (z-index 1), below menus, dialogs and toasts (their own layers).
const CORNER = 'absolute right-3 bottom-[56px] z-10';
const SURFACE = 'border border-border-strong bg-bg-overlay text-fg shadow-float';
// At the column's foot the open card is one of the cards: their surface (panel/summary/FloatingCard.tsx).
const CARD_SURFACE = 'border border-border bg-bg-raised text-fg shadow-strip';

export function BtwCard({ appSessionId, placement = 'corner' }: { appSessionId: AppSessionId; placement?: BtwCardPlacement }) {
  const view = useBtwCards((s) => btwCardOf(s, appSessionId).view);
  if (view === 'closed') return null;
  // the compact pane's card is drawn wherever that pane is, as before; the corner's and the foot's ask where the card is
  return placement === 'flow' ? <CardOrChip parent={appSessionId} placement={placement} folded={view === 'folded'} /> : <Placed parent={appSessionId} placement={placement} folded={view === 'folded'} />;
}

/** The card column's foot (`Slots['sessionCardFoot']`): the session's card while its place is the foot. */
export function BtwCardFoot({ appSessionId }: { appSessionId: AppSessionId }) {
  return <BtwCard appSessionId={appSessionId} placement="foot" />;
}

// The corner draws the card while its place is the pane; the foot while it is the foot, in a wrapper at the column's
// bottom (`mt-auto` in the column's full-height wrapper), inset as the cards are and clear of the last one.
function Placed({ parent, placement, folded }: { parent: AppSessionId; placement: 'corner' | 'foot'; folded: boolean }) {
  const place = useBtwPlace(parent);
  if ((place === 'foot') !== (placement === 'foot')) return null;
  const card = <CardOrChip parent={parent} placement={placement} folded={folded} />;
  return placement === 'foot' ? <div className="mt-auto flex shrink-0 flex-col px-1 pt-0.5 pb-1">{card}</div> : card;
}

function CardOrChip({ parent, placement, folded }: { parent: AppSessionId; placement: BtwCardPlacement; folded: boolean }) {
  return folded ? <FoldedChip parent={parent} placement={placement} /> : <OpenCard parent={parent} placement={placement} />;
}

// The waiting line, in the transcript's words (`liveThinkingLabel`, which ends with the time), counting
// once a second on this window's clock. A polite status whose time is a `role="timer"` span, as the transcript's ticking
// lines are (`TickingStatus`), so the tier's change is announced and each second's tick is not; a span, since the chip
// is a button.
function WaitingLine({ parent, exchange, className }: { parent: AppSessionId; exchange: SideExchange; className: string }) {
  const now = useTicker(true);
  const elapsed = Math.max(0, now - waitingSince(parent, exchange));
  const label = liveThinkingLabel(elapsed);
  const time = duration(elapsed);
  return (
    <span role="status" data-btw-waiting="" className={className}>
      {label.slice(0, label.length - time.length)}
      <span role="timer">{time}</span>
    </span>
  );
}

// Whether the session is on screen by the rule the unread mark follows (`visibleSessions`, its layout part: a pane's active
// tab not floated or covered, the child a Side pane draws, the floating card's session), whether or not it has a record (a
// terminal session on another machine has none); the window's focus is not asked. A card in the flow is the compact pill's,
// which is drawn only where it is seen.
function useOnScreen(parent: AppSessionId, placement: BtwCardPlacement): boolean {
  const panes = useSidePane((s) => s.panes);
  useFloatingCard((s) => s.closed); // drawn again when the floating card opens or closes, which `visibleSessions` reads
  useWindowWidth(); // and when the window's width moves, which it reads for a sheet over main
  const onScreen = useLayout((layout) => visibleSessions(layout, new Map([[parent, null as never]]), true, sideChildrenShown({ panes })).has(parent));
  return placement === 'flow' || onScreen;
}

function OpenCard({ parent, placement }: { parent: AppSessionId; placement: BtwCardPlacement }) {
  const question = useBtwCards((s) => btwCardOf(s, parent).question);
  const starting = useBtwCards((s) => btwCardOf(s, parent).starting);
  const refused = useBtwCards((s) => btwCardOf(s, parent).refusal);
  const side = useSideAsk(parent, {
    question,
    setQuestion: (next) => setBtwQuestion(parent, next),
    starting,
    setStarting: (on) => setBtwStarting(parent, on),
    refusal: refused,
    setRefusal: (words) => setBtwRefusal(parent, words),
  });
  const exchanges = useSidePane((s) => sidePaneOf(s, parent).exchanges);
  const onScreen = useOnScreen(parent, placement);
  useEffect(() => {
    if (onScreen) markBtwSeen(parent, exchanges ?? []); // open on screen: every settled one is seen
  }, [parent, exchanges, onScreen]);
  const { log, field, shown, setQuestion, canAsk, note, refusal } = side;
  // The owner, 2026-12-01: the size the person dragged, held to the pane by the classes' caps (the pane less the corner's
  // insets; the column's half at the foot); a side not dragged is the default (320 px wide; the content's height, up to 360).
  const [self, setSelf] = useState<HTMLElement | null>(null);
  const id = useId();
  const sized = placement !== 'flow';
  const w = useBtwSize((s) => s.w);
  const h = useBtwSize((s) => (sized ? s.h : null));
  useEffect(() => {
    if (sized) void useBtwSize.getState().load();
  }, [sized]);
  const box =
    placement === 'corner'
      ? `${CORNER} max-w-[calc(100%-24px)] ${h === null ? 'max-h-[min(360px,calc(100%-68px))]' : 'max-h-[calc(100%-68px)]'} rounded-lg ${SURFACE}`
      : placement === 'foot'
        ? `relative w-full ${h === null ? 'max-h-[min(360px,50vh)]' : 'max-h-[50vh]'} rounded-md ${CARD_SURFACE}`
        : `w-full max-h-[360px] rounded-lg ${SURFACE}`;
  const style = placement === 'corner' ? { width: w ?? BTW_WIDTH_DEFAULT, height: h ?? undefined } : h === null ? undefined : { height: h };
  // As the card is resized, a log at its end stays there, the newest answer in view; one scrolled up keeps its place. Only
  // the person's scrolling says which: a resize's own scroll events (the pin written here, or the offset a viewport's
  // change clamps) are dispatched in the frame after it, so every scroll event until a frame has passed since the last
  // resize is the resize's and leaves the intent as it was.
  const hasLog = shown.length > 0;
  useLayoutEffect(() => {
    const element = log.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let atEnd = true;
    let settling = 0; // the frame request that ends the last resize's scroll events; 0 once it has run
    const read = () => {
      if (settling === 0) atEnd = element.scrollHeight - element.scrollTop - element.clientHeight <= 1;
    };
    read();
    element.addEventListener('scroll', read);
    const observer = new ResizeObserver(() => {
      if (atEnd) element.scrollTop = element.scrollHeight;
      cancelAnimationFrame(settling);
      settling = requestAnimationFrame(() => void (settling = 0));
    });
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', read);
      observer.disconnect();
      cancelAnimationFrame(settling);
    };
  }, [log, hasLog]);
  return (
    <section ref={setSelf} id={id} data-btw-card={placement} aria-label={COPY.card} style={style} className={`${box} flex min-h-0 flex-col overflow-hidden text-ui`}>
      <header className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border pr-1 pl-3">
        <h2 className="m-0 min-w-0 flex-1 truncate text-ui font-semibold">{COPY.card}</h2>
        <IconButton label={COPY.fold} onClick={() => foldBtwCard(parent)}>
          <Icon className="size-3.5">
            <path d="M4 8h8" />
          </Icon>
        </IconButton>
        <IconButton label={COPY.close} onClick={() => closeBtwCard(parent)}>
          <span aria-hidden className="text-ui leading-none">
            ×
          </span>
        </IconButton>
      </header>
      {shown.length > 0 && (
        <div ref={log} role="log" aria-label={COPY.log} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <TranscriptActionsProvider actions={answerFiles(parent)}>
            <ol className="m-0 flex list-none flex-col gap-4 p-0">
              {shown.map((exchange) => (
                <Exchange
                  key={exchange.id}
                  exchange={exchange}
                  canRetry={canAsk}
                  onRetry={() => void side.retry(exchange)}
                  waiting={<WaitingLine parent={parent} exchange={exchange} className="block text-ui-sm text-fg-muted" />}
                />
              ))}
            </ol>
          </TranscriptActionsProvider>
        </div>
      )}
      <div className={`mt-auto flex shrink-0 flex-col gap-2 px-3 py-2.5 ${shown.length > 0 ? 'border-t border-border' : ''}`}>
        {note !== null && <p className="m-0 text-ui-sm text-fg-muted">{note}</p>}
        {refusal !== null && (
          <p role="alert" className="m-0 text-ui-sm break-words text-danger">
            {refusal}
          </p>
        )}
        <textarea
          ref={field}
          aria-label={COPY.field}
          placeholder={shown.length === 0 ? COPY.askFirst : COPY.followUp}
          rows={1}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={side.onKeyDown}
          className={`${FIELD} max-h-24 min-h-[32px] resize-none leading-snug placeholder:text-fg-faint`}
        />
        <SideActions side={side} />
      </div>
      {sized && <BtwHandles card={self} controls={id} placement={placement} />}
    </section>
  );
}

// The folded card: its word, the newest waiting line while an answer is awaited, and a dot for one that settled unseen. It
// lists the log as the open card does, at its mount and when the session's process changes (the panel's finding 8): a
// remote session forgotten while no pane drew it opens again with no `remote.reopened`, and an answer that settled then
// would otherwise wait for the card's opening.
function FoldedChip({ parent, placement }: { parent: AppSessionId; placement: BtwCardPlacement }) {
  const process = useSessions((s) => s.engine.get(parent)?.process ?? null);
  useEffect(() => void refreshSide(parent), [parent, process]);
  const exchanges = useSidePane((s) => sidePaneOf(s, parent).exchanges) ?? [];
  const unseen = useBtwCards((s) => btwUnseen(btwCardOf(s, parent), exchanges));
  const awaited = exchanges.findLast((e) => e.state === 'pending');
  const place = placement === 'corner' ? CORNER : 'self-end';
  return (
    <Tip content={COPY.unfold} description={COPY.unfold}>
      <button
        type="button"
        data-btw-chip={placement}
        aria-label={COPY.card}
        onClick={() => openBtwCard(parent)}
        className={`${place} inline-flex h-7 max-w-[calc(100%-24px)] items-center gap-2 rounded-full px-3 text-ui-sm outline-accent hover:bg-bg-hover focus-visible:outline-2 ${SURFACE}`}
      >
        <span className="shrink-0">{COPY.card}</span>
        {awaited !== undefined && <WaitingLine parent={parent} exchange={awaited} className="min-w-0 truncate text-fg-muted" />}
        {unseen && <span data-btw-unseen="" role="img" aria-label={COPY.unseen} className="block size-[5px] shrink-0 rounded-full bg-info" />}
      </button>
    </Tip>
  );
}
