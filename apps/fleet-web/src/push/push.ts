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
  /** Subscribed in the browser, and not registered: the hub refused (`said`, its words), was not reached, or the worker
   * draws none of the places' kinds. */
  | { kind: 'unsynced'; why: 'refused' | 'unreachable' | 'no-kinds'; said?: string };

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

export type PushDeps = {
  env?: PushEnv;
  client: PushStoreClient;
  /** The kinds the page's places name. */
  wanted: readonly string[];
  log?: (line: string, error?: unknown) => void;
};

export class PushController {
  #state: PushState = { kind: 'reading' };
  #busy = false;
  #listeners = new Set<() => void>();
  #unlisten: (() => void) | null = null;
  #stopped = false;
  readonly #env: PushEnv;

  constructor(private readonly deps: PushDeps) {
    this.#env = deps.env ?? NO_PUSH;
    this.#unlisten = this.#env.onWorkerChange(() => void this.#workerChanged());
  }

  state = (): PushState => this.#state;
  busy = (): boolean => this.#busy;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** At a start under a session: a browser already subscribed is registered again, asking the owner nothing. */
  async start(): Promise<void> {
    const blocked = this.#blocked();
    if (blocked !== null) return this.#set(blocked);
    if (this.#env.notifications!.permission() !== 'granted') return this.#set({ kind: 'off' });
    let held: SubscriptionLike | null;
    try {
      held = await this.#held();
    } catch (error) {
      // No service worker to subscribe through (its registration failed): this browser has no push here.
      this.#log('reading the push subscription', error);
      return this.#set({ kind: 'unsupported' });
    }
    if (held === null) return this.#set({ kind: 'off' });
    await this.#run(async () => this.#register(await this.#subscribed()));
  }

  /**
   * Turns notifications on, from the owner's tap: the permission prompt comes first, before anything is fetched (iOS
   * shows it only straight from a tap), then the subscription under the hub's key, then its registration.
   */
  enable = async (): Promise<void> => {
    if (this.#busy) return;
    const blocked = this.#blocked();
    if (blocked !== null) return this.#set(blocked);
    const answer = await this.#env.notifications!.requestPermission();
    if (answer === 'denied') return this.#set({ kind: 'denied' });
    if (answer !== 'granted') return this.#set({ kind: 'off' });
    await this.#run(async () => this.#register(await this.#subscribed()));
  };

  /** Registers the browser's subscription again, after a refusal. */
  retry = async (): Promise<void> => {
    if (this.#busy || this.#blocked() !== null) return;
    await this.#run(async () => {
      const held = await this.#held();
      return held === null ? { kind: 'off' } : this.#register(await this.#subscribed());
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
      return { kind: 'off' };
    });
  };

  stop(): void {
    this.#stopped = true;
    this.#unlisten?.();
    this.#unlisten = null;
    this.#listeners.clear();
  }

  // ---- Within ------------------------------------------------------------------------------------------------------

  #blocked(): PushState | null {
    if (!this.#env.notifications || !this.#env.pushManager) return this.#env.standalone === false ? { kind: 'needs-install' } : { kind: 'unsupported' };
    if (this.#env.notifications.permission() === 'denied') return { kind: 'denied' };
    return null;
  }

  async #held(): Promise<SubscriptionLike | null> {
    return (await this.#env.pushManager!()).getSubscription();
  }

  /** The subscription under the hub's current key: the one held when its key matches, else a fresh one. */
  async #subscribed(): Promise<SubscriptionLike> {
    const key = await this.deps.client.pushKey();
    const manager = await this.#env.pushManager!();
    const held = await manager.getSubscription();
    if (held?.options.applicationServerKey && base64urlEncode(new Uint8Array(held.options.applicationServerKey)) === key) return held;
    if (held) await held.unsubscribe();
    return manager.subscribe({ userVisibleOnly: true, applicationServerKey: base64urlDecode(key) });
  }

  /** `PUT /api/store/push` with the kinds the worker draws of the places'. */
  async #register(subscription: SubscriptionLike): Promise<PushState> {
    const drawn = new Set(await this.#env.kindsDrawn());
    const kinds = this.deps.wanted.filter((kind) => drawn.has(kind));
    if (kinds.length === 0) return { kind: 'unsynced', why: 'no-kinds' };
    await this.deps.client.keepPush(callOf(subscription, kinds));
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

  async #run(work: () => Promise<PushState>): Promise<void> {
    this.#busy = true;
    this.#tell();
    try {
      this.#set(await work());
    } catch (error) {
      this.#log('registering notifications', error);
      if (error instanceof StoreRefused) this.#set({ kind: 'unsynced', why: 'refused', said: error.said ?? error.error });
      else this.#set({ kind: 'unsynced', why: error instanceof StoreUnreachable ? 'unreachable' : 'refused', ...(error instanceof StoreUnreachable ? {} : { said: messageOf(error) }) });
    } finally {
      this.#busy = false;
      this.#tell();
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
    (this.deps.log ?? ((l: string, e: unknown) => console.warn(`fleet: ${l}`, e)))(line, error);
  }
}

/** What the hub keeps: the endpoint, its keys in canonical base64url (no padding) whatever spelling the browser gave,
 * and the kinds. */
function callOf(subscription: SubscriptionLike, kinds: string[]): StorePushCall {
  const { keys } = subscription.toJSON();
  if (!keys?.p256dh || !keys.auth) throw new Error('the push subscription carries no keys');
  const canonical = (value: string) => base64urlEncode(base64urlDecode(value.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')));
  return { v: 1, endpoint: subscription.endpoint, keys: { p256dh: canonical(keys.p256dh), auth: canonical(keys.auth) }, kinds };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
