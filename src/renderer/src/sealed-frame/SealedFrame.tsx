// The sealed frame component (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §36;
// Y24, Y27, Y30, Y31; J2 b, c; J6's third condition). Neutral: it imports R/ui's tokens and @shared/sealed-frame, nothing
// of the board or the question sheet, and takes what it needs of a surface through SealedFrameHost.
//
// One block of HTML in a frame of its own: the component composes the frame's document (`sealedDocument`), asks its host
// for an address that serves it, and frames that address in an `<iframe sandbox="allow-scripts">` with no referrer. The
// sandbox repeats what the document's policy says, so the frame is sealed before its response arrives. A frame is never
// given its document by `srcdoc`, a `blob:` or a `data:` address: those inherit the parent's policy and, without a
// sandbox, its origin.
// - Its size: as wide as its place, and as tall as its document reports, held to 16 to 1,200 px (past which it scrolls
//   inside); 16 px until it reports (K35). A height is taken only from the frame's own window, and only in its shape;
//   a frame not laid out yet reports 0, which counts as a report and leaves its place as it is.
// - Its life: an address is minted at every mount and for every new document (a theme changed makes the document
//   again), and released when the frame unmounts or its document changes; none is reused. An address is framed only
//   where its scheme is `http:`, `https:` or `maws-artifact:`, whatever the host gave. A mint that is not answered with
//   one within FRAME_REPORT_MS, or whose frame has not reported within FRAME_REPORT_MS of its address (a ticket dropped as
//   its credential's oldest answers 404, which runs no script), is followed by one more, in a new element (the first's
//   window can report nothing for it), and where that fails too the fallback is drawn. A frame is mounted only while its
//   place is near the view, and unmounted, its address released, when the place leaves; its place keeps the last height
//   it reported, and the frame is made again, with a new mint, on return.
// - Its links (Y27): the document's script posts the address of every link pressed in it. The component opens one only
//   from its own frame's window, where the address parses as `http:` or `https:`, `isLocalAddress` does not call it
//   local, the frame's element is the active element (which a press inside the frame makes it, and a press elsewhere,
//   on the note field, does not), the press's activation is live, and the frame is not spent. One press, one open: an
//   open spends the frame, and the mark clears only when focus is seen to leave the frame and come back (another
//   element of the page focused, or the window blurred and then focused, as a link opened in the browser does). Anything
//   else opens nothing, silently.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { FRAME_HEIGHT_MIN, readMessage, sealedDocument, type FrameTheme } from '@shared/sealed-frame/document';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import { isLocalAddress } from '@shared/sealed-frame/local-address';
import { useNear } from './near';

/** How long a frame's address may stand with no height reported before it is minted again, once (Y30). */
export const FRAME_REPORT_MS = 10_000;
const MINTS = 2; // the first address, and one more where the first never reported

export interface SealedFrameProps {
  html: string; // the block, as written
  n: number; // its number among its surface's frames, which its posts carry
  host: SealedFrameHost | null; // null: the surface has no way to frame, and the fallback is drawn
  theme: FrameTheme;
  fallback: ReactNode; // drawn where the frame cannot be had (the board: its source, under "Not run here.")
}

export function SealedFrame({ html, n, host, theme, fallback }: SealedFrameProps) {
  const frameDocument = useMemo(() => sealedDocument(html, theme, n), [html, theme, n]);
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const near = useNear(place);
  const [height, setHeight] = useState(FRAME_HEIGHT_MIN);
  const [failed, setFailed] = useState<string | null>(null); // the document whose frame could not be had
  if (host === null || failed === frameDocument) return <>{fallback}</>;
  return (
    <div ref={setPlace} data-sealed-frame={n} className="my-2 w-full" style={{ height }}>
      {near && <Frame key={frameDocument} frameDocument={frameDocument} n={n} host={host} onHeight={setHeight} onFailed={() => setFailed(frameDocument)} />}
    </div>
  );
}

interface FrameProps {
  frameDocument: string;
  n: number;
  host: SealedFrameHost;
  onHeight(height: number): void;
  onFailed(): void;
}

