// Who is asking the hosted store (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M2; acceptance 9): a
// browser signs in as the hosted site's page does and holds a session in its cookie, and the MAWS app proves each
// request with its device's key; a request with neither, or with one under another member's Access identity, reads
// nothing; and a session ends when the org's state stops listing its device with the passkey it was made under, at its
// certificate's end, and at a sign-out, its feed closed with it.
import { generateSigningKey, STORE_CALL_MAX_BYTES, storeCancelPath, storePressesPath, storePressPath, storeUploadPath } from 'org-protocol';
import { SoftwareAuthenticator } from 'org-protocol/test-support';
import { HubClient } from 'org-protocol/test-support';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listing } from '../fake-machine/org';
import { GridClient } from './support/clients';
import { ADMIN, credentials, ORG, startLocalHub, type LocalHub } from './support/local';
import { endorsed, newDevice, revokedDevice } from './support/org';
import { TestOrg } from './support/rl1';
import { StoreMachine, wholeRecord } from './support/store-machine';
import { Feed, SITE, SITE_ORIGIN, StoreMember } from './support/store-member';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let hub: LocalHub;
let org: TestOrg;
let owner: StoreMember;
let other: StoreMember;
let machine: StoreMachine;
const feeds: Feed[] = [];

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: [SITE] } });
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  other = await StoreMember.join(org, 'other@example.com');
  machine = await StoreMachine.listed(org, 'session-mini');
  await machine.ready();
  await machine.sync('task', [wholeRecord('task', 't-1', { title: 'one' })]);
});
afterAll(async () => {
  for (const feed of feeds) feed.close();
  machine?.close();
  await hub?.close();
});

const index = () => `/api/store/machines/${machine.ref}/index`;
const kept = (feed: Feed | number): Feed => {
  if (typeof feed === 'number') throw new Error(`the feed was refused ${feed}`);
  feeds.push(feed);
  return feed;
};

describe('with Access alone', () => {
  it('answers every store route but the sign-in’s two 401 no-session', async () => {
    const routes: Array<[string, string, unknown?]> = [
      ['GET', '/api/store/session'],
      ['DELETE', '/api/store/session'],
      ['GET', '/api/store/machines'],
      ['GET', index()],
      ['POST', `/api/store/machines/${machine.ref}/records`, { v: 1, kind: 'task', ids: ['t-1'] }],
      ['GET', `/api/store/machines/${machine.ref}/stream?kind=message&project=p&writer=w&after=0`],
      ['GET', `/api/store/machines/${machine.ref}/bytes/${'a'.repeat(64)}?kind=task&record=t-1`],
      ['PUT', `/api/store/machines/${machine.ref}/marks`, { v: 1, kind: 'message', project: 'p', writer: 'w', seq: 1 }],
      ['PUT', storeUploadPath(machine.ref, 'a'.repeat(64)), 'the bytes'],
      ['POST', storePressesPath(machine.ref), { v: 1, press: {} }],
      ['GET', storePressPath(machine.ref, crypto.randomUUID())],
      ['POST', storeCancelPath(machine.ref, crypto.randomUUID())],
      ['PUT', '/api/store/push', { v: 1, endpoint: 'https://push.test/access-alone', keys: { p256dh: 'p', auth: 'a' }, kinds: ['task'] }],
      ['DELETE', '/api/store/push', { v: 1, endpoint: 'https://push.test/access-alone' }],
    ];
    for (const [method, path, body] of routes) {
      const answered = await owner.browserFetch(path, { method, body, cookie: null });
      expect(answered, `${method} ${path}`).toMatchObject({ status: 401, body: { error: 'no-session' } });
    }
    expect(await owner.browserFetch('/api/store/session/challenge', { method: 'POST', cookie: null })).toMatchObject({ status: 200, body: { v: 1, challenge: expect.any(String) } });
    expect(await owner.browserFetch('/api/store/socket', { cookie: null, headers: { Upgrade: 'websocket', Origin: SITE_ORIGIN, 'Sec-Fetch-Site': null } })).toMatchObject({ status: 401, body: { error: 'no-session' } });
  });

  it('refuses a request with neither the browser’s headers nor a proof as a foreign site, never as the app’s', async () => {
    expect(await owner.browserFetch(index(), { headers: { 'Sec-Fetch-Site': null } })).toMatchObject({ status: 403, body: { error: 'foreign-site' } });
    const bare = await hub.fetchAs(owner.email, index());
    expect(bare.status).toBe(403);
    expect(await bare.json()).toMatchObject({ error: 'foreign-site' });
  });
});

