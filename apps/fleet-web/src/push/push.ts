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
// The worker draws a notice's content only on a positive grant (../sw/grant.ts): the endpoint and the account it was
// registered for, written after the hub accepted the registration, under the retirement epoch the session began in.
// So when the browser is found under another account, at a sign-out, and on any evidence of another identity, the
// subscription is retired (`retireSubscription`): the grant revoked first, so nothing more is drawn whatever comes of
// the rest; what is shown closed; then the browser's subscription let go and the hub asked to drop it, each step bounded.
// Registration and retirement take one lock this origin's tabs share, so a tab cannot register while another retires,
// and a registration a retirement overtook authorises nothing. Closing the page retires nothing: notifications are for
// when it is closed.
import { base64urlDecode, base64urlEncode, type StorePushCall } from 'org-protocol';
import { StoreRefused, StoreUnreachable, type StoreClient } from '@shared/store-client/client';
import { DRAW_LOCK, memoryGrants, type GrantStore } from '../sw/grant';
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
  /** Closes every notification the service worker shows now. */
  closeShown(): Promise<void>;
  /**
   * Clears the app's badge (the Badging API, where the browser has it). The badge is the installation's, not an
   * account's: the worker sets it from a push's count (the hosted store's H5, MS14), so whatever ends this account's
   * notifications takes it off with what is shown (H5's MS1), whatever came of the rest.
   */
  clearBadge(): Promise<void>;
  /** Sets the app's badge to `count` (the Badging API, where the browser has it): the member's count while the page is
   * open (FV4's G4, badge.ts). */
  setBadge(count: number): Promise<void>;
  /**
   * Runs `work` holding the lock this origin's tabs share for the subscription (Web Locks), waiting `waitMs` at most to
   * take it; where the browser has no Web Locks, at once.
   */
  exclusive<T>(work: () => Promise<T>, waitMs?: number): Promise<T>;
  /** Runs `work` holding the draw lock the worker holds to read the grant and draw (`DRAW_LOCK`), waiting `waitMs` at most. */
  drawing<T>(work: () => Promise<T>, waitMs?: number): Promise<T>;
};

export type PushStoreClient = Pick<StoreClient, 'pushKey' | 'keepPush' | 'dropPush'>;

const NO_PUSH: PushEnv = { notifications: null, pushManager: null, standalone: null, kindsDrawn: async () => [], onWorkerChange: () => () => {}, closeShown: async () => {}, clearBadge: async () => {}, setBadge: async () => {}, exclusive: (work) => work(), drawing: (work) => work() };

/** The registration's lock, as Web Locks names it: a subscription's registration and retirement hold it. */
const LOCK = 'fleet-push';

/** `work` under the Web Lock `name`, or at once where there are no Web Locks. */
function webLock(name: string) {
  return <T,>(work: () => Promise<T>, waitMs?: number): Promise<T> => {
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (locks === undefined) return work();
    return locks.request(name, waitMs === undefined ? {} : { signal: AbortSignal.timeout(waitMs) }, work) as Promise<T>;
  };
}

/** How long the active worker has to say which kinds it draws. */
const KINDS_WAIT_MS = 3000;

/** The Badging API's own call, where the browser has it; nothing where it has none. */
const badgeTo = async (count: number): Promise<void> => (navigator as Navigator & { setAppBadge?: (count: number) => Promise<void> }).setAppBadge?.(count);
/** Its clearing, where the browser has it: a browser that can set a count and has no push clears it all the same. */
const badgeCleared = async (): Promise<void> => (navigator as Navigator & { clearAppBadge?: () => Promise<void> }).clearAppBadge?.();

/** This browser's push pieces; `registration` is the service worker's, null where none was registered. */
export function browserPushEnv(registration: Promise<ServiceWorkerRegistration> | null): PushEnv {
  const nav = navigator as Navigator & { standalone?: boolean };
  const standalone = typeof nav.standalone === 'boolean' ? nav.standalone : null;
  if (registration === null || typeof Notification === 'undefined' || typeof PushManager === 'undefined') return { ...NO_PUSH, standalone, setBadge: badgeTo, clearBadge: badgeCleared, exclusive: webLock(LOCK), drawing: webLock(DRAW_LOCK) };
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
    closeShown: async () => {
      for (const shown of await (await ready()).getNotifications()) shown.close();
    },
    // Not through the worker's registration: the badge is there whether or not this page's worker registered.
    clearBadge: badgeCleared,
    setBadge: badgeTo,
    exclusive: webLock(LOCK),
    drawing: webLock(DRAW_LOCK),
  };
}

