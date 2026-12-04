import { describe, expect, it } from 'vitest';
import { foreignBrowser } from '../../src/identity/foreign-site';

const HUB = 'https://hub.test/api/me';
const asked = (headers: Record<string, string>, method = 'GET') => foreignBrowser(new Request(HUB, { method, headers }), new URL(HUB));

describe('a request from a browser page that is not the hub', () => {
  it('is foreign by its Fetch Metadata, unless it is a top-level navigation that reads', () => {
    expect(asked({ 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'cors' })).toBe(true);
    expect(asked({ 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors' })).toBe(true);
    // Access's return after a sign-in: shown to the person, never handed to a page.
    expect(asked({ 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' })).toBe(false);
    // A navigation that would write is not one.
    expect(asked({ 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' }, 'POST')).toBe(true);
    expect(asked({ 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors' })).toBe(false);
    expect(asked({ 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate' })).toBe(false);
  });

  it('without Fetch Metadata is foreign by the origin it names, an opaque one included', () => {
    expect(asked({ Origin: 'https://sibling.hub.test', Upgrade: 'websocket' })).toBe(true);
    expect(asked({ Origin: 'null' }, 'POST')).toBe(true);
    expect(asked({ Origin: 'https://hub.test', Upgrade: 'websocket' })).toBe(false);
  });

  it('is not foreign when it names neither, as a native caller does', () => {
    expect(asked({})).toBe(false);
    expect(asked({}, 'POST')).toBe(false);
  });
});
