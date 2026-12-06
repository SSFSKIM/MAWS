// The hosted store's push (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M4; the composite's section 8):
// the Registry's subscriptions registered for the store, and the one decision of which road a notification goes by.
// The Registry holds the subscriptions and the push key, so this lives beside it: StoreGate plans a Store's notices
// with it, and the older road's `notify` asks it whom to leave unsent.
//
// A subscription for the store is a row of `push_subscriptions` bound to the device of the browser's session that
// registered it, with a row in `store_push`, keyed by its endpoint, holding the kinds it reads and the passkey (its
// credential id) that session was made under; the older route (`keepPushSubscription`) rewrites a subscription's whole
// row at every app start, which is why these are a side table, and it forgets the endpoint's store row, so a
// subscription registered with Access alone reads no store notice.
//
// The one decision:
//   - a store notice of kind K goes to each member who may read its record, to their store subscriptions whose kinds
//     include K, each bound to a device the head still lists for its member (the `devices` table, as the older road
//     reads it) with the passkey that registered it: a device whose passkey was replaced keeps its id and its channel
//     keys, so the older road's rule would keep the subscription, and the browser it reaches is no longer the one that
//     proved itself (each accepted state drops such a subscription, `dropEnded`; a sign-out does not); and only while
//     that passkey's relying party is one of the store's sites now, as a session holds (a site taken away by a deploy
//     sends its subscriptions nothing, and quiets nothing on the older road, though they are kept); a private count
//     goes to the members its owner set names, a task's only to those who own the machine;
//   - a `notify` whose cause is a question or a message, from a connection that said `store-ready`, while the store is
//     on, is left unsent by the older road to an owner who has such a subscription reading that kind (the machine sends
//     that cause only for a kind it syncs to the store on that link); any other `notify` goes as before;
//   - the older road never sends to a store subscription, whose worker cannot draw its payload.
//
// The count (H5, MS14): each push carries what waits on the member it goes to, where every machine could tell it
// (`waiting`), so a planned push is split by member before it is made ready (`withWaiting`).
import { isStorePushCall, STORE_KINDS, type MemberId, type NotifyCause, type OrgState, type StorePush } from 'org-protocol';
import type { PushSubscriptionRecord } from '../protocol/identity';
import type { Result } from './registry';
import { ownersOnly } from './store-copy';
import type { StoreReport } from './store-gate';

/** How many subscriptions a member keeps, of either road: enough for a person's phones, tablets and browsers. */
export const PUSH_SUBSCRIPTIONS_MAX = 20;

/** What a push did, for the suites and the logs. */
export type Pushed = { sent: number; gone: number; failed: number };
/** A push made ready for one subscription, not sent: the subscription as it was chosen, and the push service's request
 * (encrypted to its keys), or null for one that could not be made. */
export type PreparedPush = { target: PushSubscriptionRecord; request: Request | null };
/** A store push made ready, with the kind its subscription was chosen for reading. */
export type ReadyPush = PreparedPush & { kind: string };
/** The Registry's push key at work: a push made ready for each of `targets`, and pushes made ready sent, every fetch begun
 * before `deliver` first waits. */
export type PushWire = {
  prepare: (targets: PushSubscriptionRecord[], payload: StorePush) => Promise<PreparedPush[]>;
  deliver: (prepared: readonly PreparedPush[]) => Promise<Pushed>;
};
/** A push a Store's report raises: its payload, and the subscriptions it goes to. */
export type PlannedPush = { targets: PushSubscriptionRecord[]; payload: StorePush };

/** The kinds whose lists count toward a member's `waiting` (the owner's ruling: open questions and blocking tasks). */
export const WAITING_KINDS: readonly string[] = [STORE_KINDS.task, STORE_KINDS.question];

/**
 * Each planned push split by its targets' member, each part carrying that member's `waiting` where it is told (a number
 * in `waiting`), and none where it cannot be (null, or a member `waiting` does not name): a push is made ready for one
 * payload, and a count is one member's alone.
 */
