// The registrations' hosted addresses against the site's own router: a line in a terminal opens the board, and a session's
// sheet once sminos has added `/s/<session>`.
import { expect, it } from 'vitest';
import { parseRoute } from '../../../apps/fleet-web/src/addresses';
import { hostedBoardUrl, hostedSheetUrl } from './hosted';

const routeOf = (url: string) => {
  const { origin, pathname, search } = new URL(url);
  return { origin, route: parseRoute(pathname, search) };
};

it('names addresses the site routes to every Mac’s tasks and to this Mac’s sheet of a session', () => {
  const page = { site: 'fleet.test', ref: 'mref-store-0000001' };
  expect(routeOf(hostedBoardUrl(page))).toEqual({ origin: 'https://fleet.test', route: { at: 'tasks', machine: null } });
  expect(routeOf(`${hostedSheetUrl(page)}/s/la-1`)).toEqual({ origin: 'https://fleet.test', route: { at: 'sheet', machine: page.ref, id: 'la-1', question: null } });
});
