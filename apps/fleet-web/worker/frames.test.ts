// The frame's half of the hand-off (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; acceptance 8),
// run over a window of its own making: the one document it writes, and from whom. The browser proves the same script in
// a real frame (e2e/frames.spec.ts).
import { describe, expect, it } from 'vitest';
import { frameScript, type FrameWindow } from './frames';

const SITE = 'https://site.test';
type Listener = Parameters<FrameWindow['addEventListener']>[1];

/** A window framed by `parent`, at `hash`, recording what it writes. */
function framed(hash: string) {
  const written: string[] = [];
  const listeners: Listener[] = [];
  const parent = { postMessage: () => {} };
  const frame: FrameWindow = {
    parent,
    location: { hash },
    document: { open: () => written.push('<open>'), write: (html) => written.push(html), close: () => written.push('<close>') },
    addEventListener: (_type, listener) => void listeners.push(listener),
  };
  const deliver = (event: { source: unknown; origin: string; data: unknown }) => listeners.forEach((listener) => listener(event));
  return { frame, parent, written, deliver };
}

describe('the frame’s script', () => {
  it('writes one document, from its parent at the site’s origin carrying its own ticket, and nothing else', () => {
    const { frame, parent, written, deliver } = framed('#t1');
    frameScript(SITE, frame);
    const document = { fleetFrame: 1, ticket: 't1', document: '<p>block</p>' };
    deliver({ source: {}, origin: SITE, data: document }); // a window that is not its parent
    deliver({ source: parent, origin: 'https://other.test', data: document }); // its parent, at another origin
    deliver({ source: parent, origin: 'null', data: document });
    deliver({ source: parent, origin: SITE, data: { ...document, ticket: 't2' } }); // another ticket
    deliver({ source: parent, origin: SITE, data: { ...document, fleetFrame: 2 } });
    deliver({ source: parent, origin: SITE, data: { fleetFrame: 1, ticket: 't1', document: 7 } });
    deliver({ source: parent, origin: SITE, data: null });
    deliver({ source: parent, origin: SITE, data: '<p>block</p>' });
    expect(written).toEqual([]);
    deliver({ source: parent, origin: SITE, data: document });
    expect(written).toEqual(['<open>', '<p>block</p>', '<close>']);
    deliver({ source: parent, origin: SITE, data: { ...document, document: '<p>again</p>' } });
    expect(written).toEqual(['<open>', '<p>block</p>', '<close>']);
  });
});