export function withWaiting(planned: readonly PlannedPush[], waiting: ReadonlyMap<MemberId, number | null>): PlannedPush[] {
  const split: PlannedPush[] = [];
  for (const { targets, payload } of planned) {
    const by = new Map<MemberId, PushSubscriptionRecord[]>();
    for (const target of targets) by.set(target.member, [...(by.get(target.member) ?? []), target]);
    for (const [member, mine] of by) {
      const count = waiting.get(member);
      split.push({ targets: mine, payload: typeof count === 'number' ? { ...payload, waiting: count } : payload });
    }
  }
  return split;
}

/** The credential id of the passkey a lookup holds for a member's device; undefined for none. */
type Passkeys = (member: MemberId, device: string) => string | undefined;

/** How many members one query of their subscriptions names. */
const READERS_CHUNK = 90;

const SCHEMA = 'CREATE TABLE IF NOT EXISTS store_push (endpoint TEXT PRIMARY KEY, kinds TEXT NOT NULL, credential TEXT NOT NULL);';

const fail = (status: number, error: string, message: string): Result<never> => ({ ok: false, status, error, message });

/** The store kind a `notify`'s cause is a notice of, where its connection said `store-ready`; null for a cause the store
 * does not carry (a live request, or none). */
function storeKindOf(cause: NotifyCause | undefined, storeReady: boolean | undefined): string | null {
  if (storeReady !== true) return null;
  return cause === 'question' ? STORE_KINDS.question : cause === 'message' ? STORE_KINDS.message : null;
}

