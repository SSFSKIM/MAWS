// What this Mac may keep of other machines' sessions, and what takes it away (RW6; 2026-12-28-rw6-wait-report.md, "What is
// kept, and what takes it away"): the encrypted store (./sealed-store.ts) under the one rule of who may have something
// kept. A session's machine says whose it is, with a mark that moves with every change of that (../sessions/stated.ts);
// something is kept only while the machine says "yours alone" under the mark it was kept under, and the person, this Mac
// and the machine are the ones they were (./binding.ts).
//
// - A machine that is away says nothing, which changes nothing: what it said last in this run stands, and what is on the
//   disk of an earlier run stays until it says something. Where it says it can't tell (null), nothing new is kept.
// - Until it has said anything in this run, the copy of the conversation an earlier run kept speaks for it, to one end: a
//   message the person has wait may be kept under the copy's mark (`left`). The machine judges the mark before it goes.
// - Of the sessions something is kept of, their machine is asked whenever a channel to it comes up, and every ASK_EVERY_MS
//   while it stands, whether or not one is open in a window. `heard` says whether it answered on this channel: what goes
//   by itself waits for that.
import type { MachineRef } from '@shared/machine/ref';
import { STATED_CALL, StatedAnswerSchema, StatedCallSchema, WAITED_SENDS_CAPABILITY } from '@shared/sessions/waited';
import type { RemoteLink } from '../machines/remote/link';
import { ownerOf } from '../machines/remote/owner';
import type { OrgSession } from '../org/session';
import type { Standing } from '@shared/sessions/stated';
import type { StatedSessions } from '../sessions/stated';
import { boundAt, boundTo, certifiedKeys, ofPerson, whose, type Account, type Bound } from './binding';
import { createKeptStore, type Keychain, type KeptAddress, type KeptHeader, type KeptStore, type KeptUnder, type Stands } from './sealed-store';

export type { KeptAddress, KeptHeader, KeptUnder, KeptValue } from './sealed-store';

/** The kind of a conversation's copy (../sessions/saved.ts). */
export const COPY = 'copy';
const ASK_EVERY_MS = 15 * 60_000;
/** Between questions a machine didn't answer. */
const ASK_AGAIN_MS = [1_000, 5_000, 15_000, 60_000] as const;
const ASK_MOST = 50;

export type SessionAt = { machine: MachineRef; session: string; lane: 'A' | 'B' };
/** Only these labels, never the binding or address, may go to the log. */
type Unbound = 'account-unread' | 'signed-out' | 'machine-keys-unread' | 'machine-absent' | 'barred';
type NotKept = Unbound | 'standing-unbound' | 'standing-unknown' | 'not-exclusive' | 'missing-mark';
type NotWaiting = NotKept | 'no-wait-support' | 'inventory-pending' | 'no-copy' | 'copy-binding' | 'copy-superseded';

export interface Kept {
  readonly store: KeptStore;
  /** What something of the session is kept under now; null: nothing may be. The Keychain is another question (`store.usable`). */
  under(machine: MachineRef, session: string): KeptUnder | null;
  /** A message may wait under the machine's last word, or a matching copy where it gave none. */
  forWait(machine: MachineRef, session: string): (KeptUnder & { lane: 'A' | 'B' }) | NotWaiting;
  /** Whether what was kept under `under` may still be there: `unknown`, its machine hasn't said in this run, or can't tell. */
  stands(at: Pick<KeptAddress, 'machine' | 'session'> & KeptUnder): Stands;
  /** Whether what was kept under `binding` is of who is signed in here, whatever became of its machine; null while that isn't known. */
  mine(binding: string): boolean | null;
  /** The binding of who is here and of the machine as the org has it, as it stands (binding.ts); told of moves by `onChange`. */
  bound(machine: MachineRef): Bound;
  /** The same at the call, for what the machine says now, whether or not the account was read yet. */
  boundAt(machine: MachineRef): ReturnType<typeof boundAt>;
  /** Asks about the session on each channel from now on, beside those something is kept of; the returned function ends it. */
  follow(at: SessionAt): () => void;
  /** Whether its machine has answered on the channel there is now. */
  heard(at: SessionAt): boolean;
  /** Told when any answer above may have changed. */
  onChange(listener: () => void): () => void;
  /** Told of each thing deleted under the rule, or because nobody can open it. */
  onLost(listener: (header: KeptHeader) => void): () => void;
  /** Told when all of it went: another person, another Mac's enrollment, or nobody signed in. */
  onCleared(listener: () => void): () => void;
  stop(): void;
}

