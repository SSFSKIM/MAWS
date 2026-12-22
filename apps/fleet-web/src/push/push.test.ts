// This browser's notifications under its session (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5;
// H1 as it landed, 6 to 8), against stand-ins for the browser's push pieces and the store's two routes: the state is the
// page's own `PUT` and `DELETE` of /api/store/push; the kinds are the places' cut to those the active worker draws, and
// are registered again when that list changes; the permission is asked from the tap before anything is fetched; the
// hub's refusal at its cap is shown as the hub gave it. And the grant the worker draws content on (src/sw/grant.ts):
// written only after the hub took a registration, under the epoch its session began in, and revoked first by any
// retirement, in this tab or another sharing the browser.
import { base64urlEncode, type StorePushCall } from 'org-protocol';
import { describe, expect, it, vi } from 'vitest';
import { StoreRefused, StoreUnreachable } from '@shared/store-client/client';
import { authorizedNow, memoryGrants, type GrantStore } from '../sw/grant';
import { onPush, type WorkerScope } from '../sw/handlers';
import { browserPushEnv, memoryPushMarks, PushController, retireSubscription, type PushDeps, type PushEnv, type PushStoreClient } from './push';

const KEY = base64urlEncode(Uint8Array.from({ length: 65 }, (_, i) => i + 1));
const P256DH = base64urlEncode(Uint8Array.from({ length: 65 }, () => 4));
const AUTH = base64urlEncode(Uint8Array.from({ length: 16 }, () => 9));
const OWNER = 'org-1/member-a';
const OTHER = 'org-1/member-b';

type Sub = { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; toJSON(): PushSubscriptionJSON; unsubscribe(): Promise<boolean> };

/** One browser: its push pieces, its one subscription, the lock its tabs share, and what its worker shows. */
function browser(options: { permission?: NotificationPermission; answer?: NotificationPermission; drawn?: string[]; subscribed?: boolean; heldKey?: string; standalone?: boolean | null; push?: boolean; sameEndpoint?: boolean } = {}) {
  const log: string[] = [];
  let permission = options.permission ?? 'default';
  let drawn = options.drawn ?? ['task', 'question', 'message'];
  let held: Sub | null = null;
  let made = 0;
  /** How the browser answers a subscription's `unsubscribe`, once it has logged it: let go, by default. */
  let letGo: () => Promise<boolean> = async () => true;
  let badges = 0;
  const shown: string[] = [];
  const changes = new Set<() => void>();
  const lockOf = () => {
    let lock: Promise<unknown> = Promise.resolve();
    // Web Locks' one lock of a name: each holder after the last, a wait past `waitMs` refused.
    return <T,>(work: () => Promise<T>, waitMs?: number) => {
      const before = lock;
      let release!: () => void;
      lock = new Promise<void>((done) => (release = done));
      const taken = before.then(() => true);
      const waited = waitMs === undefined ? taken : Promise.race([taken, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), waitMs))]);
      return waited.then(async (got) => {
        if (!got) {
          void before.then(release);
          throw new Error('the lock was not taken in time');
        }
        try {
          return await work();
        } finally {
          release();
        }
      });
    };
  };
  const make = (key: string): Sub => {
    const endpoint = `https://push.test/${options.sameEndpoint ? 1 : ++made}`;
    const sub: Sub = {
      endpoint,
      options: { applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer },
      // the browser's own spelling: standard base64 with its padding
      toJSON: () => ({ endpoint, keys: { p256dh: btoa(String.fromCharCode(...Array(65).fill(4))), auth: btoa(String.fromCharCode(...Array(16).fill(9))) } }),
      unsubscribe: async () => {
        log.push(`unsubscribe ${endpoint}`);
        const gone = await letGo();
        if (gone && held === sub) held = null;
        return gone;
      },
    };
    return sub;
  };
  if (options.subscribed) held = make(options.heldKey ?? KEY);
  const env: PushEnv = {
    notifications:
      options.push === false
        ? null
        : {
            permission: () => permission,
            requestPermission: async () => {
              log.push('asked');
              permission = options.answer ?? 'granted';
              return permission;
            },
          },
    pushManager:
      options.push === false
        ? null
        : async () => ({
            getSubscription: async () => held,
            subscribe: async ({ applicationServerKey }) => {
              log.push('subscribe');
              held = make(base64urlEncode(applicationServerKey));
              return held;
            },
          }),
    standalone: options.standalone ?? null,
    kindsDrawn: async () => drawn,
    onWorkerChange: (listener) => {
      changes.add(listener);
      return () => void changes.delete(listener);
    },
    closeShown: async () => {
      log.push(`close shown ${shown.splice(0).join(', ')}`);
    },
    clearBadge: async () => { badges += 1; },
    setBadge: async () => {},
    exclusive: lockOf(),
    drawing: lockOf(),
  };
  return {
    env,
    log,
    shown,
    /** How often the app's badge was cleared. */
    badges: () => badges,
    held: () => held,
    letGoWith(answer: () => Promise<boolean>) {
      letGo = answer;
    },
    drawNow(kinds: string[]) {
      drawn = kinds;
      for (const listener of [...changes]) listener();
    },
  };
}

