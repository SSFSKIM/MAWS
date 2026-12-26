// V2's addresses (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5): each parses and prints back to
// itself, an id holding `/`, `@` and `:` among them, and an address no place claims, an old one among them, is the list.
import { describe, expect, it } from 'vitest';
import { addressOf, parseRoute, type Route } from './addresses';

const at = (address: string): Route => {
  const url = new URL(address, 'https://site.test');
  return parseRoute(url.pathname, url.search);
};

describe('an address of V2', () => {
  const routes: Array<[string, Route]> = [
    // An id may hold `/`, `@` and `:`: one encoded path segment each.
    ['/machines/mini/tasks/a%2Fb%40c%3Ad', { at: 'task', machine: 'mini', task: 'a/b@c:d' }],
    ['/machines/m%2F1/s/x%2Fy?q=a%2Fb%26c', { at: 'sheet', machine: 'm/1', id: 'x/y', question: 'a/b&c' }],
    ['/messages', { at: 'messages', project: null }],
    ['/messages/a%2Fb', { at: 'messages', project: 'a/b' }],
    ['/questions', { at: 'questions', machine: null }],
    ['/tasks?machine=mini', { at: 'tasks', machine: 'mini' }],
  ];

  it.each(routes)('%s parses to its route and prints back to itself', (address, route) => {
    expect(at(address)).toEqual(route);
    expect(addressOf(route)).toBe(address);
  });

  it('reads what no place claims as the messages’ list: the start, a place that is gone, and what is no address', () => {
    for (const path of ['/', '/messages/', '/channels/c-1', '/unchanneled', '/find?channel=c-1', '/machines/mini/messages/a%2Fb', '/machines/mini/tasks', '/machines//tasks/t', '/machines/mini/tasks/%E0%A4%A']) {
      expect(at(path), path).toEqual({ at: 'messages', project: null });
    }
  });
});
