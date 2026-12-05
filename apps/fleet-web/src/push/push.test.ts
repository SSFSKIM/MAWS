// This browser's notifications under its session (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5;
// H1 as it landed, 6 to 8), against stand-ins for the browser's push pieces and the store's two routes: the state is the
// page's own `PUT` and `DELETE` of /api/store/push; the kinds are the places' cut to those the active worker draws, and
// are registered again when that list changes; the permission is asked from the tap before anything is fetched; the
// hub's refusal at its cap is shown as the hub gave it.
import { base64urlEncode, type StorePushCall } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { StoreRefused, StoreUnreachable } from '../store/client';
import { PushController, type PushEnv, type PushStoreClient } from './push';

const KEY = base64urlEncode(Uint8Array.from({ length: 65 }, (_, i) => i + 1));
const P256DH = base64urlEncode(Uint8Array.from({ length: 65 }, () => 4));
const AUTH = base64urlEncode(Uint8Array.from({ length: 16 }, () => 9));

type Sub = { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; toJSON(): PushSubscriptionJSON; unsubscribe(): Promise<boolean> };

function browser(options: { permission?: NotificationPermission; answer?: NotificationPermission; drawn?: string[]; subscribed?: boolean; heldKey?: string; standalone?: boolean | null; push?: boolean } = {}) {
  const log: string[] = [];
  let permission = options.permission ?? 'default';
  let drawn = options.drawn ?? ['task', 'question', 'message'];
  let held: Sub | null = null;
  let made = 0;
  const changes = new Set<() => void>();
  const make = (key: string): Sub => {
    const endpoint = `https://push.test/${++made}`;
    const sub: Sub = {
      endpoint,
      options: { applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer },
      // the browser's own spelling: standard base64 with its padding
      toJSON: () => ({ endpoint, keys: { p256dh: btoa(String.fromCharCode(...Array(65).fill(4))), auth: btoa(String.fromCharCode(...Array(16).fill(9))) } }),
      unsubscribe: async () => {
        log.push(`unsubscribe ${endpoint}`);
        if (held === sub) held = null;
        return true;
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
  };
  return {
    env,
    log,
    held: () => held,
    drawNow(kinds: string[]) {
      drawn = kinds;
      for (const listener of [...changes]) listener();
    },
  };
}

function store(options: { keep?: (call: StorePushCall) => Error | null; drop?: () => Error | null } = {}) {
  const calls: string[] = [];
  const kept: StorePushCall[] = [];
  const client: PushStoreClient = {
    pushKey: async () => {
      calls.push('GET key');
      return KEY;
    },
    keepPush: async (call) => {
      calls.push(`PUT ${call.kinds.join(',')}`);
      const error = options.keep?.(call) ?? null;
      if (error) throw error;
      kept.push(call);
    },
    dropPush: async (endpoint) => {
      calls.push(`DELETE ${endpoint}`);
      const error = options.drop?.() ?? null;
      if (error) throw error;
    },
  };
  return { client, calls, kept };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('at a start under a session', () => {
  it('is not yet known before the start has read the browser', () => {
    expect(new PushController({ env: browser().env, client: store().client, wanted: ['task'] }).state()).toEqual({ kind: 'reading' });
  });

  it('registers a subscription the browser holds again, listing the places’ kinds the worker draws, asking nothing', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const s = store();
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task', 'question'] });
    await push.start();
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task', 'question'] });
    expect(s.calls).toEqual(['GET key', 'PUT task,question']);
    expect(s.kept).toEqual([{ v: 1, endpoint: 'https://push.test/1', keys: { p256dh: P256DH, auth: AUTH }, kinds: ['task', 'question'] }]);
    expect(b.log).toEqual([]);
  });

  it('is off, and registers nothing, where the browser holds no subscription or was never asked', async () => {
    for (const b of [browser({ permission: 'granted' }), browser({ permission: 'default' })]) {
      const s = store();
      const push = new PushController({ env: b.env, client: s.client, wanted: ['task'] });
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
      const push = new PushController({ env: b.env, client: store().client, wanted: ['task'] });
      await push.start();
      expect(push.state()).toEqual({ kind });
    }
  });
});

describe('turning notifications on', () => {
  it('asks the permission first, then subscribes under the hub’s key and registers the kinds', async () => {
    const b = browser();
    const s = store();
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task', 'question'] });
    await push.start();
    await push.enable();
    expect(b.log).toEqual(['asked', 'subscribe']);
    expect(s.calls).toEqual(['GET key', 'PUT task,question']);
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task', 'question'] });
  });

  it('subscribes nothing when the permission is refused', async () => {
    const b = browser({ answer: 'denied' });
    const s = store();
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(push.state()).toEqual({ kind: 'denied' });
    expect(s.calls).toEqual([]);
  });

  it('lists only the kinds the worker draws, of those the places name', async () => {
    const b = browser({ drawn: ['task'] });
    const s = store();
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task', 'question'] });
    await push.enable();
    expect(s.kept.map((c) => c.kinds)).toEqual([['task']]);
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task'] });
  });

  it('registers nothing under a worker that draws none of the places’ kinds, and says so', async () => {
    const b = browser({ drawn: [] });
    const s = store();
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
    expect(push.state()).toMatchObject({ kind: 'unsynced', why: 'no-kinds' });
  });

  it('shows the hub’s refusal at its cap as the hub gave it, and never assumes a free slot', async () => {
    const said = 'a member keeps at most 20 subscriptions; drop one first';
    let full = true;
    const s = store({ keep: () => (full ? new StoreRefused(409, 'too-many', undefined, undefined, said) : null) });
    const push = new PushController({ env: browser().env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(push.state()).toEqual({ kind: 'unsynced', why: 'refused', said });
    full = false;
    await push.retry();
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task'] });
  });

  it('says the hub was not reached when it was not', async () => {
    const s = store({ keep: () => new StoreUnreachable('/api/store/push: the site did not answer') });
    const push = new PushController({ env: browser().env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(push.state()).toMatchObject({ kind: 'unsynced', why: 'unreachable' });
  });

  it('subscribes anew where the held subscription is under another key', async () => {
    const b = browser({ permission: 'granted', subscribed: true, heldKey: base64urlEncode(Uint8Array.from([9, 9, 9])) });
    const s = store();
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(b.log).toEqual(['asked', 'unsubscribe https://push.test/1', 'subscribe']);
    expect(s.kept.map((c) => c.endpoint)).toEqual(['https://push.test/2']);
  });
});

describe('when the worker changes', () => {
  it('registers again with the new list, and not when the list is the same', async () => {
    const b = browser({ drawn: ['task'] });
    const s = store();
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task', 'question'] });
    await push.enable();
    b.drawNow(['task']);
    await settled();
    b.drawNow(['task', 'question', 'message']);
    await settled();
    await settled();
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
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task'] });
    await push.enable();
    await push.disable();
    expect(s.calls.at(-1)).toBe('DELETE https://push.test/1');
    expect(b.log.at(-1)).toBe('unsubscribe https://push.test/1');
    expect(b.held()).toBeNull();
    expect(push.state()).toEqual({ kind: 'off' });
  });

  it('lets the browser’s go even where the hub was not reached: its push service then refuses the endpoint', async () => {
    const b = browser();
    const s = store({ drop: () => new StoreUnreachable('no') });
    const push = new PushController({ env: b.env, client: s.client, wanted: ['task'], log: () => {} });
    await push.enable();
    await push.disable();
    expect(b.held()).toBeNull();
    expect(push.state()).toEqual({ kind: 'off' });
  });
});
