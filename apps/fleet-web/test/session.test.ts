// Signing in, and the store as the page reads it, through the site's Worker on workerd (docs/doperpowers/plans/2026-12-
// 04-fleet-view-fv1-fleet-web.md, M4; acceptance 3, 4's first sentence, 10's page half and 11). The page's own modules
// (src/fleet.ts, src/session/sign-in.ts, src/store/) run here against the real hub behind the real site's Worker, in a
// browser this suite plays (support/browser.ts): every request crosses the site under its URL, with Access's assertion
// and a browser's headers, and the cookies it is answered are kept as a browser keeps them. The passkey is H1's software
// authenticator, listed for the site; the browser's own is e2e/sign-in.spec.ts's. The machine is H1's scripted one.
import { generateSigningKey, STORE_CERT_MAX_MS, storeFilePath, type PressCertificate } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { ORG, startLocalHub, type LocalHub } from '../../desk-hub/test/support/local';
import { revokedDevice } from '../../desk-hub/test/support/org';
import { TestOrg } from '../../desk-hub/test/support/rl1';
import { StoreMachine, streamRecord, wholeRecord } from '../../desk-hub/test/support/store-machine';
import { StoreMember } from '../../desk-hub/test/support/store-member';
import { FleetController, type FleetDeps, type FleetView, type LeaveNote } from '../src/fleet';
import { memoryDeviceStore, type DeviceStore } from '../src/session/device';
import { memorySessionStore, type SessionStore } from '../src/session/sign-in';
import { StoreClient, type Lost, type StoreTransport } from '@shared/store-client/client';
import { pressing } from '@shared/store-client/press';
import { SuiteBrowser } from './support/browser';
import { fleetSiblings, SITE_HOST, SITE_ORIGIN } from './support/site';

let hub: LocalHub;
let org: TestOrg;
let owner: StoreMember;
let machine: StoreMachine;
const pages: FleetController[] = [];

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: [SITE_HOST] }, siblings: fleetSiblings(inject('fleetScripts')) });
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  machine = await StoreMachine.listed(org, 'session-mini');
  await machine.ready();
  await machine.sync('task', [wholeRecord('task', 't-1', { title: 'one' })]);
});
afterEach(() => {
  for (const page of pages.splice(0)) page.stop();
});
afterAll(async () => {
  machine?.close();
  await hub?.close();
});

type Page = { controller: FleetController; browser: SuiteBrowser; sessions: SessionStore; devices: DeviceStore; certified: PressCertificate[]; logged: string[]; reloads: number };

/** The page in `browser`, for `member` (whose software passkey answers the sign-in), over the stores given or fresh ones. */
function page(browser: SuiteBrowser, member: StoreMember, stores: { sessions?: SessionStore; devices?: DeviceStore; transport?: StoreTransport } & Pick<FleetDeps, 'leave' | 'left'> = {}): Page {
  const made: Page = { controller: null!, browser, sessions: stores.sessions ?? memorySessionStore(), devices: stores.devices ?? memoryDeviceStore(), certified: [], logged: [], reloads: 0 };
  made.controller = new FleetController({
    leave: stores.leave,
    left: stores.left,
    transport: stores.transport ?? browser.transport,
    sessions: made.sessions,
    devices: made.devices,
    createPasskey: () => Promise.reject(new Error('this suite pairs nothing')),
    certifyWith: () => async (certificate) => {
      made.certified.push(certificate);
      return member.certify(certificate);
    },
    origin: SITE_ORIGIN,
    rpId: SITE_HOST,
    reload: () => void made.reloads++,
    log: (line) => void made.logged.push(line),
  });
  pages.push(made.controller);
  return made;
}

