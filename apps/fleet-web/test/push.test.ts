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
import { StoreMachine, streamRecord, wholeRecord } from '../../desk-hub/test/support/store-machine';
import { StoreMember } from '../../desk-hub/test/support/store-member';
import { FleetController, type FleetDeps, type FleetView, type LeaveNote } from '../src/fleet';
import type { StoreTransport } from '@shared/store-client/client';
import { memoryPushMarks, type PushEnv, type PushMarks } from '../src/push/push';
import { memoryDeviceStore, type DeviceStore } from '../src/session/device';
import { memorySessionStore, type SessionStore } from '../src/session/sign-in';
import { PLACE_KINDS } from '../src/shell/places';
import { onPush } from '../src/sw/handlers';
import { describeStorePush, KINDS_DRAWN, parseStorePush } from '../src/sw/notice';
import { authorizedNow, memoryGrants, type GrantStore } from '../src/sw/grant';
import { SuiteBrowser } from './support/browser';
import { fleetSiblings, SITE_HOST, SITE_ORIGIN } from './support/site';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let hub: LocalHub;
let org: TestOrg;
let owner: StoreMember;
const machines: StoreMachine[] = [];
const pages: FleetController[] = [];
const agents = new Map<string, UserAgent>();
/** The browser each suite endpoint was made in, whose worker draws what reaches it. */
const browsersOf = new Map<string, Phone>();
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

/** A browser's push pieces: each subscription a fresh suite user agent's, let go by `unsubscribe` as `letGoWith` says
 * (by default at once), after which its push service refuses it (410), as a real one does; its worker drawing `drawn`. */
type TestPushEnv = PushEnv & { held(): { endpoint: string } | null; made: string[]; letGoWith(answer: () => Promise<boolean>): void; shown: string[] };
function pushEnv(name: string, drawn: readonly string[] = KINDS_DRAWN): TestPushEnv {
  let held: { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; toJSON(): PushSubscriptionJSON; unsubscribe(): Promise<boolean> } | null = null;
  let permission: NotificationPermission = 'default';
  let letGo: () => Promise<boolean> = async () => true;
  const lockOf = () => {
    let lock: Promise<unknown> = Promise.resolve();
    return <T,>(work: () => Promise<T>): Promise<T> => {
      const run = lock.then(work);
      lock = run.catch(() => {});
      return run;
    };
  };
  const shown: string[] = [];
  const made: string[] = [];
  return {
    held: () => held,
    made,
    letGoWith: (answer) => void (letGo = answer),
    notifications: { permission: () => permission, requestPermission: async () => (permission = 'granted') },
    pushManager: async () => ({
      getSubscription: async () => held,
      subscribe: async ({ applicationServerKey }) => {
        const agent = await userAgent(`https://push.test/${name}-${made.length + 1}`);
        agents.set(agent.endpoint, agent);
        made.push(agent.endpoint);
        const subscription = {
          endpoint: agent.endpoint,
          options: { applicationServerKey: Uint8Array.from(applicationServerKey).buffer },
          toJSON: () => ({ endpoint: agent.endpoint, keys: agent.keys }),
          unsubscribe: async () => {
            const gone = await letGo();
            if (!gone) return false;
            hub.pushAnswers.set(agent.endpoint, 410);
            if (held === subscription) held = null;
            return true;
          },
        };
        held = subscription;
        return held;
      },
    }),
    standalone: null,
    kindsDrawn: async () => [...drawn],
    onWorkerChange: () => () => {},
    shown,
    closeShown: async () => void shown.splice(0),
    clearBadge: async () => {},
    setBadge: async () => {},
    exclusive: lockOf(),
    drawing: lockOf(),
  };
}