function store(options: { keep?: (call: StorePushCall) => Error | null; drop?: () => Error | null; keepWaits?: Promise<void>; dropWaits?: Promise<void>; log?: string[] } = {}) {
  const calls: string[] = [];
  const kept: StorePushCall[] = [];
  const client: PushStoreClient = {
    pushKey: async () => {
      calls.push('GET key');
      return KEY;
    },
    keepPush: async (call) => {
      calls.push(`PUT ${call.kinds.join(',')}`);
      await options.keepWaits;
      const error = options.keep?.(call) ?? null;
      if (error) throw error;
      kept.push(call);
    },
    dropPush: async (endpoint, how) => {
      calls.push(`DELETE ${endpoint}${how?.quiet ? ' (quiet)' : ''}`);
      options.log?.push(`DELETE ${endpoint}`);
      await options.dropWaits;
      const error = options.drop?.() ?? null;
      if (error) throw error;
    },
  };
  return { client, calls, kept };
}

/** Grants that log what is done to them into `log`. */
function grantsLogged(log: string[]): GrantStore {
  const inner = memoryGrants();
  return { ...inner, revoke: async () => (log.push('revoke'), inner.revoke()), write: async (g, e) => (log.push(`grant ${g.endpoint}`), inner.write(g, e)) };
}

/** Grants under which `b`'s held subscription is `owner`'s. */
async function grantedTo(b: ReturnType<typeof browser>, owner = OWNER) {
  const grants = memoryGrants();
  await grants.write({ endpoint: b.held()!.endpoint, owner }, 0);
  return grants;
}

const controller = (b: ReturnType<typeof browser>, s: ReturnType<typeof store>, more: Partial<PushDeps> = {}) =>
  new PushController({ owner: OWNER, env: b.env, client: s.client, wanted: ['task'], log: () => {}, ...more });