async function until<T>(read: () => T | undefined | false | null, what: string, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const at = <K extends FleetView['at']>(p: Page, kind: K) => {
  const view = p.controller.view();
  return view.at === kind ? (view as Extract<FleetView, { at: K }>) : undefined;
};

/** Started and signed in, its copy holding `machine`'s index. */
async function signedIn(p: Page) {
  await p.controller.start();
  expect(p.controller.view().at).toBe('gate');
  await p.controller.signIn();
  const view = at(p, 'signed-in');
  if (!view) throw new Error(`not signed in: ${JSON.stringify(p.controller.view())} ${p.logged.join('; ')}`);
  return view;
}

const ids = (records: Array<{ envelope: { id: string } }>) => records.map((r) => r.envelope.id);

describe('signing in, through the site’s Worker', () => {
  it('starts a session by one assertion over a certificate and the key’s signature over the challenge, in the hub’s cookie; then reads the machines', async () => {
    const p = page(new SuiteBrowser(hub, owner.email), owner);
    const view = await signedIn(p);
    // One gesture: one certificate, from a minute before now for the longest a certificate runs.
    expect(p.certified).toHaveLength(1);
    const [certificate] = p.certified;
    expect(Date.parse(certificate.until) - Date.parse(certificate.from)).toBe(STORE_CERT_MAX_MS);
    expect(Date.now() - Date.parse(certificate.from)).toBeGreaterThanOrEqual(60_000);
    expect(Date.now() - Date.parse(certificate.from)).toBeLessThan(70_000);
    expect(view.session).toMatchObject({ member: owner.id, device: owner.browser.device.id, until: certificate.until });
    expect(view.session.key.privateKey.extractable).toBe(false);
    expect([...p.browser.cookies.keys()]).toEqual(['__Host-store-session']);
    expect(await p.sessions.load(ORG)).toMatchObject({ confirmed: true, member: owner.id, device: owner.browser.device.id, until: certificate.until });
    await until(() => view.copy.records(machine.ref, 'task').length > 0, 'the machine’s task');
    expect(view.copy.machines().find((m) => m.ref === machine.ref)).toMatchObject({ name: 'session-mini', store: true, silent: false });
    expect(ids(view.copy.records(machine.ref, 'task'))).toEqual(['t-1']);
  });

  it('signs a browser whose storage was emptied whole in again with its passkey, with no Mac, as the same device', async () => {
    const first = await signedIn(page(new SuiteBrowser(hub, owner.email), owner));
    const emptied = page(new SuiteBrowser(hub, owner.email), owner);
    const again = await signedIn(emptied);
    expect(again.session.device).toBe(first.session.device);
    expect(again.session.device).toBe(owner.browser.device.id);
  });
});

describe('with Access alone', () => {
  it('answers every store route but the sign-in’s two 401 no-session through the site, each told as a session lost, and the page shows the sign-in', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const client = new StoreClient(browser.transport);
    const lost: Lost[] = [];
    client.onLost((l) => void lost.push(l));
    const sha = 'a'.repeat(64);
    const calls: Array<[string, () => Promise<unknown>]> = [
      ['session', () => client.session()],
      ['sign-out', () => client.signOut()],
      ['machines', () => client.machines()],
      ['index', () => client.index(machine.ref)],
      ['records', () => client.records(machine.ref, 'task', ['t-1'])],
      ['stream', () => client.stream(machine.ref, { kind: 'message', project: 'p', writer: 'w', after: 0 })],
      ['mark', () => client.mark(machine.ref, { v: 1, kind: 'message', project: 'p', writer: 'w', seq: 1 })],
      ['upload', () => client.upload(machine.ref, sha, new Uint8Array(1))],
      ['press', () => client.press(machine.ref, JSON.stringify({ v: 1, press: {} }))],
      ['fate', () => client.fate(machine.ref, 'key-12345')],
      ['cancel', () => client.cancel(machine.ref, 'key-12345')],
      ['push', () => client.keepPush({ v: 1, endpoint: 'https://push.test/x', keys: { p256dh: 'A'.repeat(87), auth: 'A'.repeat(22) }, kinds: ['task'] })],
      ['push off', () => client.dropPush('https://push.test/x')],
    ];
    for (const [what, call] of calls) await expect(call(), what).rejects.toMatchObject({ status: 401, error: 'no-session', detail: 'missing' });
    expect(lost).toEqual(calls.map(() => 'ended'));
    const file = await browser.transport.fetch(storeFilePath(machine.ref, sha, { kind: 'task', record: 't-1' }), {});
    expect([file.status, await file.json()]).toEqual([401, expect.objectContaining({ error: 'no-session', detail: 'missing' })]);
    await expect(client.feed()).rejects.toThrow('refused 401');
    // The sign-in's two answer.
    expect(await client.challenge()).toMatchObject({ v: 1 });
    // A sign-in its check refuses is the one 401 of a route that is the sign-in's own, and no session lost.
    await expect(client.signIn({} as never)).rejects.toMatchObject({ status: 401, error: 'no-session', detail: 'malformed' });
    expect(lost).toHaveLength(calls.length);

    const p = page(new SuiteBrowser(hub, owner.email), owner);
    await p.controller.start();
    expect(p.controller.view().at).toBe('gate');
  });
});

