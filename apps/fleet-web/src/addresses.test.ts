// V2's addresses (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5): each parses and prints back to
// itself, an id holding `/`, `@` and `:` among them, and an address no place of FV1 claims is elsewhere.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addressOf, MESSAGES_ADDRESS, parseRoute, threadAddress, type Route } from './addresses';

const at = (address: string): Route => {
  const url = new URL(address, 'https://site.test');
  return parseRoute(url.pathname, url.search);
};

describe('an address of V2', () => {
  const routes: Array<[string, Route]> = [
    ['/tasks', { at: 'tasks', machine: null }],
    ['/tasks?machine=mini', { at: 'tasks', machine: 'mini' }],
    ['/machines/mini/tasks/t-1', { at: 'task', machine: 'mini', task: 't-1' }],
    ['/questions', { at: 'questions', machine: null }],
    ['/questions?machine=mini', { at: 'questions', machine: 'mini' }],
    ['/machines/mini/s/sess-1', { at: 'sheet', machine: 'mini', id: 'sess-1', question: null }],
    ['/machines/mini/s/sess-1?q=toolu_1', { at: 'sheet', machine: 'mini', id: 'sess-1', question: 'toolu_1' }],
    // An id may hold `/`, `@` and `:`: one encoded path segment each.
    ['/machines/mini/tasks/a%2Fb%40c%3Ad', { at: 'task', machine: 'mini', task: 'a/b@c:d' }],
    ['/machines/m%2F1/s/x%2Fy?q=a%2Fb%26c', { at: 'sheet', machine: 'm/1', id: 'x/y', question: 'a/b&c' }],
    ['/tasks?machine=m%2F1%40x', { at: 'tasks', machine: 'm/1@x' }],
  ];

  it.each(routes)('%s parses to its route and prints back to itself', (address, route) => {
    expect(at(address)).toEqual(route);
    expect(addressOf(route)).toBe(address);
  });

  it('reads `/` as Tasks until the fleet claims it (FV4)', () => {
    expect(at('/')).toEqual({ at: 'tasks', machine: null });
  });

  it('reads a trailing slash as the address without it', () => {
    expect(at('/tasks/')).toEqual({ at: 'tasks', machine: null });
    expect(at('/machines/mini/tasks/t-1/')).toEqual({ at: 'task', machine: 'mini', task: 't-1' });
  });

  it('reads what no place of FV1 claims as elsewhere: the fleet’s, the messages’, a prompt’s, and what is no address', () => {
    for (const path of ['/channels/c-1', '/messages', '/machines/mini/messages/s-1', '/machines/mini/prompts/r-1', '/machines/mini', '/machines/mini/tasks', '/nowhere', '/machines//tasks/t', '/machines/mini/tasks/%E0%A4%A']) {
      expect(at(path), path).toEqual({ at: 'elsewhere', path });
    }
    expect(addressOf({ at: 'elsewhere', path: '/messages' })).toBe('/messages');
  });

  it('prints the messages’ addresses, which FV4’s place will claim', () => {
    expect(MESSAGES_ADDRESS).toBe('/messages');
    expect(threadAddress('mini', 'a/b')).toBe('/machines/mini/messages/a%2Fb');
  });
});

describe('the module', () => {
  it('imports nothing, so the service worker can read it', () => {
    const source = readFileSync(new URL('./addresses.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*(import|export)\s[^;]*\sfrom\s/m);
  });
});
