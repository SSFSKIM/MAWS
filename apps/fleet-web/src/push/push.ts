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
// sign-out, it is retired (`retireSubscription`): the worker is silenced first (../sw/silence.ts), then the browser's
// subscription let go, then the hub asked to drop it; each step bounded, none depending on the one before. An endpoint
// once retired is never registered again: the account now here gets a fresh one. Closing the page retires nothing:
// notifications are for when it is closed.
import { base64urlDecode, base64urlEncode, type StorePushCall } from 'org-protocol';
import { StoreRefused, StoreUnreachable, type StoreClient } from '../store/client';
import { KINDS_MESSAGE, type KindsAnswer } from '../sw/handlers';
import { isSilenced, NO_SILENCE, withRetired, type Silence, type SilenceStore } from '../sw/silence';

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

/** The silence mark kept in memory, for the suites and a browser with no IndexedDB. */
export function memorySilence(initial: Silence = NO_SILENCE): SilenceStore {
  let silence = initial;
  return { read: async () => silence, write: async (next) => void (silence = { all: next.all, retired: [...next.retired] }) };
}

/** The account a subscription is made under. */
export const pushOwnerOf = (org: string, member: string) => `${org}/${member}`;

/** How long each step of a retirement waits on the browser or the hub before it goes on without it. */
export const RETIRE_STEP_MS = 5000;

/**
 * What came of a retirement: nothing more will be drawn of the account, since the browser let its subscription go, or
 * the hub took the drop with the worker silenced (`let-go`); notifications may still arrive (`may-arrive`); or the
 * browser held none (`none`).
 */
export type Retired = 'let-go' | 'may-arrive' | 'none';

type RetireDeps = { env?: PushEnv; client: Pick<PushStoreClient, 'dropPush'>; marks: PushMarks; silence: SilenceStore; log?: (line: string, error?: unknown) => void; stepMs?: number };

/**
 * Retires this browser's subscription, whatever account made it. The worker is silenced before anything else where the
 * owner's mark names an account (otherwise as soon as a subscription is found held), so no notice of the account is
 * drawn from this moment, whatever comes of the rest; then the browser's subscription is let
 * go (a push service refuses the next push to an endpoint let go, and the hub then drops its row), and only then is the
 * hub asked to drop it (quietly: across an identity's end the hub refuses the cookie of the account before, which is no
 * loss of the page's). Each step waits `RETIRE_STEP_MS` at most and is tried whatever came of the one before. The
 * endpoint is kept among the retired, so it is never drawn or registered again. The owner's mark is cleared, so nothing
 * is registered again silently; `forgetAsk` clears the ask's too (a sign-out: the next sign-in is asked afresh).
 */