describe('a session never outlives the browser’s record of it', () => {
  it('is ended at the hub at the next start when the browser’s IndexedDB alone was deleted, before the sign-in shows; its cookie then reads nothing', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    await signedIn(page(browser, owner));
    const cookie = browser.session!;
    pages.splice(0).forEach((c) => c.stop());
    // The database deleted, the cookie kept: a page of the same browser starts over fresh stores.
    const next = page(browser, owner);
    const from = browser.asked.length;
    await next.controller.start();
    expect(next.controller.view().at).toBe('gate');
    expect(browser.asked.slice(from).filter((a) => a.path.startsWith('/api/store/'))).toEqual([
      { method: 'GET', path: '/api/store/session' },
      { method: 'DELETE', path: '/api/store/session' },
    ]);
    expect(browser.session).toBeUndefined();
    expect(await owner.browserFetch('/api/store/machines', { cookie })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'ended' } });
  });

  it('is ended at once when the browser’s write fails right after the hub set the cookie', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const kept = memorySessionStore();
    let cookie: string | undefined;
    const failing: SessionStore = {
      ...kept,
      save: async (o, record) => {
        if (!record.confirmed) return kept.save(o, record);
        cookie = browser.session;
        throw new DOMException('the disk is full', 'QuotaExceededError');
      },
    };
    const p = page(browser, owner, { sessions: failing });
    await p.controller.start();
    await p.controller.signIn();
    expect(at(p, 'gate')?.refusal).toMatchObject({ reason: 'not-kept' });
    expect(cookie).toBeDefined();
    expect(browser.session).toBeUndefined();
    expect(await kept.load(ORG)).toBeNull();
    expect(await owner.browserFetch('/api/store/machines', { cookie })).toMatchObject({ status: 401, body: { error: 'no-session', detail: 'ended' } });
  });

  it('says it is still signed in at the hub, never the plain sign-in, where the hub cannot be reached to end it; and ends it when it can', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    await signedIn(page(browser, owner));
    const cookie = browser.session!;
    pages.splice(0).forEach((c) => c.stop());
    const ending = (a: { method: string; path: string }) => a.method === 'DELETE' && a.path === '/api/store/session';
    browser.unreachable = ending;
    const stores = { sessions: memorySessionStore(), devices: memoryDeviceStore() };
    const p = page(browser, owner, stores);
    await p.controller.start();
    expect(at(p, 'not-ended')).toMatchObject({ trying: false });
    // Tried again at the next start: still out of reach, still said so.
    const next = page(browser, owner, stores);
    await next.controller.start();
    expect(next.controller.view().at).toBe('not-ended');
    expect(await owner.browserFetch('/api/store/machines', { cookie })).toMatchObject({ status: 200 });
    browser.unreachable = null;
    await next.controller.endAgain();
    expect(next.controller.view().at).toBe('gate');
    expect(await owner.browserFetch('/api/store/machines', { cookie })).toMatchObject({ status: 401, body: { detail: 'ended' } });
  });

  it('is marked to end before a sign-out is asked, so one the hub could not take is ended at the next start', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const stores = { sessions: memorySessionStore(), devices: memoryDeviceStore() };
    const view = await signedIn(page(browser, owner, stores));
    const cookie = browser.session!;
    browser.unreachable = (a) => a.method === 'DELETE';
    await pages[0].signOut();
    expect(view.copy.machines()).toEqual([]);
    expect(pages[0].view().at).toBe('not-ended');
    expect(await stores.sessions.load(ORG)).toMatchObject({ confirmed: false });
    browser.unreachable = null;
    const next = page(browser, owner, stores);
    await next.controller.start();
    expect(next.controller.view().at).toBe('gate');
    expect(await owner.browserFetch('/api/store/machines', { cookie })).toMatchObject({ status: 401 });
  });

  it('shows a session of another Access identity as what it is at the first 401, ends nothing, and reads the store again once the first is back', async () => {
    const other = await StoreMember.join(org, 'second@example.com');
    const browser = new SuiteBrowser(hub, owner.email);
    const stores = { sessions: memorySessionStore(), devices: memoryDeviceStore() };
    const p = page(browser, owner, stores);
    const view = await signedIn(p);
    await until(() => view.copy.records(machine.ref, 'task').length > 0, 'the task');
    browser.as = other.email;
    await view.copy.refresh();
    expect(p.controller.view().at).toBe('another-identity');
    expect(view.copy.machines()).toEqual([]);
    // Nothing is ended: the hub would refuse it, and the record waits for the first identity.
    expect(browser.asked.some((a) => a.method === 'DELETE')).toBe(false);
    expect(await stores.sessions.load(ORG)).toMatchObject({ confirmed: true });
    await p.controller.start();
    expect(p.controller.view().at).toBe('another-identity');
    expect(browser.asked.some((a) => a.method === 'DELETE')).toBe(false);
    browser.as = owner.email;
    await p.controller.start();
    const back = at(p, 'signed-in')!;
    expect(back.session.device).toBe(view.session.device);
    await until(() => back.copy.records(machine.ref, 'task').length > 0, 'the task again');
  });

  it('ends at the sign-in, the paired device kept and the copy emptied, at a 401 whose detail is missing or ended on any route', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const devices = memoryDeviceStore();
    const channel = await generateSigningKey(false);
    await devices.save(ORG, { deviceId: owner.browser.device.id, member: owner.id, channelKey: channel.privateKey, channelPub: owner.browser.device.channelPub, passkey: owner.passkey.passkey, state: { kind: 'listed' } });
    for (const [why, lose, read] of [
      ['missing', () => browser.cookies.clear(), (v: { copy: { refresh(): Promise<void> } }) => v.copy.refresh()],
      ['ended', () => owner.browserFetch('/api/store/session', { method: 'DELETE', cookie: browser.session! }), (v: { copy: { readMachine(r: string): Promise<void> } }) => v.copy.readMachine(machine.ref)],
    ] as const) {
      const p = page(browser, owner, { devices });
      const view = await signedIn(p);
      await until(() => view.copy.records(machine.ref, 'task').length > 0, 'the task');
      await lose();
      await read(view);
      const gate = await until(() => at(p, 'gate'), `the sign-in after ${why}`);
      expect(view.copy.machines(), why).toEqual([]);
      expect(view.copy.records(machine.ref, 'task'), why).toEqual([]);
      expect(await p.sessions.load(ORG), why).toBeNull();
      expect(await devices.load(ORG), why).toMatchObject({ deviceId: owner.browser.device.id, state: { kind: 'listed' } });
      await until(() => gate.pairing.view().loaded, 'the gate');
      expect(gate.pairing.view().record?.state).toEqual({ kind: 'listed' });
    }
  });
});

