// The channel's routes behind authorization (O10 M5): each `call`, `act` and `sub` a device sends is decided by
// `authorize` before its executor sees it, and a refusal answers in the request's own message (`result`, `ack`, `ended`)
// with the reason. What is authorized goes to the executors M7 (actions, through their ledgers) and M8 (reads and
// subscriptions) set; until they do, it is answered `unavailable`: authorized, with nothing here to run it. `query` stays
// M7's: its authorization needs the binding the executing side stored (`authorize`'s `query` kind).
//
// P5 O7 M4: a call's own `session` (RL2's `call.session`) goes to authorization with it, for the `checkout` rule. A `sub`
// reaches the gate as a session's (its stream, or its `checkout` feed) or, from M6, as one of the machine's feeds.
//
// P5 O7 M5a: for a device that listed `rl2.bytes`, a call's `input` and an act's `args` are read decoded from the bytes
// codec's tagged form (bytes.ts): authorization decides, and validates, the decoded copy, and a call's executor is handed
// it; an act's executor gets the action as it was sealed, its `args` tagged, which the ledger decodes for itself. An
// `artifact`-rule decision names its artifact (`Granted.artifact`), which an act's claim records.
//
// RW8: while the machine can't tell yet whose its sessions are (`settling`: its MAWS just started, or sminos's link was just
// lost), a read or a subscription refused for that alone is held here and decided once sminos has said it, or refused
// HELD_MS after it came. It is usually a second or two. Without it every reader on every device would have to know of that moment
// and ask again. An act is refused at once: its sender would not know that it still waits. At most HELD_MAX a channel are
// held, the rest refused as before, and a channel's end drops its own.
import type { ActMessage, CallMessage, SubMessage } from 'org-protocol';
import { WAKES_FIRST } from '@shared/sessions/waking'; // RW10 G2
import type { Reader } from '@shared/ipc/client';
import type { FolderAsker } from '@shared/ipc/schema/folder'; // RW9 F1
import type { ArtifactTarget, AuthorizeRequest, Decision, PastFloor, SetupTarget, Who } from './authorize';
import { readBytes } from './bytes';
import type { ChannelRoutes, RemoteChannel } from './channels';
import type { RecordSource, SessionTarget } from './sources';

/**
 * An authorized request's decision: the session it is about, where it names one, or the artifact (P5 O7 M5a), or (P5 O7
 * M9) a setup row's checked directory, which its executor acts on; (M9's review 1, Fix 1c) a link's asker's opens; (P5 O8 M6a) a call's or an act's reader, whose reading
 * its `machine` requests read and write (readers.ts); `stands`,
 * whether it stands still (authorize.ts' `Decision`); `askedAt`, when the gate was asked (P5 O7 M5c review 1: the call's
 * arrival, from which an acquisition is bounded, acquire.ts); (P5 O8 M6a) `again`, a call decided once more through the
 * gate, for an executor that finds its decision moved before the machine heard it (absent on the call decided again).
 */
export type Granted = { target?: SessionTarget; artifact?: ArtifactTarget; setup?: SetupTarget; folder?: FolderAsker /* RW9 F1 */; opened?: string[]; missing?: true; reader?: Reader; stands?: () => boolean; askedAt?: number; again?: () => void };

export type Executors = {
  call(channel: RemoteChannel, message: CallMessage, decision: Granted): void;
  act(channel: RemoteChannel, message: ActMessage, decision: Granted): void;
  sub(channel: RemoteChannel, message: SubMessage, decision: Granted): void;
  /** A refused `sub`, answered by its executor (M8 registers a subscription before it is decided); else `ended` here. */
  subRefused?(channel: RemoteChannel, message: SubMessage, reason: string): void;
  /** RW8: whether a `sub` is replaced or unsubscribed, so that nobody waits for it. */
  subOver?(channel: RemoteChannel, message: SubMessage): boolean;
  /**
   * P5 O7 M5c review 1: a refused `act`, answered by its executor (which settles what it noted at its receipt); else here.
   * The question sheet's C6.1: `pastFloor`, a sheet row's refusal reached past the floor, judged again as it is sent.
   */
  actRefused?(channel: RemoteChannel, message: ActMessage, reason: string, pastFloor?: PastFloor): void;
};

const UNAVAILABLE: Executors = {
  call: (channel, m) => void channel.send({ t: 'result', id: m.id, ok: false, error: { code: 'unavailable' } }),
  act: (channel, m) => void channel.send({ t: 'ack', opId: m.action.opId, state: 'refused', reason: 'unavailable' }),
  sub: (channel, m) => void channel.send({ t: 'ended', sub: m.sub, reason: 'unavailable' }),
};

/** RW8: one held request: `over` once nobody waits for its answer. */
type Held = { letGo(): void; over(): boolean };

/** RW8: how long a read waits here for the machine to settle, well inside its asker's own time (10 s), and how many of a channel's do. */
export const HELD_MS = 5_000;
export const HELD_MAX = 64;

export type GateContext = {
  authorize(request: AuthorizeRequest, who: Who, now: number): Promise<Decision>;
  /** RW8: whether the machine settles, and its end; absent, nothing is held. */
  records?: Pick<RecordSource, 'settling' | 'onSettled'>;
  now(): number;
  log(line: string): void;
};

