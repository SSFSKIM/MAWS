// The page's frames as B7's `SealedFrameHost` (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7's
// shared decisions): `frame` mints a ticket for the document and answers the frame host's address for it,
// `<SiteInfo.frames>/#<ticket>`, which only a fragment marks, so nothing of the document leaves the browser; `release`
// forgets the ticket, so a frame that is ready after it is answered nothing; `open` takes a web link the component has
// already checked (Y27). The hand-off itself is FrameTickets' (tickets.ts).
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import { FrameTickets, type FrameMessage } from './tickets';

/** A web link opened in a new tab with no opener and no referrer. */
export const openTab = (href: string): void => void window.open(href, '_blank', 'noopener,noreferrer');

/** The components' frame host over the page's tickets. */
export function sealedFrameHost(tickets: Pick<FrameTickets, 'mint' | 'release'>, open: (href: string) => void = openTab): SealedFrameHost {
  return {
    frame: async (document) => {
      const { ticket, src } = tickets.mint(document);
      return { ok: true, url: src, release: () => tickets.release(ticket) };
    },
    open,
  };
}

/** What the page's frames are made under: the window whose iframes and messages they are. */
export type FrameWindow = {
  addEventListener(type: 'message', listener: (event: FrameMessage) => void): void;
  removeEventListener(type: 'message', listener: (event: FrameMessage) => void): void;
  document: { querySelectorAll(selector: 'iframe'): Iterable<{ readonly src: string; readonly contentWindow: unknown }> };
};

/** The page's one frame host: tickets for the frame origin, each "ready" the window hears answered by them, until `stop`. */
export function pageFrames(frameOrigin: string, win: FrameWindow = window, open?: (href: string) => void): { host: SealedFrameHost; stop(): void } {
  const tickets = new FrameTickets(frameOrigin, () => win.document.querySelectorAll('iframe'));
  const heard = (event: FrameMessage) => void tickets.receive(event);
  win.addEventListener('message', heard);
  return { host: sealedFrameHost(tickets, open), stop: () => win.removeEventListener('message', heard) };
}