describe('a page that drew the store, leaving its signed-in state', () => {
  it('replaces its document at a sign-out the hub could not take, and the next says it is not ended while the hub is out of reach', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const stores = { sessions: memorySessionStore(), devices: memoryDeviceStore() };
    const left: LeaveNote[] = [];
    const view = await signedIn(page(browser, owner, { ...stores, leave: (note) => void left.push(note) }));
    await until(() => view.copy.records(machine.ref, 'task').length > 0, 'the task');
    browser.unreachable = (a) => a.method === 'DELETE';
    await pages[0]!.signOut();
    await until(() => left.length > 0, 'the document left');
    expect(left).toEqual([{ pushNote: false, notEnded: true }]);
    expect(pages[0]!.view().at).toBe('loading');
    expect(view.copy.machines()).toEqual([]);
    // The next document: every route of the store out of reach, the sign-out still owed
    browser.unreachable = (a) => a.path.startsWith('/api/store/');
    const next = page(browser, owner, { ...stores, left: left[0] });
    await next.controller.start();
    expect(next.controller.view().at).toBe('not-ended');
    browser.unreachable = null;
    await next.controller.endAgain();
    expect(next.controller.view().at).toBe('gate');
  });

  it('ends a sign-out still owed at the next start, though the record could not be marked as ending and the hub reads the session', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const kept = memorySessionStore();
    let refuseSaves = false;
    const sessions: SessionStore = { load: (o) => kept.load(o), forget: (o) => kept.forget(o), save: (o, r) => (refuseSaves ? Promise.reject(new Error('the write failed')) : kept.save(o, r)) };
    const stores = { sessions, devices: memoryDeviceStore() };
    const left: LeaveNote[] = [];
    await signedIn(page(browser, owner, { ...stores, leave: (note) => void left.push(note) }));
    const cookie = browser.session!;
    refuseSaves = true;
    browser.unreachable = (a) => a.method === 'DELETE';
    await pages[0]!.signOut();
    await until(() => left.length > 0, 'the document left');
    expect(left).toEqual([{ pushNote: false, notEnded: true }]);
    expect(await kept.load(ORG)).toMatchObject({ confirmed: true });
    browser.unreachable = null;
    refuseSaves = false;
    const next = page(browser, owner, { ...stores, left: left[0] });
    await next.controller.start();
    expect(next.controller.view().at).toBe('gate');
    expect(await owner.browserFetch('/api/store/machines', { cookie })).toMatchObject({ status: 401 });
  });

  it('replaces its document at a session ended or another identity’s, and the next start reads each again', async () => {
    const other = await StoreMember.join(org, 'leaving-second@example.com');
    for (const [why, lose, then] of [
      ['ended', (b: SuiteBrowser) => owner.browserFetch('/api/store/session', { method: 'DELETE', cookie: b.session! }), 'gate'],
      ['not-yours', (b: SuiteBrowser) => void (b.as = other.email), 'another-identity'],
    ] as const) {
      const browser = new SuiteBrowser(hub, owner.email);
      const stores = { sessions: memorySessionStore(), devices: memoryDeviceStore() };
      const left: LeaveNote[] = [];
      const view = await signedIn(page(browser, owner, { ...stores, leave: (note) => void left.push(note) }));
      await until(() => view.copy.records(machine.ref, 'task').length > 0, 'the task');
      await lose(browser);
      await view.copy.refresh();
      await until(() => left.length > 0, `the document left at ${why}`);
      expect(left, why).toEqual([{ pushNote: false, notEnded: false }]);
      expect(view.copy.machines(), why).toEqual([]);
      const next = page(browser, owner, { ...stores, left: left[0] });
      await next.controller.start();
      expect(next.controller.view().at, why).toBe(then);
      pages.splice(0).forEach((c) => c.stop());
    }
  });
});

