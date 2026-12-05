// Push through the site's Worker on workerd (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5;
// acceptance 9's subscription, 4's second sentence and 10's push half). The page's own modules (src/fleet.ts,
// src/push/push.ts) sign in and register a subscription through the site, as session.test.ts drives them; the browser's
// push pieces are a stand-in whose subscription is a user agent of the hub's suites (it decrypts what the hub pushes,
// desk-hub/test/support/push.ts), and its service worker's kinds are the real worker's `KINDS_DRAWN` unless a case says
// otherwise. A scripted machine's notice then reaches the subscription as one push through the real hub, which the
// worker's own module draws.
import { base64urlDecode } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { startLocalHub, type LocalHub } from '../../desk-hub/test/support/local';
import { revokedDevice } from '../../desk-hub/test/support/org';
import { decrypt, userAgent, type UserAgent } from '../../desk-hub/test/support/push';
import { TestOrg } from '../../desk-hub/test/support/rl1';
import { StoreMachine, wholeRecord } from '../../desk-hub/test/support/store-machine';
import { StoreMember } from '../../desk-hub/test/support/store-member';
import { FleetController, type FleetView } from '../src/fleet';
import type { PushEnv } from '../src/push/push';
import { memoryDeviceStore } from '../src/session/device';
import { memorySessionStore } from '../src/session/sign-in';
import { PLACE_KINDS } from '../src/shell/places';
import { describeStorePush, KINDS_DRAWN, parseStorePush } from '../src/sw/notice';
import { SuiteBrowser } from './support/browser';
import { fleetSiblings, SITE_HOST, SITE_ORIGIN } from './support/site';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let hub: LocalHub;
let org: TestOrg;
let owner: StoreMember;
const machines: StoreMachine[] = [];
const pages: FleetController[] = [];
const agents = new Map<string, UserAgent>();
let named = 0;

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: [SITE_HOST] }, siblings: fleetSiblings(inject('fleetScripts')) });
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
});
afterEach(() => {
  for (const page of pages.splice(0)) page.stop();
});
afterAll(async () => {
  for (const m of machines) m.close();
  await hub?.close();
});

async function machine(owners?: string[]): Promise<StoreMachine> {
  const m = await StoreMachine.listed(org, `push-web-${++named}`, { owners });
  machines.push(m);
  await m.ready();
  await m.sync('task', []);
  await m.sync('question', []);
  return m;
}

/** A browser's push pieces, its subscription a suite user agent's, its worker drawing `drawn`. */
async function pushEnv(name: string, drawn: readonly string[] = KINDS_DRAWN): Promise<PushEnv & { agent: UserAgent }> {
  const agent = await userAgent(`https://push.test/${name}`);
  agents.set(agent.endpoint, agent);
  let held: { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; toJSON(): PushSubscriptionJSON; unsubscribe(): Promise<boolean> } | null = null;
  let permission: NotificationPermission = 'default';
  return {
    agent,
    notifications: { permission: () => permission, requestPermission: async () => (permission = 'granted') },
    pushManager: async () => ({
      getSubscription: async () => held,
      subscribe: async ({ applicationServerKey }) => {
        held = {
          endpoint: agent.endpoint,
          options: { applicationServerKey: Uint8Array.from(applicationServerKey).buffer },
          toJSON: () => ({ endpoint: agent.endpoint, keys: agent.keys }),
          unsubscribe: async () => {
            held = null;
            return true;
          },
        };
        return held;
      },
    }),
    standalone: null,
    kindsDrawn: async () => [...drawn],
    onWorkerChange: () => () => {},
  };
}

/** The page in a browser of `member`'s, signed in through the site's Worker, with `push` as its browser's push pieces. */
async function signedIn(member: StoreMember, push: PushEnv) {
  const browser = new SuiteBrowser(hub, member.email);
  const controller = new FleetController({
    transport: browser.transport,
    sessions: memorySessionStore(),
    devices: memoryDeviceStore(),
    createPasskey: () => Promise.reject(new Error('this suite pairs nothing')),
    certifyWith: () => (certificate) => member.certify(certificate),
    origin: SITE_ORIGIN,
    rpId: SITE_HOST,
    reload: () => {},
    log: () => {},
    push,
    pushKinds: PLACE_KINDS,
  });
  pages.push(controller);
  await controller.start();
  await controller.signIn();
  const view = controller.view();
  if (view.at !== 'signed-in') throw new Error(`not signed in: ${view.at}`);
  return { browser, controller, view: view as Extract<FleetView, { at: 'signed-in' }> };
}

