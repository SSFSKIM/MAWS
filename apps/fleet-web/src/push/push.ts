// This browser's notifications, under its Fleet session (the Fleet View composite's D11 and V3; docs/doperpowers/plans/
// 2026-12-04-fleet-view-fv1-fleet-web.md, M5). Lifted from apps/desk-web/src/push/device.ts (the permission, the
// subscription under the hub's key, the states) and cut to the store's road: a subscription is registered only by
// `PUT /api/store/push`, which the hub takes from a session alone, never by the hub's older route.
//
// The state is the page's own `PUT` and `DELETE` of /api/store/push (H1 as it landed, 6 to 8): never a filtering of
// `GET /api/push/subscriptions`, which lists the store's subscriptions too. The hub keeps at most twenty of a member's,
// the older road's and the store's together, so its refusal at the cap is shown as it gave it; the page assumes no free
// slot. A `DELETE` answers `{v:1}` whether or not anything was dropped, which is taken as done.
//
// A subscription lists the kinds the page's places name, cut to those the active service worker says it draws: a new
// page can run for a while under the worker of before, which would draw a kind it does not know as a plain prompt. It is
// registered again at each start under a session, and whenever that list changes.
//
// A subscription belongs to the account it was made under (`PushMarks.owner`): the hub sends to it by the device that
// registered it, not by who uses the browser now. So when the browser is found under another account, and at a
// sign-out, it is retired (`retireSubscription`): dropped at the hub where the hub still takes it, and let go in the
// browser in every case. Closing the page retires nothing: notifications are for when it is closed.
import { base64urlDecode, base64urlEncode, type StorePushCall } from 'org-protocol';
import { StoreRefused, StoreUnreachable, type StoreClient } from '../store/client';
import { KINDS_MESSAGE, type KindsAnswer } from '../sw/handlers';

export type PushState =
  /** Not yet known: before the start has read the browser's subscription. */
  | { kind: 'reading' }
  /** No Push API here, but an iPhone's Home Screen app would have one (an iOS Safari tab). */
  | { kind: 'needs-install' }
  | { kind: 'unsupported' }
  | { kind: 'denied' }
  | { kind: 'off' }
  | { kind: 'on'; kinds: string[] }
  /** Not registered: the hub refused (`said`, its words), was not reached, the browser would not subscribe (`said`, its
   * words), or the worker draws none of the places' kinds. */
  | { kind: 'unsynced'; why: 'refused' | 'unreachable' | 'browser' | 'no-kinds'; said?: string };