describe('a sign-in with no answer to read', () => {
  /** The browser, whose answer to the sign-in's POST is lost after the hub set its cookie; `cookie` is that cookie. */
  function losing(browser: SuiteBrowser) {
    const lost = { cookie: undefined as string | undefined };
    const transport: StoreTransport = {
      ...browser.transport,
      fetch: async (path, init) => {
        const response = await browser.transport.fetch(path, init);
        if (init.method === 'POST' && path === '/api/store/session') {
          lost.cookie = browser.session;
          throw new TypeError('the answer was lost');
        }
        return response;
      },
    };
    return { transport, lost };
  }

  it('is settled at the hub before the sign-in is offered again: a session made under it is ended, never orphaned under a second key', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const { transport, lost } = losing(browser);
    const p = page(browser, owner, { transport });
    await p.controller.start();
    const from = browser.asked.length;
    await p.controller.signIn();
    expect(at(p, 'gate')).toMatchObject({ signingIn: false, refusal: { reason: 'unanswered' } });
    expect(browser.asked.slice(from).filter((a) => a.path === '/api/store/session')).toEqual([
      { method: 'POST', path: '/api/store/session' },
      { method: 'GET', path: '/api/store/session' },
      { method: 'DELETE', path: '/api/store/session' },
    ]);
    expect(lost.cookie).toBeDefined();
    expect(await owner.browserFetch('/api/store/machines', { cookie: lost.cookie! })).toMatchObject({ status: 401, body: { detail: 'ended' } });
    expect(await p.sessions.load(ORG)).toBeNull();
  });

  it('stays unresolved, as a session not ended, where the hub cannot be reached to settle it; and is ended once it can', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const { transport, lost } = losing(browser);
    const p = page(browser, owner, { transport });
    await p.controller.start();
    browser.unreachable = (a) => a.path === '/api/store/session' && a.method !== 'POST';
    await p.controller.signIn();
    expect(p.controller.view().at).toBe('not-ended');
    expect(await p.sessions.load(ORG)).toMatchObject({ confirmed: false });
    expect(await owner.browserFetch('/api/store/machines', { cookie: lost.cookie! })).toMatchObject({ status: 200 });
    browser.unreachable = null;
    await p.controller.endAgain();
    expect(p.controller.view().at).toBe('gate');
    expect(await owner.browserFetch('/api/store/machines', { cookie: lost.cookie! })).toMatchObject({ status: 401, body: { detail: 'ended' } });
  });
});

