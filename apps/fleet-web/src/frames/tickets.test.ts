// The page's half of a frame's hand-off (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; acceptance
// 8): which "ready" it answers, with what, and how often. The browser drives the same two messages in real frames
// (e2e/frames.spec.ts).
import { describe, expect, it } from 'vitest';
import { FrameTickets, type FrameSlot } from './tickets';

const FRAMES = 'https://frames.test';
/** A frame's window, recording what it is posted. */
const windowOf = () => {
  const posted: Array<{ message: unknown; targetOrigin: string }> = [];
  return { posted, postMessage: (message: unknown, targetOrigin: string) => void posted.push({ message, targetOrigin }) };
};

function page() {
  const slots: FrameSlot[] = [];
  const tickets = new FrameTickets(FRAMES, () => slots);
  /** An iframe the page made at `src`, and its window. */
  const make = (src: string) => {
    const contentWindow = windowOf();
    slots.push({ src, contentWindow });
    return contentWindow;
  };
  return { tickets, make };
}
const ready = (ticket: string) => ({ fleetFrame: 1, ready: ticket });

describe('the page’s half of the hand-off', () => {
  it('mints a ticket of sixteen random bytes and the frame’s address under it', () => {
    const { tickets } = page();
    const one = tickets.mint('<p>a</p>');
    const two = tickets.mint('<p>a</p>');
    expect(one.ticket).toMatch(/^[A-Za-z0-9_-]{22}$/); // sixteen bytes, base64url as the protocol writes bytes
    expect(one.src).toBe(`${FRAMES}/#${one.ticket}`);
    expect(two.ticket).not.toBe(one.ticket);
  });

  it('answers the frame it made for a ticket, once, with that ticket’s document and to any origin', () => {
    const { tickets, make } = page();
    const { ticket, src } = tickets.mint('<p>block</p>');
    const frame = make(src);
    expect(tickets.receive({ source: frame, origin: 'null', data: ready(ticket) })).toBe(true);
    expect(frame.posted).toEqual([{ message: { fleetFrame: 1, ticket, document: '<p>block</p>' }, targetOrigin: '*' }]);
    expect(tickets.receive({ source: frame, origin: 'null', data: ready(ticket) })).toBe(false);
    expect(frame.posted).toHaveLength(1);
  });

  it('answers nothing to a window that is not the frame made for that ticket', () => {
    const { tickets, make } = page();
    const one = tickets.mint('<p>one</p>');
    const two = tickets.mint('<p>two</p>');
    const first = make(one.src);
    const second = make(two.src);
    const stranger = windowOf(); // a window the page did not make, a popup's or another frame's
    expect(tickets.receive({ source: stranger, origin: 'null', data: ready(one.ticket) })).toBe(false);
    expect(tickets.receive({ source: second, origin: 'null', data: ready(one.ticket) })).toBe(false); // the frame of another ticket
    expect(stranger.posted).toEqual([]);
    expect(second.posted).toEqual([]);
    // The ticket is still held for its own frame.
    expect(tickets.receive({ source: first, origin: 'null', data: ready(one.ticket) })).toBe(true);
  });

  it('answers nothing to a frame whose window has another origin than the frame host’s opaque one', () => {
    const { tickets, make } = page();
    const { ticket, src } = tickets.mint('<p>block</p>');
    const frame = make(src);
    for (const origin of ['https://frames.test', 'https://site.test', 'https://other.test']) {
      expect(tickets.receive({ source: frame, origin, data: ready(ticket) }), origin).toBe(false);
    }
    expect(frame.posted).toEqual([]);
  });

  it('never answers a ticket released before its frame was ready, nor one it never minted, nor a message of another shape', () => {
    const { tickets, make } = page();
    const { ticket, src } = tickets.mint('<p>block</p>');
    const frame = make(src);
    tickets.release(ticket);
    expect(tickets.receive({ source: frame, origin: 'null', data: ready(ticket) })).toBe(false);
    const other = tickets.mint('<p>other</p>');
    const its = make(other.src);
    for (const data of [ready('A'.repeat(22)), { fleetFrame: 2, ready: other.ticket }, { ready: other.ticket }, { fleetFrame: 1, ready: 7 }, null, other.ticket]) {
      expect(tickets.receive({ source: its, origin: 'null', data }), JSON.stringify(data)).toBe(false);
    }
    expect([...frame.posted, ...its.posted]).toEqual([]);
  });
});
