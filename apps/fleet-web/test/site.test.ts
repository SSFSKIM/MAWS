// The site's Worker in front of the hub's, on workerd (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md,
// M2; acceptance 5, 6 and 7's answers): what it answers itself, what it hands to the hub and what it
// refuses, and that what it hands on arrives as it left. Two hubs: the real one, with H1's scripted members reaching it
// through the site, and a stand-in bound in its place that answers what it was sent and counts it.
import { createHash } from 'node:crypto';
import { encodeStoreRequest } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { AccessStandin } from '../../desk-hub/local/standin.ts';
import { ADMIN, startLocalHub, type LocalHub } from '../../desk-hub/test/support/local';
import { TestOrg } from '../../desk-hub/test/support/rl1';
import { StoreMachine, wholeRecord } from '../../desk-hub/test/support/store-machine';
import { StoreMember } from '../../desk-hub/test/support/store-member';
import { siteHeaders } from '../worker/policy';
import { FRAMES_ORIGIN, fleetSiblings, OTHER_ORIGIN, SITE_HOST, SITE_ORIGIN } from './support/site';

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const POLICY = siteHeaders(SITE_HOST, FRAMES_ORIGIN)['Content-Security-Policy'];
const REDIRECTS = [301, 302, 303, 307, 308];

/** A request to the site's Worker under the site's URL, with an assertion the hub's stand-in signs for `as` (none for
 * null), and the headers a browser sends from the site's page as given. */
type Asked = { method?: string; headers?: Record<string, string>; as?: string | null; assertion?: string };
async function askSite(hub: LocalHub, path: string, init: Asked = {}): Promise<Response> {
  const assertion = init.assertion ?? (init.as === null ? undefined : await hub.standin.person(init.as ?? ADMIN));
  return (await hub.mf().dispatchFetch(`${SITE_ORIGIN}${path}`, {
    method: init.method ?? 'GET',
    headers: { ...(assertion ? { 'Cf-Access-Jwt-Assertion': assertion } : {}), ...init.headers },
    redirect: 'manual',
  })) as unknown as Response;
}

describe('in front of a hub that answers what it was sent', () => {
  // The stand-in hub: answers the request as it arrived (its URL, its method, its headers), and counts what it was handed.
  const ECHO = `
    let count = 0;
    export default {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.hostname === 'count.test') return Response.json({ count });
        count++;
        return Response.json({ url: request.url, method: request.method, headers: Object.fromEntries(request.headers) }, { status: 207 });
      },
    };`;
  let hub: LocalHub;
  const seen = async (): Promise<number> => {
    return ((await (await hub.mf().dispatchFetch('https://count.test/')).json()) as { count: number }).count;
  };
  beforeAll(async () => {
    const fleet = fleetSiblings(inject('fleetScripts'), { hub: 'echo-hub' });
    hub = await startLocalHub({ siblings: (at) => [...fleet(at), { name: 'echo-hub', routes: ['count.test/*'], modules: true, script: ECHO, compatibilityDate: '2026-10-01' }] });
  });
  afterAll(async () => {
    await hub?.close();
  });

  it('hands on each route of its list as it came, and none of its neighbours, which it answers 404 itself', async () => {
    const handed: Array<[string, string]> = [
      ['GET', '/api/store/machines'],
      ['POST', '/api/store/session/challenge'],
      ['PUT', '/api/store/push'],
      ['DELETE', '/api/store/session'],
      ['GET', '/api/store/anything/at/all?x=1'],
      ['GET', '/api/me'],
      ['GET', '/api/org/state'],
      ['POST', '/api/devices/pending'],
      ['GET', '/api/push/key'],
    ];
    for (const [method, path] of handed) {
      const before = await seen();
      const answer = await askSite(hub, path, { method, headers: { 'Sec-Fetch-Site': 'same-origin', Cookie: '__Host-store-session=t', Origin: SITE_ORIGIN } });
      expect(answer.status, `${method} ${path}`).toBe(207);
      const echoed = (await answer.json()) as { url: string; method: string; headers: Record<string, string> };
      expect(echoed, `${method} ${path}`).toMatchObject({ url: `${SITE_ORIGIN}${path}`, method, headers: { 'sec-fetch-site': 'same-origin', cookie: '__Host-store-session=t', origin: SITE_ORIGIN, 'cf-access-jwt-assertion': expect.any(String) } });
      expect(await seen()).toBe(before + 1);
    }
    const refused: Array<[string, string]> = [
      ['GET', '/api/admin/x'],
      ['POST', '/api/org/state'],
      ['GET', '/machine/enroll'],
      ['POST', '/machine/enroll'],
      ['POST', '/api/me'],
      ['GET', '/api/me/'],
      ['GET', '/api/devices/pending'],
      ['PUT', '/api/push/key'],
      ['GET', '/api/push/subscriptions'],
      ['GET', '/api/store'],
      ['GET', '/api/storex/machines'],
      ['GET', '/api/machines'],
      ['POST', '/api/enrollments'],
      ['GET', '/api/'],
    ];
    const before = await seen();
    for (const [method, path] of refused) {
      const answer = await askSite(hub, path, { method, headers: { 'Sec-Fetch-Site': 'same-origin' } });
      expect(answer.status, `${method} ${path}`).toBe(404);
      expect(await answer.json(), `${method} ${path}`).toEqual({ error: 'not-found' });
      expect(answer.headers.get('Content-Security-Policy')).toBe(POLICY);
    }
    expect(await seen()).toBe(before);
  });
});