// One document's frame, for as long as it is mounted: its attempts, each of its MINTS a mint of its own in an element of
// its own, so nothing the retired one's window posts reaches the next
function Frame({ frameDocument, n, host, onHeight, onFailed }: FrameProps) {
  const [mint, setMint] = useState(1);
  const failed = useRef(onFailed); // the latest, so a render of the place's own (a height reported) mints nothing anew
  useEffect(() => {
    failed.current = onFailed;
  });
  const expired = useCallback(() => {
    if (mint < MINTS) setMint(mint + 1);
    else failed.current();
  }, [mint]);
  return <Attempt key={mint} frameDocument={frameDocument} n={n} host={host} onHeight={onHeight} onExpired={expired} />;
}

// The schemes a frame's address may have: its host's own, none of which takes its parent's origin or policy (a `blob:`,
// a `data:`, an `about:` address and `srcdoc` do)
const FRAMED_SCHEMES = new Set(['http:', 'https:', 'maws-artifact:']);
function framable(url: string): boolean {
  try {
    return FRAMED_SCHEMES.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

interface AttemptProps {
  frameDocument: string;
  n: number;
  host: SealedFrameHost;
  onHeight(height: number): void;
  onExpired(): void;
}

// One mint and its frame: asked once, released when let go, and over (`onExpired`) where the host gives no address it
// may frame, or gives none, or none it reports at, within FRAME_REPORT_MS of the ask and of the address
function Attempt({ frameDocument, n, host, onHeight, onExpired }: AttemptProps) {
  const element = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const reported = useRef(false);
  const expired = useRef(onExpired);
  useEffect(() => {
    expired.current = onExpired;
  });

  useEffect(() => {
    let live = true;
    let release: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = () => {
      if (!live) return;
      live = false;
      clearTimeout(timer);
      expired.current();
    };
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!reported.current) over();
      }, FRAME_REPORT_MS);
    };
    wait(); // the mint's own bound
    host.frame(frameDocument).then(
      (minted) => {
        if (!minted.ok) return over();
        if (!live || !framable(minted.url)) {
          minted.release();
          return over();
        }
        release = minted.release;
        setUrl(minted.url);
        wait();
      },
      () => over(),
    );
    return () => {
      live = false;
      clearTimeout(timer);
      release?.();
    };
  }, [host, frameDocument]);

  useFrameMessages(element, reported, n, host, onHeight);

  if (url === null) return null;
  return <iframe ref={element} src={url} sandbox="allow-scripts" referrerPolicy="no-referrer" className="block h-full w-full border-0 bg-transparent" />;
}

// The frame's two messages, from its own window alone: a height (marked `reported`), and an address a press in it asked
// to open (Y27)
function useFrameMessages(element: RefObject<HTMLIFrameElement | null>, reported: RefObject<boolean>, n: number, host: SealedFrameHost, onHeight: (height: number) => void): void {
  const latest = useRef(onHeight);
  useEffect(() => {
    latest.current = onHeight;
  });
  useEffect(() => {
    let spent = false; // an open was made, and focus has not been seen to leave the frame and come back since
    let blurred = false; // the window lost focus since the open
    const open = (address: string) => {
      const frame = element.current;
      let url: URL;
      try {
        url = new URL(address);
      } catch {
        return;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      if (isLocalAddress(url) || frame === null || document.activeElement !== frame) return;
      if ((navigator as { userActivation?: { isActive: boolean } }).userActivation?.isActive !== true || spent) return;
      spent = true;
      blurred = false;
      host.open(url.href);
    };
    const heard = (event: MessageEvent) => {
      const frame = element.current;
      if (frame === null || event.source === null || event.source !== frame.contentWindow) return;
      const message = readMessage(event.data, n);
      if (message === null) return;
      if ('height' in message) {
        reported.current = true;
        if (message.height > 0) latest.current(message.height); // 0: it runs and is not laid out yet, so its place keeps its height
      } else open(message.open);
    };
    const focusedElsewhere = (event: FocusEvent) => {
      if (event.target !== element.current) spent = false;
    };
    const windowBlurred = () => {
      if (spent) blurred = true;
    };
    const windowFocused = () => {
      if (spent && blurred) spent = false;
    };
    addEventListener('message', heard);
    document.addEventListener('focusin', focusedElsewhere);
    addEventListener('blur', windowBlurred);
    addEventListener('focus', windowFocused);
    return () => {
      removeEventListener('message', heard);
      document.removeEventListener('focusin', focusedElsewhere);
      removeEventListener('blur', windowBlurred);
      removeEventListener('focus', windowFocused);
    };
  }, [element, reported, n, host]);
}
