// The page's one state (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3 and M4): what the site says
// of itself and who Access signed in, then this browser's session held against its record (`sessionAtStart`), and from
// there the gate (pairing, the sign-in), the signed-in page with its copy of the store, or one of the two states that are
// neither: a session the hub could not be reached to end, and a session of another Access identity.
//
// Any `401 no-session` from a route of the store, and the feed's `4403`, leave the signed-in page at once: the copy is
// emptied before anything else, and what shows instead is read from the `detail` (`not-yours`: another identity's; any
// other: signed out, the paired device kept). A redirect to Access's sign-in reloads the page once, into Access.
//
// A page that has drawn the store never leaves its signed-in state in place where it is given `leave` (the browser's
// page always is): once a sign-out, an ended session, another identity or a member the org no longer holds has taken it
// out, and the subscription's retirement (the badge cleared with it) has settled, the document is replaced by a new one
// at the page's start. What the drawing left in the document's module caches (the components' Markdown among them) goes
// with it, and the new start reads where the browser stands again; only a `LeaveNote`'s flags cross, nothing of the store.
//
// The owner's unsent drafts, which the browser keeps (./drafts.ts), are dropped where this one signs out and where Access
// names another account than theirs or one the org does not hold, or the hub refuses this browser as removed; a session
// that ended keeps them for the next sign-in.
import type { CertifiedKey, Passkey, PressCertificate } from 'org-protocol';
import { INBOX_KIND, inboxSort } from '@shared/inbox-store/records';
import { CLOSED_KIND } from '@shared/sheet/closed-store';
import type { DeviceStore } from './session/device';
import { HubError, siteHub, type Me, type PairingHub } from './session/hub';
import { PairingController } from './session/pairing';
import { endSession, sessionAtStart, signIn, SignInError, type FleetSession, type SessionAtStart, type SessionDeps, type SessionStore } from './session/sign-in';
import type { SiteInfo } from '../worker/site-info';
import { readSiteInfo } from './site';
import { AccessEnded, StoreClient, StoreRefused, StoreUnreachable, type Lost, type StoreTransport } from '@shared/store-client/client';
import { LiveCopy } from '@shared/store-client/copy';
import type { Drafts } from './drafts';
import { PlacesState } from './places/state';
import { pressing, type Pressing } from '@shared/store-client/press';
import { closeShown, memoryPushMarks, PushController, pushOwnerOf, retireSubscription, type PushEnv, type PushMarks } from './push/push';
import { memoryGrants, type GrantStore } from './sw/grant';
import { keepBadge, type BadgeKeeper } from './push/badge';

/** A browser with no push pieces sets no badge. */
const NO_BADGE: Pick<PushEnv, 'drawing' | 'setBadge'> = { drawing: (work) => work(), setBadge: async () => {} };

export type Failure = 'signed-out' | 'not-a-member' | 'unavailable' | 'refused' | 'site';

export type FleetView =
  | { at: 'loading' }
  | { at: 'failed'; reason: Failure }
  /** `pushNote`: a sign-out could not drop this browser's notifications at the hub, so some may still arrive. */
  | { at: 'gate'; me: Me; pairing: PairingController; signingIn: boolean; refusal: SignInError | null; pushNote: boolean }
  | { at: 'signed-in'; me: Me; session: FleetSession; copy: LiveCopy; acts: Pressing; places: PlacesState; push: PushController; signingOut: boolean }
  | { at: 'not-ended'; me: Me; trying: boolean }
  | { at: 'another-identity'; me: Me };

/** What crosses the document's replacement (`FleetDeps.leave`): what the state left would have said that the next
 * start cannot read again. `pushNote`: the gate's note that notifications may still arrive; `notEnded`: a sign-out the
 * hub could not be reached to take, so a start that cannot reach it either says the session is not ended. */
export type LeaveNote = { pushNote: boolean; notEnded: boolean };