describe('losing Access as this member', () => {
  it('empties the copy at once when Access signs the browser in as someone the org does not hold, keeps the record, and reads again once the member is back', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const p = page(browser, owner);
    const view = await signedIn(p);
    await until(() => view.copy.records(machine.ref, 'task').length > 0, 'the task');
    browser.as = 'stranger@example.com';
    await view.copy.refresh();
    expect(p.controller.view()).toEqual({ at: 'failed', reason: 'not-a-member' });
    expect(view.copy.machines()).toEqual([]);
    expect(view.copy.records(machine.ref, 'task')).toEqual([]);
    expect(await p.sessions.load(ORG)).toMatchObject({ confirmed: true });
    browser.as = owner.email;
    await p.controller.start();
    const back = at(p, 'signed-in')!;
    expect(back.session.key.pub).toBe(view.session.key.pub);
    await until(() => back.copy.records(machine.ref, 'task').length > 0, 'the task again');
  });

  it('empties the copy at once when Access’s own session ends, whether or not the reload into it happens', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const p = page(browser, owner);
    const view = await signedIn(p);
    await until(() => view.copy.records(machine.ref, 'task').length > 0, 'the task');
    browser.accessLapsed = true;
    await view.copy.refresh();
    // The reload was asked for and, as a tab's guard may, did not happen: the page shows nothing of the store all the same.
    expect(p.reloads).toBe(1);
    expect(p.controller.view()).toEqual({ at: 'failed', reason: 'signed-out' });
    expect(view.copy.machines()).toEqual([]);
    expect(await p.sessions.load(ORG)).toMatchObject({ confirmed: true });
    browser.accessLapsed = false;
    await p.controller.start();
    expect(p.controller.view().at).toBe('signed-in');
  });
});

describe('removed at a Mac', () => {
  it('signs the page out by the feed’s 4403 through the site’s Worker; the next request is 401; a sign-in with that passkey is refused as no longer listed', async () => {
    const member = await StoreMember.join(org, 'removed@example.com');
    const browser = new SuiteBrowser(hub, member.email);
    const p = page(browser, member);
    await signedIn(p);
    await until(() => browser.asked.some((a) => a.path === '/api/store/socket') && browser.asked.some((a) => a.path === '/api/store/machines'), 'the feed and the first read');
    const cookie = browser.session!;
    const revoked = await revokedDevice(member.id, member.browser.device);
    await org.accept((s) => {
      const devices = s.members.find((m) => m.id === member.id)!.devices;
      devices.splice(devices.findIndex((d) => d.id === member.browser.device.id), 1);
      s.revoked.push(...revoked);
    });
    const asked = browser.asked.length;
    // Only the feed can say so: the copy reads nothing of its own for two minutes.
    await until(() => at(p, 'gate'), 'the sign-in after the feed closed', 25_000);
    expect(browser.asked.slice(asked)).toEqual([]);
    expect(await member.browserFetch('/api/store/machines', { cookie })).toMatchObject({ status: 401, body: { error: 'no-session' } });
    await p.controller.signIn();
    expect(at(p, 'gate')?.refusal).toMatchObject({ reason: 'not-listed', message: 'This browser’s passkey is not listed in the org. Pair this browser at a Mac.' });
  }, 60_000);
});

