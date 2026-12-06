// The frame's half of the hand-off (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2; acceptance 8),
// run over a window of its own making: what it tells its parent, and the one document it writes. The browser proves the
// same script in a real frame (e2e/frames.spec.ts).
import { describe, expect, it } from 'vitest';
import { frameDocument, frameScript, type FrameWindow } from './frames';

const SITE = 'https://site.test';
type Sent = { message: unknown; targetOrigin: string };
type Listener = Parameters<FrameWindow['addEventListener']>[1];

/** A window framed by `parent` (itself for a top window), at `hash`, recording what it posts and writes. */
function framed(hash: string, top = false) {
  const posted: Sent[] = [];
  const written: string[] = [];
  const listeners: Listener[] = [];
  const parent = { postMessage: (message: unknown, targetOrigin: string) => posted.push({ message, targetOrigin }) };
  const frame: FrameWindow & { postMessage(message: unknown, targetOrigin: string): void } = {
    parent: null,
    location: { hash },
    document: { open: () => written.push('<open>'), write: (html) => written.push(html), close: () => written.push('<close>') },
    addEventListener: (_type, listener) => void listeners.push(listener),
    postMessage: (message, targetOrigin) => posted.push({ message, targetOrigin }),
  };
  (frame as { parent: unknown }).parent = top ? frame : parent;
  const deliver = (event: { source: unknown; origin: string; data: unknown }) => listeners.forEach((listener) => listener(event));
  return { frame, parent, posted, written, listeners, deliver };
}

describe('the frame’s script', () => {
  it('in a window of its own does nothing: it posts nothing and listens for nothing', () => {
    const { frame, posted, listeners } = framed('#t1', true);
    frameScript(SITE, frame);
    expect(posted).toEqual([]);
    expect(listeners).toEqual([]);
  });

  it('with no ticket in its address does nothing', () => {
    const { frame, posted, listeners } = framed('');
    frameScript(SITE, frame);
    expect(posted).toEqual([]);
    expect(listeners).toEqual([]);
  });

  it('tells its parent it is ready, addressed to the site’s origin alone', () => {
    const { frame, posted } = framed('#t1');
    frameScript(SITE, frame);
    expect(posted).toEqual([{ message: { fleetFrame: 1, ready: 't1' }, targetOrigin: SITE }]);
  });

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

  it('is inlined with the site’s origin as a string, escaped so that no value closes its element', () => {
    const document = frameDocument(SITE);
    expect(document).toMatch(/^<!doctype html>/);
    expect(document).toContain(`)("${SITE}", window);</script>`);
    expect(document.match(/<script>/g)).toHaveLength(1);
    expect(frameDocument('https://a.test</script><script>x()')).not.toContain('</script><script>x()');
  });
});