async function until<T>(read: () => T | undefined | false | null, what: string, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(20);
  }
}

type Drawn = { to: string; title: string; options: ReturnType<typeof describeStorePush>['options'] };
/** The pushes `act` raises, decrypted as the user agent would and drawn by the worker's own module: waited for until
 * `count` came (none: a beat in which none comes), then a beat more for any beyond them. */
async function pushesOf(act: () => Promise<unknown>, count: number): Promise<Drawn[]> {
  const from = hub.pushes.length;
  await act();
  const deadline = Date.now() + 5000;
  while (hub.pushes.length < from + count && Date.now() < deadline) await sleep(10);
  await sleep(count === 0 ? 800 : 300);
  return Promise.all(
    hub.pushes.slice(from).map(async (p) => {
      const agent = agents.get(p.endpoint);
      if (!agent) return { to: p.endpoint, title: '(not a suite agent)', options: { body: '', data: { url: '' } } };
      const payload: unknown = JSON.parse(new TextDecoder().decode(await decrypt(agent, p.body)));
      const parsed = parseStorePush(payload);
      expect(parsed, JSON.stringify(payload)).not.toBeNull();
      return { to: p.endpoint, ...describeStorePush(parsed) };
    }),
  );
}

const task = (id: string, notice: string) => wholeRecord('task', id, { title: id }, { notice: { id: notice, line: `${id} needs you` } });
const question = (id: string, session: string, owners: string[], notice: string) =>
  wholeRecord('question', id, { header: id }, { whose: { of: 'session', session, project: null, owners: [...owners].sort() }, notice: { id: notice, line: `${id}?` } });

describe('a subscription', () => {
  it('is registered under the session through the site, lists task and question, and a scripted machine’s notice reaches it as one push the worker draws', async () => {
    const env = await pushEnv('owner-phone');
    const { view, browser } = await signedIn(owner, env);
    expect(view.push.state()).toEqual({ kind: 'off' });
    await view.push.enable();
    expect(view.push.state()).toEqual({ kind: 'on', kinds: ['task', 'question'] });
    // Through the site, by the store's route alone: the hub's key by the one older route the site hands on.
    expect(browser.asked.filter((a) => a.path.startsWith('/api/push') || a.path === '/api/store/push')).toEqual([
      { method: 'GET', path: '/api/push/key' },
      { method: 'PUT', path: '/api/store/push' },
    ]);
    // Bound to the session's device.
    const listed = (await (await hub.fetchAs(owner.email, '/api/push/subscriptions')).json()) as { subscriptions: Array<{ endpoint: string; device?: string }> };
    expect(listed.subscriptions.find((s) => s.endpoint === env.agent.endpoint)).toMatchObject({ device: owner.browser.device.id });

    const m = await machine();
    const pushed = await pushesOf(() => m.sync('task', [task('t-1', 'notice-t-0001')]), 1);
    expect(pushed).toEqual([
      { to: env.agent.endpoint, title: 't-1 needs you', options: { body: m.rl1.name, tag: `task/${m.ref}/t-1`, renotify: true, data: { url: `/machines/${m.ref}/tasks/t-1` } } },
    ]);
    const asked = await pushesOf(() => m.sync('question', [question('q-1', 'sess-1', [owner.id], 'notice-q-0001')]), 1);
    expect(asked).toEqual([
      { to: env.agent.endpoint, title: 'q-1?', options: { body: m.rl1.name, tag: `question/${m.ref}/q-1`, renotify: true, data: { url: `/machines/${m.ref}/s/q-1` } } },
    ]);
  });

  it('made by a page whose worker draws fewer kinds lists only those, and a notice of a kind it does not list raises nothing', async () => {
    const env = await pushEnv('older-worker', ['task']);
    const { view } = await signedIn(owner, env);
    await view.push.enable();
    expect(view.push.state()).toEqual({ kind: 'on', kinds: ['task'] });
    const m = await machine();
    const pushed = await pushesOf(() => m.sync('question', [question('q-2', 'sess-2', [owner.id], 'notice-q-0002')]), 1);
    expect(pushed.map((p) => p.to)).not.toContain(env.agent.endpoint);
  });

  it('is registered again at the next start under a session, asking nothing', async () => {
    const env = await pushEnv('restarted');
    const first = await signedIn(owner, env);
    await first.view.push.enable();
    first.controller.stop();
    const again = await signedIn(owner, env);
    await until(() => again.view.push.state().kind === 'on', 'the subscription registered again');
    expect(again.browser.asked.filter((a) => a.path === '/api/store/push')).toEqual([{ method: 'PUT', path: '/api/store/push' }]);
  });

  it('turned off is sent nothing more', async () => {
    const env = await pushEnv('turned-off');
    const { view } = await signedIn(owner, env);
    await view.push.enable();
    await view.push.disable();
    expect(view.push.state()).toEqual({ kind: 'off' });
    const m = await machine();
    const pushed = await pushesOf(() => m.sync('task', [task('t-off', 'notice-off-001')]), 1);
    expect(pushed.map((p) => p.to)).not.toContain(env.agent.endpoint);
  });

  it('subscribes under the hub’s own key, as the site hands it on', async () => {
    const env = await pushEnv('keyed');
    let key: Uint8Array | null = null;
    const manager = env.pushManager!;
    env.pushManager = async () => {
      const real = await manager();
      return { ...real, subscribe: (o) => ((key = o.applicationServerKey), real.subscribe(o)) };
    };
    const { view } = await signedIn(owner, env);
    await view.push.enable();
    const { key: hubKey } = (await (await hub.fetchAs(owner.email, '/api/push/key')).json()) as { key: string };
    expect(key).toEqual(base64urlDecode(hubKey));
  });
});

