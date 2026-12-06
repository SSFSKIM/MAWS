// The Registry's part of the hosted store (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md): what only the
// Registry can decide, since it holds the org's state and the machines' certificates. Each entry is reached through a
// Registry method of the same name and takes the identity Access admitted, so a store request makes one Registry call.
//
// M1's part: which machine a credential is (`storeMachine`), and whether a machine has left the org. A machine has left
// when the head no longer lists its ref in `machines` and no certificate for it is live (`certificateViews`: a retired,
// revoked or refused one is not). `OrgRecords.refBound` is no such test: it stays true once any certificate named the
// ref. A machine that left is served nothing from the state that drops it (every store call asks), and its copy goes a
// day later: the Registry's pass (each accepted state, each stored certificate or retirement, each sweep) writes down
// each machine it has answered a store call for that it finds gone (`store_owed`) and strikes one found back, and a day
// after one was written down, judged gone once more just before the call, it calls `Store.purge()` until the Store
// takes it. A day covers a certificate's renewal gap and a removal undone by mistake; a purge cannot be undone, so a
// judgement the head or the certificates kept moving under is no judgement: that machine waits for the next pass.
//
// M2's part: who a member's request is, and what leaves for them (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md,
// M2). Two ways in: a browser's session, made at a sign-in (a challenge this gate gave, signed by the key the browser's
// passkey certified), held as the SHA-256 of its cookie's token; or the MAWS app's proof of one request, signed by its
// device's channel key. Either is good only with the member Access admitted. A session ends at its certificate's end,
// at a sign-out, past the cap, when the org's state no longer lists its device for its member with the passkey it was
// made under, and when that passkey's relying party is no longer one of the store's sites, which is judged at every
// request, at each accepted state, and before each frame of its feed. The owners of a machine are read here, from the
// state and the certificates, at the moment something leaves: for a request, and for each frame of the feed, never
// kept as a copy a new state could make stale.
//
// M3's part: a press's intake (`storeAdmitPress`), judged in the same call as its way in: the press names the caller's
// member and device, and `checkPress` holds it to the present (`arriving`). The verdict is handed to the Store, which
// answers a press it already holds whatever the verdict, and refuses a new one the verdict refused. A machine a member's
// write was admitted for (an upload, a press) is written down too (`store_written`), for the pass alone and not for the
// machines list: its Store may hold files and presses though the machine never made a store call, and is purged so.
//
// M4's part: a Store's notices are pushed (store-push.ts plans them and holds the subscriptions registered for the
// store), to the members who may read the record as the head reads them in the step that sends; and a browser's
// session registers and drops its store subscriptions (`storeKeepPush`, `storeDropPush`).
//
// H5's part (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, M1, MS14): every push carries what waits on
// the member it goes to across the machines the store served. The judgement under the head that plans the pushes also
// reads, for each of those machines, whether it has left and who owns it; after it, each machine that has not left is
// asked once (`Store.waiting`) for every member the plan sends to, and each push is split by member with its count
// (`withWaiting`). A machine that left adds nothing; one whose departure could not be judged, or whose Store throws,
// lacks the method or answers null, makes the count unknown, and a push then carries none. A member reads their own
// count by the same computation (`storeWaiting`). No tally is kept: a push is rare, and a kept one would be a second
// copy each list must keep true.
import {
  base64urlEncode,
  certificateViews,
  checkPress,
  checkStoreRequest,
  checkStoreSession,
  isPress,
  machineNameKey,
  machineOwners,
  ownerMembers,
  sha256Hex,
  STORE_CHALLENGE_BYTES,
  type Certificates,
  type Device,
  type Hex64,
  type MemberId,
  type OrgState,
  type Press,
  type PressChecked,
  type StoreChallenge,
  type StoreMachines,
  type StoreSession,
  type StoreWaiting,
} from 'org-protocol';
import { storeConfig, type Env } from '../env';
import type { AccessIdentity } from '../identity/access';
import type { OrgChain } from './org-chain';
import type { OrgRecords } from './org-records';
import { described } from './project';
import type { Principal, Result } from './registry';
import { lacksMethod } from './retry';
import { storeObjectName, type StoreAudience, type StoreCaller } from './store-copy';
import { FEED_IDENTITY_HEADER, FEED_WAY_HEADER, StoreFeeds, type FeedAttachment, type FeedAudience } from './store-feed';
import { withWaiting, type StorePushes } from './store-push';
import { DAY_MS } from './store-times';

