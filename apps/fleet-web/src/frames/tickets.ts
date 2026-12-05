// The page's half of a frame's hand-off (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; the
// composite's D9): a block of HTML runs on the frame host, never on the site's origin, and the page gives it to the frame
// in the browser, so nothing of it is sent to that host. A frame's address is `<frame origin>/#<ticket>`; the frame
// posts "ready" with its ticket (worker/frames.ts), and the page answers that once, to the frame it made for it. M7 gives
// this to the components as B7's `SealedFrameHost`.
import type { FrameDocument, FrameReady } from '../../worker/frames';

/** What the page reads of an iframe: its address and its window. */
export type FrameSlot = { readonly src: string; readonly contentWindow: unknown };
/** A message the page's window received. */
export type FrameMessage = { readonly source: unknown; readonly origin: string; readonly data: unknown };

const TICKET_BYTES = 16;
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export class FrameTickets {
  private readonly held = new Map<string, { src: string; document: string }>();

  /** `frames` reads the page's iframes now (`document.querySelectorAll('iframe')` in the page). */
  constructor(
    private readonly frameOrigin: string,
    private readonly frames: () => Iterable<FrameSlot>,
  ) {}

  /** A ticket for `document`, held until its frame is answered or the ticket is released, and the frame's address. */
  mint(document: string): { ticket: string; src: string } {
    const ticket = hex(crypto.getRandomValues(new Uint8Array(TICKET_BYTES)));
    const src = `${this.frameOrigin}/#${ticket}`;
    this.held.set(ticket, { src, document });
    return { ticket, src };
  }

  /** Forgets a ticket: a frame that is ready after it is answered nothing. */
  release(ticket: string): void {
    this.held.delete(ticket);
  }

  /**
   * Answers a frame's "ready", once: only for a ticket held, and only to a window that is the content window of an
   * iframe of the page whose address is the one minted for that ticket, which at that moment has run only the frame
   * host's own script. The ticket is forgotten before the document is posted, so a second "ready" finds nothing. The
   * document goes with '*': the frame's origin is opaque and cannot be named; the window is what stands for it.
   * Answers whether it posted.
   */
  receive(message: FrameMessage): boolean {
    const data = message.data as Partial<FrameReady> | null;
    if (message.origin !== 'null' || data === null || typeof data !== 'object' || data.fleetFrame !== 1 || typeof data.ready !== 'string') return false;
    const ticket = data.ready;
    const held = this.held.get(ticket);
    if (!held || message.source === null) return false;
    const made = [...this.frames()].some((frame) => frame.src === held.src && frame.contentWindow === message.source);
    if (!made) return false;
    this.held.delete(ticket);
    const answer: FrameDocument = { fleetFrame: 1, ticket, document: held.document };
    (message.source as { postMessage(message: FrameDocument, targetOrigin: string): void }).postMessage(answer, '*');
    return true;
  }
}