describe('with Access alone', () => {
  it('registers no store subscription through the site, and one the hub’s older route kept, at the site’s origin or the hub’s, is sent no store notice', async () => {
    const browser = new SuiteBrowser(hub, owner.email);
    const older = await userAgent('https://push.test/older-road');
    agents.set(older.endpoint, older);
    const call = { v: 1, endpoint: older.endpoint, keys: older.keys, kinds: ['task'] };
    const asJson = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    // No session: the store's route refuses it through the site.
    const store = await browser.transport.fetch('/api/store/push', asJson('PUT', call));
    expect(store.status).toBe(401);
    expect(await store.json()).toMatchObject({ error: 'no-session', detail: 'missing' });
    // The older route is none the site hands on.
    expect((await browser.transport.fetch('/api/push/subscriptions', asJson('PUT', { endpoint: older.endpoint, keys: older.keys }))).status).toBe(404);
    // At the hub's own origin, the older route keeps it, and the store sends it nothing.
    expect((await hub.fetchAs(owner.email, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: older.endpoint, keys: older.keys } })).status).toBe(200);
    const m = await machine();
    const pushed = await pushesOf(() => m.sync('task', [task('t-older', 'notice-older-1')]), 0);
    expect(pushed.map((p) => p.to)).not.toContain(older.endpoint);
  });
});

describe('removed at a Mac', () => {
  it('is sent no push: a new state that drops the device stops its notifications', async () => {
    const member = await StoreMember.join(org, 'push-removed@example.com');
    const env = await pushEnv('removed-phone');
    const { view } = await signedIn(member, env);
    await view.push.enable();
    const m = await machine([org.admin, member.id]);
    expect((await pushesOf(() => m.sync('task', [task('r-1', 'notice-r-0001')]), 1)).map((p) => p.to)).toContain(env.agent.endpoint);
    const revoked = await revokedDevice(member.id, member.browser.device);
    await org.accept((s) => {
      const devices = s.members.find((x) => x.id === member.id)!.devices;
      devices.splice(devices.findIndex((d) => d.id === member.browser.device.id), 1);
      s.revoked.push(...revoked);
    });
    const after = await pushesOf(() => m.sync('task', [task('r-1', 'notice-r-0001'), task('r-2', 'notice-r-0002')]), 0);
    expect(after.map((p) => p.to)).not.toContain(env.agent.endpoint);
  });
});