/** One browser, kept across its page's loads: its cookies, its push pieces and what its storage holds. */
type Phone = { browser: SuiteBrowser; push: TestPushEnv; marks: PushMarks; grants: GrantStore & { clear(): void }; sessions: SessionStore; devices: DeviceStore };
function phone(member: StoreMember, name: string, drawn?: readonly string[]): Phone {
  const at: Phone = { browser: new SuiteBrowser(hub, member.email), push: pushEnv(name, drawn), marks: memoryPushMarks(), grants: memoryGrants(), sessions: memorySessionStore(), devices: memoryDeviceStore() };
  const subscribe = at.push.pushManager!;
  at.push.pushManager = async () => {
    const manager = await subscribe();
    return { ...manager, subscribe: async (o) => ((s) => (browsersOf.set(s.endpoint, at), s))(await manager.subscribe(o)) };
  };
  return at;
}

/** The page loaded in `at`, the passkey `member`'s, started. */
/** A tab's transport that holds what `hold` names until its promise settles: before it is asked (`request`), or once
 * the hub answered it (`answer`). */
type Hold = { request?: (path: string, init: RequestInit) => Promise<void> | undefined; answer?: (path: string, init: RequestInit) => Promise<void> | undefined };
const held = (at: Phone, hold: Hold): StoreTransport => ({
  connect: (path) => at.browser.transport.connect(path),
  fetch: async (path, init) => {
    await hold.request?.(path, init);
    const response = await at.browser.transport.fetch(path, init);
    await hold.answer?.(path, init);
    return response;
  },
});

async function load(at: Phone, member: StoreMember, transport: StoreTransport = at.browser.transport, document: Pick<FleetDeps, 'leave' | 'left'> = {}): Promise<FleetController> {
  const controller = new FleetController({
    ...document,
    transport,
    sessions: at.sessions,
    devices: at.devices,
    createPasskey: () => Promise.reject(new Error('this suite pairs nothing')),
    certifyWith: () => (certificate) => member.certify(certificate),
    origin: SITE_ORIGIN,
    rpId: SITE_HOST,
    reload: () => {},
    log: () => {},
    push: at.push,
    pushKinds: PLACE_KINDS,
    pushMarks: at.marks,
    pushGrants: at.grants,
  });
  pages.push(controller);
  await controller.start();
  return controller;
}

const signedInView = (controller: FleetController) => {
  const view = controller.view();
  if (view.at !== 'signed-in') throw new Error(`not signed in: ${view.at}`);
  return view as Extract<FleetView, { at: 'signed-in' }>;
};

/** The page in `at` (a fresh browser of `member`'s, by default), signed in through the site's Worker. */
async function signedIn(member: StoreMember, at: Phone = phone(member, 'phone'), transport?: StoreTransport, document: Pick<FleetDeps, 'leave' | 'left'> = {}) {
  const controller = await load(at, member, transport, document);
  if (controller.view().at === 'gate') await controller.signIn();
  return { ...at, controller, view: signedInView(controller) };
}

/** Waits for whatever the start's retirement began in the background. */
const retired = async (at: Phone) => until(async () => at.push.held() === null, 'release of the subscription');

async function until<T>(read: () => T | undefined | false | null | Promise<T | undefined | false | null>, what: string, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(20);
  }
}

type Drawn = { to: string; title: string; options: ReturnType<typeof describeStorePush>['options'] };
/** What the worker of the browser holding `endpoint` draws of `payload` (the last it shows): its own `onPush`, on that
 * browser's grant for the subscription it holds now. */
async function drawnBy(endpoint: string, payload: unknown): Promise<Omit<Drawn, 'to'>> {
  const at = browsersOf.get(endpoint);
  if (!at) {
    const parsed = parseStorePush(payload);
    expect(parsed, JSON.stringify(payload)).not.toBeNull();
    return describeStorePush(parsed);
  }
  let shown: Omit<Drawn, 'to'> | null = null;
  await onPush(
    {
      registration: { showNotification: async (title, options) => void (shown = { title, options: options as Drawn['options'] }) },
      clients: { matchAll: async () => [], openWindow: async () => {} },
      authorized: () => authorizedNow(async () => at.push.held(), at.grants),
      drawing: (work) => at.push.drawing(work),
    },
    { json: () => payload },
  );
  return shown!;
}