export class Gate {
  #executors: Executors = UNAVAILABLE;
  /** RW8: what each channel has held, each let go by its call. */
  readonly #held = new WeakMap<RemoteChannel, Set<Held>>();

  constructor(private readonly ctx: GateContext) {}

  /** Sets the executors M7 and M8 build; one left out keeps answering `unavailable`. */
  setExecutors(executors: Partial<Executors>): void {
    this.#executors = { ...this.#executors, ...executors };
  }

  /** The routes the channel table runs; `sub` behind the subscription table, which hands on a session's. */
  routes(): Pick<ChannelRoutes, 'call' | 'act'> & { sub(channel: RemoteChannel, m: SubMessage): void } {
    return {
      call: (channel, sent) => {
        const m: CallMessage = { ...sent, input: readBytes(channel, sent.input) };
        const request: AuthorizeRequest = { kind: 'call', name: m.name, input: m.input, ...(m.session === undefined ? {} : { session: m.session }) };
        const decide = (again: boolean) =>
          this.#decide(channel, request, {
            granted: (decision) => this.#executors.call(channel, m, again ? { ...decision, again: () => decide(false) } : decision),
            refused: (reason) => void channel.send({ t: 'result', id: m.id, ok: false, error: { code: reason } }),
          });
        decide(true);
      },
      act: (channel, m) =>
        this.#decide(channel, { kind: 'act', name: m.action.action, input: readBytes(channel, m.action.args), action: m.action }, {
          granted: (decision) => this.#executors.act(channel, m, decision),
          refused: (reason, pastFloor) => (this.#executors.actRefused === undefined ? void channel.send({ t: 'ack', opId: m.action.opId, state: 'refused', reason }) : this.#executors.actRefused(channel, m, reason, pastFloor)),
        }),
      sub: (channel, m) =>
        this.#decide(channel, { kind: 'sub', name: 'sub', input: m }, {
          over: () => this.#executors.subOver?.(channel, m) === true,
          granted: (decision) => this.#executors.sub(channel, m, decision),
          refused: (reason) => (this.#executors.subRefused === undefined ? void channel.send({ t: 'ended', sub: m.sub, reason }) : this.#executors.subRefused(channel, m, reason)),
        }),
    };
  }

  #decide(channel: RemoteChannel, request: AuthorizeRequest, answer: { granted(decision: Granted): void; refused(reason: string, pastFloor?: PastFloor): void; over?(): boolean }): void {
    const who: Who = { member: channel.member, device: channel.device, clientClass: channel.clientClass, client: channel.client };
    const askedAt = this.ctx.now();
    const decide = (now: number): void => void this.ctx
      .authorize(request, who, now)
      .then((decision) => {
        if (channel.closed) {
          if (WAKES_FIRST.has(request.name)) answer.refused('unavailable'); // retire its pending wake
          return;
        }
        if (!decision.ok && decision.settling === true && request.kind !== 'act' && this.#hold(channel, askedAt + HELD_MS, { decide, refuse: () => answer.refused(decision.reason, decision.pastFloor), over: answer.over ?? (() => false) })) return;
        if (decision.ok) answer.granted({ ...(decision.target === undefined ? {} : { target: decision.target }), ...(decision.artifact === undefined ? {} : { artifact: decision.artifact }), ...(decision.folder === undefined ? {} : { folder: decision.folder }), ...(decision.setup === undefined ? {} : { setup: decision.setup }), ...(decision.opened === undefined ? {} : { opened: decision.opened }), ...(decision.missing === undefined ? {} : { missing: decision.missing }), ...(decision.reader === undefined ? {} : { reader: decision.reader }), ...(decision.stands === undefined ? {} : { stands: decision.stands }), askedAt });
        else answer.refused(decision.reason, decision.pastFloor);
      })
      .catch((error: unknown) => {
        this.ctx.log(`endpoint: a \`${request.kind}\` on channel ${channel.key} could not be decided or handed on: ${(error as Error).message}`);
        if (!channel.closed || WAKES_FIRST.has(request.name)) answer.refused('unavailable');
      });
    decide(askedAt);
  }

  /** RW8: `decide` once the machine has settled, `refuse` at `until`; false where nothing more is held for this request. */
  #hold(channel: RemoteChannel, until: number, wait: { decide(now: number): void; refuse(): void; over(): boolean }): boolean {
    const { records } = this.ctx;
    const left = until - this.ctx.now();
    if (records?.onSettled === undefined || left <= 0) return false;
    let held = this.#held.get(channel);
    if (held === undefined) {
      const mine = new Set<Held>();
      this.#held.set(channel, (held = mine));
      channel.onClose(() => mine.forEach((one) => one.letGo()));
    }
    if (held.size >= HELD_MAX) held.forEach((one) => one.over() && one.letGo()); // a view left meanwhile keeps no place
    if (held.size >= HELD_MAX) return false;
    const all = held;
    const end = (then: () => void) => () => {
      one.letGo();
      if (!wait.over()) then();
    };
    const settled = end(() => wait.decide(this.ctx.now()));
    const already = records.settling?.() === false; // it settled as this was decided
    const late = setTimeout(already ? settled : end(wait.refuse), already ? 0 : left);
    late.unref?.();
    const off = records.onSettled(settled);
    const one: Held = {
      over: wait.over,
      letGo: () => {
        all.delete(one);
        clearTimeout(late);
        off();
      },
    };
    all.add(one);
    return true;
  }
}