/** What the worker draws of a push now (src/sw/handlers.ts with src/sw/grant.ts's `authorizedNow`), as `b` holds it. */
async function drawn(b: ReturnType<typeof browser>, grants: GrantStore) {
  const out: string[] = [];
  const scope: WorkerScope = {
    registration: { showNotification: async (title, options) => void out.push(`${title} | ${options?.body ?? ''}${options?.tag ? ` | ${options.tag}` : ''}`) },
    clients: { matchAll: async () => [], openWindow: async () => {} },
    authorized: () => authorizedNow(async () => b.held(), grants),
    drawing: (work) => b.env.drawing(work),
  };
  const notice = { v: 1, store: 'notice', machine: 'b0Rj6m2xQ4uVv1n8T3kZfA', name: 'studio', kind: 'task', record: 't-1', notice: 'notice-0001', line: 'Review the migration', session: null };
  await onPush(scope, { json: () => notice });
  return out;
}
const PLAIN = 'Fleet | Something is waiting for you. Open Fleet.';
const CONTENT = 'Review the migration | studio | task/b0Rj6m2xQ4uVv1n8T3kZfA/t-1';

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('at a start under a session', () => {
  it('is not yet known before the start has read the browser', () => {
    expect(controller(browser(), store()).state()).toEqual({ kind: 'reading' });
  });

  it('registers a subscription granted to this account again, listing the places’ kinds the worker draws, asking nothing', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const s = store();
    const push = controller(b, s, { wanted: ['task', 'question'], grants: await grantedTo(b) });
    await push.start();
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task', 'question'] });
    expect(s.calls).toEqual(['GET key', 'PUT task,question']);
    expect(s.kept).toEqual([{ v: 1, endpoint: 'https://push.test/1', keys: { p256dh: P256DH, auth: AUTH }, kinds: ['task', 'question'] }]);
    expect(b.log).toEqual([]);
  });

  it('is off, and registers nothing, where the browser holds no subscription or was never asked', async () => {
    for (const b of [browser({ permission: 'granted' }), browser({ permission: 'default' })]) {
      const s = store();
      const push = controller(b, s);
      await push.start();
      expect(push.state()).toEqual({ kind: 'off' });
      expect(s.calls).toEqual([]);
    }
  });

  it('says what keeps notifications off: denied, an iPhone’s Safari tab, a browser with no Web Push', async () => {
    const cases: Array<[ReturnType<typeof browser>, string]> = [
      [browser({ permission: 'denied' }), 'denied'],
      [browser({ push: false, standalone: false }), 'needs-install'],
      [browser({ push: false }), 'unsupported'],
    ];
    for (const [b, kind] of cases) {
      const push = controller(b, store());
      await push.start();
      expect(push.state()).toEqual({ kind });
    }
  });

  it('lets go of a subscription it holds no grant of this account’s for, never adopting it, and registers nothing', async () => {
    for (const grants of [async (b: ReturnType<typeof browser>) => grantedTo(b, OTHER), async () => memoryGrants()]) {
      const b = browser({ permission: 'granted', subscribed: true });
      const s = store();
      const push = controller(b, s, { grants: await grants(b) });
      await push.start();
      expect(s.calls).toEqual(['DELETE https://push.test/1 (quiet)']);
      expect(b.held()).toBeNull();
      expect(push.state()).toEqual({ kind: 'off' });
    }
  });

  it('registers nothing where the grant cannot be read, and lets nothing go: whose it is cannot be told', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const s = store();
    const push = controller(b, s, { grants: { ...memoryGrants(), read: () => Promise.reject(new Error('IndexedDB refused')) } });
    await push.start();
    expect(push.state()).toMatchObject({ kind: 'unsynced', why: 'browser' });
    expect(s.calls).toEqual([]);
    expect(b.held()).not.toBeNull();
  });
});