const PLAIN = { title: 'Fleet', options: { body: 'Something is waiting for you. Open Fleet.', data: { url: '/' } } };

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
      return { to: p.endpoint, ...(await drawnBy(p.endpoint, payload)) };
    }),
  );
}

const task = (id: string, notice: string) => wholeRecord('task', id, { title: id }, { notice: { id: notice, line: `${id} needs you` } });
const question = (id: string, session: string, owners: string[], notice: string) =>
  wholeRecord('question', id, { header: id }, { whose: { of: 'session', session, project: null, owners: [...owners].sort() }, notice: { id: notice, line: `${id}?` } });

describe('a subscription', () => {
  it('is registered under the session through the site, lists question, task and message, and a scripted machine’s notice reaches it as one push the worker draws', async () => {
    const { view, browser, push: env } = await signedIn(owner, phone(owner, 'owner-phone'));
    await until(() => view.push.state().kind !== 'reading', 'the start read');
    expect(view.push.state()).toEqual({ kind: 'off' });
    await view.push.enable();
    // The places' kinds, in R35's order: Messages names `message` (FV4's G4, acceptance 7)
    expect(view.push.state()).toEqual({ kind: 'on', kinds: ['question', 'task', 'message'] });
    // Through the site, by the store's route alone: the hub's key by the one older route the site hands on.
    expect(browser.asked.filter((a) => a.path.startsWith('/api/push') || a.path === '/api/store/push')).toEqual([
      { method: 'GET', path: '/api/push/key' },
      { method: 'PUT', path: '/api/store/push' },
    ]);
    // Bound to the session's device.
    const listed = (await (await hub.fetchAs(owner.email, '/api/push/subscriptions')).json()) as { subscriptions: Array<{ endpoint: string; device?: string }> };
    const endpoint = env.held()!.endpoint;
    expect(listed.subscriptions.find((s) => s.endpoint === endpoint)).toMatchObject({ device: owner.browser.device.id });

    const m = await machine();
    const pushed = await pushesOf(() => m.sync('task', [task('t-1', 'notice-t-0001')]), 1);
    expect(pushed).toEqual([
      { to: endpoint, title: 't-1 needs you', options: { body: m.rl1.name, tag: `task/${m.ref}/t-1`, renotify: true, data: { url: `/machines/${m.ref}/tasks/t-1` } } },
    ]);
    const asked = await pushesOf(() => m.sync('question', [question('q-1', 'sess-1', [owner.id], 'notice-q-0001')]), 1);
    expect(asked).toEqual([
      { to: endpoint, title: 'q-1?', options: { body: m.rl1.name, tag: `question/${m.ref}/q-1`, renotify: true, data: { url: `/machines/${m.ref}/s/q-1` } } },
    ]);
    // A message's notice (H5's MS6) opens its conversation (FV4's acceptance 7); a stream's first list is backlog
    const message = (seq: number, notice: boolean) =>
      streamRecord('message', 'p', 'w', seq, { text: `m${seq}` }, { whose: { of: 'session', session: 'sess-m', project: 'p', owners: [owner.id] }, ...(notice ? { notice: { id: 'bold-italic', line: 'Say which', alias: 'ux-wave' } } : {}) });
    await m.sync('message', [message(1, false)], new Map(), { form: 'streams' });
    const told = await pushesOf(() => m.sync('message', [message(1, false), message(2, true)], new Map(), { form: 'streams' }), 1);
    expect(told).toEqual([
      { to: endpoint, title: 'Say which', options: { body: `ux-wave · ${m.rl1.name}`, tag: `message/${m.ref}/sess-m`, renotify: true, data: { url: `/machines/${m.ref}/messages/sess-m` } } },
    ]);
  });

  it('made by a page whose worker draws fewer kinds lists only those, and a notice of a kind it does not list raises nothing', async () => {
    const { view, push: env } = await signedIn(owner, phone(owner, 'older-worker', ['task']));
    await view.push.enable();
    expect(view.push.state()).toEqual({ kind: 'on', kinds: ['task'] });
    const m = await machine();
    const pushed = await pushesOf(() => m.sync('question', [question('q-2', 'sess-2', [owner.id], 'notice-q-0002')]), 1);
    expect(pushed.map((p) => p.to)).not.toContain(env.held()!.endpoint);
  });

  it('is registered again at the next start under a session, asking nothing', async () => {
    const at = phone(owner, 'restarted');
    const first = await signedIn(owner, at);
    await first.view.push.enable();
    first.controller.stop();
    const again = await signedIn(owner, at);
    await until(() => again.view.push.state().kind === 'on', 'the subscription registered again');
    expect(again.browser.asked.filter((a) => a.path === '/api/store/push').map((a) => a.method)).toEqual(['PUT', 'PUT']);
    expect(at.push.made).toHaveLength(1);
  });

  it('turned off is sent nothing more', async () => {
    const { view, push: env } = await signedIn(owner, phone(owner, 'turned-off'));
    await view.push.enable();
    const endpoint = env.held()!.endpoint;
    await view.push.disable();
    expect(view.push.state()).toEqual({ kind: 'off' });
    const m = await machine();
    const pushed = await pushesOf(() => m.sync('task', [task('t-off', 'notice-off-001')]), 1);
    expect(pushed.map((p) => p.to)).not.toContain(endpoint);
  });

  it('subscribes under the hub’s own key, as the site hands it on', async () => {
    const at = phone(owner, 'keyed');
    const env = at.push;
    let key: Uint8Array | null = null;
    const manager = env.pushManager!;
    env.pushManager = async () => {
      const real = await manager();
      return { ...real, subscribe: (o) => ((key = o.applicationServerKey), real.subscribe(o)) };
    };
    const { view } = await signedIn(owner, at);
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
    const { view, push: env } = await signedIn(member, phone(member, 'removed-phone'));
    await view.push.enable();
    const endpoint = env.held()!.endpoint;
    const m = await machine([org.admin, member.id]);
    expect((await pushesOf(() => m.sync('task', [task('r-1', 'notice-r-0001')]), 1)).map((p) => p.to)).toContain(endpoint);
    const revoked = await revokedDevice(member.id, member.browser.device);
    await org.accept((s) => {
      const devices = s.members.find((x) => x.id === member.id)!.devices;
      devices.splice(devices.findIndex((d) => d.id === member.browser.device.id), 1);
      s.revoked.push(...revoked);
    });
    const after = await pushesOf(() => m.sync('task', [task('r-1', 'notice-r-0001'), task('r-2', 'notice-r-0002')]), 0);
    expect(after.map((p) => p.to)).not.toContain(endpoint);
  });
});