export class StorePushes {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly wire: PushWire,
    /** Whether the store's switch is on now (env.ts's `storeConfig`). */
    private readonly on: () => boolean,
    /** The org state's head, which lists each device's passkey. */
    private readonly head: () => OrgState | undefined,
    /** The store's sites now (env.ts's `storeConfig`): a passkey of another relying party reaches no one. */
    private readonly sites: () => readonly string[],
  ) {
    this.storage.sql.exec(SCHEMA);
  }

  private get sql() {
    return this.storage.sql;
  }

  /**
   * The passkey the head lists for each member's device, read from the head once for one synchronous step (a plan, a
   * delivery's last check, a sweep); `sited`, only one whose relying party is one of the store's sites now.
   */
  private passkeys(sited: boolean): Passkeys {
    const sites = sited ? this.sites() : null;
    const held = new Map<string, string>();
    for (const member of this.head()?.members ?? []) {
      for (const device of member.devices) {
        if (device.passkey && (sites === null || sites.includes(device.passkey.rpId))) held.set(`${member.id}\n${device.id}`, device.passkey.credentialId);
      }
    }
    return (member, device) => held.get(`${member}\n${device}`);
  }

  // ---- The route (PUT, DELETE /api/store/push) --------------------------------------------------------------------

  /** Keeps a store subscription of `member`'s browser session, bound to the session's `device` (never the body's) and the
   * passkey `credential` the session was made under, reading the kinds `call` lists; the same endpoint again replaces
   * its keys and kinds. */
  keep(member: MemberId, device: string, credential: string, call: unknown): Result<{ v: 1 }> {
    if (!isStorePushCall(call)) return fail(400, 'bad-shape', 'the body is a StorePushCall: {v: 1, endpoint, keys: {p256dh, auth}, kinds: 1 to 16 store kinds}');
    const kept = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM push_subscriptions WHERE member = ? AND endpoint != ?', member, call.endpoint).one().n;
    if (kept >= PUSH_SUBSCRIPTIONS_MAX) return fail(409, 'too-many', `a member keeps at most ${PUSH_SUBSCRIPTIONS_MAX} subscriptions; drop one first`);
    this.storage.transactionSync(() => {
      this.sql.exec(
        'INSERT OR REPLACE INTO push_subscriptions (endpoint, member, p256dh, auth, created, device) VALUES (?, ?, ?, ?, ?, ?)',
        call.endpoint, member, call.keys.p256dh, call.keys.auth, new Date().toISOString(), device,
      );
      this.sql.exec('INSERT OR REPLACE INTO store_push (endpoint, kinds, credential) VALUES (?, ?, ?)', call.endpoint, JSON.stringify(call.kinds), credential);
      // A row whose subscription went another way (a device dropped with its subscriptions, a push service's 410).
      this.sql.exec('DELETE FROM store_push WHERE endpoint NOT IN (SELECT endpoint FROM push_subscriptions)');
    });
    return { ok: true, value: { v: 1 } };
  }

  /** Drops one of `member`'s store subscriptions; one that is none is answered the same. */
  drop(member: MemberId, call: unknown): Result<{ v: 1 }> {
    const b = call as { v?: unknown; endpoint?: unknown } | null;
    if (typeof b !== 'object' || b === null || Object.keys(b).length !== 2 || b.v !== 1 || typeof b.endpoint !== 'string') return fail(400, 'bad-shape', 'the body is {v: 1, endpoint}');
    const endpoint = b.endpoint;
    this.storage.transactionSync(() => {
      const dropped = this.sql.exec('DELETE FROM push_subscriptions WHERE endpoint = ? AND member = ? AND endpoint IN (SELECT endpoint FROM store_push)', endpoint, member).rowsWritten;
      if (dropped > 0) this.forget(endpoint);
    });
    return { ok: true, value: { v: 1 } };
  }

  /** The subscription at `endpoint` is the older road's now, or none: it reads no store notice. */
  forget(endpoint: string): void {
    this.sql.exec('DELETE FROM store_push WHERE endpoint = ?', endpoint);
  }

  /** Each accepted state: every store subscription whose device the head no longer lists with the passkey that
   * registered it is dropped. A site taken away drops none: its subscriptions are sent nothing while it is away. */
  dropEnded(): void {
    const passkey = this.passkeys(false);
    for (const row of this.sql.exec<{ endpoint: string; member: string; device: string; credential: string }>(
      'SELECT s.endpoint, s.member, s.device, p.credential FROM push_subscriptions s JOIN store_push p ON p.endpoint = s.endpoint',
    ).toArray()) {
      if (passkey(row.member, row.device) === row.credential) continue;
      this.sql.exec('DELETE FROM push_subscriptions WHERE endpoint = ?', row.endpoint);
      this.forget(row.endpoint);
    }
  }

  // ---- The one decision ---------------------------------------------------------------------------------------------

  /** The store subscriptions of `members` that read `kind`, each bound to a device the head lists for its member with the
   * passkey that registered it, at one of the store's sites (`passkey`, one lookup a step). */
  private readers(members: readonly MemberId[], kind: string, passkey: Passkeys): PushSubscriptionRecord[] {
    const found: PushSubscriptionRecord[] = [];
    // A query takes at most 100 bound parameters (the platform's limit).
    for (let at = 0; at < members.length; at += READERS_CHUNK) {
      const chunk = members.slice(at, at + READERS_CHUNK);
      for (const row of this.sql
        .exec<{ endpoint: string; member: string; p256dh: string; auth: string; created: string; device: string; kinds: string; credential: string }>(
          `SELECT s.endpoint, s.member, s.p256dh, s.auth, s.created, s.device, p.kinds, p.credential FROM push_subscriptions s JOIN store_push p ON p.endpoint = s.endpoint WHERE s.member IN (${chunk.map(() => '?').join(', ')}) AND EXISTS (SELECT 1 FROM devices d WHERE d.id = s.device AND d.member = s.member) ORDER BY s.created, s.endpoint`,
          ...chunk,
        )
        .toArray()) {
        if (passkey(row.member, row.device) === row.credential && (JSON.parse(row.kinds) as string[]).includes(kind)) found.push({ member: row.member, endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth }, created: row.created, device: row.device });
      }
    }
    return found;
  }

  /** Whether the older road leaves `member` unsent for a `notify` of `cause`: the store is on now, the frame came from a
   * connection that said `store-ready`, its cause is a kind the store carries, and the member has a store subscription
   * that reads that kind. A connection that outlived the switch's turning off says `store-ready` still. */
  quiets(member: MemberId, cause: NotifyCause | undefined, storeReady: boolean | undefined): boolean {
    const kind = storeKindOf(cause, storeReady);
    return kind !== null && this.on() && this.readers([member], kind, this.passkeys(true)).length > 0;
  }

  /**
   * What a Store's report announces for machine `ref` (its `name` and `owners` as the head reads them, `members` the
   * members the head lists): a push of each notice to the store subscriptions of the members who may read its record,
   * and one of each member's private count. Planned in the step that judged the head; sent after (`push`).
   */
  plan(machine: { ref: string; name: string; owners: readonly MemberId[] }, members: ReadonlySet<MemberId>, report: Pick<StoreReport, 'notices' | 'privates'>): PlannedPush[] {
    const planned: PlannedPush[] = [];
    const passkey = this.passkeys(true);
    const add = (to: readonly MemberId[], kind: string, payload: StorePush) => {
      const targets = this.readers(to.filter((m) => members.has(m)), kind, passkey);
      if (targets.length > 0) planned.push({ targets, payload });
    };
    const head = { v: 1 as const, machine: machine.ref, name: machine.name };
    for (const n of report.notices) {
      const from = n.alias === undefined ? {} : { alias: n.alias };
      add(n.whose === 'machine' ? machine.owners : n.whose, n.kind, { ...head, store: 'notice', kind: n.kind, record: n.record, notice: n.notice, line: n.line, session: n.session, ...from });
    }
    for (const p of report.privates) {
      if (ownersOnly(p.kind) && !machine.owners.includes(p.member)) continue;
      add([p.member], p.kind, { ...head, store: 'private', kind: p.kind, count: p.count });
    }
    return planned;
  }

  /** What `plan` planned, made ready to send and not sent: the caller judges again, synchronously, before `deliver`. */
  async prepare(planned: readonly PlannedPush[]): Promise<ReadyPush[]> {
    const ready = await Promise.all(planned.map(async (p) => (await this.wire.prepare(p.targets, p.payload)).map((r) => ({ ...r, kind: p.payload.kind }))));
    return ready.flat();
  }

  /**
   * Sends what `prepare` made ready, each only to a subscription that is still the one chosen (`chosen`): a browser
   * may register the endpoint again, under another member or device or with other keys, while the push is made ready,
   * moving neither the head nor the certificates. Every fetch begins before this first waits; never again, whatever came
   * of it.
   */
  async deliver(prepared: readonly ReadyPush[], report: Pick<StoreReport, 'notices' | 'privates'>): Promise<void> {
    const passkey = this.passkeys(true);
    const still = prepared.filter((p) => this.chosen(p, passkey));
    const done = await this.wire.deliver(still);
    console.log(JSON.stringify({ desk: 'registry', event: 'store-push', notices: report.notices.length, privates: report.privates.length, ...done, moved: prepared.length - still.length }));
  }

  /** Whether `p`'s subscription is still a store subscription of the same member, device and keys, reading its kind, its
   * device listed for its member with the passkey that registered it, at one of the store's sites (as `readers` chose
   * it). */
  private chosen({ target, kind }: ReadyPush, passkey: Passkeys): boolean {
    const row = this.sql
      .exec<{ kinds: string; credential: string }>(
        'SELECT p.kinds, p.credential FROM push_subscriptions s JOIN store_push p ON p.endpoint = s.endpoint WHERE s.endpoint = ? AND s.member = ? AND s.device = ? AND s.p256dh = ? AND s.auth = ? AND EXISTS (SELECT 1 FROM devices d WHERE d.id = s.device AND d.member = s.member)',
        target.endpoint, target.member, target.device ?? null, target.keys.p256dh, target.keys.auth,
      )
      .toArray()[0];
    return row !== undefined && passkey(target.member, target.device!) === row.credential && (JSON.parse(row.kinds) as string[]).includes(kind);
  }
}
