// This browser's notifications under its session (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5;
// H1 as it landed, 6 to 8), against stand-ins for the browser's push pieces and the store's two routes: the state is the
// page's own `PUT` and `DELETE` of /api/store/push; the kinds are the places' cut to those the active worker draws, and
// are registered again when that list changes; the permission is asked from the tap before anything is fetched; the
// hub's refusal at its cap is shown as the hub gave it.
import { base64urlEncode, type StorePushCall } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { StoreRefused, StoreUnreachable } from '../store/client';
import { onPush, type WorkerScope } from '../sw/handlers';
import { isSilenced, type SilenceStore } from '../sw/silence';
import { memoryPushMarks, memorySilence, PushController, retireSubscription, type PushEnv, type PushMarks, type PushStoreClient } from './push';

const KEY = base64urlEncode(Uint8Array.from({ length: 65 }, (_, i) => i + 1));
const P256DH = base64urlEncode(Uint8Array.from({ length: 65 }, () => 4));
const AUTH = base64urlEncode(Uint8Array.from({ length: 16 }, () => 9));

type Sub = { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; toJSON(): PushSubscriptionJSON; unsubscribe(): Promise<boolean> };

function browser(options: { permission?: NotificationPermission; answer?: NotificationPermission; drawn?: string[]; subscribed?: boolean; heldKey?: string; standalone?: boolean | null; push?: boolean; sameEndpoint?: boolean } = {}) {
  const log: string[] = [];
  /** How the browser answers a subscription's `unsubscribe`, once it has logged it: let go, by default. */
  let letGo: () => Promise<boolean> = async () => true;
  let permission = options.permission ?? 'default';
  let drawn = options.drawn ?? ['task', 'question', 'message'];
  let held: Sub | null = null;
  let made = 0;
  const changes = new Set<() => void>();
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
  };
  return {
    env,
    log,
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

const OWNER = 'org-1/member-a';
/** The marks of a browser whose subscription, if any, `owner` made. */
const marked = (owner: string | null = OWNER): PushMarks => {
  const marks = memoryPushMarks();
  marks.setOwner(owner);
  return marks;
};

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('at a start under a session', () => {
  it('is not yet known before the start has read the browser', () => {
    expect(new PushController({ owner: OWNER, marks: marked(), env: browser().env, client: store().client, wanted: ['task'] }).state()).toEqual({ kind: 'reading' });
  });

  it('registers a subscription the browser holds again, listing the places’ kinds the worker draws, asking nothing', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const s = store();
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task', 'question'] });
    await push.start();
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task', 'question'] });
    expect(s.calls).toEqual(['GET key', 'PUT task,question']);
    expect(s.kept).toEqual([{ v: 1, endpoint: 'https://push.test/1', keys: { p256dh: P256DH, auth: AUTH }, kinds: ['task', 'question'] }]);
    expect(b.log).toEqual([]);
  });

  it('is off, and registers nothing, where the browser holds no subscription or was never asked', async () => {
    for (const b of [browser({ permission: 'granted' }), browser({ permission: 'default' })]) {
      const s = store();
      const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task'] });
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
      const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: store().client, wanted: ['task'] });
      await push.start();
      expect(push.state()).toEqual({ kind });
    }
  });
});

