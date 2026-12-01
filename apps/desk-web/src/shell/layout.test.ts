// @vitest-environment happy-dom
// DX8's routes and the cards' (P5 O13 M5, §E): `/cards` the list, `/cards/<ref>/<session>` a session's cards, each
// component percent-encoded as a notification's landing encodes it, and a path read back as the route it was made from;
// and the question sheet's C6.3 session address (V24), `/cards/<ref>/s/<engine session id>`, which a terminal prints.
import { describe, expect, it } from 'vitest';
import { parseRoute, routePath, type Route } from './layout';

describe('the routes', () => {
  it('reads and writes the cards list and a session’s cards', () => {
    expect(parseRoute('/cards')).toEqual({ view: 'cards' });
    expect(parseRoute('/cards/')).toEqual({ view: 'cards' });
    expect(parseRoute('/cards/ref-1/app-1')).toEqual({ view: 'cards', machine: 'ref-1', session: 'app-1' });
    expect(parseRoute('/cards/a%2Fb_c-d/s%20e')).toEqual({ view: 'cards', machine: 'a/b_c-d', session: 's e' });
    expect(parseRoute('/cards/ref-only')).toEqual({ view: 'cards' });
    const routes: Route[] = [{ view: 'cards' }, { view: 'cards', machine: 'a/b c', session: 'x/y' }, { view: 'grid' }, { view: 'org' }, { view: 'project', project: 'p', channel: { kind: 'session', session: 's' } }];
    for (const route of routes) expect(parseRoute(routePath(route))).toEqual(route);
    expect(routePath({ view: 'cards', machine: 'ref-1', session: 'app-1' })).toBe('/cards/ref-1/app-1');
  });

  it('reads and writes a session’s address, apart from a session’s cards named `s`', () => {
    const id = '5eed0000-0000-4000-8000-0000000000c6';
    expect(parseRoute(`/cards/ref-1/s/${id}`)).toEqual({ view: 'cards', machine: 'ref-1', session: id, address: true });
    expect(routePath({ view: 'cards', machine: 'ref-1', session: id, address: true })).toBe(`/cards/ref-1/s/${id}`);
    expect(parseRoute('/cards/ref-1/s')).toEqual({ view: 'cards', machine: 'ref-1', session: 's' });
    expect(parseRoute('/cards/ref-1/s%2Fx')).toEqual({ view: 'cards', machine: 'ref-1', session: 's/x' });
    const route: Route = { view: 'cards', machine: 'a/b c', session: 'x/y', address: true };
    expect(parseRoute(routePath(route))).toEqual(route);
  });
});