describe('a refusal of the way in', () => {
  const noSession = (detail: string) => ({ status: 401, body: { error: 'no-session', message: expect.any(String), detail } });

  it('names why in its detail: no cookie, a session ended or never made, another member’s, and a session asked by the app', async () => {
    expect(await owner.browserFetch(index(), { cookie: null })).toEqual({ ...noSession('missing'), headers: expect.anything() });
    await owner.signIn();
    const ended = owner.token!;
    expect((await owner.browserFetch('/api/store/session', { method: 'DELETE' })).status).toBe(200);
    expect(await owner.browserFetch(index(), { cookie: ended })).toEqual({ ...noSession('ended'), headers: expect.anything() });
    expect(await owner.browserFetch(index(), { cookie: 'A'.repeat(43) })).toEqual({ ...noSession('ended'), headers: expect.anything() });
    await owner.signIn();
    expect(await owner.browserFetch(index(), { as: other.email })).toEqual({ ...noSession('not-yours'), headers: expect.anything() });
    expect(await owner.browserFetch('/api/store/session', { method: 'DELETE', as: other.email })).toEqual({ ...noSession('not-yours'), headers: expect.anything() });
    expect(await owner.appFetch('/api/store/session')).toEqual({ ...noSession('browser-only'), headers: expect.anything() });
    expect(await owner.appFetch('/api/store/session', { method: 'DELETE' })).toEqual({ ...noSession('browser-only'), headers: expect.anything() });
  });

  it('answers a body that is not JSON 400 bad-shape on every route, and JSON that is not the call’s shape 400 but at the sign-in', async () => {
    await owner.signIn();
    const badShape = { status: 400, body: { error: 'bad-shape', message: expect.any(String) }, headers: expect.anything() };
    const records = `/api/store/machines/${machine.ref}/records`;
    const marks = `/api/store/machines/${machine.ref}/marks`;
    expect(await owner.browserFetch(records, { body: '{"v":1,' })).toEqual(badShape);
    expect(await owner.browserFetch(marks, { method: 'PUT', body: 'not json' })).toEqual(badShape);
    expect(await owner.appFetch(records, { body: '{"v":1,' })).toEqual(badShape);
    expect(await owner.browserFetch('/api/store/session', { body: '{"v":1,', cookie: null })).toEqual(badShape);
    expect(await owner.browserFetch(records, { body: { v: 1, kind: 'task' } })).toEqual(badShape);
    expect(await owner.browserFetch(marks, { method: 'PUT', body: {} })).toEqual(badShape);
    // A sign-in's call the check refuses is not admitted, whatever is wrong with it.
    expect(await owner.browserFetch('/api/store/session', { body: { v: 1 }, cookie: null })).toEqual({ ...noSession('malformed'), headers: expect.anything() });
  });
});

describe('checked under the head', () => {
  it('refuses a request whose session ends during the last judgement it waits on: the machines, an index, the feed', async () => {
    const requests: Array<[string, () => Promise<number>]> = [
      ['the machines', async () => (await owner.browserFetch('/api/store/machines')).status],
      ['an index', async () => (await owner.browserFetch(index())).status],
      [
        'the feed',
        async () => {
          const feed = await owner.feed('browser', { road: 'site' });
          if (typeof feed === 'number') return feed;
          feed.close();
          return 101;
        },
      ],
    ];
    for (const [what, request] of requests) {
      await owner.signIn();
      await hub.storeJudge({ hold: 0 });
      expect(await request(), what).toBe(what === 'the feed' ? 101 : 200);
      const { judged } = await hub.storeJudge();
      expect(judged, what).toBeGreaterThan(0);
      await hub.storeJudge({ hold: judged });
      const answered = request();
      await hub.storeJudged();
      expect((await owner.browserFetch('/api/store/session', { method: 'DELETE' })).status, what).toBe(200);
      await hub.storeJudge({ release: true });
      expect(await answered, what).toBe(401);
    }
  });
});

