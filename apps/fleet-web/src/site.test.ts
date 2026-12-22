// The page's reading of what the site says of itself (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md,
// M2): the two origins it was deployed with, which M3 checks a pairing code's hub against.
import { describe, expect, it } from 'vitest';
import { readSiteInfo } from './site';

const answering = (status: number, body: unknown) => async (input: RequestInfo | URL) => {
  expect(String(input)).toBe('/site.json');
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
};

describe('readSiteInfo', () => {
  it('answers the two origins the site was deployed with', async () => {
    const info = { v: 1, hub: 'https://hub.test', frames: 'https://frames.test' };
    expect(await readSiteInfo(answering(200, info))).toEqual(info);
  });

  it('refuses an answer that is not one: another status, another shape, or an address that is not an origin', async () => {
    for (const [status, body] of [
      [403, { error: 'access' }],
      [200, 'not json'],
      [200, { v: 2, hub: 'https://hub.test', frames: 'https://frames.test' }],
      [200, { v: 1, hub: 'https://hub.test' }],
      [200, { v: 1, hub: 'https://hub.test/path', frames: 'https://frames.test' }],
      [200, { v: 1, hub: 'https://hub.test', frames: 'javascript:alert(1)' }],
      [200, { v: 1, hub: 'https://hub.test', frames: 'https://frames.test', more: 1 }],
    ] as const) {
      await expect(readSiteInfo(answering(status, body)), JSON.stringify(body)).rejects.toThrow(/site\.json/);
    }
  });
});
