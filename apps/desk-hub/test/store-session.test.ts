// Who is asking the hosted store (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M2; acceptance 9): a
// browser signs in as the hosted site's page does and holds a session in its cookie, and the MAWS app proves each
// request with its device's key; a request with neither, or with one under another member's Access identity, reads
// nothing; and a session ends when the org's state stops listing its device with the passkey it was made under, at its
// certificate's end, and at a sign-out, its feed closed with it.
import { generateSigningKey } from 'org-protocol';
import { SoftwareAuthenticator } from 'org-protocol/test-support';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORG, startLocalHub, type LocalHub } from './support/local';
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

  it('does not sign in: the sign-in’s routes are a browser’s', async () => {
    expect((await owner.appFetch('/api/store/session/challenge', { method: 'POST' })).status).toBe(404);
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
  });

  it('answers ping with pong, and is sent nothing of the grid’s or the app’s', async () => {
    await owner.signIn();
    const browser = kept(await owner.feed('browser', { road: 'site' }));
    const app = kept(await owner.feed('app'));
    browser.send('ping');
    for (let i = 0; i < 100 && !browser.texts.includes('pong'); i++) await sleep(20);
    expect(browser.texts).toEqual(['pong']);
    // A new machine's confirmation sends the grid a summary; an accepted state sends the app's sockets its notice.
    const extra = await StoreMachine.listed(org, 'session-quiet');
    extra.close();
    await sleep(300);
    expect(browser.texts).toEqual(['pong']);
    expect(app.texts).toEqual([]);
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
});