describe('turning notifications on', () => {
  it('asks the permission first, then subscribes under the hub’s key and registers the kinds', async () => {
    const b = browser();
    const s = store();
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task', 'question'] });
    await push.start();
    await push.enable();
    expect(b.log).toEqual(['asked', 'subscribe']);
    expect(s.calls).toEqual(['GET key', 'PUT task,question']);
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task', 'question'] });
  });

  it('subscribes nothing when the permission is refused', async () => {
    const b = browser({ answer: 'denied' });
    const s = store();
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(push.state()).toEqual({ kind: 'denied' });
    expect(s.calls).toEqual([]);
  });

  it('lists only the kinds the worker draws, of those the places name', async () => {
    const b = browser({ drawn: ['task'] });
    const s = store();
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task', 'question'] });
    await push.enable();
    expect(s.kept.map((c) => c.kinds)).toEqual([['task']]);
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task'] });
  });

  it('registers nothing under a worker that draws none of the places’ kinds, and says so', async () => {
    const b = browser({ drawn: [] });
    const s = store();
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
    expect(push.state()).toMatchObject({ kind: 'unsynced', why: 'no-kinds' });
  });

  it('shows the hub’s refusal at its cap as the hub gave it, and never assumes a free slot', async () => {
    const said = 'a member keeps at most 20 subscriptions; drop one first';
    let full = true;
    const s = store({ keep: () => (full ? new StoreRefused(409, 'too-many', undefined, undefined, said) : null) });
    const push = new PushController({ owner: OWNER, marks: marked(), env: browser().env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(push.state()).toEqual({ kind: 'unsynced', why: 'refused', said });
    full = false;
    await push.retry();
    expect(push.state()).toEqual({ kind: 'on', kinds: ['task'] });
  });

  it('says the hub was not reached when it was not', async () => {
    const s = store({ keep: () => new StoreUnreachable('/api/store/push: the site did not answer') });
    const push = new PushController({ owner: OWNER, marks: marked(), env: browser().env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(push.state()).toMatchObject({ kind: 'unsynced', why: 'unreachable' });
  });

  it('subscribes anew where the held subscription is under another key', async () => {
    const b = browser({ permission: 'granted', subscribed: true, heldKey: base64urlEncode(Uint8Array.from([9, 9, 9])) });
    const s = store();
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task'] });
    await push.enable();
    expect(b.log).toEqual(['asked', 'unsubscribe https://push.test/1', 'subscribe']);
    expect(s.kept.map((c) => c.endpoint)).toEqual(['https://push.test/2']);
  });
});

describe('when the worker changes', () => {
  it('registers again with the new list, and not when the list is the same', async () => {
    const b = browser({ drawn: ['task'] });
    const s = store();
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task', 'question'] });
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
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task'] });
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
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task'], log: () => {} });
    await push.enable();
    await push.disable();
    expect(b.held()).toBeNull();
    expect(push.state()).toEqual({ kind: 'off' });
  });
});

describe('a subscription of another account', () => {
  it('is retired at a start, never adopted: dropped quietly at the hub where it takes it, let go in the browser, nothing registered', async () => {
    for (const marks of [marked('org-1/member-b'), marked(null)]) {
      const b = browser({ permission: 'granted', subscribed: true });
      const s = store();
      const push = new PushController({ owner: OWNER, marks, env: b.env, client: s.client, wanted: ['task'] });
      await push.start();
      expect(s.calls).toEqual(['DELETE https://push.test/1 (quiet)']);
      expect(b.held()).toBeNull();
      expect(push.state()).toEqual({ kind: 'off' });
      expect(marks.owner()).toBeNull();
    }
  });
});

/** The worker's own drawing of a push (src/sw/handlers.ts), its silence read from `silence` against what `b` holds now. */
async function drawn(b: ReturnType<typeof browser>, silence: SilenceStore) {
  const shown: string[] = [];
  const scope: WorkerScope = {
    registration: { showNotification: async (title, options) => void shown.push(`${title} | ${options?.body ?? ''}${options?.tag ? ` | ${options.tag}` : ''}`) },
    clients: { matchAll: async () => [], openWindow: async () => {} },
    silenced: async () => isSilenced(await silence.read(), b.held()?.endpoint ?? null),
  };
  const notice = { v: 1, store: 'notice', machine: 'b0Rj6m2xQ4uVv1n8T3kZfA', name: 'studio', kind: 'task', record: 't-1', notice: 'notice-0001', line: 'Review the migration', session: null };
  await onPush(scope, { json: () => notice });
  return shown;
}
const PLAIN = 'Fleet | Something is waiting for you. Open Fleet.';

describe('retiring', () => {
  it('silences the worker first, lets the browser’s subscription go, then asks the hub to drop it', async () => {
    const order: string[] = [];
    const b = browser({ permission: 'granted', subscribed: true });
    const inner = memorySilence();
    const silence: SilenceStore = { read: inner.read, write: async (next) => (order.push(`silence ${next.all ? 'all' : ''} [${next.retired.join()}]`), inner.write(next)) };
    b.letGoWith(async () => (order.push('unsubscribe'), true));
    const s = store({ log: order });
    expect(await drawn(b, silence)).toEqual(['Review the migration | studio | task/b0Rj6m2xQ4uVv1n8T3kZfA/t-1']);
    expect(await retireSubscription({ env: b.env, client: s.client, marks: marked(), silence })).toBe('let-go');
    expect(order).toEqual(['silence all []', 'silence all [https://push.test/1]', 'unsubscribe', 'DELETE https://push.test/1']);
  });

  it('draws no notice of the account while the retirement is still under way', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const silence = memorySilence();
    let release!: () => void;
    b.letGoWith(() => new Promise<boolean>((done) => (release = () => done(true))));
    const retiring = retireSubscription({ env: b.env, client: store().client, marks: marked(), silence });
    await settled();
    expect(b.held()).not.toBeNull();
    expect(await drawn(b, silence)).toEqual([PLAIN]);
    release();
    expect(await retiring).toBe('let-go');
  });

  it('draws none either where the browser will not let the subscription go, and asks the hub to drop it all the same', async () => {
    for (const answer of [async () => false, () => Promise.reject(new Error('the push service is away'))]) {
      const b = browser({ permission: 'granted', subscribed: true });
      b.letGoWith(answer);
      const silence = memorySilence();
      const s = store();
      expect(await retireSubscription({ env: b.env, client: s.client, marks: marked(), silence, log: () => {} })).toBe('let-go');
      expect(b.held()?.endpoint).toBe('https://push.test/1');
      expect(s.calls).toEqual(['DELETE https://push.test/1 (quiet)']);
      expect(await drawn(b, silence)).toEqual([PLAIN]);
    }
  });

  it('waits on neither the browser nor the hub past its bound, and says notifications may still arrive when neither let go', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    b.letGoWith(() => new Promise<boolean>(() => {}));
    const s = store({ dropWaits: new Promise<void>(() => {}) });
    const silence = memorySilence();
    const at = Date.now();
    expect(await retireSubscription({ env: b.env, client: s.client, marks: marked(), silence, log: () => {}, stepMs: 20 })).toBe('may-arrive');
    expect(Date.now() - at).toBeLessThan(1000);
    expect(await drawn(b, silence)).toEqual([PLAIN]);
    const refused = browser({ permission: 'granted', subscribed: true });
    refused.letGoWith(async () => false);
    expect(await retireSubscription({ env: refused.env, client: store({ drop: () => new StoreRefused(401, 'no-session', 'not-yours') }).client, marks: marked(), silence: memorySilence(), log: () => {} })).toBe('may-arrive');
    expect(await retireSubscription({ env: browser({ permission: 'granted' }).env, client: store().client, marks: marked(), silence: memorySilence() })).toBe('none');
  });

  it('never registers a retired endpoint again: the account now here gets a fresh one, and is told so when the browser will not give one', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    b.letGoWith(async () => false);
    const silence = memorySilence();
    await retireSubscription({ env: b.env, client: store().client, marks: marked(), silence, log: () => {} });
    const s = store();
    const next = new PushController({ owner: 'org-1/member-b', marks: marked('org-1/member-b'), env: b.env, client: s.client, wanted: ['task'], silence, log: () => {} });
    await next.enable();
    expect(next.state()).toMatchObject({ kind: 'unsynced', why: 'browser' });
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
    b.letGoWith(async () => true);
    await next.retry();
    expect(next.state()).toEqual({ kind: 'on', kinds: ['task'] });
    expect(s.kept.map((c) => c.endpoint)).toEqual(['https://push.test/2']);
    expect(await drawn(b, silence)).toEqual(['Review the migration | studio | task/b0Rj6m2xQ4uVv1n8T3kZfA/t-1']);

    const same = browser({ permission: 'granted', subscribed: true, sameEndpoint: true });
    const sameSilence = memorySilence();
    await retireSubscription({ env: same.env, client: store().client, marks: marked(), silence: sameSilence });
    const handedBack = store();
    const again = new PushController({ owner: 'org-1/member-b', marks: marked(null), env: same.env, client: handedBack.client, wanted: ['task'], silence: sameSilence, log: () => {} });
    await again.enable();
    expect(again.state()).toMatchObject({ kind: 'unsynced', why: 'browser' });
    expect(handedBack.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
  });

  it('is final: a turning on pressed after it began asks and makes nothing', async () => {
    const b = browser({ permission: 'granted' });
    const s = store({ dropWaits: new Promise<void>(() => {}) });
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task'], silence: memorySilence(), stepMs: 20, log: () => {} });
    await push.start();
    const retiring = push.retire();
    await push.enable();
    await push.retry();
    await retiring;
    await push.enable();
    expect(b.log).toEqual([]);
    expect(s.calls.filter((c) => !c.startsWith('DELETE'))).toEqual([]);
    expect(b.held()).toBeNull();
    expect(push.state()).toEqual({ kind: 'off' });
  });

  it('makes nothing after it of a turning on under way, and the controller acts no more', async () => {
    let release!: () => void;
    const s = store({ keepWaits: new Promise<void>((done) => (release = done)) });
    const b = browser();
    const marks = marked(null);
    const push = new PushController({ owner: OWNER, marks, env: b.env, client: s.client, wanted: ['task'] });
    const turning = push.enable();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(s.calls).toEqual(['GET key', 'PUT task']);
    const retired = push.retire();
    release();
    await Promise.all([turning, retired]);
    // The subscription the turning on made is let go, by the retirement or by the run it overtook.
    expect(b.held()).toBeNull();
    expect(new Set(b.log.filter((line) => line.startsWith('unsubscribe')))).toEqual(new Set(['unsubscribe https://push.test/1']));
    expect(push.state()).toEqual({ kind: 'off' });
    expect(marks.owner()).toBeNull();
    b.drawNow(['task', 'question']);
    await settled();
    expect(s.calls.filter((c) => c.startsWith('PUT'))).toHaveLength(1);
  });

  it('forgets the ask at a sign-out, and an ask answered is the account’s own', () => {
    const marks = marked();
    const a = new PushController({ owner: OWNER, marks, env: browser().env, client: store().client, wanted: ['task'] });
    const other = new PushController({ owner: 'org-1/member-b', marks, env: browser().env, client: store().client, wanted: ['task'] });
    a.answerAsk();
    expect([a.asked(), other.asked()]).toEqual([true, false]);
    return a.retire({ forgetAsk: true }).then(() => expect(a.asked()).toBe(false));
  });
});

describe('closing the page', () => {
  it('retires nothing: notifications are for when it is closed', async () => {
    const b = browser({ permission: 'granted', subscribed: true });
    const s = store();
    const push = new PushController({ owner: OWNER, marks: marked(), env: b.env, client: s.client, wanted: ['task'] });
    await push.start();
    push.stop();
    expect(b.held()).not.toBeNull();
    expect(s.calls.filter((c) => c.startsWith('DELETE'))).toEqual([]);
  });
});