describe('a sign-in', () => {
  it('makes a session, its cookie exactly as V1 gives it, which reads the store and is answered as itself', async () => {
    const signed = await owner.signIn();
    expect(signed.status).toBe(200);
    expect(signed.body).toEqual({ v: 1, member: owner.id, device: owner.browser.device.id, until: expect.any(String) });
    const until = new Date(signed.body.until as string).toUTCString();
    expect(signed.cookie).toBe(`__Host-store-session=${owner.token}; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=${until}`);
    expect(await owner.browserFetch('/api/store/session')).toMatchObject({ status: 200, body: signed.body });
    expect(await owner.browserFetch(index())).toMatchObject({ status: 200, body: { v: 1, machine: machine.ref } });
  });

  it('is refused for a challenge used once already, or never given', async () => {
    const challenge = await owner.challenge();
    expect((await owner.signIn({ challenge })).status).toBe(200);
    expect(await owner.signIn({ challenge })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'challenge' } });
    expect(await owner.signIn({ challenge: 'A'.repeat(43) })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'challenge' } });
  });

  it('is refused for a signature by another key than the certificate’s', async () => {
    expect(await owner.signIn({ key: await generateSigningKey() })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'unknown-signer' } });
  });

  it('is refused for an Origin header that is not its claim’s origin', async () => {
    expect(await owner.signIn({ headers: { Origin: 'https://other.site.test' } })).toMatchObject({ status: 401, body: { detail: 'origin' } });
  });

  it('is refused for a passkey of the old phone page', async () => {
    const phone = new SoftwareAuthenticator(await generateSigningKey(), Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'), 'hub.test', 'none');
    const base = await newDevice('owner-phone', 'web-cards');
    const device = await endorsed(ORG, owner.id, { ...base, device: { ...base.device, passkey: phone.passkey } }, org.device);
    await org.accept((s) => s.members.find((m) => m.id === owner.id)!.devices.push(device.device));
    const certified = await owner.certify(owner.certificate(), phone);
    expect(await owner.signIn({ certified, claim: { origin: 'https://hub.test' }, headers: { Origin: 'https://hub.test' } })).toMatchObject({ status: 401, body: { detail: 'origin' } });
  });

  it('made under one member’s Access identity is refused under another’s, as is a sign-in signed for another member', async () => {
    await owner.signIn();
    expect(await owner.browserFetch(index(), { as: other.email })).toMatchObject({ status: 401, body: { error: 'no-session' } });
    expect(await owner.signIn({ as: other.email })).toMatchObject({ status: 401, body: { detail: 'not-yours' } });
  });
});

describe('the app’s proof', () => {
  it('is taken for a native device’s key, for this path and body', async () => {
    expect(await owner.appFetch(index())).toMatchObject({ status: 200, body: { v: 1, machine: machine.ref } });
    const body = { v: 1, kind: 'task', ids: ['t-1'] };
    expect(await owner.appFetch(`/api/store/machines/${machine.ref}/records`, { body })).toMatchObject({ status: 200, body: { records: [expect.objectContaining({ digest: expect.any(String) })] } });
  });

  it('is refused signed a little over a minute ago, for another path, or for another body', async () => {
    const at = new Date(Date.now() - 61_000).toISOString();
    expect(await owner.appFetch(index(), { proof: { at } })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'expired' } });
    expect(await owner.appFetch(index(), { proof: { path: `${index()}?again=1` } })).toMatchObject({ status: 401, body: { detail: 'bad-signature' } });
    const records = `/api/store/machines/${machine.ref}/records`;
    expect(await owner.appFetch(records, { body: { v: 1, kind: 'task', ids: ['t-1'] }, proof: { body: 'e'.repeat(64) } })).toMatchObject({ status: 401, body: { detail: 'bad-signature' } });
  });

  it('is refused signed by one member’s device under another member’s Access identity', async () => {
    expect(await owner.appFetch(index(), { as: other.email })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'not-yours' } });
  });

  it('is refused by a browser’s own channel key, which signs no request', async () => {
    expect(await owner.appFetch(index(), { proof: { device: owner.browser.device.id }, key: owner.browser.channel })).toMatchObject({ status: 401, body: { detail: 'unknown-signer' } });
  });

  it('does not sign in: the sign-in’s routes are a browser’s, whatever its body', async () => {
    expect((await owner.appFetch('/api/store/session/challenge', { method: 'POST' })).status).toBe(404);
    const over = 'x'.repeat(STORE_CALL_MAX_BYTES + 1);
    expect((await owner.appFetch('/api/store/session', { body: over })).status).toBe(404);
    expect((await owner.appFetch('/api/store/session/challenge', { method: 'POST', body: over })).status).toBe(404);
    // The challenge takes no body, and reads none.
    expect((await owner.browserFetch('/api/store/session/challenge', { method: 'POST', body: over, cookie: null })).status).toBe(200);
  });

  it('that cannot be read refuses a feed’s upgrade 401 malformed, a browser’s cookie beside it or not', async () => {
    await owner.signIn();
    for (const cookie of [owner.token, null]) {
      const answered = await owner.browserFetch('/api/store/socket', {
        cookie,
        headers: { Upgrade: 'websocket', Origin: SITE_ORIGIN, 'Sec-Fetch-Site': null, 'X-Store-Request': '!not-a-proof' },
      });
      expect(answered, `cookie: ${cookie !== null}`).toEqual({ status: 401, body: { error: 'no-session', message: expect.any(String), detail: 'malformed' }, headers: expect.anything() });
    }
  });
});