type SubscriptionLike = {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON(): PushSubscriptionJSON;
  unsubscribe(): Promise<boolean>;
};
type PushManagerLike = {
  getSubscription(): Promise<SubscriptionLike | null>;
  subscribe(options: { userVisibleOnly: boolean; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<SubscriptionLike>;
};

/** The browser's push pieces, written as the few parts the controller touches so the suites can stand in for them. */
export type PushEnv = {
  /** The Notifications API, or null where the browser has no Web Push. */
  notifications: { permission(): NotificationPermission; requestPermission(): Promise<NotificationPermission> } | null;
  /** The active service worker's push manager, or null where the browser has no Web Push. */
  pushManager: (() => Promise<PushManagerLike>) | null;
  /** iOS Safari's `navigator.standalone` (true in a Home Screen app); null in every other browser. */
  standalone: boolean | null;
  /** The kinds the active service worker draws; none where it does not answer. */
  kindsDrawn(): Promise<string[]>;
  /** Told when another service worker takes the page over. */
  onWorkerChange(listener: () => void): () => void;
};

export type PushStoreClient = Pick<StoreClient, 'pushKey' | 'keepPush' | 'dropPush'>;

const NO_PUSH: PushEnv = { notifications: null, pushManager: null, standalone: null, kindsDrawn: async () => [], onWorkerChange: () => () => {} };

/** How long the active worker has to say which kinds it draws. */
const KINDS_WAIT_MS = 3000;

/** This browser's push pieces; `registration` is the service worker's, null where none was registered. */
export function browserPushEnv(registration: Promise<ServiceWorkerRegistration> | null): PushEnv {
  const nav = navigator as Navigator & { standalone?: boolean };
  const standalone = typeof nav.standalone === 'boolean' ? nav.standalone : null;
  if (registration === null || typeof Notification === 'undefined' || typeof PushManager === 'undefined') return { ...NO_PUSH, standalone };
  // Through the worker that is active, never the registration as `register` resolved it: on a first install its worker
  // may still be installing, and subscribing then fails. The registration is awaited first, so one that failed rejects
  // rather than waiting on `ready` for good.
  const ready = async () => {
    await registration;
    return navigator.serviceWorker.ready;
  };
  return {
    notifications: { permission: () => Notification.permission, requestPermission: () => Notification.requestPermission() },
    pushManager: async () => (await ready()).pushManager as unknown as PushManagerLike,
    standalone,
    kindsDrawn: async () => {
      const active = (await ready()).active;
      if (active === null) return [];
      return new Promise<string[]>((resolve) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => resolve([]), KINDS_WAIT_MS);
        channel.port1.onmessage = (event: MessageEvent) => {
          clearTimeout(timer);
          const answer = event.data as Partial<KindsAnswer> | null;
          resolve(answer?.type === KINDS_MESSAGE && Array.isArray(answer.kinds) ? answer.kinds.filter((k): k is string => typeof k === 'string') : []);
        };
        active.postMessage({ type: KINDS_MESSAGE }, [channel.port2]);
      });
    },
    onWorkerChange: (listener) => {
      navigator.serviceWorker.addEventListener('controllerchange', listener);
      return () => navigator.serviceWorker.removeEventListener('controllerchange', listener);
    },
  };
}

/**
 * What the page keeps of notifications in the browser's own storage, and nothing of the store: whose account the
 * browser's subscription was made under, and which account answered the one-time ask (each `<org>/<member>`).
 */
export type PushMarks = {
  owner(): string | null;
  setOwner(owner: string | null): void;
  askedBy(): string | null;
  setAskedBy(owner: string | null): void;
};

const OWNER_MARK = 'fleet.push-owner';
const ASKED_MARK = 'fleet.notifications-asked';

/** The marks in `localStorage`; a browser that keeps nothing reads as no owner and no answer. */
export function localPushMarks(): PushMarks {
  const read = (name: string) => {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  };
  const write = (name: string, value: string | null) => {
    try {
      if (value === null) localStorage.removeItem(name);
      else localStorage.setItem(name, value);
    } catch {
      // kept nowhere: the next start asks again, and retires what it cannot name
    }
  };
  return {
    owner: () => read(OWNER_MARK),
    setOwner: (owner) => write(OWNER_MARK, owner),
    askedBy: () => read(ASKED_MARK),
    setAskedBy: (owner) => write(ASKED_MARK, owner),
  };
}

export function memoryPushMarks(): PushMarks {
  let owner: string | null = null;
  let askedBy: string | null = null;
  return { owner: () => owner, setOwner: (o) => void (owner = o), askedBy: () => askedBy, setAskedBy: (a) => void (askedBy = a) };
}

/** The account a subscription is made under. */
export const pushOwnerOf = (org: string, member: string) => `${org}/${member}`;

/** How long a retirement waits on the hub's `DELETE` before it lets it go. */
export const RETIRE_DROP_MS = 5000;

/** What came of a retirement: the hub took the drop, it did not (refused, unreached, too slow), or there was none to drop. */
export type Retired = 'dropped' | 'not-dropped' | 'none';

/**
 * Retires this browser's subscription, whatever account made it: the hub is asked to drop it (quietly: across an
 * identity's end the hub refuses the cookie of the account before, which is no loss of the page's), and the browser's
 * own subscription is let go in every case. A push service refuses the next push to an endpoint let go, and the hub then
 * drops its row, so the worker never again draws that account's notices. The owner's mark is cleared, so nothing is
 * registered again silently; `forgetAsk` clears the ask's too (a sign-out: the next sign-in is asked afresh).
 */