describe('across an account boundary', () => {
  /** A's phone with notifications on, and the endpoint they reach. */
  async function onFor(member: StoreMember, name: string) {
    const at = phone(member, name);
    const first = await signedIn(member, at);
    await first.view.push.enable();
    first.controller.stop();
    return { at, endpoint: at.push.held()!.endpoint };
  }
  /** Two notices to `endpoint`'s account after it was let go: the first may still try the dead endpoint, which its push
   * service refuses and the hub drops; the second reaches it no more, and nothing either raises is drawn there. */
  async function notReached(m: StoreMachine, endpoint: string, prefix: string) {
    await pushesOf(() => m.sync('task', [task(`${prefix}-1`, `notice-${prefix}-001`)]), 0);
    const later = await pushesOf(() => m.sync('task', [task(`${prefix}-1`, `notice-${prefix}-001`), task(`${prefix}-2`, `notice-${prefix}-002`)]), 0);
    expect(later.map((p) => p.to)).not.toContain(endpoint);
  }

  it('lets go of one account’s subscription when the browser opens as another, still at the gate', async () => {
    const a = await StoreMember.join(org, 'push-a1@example.com');
    const b = await StoreMember.join(org, 'push-b1@example.com');
    const { at, endpoint } = await onFor(a, 'boundary-gate');
    const m = await machine([org.admin, a.id]);
    at.browser.cookies.clear();
    at.browser.as = b.email;
    const page = await load(at, b);
    expect(page.view().at).toBe('gate');
    await retired(at);
    expect(await at.grants.read()).toBeNull();
    await notReached(m, endpoint, 'gate');
  });

  it('lets go of it when Access opens as another account in front of the session', async () => {
    const a = await StoreMember.join(org, 'push-a2@example.com');
    const b = await StoreMember.join(org, 'push-b2@example.com');
    const { at, endpoint } = await onFor(a, 'boundary-identity');
    const m = await machine([org.admin, a.id]);
    at.browser.as = b.email;
    const page = await load(at, b);
    expect(page.view().at).toBe('another-identity');
    await retired(at);
    expect(await at.grants.read()).toBeNull();
    await notReached(m, endpoint, 'identity');
  });

  it('lets go of it even when the next account’s registration is refused', async () => {
    const a = await StoreMember.join(org, 'push-a3@example.com');
    const b = await StoreMember.join(org, 'push-b3@example.com');
    const { at, endpoint } = await onFor(a, 'boundary-refused');
    const m = await machine([org.admin, a.id]);
    for (let i = 0; i < 20; i++) {
      const filler = await userAgent(`https://push.test/b3-filler-${i}`);
      expect((await hub.fetchAs(b.email, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: filler.endpoint, keys: filler.keys } })).status).toBe(200);
    }
    at.browser.cookies.clear();
    at.browser.as = b.email;
    const { view } = await signedIn(b, at);
    await view.push.enable();
    expect(view.push.state()).toMatchObject({ kind: 'unsynced', why: 'refused' });
    expect(at.push.held()?.endpoint).not.toBe(endpoint);
    await notReached(m, endpoint, 'refused');
  });

  it('draws no content of a notice that reaches the browser while the retirement is still under way', async () => {
    const a = await StoreMember.join(org, 'push-a4@example.com');
    const b = await StoreMember.join(org, 'push-b4@example.com');
    const { at, endpoint } = await onFor(a, 'boundary-pending');
    const m = await machine([org.admin, a.id]);
    let release!: () => void;
    at.push.letGoWith(() => new Promise<boolean>((done) => (release = () => done(true))));
    at.browser.cookies.clear();
    at.browser.as = b.email;
    await load(at, b);
    await until(async () => (await at.grants.read()) === null, 'the grant revoked');
    expect(at.push.held()?.endpoint).toBe(endpoint);
    const pushed = await pushesOf(() => m.sync('task', [task('p-1', 'notice-p-0001')]), 1);
    expect(pushed.filter((p) => p.to === endpoint)).toEqual([{ to: endpoint, ...PLAIN }]);
    release();
    await retired(at);
  });

  it('draws no content where the browser will not let the subscription go, and gives the next account a fresh one or none', async () => {
    const a = await StoreMember.join(org, 'push-a5@example.com');
    const b = await StoreMember.join(org, 'push-b5@example.com');
    const { at, endpoint } = await onFor(a, 'boundary-kept');
    const m = await machine([org.admin, a.id]);
    at.push.letGoWith(async () => false);
    at.browser.cookies.clear();
    at.browser.as = b.email;
    await load(at, b);
    await until(() => at.browser.asked.some((x) => x.method === 'DELETE' && x.path === '/api/store/push'), 'the drop tried');
    expect(at.push.held()?.endpoint).toBe(endpoint);
    const pushed = await pushesOf(() => m.sync('task', [task('k-1', 'notice-k-0001')]), 1);
    expect(pushed.filter((p) => p.to === endpoint)).toEqual([{ to: endpoint, ...PLAIN }]);
    // B's own: never the endpoint A's notices still reach.
    const { view } = await signedIn(b, at);
    await view.push.enable();
    expect(view.push.state()).toMatchObject({ kind: 'unsynced', why: 'browser' });
    expect(at.browser.asked.filter((x) => x.method === 'PUT' && x.path === '/api/store/push')).toHaveLength(1);
  });
});