export interface KeptDeps {
  dir: string;
  ensure(): Promise<boolean>;
  keychain: Keychain;
  session: Pick<OrgSession, 'current' | 'onChanged'>;
  account(): Account;
  /** The org's session has read what it holds. */
  loaded: Promise<unknown>;
  /** The account's standing moved with no change of the session (the hub's word). */
  onAccount?(listener: () => void): () => void;
  stated: Pick<StatedSessions, 'last' | 'answered' | 'onSaid'>;
  remote(machine: MachineRef): RemoteLink | null;
  onRemote(listener: () => void): () => void;
  now(): number;
  log(line: string): void;
  /** The tests' seam. */
  store?: typeof createKeptStore;
}

const told = <A extends unknown[]>(): { all: Set<(...args: A) => void>; on(listener: (...args: A) => void): () => void; tell(...args: A): void } => {
  const all = new Set<(...args: A) => void>();
  return { all, on: (listener) => (all.add(listener), () => void all.delete(listener)), tell: (...args) => [...all].forEach((listener) => listener(...args)) };
};

/** A machine's channels, and what was asked on the one there is. */
type Followed = { link: RemoteLink; heard: Set<string>; asking: boolean; again: boolean; tries: number; timer: ReturnType<typeof setTimeout> | null; off(): void };

