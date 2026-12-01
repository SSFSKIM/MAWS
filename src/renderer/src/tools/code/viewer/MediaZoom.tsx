// P2-F W-V (L95, §2 item 6): the sizing of an image or a video in its viewer, shared by the file viewer's image (the
// Files route and a delivered image) and the artifact viewer's video. The view owns a `useMediaZoom` and draws its
// media inside `ZoomStage`, which measures the pane (a ResizeObserver on the stage's content box) and lays the media out
// at `drawn`; `ZoomControls` are the view's bar controls: zoom out, the scale, zoom in, actual size and fit. Fit, the
// default, follows the pane as it resizes; a zoom keeps the point at the pane's centre where it was.
//
// The owner, 2026-12-01: a trackpad pinch over the stage, or a ⌘ or Ctrl scroll wheel, zooms continuously (`pinchedScale`)
// and keeps the point under the pointer where it is (`anchorShift`); it leaves fit, and − and + go on from it to the next
// rung. The stage's wheel listener is not passive, so it can take such a wheel from the page; every other wheel is left
// alone, and a plain scroll pans the stage as before. The app's window has no zoom of its own to take a pinch: Electron's
// visual zoom is off unless a page asks for it (`setVisualZoomLevelLimits`, which nothing here calls), and the window's
// webContents has no `zoom-changed` handler (only the in-app browser's pages do), so a pinch elsewhere zooms nothing.
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Tip } from '../../../ui/tip';
import { VIEWER_COPY } from '../copy';
import { anchorShift, drawnSize, fitScale, pinchedScale, ZOOM_STEPS, zoomedIn, zoomedOut, type Size, type Zoom } from './zoom';

export interface MediaZoom {
  zoom: Zoom;
  scale: number | null; // null until both the media's natural size and the pane's are known
  fit: number | null; // the scale fit would draw at
  drawn: Size | null;
  attachStage(element: HTMLDivElement | null): void; // the stage's ref callback
  setMedia(size: Size): void; // the media's natural size, from its load (an image) or its metadata (a video)
  set(zoom: Zoom): void;
  zoomIn(): void;
  zoomOut(): void;
}

// `key` names what is shown: a new one starts at fit again with no size known.
export function useMediaZoom(key: string): MediaZoom {
  const [zoomed, setZoomed] = useState<{ key: string; zoom: Zoom }>({ key, zoom: 'fit' });
  const [natural, setNatural] = useState<{ key: string; size: Size } | null>(null);
  const [box, setBox] = useState<Size | null>(null);
  const zoom = zoomed.key === key ? zoomed.zoom : 'fit';
  const media = natural?.key === key ? natural.size : null;

  // the stage: measured while mounted, scrolled by a zoom, and zoomed by a pinch (`pinch`, this render's handler)
  const stage = useRef<HTMLDivElement | null>(null);
  const pinch = useRef<(event: WheelEvent) => void>(() => {});
  const attachStage = useCallback((element: HTMLDivElement | null) => {
    stage.current = element;
    if (element === null) return;
    const onWheel = (event: WheelEvent) => pinch.current(event);
    element.addEventListener('wheel', onWheel, { passive: false });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer?.observe(element);
    return () => {
      element.removeEventListener('wheel', onWheel);
      observer?.disconnect();
      stage.current = null;
    };
  }, []);

  // A button's zoom keeps the pane's centre: its place as fractions of the scrolled content, taken before the zoom. A pinch
  // keeps the point under the pointer: the pointer, and its place as fractions of the media's box (the stage's one child).
  // Each is restored once the zoom has drawn, and dropped with every zoom drawn, one that ends at the scale it began from
  // too (the effect follows the state, not the scale). `pinched`: the scale a pinch has reached ahead of its render, so the
  // events of one frame compound.
  const centre = useRef<{ x: number; y: number } | null>(null);
  const anchor = useRef<{ x: number; y: number; atX: number; atY: number } | null>(null);
  const pinched = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = centre.current;
    const pinned = anchor.current;
    const element = stage.current;
    centre.current = null;
    anchor.current = null;
    pinched.current = null;
    if (element === null) return;
    const drawnBox = pinned && element.firstElementChild?.getBoundingClientRect();
    if (pinned && drawnBox) {
      element.scrollLeft += anchorShift(pinned.x, pinned.atX, drawnBox.left, drawnBox.width);
      element.scrollTop += anchorShift(pinned.y, pinned.atY, drawnBox.top, drawnBox.height);
    } else if (at !== null) {
      element.scrollLeft = at.x * element.scrollWidth - element.clientWidth / 2;
      element.scrollTop = at.y * element.scrollHeight - element.clientHeight / 2;
    }
  }, [zoomed]);

  const fit = media !== null && box !== null && box.width > 0 && box.height > 0 ? fitScale(media, box) : null;
  const scale = fit === null ? null : zoom === 'fit' ? fit : zoom;
  useLayoutEffect(() => {
    pinch.current = (event) => {
      if (!event.ctrlKey && !event.metaKey) return; // a plain scroll pans the stage
      event.preventDefault(); // nothing else zooms or scrolls for it
      const from = pinched.current ?? scale;
      if (from === null) return;
      const next = pinchedScale(from, event.deltaY, event.deltaMode);
      if (next === from) return;
      const media = stage.current?.firstElementChild?.getBoundingClientRect();
      if (anchor.current === null && media && media.width > 0 && media.height > 0) {
        anchor.current = { x: event.clientX, y: event.clientY, atX: (event.clientX - media.left) / media.width, atY: (event.clientY - media.top) / media.height };
      }
      pinched.current = next;
      setZoomed({ key, zoom: next });
    };
  });
  const set = (next: Zoom) => {
    const element = stage.current;
    if (element !== null && element.scrollWidth > 0 && element.scrollHeight > 0) {
      centre.current = { x: (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth, y: (element.scrollTop + element.clientHeight / 2) / element.scrollHeight };
    }
    setZoomed({ key, zoom: next });
  };
  return {
    zoom,
    scale,
    fit,
    drawn: media !== null && scale !== null ? drawnSize(media, scale) : null,
    attachStage,
    setMedia: (size) => {
      if (size.width > 0 && size.height > 0) setNatural({ key, size });
    },
    set,
    zoomIn: () => {
      if (scale !== null) set(zoomedIn(scale));
    },
    zoomOut: () => {
      if (scale !== null) set(zoomedOut(scale));
    },
  };
}