export async function retireSubscription(deps: RetireDeps, options: { forgetAsk?: boolean } = {}): Promise<Retired> {
  const log = deps.log ?? defaultLog;
  const ms = deps.stepMs ?? RETIRE_STEP_MS;
  // An account is known to have had notifications here: silenced before the browser is even asked what it holds.
  const known = deps.marks.owner() !== null;
  deps.marks.setOwner(null);
  if (options.forgetAsk) deps.marks.setAskedBy(null);
  const step = async <T>(what: string, work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> => {
    try {
      return { ok: true, value: await within(work(), ms) };
    } catch (error) {
      log(what, error);
      return { ok: false };
    }
  };
  const read = await step('reading the silence mark', () => deps.silence.read());
  let silence: Silence = read.ok ? read.value : NO_SILENCE;
  const silenceAll = () => step('silencing the worker', () => deps.silence.write((silence = { all: true, retired: silence.retired })));
  let silencedAll = known ? await silenceAll() : { ok: false as const };
  const env = deps.env ?? NO_PUSH;
  if (!env.pushManager) return 'none';
  const found = await step('reading the push subscription to retire it', () => env.pushManager!().then((manager) => manager.getSubscription()));
  if (!found.ok) {
    // Not known what is held: silenced all the same, and what may still arrive is said.
    if (!known) await silenceAll();
    return 'may-arrive';
  }
  const held = found.value;
  // Nothing held: nothing can arrive (and a browser no account marked is left unsilenced).
  if (held === null) return 'none';
  if (!known) silencedAll = await silenceAll();
  const silenced = await step('marking the subscription retired', () => deps.silence.write((silence = withRetired(silence, held.endpoint))));
  const letGo = await step('letting the browser’s subscription go', () => held.unsubscribe());
  const dropped = await step('dropping the subscription at the hub', () => deps.client.dropPush(held.endpoint, { quiet: true }));
  if (letGo.ok && letGo.value) return 'let-go';
  return dropped.ok && (silenced.ok || silencedAll.ok) ? 'let-go' : 'may-arrive';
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
  /** The worker's silence mark (../sw/silence.ts). */
  silence?: SilenceStore;
  /** What must settle before this controller touches the subscription: the retirement a start began, if any. */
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
  /** Set by a retirement, for good: this controller's account has left the browser, and it acts no more. */
  #retired = false;
  readonly #env: PushEnv;
  readonly #marks: PushMarks;
  readonly #silence: SilenceStore;

  constructor(private readonly deps: PushDeps) {
    this.#env = deps.env ?? NO_PUSH;
    this.#marks = deps.marks ?? memoryPushMarks();
    this.#silence = deps.silence ?? memorySilence();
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
    if (this.#retired) return;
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
      await retireSubscription(this.#retireDeps());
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
    if (this.#busy || this.#retired) return;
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
    if (this.#busy || this.#retired || this.#blocked() !== null) return;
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
    if (this.#busy || this.#retired || this.#blocked() !== null) return;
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
   * found under another identity. Whatever is under way makes nothing after it, and this controller acts no more: no
   * press of it starts anything again.
   */
  async retire(options: { forgetAsk?: boolean } = {}): Promise<Retired> {
    this.#retired = true;
    this.#generation++;
    this.#unlisten?.();
    this.#unlisten = null;
    this.#busy = false;
    this.#set({ kind: 'off' });
    return retireSubscription(this.#retireDeps(), options);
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
    return !this.#retired && generation === this.#generation;
  }

  #retireDeps(): RetireDeps {
    return { env: this.#env, client: this.deps.client, marks: this.#marks, silence: this.#silence, log: this.deps.log, stepMs: this.deps.stepMs };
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
   * The subscription under the hub's current key, marked as this account's: the one held when this account made it, its
   * key matches and it was never retired; else a fresh one, the held one let go first. An endpoint the browser will not
   * let go, or hands back again after a retirement, is refused rather than registered: the account before may still be
   * sent to it. One made after a retirement overtook the run is let go at once.
   */
  async #subscribed(live: () => boolean): Promise<SubscriptionLike> {
    const key = await this.deps.client.pushKey();
    const manager = await this.#env.pushManager!();
    const held = await manager.getSubscription();
    // Unread, the mark retires everything: nothing held is reused, and the worker stays silenced.
    const silence = await within(this.#silence.read(), this.deps.stepMs ?? RETIRE_STEP_MS).catch((error: unknown): Silence => {
      this.#log('reading the silence mark', error);
      return { all: true, retired: [] };
    });
    if (!live()) throw new Overtaken();
    const keyed = held?.options.applicationServerKey && base64urlEncode(new Uint8Array(held.options.applicationServerKey)) === key;
    let subscription: SubscriptionLike;
    if (held && keyed && this.#marks.owner() === this.deps.owner && !isSilenced(silence, held.endpoint)) subscription = held;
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
      if (silence.retired.includes(subscription.endpoint)) {
        await subscription.unsubscribe().catch(() => false);
        throw new BrowserRefused('the browser handed back a subscription it had retired');
      }
    }
    if (!live()) {
      await subscription.unsubscribe().catch(() => false);
      throw new Overtaken();
    }
    // This account's own endpoint now: the worker draws its notices again (any retired endpoint stays silenced).
    if (silence.all) await this.#silence.write({ all: false, retired: silence.retired }).catch((error: unknown) => this.#log('lifting the silence', error));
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