export async function retireSubscription(deps: { env?: PushEnv; client: Pick<PushStoreClient, 'dropPush'>; marks: PushMarks; log?: (line: string, error?: unknown) => void }, options: { forgetAsk?: boolean } = {}): Promise<Retired> {
  const log = deps.log ?? defaultLog;
  deps.marks.setOwner(null);
  if (options.forgetAsk) deps.marks.setAskedBy(null);
  const env = deps.env ?? NO_PUSH;
  if (!env.pushManager) return 'none';
  let held: SubscriptionLike | null;
  try {
    held = await within(env.pushManager().then((manager) => manager.getSubscription()), RETIRE_DROP_MS);
  } catch (error) {
    // Not known: what may still be subscribed is said, as for a drop the hub did not take.
    log('reading the push subscription to retire it', error);
    return error instanceof StoreUnreachable ? 'not-dropped' : 'none';
  }
  if (held === null) return 'none';
  let retired: Retired = 'not-dropped';
  try {
    await within(deps.client.dropPush(held.endpoint, { quiet: true }), RETIRE_DROP_MS);
    retired = 'dropped';
  } catch (error) {
    log('dropping the subscription at the hub', error);
  }
  try {
    await held.unsubscribe();
  } catch (error) {
    log('letting the browser’s subscription go', error);
  }
  return retired;
}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new StoreUnreachable(`no answer within ${ms} ms`)), ms);
    work.then(
      (value) => (clearTimeout(timer), resolve(value)),
      (error: unknown) => (clearTimeout(timer), reject(error)),
    );
  });
}

export type PushDeps = {
  env?: PushEnv;
  client: PushStoreClient;
  /** The kinds the page's places name. */
  wanted: readonly string[];
  /** The account the session is of (`pushOwnerOf`): a subscription made here is marked as its. */
  owner: string;
  marks?: PushMarks;
  /** What must settle before this controller touches the subscription: the retirement a start began, if any. */
  before?: Promise<unknown>;
  log?: (line: string, error?: unknown) => void;
};

/** Thrown inside a run that a retirement overtook: what it made is let go, and it sets no state. */
class Overtaken extends Error {}

/** The browser refused to subscribe (its push service, or its own state). */
class BrowserRefused extends Error {}

export class PushController {
  #state: PushState = { kind: 'reading' };
  #busy = false;
  #listeners = new Set<() => void>();
  #unlisten: (() => void) | null = null;
  #stopped = false;
  /** Raised by a retirement: a run begun before it makes nothing after it. */
  #generation = 0;
  readonly #env: PushEnv;
  readonly #marks: PushMarks;

  constructor(private readonly deps: PushDeps) {
    this.#env = deps.env ?? NO_PUSH;
    this.#marks = deps.marks ?? memoryPushMarks();
    this.#unlisten = this.#env.onWorkerChange(() => void this.#workerChanged());
  }