describe('turning notifications on', () => {
  it('asks the permission first, then subscribes under the hub’s key, registers the kinds, and grants the worker that endpoint', async () => {
    const b = browser();
    const s = store();
    const grants = memoryGrants();
    const push = controller(b, s, { wanted: ['task', 'question'], grants });
    await push.start();
    await push.enable();
    expect(b.log).toEqual(['asked', 'subscribe']);
    expect(s.calls).toEqual(['GET key', 'PUT task,question']);
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task', 'question'] });
    expect(await grants.read()).toEqual({ endpoint: 'https://push.test/1', owner: OWNER });
    expect(await drawn(b, grants)).toEqual([CONTENT]);
  });

  it('subscribes nothing when the permission is refused', async () => {
    const b = browser({ answer: 'denied' });
    const s = store();
    const push = controller(b, s);
    await push.enable();
    expect(push.state()).toEqual({ kind: 'denied' });
    expect(s.calls).toEqual([]);
  });

  it('lists only the kinds the worker draws, of those the places name', async () => {
    const b = browser({ drawn: ['task'] });
    const s = store();
    const push = controller(b, s, { wanted: ['task', 'question'] });
    await push.enable();
    expect(s.kept.map((c) => c.kinds)).toEqual([['task']]);
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task'] });
  });

  it('registers nothing under a worker that draws none of the places’ kinds, and says so', async () => {
    const b = browser({ drawn: [] });
    const s = store();
    const push = controller(b, s);
    await push.enable();
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
    expect(push.state()).toMatchObject({ kind: 'unsynced', why: 'no-kinds' });
  });

  it('shows the hub’s refusal at its cap as the hub gave it, grants nothing, and never assumes a free slot', async () => {
    const said = 'a member keeps at most 20 subscriptions; drop one first';
    let full = true;
    const s = store({ keep: () => (full ? new StoreRefused(409, 'too-many', undefined, undefined, said) : null) });
    const grants = memoryGrants();
    const push = controller(browser(), s, { grants });
    await push.enable();
    expect(push.state()).toEqual({ kind: 'unsynced', why: 'refused', said });
    expect(await grants.read()).toBeNull();
    full = false;
    await push.retry();
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task'] });
  });

  it('says the hub was not reached when it was not', async () => {
    const s = store({ keep: () => new StoreUnreachable('/api/store/push: the site did not answer') });
    const push = controller(browser(), s);
    await push.enable();
    expect(push.state()).toMatchObject({ kind: 'unsynced', why: 'unreachable' });
  });

  it('subscribes anew where the held subscription is under another key', async () => {
    const b = browser({ permission: 'granted', subscribed: true, heldKey: base64urlEncode(Uint8Array.from([9, 9, 9])) });
    const s = store();
    const push = controller(b, s, { grants: await grantedTo(b) });
    await push.enable();
    expect(b.log).toEqual(['asked', 'unsubscribe https://push.test/1', 'subscribe']);
    expect(s.kept.map((c) => c.endpoint)).toEqual(['https://push.test/2']);
  });

  it('records its account as a registration under way before the hub is asked, and clears it once settled', async () => {
    let seen: string | null = 'unread';
    const grants = memoryGrants();
    const s = store();
    const keep = s.client.keepPush;
    s.client.keepPush = async (call) => ((seen = await grants.pending()), keep(call));
    const push = controller(browser(), s, { grants });
    await push.enable();
    expect(seen).toBe(OWNER);
    expect(await grants.pending()).toBeNull();
    const refused = store({ keep: () => new StoreRefused(409, 'too-many') });
    await controller(browser(), refused, { grants }).enable();
    expect(await grants.pending()).toBeNull();
  });

  it('is refused, writing nothing, where the grant cannot be read', async () => {
    const b = browser();
    const s = store();
    const written: string[] = [];
    const push = controller(b, s, { grants: { ...memoryGrants(), read: () => Promise.reject(new Error('IndexedDB refused')), write: async (g) => (written.push(g.endpoint), true) } });
    await push.enable();
    expect(push.state()).toMatchObject({ kind: 'unsynced', why: 'browser' });
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
    expect(written).toEqual([]);
  });
});

describe('when the worker changes', () => {
  it('registers again with the new list, and not when the list is the same', async () => {
    const b = browser({ drawn: ['task'] });
    const s = store();
    const push = controller(b, s, { wanted: ['task', 'question'] });
    await push.enable();
    b.drawNow(['task']);
    await settled();
    b.drawNow(['task', 'question', 'message']);
    for (let i = 0; i < 5; i++) await settled();
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toEqual(['PUT task', 'PUT task,question']);
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task', 'question'] });
    push.stop();
    b.drawNow(['task']);
    await settled();
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toHaveLength(2);
  });
});