export function createKept(deps: KeptDeps): Kept {
  const { stated, remote, log } = deps;
  const changes = told<[]>();
  const losses = told<[KeptHeader]>();
  const clears = told<[]>();
  const followed = new Map<MachineRef, Followed>();
  const wanted = new Map<object, SessionAt>(); // `follow`
  const said = new Map<string, number>(); // by machine and session: each statement or loss of access supersedes older evidence
  let loaded = false;
  let inventoried = false;
  let stopped = false;
  let held: string | null = null; // whose what is kept is, once known
  const account = (): Account => (loaded ? deps.account() : 'unread');
  const certified = certifiedKeys({ session: deps.session, now: deps.now, changed: () => look() });
  const binding = { session: deps.session, account, certified };
  /** By machine and session: the binding under which the machine last said something of it (`boundAt`). Under another, nothing it said counts. */
  const saidUnder = new Map<string, string>();
  /** By machine and session: the last that was not "can't tell", and the binding it was said under: a "no" stands though it can't tell since. */
  const definite = new Map<string, { nth: number; bound: string; standing: Standing }>();

  // Even with no files to follow, a statement can back a later wait. A read grant after a revocation does
  // not renew an earlier ownership statement, including one whose binding or endpoint answer is still out.
  const access = new Map<MachineRef, { link: RemoteLink; off(): void } | null>();
  function watchAccess(machine: MachineRef): void {
    const held = access.get(machine);
    const link = remote(machine);
    if (link === held?.link || stopped) return;
    held?.off();
    if (link === null) {
      access.set(machine, null); // keep listening for its next link
      return;
    }
    const owner = ownerOf(link);
    const off = owner.onBarred((session, closed) => {
      if (closed) {
        const prefix = `${machine} `;
        // A terminal can have two names; ask the owner, which knows both.
        if (!said.has(prefix + session)) said.set(prefix + session, 0);
        for (const name of said.keys()) {
          if (!name.startsWith(prefix) || !owner.barred(name.slice(prefix.length))) continue;
          said.set(name, (said.get(name) ?? 0) + 1);
          saidUnder.delete(name);
        }
      }
      look();
    });
    access.set(machine, { link, off });
  }

  /** The machine said that this device is out of the session, or of all of them. A link that only closed says nothing. */
  function barred(machine: MachineRef, session: string): boolean {
    const link = remote(machine);
    const ended = link?.ended() ?? null;
    return link !== null && (ended === 'removed' || (ended === null && ownerOf(link).barred(session)));
  }
  function standingNow(machine: MachineRef, session: string): Standing | null {
    const bound = boundTo(binding, machine);
    return bound.is === 'bound' && saidUnder.get(`${machine} ${session}`) === bound.binding ? (stated.last(machine, session)?.standing ?? null) : null;
  }

  function stands({ machine, session, mark, binding: under }: Pick<KeptAddress, 'machine' | 'session'> & KeptUnder): Stands {
    // A known removal cannot be undone by an unread binding followed by a fresh read grant.
    if (barred(machine, session)) return 'no';
    const bound = boundTo(binding, machine);
    if (bound.is === 'unread') return 'unknown';
    if (bound.is === 'none' || bound.binding !== under) return 'no';
    const last = definite.get(`${machine} ${session}`);
    if (last?.bound === under && !(last.standing.yours && last.standing.mark === mark)) return 'no';
    const standing = standingNow(machine, session);
    if (standing === null) return 'unknown';
    return standing.yours && standing.mark === mark ? 'yes' : 'no';
  }

  function allowed(machine: MachineRef, session: string): { binding: string } | Unbound {
    if (barred(machine, session)) return 'barred';
    const bound = boundTo(binding, machine);
    if (bound.is === 'unread') return whose(binding) === null ? 'account-unread' : 'machine-keys-unread';
    if (bound.is === 'none') return account() === 'out' ? 'signed-out' : 'machine-absent';
    return bound;
  }
  function under(machine: MachineRef, session: string): KeptUnder | NotKept {
    const bound = allowed(machine, session);
    if (typeof bound === 'string') return bound;
    if (saidUnder.get(`${machine} ${session}`) !== bound.binding) return 'standing-unbound';
    const standing = stated.last(machine, session)?.standing;
    if (standing == null) return 'standing-unknown';
    if (!standing.yours) return 'not-exclusive';
    if (standing.mark === null) return 'missing-mark';
    return { mark: standing.mark, binding: bound.binding };
  }
  function left(machine: MachineRef, session: string): (KeptUnder & { lane: 'A' | 'B' }) | NotWaiting {
    if (said.has(`${machine} ${session}`)) return 'copy-superseded';
    const bound = allowed(machine, session);
    if (typeof bound === 'string') return bound;
    const copy = store.there().find((header) => header.kind === COPY && header.machine === machine && header.session === session);
    if (copy === undefined) return inventoried ? 'no-copy' : 'inventory-pending';
    return copy.binding === bound.binding ? { mark: copy.mark, binding: copy.binding, lane: copy.lane } : 'copy-binding';
  }
  function may(header: Pick<KeptHeader, 'kind' | 'machine' | 'session' | 'mark' | 'binding'>): boolean {
    if (stands(header) === 'yes') return true;
    if (header.kind === COPY) return false;
    const copy = left(header.machine, header.session);
    return typeof copy === 'object' && copy.mark === header.mark && copy.binding === header.binding;
  }

  const store: KeptStore = (deps.store ?? createKeptStore)({ dir: deps.dir, ensure: deps.ensure, keychain: deps.keychain, stands, may, lost: (header) => losses.tell(header), now: deps.now, log });

  function look(): void {
    if (stopped) return;
    const now = whose(binding);
    if (account() === 'out' || (now !== null && held !== null && now !== held)) {
      held = now;
      clears.tell(); // before the losses its deletions tell of, which are of someone who is still here
      void store.clear().catch((error: Error) => log(`what was kept could not all be deleted: ${error.message}`));
    } else held = now ?? held;
    store.look();
    changes.tell();
  }

  // ---- Asked whether or not a window has them open --------------------------------------------------------------------------

  const key = ({ session, lane }: SessionAt) => `${lane} ${session}`;
  async function sessionsOf(machine: MachineRef): Promise<SessionAt[]> {
    const all = [...wanted.values(), ...(await store.headers())].filter((at) => at.machine === machine);
    return [...new Map(all.map(({ session, lane }) => [`${lane} ${session}`, { machine, session, lane }])).values()];
  }

  async function ask(machine: MachineRef, one: Followed): Promise<void> {
    if (one.asking) return void (one.again = true);
    one.asking = true;
    let answered = true;
    do {
      one.again = false;
      const { link } = one;
      const channel = one.heard;
      if (link.peerCapabilities()?.includes(WAITED_SENDS_CAPABILITY) !== true) break; // an older machine states nothing of a session that isn't open
      const sessions = await sessionsOf(machine);
      for (let at = 0; at < sessions.length; at += ASK_MOST) {
        const some = sessions.slice(at, at + ASK_MOST);
        const before = some.map(({ session }) => said.get(`${machine} ${session}`) ?? 0);
        const answer = await link.call(STATED_CALL, StatedCallSchema.parse({ sessions: some.map(({ lane, session }) => ({ lane, id: session })) })).catch(() => null);
        if (stopped || followed.get(machine) !== one) return;
        if (one.heard !== channel) {
          one.again = true; // of a channel that is gone
          break;
        }
        const read = answer?.ok === true ? StatedAnswerSchema.safeParse(answer.output) : null;
        if (read?.success !== true) {
          answered = false;
          break;
        }
        some.forEach((session, i) => {
          // its feed said something meanwhile, which this may be older than
          if (said.get(`${machine} ${session.session}`) !== (before[i] || undefined)) return void (one.again = true);
          const now = read.data.stated[i] ?? { appSessionId: session.session, standing: null };
          if (now.standing !== null) one.heard.add(key(session));
          else {
            one.heard.delete(key(session));
            answered = false; // it can't tell now
          }
          stated.answered(machine, session.session, session.lane, now);
        });
      }
    } while (one.again);
    one.asking = false;
    if (one.timer !== null) clearTimeout(one.timer);
    one.tries = answered ? 0 : one.tries + 1;
    one.timer = setTimeout(() => void ask(machine, one), answered ? ASK_EVERY_MS : ASK_AGAIN_MS[Math.min(one.tries, ASK_AGAIN_MS.length) - 1]!);
    one.timer.unref?.();
    changes.tell();
  }

  function end(machine: MachineRef): void {
    const one = followed.get(machine);
    if (one === undefined) return;
    followed.delete(machine);
    if (one.timer !== null) clearTimeout(one.timer);
    one.off();
  }

  /** Follows the links of the machines something is kept of, or asked about. */
  async function attend(): Promise<void> {
    const headers = await store.headers();
    if (stopped) return;
    // Sign-in can finish before the first inventory. An offline machine won't announce the copy we just found.
    if (!inventoried) {
      inventoried = true;
      changes.tell();
    }
    const machines = new Set([...wanted.values(), ...headers].map(({ machine }) => machine));
    for (const [machine, one] of [...followed]) if (!machines.has(machine) || remote(machine) !== one.link) end(machine);
    for (const machine of machines) {
      const link = remote(machine);
      if (link === null || followed.has(machine)) continue;
      watchAccess(machine);
      const one: Followed = { link, heard: new Set(), asking: false, again: false, tries: 0, timer: null, off: () => offs.forEach((off) => off()) };
      const offs = [
        link.onChannel((event) => {
          one.heard = new Set();
          one.tries = 0;
          if (event === 'current') void ask(machine, one);
          else changes.tell();
        }),
        link.onState(look), // `removed`
        link.onLedgers?.(changes.tell) ?? (() => {}), // what went is asked of a ledger by its name
      ];
      followed.set(machine, one);
      if (link.peerCapabilities() !== null) void ask(machine, one);
    }
  }
  const attending = () => void attend().catch((error: Error) => log(`the sessions something is kept of could not be asked about: ${error.message}`));

  const offs = [
    deps.session.onChanged(look),
    deps.onAccount?.(look) ?? (() => {}),
    deps.onRemote(() => {
      for (const machine of [...access.keys()]) watchAccess(machine);
      attending();
      look();
    }),
    stated.onSaid((machine, session) => {
      watchAccess(machine);
      const name = `${machine} ${session}`;
      const nth = (said.get(name) ?? 0) + 1;
      said.set(name, nth);
      const standing = stated.last(machine, session)?.standing ?? null;
      const under = (bound: string | null) => {
        if (stopped) return;
        if (bound !== null && standing !== null && (definite.get(name)?.nth ?? 0) < nth) definite.set(name, { nth, bound, standing });
        if (said.get(name) === nth) {
          if (bound === null) saidUnder.delete(name);
          else saidUnder.set(name, bound);
        }
        look();
      };
      const bound = boundAt(deps.session, certified, machine);
      if (typeof bound === 'string' || bound === null) return under(bound);
      under(null); // until then it counts for nobody
      void bound.then(under);
    }),
  ];
  void deps.loaded
    .catch(() => {})
    .then(() => {
      loaded = true;
      look();
      attending();
    });

  return {
    store: {
      ...store,
      async put(...args) {
        const kept = await store.put(...args);
        if (kept) attending();
        return kept;
      },
      async drop(which) {
        let any = false;
        const dropped = await store.drop((header) => which(header) && (any = true));
        if (any && dropped) changes.tell(); // a message may wait by the copy that went (`left`)
        return dropped;
      },
    },
    under(machine, session) {
      const result = under(machine, session);
      return typeof result === 'string' ? null : result;
    },
    forWait(machine, session) {
      const last = stated.last(machine, session);
      if (last === null) return left(machine, session);
      const result = under(machine, session);
      if (typeof result === 'string') return result;
      return last.waits ? { lane: last.lane, ...result } : 'no-wait-support';
    },
    stands,
    mine(binding) {
      const now = account() === 'out' ? '' : whose({ session: deps.session, account });
      return now === null ? null : ofPerson(binding, now);
    },
    bound: (machine) => boundTo(binding, machine),
    boundAt: (machine) => boundAt(deps.session, certified, machine),
    follow(at) {
      const mine = {};
      wanted.set(mine, at);
      attending();
      const one = followed.get(at.machine);
      if (one !== undefined && !one.heard.has(key(at)) && one.link.peerCapabilities() !== null) void ask(at.machine, one);
      return () => {
        wanted.delete(mine);
        attending();
      };
    },
    heard: (at) => followed.get(at.machine)?.heard.has(key(at)) === true,
    onChange: changes.on,
    onLost: losses.on,
    onCleared: clears.on,
    stop() {
      stopped = true;
      certified.stop();
      for (const watched of access.values()) watched?.off();
      offs.forEach((off) => off());
      for (const machine of [...followed.keys()]) end(machine);
    },
  };
}