/** Which account (`<org>/<member>`) answered the one-time ask in this browser, kept in its own storage. */
export type PushMarks = {
  askedBy(): string | null;
  setAskedBy(owner: string | null): void;
};

const ASKED_MARK = 'fleet.notifications-asked';

/** The mark in `localStorage`; a browser that keeps nothing reads as no answer, and asks again. */
export function localPushMarks(): PushMarks {
  return {
    askedBy: () => {
      try {
        return localStorage.getItem(ASKED_MARK);
      } catch {
        return null;
      }
    },
    setAskedBy: (owner) => {
      try {
        if (owner === null) localStorage.removeItem(ASKED_MARK);
        else localStorage.setItem(ASKED_MARK, owner);
      } catch {
        // kept nowhere: the next start asks again
      }
    },
  };
}

export function memoryPushMarks(): PushMarks {
  let askedBy: string | null = null;
  return { askedBy: () => askedBy, setAskedBy: (a) => void (askedBy = a) };
}

/** The account a subscription is made under. */
export const pushOwnerOf = (org: string, member: string) => `${org}/${member}`;

/** How long each step of a retirement waits on the browser or the hub before it goes on without it. */
export const RETIRE_STEP_MS = 5000;

/**
 * What came of a retirement: nothing more will arrive (`let-go`: the browser let its subscription go, or the hub took
 * the drop with the grant revoked); notifications may still arrive (`may-arrive`); or the browser held none (`none`).
 */
export type Retired = 'let-go' | 'may-arrive' | 'none';

export type RetireDeps = { env?: PushEnv; client: Pick<PushStoreClient, 'dropPush'>; grants: GrantStore; marks?: PushMarks; log?: (line: string, error?: unknown) => void; stepMs?: number };

/**
 * Retires this browser's subscription, whatever account made it. The grant is revoked before anything else, so the
 * worker draws no content from this moment, whatever comes of the rest, and a registration under way in any tab
 * authorises nothing; then what the worker shows is closed and the app's badge cleared, all under the draw lock. Under the subscription's lock, the browser's subscription is
 * let go (a push service refuses the next push to an endpoint let go, and the hub then drops its row), and only then is
 * the hub asked to drop it (quietly: across an identity's end the hub refuses the cookie of the account before, which is
 * no loss of the page's). Each step waits `RETIRE_STEP_MS` at most, the lock included, and is tried whatever came of the
 * one before. `forgetAsk` clears the ask's mark too (a sign-out: the next sign-in is asked afresh).
 */
export async function retireSubscription(deps: RetireDeps, options: { forgetAsk?: boolean } = {}): Promise<Retired> {
  const log = deps.log ?? defaultLog;
  const ms = deps.stepMs ?? RETIRE_STEP_MS;
  const step = async <T>(what: string, work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
    try {
      return { ok: true, value: await within(work(), ms) };
    } catch (error) {
      log(what, error);
      return { ok: false };
    }
  };
  const env = deps.env ?? NO_PUSH;
  // Under the draw lock: no draw is between the revocation and the taking off. A lock not had in time is not waited on.
  const revokeAndClose = async () => {
    await deps.grants.revoke();
    await takeShownOff(env, log);
  };
  let revoked = await step('revoking the grant under the draw lock', () => env.drawing(revokeAndClose, ms));
  if (!revoked.ok) revoked = await step('revoking the grant', revokeAndClose);
  // A grant that could not be revoked still leaves nothing of this account's shown, the badge among it.
  if (!revoked.ok) await step('taking off what is shown', () => takeShownOff(env, log));
  if (options.forgetAsk) deps.marks?.setAskedBy(null);
  if (!env.pushManager) return 'none';
  const locked = await step('waiting for the subscription', () =>
    env.exclusive(async (): Promise<Retired> => {
      const found = await step('reading the push subscription to retire it', () => env.pushManager!().then((manager) => manager.getSubscription()));
      if (!found.ok) return 'may-arrive';
      const held = found.value;
      if (held === null) return 'none';
      const letGo = await step('letting the browser’s subscription go', () => held.unsubscribe());
      const dropped = await step('dropping the subscription at the hub', () => deps.client.dropPush(held.endpoint, { quiet: true }));
      if (letGo.ok && letGo.value) return 'let-go';
      return dropped.ok && revoked.ok ? 'let-go' : 'may-arrive';
    }, ms),
  );
  return locked.ok ? locked.value : 'may-arrive';
}