describe('turning notifications off', () => {
  it('drops the store’s subscription, takes `{v:1}` as done, and lets the browser’s go', async () => {
    const b = browser();
    const s = store();
    const push = controller(b, s);
    await push.enable();
    await push.disable();
    expect(s.calls.at(-1)).toBe('DELETE https://push.test/1');
    expect(b.log.at(-1)).toBe('unsubscribe https://push.test/1');
    expect(b.held()).toBeNull();
    expect(push.state()).toEqual({ kind: 'off' });
    // No push sets the app's badge again, so the count it shows is cleared, also where the browser would not let go.
    expect(b.badges()).toBe(1);
    const c = browser();
    const off = controller(c, store(), { stepMs: 20 });
    await off.enable();
    c.letGoWith(() => Promise.reject(new Error('the push service is away')));
    await off.disable().catch(() => {});
    expect(c.badges()).toBe(1);
  });

  it('lets the browser’s go even where the hub was not reached: its push service then refuses the endpoint', async () => {
    const b = browser();
    const s = store({ drop: () => new StoreUnreachable('no') });
    const push = controller(b, s);
    await push.enable();
    await push.disable();
    expect(b.held()).toBeNull();
    expect(push.state()).toEqual({ kind: 'off' });
  });
});

describe('retiring', () => {
  it('revokes the grant and closes what is shown under the draw lock, then lets the browser’s subscription go and asks the hub to drop it', async () => {
    const order: string[] = [];
    const b = browser({ permission: 'granted', subscribed: true });
    b.shown.push('Review the migration');
    const grants = grantsLogged(order);
    await grants.write({ endpoint: 'https://push.test/1', owner: OWNER }, 0);
    order.length = 0;
    b.letGoWith(async () => (order.push('unsubscribe'), true));
    const s = store({ log: order });
    const env: typeof b.env = {
      ...b.env,
      closeShown: async () => void order.push(...(await b.env.closeShown().then(() => b.log.slice(-1)))),
      clearBadge: async () => void order.push('clear badge'),
      drawing: (work, waitMs) => b.env.drawing(async () => (order.push('draw lock'), await work().finally(() => order.push('draw unlock'))), waitMs),
    };
    expect(await retireSubscription({ env, client: s.client, grants })).toBe('let-go');
    // What is shown is closed and the badge cleared together, in either order, both under the lock after the revocation.
    expect([...order.slice(0, 2), ...order.slice(2, 4).sort(), ...order.slice(4)]).toEqual(['draw lock', 'revoke', 'clear badge', 'close shown Review the migration', 'draw unlock', 'unsubscribe', 'DELETE https://push.test/1']);
  });

  it('clears the app’s badge where the grant cannot be revoked, and where what is shown cannot be closed', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const grants: GrantStore = { ...memoryGrants(), revoke: () => Promise.reject(new Error('the database is away')) };
    expect(await retireSubscription({ env: b.env, client: store().client, grants, log: () => {} })).toBe('let-go');
    expect(b.badges()).toBe(1);
    for (const closeShown of [() => Promise.reject(new Error('no worker')), () => new Promise<void>(() => {})]) {
      const c = browser({ permission: 'granted', subscribed: true });
      const env: typeof c.env = { ...c.env, closeShown };
      await retireSubscription({ env, client: store().client, grants: await grantedTo(c), log: () => {}, stepMs: 20 });
      expect(c.badges()).toBeGreaterThanOrEqual(1);
    }
  });

  it('revokes all the same where the draw lock is not had in time', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const grants = await grantedTo(b);
    void b.env.drawing(() => new Promise(() => {}));
    expect(await retireSubscription({ env: b.env, client: store().client, grants, log: () => {}, stepMs: 20 })).toBe('let-go');
    expect(await grants.read()).toBeNull();
  });

  it('draws no content of a push while the retirement is still under way', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const grants = await grantedTo(b);
    expect(await drawn(b, grants)).toEqual([CONTENT]);
    let release!: () => void;
    b.letGoWith(() => new Promise<boolean>((done) => (release = () => done(true))));
    const retiring = retireSubscription({ env: b.env, client: store().client, grants });
    await settled();
    expect(b.held()).not.toBeNull();
    expect(await drawn(b, grants)).toEqual([PLAIN]);
    release();
    expect(await retiring).toBe('let-go');
  });

  it('draws none either where the browser will not let the subscription go, and asks the hub to drop it all the same', async () => {
    for (const answer of [async () => false, () => Promise.reject(new Error('the push service is away'))]) {
      const b = browser({ permission: 'granted', subscribed: true });
      b.letGoWith(answer);
      const grants = await grantedTo(b);
      const s = store();
      expect(await retireSubscription({ env: b.env, client: s.client, grants, log: () => {} })).toBe('let-go');
      expect(b.held()?.endpoint).toBe('https://push.test/1');
      expect(s.calls).toEqual(['DELETE https://push.test/1 (quiet)']);
      expect(await drawn(b, grants)).toEqual([PLAIN]);
    }
  });

  it('waits on neither the browser, the hub nor the lock past its bound, and says notifications may still arrive when nothing let go', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    b.letGoWith(() => new Promise<boolean>(() => {}));
    const s = store({ dropWaits: new Promise<void>(() => {}) });
    const grants = await grantedTo(b);
    const at = Date.now();
    expect(await retireSubscription({ env: b.env, client: s.client, grants, log: () => {}, stepMs: 20 })).toBe('may-arrive');
    expect(Date.now() - at).toBeLessThan(1000);
    expect(await drawn(b, grants)).toEqual([PLAIN]);
    // A registration holding the lock for good: the retirement still ends.
    const held = browser({ permission: 'granted', subscribed: true });
    void held.env.exclusive(() => new Promise(() => {}));
    expect(await retireSubscription({ env: held.env, client: store().client, grants: await grantedTo(held), log: () => {}, stepMs: 20 })).toBe('may-arrive');
    expect(await retireSubscription({ env: browser({ permission: 'granted' }).env, client: store().client, grants: memoryGrants() })).toBe('none');
  });

  it('never registers an endpoint it could not let go: the account now here gets a fresh one, or none', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    b.letGoWith(async () => false);
    const grants = await grantedTo(b);
    await retireSubscription({ env: b.env, client: store().client, grants, log: () => {} });
    const s = store();
    const next = controller(b, s, { owner: OTHER, grants });
    await next.enable();
    expect(next.state()).toMatchObject({ kind: 'unsynced', why: 'browser' });
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
    b.letGoWith(async () => true);
    await next.retry();
    expect(next.state()).toEqual({ kind: 'on', kinds: ['task'] });
    expect(s.kept.map((c) => c.endpoint)).toEqual(['https://push.test/2']);
    expect(await drawn(b, grants)).toEqual([CONTENT]);

    const same = browser({ permission: 'granted', subscribed: true, sameEndpoint: true });
    const sameGrants = await grantedTo(same);
    await retireSubscription({ env: same.env, client: store().client, grants: sameGrants });
    same.letGoWith(async () => true);
    const handedBack = store();
    // A fresh subscription that comes back as the endpoint just let go is not registered.
    const again = controller(same, handedBack, { owner: OTHER, grants: sameGrants });
    await same.env.pushManager!().then((m) => m.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from([1]) }));
    await again.enable();
    expect(again.state()).toMatchObject({ kind: 'unsynced', why: 'browser' });
    expect(handedBack.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
  });

  it('is final: a turning on pressed after it began asks and makes nothing', async () => {
    const b = browser({ permission: 'granted' });
    const s = store({ dropWaits: new Promise<void>(() => {}) });
    const push = controller(b, s, { stepMs: 20 });
    await push.start();
    const retiring = push.retire();
    await push.enable();
    await push.retry();
    await retiring;
    await push.enable();
    expect(b.log.filter((l) => !l.startsWith('close shown'))).toEqual([]);
    expect(s.calls.filter((c) => !c.startsWith('DELETE'))).toEqual([]);
    expect(b.held()).toBeNull();
    expect(push.state()).toEqual({ kind: 'off' });
  });

  it('makes nothing after it of a turning on under way in another tab: that tab’s registration is let go, and authorises nothing', async () => {
    let release!: () => void;
    const b = browser({ permission: 'granted' });
    const grants = memoryGrants();
    const s = store({ keepWaits: new Promise<void>((done) => (release = done)) });
    const tabA = controller(b, s, { grants });
    const tabB = controller(b, s, { grants });
    await Promise.all([tabA.start(), tabB.start()]);
    const enabling = tabB.enable();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(s.calls).toEqual(['GET key', 'PUT task']);
    const signingOut = tabA.retire({ forgetAsk: true });
    await settled();
    release();
    await Promise.all([enabling, signingOut]);
    expect(await grants.read()).toBeNull();
    expect(b.held()).toBeNull();
    expect(s.calls).toContain('DELETE https://push.test/1 (quiet)');
    expect(tabB.state()).toEqual({ kind: 'off' });
    // The tab's session began before the retirement: it registers nothing more.
    await tabB.enable();
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toHaveLength(1);
  });

  it('forgets the ask at a sign-out, and an ask answered is the account’s own', () => {
    const marks = memoryPushMarks();
    const a = controller(browser(), store(), { marks });
    const other = controller(browser(), store(), { owner: OTHER, marks });
    a.answerAsk();
    expect([a.asked(), other.asked()]).toEqual([true, false]);
    return a.retire({ forgetAsk: true }).then(() => expect(a.asked()).toBe(false));
  });
});