export type FleetDeps = {
  transport: StoreTransport;
  sessions: SessionStore;
  devices: DeviceStore;
  /** M3's two: the only functions that reach a passkey. */
  createPasskey: (me: Me, rpId: string, exclude: Passkey[]) => Promise<Passkey>;
  certifyWith: (rpId: string, paired: Passkey | null) => (certificate: PressCertificate) => Promise<CertifiedKey>;
  /** The site's origin and its host, the passkey's relying party. */
  origin: string;
  rpId: string;
  /** A navigation to the page again, which Access takes over when its own session has ended. */
  reload: () => void;
  /** Replaces the document with a new one at the page's start, `note` carried to it (App.tsx). Not given (the suites),
   * a signed-in page is left in place. */
  leave?: (note: LeaveNote) => void;
  /** The note the document before this one left, for this one's first start. */
  left?: LeaveNote | null;
  /** The browser's push pieces (none: a browser with no Web Push), and the kinds the page's places name (M5). */
  push?: PushEnv;
  pushKinds?: readonly string[];
  /** Whose account this browser's subscription was made under, and who answered the ask (none kept: memory). */
  pushMarks?: PushMarks;
  /** The worker's grant and the retirement epoch (src/sw/grant.ts); in memory where not given. */
  pushGrants?: GrantStore;
  /** The browser's unsent drafts (./drafts.ts); none are kept over a reload where not given. */
  drafts?: Drafts;
  log?: (line: string, error?: unknown) => void;
};

type Ready = { me: Me; site: SiteInfo; hub: PairingHub; client: StoreClient; session: SessionDeps };

export class FleetController {
  #view: FleetView = { at: 'loading' };
  #listeners = new Set<() => void>();
  #ready: Ready | null = null;
  #stopped = false;
  #reloaded = false;
  /** The document is being replaced (`leave`): asked once. Apart from `#reloaded`, which Access's reload may decline. */
  #replaced = false;
  #unlisten: Array<() => void> = [];
  /** Raised by every boot, so an older one's answer lands nowhere. */
  #boot = 0;
  /** The store has been drawn in this document: a signed-in state is left by replacing it (`leave`). */
  #drew = false;
  /** The note of the document before this one, until the first start has read it. */
  #left: LeaveNote | null;

  /** The retirement of a subscription a start or a loss began: a session's push controller waits for it. */
  #pushRetired: Promise<unknown> = Promise.resolve();
  readonly #marks: PushMarks;
  readonly #grants: GrantStore;
  /** The store's client of the latest boot, through which a retirement asks the hub to drop a subscription. */
  #client: StoreClient | null = null;

  constructor(private readonly deps: FleetDeps) {
    this.#marks = deps.pushMarks ?? memoryPushMarks();
    this.#grants = deps.pushGrants ?? memoryGrants();
    this.#left = deps.left ?? null;
  }