describe('the copy', () => {
  it('says the feed is down while it waits to be opened again, and not once it is open (the shell’s Band)', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    browser.unreachable = (asked) => asked.path === '/api/store/socket';
    const view = await signedIn(page(browser, owner));
    await until(() => view.copy.feedDown(), 'the feed down');
    browser.unreachable = null;
    await until(() => !view.copy.feedDown(), 'the feed open again');
    expect(browser.asked.filter((a) => a.path === '/api/store/socket').length).toBeGreaterThanOrEqual(2);
  });

  it('reads again a record whose digest changed and drops one the list no longer names, told by the feed', async () => {
    const m = await StoreMachine.listed(org, 'copy-mini');
    try {
      await m.ready();
      await m.sync('task', [wholeRecord('task', 'a-1', { title: 'one' }), wholeRecord('task', 'a-2', { title: 'two' })]);
      const view = await signedIn(page(new SuiteBrowser(hub, owner.email), owner));
      await until(() => view.copy.records(m.ref, 'task').length === 2, 'both tasks');
      await m.sync('task', [wholeRecord('task', 'a-1', { title: 'one, done' })]);
      await until(() => view.copy.records(m.ref, 'task')[0]?.body.title === 'one, done', 'the changed task');
      expect(view.copy.records(m.ref, 'task').map((r) => [r.envelope.id, r.body])).toEqual([['a-1', { title: 'one, done' }]]);
    } finally {
      m.close();
    }
  });

  it('reads again a stream whose record was replaced at a number it holds', async () => {
    const m = await StoreMachine.listed(org, 'stream-mini');
    try {
      await m.ready();
      const one = streamRecord('message', 'p-1', 'mini/s-1', 1, { text: 'one' });
      const two = streamRecord('message', 'p-1', 'mini/s-1', 2, { text: 'two' });
      await m.sync('message', [one, two], new Map(), { form: 'streams' });
      const view = await signedIn(page(new SuiteBrowser(hub, owner.email), owner));
      await until(() => view.copy.records(m.ref, 'message').length === 2, 'the stream');
      const replaced = streamRecord('message', 'p-1', 'mini/s-1', 2, { text: 'two, again' });
      const list = m.list('message', [one, replaced], { form: 'streams' });
      expect((await m.sendList(list)).status).toBe(200);
      expect((await m.sendRecords(list, [replaced])).status).toBe(200);
      await until(() => view.copy.records(m.ref, 'message')[1]?.body.text === 'two, again', 'the replacement');
      expect(view.copy.records(m.ref, 'message').map((r) => r.body)).toEqual([{ text: 'one' }, { text: 'two, again' }]);
    } finally {
      m.close();
    }
  });

  it('drops a stream’s tail the index no longer shows, behind a prefix that still matches', async () => {
    const m = await StoreMachine.listed(org, 'tail-mini');
    try {
      await m.ready();
      const at = (seq: number) => streamRecord('message', 'p-t', 'mini/s-t', seq, { n: seq });
      await m.sync('message', [at(1), at(2), at(3)], new Map(), { form: 'streams' });
      const view = await signedIn(page(new SuiteBrowser(hub, owner.email), owner));
      await until(() => view.copy.records(m.ref, 'message').length === 3, 'the stream');
      await m.sync('message', [at(1), at(2)], new Map(), { form: 'streams' });
      await until(() => view.copy.records(m.ref, 'message').length === 2, 'the tail gone');
      expect(view.copy.records(m.ref, 'message').map((r) => r.body)).toEqual([{ n: 1 }, { n: 2 }]);
    } finally {
      m.close();
    }
  });

  it('is empty for a member who owns no machine', async () => {
    const stranger = await StoreMember.join(org, 'owns-nothing@example.com');
    const view = await signedIn(page(new SuiteBrowser(hub, stranger.email), stranger));
    await view.copy.refresh();
    for (const m of view.copy.machines()) {
      expect(m.presses, m.ref).toEqual([]);
      for (const kind of m.kinds) expect(view.copy.records(m.ref, kind.kind), `${m.ref} ${kind.kind}`).toEqual([]);
    }
    expect(view.copy.records(machine.ref, 'task')).toEqual([]);
  });
});

/** A done of the board's, as its door takes one: a task's press is read as its Mac will read it before it is signed (H8's T7). */
const lineOf = (key: string = crypto.randomUUID()) => ({ v: 1, key, act: 'done', task: 't1', revision: 1, text: '', wake: null });