describe('on evidence of another identity, whatever the page shows', () => {
  async function onFor(member: StoreMember, name: string) {
    const at = phone(member, name);
    const first = await signedIn(member, at);
    await first.view.push.enable();
    first.controller.stop();
    return { at, endpoint: at.push.held()!.endpoint };
  }

  it('retires on a session of another identity met while the start is still loading', async () => {
    const a = await StoreMember.join(org, 'push-a6@example.com');
    const b = await StoreMember.join(org, 'push-b6@example.com');
    const { at } = await onFor(a, 'loading-identity');
    // Access answers as A, then signs B in before the session is read: the hub's answer is `not-yours`.
    at.browser.unreachable = (asked) => {
      if (asked.path === '/api/store/session') at.browser.as = b.email;
      return false;
    };
    const page = await load(at, a);
    expect(page.view().at).toBe('another-identity');
    await retired(at);
    expect(await at.grants.read()).toBeNull();
  });

  it('retires on a definitive identity although the site’s settings failed beside it', async () => {
    const a = await StoreMember.join(org, 'push-a7@example.com');
    const b = await StoreMember.join(org, 'push-b7@example.com');
    const { at } = await onFor(a, 'site-failed');
    at.browser.cookies.clear();
    at.browser.as = b.email;
    at.browser.unreachable = (asked) => asked.path === '/site.json';
    const page = await load(at, b);
    expect(page.view()).toEqual({ at: 'failed', reason: 'site' });
    await retired(at);
    expect(await at.grants.read()).toBeNull();
  });

  it('retires whatever the browser holds when Access signed in someone the org does not hold, with no hint of whose it was', async () => {
    const a = await StoreMember.join(org, 'push-a8@example.com');
    const { at } = await onFor(a, 'not-a-member');
    at.marks.setAskedBy(null);
    at.browser.cookies.clear();
    at.browser.as = 'stranger@example.com';
    const page = await load(at, a);
    expect(page.view()).toEqual({ at: 'failed', reason: 'not-a-member' });
    await retired(at);
    expect(await at.grants.read()).toBeNull();
  });
});