describe('the feed', () => {
  it('refuses an upgrade without the site’s Origin, by either way of guarding it', async () => {
    await owner.signIn();
    expect(await owner.feed('browser', { origin: 'https://elsewhere.test', road: 'site' })).toBe(403);
    const hubOrigin = await hub.mf().dispatchFetch('https://hub.test/api/store/socket', {
      headers: { Upgrade: 'websocket', Origin: 'https://hub.test', 'Cf-Access-Jwt-Assertion': await hub.standin.person(owner.email), Cookie: `__Host-store-session=${owner.token}` },
    });
    expect(hubOrigin.status).toBe(403);
    expect(await hubOrigin.json()).toMatchObject({ error: 'foreign-site' });
    // Signed in, and no Origin at all: no browser's upgrade lacks one, so it is no browser's.
    expect(await owner.browserFetch('/api/store/socket', { headers: { Upgrade: 'websocket', 'Sec-Fetch-Site': null } })).toMatchObject({ status: 403, body: { error: 'foreign-site' } });
  });

  it('answers ping with pong, and is sent nothing of the grid’s or the app’s: a summary, a state, a listing', async () => {
    await owner.signIn();
    const browser = kept(await owner.feed('browser', { road: 'site' }));
    const app = kept(await owner.feed('app'));
    browser.send('ping');
    for (let i = 0; i < 100 && !browser.texts.includes('pong'); i++) await sleep(20);
    expect(browser.texts).toEqual(['pong']);
    const grid = await GridClient.open(hub, ADMIN);
    const appSocket = await new HubClient(hub.url, credentials(ADMIN)).registry();
    const gridFrom = grid.frames.length;
    const appFrom = appSocket.frames.length;
    // A new machine's confirmation sends the grid a summary; an accepted state sends the app's sockets its notice; a
    // session's listing is relayed to the app's sockets.
    const extra = await StoreMachine.listed(org, 'session-quiet');
    const project = '3b8e2f4a-6c1d-4e5f-8a9b-0c1d2e3f4a5c';
    await extra.rl1.endpoint.project(project, 'session-quiet');
    const listed = await listing(extra.rl1.machine, 'a6b5c4d3-e2f1-4a0b-9c8d-7e6f5a4b3c2e', 1, { owners: [owner.id], project, lane: 'B', state: 'working', title: 'the feed hears none of it' });
    extra.rl1.endpoint.listing(listed);
    await grid.next((f) => grid.frames.indexOf(f) >= gridFrom, 'the summary at the grid');
    await appSocket.next((f) => f.t === 'state', 'the state at the app', appFrom);
    await appSocket.next((f) => f.t === 'listing', 'the listing at the app', appFrom);
    extra.close();
    grid.close();
    appSocket.close();
    await sleep(300);
    expect(browser.texts).toEqual(['pong']);
    expect(app.texts).toEqual([]);
  });

  it('answers 503 hub-updating from a Registry on the code before the feed', async () => {
    await owner.signIn();
    await hub.registryLacks('store-feed');
    const answered = await owner.browserFetch('/api/store/socket', { headers: { Upgrade: 'websocket', Origin: SITE_ORIGIN, 'Sec-Fetch-Site': null } });
    await hub.registryLacks(null);
    expect(answered).toMatchObject({ status: 503, body: { error: 'hub-updating' } });
  });
});