/** Closes what the worker shows and clears the app's badge, under the draw lock where it is had in time: a start that
 * cannot attribute them to the account now here. */
export async function closeShown(deps: { env?: PushEnv; log?: (line: string, error?: unknown) => void; stepMs?: number }): Promise<void> {
  const env = deps.env ?? NO_PUSH;
  const ms = deps.stepMs ?? RETIRE_STEP_MS;
  const log = deps.log ?? defaultLog;
  await within(env.drawing(() => takeShownOff(env, log), ms), ms)
    .catch(() => within(takeShownOff(env, log), ms))
    .catch((error: unknown) => log('closing the notifications shown', error));
}

/** Closes what the worker shows and clears the app's badge, both begun at once so neither waits on the other (a worker
 * that never comes up leaves `closeShown` pending); never rejects. */
async function takeShownOff(env: PushEnv, log: (line: string, error?: unknown) => void): Promise<void> {
  await Promise.all([
    env.closeShown().catch((error: unknown) => log('closing the notifications shown', error)),
    env.clearBadge().catch((error: unknown) => log('clearing the app’s badge', error)),
  ]);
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
  /** The account the session is of (`pushOwnerOf`): a grant written here names it. */
  owner: string;
  marks?: PushMarks;
  /** The worker's grant and the retirement epoch (../sw/grant.ts). */
  grants?: GrantStore;
  /** What must settle before this controller reads the epoch it registers under: the retirement a start began, if any. */
  before?: Promise<unknown>;
  log?: (line: string, error?: unknown) => void;
  /** How long a step of a retirement, or the letting go of a stale subscription, may take (`RETIRE_STEP_MS`). */
  stepMs?: number;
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
  /** Set by a retirement, here or in another tab, for good: this session's account has left the browser. */
  #retired = false;
  /** The retirement epoch this session began in, read once `before` settled; null where it could not be read. */
  #epoch: Promise<number | null> | null = null;
  readonly #env: PushEnv;
  readonly #marks: PushMarks;
  readonly #grants: GrantStore;

  constructor(private readonly deps: PushDeps) {
    this.#env = deps.env ?? NO_PUSH;
    this.#marks = deps.marks ?? memoryPushMarks();
    this.#grants = deps.grants ?? memoryGrants();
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
   * At a start under a session: a subscription granted to this account in this browser is registered again, asking
   * nothing. One the browser holds with no grant of this account's is let go, never adopted: it may be another account's.
   */
  async start(): Promise<void> {
    if (this.#retired) return;
    const generation = this.#generation;
    await this.#began();
    if (!this.#live(generation)) return;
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
    if (held === null) return this.#set({ kind: 'off' });
    let ours: boolean;
    try {
      const grant = await this.#grants.read();
      ours = grant !== null && grant.endpoint === held.endpoint && grant.owner === this.deps.owner;
    } catch (error) {
      // Not known whose it is: nothing is drawn of it, and nothing is registered until it can be told.
      this.#log('reading the grant', error);
      return this.#live(generation) ? this.#set({ kind: 'unsynced', why: 'browser', said: STORAGE_UNREAD }) : undefined;
    }
    if (!this.#live(generation)) return;
    if (!ours) {
      await this.#env.exclusive(() => this.#letGo(held), this.deps.stepMs ?? RETIRE_STEP_MS).catch((error: unknown) => this.#log('letting a subscription of no grant go', error));
      return this.#live(generation) ? this.#set({ kind: 'off' }) : undefined;
    }
    await this.#run(async (live, epoch) => this.#register(await this.#subscribed(live), live, epoch));
  }

  /**
   * Turns notifications on, from the owner's tap: the permission prompt comes first, before anything is fetched (iOS
   * shows it only straight from a tap), then the subscription under the hub's key, then its registration.
   */
  enable = async (): Promise<void> => {
    if (this.#busy || this.#retired) return;
    const blocked = this.#blocked();
    if (blocked !== null) return this.#set(blocked);
    const generation = this.#generation;
    const answer = await this.#env.notifications!.requestPermission();
    if (!this.#live(generation)) return;
    if (answer === 'denied') return this.#set({ kind: 'denied' });
    if (answer !== 'granted') return this.#set({ kind: 'off' });
    await this.#run(async (live, epoch) => this.#register(await this.#subscribed(live), live, epoch));
  };

  /** Registers the browser's subscription again, after a refusal. */
  retry = async (): Promise<void> => {
    if (this.#busy || this.#retired || this.#blocked() !== null) return;
    await this.#run(async (live, epoch) => {
      const held = await this.#held();
      return held === null ? { kind: 'off' } : this.#register(await this.#subscribed(live), live, epoch);
    });
  };

  /**
   * Turns them off: the store's subscription is dropped (`{v:1}` is done), and the browser's let go, so the next start
   * registers nothing. A drop the hub never got is let be: the push service refuses the next push to an endpoint the
   * browser gave up, and the hub drops a subscription refused so.
   */
  disable = async (): Promise<void> => {
    if (this.#busy || this.#retired || this.#blocked() !== null) return;
    await this.#run(async () => {
      const held = await this.#held();
      try {
        if (held !== null) {
          await this.deps.client.dropPush(held.endpoint).catch((error: unknown) => this.#log('dropping the subscription', error));
          await held.unsubscribe();
        }
      } finally {
        // No push will set it again, so a count left on the icon would stand for good. Under the draw lock, after any
        // push the worker was already drawing; a lock not had in time is not waited on.
        const ms = this.deps.stepMs ?? RETIRE_STEP_MS;
        const clear = () => this.#env.clearBadge();
        await within(this.#env.drawing(clear, ms), ms)
          .catch(() => within(clear(), ms))
          .catch((error: unknown) => this.#log('clearing the app’s badge', error));
      }
      return { kind: 'off' };
    });
  };

  /**
   * Ends this account's notifications in this browser (`retireSubscription`): at a sign-out, and when the browser is
   * found under another identity. Whatever is under way makes nothing after it, and this controller acts no more: no
   * press of it starts anything again.
   */
  async retire(options: { forgetAsk?: boolean } = {}): Promise<Retired> {
    this.#retire();
    return retireSubscription({ env: this.#env, client: this.deps.client, grants: this.#grants, marks: this.#marks, log: this.deps.log, stepMs: this.deps.stepMs }, options);
  }

  /** Stops telling and listening; the subscription is kept, so notifications still arrive with the page closed. */
  stop(): void {
    this.#stopped = true;
    this.#unlisten?.();
    this.#unlisten = null;
    this.#listeners.clear();
  }

  // ---- Within ------------------------------------------------------------------------------------------------------

  #retire(): void {
    this.#retired = true;
    this.#generation++;
    this.#unlisten?.();
    this.#unlisten = null;
    this.#busy = false;
    this.#set({ kind: 'off' });
  }

  #live(generation: number): boolean {
    return !this.#retired && generation === this.#generation;
  }

  /** The epoch this session registers under, read once whatever retirement its start began has settled. */
  #began(): Promise<number | null> {
    return (this.#epoch ??= (async () => {
      await this.deps.before?.catch(() => {});
      try {
        return await this.#grants.epoch();
      } catch (error) {
        this.#log('reading the retirement epoch', error);
        return null;
      }
    })());
  }

  #blocked(): PushState | null {
    if (!this.#env.notifications || !this.#env.pushManager) return this.#env.standalone === false ? { kind: 'needs-install' } : { kind: 'unsupported' };
    if (this.#env.notifications.permission() === 'denied') return { kind: 'denied' };
    return null;
  }

  async #held(): Promise<SubscriptionLike | null> {
    return (await this.#env.pushManager!()).getSubscription();
  }

  /** Lets a subscription go in the browser and at the hub, each bounded, the hub quietly. */
  async #letGo(subscription: SubscriptionLike): Promise<void> {
    const ms = this.deps.stepMs ?? RETIRE_STEP_MS;
    await within(subscription.unsubscribe(), ms).catch((error: unknown) => this.#log('letting the subscription go', error));
    await within(this.deps.client.dropPush(subscription.endpoint, { quiet: true }), ms).catch((error: unknown) => this.#log('dropping the subscription', error));
  }

  /**
   * The subscription under the hub's current key: the one held when this account's grant names it and its key matches;
   * else a fresh one, the held one let go first. One the browser will not let go, or hands back again, is refused rather
   * than registered: another account may still be sent to it. A grant that cannot be read refuses too. One made after a
   * retirement overtook the run is let go at once.
   */
  async #subscribed(live: () => boolean): Promise<SubscriptionLike> {
    const key = await this.deps.client.pushKey();
    const manager = await this.#env.pushManager!();
    const held = await manager.getSubscription();
    const grant = await this.#grants.read().catch((error: unknown) => {
      this.#log('reading the grant', error);
      throw new BrowserRefused(STORAGE_UNREAD);
    });
    if (!live()) throw new Overtaken();
    const keyed = held?.options.applicationServerKey && base64urlEncode(new Uint8Array(held.options.applicationServerKey)) === key;
    let subscription: SubscriptionLike;
    if (held && keyed && grant?.endpoint === held.endpoint && grant.owner === this.deps.owner) subscription = held;
    else {
      if (held) {
        const gone = await within(held.unsubscribe(), this.deps.stepMs ?? RETIRE_STEP_MS).catch(() => false);
        if (!gone) throw new BrowserRefused('the browser would not let the subscription before go');
      }
      try {
        subscription = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: base64urlDecode(key) });
      } catch (error) {
        throw new BrowserRefused(messageOf(error));
      }
      if (subscription.endpoint === held?.endpoint) {
        await subscription.unsubscribe().catch(() => false);
        throw new BrowserRefused('the browser handed back the subscription it let go');
      }
    }
    if (!live()) {
      await subscription.unsubscribe().catch(() => false);
      throw new Overtaken();
    }
    return subscription;
  }

  /**
   * `PUT /api/store/push` with the kinds the worker draws of the places', its account recorded as pending first, then
   * the grant, under the epoch the session began in. A registration a retirement overtook (here, or in another tab, which raised the epoch) is let go in the
   * browser and at the hub, and authorises nothing.
   */
  async #register(subscription: SubscriptionLike, live: () => boolean, epoch: number): Promise<PushState> {
    const drawn = new Set(await this.#env.kindsDrawn());
    if (!live()) throw new Overtaken();
    const kinds = this.deps.wanted.filter((kind) => drawn.has(kind));
    if (kinds.length === 0) return { kind: 'unsynced', why: 'no-kinds' };
    // Recorded before the hub is asked: a start under another account, in any tab, meanwhile retires what this makes.
    await this.#grants.setPending(this.deps.owner).catch((error: unknown) => {
      throw new BrowserRefused(`${STORAGE_UNWRITTEN} (${messageOf(error)})`);
    });
    try {
      await this.deps.client.keepPush(callOf(subscription, kinds));
      let granted: boolean;
      try {
        granted = live() && (await this.#grants.write({ endpoint: subscription.endpoint, owner: this.deps.owner }, epoch));
      } catch (error) {
        await this.#letGo(subscription);
        throw new BrowserRefused(`${STORAGE_UNWRITTEN} (${messageOf(error)})`);
      }
      if (!granted) {
        await this.#letGo(subscription);
        throw new Overtaken();
      }
      return { kind: 'on', kinds };
    } finally {
      await this.#grants.setPending(null).catch((error: unknown) => this.#log('clearing the registration under way', error));
    }
  }

  async #workerChanged(): Promise<void> {
    const state = this.#state;
    if (this.#stopped || this.#busy || (state.kind !== 'on' && !(state.kind === 'unsynced' && state.why === 'no-kinds'))) return;
    const drawn = new Set(await this.#env.kindsDrawn());
    const kinds = this.deps.wanted.filter((kind) => drawn.has(kind));
    if (state.kind === 'on' && kinds.join() === state.kinds.join()) return;
    await this.retry();
  }

  /**
   * Runs `work` holding the subscription's lock, under this session's epoch: where a retirement (in any tab) raised it
   * since the session began, the session's account has left the browser, and nothing is made.
   */
  async #run(work: (live: () => boolean, epoch: number) => Promise<PushState>): Promise<void> {
    const generation = this.#generation;
    const live = () => this.#live(generation);
    this.#busy = true;
    this.#tell();
    try {
      const began = await this.#began();
      if (began === null) throw new BrowserRefused(STORAGE_UNREAD);
      const state = await this.#env.exclusive(async () => {
        if (!live()) throw new Overtaken();
        if ((await this.#grants.epoch()) !== began) {
          this.#retire();
          throw new Overtaken();
        }
        return work(live, began);
      });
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

const STORAGE_UNREAD = 'this browser’s storage for notifications could not be read';
const STORAGE_UNWRITTEN = 'this browser’s storage for notifications could not be written';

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