describe('the browser’s pieces', () => {
  it('close what the worker shows, and clear the app’s badge, which is the installation’s and not an account’s', async () => {
    const closed: string[] = [];
    let cleared = 0;
    const registration = { getNotifications: async () => [{ close: () => void closed.push('a') }, { close: () => void closed.push('b') }] };
    const env = () => browserPushEnv(Promise.resolve(registration as unknown as ServiceWorkerRegistration));
    vi.stubGlobal('Notification', function Notification() {});
    vi.stubGlobal('PushManager', function PushManager() {});
    try {
      // The badge is cleared through the navigator, not the worker's registration, which may never have come up.
      vi.stubGlobal('navigator', { serviceWorker: { ready: new Promise(() => {}) }, clearAppBadge: async () => { cleared += 1; } });
      await env().clearBadge();
      expect(cleared).toBe(1);
      vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve(registration) } });
      await env().closeShown();
      // A browser with no Badging API has nothing to clear.
      await env().clearBadge();
      expect([closed, cleared]).toEqual([['a', 'b'], 1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('a grant lost', () => {
  it('draws the next push plain, and the next start lets the subscription go rather than re-authorise it', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const grants = memoryGrants();
    await grants.write({ endpoint: 'https://push.test/1', owner: OWNER }, 0);
    grants.clear();
    expect(await drawn(b, grants)).toEqual([PLAIN]);
    const s = store();
    await controller(b, s, { grants }).start();
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
    expect(await grants.read()).toBeNull();
    expect(b.held()).toBeNull();
  });
});

describe('closing the page', () => {
  it('retires nothing: notifications are for when it is closed', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const s = store();
    const grants = await grantedTo(b);
    const push = controller(b, s, { grants });
    await push.start();
    push.stop();
    expect(b.held()).not.toBeNull();
    expect(s.calls.filter((c) => c.startsWith('DELETE'))).toEqual([]);
    expect(await drawn(b, grants)).toEqual([CONTENT]);
  });
});
