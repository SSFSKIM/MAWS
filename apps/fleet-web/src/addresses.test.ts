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
    // FV4's: the fleet, a channel, Unchanneled, the picker, Messages, a conversation, and the places cut to a channel
    ['/', { at: 'fleet' }],
    ['/channels/c%2F1', { at: 'channel', id: 'c/1' }],
    ['/unchanneled', { at: 'unchanneled' }],
    ['/find', { at: 'find', channel: null }],
    ['/find?channel=c-1', { at: 'find', channel: 'c-1' }],
    ['/messages', { at: 'messages', channel: null }],
    ['/messages?channel=c-1', { at: 'messages', channel: 'c-1' }],
    ['/machines/mini/messages/a%2Fb', { at: 'conversation', machine: 'mini', session: 'a/b' }],
    ['/questions?channel=c-1', { at: 'questions', machine: null, channel: 'c-1' }],
    ['/tasks?machine=mini&channel=c-1', { at: 'tasks', machine: 'mini', channel: 'c-1' }],
  ];

  it.each(routes)('%s parses to its route and prints back to itself', (address, route) => {
    expect(at(address)).toEqual(route);
    expect(addressOf(route)).toBe(address);
  });

  it('reads a trailing slash as the address without it', () => {
    expect(at('/tasks/')).toEqual({ at: 'tasks', machine: null });
    expect(at('/machines/mini/tasks/t-1/')).toEqual({ at: 'task', machine: 'mini', task: 't-1' });
  });

  it('reads what no place claims as elsewhere: a prompt’s, and what is no address', () => {
    for (const path of ['/channels', '/channels/c-1/x', '/machines/mini/prompts/r-1', '/machines/mini', '/machines/mini/tasks', '/nowhere', '/machines//tasks/t', '/machines/mini/tasks/%E0%A4%A']) {
      expect(at(path), path).toEqual({ at: 'elsewhere', path });
    }
    expect(addressOf({ at: 'elsewhere', path: '/messages' })).toBe('/messages');
  });

  it('prints the messages’ addresses, which the service worker writes', () => {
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