  state = (): PushState => this.#state;
  busy = (): boolean => this.#busy;
  /** Whether this account answered the one-time ask in this browser. */
  asked = (): boolean => this.#marks.askedBy() === this.deps.owner;
  answerAsk = (): void => this.#marks.setAskedBy(this.deps.owner);

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /**
   * At a start under a session: a subscription this account made in this browser is registered again, asking nothing.
   * One the browser holds under another account, or under none the page can name, is retired, never adopted.
   */
  async start(): Promise<void> {
    const generation = this.#generation;
    await this.deps.before?.catch(() => {});
    if (generation !== this.#generation) return;
    const blocked = this.#blocked();
    if (blocked !== null) return this.#set(blocked);
    if (this.#env.notifications!.permission() !== 'granted') return this.#set({ kind: 'off' });
    let held: SubscriptionLike | null;
    try {
      held = await this.#held();
    } catch (error) {
      // No service worker to subscribe through (its registration failed): this browser has no push here.
      this.#log('reading the push subscription', error);
      return this.#live(generation) ? this.#set({ kind: 'unsupported' }) : undefined;
    }
    if (!this.#live(generation)) return;
    if (held !== null && this.#marks.owner() !== this.deps.owner) {
      await retireSubscription({ env: this.#env, client: this.deps.client, marks: this.#marks, log: this.deps.log });
      held = null;
    }
    if (held === null) return this.#live(generation) ? this.#set({ kind: 'off' }) : undefined;
    await this.#run(async (live) => this.#register(await this.#subscribed(live), live));
  }

  /**
   * Turns notifications on, from the owner's tap: the permission prompt comes first, before anything is fetched (iOS
   * shows it only straight from a tap), then the subscription under the hub's key, then its registration.
   */
  enable = async (): Promise<void> => {
    if (this.#busy) return;
    const blocked = this.#blocked();
    if (blocked !== null) return this.#set(blocked);
    const generation = this.#generation;
    const answer = await this.#env.notifications!.requestPermission();
    if (!this.#live(generation)) return;
    if (answer === 'denied') return this.#set({ kind: 'denied' });
    if (answer !== 'granted') return this.#set({ kind: 'off' });
    await this.#run(async (live) => this.#register(await this.#subscribed(live), live));
  };

  /** Registers the browser's subscription again, after a refusal. */
  retry = async (): Promise<void> => {
    if (this.#busy || this.#blocked() !== null) return;
    await this.#run(async (live) => {
      const held = await this.#held();
      return held === null ? { kind: 'off' } : this.#register(await this.#subscribed(live), live);
    });
  };

  /**
   * Turns them off: the store's subscription is dropped (`{v:1}` is done), and the browser's let go, so the next start
   * registers nothing. A drop the hub never got is let be: the push service refuses the next push to an endpoint the
   * browser gave up, and the hub drops a subscription refused so.
   */
  disable = async (): Promise<void> => {
    if (this.#busy || this.#blocked() !== null) return;
    await this.#run(async () => {
      const held = await this.#held();
      if (held !== null) {
        await this.deps.client.dropPush(held.endpoint).catch((error: unknown) => this.#log('dropping the subscription', error));
        await held.unsubscribe();
      }
      this.#marks.setOwner(null);
      return { kind: 'off' };
    });
  };

  /**
   * Ends this account's notifications in this browser (`retireSubscription`): at a sign-out, and when the browser is
   * found under another identity. Whatever is under way makes nothing after it, and this controller acts no more.
   */
  async retire(options: { forgetAsk?: boolean } = {}): Promise<Retired> {
    this.#generation++;
    this.#unlisten?.();
    this.#unlisten = null;
    this.#busy = false;
    this.#set({ kind: 'off' });
    return retireSubscription({ env: this.#env, client: this.deps.client, marks: this.#marks, log: this.deps.log }, options);
  }

  /** Stops telling and listening; the subscription is kept, so notifications still arrive with the page closed. */
  stop(): void {
    this.#stopped = true;
    this.#unlisten?.();
    this.#unlisten = null;
    this.#listeners.clear();
  }

  // ---- Within ------------------------------------------------------------------------------------------------------

  #live(generation: number): boolean {
    return generation === this.#generation;
  }

  #blocked(): PushState | null {
    if (!this.#env.notifications || !this.#env.pushManager) return this.#env.standalone === false ? { kind: 'needs-install' } : { kind: 'unsupported' };
    if (this.#env.notifications.permission() === 'denied') return { kind: 'denied' };
    return null;
  }

  async #held(): Promise<SubscriptionLike | null> {
    return (await this.#env.pushManager!()).getSubscription();
  }

  /**
   * The subscription under the hub's current key: the one held when its key matches, else a fresh one, marked as this
   * account's. One made after a retirement overtook the run is let go at once.
   */
  async #subscribed(live: () => boolean): Promise<SubscriptionLike> {
    const key = await this.deps.client.pushKey();
    const manager = await this.#env.pushManager!();
    const held = await manager.getSubscription();
    if (!live()) throw new Overtaken();
    let subscription: SubscriptionLike;
    if (held?.options.applicationServerKey && base64urlEncode(new Uint8Array(held.options.applicationServerKey)) === key) subscription = held;
    else {
      if (held) await held.unsubscribe();
      try {
        subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: base64urlDecode(key) });
      } catch (error) {
        throw new BrowserRefused(messageOf(error));
      }
    }
    if (!live()) {
      await subscription.unsubscribe().catch(() => false);
      throw new Overtaken();
    }
    this.#marks.setOwner(this.deps.owner);
    return subscription;
  }

  /** `PUT /api/store/push` with the kinds the worker draws of the places'. */
  async #register(subscription: SubscriptionLike, live: () => boolean): Promise<PushState> {
    const drawn = new Set(await this.#env.kindsDrawn());
    if (!live()) throw new Overtaken();
    const kinds = this.deps.wanted.filter((kind) => drawn.has(kind));
    if (kinds.length === 0) return { kind: 'unsynced', why: 'no-kinds' };
    await this.deps.client.keepPush(callOf(subscription, kinds));
    if (!live()) {
      // Registered as a retirement began: the endpoint let go here is refused by its push service, and the hub drops it.
      await subscription.unsubscribe().catch(() => false);
      throw new Overtaken();
    }
    return { kind: 'on', kinds };
  }

  async #workerChanged(): Promise<void> {
    const state = this.#state;
    if (this.#stopped || this.#busy || (state.kind !== 'on' && !(state.kind === 'unsynced' && state.why === 'no-kinds'))) return;
    const drawn = new Set(await this.#env.kindsDrawn());
    const kinds = this.deps.wanted.filter((kind) => drawn.has(kind));
    if (state.kind === 'on' && kinds.join() === state.kinds.join()) return;
    await this.retry();
  }

  async #run(work: (live: () => boolean) => Promise<PushState>): Promise<void> {
    const generation = this.#generation;
    const live = () => this.#live(generation);
    this.#busy = true;
    this.#tell();
    try {
      const state = await work(live);
      if (live()) this.#set(state);
    } catch (error) {
      if (error instanceof Overtaken || !live()) return;
      this.#log('registering notifications', error);
      if (error instanceof StoreRefused) this.#set({ kind: 'unsynced', why: 'refused', said: error.said ?? error.error });
      else if (error instanceof StoreUnreachable) this.#set({ kind: 'unsynced', why: 'unreachable' });
      else this.#set({ kind: 'unsynced', why: 'browser', said: messageOf(error) });
    } finally {
      if (live()) {
        this.#busy = false;
        this.#tell();
      }
    }
  }

  #set(state: PushState): void {
    this.#state = state;
    this.#tell();
  }

  #tell(): void {
    if (this.#stopped) return;
    for (const listener of [...this.#listeners]) listener();
  }

  #log(line: string, error: unknown): void {
    (this.deps.log ?? defaultLog)(line, error);
  }
}

const defaultLog = (line: string, error?: unknown) => console.warn(`fleet: ${line}`, error);

/** What the hub keeps: the endpoint, its keys in canonical base64url (no padding) whatever spelling the browser gave,
 * and the kinds. */
function callOf(subscription: SubscriptionLike, kinds: string[]): StorePushCall {
  const { keys } = subscription.toJSON();
  if (!keys?.p256dh || !keys.auth) throw new Error('the push subscription carries no keys');
  const canonical = (value: string) => base64urlEncode(base64urlDecode(value.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')));
  return { v: 1, endpoint: subscription.endpoint, keys: { p256dh: canonical(keys.p256dh), auth: canonical(keys.auth) }, kinds };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