  view = (): FleetView => this.#view;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** What the site says of itself, who Access signed in, and then this browser's session as the hub holds it. */
  async start(): Promise<void> {
    const boot = ++this.#boot;
    this.#stopped = false;
    // Kept until a start has read where the session stands: a start that failed before then leaves it for the next
    const left = this.#left;
    this.#leave();
    this.#set({ at: 'loading' });
    const { transport } = this.deps;
    const hub = siteHub((path, init) => transport.fetch(path, init ?? {}));
    const client = new StoreClient(transport);
    this.#client = client;
    // Who Access signed in is acted on as soon as it is known, apart from the site's settings, which may fail or hang:
    // a grant of another account's (or one that cannot be read) is retired, and an account the org does not hold
    // retires whatever this browser holds. A session's push controller waits for this.
    const identity = hub.me();
    this.#pushRetired = identity.then(
      (me) => {
        this.deps.drafts?.drop(pushOwnerOf(me.org.id, me.member.id));
        return this.#retireOthers(me);
      },
      (error: unknown) => {
        if (failureOf(error) !== 'not-a-member') return;
        this.deps.drafts?.drop();
        return this.#retireHeld();
      },
    );
    let site: SiteInfo, me: Me;
    try {
      [site, me] = await Promise.all([
        readSiteInfo((input) => transport.fetch(String(input), {})).catch((error: unknown): never => {
          throw new BootFailure('site', error);
        }),
        identity,
      ]);
    } catch (error) {
      if (boot === this.#boot) this.#set({ at: 'failed', reason: failureOf(error) });
      return;
    }
    this.#unlisten.forEach((off) => off());
    this.#unlisten = [client.onLost((lost) => this.#lost(lost))];
    const ready: Ready = { me, site, hub, client, session: { client, store: this.deps.sessions, org: me.org.id, member: me.member.id, origin: this.deps.origin, log: this.deps.log } };
    let atStart: SessionAtStart;
    try {
      atStart = await sessionAtStart(ready.session);
    } catch (error) {
      const reason = error instanceof AccessEnded ? 'signed-out' : error instanceof StoreRefused && error.error === 'not-a-member' ? 'not-a-member' : 'unavailable';
      if (reason === 'not-a-member') {
        this.deps.drafts?.drop();
        this.#retireHeld();
      }
      if (boot !== this.#boot) return;
      // The sign-out the document before this one could not get to the hub is still not ended while it is out of reach
      if (reason === 'unavailable' && left?.notEnded === true) {
        this.#left = null;
        this.#ready = ready;
        return this.#set({ at: 'not-ended', me, trying: false });
      }
      this.#set({ at: 'failed', reason });
      return;
    }
    if (boot !== this.#boot) return;
    this.#left = null;
    this.#ready = ready;
    // A sign-out still owed is made before anything is drawn, though the record could not be marked as ending
    if (atStart.kind === 'signed-in' && left?.notEnded === true) atStart = await endSession(ready.session);
    if (boot !== this.#boot) return;
    await this.#enter(atStart, left?.pushNote ?? false);
  }

  /** The sign-in from the gate: the paired passkey where the browser holds its record, any of the member's where not. */
  signIn = async (): Promise<void> => {
    const view = this.#view;
    const ready = this.#ready;
    if (view.at !== 'gate' || view.signingIn || ready === null) return;
    this.#set({ ...view, signingIn: true, refusal: null });
    const pairing = view.pairing.view();
    const paired = pairing.record !== null && !pairing.foreign ? pairing.record.passkey : null;
    try {
      await this.#enter(await signIn({ ...ready.session, certify: this.deps.certifyWith(this.deps.rpId, paired) }));
    } catch (error) {
      if (error instanceof SignInError && error.reason === 'not-listed') this.deps.drafts?.drop();
      if (this.#view.at !== 'gate') return;
      (this.deps.log ?? defaultLog)('signing in', error);
      this.#set({ ...this.#view, signingIn: false, refusal: error instanceof SignInError ? error : new SignInError('refused', messageOf(error)) });
    }
  };

  /**
   * Ends the session at the hub, asked for, and turns this browser's notifications off first, while the session still
   * stands to drop them; a drop the hub did not take never holds the sign-out up, and the gate then says notifications
   * may still arrive. The next sign-in is asked afresh.
   */
  signOut = async (): Promise<void> => {
    const view = this.#view;
    if (view.at !== 'signed-in' || view.signingOut || this.#ready === null) return;
    this.#set({ ...view, signingOut: true });
    view.copy.stop();
    this.deps.drafts?.drop();
    const retired = view.push.retire({ forgetAsk: true });
    this.#pushRetired = retired;
    const pushNote = (await retired) === 'may-arrive';
    const ended = await endSession(this.#ready.session);
    // Once the session's ending has run, confirmed or not: whatever another tab registered while it still stood is
    // retired too (its grant write fails on the raised epoch, or its grant is revoked), in the background.
    void this.#retireHeld();
    await this.#enter(ended, pushNote);
  };

  /** Tries again to end the session the hub could not be reached to end. */
  endAgain = async (): Promise<void> => {
    const view = this.#view;
    if (view.at !== 'not-ended' || view.trying || this.#ready === null) return;
    this.#set({ ...view, trying: true });
    await this.#enter(await endSession(this.#ready.session));
  };

  stop(): void {
    this.#stopped = true;
    this.#boot++;
    this.#leave();
    this.#unlisten.forEach((off) => off());
    this.#listeners.clear();
  }

  // ---- Between states ----------------------------------------------------------------------------------------------

  async #enter(atStart: SessionAtStart, pushNote = false): Promise<void> {
    const ready = this.#ready!;
    const { me } = ready;
    this.#leave();
    if (atStart.kind !== 'signed-in' && this.#drew && this.deps.leave !== undefined) {
      if (atStart.kind === 'another-identity') this.#retireHeld();
      return this.#replaceDocument({ pushNote, notEnded: atStart.kind === 'not-ended' });
    }
    switch (atStart.kind) {
      case 'signed-in': {
        // The badge is read again when the copy hears anything (FV4's G4): bound to this copy's life, and to the
        // retirement epoch this session began in once whatever retirement its start began has settled
        let badge: BadgeKeeper | null = null;
        const copy = new LiveCopy(ready.client, {
          ended: () => this.#lost('ended'),
          heard: () => badge?.read(),
          // A message's words are read once it is drawn, a closed question once it is asked for
          deferred: (kind, id) => kind === CLOSED_KIND || (kind === INBOX_KIND && inboxSort(id) === 'text'),
          first: ({ kind, record, state }) => kind === INBOX_KIND && (state !== 'answered' || record === null), // what says which messages are read
          log: this.deps.log,
        });
        badge = keepBadge({ client: ready.client, env: this.deps.push ?? NO_BADGE, grants: this.#grants, live: copy.live, before: this.#pushRetired, log: this.deps.log });
        const acts = pressing({ client: ready.client, session: atStart.session, copy });
        // Goes with the copy: when it stops, what the places keep is dropped.
        const places = new PlacesState({ copy, acts, client: ready.client, frameOrigin: ready.site.frames, drafts: this.deps.drafts?.of(pushOwnerOf(me.org.id, atStart.session.member)) }); // whose session it is, whoever Access named as this start began
        // Registered only under a session, at each start of one (D11).
        const push = new PushController({
          env: this.deps.push,
          client: ready.client,
          wanted: this.deps.pushKinds ?? [],
          owner: pushOwnerOf(me.org.id, me.member.id),
          marks: this.#marks,
          grants: this.#grants,
          before: this.#pushRetired,
          log: this.deps.log,
        });
        this.#drew = true;
        this.#set({ at: 'signed-in', me, session: atStart.session, copy, acts, places, push, signingOut: false });
        copy.start();
        void push.start();
        return;
      }
      case 'not-ended':
        (this.deps.log ?? defaultLog)('ending the session', atStart.why);
        return this.#set({ at: 'not-ended', me, trying: false });
      case 'another-identity':
        // A session of another account in front of this one: its notifications end in this browser too.
        this.#retireHeld();
        return this.#set({ at: 'another-identity', me });
      case 'signed-out': {
        const { site, hub } = ready;
        const pairing = new PairingController({ site, me, store: this.deps.devices, hub, createPasskey: this.deps.createPasskey, rpId: this.deps.rpId, log: this.deps.log });
        this.#set({ at: 'gate', me, pairing, signingIn: false, refusal: null, pushNote });
        await pairing.load();
        return;
      }
    }
  }

  /**
   * A loss met by any call: nothing of the store is shown from this moment, the copy emptied first. Only `ended` says
   * the session is gone, so only it clears the record; under any other the record is kept for the next start's
   * reconciling, once Access is back as this member.
   */
  #lost(lost: Lost): void {
    const view = this.#view;
    // Another identity in front of the session, whatever is shown (the signed-in page, or a start still loading): its
    // account's notifications end in this browser too.
    if (lost === 'not-yours' || lost === 'not-a-member') {
      if (view.at === 'signed-in') this.#pushRetired = view.push.retire();
      else this.#retireHeld();
    }
    if (view.at === 'signed-in') {
      view.copy.stop();
      view.push.stop();
    }
    if (lost === 'not-yours' || lost === 'not-a-member') this.deps.drafts?.drop();
    // A sign-out under way owns what follows: its ending's own 401 lands here first, and its retirement and its note
    // are still to come
    if (view.at === 'signed-in' && view.signingOut && lost !== 'access') return;
    if (lost === 'access') {
      if (view.at === 'signed-in') this.#set({ at: 'failed', reason: 'signed-out' });
      return this.#accessEnded();
    }
    if (view.at !== 'signed-in' || this.#ready === null) return;
    if (lost === 'not-a-member') return this.deps.leave === undefined ? this.#set({ at: 'failed', reason: 'not-a-member' }) : void this.#replaceDocument({ pushNote: false, notEnded: false });
    if (lost === 'not-yours') return void this.#enter({ kind: 'another-identity' });
    const ready = this.#ready;
    void ready.session.store
      .forget(ready.me.org.id)
      .catch((error: unknown) => (this.deps.log ?? defaultLog)('clearing the sign-in’s record', error))
      .then(() => this.#enter({ kind: 'signed-out' }));
    this.#set({ at: 'loading' });
  }

  /** Retires the subscription this browser holds, whoever made it (`retireSubscription`), in the background. */
  #retireHeld(): Promise<unknown> {
    const client = this.#client ?? new StoreClient(this.deps.transport);
    return (this.#pushRetired = retireSubscription({ env: this.deps.push, client, grants: this.#grants, marks: this.#marks, log: this.deps.log }));
  }

  /**
   * At a start, once Access's identity is known: a grant, or a registration under way, of another account's (or either
   * unreadable) is retired; where no grant names this account, what the worker shows is closed, since it cannot be
   * attributed to it. A start under the same account keeps everything.
   */
  async #retireOthers(me: Me): Promise<unknown> {
    const own = pushOwnerOf(me.org.id, me.member.id);
    try {
      const [grant, pending] = await Promise.all([this.#grants.read(), this.#grants.pending()]);
      if ((grant !== null && grant.owner !== own) || (pending !== null && pending !== own)) return this.#retireHeld();
      if (grant === null) await closeShown({ env: this.deps.push, log: this.deps.log });
      return;
    } catch (error) {
      (this.deps.log ?? defaultLog)('reading the grant', error);
    }
    return this.#retireHeld();
  }

  /** Leaves the document for a new one at the page's start once the subscription's retirement has settled (D11's order:
   * the subscription dropped and the badge cleared before anything else), nothing of the store shown meanwhile. */
  async #replaceDocument(note: LeaveNote): Promise<void> {
    this.#set({ at: 'loading' });
    await this.#pushRetired.catch(() => undefined);
    if (this.#stopped || this.#replaced) return;
    this.#replaced = true;
    this.deps.leave!(note);
  }

  #accessEnded(): void {
    if (this.#reloaded) return;
    this.#reloaded = true;
    this.deps.reload();
  }

  /** Stops what the state being left runs. */
  #leave(): void {
    const view = this.#view;
    if (view.at === 'signed-in') {
      view.copy.stop();
      view.push.stop();
    }
    if (view.at === 'gate') view.pairing.stop();
  }

  #set(view: FleetView): void {
    if (this.#stopped) return;
    this.#view = view;
    for (const listener of [...this.#listeners]) listener();
  }
}

class BootFailure extends Error {
  constructor(
    readonly reason: Failure,
    cause: unknown,
  ) {
    super(reason, { cause });
  }
}

function failureOf(error: unknown): Failure {
  if (error instanceof BootFailure) return error.reason;
  if (error instanceof HubError) return error.reason;
  return 'unavailable';
}

const messageOf = (error: unknown) => (error instanceof StoreUnreachable ? 'The hub did not answer. Try again.' : error instanceof Error ? error.message : String(error));
const defaultLog = (line: string, error?: unknown) => console.error(`fleet: ${line}`, error);