describe('in front of the hub', () => {
  let hub: LocalHub;
  let org: TestOrg;
  let owner: StoreMember;
  let machine: StoreMachine;

  beforeAll(async () => {
    hub = await startLocalHub({ store: { sites: [SITE_HOST] }, siblings: fleetSiblings(inject('fleetScripts')) });
    org = await TestOrg.root(hub);
    owner = await StoreMember.owner(org);
    machine = await StoreMachine.listed(org, 'site-mini');
    await machine.ready();
    await machine.sync('task', [wholeRecord('task', 't-1', { title: 'one' })]);
  });
  afterAll(async () => {
    machine?.close();
    await hub?.close();
  });

  describe('what it answers itself', () => {
    it('answers the manifest and the icons with no assertion, and nothing else', async () => {
      for (const path of ['/manifest.webmanifest', '/icons/fleet.svg']) {
        const answer = await askSite(hub, path, { as: null });
        expect(answer.status, path).toBe(200);
        expect(answer.headers.get('Content-Security-Policy'), path).toBe(POLICY);
      }
      for (const path of ['/', '/index.html', '/assets/page.js', '/sw.js', '/site.json', '/api/me', '/api/store/machines', '/machine/enroll', '/tasks', '/manifest.webmanifest/x', '/iconsx']) {
        const answer = await askSite(hub, path, { as: null, headers: { 'Sec-Fetch-Mode': 'navigate' } });
        expect(answer.status, path).toBe(403);
        expect(await answer.json(), path).toEqual({ error: 'access', reason: 'missing' });
        expect(answer.headers.get('Content-Security-Policy'), path).toBe(POLICY);
      }
      // An open path is its file or nothing, never the page a navigation would fall back to.
      const missing = await askSite(hub, '/icons/missing', { as: null, headers: { 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html' } });
      expect(missing.status).toBe(404);
      expect(await missing.text()).not.toContain('data-fixture');
    });

    it('refuses an assertion that does not verify: another signer’s, another audience’s, one that has expired', async () => {
      const stranger = await AccessStandin.create({ issuer: hub.standin.issuer, audience: hub.standin.audience, account: 'acct-other' });
      const now = Math.floor(Date.now() / 1000);
      const cases: Array<[string, string, string]> = [
        ['another signer', await stranger.person(ADMIN), 'unknown-key'],
        ['another audience', await hub.standin.sign({ email: ADMIN, sub: 's', aud: ['aud-elsewhere'] }), 'audience'],
        ['expired', await hub.standin.sign({ email: ADMIN, sub: 's', iat: now - 700, nbf: now - 700, exp: now - 100 }), 'expired'],
        ['not one', 'not.an.assertion', 'malformed'],
      ];
      for (const [what, assertion, reason] of cases) {
        for (const path of ['/', '/api/me']) {
          const answer = await askSite(hub, path, { assertion });
          expect(answer.status, `${what} ${path}`).toBe(403);
          expect(await answer.json(), `${what} ${path}`).toEqual({ error: 'access', reason });
        }
      }
      expect((await askSite(hub, '/manifest.webmanifest', { assertion: await stranger.person(ADMIN) })).status).toBe(200);
    });

    it('answers a navigation anywhere with index.html, and a script’s path with its file or a 404, never a redirect', async () => {
      const navigate = { 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html' };
      for (const path of ['/', '/tasks', '/machines/m/tasks/t-1', '/index.html']) {
        const answer = await askSite(hub, path, { headers: navigate });
        expect(answer.status, path).toBe(200);
        expect(await answer.text(), path).toContain('data-fixture="index"');
      }
      expect((await askSite(hub, '/tasks', { headers: { Accept: 'application/json' } })).status).toBe(404);
      const script = await askSite(hub, '/assets/page.js');
      expect(script.status).toBe(200);
      expect(await script.text()).toContain('fixture');
      expect((await askSite(hub, '/sw.js')).status).toBe(200);
      for (const path of ['/assets/', '/assets', '/assets/missing.js', '/assets/page', '/assets/page.js/', '/assets/./page.js/..', '/assets/index.html', '/sw.js/', '/sw', '/index', '/index.html/']) {
        for (const headers of [navigate, {}]) {
          const answer = await askSite(hub, path, { headers });
          expect(REDIRECTS, `${path} ${JSON.stringify(headers)}`).not.toContain(answer.status);
          if (path.startsWith('/assets/')) expect(answer.status, `${path} ${JSON.stringify(headers)}`).toBe(404);
        }
      }
    });
  });

  describe('what it hands to the hub', () => {
    it('lets the hub’s guard refuse another site, and a request with neither a browser’s headers nor a proof', async () => {
      await owner.signIn();
      for (const site of ['cross-site', 'same-site']) {
        expect(await owner.browserFetch('/api/store/machines', { headers: { 'Sec-Fetch-Site': site } }), site).toMatchObject({ status: 403, body: { error: 'foreign-site' } });
      }
      expect(await owner.browserFetch('/api/store/machines', { headers: { 'Sec-Fetch-Site': null, 'Sec-Fetch-Mode': null } })).toMatchObject({ status: 403, body: { error: 'foreign-site' } });
      const elsewhere = await owner.browserFetch('/api/store/socket', { headers: { Upgrade: 'websocket', Origin: OTHER_ORIGIN, 'Sec-Fetch-Site': null } });
      expect(elsewhere).toMatchObject({ status: 403, body: { error: 'foreign-site' } });
      // A page of the site's origin that calls the hub's own host directly.
      const direct = await hub.fetchAs(owner.email, '/api/store/machines', { headers: { Origin: SITE_ORIGIN, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors' } });
      expect(direct.status).toBe(403);
      expect(await direct.json()).toMatchObject({ error: 'foreign-site' });
    });

    it('hands on a request the app signs over the raw bytes of an oddly spelled body, and an upload whose hash is its path’s', async () => {
      const path = `/api/store/machines/${machine.ref}/records`;
      const spelled = '{ "ids" : [ "t\\u002d1" ] ,"kind":"task", "v" :1 }';
      const proof = await owner.proof({ method: 'POST', path, body: sha(spelled) });
      const answer = await hub.mf().dispatchFetch(`${SITE_ORIGIN}${path}`, {
        method: 'POST',
        headers: { 'Cf-Access-Jwt-Assertion': await hub.standin.person(owner.email), 'X-Store-Request': encodeStoreRequest(proof), 'Content-Type': 'application/json' },
        body: spelled,
      });
      expect(answer.status).toBe(200);
      expect(await answer.json()).toMatchObject({ records: [{ envelope: expect.objectContaining({ id: 't-1' }) }] });
      await owner.signIn();
      const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 37 + 11) % 256);
      expect(await owner.upload('browser', machine.ref, bytes)).toMatchObject({ status: 200, body: { v: 1, sha256: sha(bytes), size: bytes.length } });
      expect(await owner.upload('browser', machine.ref, bytes, sha(Uint8Array.of(1)))).toMatchObject({ status: 422, body: { error: 'hash-mismatch' } });
    });
  });
});