export type { StoreAudience, StoreCaller } from './store-copy';
export { FEED_IDENTITY_HEADER, FEED_WAY_HEADER, type FeedAudience } from './store-feed';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS store_machines (ref TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS store_written (ref TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS store_owed (ref TEXT PRIMARY KEY, since INTEGER NOT NULL, due INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS store_challenges (hash TEXT PRIMARY KEY, member TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS store_sessions (
  hash TEXT PRIMARY KEY, member TEXT NOT NULL, device TEXT NOT NULL, credential TEXT NOT NULL, passkey TEXT NOT NULL,
  until INTEGER NOT NULL, created INTEGER NOT NULL);
`;

/** How a request says who it is: a browser's session (the SHA-256 of its cookie's token), or the app's proof of this
 * request, with the request's method, its path with its query, and the SHA-256 of its body. */
export type StoreWay = { session: Hex64 } | { proof: unknown; method: string; path: string; body: Hex64 | null };

/** What the Store tells the Registry once a step changed something: by audience, never the record. */
export type StoreReport = {
  changed: Array<{ kind: string; whose: FeedAudience }>;
  presses: Array<{ member: MemberId; key: string }>;
  /** `alias`: the notice's own (H5), handed on to the push and kept nowhere. */
  notices: Array<{ kind: string; record: string; notice: string; line: string; whose: StoreAudience; session: string | null; alias?: string }>;
  privates: Array<{ kind: string; member: MemberId; count: number }>;
};

/** A machine the store served, as one head reads it for a count: whether it has left (null: that could not be judged),
 * and its owners. */
type Counted = { ref: string; left: boolean | null; owners: MemberId[] };

/** How long a sign-in's challenge holds, how many a member holds at once, and how many sessions. */
const CHALLENGE_MS = 120_000;
const CHALLENGES_MAX = 8;
const SESSIONS_MAX = 32;

type SessionRow = { hash: string; member: string; device: string; credential: string; passkey: string; until: number };
const iso = (ms: number) => new Date(ms).toISOString();
/** The device the state lists for `member` under `id`. */
const listedDevice = (state: OrgState, member: string, id: string): Device | undefined => state.members.find((m) => m.id === member)?.devices.find((d) => d.id === id);
/** How soon a purge the Store did not take is asked again. */
const RETRY_MS = 60_000;
/** How many times a judgement is made again when the head or the certificates move under it. */
const ATTEMPTS = 3;
/** A judgement that reads nothing more than the caller. */
const nothing = async (): Promise<null> => null;

const fail = (status: number, error: string, message?: string, detail?: string): Result<never> => ({ ok: false, status, error, ...(message ? { message } : {}), ...(detail ? { detail } : {}) });
/** A refusal of the way in: every one names why (`detail`). */
const noSession = (message: string, detail: string) => fail(401, 'no-session', message, detail);
const BROWSER_ONLY = () => noSession('a session is a browser’s; the app proves each request', 'browser-only');
/** Why a session a request names does not hold for it. */
type SessionLost = 'ended' | 'not-yours';
const SESSION_LOST: Record<SessionLost, string> = { ended: 'the session has ended: sign in to the store again', 'not-yours': 'the session is another member’s than the one signed in' };

export class StoreGate {
  /** The passes, one after another: two at once would judge the same rows twice. */
  private passes: Promise<unknown> = Promise.resolve();

  private readonly storage: DurableObjectStorage;
  private readonly feeds: StoreFeeds;

  constructor(
    ctx: DurableObjectState,
    private readonly env: Env,
    private readonly chain: OrgChain,
    private readonly records: OrgRecords,
    private readonly resolve: (identity: AccessIdentity) => Principal | null,
    /** Called when the store serves a machine for the first time: the Registry's alarm then includes its recheck. */
    private readonly served: () => void,
    /** The subscriptions registered for the store, and the pushes a notice raises (store-push.ts). */
    private readonly pushes: StorePushes,
  ) {
    this.storage = ctx.storage;
    this.feeds = new StoreFeeds(ctx);
    this.storage.sql.exec(SCHEMA);
  }

  private get sql() {
    return this.storage.sql;
  }

  /**
   * The machine a store call's credential is: its org and its bound ref, as RL1's socket resolves one (`409 no-ref`,
   * `409 not-listed`), and `409 not-listed` too for a machine that left the org or whose credential's name neither the
   * head's entry nor a live certificate binds to that ref. A member's credential is `404 not-found`, as the Worker
   * answers a machine's path for one; no one is `403` as before. `503 hub-unavailable` where the org state, the
   * certificates or the credential's binding moved under every attempt to judge the machine.
   */
  async storeMachine(identity: AccessIdentity): Promise<Result<{ ref: string; org: string }>> {
    const before = this.machineOf(identity);
    if (!before.ok) return before;
    const { ref, name } = before.value;
    // A judgement the state kept moving under is no judgement: the call is refused as for a moment, and sent again. The
    // credential's own name must still be bound to the ref, by the head's entry or a live certificate: `boundRef` falls
    // back to the last certificate kept under a name, a retired one included, which after a rename is another
    // machine's ref.
    const gone = await this.gone(ref, name);
    if (gone === null) return fail(503, 'hub-unavailable', 'the org state moved while this machine was judged: send it again');
    // The enrollment is read again once the certificates are verified: one revoked, or a name bound elsewhere, meanwhile
    // is refused as it would have been before.
    const after = this.machineOf(identity);
    if (!after.ok) return after;
    if (after.value.ref !== ref || after.value.name !== name) return fail(503, 'hub-unavailable', 'the machine’s binding moved while it was judged: send it again');
    if (gone) return fail(409, 'not-listed', 'the org state lists this machine no more');
    if (this.sql.exec('INSERT OR IGNORE INTO store_machines (ref) VALUES (?)', ref).rowsWritten > 0) this.served();
    return { ok: true, value: { ref, org: before.value.org } };
  }

  /** The machine a credential is, and the ref a signed record binds its name to (`OrgRecords.boundRef`). */
  private machineOf(identity: AccessIdentity): Result<{ org: string; name: string; ref: string }> {
    const principal = this.resolve(identity);
    if (!principal) return fail(403, identity.kind === 'human' ? 'not-a-member' : 'not-enrolled');
    if (principal.kind !== 'machine') return fail(404, 'not-found');
    const { name } = principal.machine;
    const ref = this.records.boundRef(name);
    if (ref === null) return fail(409, this.records.machineKey(principal.machine.enrollment) ? 'not-listed' : 'no-ref', 'the store serves a machine the org state lists');
    return { ok: true, value: { org: principal.org.id, name, ref } };
  }

  /**
   * Whether the machine `ref` has left the org (or, with `name`, whether that name is no longer bound to it), judged
   * under the head and the certificates as they stand when it answers (no await follows the last look): false, or since
   * when (`departureUnder`); null where they moved under every attempt.
   */
  async gone(ref: string, name?: string): Promise<Gone | null> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const head = this.chain.head();
      if (head === null) return { since: Date.now() };
      const version = this.records.certsVersion();
      const now = Date.now();
      const left = await departureUnder(head.state, this.records.certificates(), ref, name, now, this.chain.accepted(head.state.version) ?? now);
      if (this.chain.head()?.state.version === head.state.version && this.records.certsVersion() === version) return left;
    }
    return null;
  }

  /**
   * `judge` over the head and the certificates, made again when either moved while it waited; once neither did, `then`
   * runs on its answer in the same synchronous step, so what it decides and does (a session made, a caller answered, a
   * feed installed) is decided under the head that was judged. Null for no head, undefined where they moved under every
   * attempt.
   */
  private async underHead<J, R>(judge: (state: OrgState, certificates: Certificates) => Promise<J>, then: (judged: J, state: OrgState) => R): Promise<R | null | undefined> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const head = this.chain.head();
      if (head === null) return null;
      const version = this.records.certsVersion();
      const judged = await judge(head.state, this.records.certificates());
      if (this.chain.head()?.state.version === head.state.version && this.records.certsVersion() === version) return then(judged, head.state);
    }
    return undefined;
  }

  // ---- Who is asking (M2) ----------------------------------------------------------------------------------------

  private get sites(): string[] {
    return storeConfig(this.env)?.sites ?? [];
  }

  /** The member Access admitted, or the answer for an identity that is none. */
  private member(identity: AccessIdentity): Result<{ id: MemberId; org: string }> {
    const principal = this.resolve(identity);
    if (!principal) return fail(403, identity.kind === 'human' ? 'not-a-member' : 'not-enrolled');
    if (principal.kind !== 'member') return fail(404, 'not-found');
    return { ok: true, value: { id: principal.member.id, org: principal.org.id } };
  }

  /** A sign-in's challenge: 32 random bytes the member signs within two minutes, once; a member holds at most eight,
   * the oldest dropped. */
  storeChallenge(identity: AccessIdentity): Result<StoreChallenge> {
    const member = this.member(identity);
    if (!member.ok) return member;
    const now = Date.now();
    const challenge = base64urlEncode(crypto.getRandomValues(new Uint8Array(STORE_CHALLENGE_BYTES)));
    this.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM store_challenges WHERE expires <= ?', now);
      this.sql.exec('INSERT INTO store_challenges (hash, member, expires) VALUES (?, ?, ?)', sha256Hex(challenge), member.value.id, now + CHALLENGE_MS);
      this.sql.exec(
        'DELETE FROM store_challenges WHERE member = ? AND hash NOT IN (SELECT hash FROM store_challenges WHERE member = ? ORDER BY expires DESC LIMIT ?)',
        member.value.id, member.value.id, CHALLENGES_MAX,
      );
    });
    return { ok: true, value: { v: 1, challenge, expires: iso(now + CHALLENGE_MS) } };
  }

  /**
   * A sign-in (`checkStoreSession` under the head), for the member Access admitted, whose request's `Origin` header is
   * its claim's origin, over a challenge this gate gave that member, which it then forgets. Answers the session and its
   * token, of which only the SHA-256 is kept, with the device and the passkey that made the certificate, until the
   * certificate's end. A member holds at most 32 sessions, the oldest ended. Every refusal is `401 no-session`, its
   * reason in `detail`. The session is made in the step that found the head unmoved.
   */
  async storeSignIn(identity: AccessIdentity, call: unknown, origin: string | null): Promise<Result<{ session: StoreSession; token: string }>> {
    const early = this.member(identity);
    if (!early.ok) return early;
    const signed = await this.underHead(
      (state) => checkStoreSession(call, { state, sites: this.sites, now: Date.now() }),
      (checked): Result<{ session: StoreSession; token: string }> => {
        const member = this.member(identity);
        if (!member.ok) return member;
        if (!checked.ok) return noSession('the sign-in is not proven', checked.code);
        const { claim } = call as { claim: { member: string; origin: string; challenge: string } };
        if (claim.member !== member.value.id) return noSession('the sign-in is another member’s than the one signed in', 'not-yours');
        if (origin !== claim.origin) return noSession('the request’s Origin is not the one the sign-in was signed for', 'origin');
        const now = Date.now();
        const used = this.sql.exec('DELETE FROM store_challenges WHERE hash = ? AND member = ? AND expires > ?', sha256Hex(claim.challenge), member.value.id, now).rowsWritten;
        if (used === 0) return noSession('the challenge is not one this hub gave, or was used, or ran out', 'challenge');
        const token = base64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
        const until = Date.parse(checked.until);
        const passkey = checked.device.passkey!;
        const ended = this.storage.transactionSync(() => {
          this.sql.exec(
            'INSERT INTO store_sessions (hash, member, device, credential, passkey, until, created) VALUES (?, ?, ?, ?, ?, ?, ?)',
            sha256Hex(token), member.value.id, checked.device.id, passkey.credentialId, passkey.publicKey, until, now,
          );
          const over = this.sql
            .exec<{ hash: string }>('SELECT hash FROM store_sessions WHERE member = ? ORDER BY created DESC, rowid DESC LIMIT -1 OFFSET ?', member.value.id, SESSIONS_MAX)
            .toArray()
            .map((r) => r.hash);
          for (const hash of over) this.sql.exec('DELETE FROM store_sessions WHERE hash = ?', hash);
          return over;
        });
        for (const hash of ended) this.feeds.close((a) => a.session === hash, 'session-ended');
        return { ok: true, value: { session: { v: 1, member: member.value.id, device: checked.device.id, until: iso(until) }, token } };
      },
    );
    if (signed === null) return noSession('the org has no state yet', 'not-listed');
    if (signed === undefined) return fail(503, 'hub-unavailable', 'the org state moved while the sign-in was checked: send it again');
    return signed;
  }

  /** A session's row while it holds for `member` under `state` at `now`, or why it does not; one that ended is deleted
   * and its feeds closed. */
  private sessionHeld(hash: string, member: string, state: OrgState | undefined, now: number): SessionRow | SessionLost {
    const row = this.sql.exec<SessionRow>('SELECT hash, member, device, credential, passkey, until FROM store_sessions WHERE hash = ?', hash).toArray()[0];
    if (!row) return 'ended';
    if (row.member !== member) return 'not-yours';
    if (this.sessionLasts(row, state, now)) return row;
    this.endSession(hash);
    return 'ended';
  }

  /** Whether a session still holds: before its end, its device listed for its member with the passkey it was made under,
   * and that passkey's relying party still one of the store's sites (a deploy can take a site away). */
  private sessionLasts(row: SessionRow, state: OrgState | undefined, now: number): boolean {
    if (row.until <= now || state === undefined) return false;
    const passkey = listedDevice(state, row.member, row.device)?.passkey;
    return passkey !== undefined && passkey.credentialId === row.credential && passkey.publicKey === row.passkey && this.sites.includes(passkey.rpId);
  }

  private endSession(hash: string): void {
    this.sql.exec('DELETE FROM store_sessions WHERE hash = ?', hash);
    this.feeds.close((a) => a.session === hash, 'session-ended');
  }

  /** Each accepted state: every session it ends is ended, every feed whose device it no longer lists is closed, and every
   * store subscription whose passkey it no longer lists is dropped. */
  stateMoved(): void {
    const state = this.chain.head()?.state;
    const now = Date.now();
    for (const row of this.sql.exec<SessionRow>('SELECT hash, member, device, credential, passkey, until FROM store_sessions').toArray()) {
      if (!this.sessionLasts(row, state, now)) this.endSession(row.hash);
    }
    this.feeds.close((a) => a.channel !== undefined && !this.deviceLasts(a, state), 'device-ended');
    this.pushes.dropEnded();
  }

  /** Whether the app's device a feed was opened by is still listed for its member with the channel key that proved it. */
  private deviceLasts(a: FeedAttachment, state: OrgState | undefined): boolean {
    return state !== undefined && listedDevice(state, a.member, a.device)?.channelPub === a.channel;
  }

  /** Whether what admitted a feed socket still holds under `state` at `now`: the one judgement before every frame. */
  private feedHolds(a: FeedAttachment, state: OrgState | undefined, now: number): boolean {
    return a.session !== undefined ? typeof this.sessionHeld(a.session, a.member, state, now) !== 'string' : this.deviceLasts(a, state);
  }

  /**
   * Who a member's request is, by its way in, and whether they own `ref` (null: a route that names no machine); then
   * `then` with them, in the step that found the head unmoved, so nothing it answers or does outlives what admitted it.
   * The way in: a session that holds for the member Access admitted, or a proof `checkStoreRequest` takes whose member
   * is that member; else `401 no-session`, its reason in `detail`. A machine that left the org, or never was in it, is
   * `404 not-found`. The proof, the machine's standing, its owners and `more` are read under that one head.
   */
  private async ask<M, T>(
    identity: AccessIdentity,
    way: StoreWay,
    ref: string | null,
    more: (state: OrgState, certificates: Certificates) => Promise<M>,
    /** `admitted`: the app's device's channel key that proved the request, or the passkey a browser's session was made
     * under. */
    then: (caller: StoreCaller, more: M, admitted: { channel: string } | { credential: string }) => Result<T>,
  ): Promise<Result<T>> {
    const early = this.member(identity);
    if (!early.ok) return early;
    const answered = await this.underHead(
      async (state, certificates) => {
        const proof = 'proof' in way ? await checkStoreRequest(way.proof, { state, now: Date.now(), method: way.method, path: way.path, body: way.body }) : null;
        const left = ref !== null && (await leftUnder(state, certificates, ref));
        const owners = ref === null || left ? [] : ownerMembers(state, (await machineOwners(state, ref, certificates, new Date())) ?? []);
        return { proof, left, owners, more: await more(state, certificates) };
      },
      (judged, state): Result<T> => {
        const member = this.member(identity);
        if (!member.ok) return member;
        const you = member.value.id;
        let device: string;
        let admitted: { channel: string } | { credential: string };
        if ('session' in way) {
          const row = this.sessionHeld(way.session, you, state, Date.now());
          if (typeof row === 'string') return noSession(SESSION_LOST[row], row);
          device = row.device;
          admitted = { credential: row.credential };
        } else {
          const proof = judged.proof!;
          if (!proof.ok) return noSession('the request’s proof is not taken', proof.code);
          if ((way.proof as { member: string }).member !== you) return noSession('the request is proven for another member than the one signed in', 'not-yours');
          device = proof.device.id;
          admitted = { channel: proof.device.channelPub };
        }
        if (judged.left) return fail(404, 'not-found');
        return then({ member: you, device, owns: judged.owners.includes(you) }, judged.more, admitted);
      },
    );
    if (answered === null) return noSession('the org has no state yet', 'not-listed');
    if (answered === undefined) return fail(503, 'hub-unavailable', 'the org state moved while the request was judged: send it again');
    return answered;
  }

  /** Who a member's store request is, and whether they own `ref` (`ask`). A request that `writes` to the machine's Store
   * (an upload) has the machine written down for the pass (`wrote`), in the step that admits it. */
  storeCaller(identity: AccessIdentity, way: StoreWay, ref: string | null, writes = false): Promise<Result<StoreCaller>> {
    return this.ask(identity, way, ref, nothing, (caller) => {
      if (writes && ref !== null) this.wrote(ref);
      return { ok: true, value: caller };
    });
  }

  /** A member's write to `ref`'s Store is admitted: the pass judges the machine from now, though it made no store call. */
  private wrote(ref: string): void {
    if (this.sql.exec('INSERT OR IGNORE INTO store_written (ref) VALUES (?)', ref).rowsWritten > 0) this.served();
  }

  /** The clock an arriving press is held to the present by (the suites' Registry moves it). */
  pressClock(): number {
    return Date.now();
  }

  /**
   * A member's press for the machine `ref`, in the call that judges its way in (`ask`): `400 bad-shape` for one out of
   * shape, `403 not-yours` for one that names another member or device than the caller's, and otherwise the caller, the
   * press and `checkPress`'s verdict under the same head, holding it to the present (`arriving`), which the Store acts
   * on and this does not: a press the Store already holds is answered as it first was whatever the verdict.
   */
  storeAdmitPress(identity: AccessIdentity, way: StoreWay, ref: string, press: unknown): Promise<Result<{ caller: StoreCaller; press: Press; verdict: PressChecked }>> {
    return this.ask(
      identity,
      way,
      ref,
      (state) => checkPress(press, { state, machine: ref, sites: this.sites, now: this.pressClock(), arriving: true }),
      (caller, verdict) => {
        if (!isPress(press)) return fail(400, 'bad-shape', 'the body is a StorePressCall');
        if (press.member !== caller.member || press.device !== caller.device) return fail(403, 'not-yours', 'the press names another member or device than the one asking');
        this.wrote(ref);
        return { ok: true, value: { caller, press, verdict } };
      },
    );
  }

  /** The session a request's way names, for its member: the browser's own (an app's proof names none). */
  async storeSession(identity: AccessIdentity, way: StoreWay): Promise<Result<StoreSession>> {
    if (!('session' in way)) return BROWSER_ONLY();
    return this.ask(identity, way, null, nothing, () => {
      const row = this.sql.exec<SessionRow>('SELECT hash, member, device, credential, passkey, until FROM store_sessions WHERE hash = ?', way.session).one();
      return { ok: true, value: { v: 1, member: row.member, device: row.device, until: iso(row.until) } };
    });
  }

  /** Ends the request's session, and closes its feeds. */
  storeSignOut(identity: AccessIdentity, way: StoreWay): Result<{ v: 1 }> {
    if (!('session' in way)) return BROWSER_ONLY();
    const member = this.member(identity);
    if (!member.ok) return member;
    const row = this.sessionHeld(way.session, member.value.id, this.chain.head()?.state, Date.now());
    if (typeof row === 'string') return noSession(SESSION_LOST[row], row);
    this.endSession(way.session);
    return { ok: true, value: { v: 1 } };
  }

  /** A store subscription for the request's browser session (`StorePushes.keep`), bound to the session's device and the
   * passkey it was made under: a session's alone, as the app's proof names no browser that a service worker could draw a
   * notice in. */
  async storeKeepPush(identity: AccessIdentity, way: StoreWay, call: unknown): Promise<Result<{ v: 1 }>> {
    if (!('session' in way)) return BROWSER_ONLY();
    return this.ask(identity, way, null, nothing, (caller, _more, admitted) => ('credential' in admitted ? this.pushes.keep(caller.member, caller.device, admitted.credential, call) : BROWSER_ONLY()));
  }

  /** Drops one of the session's member's store subscriptions (`StorePushes.drop`). */
  async storeDropPush(identity: AccessIdentity, way: StoreWay, call: unknown): Promise<Result<{ v: 1 }>> {
    if (!('session' in way)) return BROWSER_ONLY();
    return this.ask(identity, way, null, nothing, (caller) => this.pushes.drop(caller.member, call));
  }

  /** Every machine the head lists or a live certificate names, with its name, and whether the store has answered it a
   * store call: what `/api/machines` already shows every member. Read under the head the caller is judged under. */
  storeMachines(identity: AccessIdentity, way: StoreWay): Promise<Result<StoreMachines>> {
    return this.ask(
      identity,
      way,
      null,
      async (state, certificates) => {
        const named = new Map(state.machines.map((m) => [m.ref, m.name]));
        for (const view of await certificateViews(state, certificates, new Date())) if (view.state === 'live' && !named.has(view.ref)) named.set(view.ref, view.name);
        return named;
      },
      (_caller, named) => {
        const served = new Set(this.sql.exec<{ ref: string }>('SELECT ref FROM store_machines').toArray().map((r) => r.ref));
        const machines = [...named].map(([ref, name]) => ({ ref, name, store: served.has(ref) })).sort((a, b) => (a.name < b.name ? -1 : 1));
        return { ok: true, value: { v: 1, machines } };
      },
    );
  }

  /**
   * What waits on the caller across their machines (H5): the number a push to them would carry now, or null where a
   * push would carry none. The caller's alone; under the same two ways in as every member route. The machines are asked
   * after the step that admitted the caller, so the answer is given only from a step that finds the head, the
   * certificates and a browser's session where that step judged them, as a push's delivery is: where any moved, or a
   * session ended, while the machines answered, the request is judged again from the top (`ask`), and a judgement the
   * state kept moving under is answered as `ask` answers one.
   */
  async storeWaiting(identity: AccessIdentity, way: StoreWay): Promise<Result<StoreWaiting>> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const asked = await this.ask(
        identity,
        way,
        null,
        async (state, certificates) => ({ org: state.org, version: state.version, machines: await this.countedUnder(state, certificates) }),
        (caller, under) => ({ ok: true, value: { member: caller.member, certs: this.records.certsVersion(), ...under } }),
      );
      if (!asked.ok) return asked;
      const { member, org, version, certs, machines } = asked.value;
      const waiting = (await this.waitingOf(org, [member], machines)).get(member) ?? null;
      // What may leave is judged where it leaves: no await between this look and the answer.
      const head = this.chain.head()?.state;
      if (head?.version !== version || this.records.certsVersion() !== certs) continue;
      if ('session' in way) {
        const row = this.sessionHeld(way.session, member, head, Date.now());
        if (typeof row === 'string') return noSession(SESSION_LOST[row], row);
      }
      return { ok: true, value: { v: 1, waiting } };
    }
    return fail(503, 'hub-unavailable', 'the org state moved while the request was judged: send it again');
  }

  // ---- The count (H5) --------------------------------------------------------------------------------------------

  /** Each machine the store served, as `state` and `certificates` read it (`Counted`). */
  private async countedUnder(state: OrgState, certificates: Certificates): Promise<Counted[]> {
    const refs = this.sql.exec<{ ref: string }>('SELECT ref FROM store_machines').toArray().map((r) => r.ref);
    return Promise.all(
      refs.map(async (ref): Promise<Counted> => {
        try {
          if (await leftUnder(state, certificates, ref)) return { ref, left: true, owners: [] };
          return { ref, left: false, owners: ownerMembers(state, (await machineOwners(state, ref, certificates, new Date())) ?? []) };
        } catch (error) {
          console.log(JSON.stringify({ desk: 'registry', event: 'store-waiting-unjudged', ref, error: described(error) }));
          return { ref, left: null, owners: [] };
        }
      }),
    );
  }

  /**
   * What waits on each of `members` across `machines`: the sum of what each machine that has not left answers for them
   * (`Store.waiting`), or null for a member any machine could not tell it for (a departure not judged, a Store that
   * throws, lacks the method, or answers null).
   */
  private async waitingOf(org: string, members: readonly MemberId[], machines: readonly Counted[]): Promise<Map<MemberId, number | null>> {
    const sums = new Map<MemberId, number | null>(members.map((m) => [m, 0]));
    if (members.length === 0) return sums;
    const answers = await Promise.all(
      machines.map(async (m): Promise<Array<number | null> | 'left' | null> => {
        if (m.left === true) return 'left';
        if (m.left === null) return null;
        try {
          return await this.env.STORE.get(this.env.STORE.idFromName(storeObjectName(org, m.ref))).waiting(members.map((member) => ({ member, owns: m.owners.includes(member) })));
        } catch (error) {
          console.log(JSON.stringify({ desk: 'registry', event: 'store-waiting-failed', ref: m.ref, error: lacksMethod(error, 'waiting') ? 'hub-updating' : described(error) }));
          return null;
        }
      }),
    );
    for (const answer of answers) {
      if (answer === 'left') continue;
      members.forEach((member, i) => {
        const sum = sums.get(member);
        const n = answer?.[i];
        // A sum past what a push can carry (`isStoreCount`) cannot be told either.
        sums.set(member, sum === null || sum === undefined || typeof n !== 'number' || !Number.isSafeInteger(sum + n) ? null : sum + n);
      });
    }
    return sums;
  }

  // ---- The feed (store-feed.ts) ----------------------------------------------------------------------------------

  /**
   * A feed's upgrade, as the Worker hands it on (`FEED_IDENTITY_HEADER`, `FEED_WAY_HEADER`): judged as any request,
   * and accepted with what admitted it in the step that judged it, then sent nothing until something changes.
   */
  async feed(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return Response.json({ error: 'bad-shape', message: 'the feed is a WebSocket' }, { status: 426 });
    const identity = JSON.parse(request.headers.get(FEED_IDENTITY_HEADER) ?? 'null') as AccessIdentity;
    const way = JSON.parse(request.headers.get(FEED_WAY_HEADER) ?? 'null') as StoreWay;
    const accepted = await this.ask(identity, way, null, nothing, ({ member, device }, _more, admitted) => ({
      ok: true,
      value: this.feeds.accept({ store: true, member, device, ...('session' in way ? { session: way.session } : (admitted as { channel: string })) }),
    }));
    if (accepted.ok) return accepted.value;
    return Response.json({ error: accepted.error, ...(accepted.message ? { message: accepted.message } : {}), ...(accepted.detail ? { detail: accepted.detail } : {}) }, { status: accepted.status });
  }

  /** A feed socket's text (`StoreFeeds.message`), judged as a frame is. */
  feedMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    const state = this.chain.head()?.state;
    const now = Date.now();
    this.feeds.message(socket, message, (a) => this.feedHolds(a, state, now));
  }

  /** Whether `socket` is a feed's. */
  isFeed(socket: WebSocket): boolean {
    return this.feeds.is(socket);
  }

  /**
   * What a Store's step changed, by audience, and the presses it moved, for their members (`StoreFeeds.changed`), and
   * the notices it announces, each pushed (`StorePushes.plan`): all with the machine's name and owners as the head reads
   * them in the step that judges. A push is made ready after that step (the push key, the encryption), and is sent only
   * from a step that finds the head and the certificates where they were judged, so a state or a certificate accepted
   * meanwhile, which may drop an owner or a device, has the pushes judged again; and only to a subscription still the
   * one chosen (`StorePushes.deliver`). A machine that left the org, or a
   * judgement the state kept moving under, sends and pushes nothing, and a feed socket that no longer holds is closed
   * either way. Never retried: a frame is a hint, and a notice is pushed at most once.
   */
  async storeChanged(ref: string, report: StoreReport): Promise<void> {
    const feeding = this.feeds.any() && (report.changed.length > 0 || report.presses.length > 0);
    const pushing = report.notices.length > 0 || report.privates.length > 0;
    if (!feeding && !pushing) return;
    // The head is read once a fan-out: the one the judgement found unmoved, or as it stands for a fan-out that sends nothing.
    const holdsUnder = (state: OrgState | undefined) => {
      const now = Date.now();
      return (a: FeedAttachment) => this.feedHolds(a, state, now);
    };
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const feeds = feeding && attempt === 0;
      const judged = await this.underHead(
        async (state, certificates) => {
          const name = await nameUnder(state, certificates, ref);
          const machine = name === null ? null : { name, owners: ownerMembers(state, (await machineOwners(state, ref, certificates, new Date())) ?? []) };
          return { machine, counted: machine === null || !pushing ? [] : await this.countedUnder(state, certificates) };
        },
        ({ machine, counted }, state) => {
          if (feeds) this.feeds.changed(ref, report, machine?.owners ?? null, holdsUnder(state));
          const planned = machine === null || !pushing ? [] : this.pushes.plan({ ref, ...machine }, new Set(state.members.map((m) => m.id)), report);
          return { planned, counted, org: state.org, version: state.version, certs: this.records.certsVersion() };
        },
      );
      if (judged === null || judged === undefined) {
        if (feeds) this.feeds.changed(ref, report, null, holdsUnder(this.chain.head()?.state));
        break;
      }
      if (!pushing) return;
      // The count rides each push, one member's to each part; the last look below guards it as it guards the plan.
      const to = [...new Set(judged.planned.flatMap((p) => p.targets.map((t) => t.member)))];
      const waiting = await this.waitingOf(judged.org, to, judged.counted);
      const prepared = await this.pushes.prepare(withWaiting(judged.planned, waiting));
      // What may leave is judged where it leaves: no await between this look and the fetches `deliver` begins.
      if (this.chain.head()?.state.version === judged.version && this.records.certsVersion() === judged.certs) return this.pushes.deliver(prepared, report);
    }
    if (pushing) console.log(JSON.stringify({ desk: 'registry', event: 'store-push-unjudged', notices: report.notices.length, privates: report.privates.length }));
  }

  /** The pass over the machines the store has served (see the header), after any pass already running. */
  pass(org: string): Promise<void> {
    const run = this.passes.then(() => this.passOnce(org));
    this.passes = run.catch(() => {});
    return run;
  }

  private async passOnce(org: string): Promise<void> {
    const refs = this.sql.exec<{ ref: string }>('SELECT ref FROM store_machines UNION SELECT ref FROM store_written').toArray().map((r) => r.ref);
    if (refs.length === 0) return;
    const judged = new Map<string, Gone | null>();
    for (const ref of refs) judged.set(ref, await this.gone(ref));
    const now = Date.now();
    this.storage.transactionSync(() => {
      for (const [ref, gone] of judged) {
        // The day is counted from the departure, which a certificate's end dates before the pass that meets it.
        if (gone) this.sql.exec('INSERT OR IGNORE INTO store_owed (ref, since, due) VALUES (?, ?, ?)', ref, gone.since, gone.since + DAY_MS);
        else if (gone === false) this.sql.exec('DELETE FROM store_owed WHERE ref = ?', ref);
      }
    });
    const due = this.sql.exec<{ ref: string }>('SELECT ref FROM store_owed WHERE due <= ?', now).toArray().map((r) => r.ref);
    for (const ref of due) {
      // Judged again just before the call: a purge an earlier call held may have let the machine come back meanwhile.
      const gone = await this.gone(ref);
      if (gone === false) this.sql.exec('DELETE FROM store_owed WHERE ref = ?', ref);
      if (gone === null) this.sql.exec('UPDATE store_owed SET due = ? WHERE ref = ?', Date.now() + RETRY_MS, ref);
      if (!gone) continue;
      try {
        await this.env.STORE.get(this.env.STORE.idFromName(storeObjectName(org, ref))).purge();
      } catch (error) {
        console.log(JSON.stringify({ desk: 'registry', event: 'store-purge-failed', error: described(error) }));
        this.sql.exec('UPDATE store_owed SET due = ? WHERE ref = ?', Date.now() + RETRY_MS, ref);
        continue;
      }
      this.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM store_owed WHERE ref = ?', ref);
        this.sql.exec('DELETE FROM store_machines WHERE ref = ?', ref);
        this.sql.exec('DELETE FROM store_written WHERE ref = ?', ref);
      });
      console.log(JSON.stringify({ desk: 'registry', event: 'store-purge', ref }));
    }
  }

  /**
   * When the next pass is due: an owed purge's time, and a day from now while the store serves any machine, since a
   * certificate that ends by its date is announced by nothing (no state, no retirement); null for neither.
   */
  nextDue(now: number): number | null {
    const owed = this.sql.exec<{ due: number | null }>('SELECT MIN(due) AS due FROM store_owed').one().due;
    const serving = this.sql.exec('SELECT 1 FROM store_machines UNION ALL SELECT 1 FROM store_written LIMIT 1').toArray().length > 0;
    const recheck = serving ? now + DAY_MS : null;
    return owed === null ? recheck : recheck === null ? owed : Math.min(owed, recheck);
  }
}

/** The machine `ref`'s name under `state`: as the state lists it, else as a live certificate names it (`certificateViews`:
 * a retired, revoked or refused one does not); null for a machine that has left the org. */
async function nameUnder(state: OrgState, certificates: Certificates, ref: string): Promise<string | null> {
  const listed = state.machines.find((m) => m.ref === ref);
  if (listed) return listed.name;
  return (await certificateViews(state, certificates, new Date())).find((v) => v.ref === ref && v.state === 'live')?.name ?? null;
}

/** Whether the machine `ref` has left the org under `state`: the state lists it no more and no certificate for it is
 * live. */
async function leftUnder(state: OrgState, certificates: Certificates, ref: string): Promise<boolean> {
  return (await nameUnder(state, certificates, ref)) === null;
}

/** A machine judged gone, and since when its one day before a purge is counted. */
type Gone = false | { since: number };

/**
 * Whether the machine `ref` has left the org under `state` at `now` (with `name`: whether neither the head's entry of
 * that name nor a live certificate of it binds it to `ref`), and if so since when. A machine gone by its certificates'
 * dates alone left when the last of them ran out (its delegation's `expires`) or when the head that lists it no more
 * was accepted (`accepted`), whichever is later: an end the pass meets up to a day late is still counted from there. A
 * certificate that ended any other way (a retirement, a revocation, a refusal) left at a moment no record dates, so the
 * moment it is judged is taken.
 */
async function departureUnder(state: OrgState, certificates: Certificates, ref: string, name: string | undefined, now: number, accepted: number): Promise<Gone> {
  const named = (n: string) => name === undefined || machineNameKey(n) === machineNameKey(name);
  if (state.machines.some((m) => m.ref === ref && named(m.name))) return false;
  const views = (await certificateViews(state, certificates, new Date(now))).filter((v) => v.ref === ref);
  if (views.some((v) => v.state === 'live' && named(v.name))) return false;
  const ends: number[] = [accepted];
  for (const v of views) {
    if (v.state === 'live') continue;
    const expires = typeof v.state === 'object' && v.state.refused === 'expired' ? state.delegations.find((d) => d.id === v.delegation)?.expires : undefined;
    if (expires === undefined) return { since: now };
    ends.push(Date.parse(expires));
  }
  return { since: Math.min(now, Math.max(...ends)) };
}