describe('a session ends', () => {
  it('at a sign-out, its feed closed', async () => {
    await owner.signIn();
    const feed = kept(await owner.feed('browser'));
    expect(await owner.browserFetch('/api/store/session', { method: 'DELETE' })).toMatchObject({ status: 200, body: { v: 1 } });
    expect((await feed.ended()).code).toBe(4403);
    expect(await owner.browserFetch(index())).toMatchObject({ status: 401 });
  });

  it('when a new state lists its device with another passkey, and its feed closes', async () => {
    const member = await StoreMember.join(org, 'rekeyed@example.com');
    await member.signIn();
    const feed = kept(await member.feed('browser'));
    const passkey = new SoftwareAuthenticator(await generateSigningKey(), Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'), SITE, 'none');
    const device = await endorsed(ORG, member.id, { ...member.browser, device: { ...member.browser.device, passkey: passkey.passkey } }, member.mac);
    await org.accept((s) => {
      const devices = s.members.find((m) => m.id === member.id)!.devices;
      devices.splice(devices.findIndex((d) => d.id === device.device.id), 1, device.device);
    });
    expect((await feed.ended()).code).toBe(4403);
    expect(await member.browserFetch(index())).toMatchObject({ status: 401, body: { error: 'no-session' } });
  });

  it('when a new state drops its device, and the app’s feed of a dropped device closes', async () => {
    const member = await StoreMember.join(org, 'dropped@example.com');
    await member.signIn();
    const browser = kept(await member.feed('browser'));
    const app = kept(await member.feed('app'));
    const revoked = [...(await revokedDevice(member.id, member.browser.device)), ...(await revokedDevice(member.id, member.mac.device))];
    await org.accept((s) => {
      s.members.find((m) => m.id === member.id)!.devices = [];
      s.revoked.push(...revoked);
    });
    expect((await browser.ended()).code).toBe(4403);
    expect((await app.ended()).code).toBe(4403);
    expect(await member.browserFetch(index())).toMatchObject({ status: 401 });
    expect(await member.appFetch(index())).toMatchObject({ status: 401, body: { detail: 'not-listed' } });
  });

  it('at its certificate’s end, and a feed of a session that ended is sent no frame, with no new state and after a hibernation', async () => {
    const member = await StoreMember.join(org, 'brief@example.com');
    await org.accept((s) => {
      s.machines.find((m) => m.ref === machine.ref)!.owners = [org.admin, member.id].sort();
    });
    const from = Date.now() - 60_000;
    await member.signIn({ certified: await member.certify(member.certificate({ from: new Date(from).toISOString(), until: new Date(Date.now() + 3_000).toISOString() })) });
    const feed = kept(await member.feed('browser'));
    await sleep(3_500);
    await hub.evict('Registry', ORG, 'hibernate');
    await machine.sync('task', [wholeRecord('task', 't-1', { title: 'one' }), wholeRecord('task', 't-2', { title: 'two' })]);
    expect((await feed.ended()).code).toBe(4403);
    expect(feed.frames).toEqual([]);
    expect(await member.browserFetch(index())).toMatchObject({ status: 401 });
  });

  it('and a feed of a session that ended, whose first event after a hibernation is a ping, is closed and sent no pong', async () => {
    const member = await StoreMember.join(org, 'pinged@example.com');
    const from = Date.now() - 60_000;
    await member.signIn({ certified: await member.certify(member.certificate({ from: new Date(from).toISOString(), until: new Date(Date.now() + 3_000).toISOString() })) });
    const feed = kept(await member.feed('browser'));
    await sleep(3_500);
    await hub.evict('Registry', ORG, 'hibernate');
    feed.send('ping');
    expect((await feed.ended()).code).toBe(4403);
    expect(feed.texts).toEqual([]);
  });
});

// Last in the file: it starts the hub again, which drops every connection.
describe('a site taken away', () => {
  it('ends the sessions made on it at their next request, a deploy that gives the site back included', async () => {
    const member = await StoreMember.join(org, 'moved@example.com');
    await member.signIn();
    expect(await member.browserFetch('/api/store/session')).toMatchObject({ status: 200, body: { member: member.id } });
    await hub.restart({ store: { sites: ['elsewhere.test'] } });
    try {
      expect(await member.browserFetch('/api/store/session')).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'ended' } });
    } finally {
      await hub.restart({ store: { sites: [SITE] } });
    }
    expect(await member.browserFetch('/api/store/session')).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'ended' } });
  });
});