describe('a registration in flight', () => {
  const deferred = () => {
    let release!: () => void;
    return { promise: new Promise<void>((done) => (release = done)), release: () => release() };
  };

  it('authorises nothing when a tab started after a sign-out began enables before the session’s ending lands', async () => {
    const member = await StoreMember.join(org, 'push-mid-signout@example.com');
    const at = phone(member, 'mid-signout');
    const ending = deferred();
    let asked = false;
    const tabA = await signedIn(member, at, held(at, { request: (path, init) => (path === '/api/store/session' && init.method === 'DELETE' ? ((asked = true), ending.promise) : undefined) }));
    const signingOut = tabA.controller.signOut();
    await until(() => asked, 'the session’s ending asked');
    // A tab opened now: the session still stands at the hub.
    const tabB = await signedIn(member, at);
    await until(() => tabB.view.push.state().kind !== 'reading', 'the tab’s start read');
    await tabB.view.push.enable();
    ending.release();
    await signingOut;
    await until(async () => at.push.held() === null && (await at.grants.read()) === null, 'the tab’s registration retired');
  });

  it('fails its grant write when another account starts while the hub’s answer is on its way', async () => {
    const a = await StoreMember.join(org, 'push-a9@example.com');
    const b = await StoreMember.join(org, 'push-b9@example.com');
    const at = phone(a, 'answer-delayed');
    const answer = deferred();
    let answered = false;
    const tabA = await signedIn(a, at, held(at, { answer: (path, init) => (path === '/api/store/push' && init.method === 'PUT' ? ((answered = true), answer.promise) : undefined) }));
    await until(() => tabA.view.push.state().kind !== 'reading', 'the tab’s start read');
    const enabling = tabA.view.push.enable();
    await until(() => answered, 'the hub took the registration');
    at.browser.cookies.clear();
    at.browser.as = b.email;
    const tabB = await load(at, b);
    expect(tabB.view().at).toBe('gate');
    await until(async () => (await at.grants.epoch()) > 0, 'the epoch raised');
    answer.release();
    await enabling;
    expect(await at.grants.read()).toBeNull();
    await until(() => at.push.held() === null, 'A’s registration let go');
  });
});