describe('a press', () => {
  it('sent again for an answer that was lost is one press, its bytes the ones signed for', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const view = await signedIn(page(browser, owner));
    const sent: string[] = [];
    let lose = 1;
    const losing: StoreTransport = {
      ...browser.transport,
      fetch: async (path, init) => {
        const response = await browser.transport.fetch(path, init);
        if (init.method === 'POST' && path.endsWith('/presses')) {
          sent.push(String(init.body));
          if (lose-- > 0) throw new TypeError('the answer was lost');
        }
        return response;
      },
    };
    const acts = pressing({ client: new StoreClient(losing), session: view.session, copy: view.copy, wait: async () => {} });
    const { key } = await acts.pressAct({ machine: machine.ref, kind: 'task', record: 't1', bound: null, lines: [lineOf()], bytes: [] });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    expect(JSON.parse(sent[0]).press).toMatchObject({ key, device: owner.browser.device.id, member: owner.id, certified: view.session.certified });
    const handed = (await machine.presses()).body.presses as Array<{ press: { key: string } }>;
    expect(handed.filter((h) => h.press.key === key)).toHaveLength(1);
    expect(view.copy.fate(machine.ref, key)).toEqual({ key, state: 'waiting' });
  });

  it('under a certificate that has ended is refused, and nothing is recorded', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const view = await signedIn(page(browser, owner));
    const client = new StoreClient(browser.transport);
    const key = await generateSigningKey(false);
    const now = Date.now();
    const certified = await owner.certify(owner.certificate({ key: key.pub, from: new Date(now - 120_000).toISOString(), until: new Date(now - 1_000).toISOString() }));
    const sent: string[] = [];
    const watching: StoreTransport = { ...browser.transport, fetch: (path, init) => (init.method === 'POST' && sent.push(String(init.body)), browser.transport.fetch(path, init)) };
    const acts = pressing({ client: new StoreClient(watching), session: { ...view.session, key, certified } });
    await expect(acts.pressAct({ machine: machine.ref, kind: 'task', record: 't1', bound: null, lines: [lineOf()], bytes: [] })).rejects.toMatchObject({
      status: 422,
      error: 'press-refused',
      refusal: 'not-proven',
      detail: 'expired',
    });
    expect(sent).toHaveLength(1);
    const pressed = (JSON.parse(sent[0]) as { press: { key: string } }).press.key;
    expect((await client.index(machine.ref)).presses.map((p) => p.key)).not.toContain(pressed);
    await expect(client.fate(machine.ref, pressed)).rejects.toMatchObject({ status: 404, error: 'not-found' });
  });

  it('names only files uploaded first: an upload, then the press that brings it, is recorded; a press naming a file not uploaded is refused', async () => {
    const view = await signedIn(page(new SuiteBrowser(hub, owner.email), owner));
    const bytes = Uint8Array.from({ length: 2048 }, (_, i) => (i * 31 + 3) % 256);
    const sha256 = await view.acts.upload(machine.ref, bytes);
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    const act = (files: string[]) => ({ machine: machine.ref, kind: 'task', record: 't1', bound: null, lines: [{ ...lineOf(), files: files.map((id) => ({ id, name: `${id.slice(0, 8)}.png` })) }], bytes: files });
    const { key } = await view.acts.pressAct(act([sha256]));
    expect(view.copy.fate(machine.ref, key)).toEqual({ key, state: 'waiting' });
    await expect(view.acts.pressAct(act(['b'.repeat(64)]))).rejects.toMatchObject({ status: 409, error: 'unknown-bytes' });
  });

  it('cancelled while it waits ends cancelled; a cancel once it was handed is refused, and the page shows it handed', async () => {
    const view = await signedIn(page(new SuiteBrowser(hub, owner.email), owner));
    const act = () => ({ machine: machine.ref, kind: 'task', record: 't1', bound: null, lines: [lineOf()], bytes: [] });
    const waiting = await view.acts.pressAct(act());
    expect(await view.acts.cancelPress(machine.ref, waiting.key)).toMatchObject({ key: waiting.key, state: 'answered', end: 'cancelled' });
    expect(view.copy.fate(machine.ref, waiting.key)).toMatchObject({ state: 'answered', end: 'cancelled' });
    const handed = await view.acts.pressAct(act());
    expect((await machine.presses()).status).toBe(200);
    expect(await view.acts.cancelPress(machine.ref, handed.key)).toEqual({ key: handed.key, state: 'handed' });
    expect(view.copy.fate(machine.ref, handed.key)).toEqual({ key: handed.key, state: 'handed' });
  });

  it('follows a press’s fate to the door’s answer by the feed, and reads it again as its verdicts come', async () => {
    const view = await signedIn(page(new SuiteBrowser(hub, owner.email), owner));
    const line = crypto.randomUUID();
    const { key } = await view.acts.pressAct({ machine: machine.ref, kind: 'task', record: 't1', bound: null, lines: [lineOf(line)], bytes: [] });
    expect((await machine.presses()).status).toBe(200);
    await until(() => view.copy.fate(machine.ref, key)?.state === 'handed', 'handed');
    const when = new Date().toISOString();
    expect((await machine.answers([{ v: 1, key, at: when, part: 'receipt', receipt: { applied: true } }])).status).toBe(200);
    await until(() => view.copy.fate(machine.ref, key)?.state === 'answered', 'the receipt');
    expect(view.copy.fate(machine.ref, key)).toMatchObject({ key, state: 'answered', receipt: { applied: true }, verdicts: {} });
    expect((await machine.answers([{ v: 1, key, at: when, part: 'verdict', line, verdict: { done: true } }])).status).toBe(200);
    await until(() => Object.keys((view.copy.fate(machine.ref, key) as { verdicts?: object }).verdicts ?? {}).length === 1, 'the verdict');
    expect(view.copy.fate(machine.ref, key)).toMatchObject({ verdicts: { [line]: { done: true } } });
  });
});