// The scrolling pane the media draws in: centred while it fits, scrolled from its edge when larger than the pane. Its one
// child is the media, whose box a pinch keeps under the pointer.
export function ZoomStage({ zoom, className = '', children }: { zoom: MediaZoom; className?: string; children: ReactNode }) {
  const { attachStage, zoom: level } = zoom;
  return (
    <div ref={attachStage} data-zoom-stage="" data-zoom={String(level)} className={`flex min-h-0 overflow-auto p-4 ${className}`}>
      {children}
    </div>
  );
}

// The media element's size and placement in the stage: the drawn size once known, else bounded by the pane.
export function zoomedMedia(zoom: MediaZoom): { className: string; style: CSSProperties | undefined } {
  return zoom.drawn === null
    ? { className: 'm-auto max-h-full max-w-full', style: undefined }
    : { className: 'm-auto max-w-none shrink-0', style: { width: zoom.drawn.width, height: zoom.drawn.height } };
}

const control = 'rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 aria-pressed:bg-bg-active aria-pressed:text-fg disabled:text-fg-faint disabled:hover:bg-transparent';

// The zoom group wraps among its own buttons in a bar narrower than it, so Fit stays reachable (scale review D
// scalpel-4#1, review round 1); its bars grow a line rather than clipping.
export function ZoomControls({ zoom }: { zoom: MediaZoom }) {
  const { scale } = zoom;
  const top = ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return (
    <span role="group" aria-label={VIEWER_COPY.zoom} className="flex min-w-0 flex-wrap items-center gap-1 whitespace-nowrap">
      <Tip content={VIEWER_COPY.zoomOut}>
        <button type="button" className={control} aria-label={VIEWER_COPY.zoomOut} disabled={scale === null || scale <= ZOOM_STEPS[0]} onClick={zoom.zoomOut}>
          −
        </button>
      </Tip>
      <span data-zoom-percent="" className="min-w-[4ch] text-center text-ui-sm text-fg-muted tabular-nums">
        {scale === null ? '' : VIEWER_COPY.zoomPercent(scale)}
      </span>
      <Tip content={VIEWER_COPY.zoomIn}>
        <button type="button" className={control} aria-label={VIEWER_COPY.zoomIn} disabled={scale === null || scale >= top} onClick={zoom.zoomIn}>
          +
        </button>
      </Tip>
      <button type="button" className={control} aria-pressed={zoom.zoom === 1} disabled={scale === null} onClick={() => zoom.set(1)}>
        {VIEWER_COPY.actualSize}
      </button>
      <button type="button" className={control} aria-pressed={zoom.zoom === 'fit'} disabled={scale === null} onClick={() => zoom.set('fit')}>
        {VIEWER_COPY.fit}
      </button>
    </span>
  );
}