describe('a start that cannot attribute what is shown', () => {
  it('closes it, even with no grant at all', async () => {
    const a = await StoreMember.join(org, 'push-a10@example.com');
    const b = await StoreMember.join(org, 'push-b10@example.com');
    const at = phone(a, 'unattributed');
    const first = await signedIn(a, at);
    await first.view.push.enable();
    first.controller.stop();
    at.push.shown.push('a notice of A’s');
    at.grants.clear();
    at.browser.cookies.clear();
    at.browser.as = b.email;
    await load(at, b);
    await until(() => at.push.shown.length === 0, 'what is shown closed');
  });
});

describe('a grant lost', () => {
  it('draws the next push plain while the subscription stays', async () => {
    const member = await StoreMember.join(org, 'push-lost@example.com');
    const at = phone(member, 'grant-lost');
    const { view } = await signedIn(member, at);
    await view.push.enable();
    const endpoint = at.push.held()!.endpoint;
    const m = await machine([org.admin, member.id]);
    at.grants.clear();
    const pushed = await pushesOf(() => m.sync('task', [task('l-1', 'notice-l-0001')]), 1);
    expect(pushed.filter((p) => p.to === endpoint)).toEqual([{ to: endpoint, ...PLAIN }]);
  });
});

describe('signing out', () => {
  const listedAt = async (member: StoreMember) =>
    ((await (await hub.fetchAs(member.email, '/api/push/subscriptions')).json()) as { subscriptions: Array<{ endpoint: string }> }).subscriptions.map((s) => s.endpoint);

  it('drops the subscription at the hub while the session stands, lets the browser’s go, and asks afresh at the next sign-in', async () => {
    const member = await StoreMember.join(org, 'push-out@example.com');
    const at = phone(member, 'signing-out');
    const { controller, view } = await signedIn(member, at);
    await view.push.enable();
    view.push.answerAsk();
    const endpoint = at.push.held()!.endpoint;
    expect(await listedAt(member)).toContain(endpoint);
    await controller.signOut();
    expect(controller.view()).toMatchObject({ at: 'gate', pushNote: false });
    expect(await listedAt(member)).not.toContain(endpoint);
    expect(at.push.held()).toBeNull();
    expect(at.marks.askedBy()).toBeNull();
    const calls = at.browser.asked.filter((a) => a.path === '/api/store/push' || a.path === '/api/store/session');
    expect(calls.slice(-2).map((a) => `${a.method} ${a.path}`)).toEqual(['DELETE /api/store/push', 'DELETE /api/store/session']);

    await controller.signIn();
    const again = signedInView(controller);
    await until(() => again.push.state().kind === 'off', 'notifications off after the sign-in');
    expect(again.push.asked()).toBe(false);
    expect(at.push.made).toHaveLength(1);
  });

  it('signs out anyway when the hub cannot take the drop, saying nothing where the browser let the subscription go', async () => {
    const member = await StoreMember.join(org, 'push-out-unreached@example.com');
    const at = phone(member, 'signing-out-unreached');
    const { controller, view } = await signedIn(member, at);
    await view.push.enable();
    at.browser.unreachable = (a) => a.method === 'DELETE' && a.path === '/api/store/push';
    await controller.signOut();
    expect(controller.view()).toMatchObject({ at: 'gate', pushNote: false });
    expect(at.push.held()).toBeNull();
  });

  it('leaves the document that drew the store once the subscription is dropped and the badge cleared, and the next one says what the gate said', async () => {
    const member = await StoreMember.join(org, 'push-out-reload@example.com');
    const at = phone(member, 'signing-out-reload');
    let badges = 0;
    at.push.clearBadge = async () => void (badges += 1);
    const left: Array<{ note: LeaveNote; badges: number; dropAsked: boolean }> = [];
    const leave = (note: LeaveNote) => void left.push({ note, badges, dropAsked: at.browser.asked.some((a) => a.method === 'DELETE' && a.path === '/api/store/push') });
    const { controller, view } = await signedIn(member, at, undefined, { leave });
    await view.push.enable();
    at.push.letGoWith(async () => false);
    at.browser.unreachable = (a) => a.method === 'DELETE' && a.path === '/api/store/push';
    await controller.signOut();
    await until(() => left.length > 0, 'the document left');
    // Never the gate in this document: it goes once the drop has been asked and the badge cleared
    expect(controller.view().at).toBe('loading');
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ note: { pushNote: true, notEnded: false }, dropAsked: true });
    expect(left[0]!.badges).toBeGreaterThan(0);
    expect(view.copy.machines()).toEqual([]);
    at.browser.unreachable = null;
    // The next document, at the page's start, says what this one's gate would have
    const next = await load(at, member, undefined, { leave, left: left[0]!.note });
    expect(next.view()).toMatchObject({ at: 'gate', pushNote: true });
  });

  it('keeps its own note when the session had already ended at the hub: the ending’s 401 does not take the sign-out over', async () => {
    const member = await StoreMember.join(org, 'push-out-ended@example.com');
    const at = phone(member, 'signing-out-ended');
    const left: LeaveNote[] = [];
    // The sign-out's own requests wait until the hub has ended the session, and it begins first: the page can hear of
    // the ending, from its feed or a 401, only with the sign-out under way
    let ended!: () => void;
    const ending = new Promise<void>((done) => (ended = done));
    const transport = held(at, { request: (_path, init) => (init.method === 'DELETE' ? ending : undefined) });
    const { controller, view } = await signedIn(member, at, transport, { leave: (note) => void left.push(note) });
    await view.push.enable();
    at.push.letGoWith(async () => false);
    const signingOut = controller.signOut();
    expect(controller.view()).toMatchObject({ at: 'signed-in', signingOut: true });
    await member.browserFetch('/api/store/session', { method: 'DELETE', cookie: at.browser.session! });
    ended();
    await signingOut;
    await until(() => left.length > 0, 'the document left');
    expect(left).toEqual([{ pushNote: true, notEnded: false }]);
  });

  it('says notifications may still arrive where neither the browser nor the hub let the subscription go, and draws none of their content', async () => {
    const member = await StoreMember.join(org, 'push-out-kept@example.com');
    const at = phone(member, 'signing-out-kept');
    const { controller, view } = await signedIn(member, at);
    await view.push.enable();
    const endpoint = at.push.held()!.endpoint;
    const m = await machine([org.admin, member.id]);
    at.push.letGoWith(async () => false);
    at.browser.unreachable = (a) => a.method === 'DELETE' && a.path === '/api/store/push';
    await controller.signOut();
    expect(controller.view()).toMatchObject({ at: 'gate', pushNote: true });
    const pushed = await pushesOf(() => m.sync('task', [task('o-1', 'notice-o-0001')]), 1);
    expect(pushed.filter((p) => p.to === endpoint)).toEqual([{ to: endpoint, ...PLAIN }]);
  });
});
