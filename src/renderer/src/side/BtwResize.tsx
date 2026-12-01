// The side chat card's handles (the owner, 2026-12-01; the size and its bounds are `btw-size.ts`'s). Over the pane's
// corner the card is anchored at its bottom right, so it is resized from its free edges, the left and the top, and the
// corner between them; at the card column's foot it keeps the column's width and its top edge sets its height, the cards
// above it giving way as the column's list scrolls. Each edge is the app's one resizer (`Resizer`: a separator with the
// pane resizers' keys, a pointer drag with capture and no text selected, a double-click or Enter back to the default);
// the corner, which moves both sides and so is no separator, is a pointer handle beside them that the keyboard leaves to
// the two edges. A press anywhere on a handle selects no text, and the drag survives the pointer leaving the card.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { dragEnded, dragStarted, Resizer } from '../app/Resizer';
import { BTW_HEIGHT_CAP, BTW_MIN, BTW_WIDTH_DEFAULT, btwBounds, clampTo, useBtwSize, type Bounds } from './btw-size';
import { SIDE_COPY } from './copy';

const COPY = SIDE_COPY.btw;

type Size = { width: number; height: number };
type Measured = { card: Size; pane: Size; viewport: number };

// The card's drawn size, its pane's (the card's parent: the positioned box over the transcript, or the column's foot) and
// the window's height (the foot's cap is half of it), measured after every layout change of any. The card is handed over
// once mounted (its ref's state, set after the handles' own layout effects have run).
function useMeasured(element: HTMLElement | null): Measured | null {
  const [measured, setMeasured] = useState<Measured | null>(null);
  useLayoutEffect(() => {
    const pane = element?.parentElement;
    if (!element || !pane) return;
    const measure = () =>
      setMeasured((was) => {
        const next = { card: { width: element.offsetWidth, height: element.offsetHeight }, pane: { width: pane.clientWidth, height: pane.clientHeight }, viewport: window.innerHeight };
        return was && JSON.stringify(was) === JSON.stringify(next) ? was : next;
      });
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    observer?.observe(pane);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [element]);
  return measured;
}

export function BtwHandles({ card, controls, placement }: { card: HTMLElement | null; controls: string; placement: 'corner' | 'foot' }) {
  const measured = useMeasured(card);
  const w = useBtwSize((s) => s.w);
  const h = useBtwSize((s) => s.h);
  if (measured === null) return null;
  // At the foot the height's cap is the column's half (`max-h-[50vh]` on the card), as before; the width is the column's.
  const footMax = Math.floor(measured.viewport / 2);
  const bounds = placement === 'corner' ? btwBounds(measured.pane) : { w: { min: 0, max: 0 }, h: { min: Math.min(BTW_MIN.h, footMax), max: footMax } };
  // Undragged, the height is the content's; a drag or a key starts from the drawn height, held to the bounds.
  const width = clampTo(w ?? BTW_WIDTH_DEFAULT, bounds.w);
  const height = clampTo(h ?? measured.card.height, bounds.h);
  const { resize, reset } = useBtwSize.getState();
  return (
    <>
      {placement === 'corner' && (
        <Resizer label={COPY.resizeWidth} controls={controls} orientation="vertical" value={width} min={bounds.w.min} max={bounds.w.max} defaultValue={BTW_WIDTH_DEFAULT} grow={-1} onChange={(next) => resize({ w: next })} onReset={reset} className="absolute inset-y-0 left-0" />
      )}
      <Resizer label={COPY.resizeHeight} controls={controls} orientation="horizontal" value={height} min={bounds.h.min} max={bounds.h.max} defaultValue={BTW_HEIGHT_CAP} grow={-1} onChange={(next) => resize({ h: next })} onReset={reset} className="absolute inset-x-0 top-0" />
      {placement === 'corner' && <CornerHandle width={width} height={height} bounds={bounds} />}
    </>
  );
}

// The top left corner: a drag moves both free edges, as each edge's drag moves its own. A side is written once its drawn
// size has moved from where the drag began, so a side the drag leaves (or the pane's cap holds still) keeps what is
// stored: a width held smaller by a narrow pane, a height that is the content's.
function CornerHandle({ width, height, bounds }: { width: number; height: number; bounds: { w: Bounds; h: Bounds } }) {
  const drag = useRef<{ pointerId: number; x: number; y: number; width: number; height: number; movedX: boolean; movedY: boolean } | null>(null);
  // a handle removed mid-drag (the card folded or closed) takes its drag off the window's count, as a separator does
  useEffect(
    () => () => {
      if (!drag.current) return;
      drag.current = null;
      dragEnded();
    },
    [],
  );
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    dragEnded();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return (
    <div
      aria-hidden
      data-btw-resize="corner"
      onDoubleClick={() => useBtwSize.getState().reset()}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault(); // no text selection while dragging
        event.currentTarget.setPointerCapture?.(event.pointerId);
        if (!drag.current) dragStarted();
        drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, width, height, movedX: false, movedY: false };
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (current?.pointerId !== event.pointerId) return;
        // anchored at the bottom right: left and up grow it
        const w = clampTo(current.width - (event.clientX - current.x), bounds.w);
        const h = clampTo(current.height - (event.clientY - current.y), bounds.h);
        current.movedX ||= w !== current.width;
        current.movedY ||= h !== current.height;
        useBtwSize.getState().resize({ ...(current.movedX && { w }), ...(current.movedY && { h }) });
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      className="absolute top-0 left-0 z-20 size-3 cursor-nwse-resize touch-none [-webkit-app-region:no-drag]"
    />
  );
}
