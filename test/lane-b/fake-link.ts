// A `RemoteLink` in memory, for remote lane B's unit suites (src/main/lane-b/*.test.ts): what the adapter asks of the link
// is recorded (calls, acts, subscriptions), and the suite answers it (a call's answer, an act's progress and outcome, a
// subscription's messages) and moves the link's state and caps.
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import type { Cursor, SessionRef } from 'org-protocol';
import type { LinkState } from '../../src/main/machines/manager';
import type { ActManyResult } from '../../src/main/machines/remote/acts';
import type { ActHandle, ActOutcome, ActProgress, ActRequest, CallOptions, CallResult, ClientRequest, DeviceCaps, PongStamps, RemoteLink, RemoteStream, StreamRequest, StreamSink, SubscribeOptions, SubscribeRequest, Subscription, SubscriptionSink } from '../../src/main/machines/remote/link';

export const MINI = 'MiniMachineRef00000000' as MachineRef;

export class FakeAct implements ActHandle {
  static #n = 0;
  readonly opId = `op-${++FakeAct.#n}`;
  readonly opCreated = new Date().toISOString();
  readonly outcome: Promise<ActOutcome>;
  #progress: ActProgress;
  #resolve!: (outcome: ActOutcome) => void;
  readonly #listeners = new Set<(progress: ActProgress) => void>();
  settled: ActOutcome | null = null;

  constructor(readonly request: ActRequest, progress: ActProgress = 'sent') {
    this.#progress = progress;
    this.outcome = new Promise((resolve) => (this.#resolve = resolve));
  }

  progress(): ActProgress {
    return this.#progress;
  }

  onProgress(listener: (progress: ActProgress) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  move(progress: ActProgress): void {
    this.#progress = progress;
    for (const listener of [...this.#listeners]) listener(progress);
  }

  settle(outcome: ActOutcome): void {
    this.settled = outcome;
    this.#resolve(outcome);
  }
}

/** P5 O7 M3: a stream the adapter opened, which the suite drives through its sink. */
export type FakeStream = { request: StreamRequest; sink: StreamSink; closed: string | null; sent: Uint8Array[]; controls: Array<Record<string, unknown>>; credited: number };

/**
 * `sent`: how many times the link transmitted it, each channel's `sub` (the question sheet's C6.2: the `sheet` feed is
 * judged as the link's table judges it, below); every other subscription counts its making alone.
 */
export type FakeSub = { id: string; request: SubscribeRequest; sink: SubscriptionSink; closed: boolean; at: Cursor | null; sent: number; /** RW4: on screen when it was made. */ first: boolean };

export class FakeLink implements RemoteLink {
  readonly machine: MachineRef;
  name = 'mini';
  #state: LinkState = 'up';
  #carrier: 'direct' | 'relay' | null = 'direct';
  #refusal: string | null = null;
  #caps: DeviceCaps | null = { member: 'member-a', device: 'mac1', clientClass: 'native-mac', machine: { grades: ['spawn'] }, stateVersion: 2 };
  peers: string[] = ['rl2.executor.machine'];
  /** Each call, with the session it named (P5 O7 M4's `call.session`) when it named one. */
  readonly calls: Array<{ name: string; input: unknown; session?: SessionRef }> = [];
  readonly answers = new Map<string, (input: Record<string, unknown>) => CallResult | Promise<CallResult>>();
  readonly acts: FakeAct[] = [];
  /** The progress a new act starts in, and an outcome to settle it with at once, if any. */
  onAct: (act: FakeAct) => void = () => {};
  readonly subs: FakeSub[] = [];
  readonly #stateListeners = new Set<(state: LinkState) => void>();
  readonly #capsListeners = new Set<(caps: DeviceCaps) => void>();
  readonly #clientListeners = new Set<(request: ClientRequest, answer: (answer: unknown) => void) => void>();
  #subN = 0;
  #clientN = 0;
  /** P5 O7 M5c: false between a channel's loss (`lose`) and the next one (`relink`), while the link may still read `up`. */
  #channel = true;

  constructor(machine: MachineRef = MINI) {
    this.machine = machine;
  }

  /** A sleep long enough to end what was under way, over a channel that lives on. */
  readonly #breaks = new Set<() => void>();
  onTransferBreak(listener: () => void): () => void {
    this.#breaks.add(listener);
    return () => void this.#breaks.delete(listener);
  }
  sleep(): void {
    for (const listener of [...this.#breaks]) listener();
  }

  state(): LinkState {
    return this.#state;
  }
  carrier() {
    return this.#carrier;
  }
  refusal() {
    return this.#refusal;
  }
  /** P5 O7 M3: the link's permanent end, which the suite sets with `end`. */
  #ended: 'removed' | 'closed' | null = null;
  ended() {
    return this.#ended;
  }
  end(reason: 'removed' | 'closed'): void {
    this.#ended = reason;
    this.set('down', null, reason === 'removed' ? 'removed' : null);
  }
  caps() {
    return this.#caps;
  }
  peerCapabilities() {
    return this.#state === 'up' && this.#channel ? this.peers : null;
  }
  /** RW6: the machine's ledgers by name, as its endpoint tells them on the channel (`tellLedgers`). */
  #ledgers: Partial<Record<string, string>> = {};
  readonly #ledgerListeners = new Set<() => void>();
  ledger(executor: string): string | null {
    return this.peerCapabilities() === null ? null : (this.#ledgers[executor] ?? null);
  }
  onLedgers(listener: () => void): () => void {
    this.#ledgerListeners.add(listener);
    return () => void this.#ledgerListeners.delete(listener);
  }
  tellLedgers(names: Partial<Record<string, string>>): void {
    this.#ledgers = names;
    for (const listener of [...this.#ledgerListeners]) listener();
  }
  onState(listener: (state: LinkState) => void): () => void {
    this.#stateListeners.add(listener);
    return () => void this.#stateListeners.delete(listener);
  }
  onCaps(listener: (caps: DeviceCaps) => void): () => void {
    this.#capsListeners.add(listener);
    return () => void this.#capsListeners.delete(listener);
  }
  onEvent(): () => void {
    return () => {};
  }
  dispatch(): Promise<CommandResult<CommandName>> {
    throw new Error('the adapter never dispatches on the link');
  }
  close(): void {}
  probe(): void {}
  wake(): void {}
  ping(): Promise<PongStamps | null> {
    return Promise.resolve(null);
  }
  pongs(): readonly PongStamps[] {
    return [];
  }
  /** P5 O7 M7: the live bench's hold, as the bench seam calls it. */
  held = false;
  benchHold(): boolean {
    const had = !this.held && this.#state === 'up';
    this.held = true;
    return had;
  }
  benchRelease(): void {
    this.held = false;
  }

  /** The link's state, carrier and refusal moved, as the real link's `onState` says it. */
  set(state: LinkState, carrier: 'direct' | 'relay' | null = state === 'up' ? 'direct' : null, refusal: string | null = null): void {
    this.#state = state;
    this.#carrier = carrier;
    this.#refusal = refusal;
    for (const listener of [...this.#stateListeners]) listener(state);
  }

  setCaps(caps: DeviceCaps): void {
    this.#caps = caps;
    for (const listener of [...this.#capsListeners]) listener(caps);
  }

  /**
   * P5 O7 M5c: the channel lost within the grace, as the real link has it: still `up`, no channel current (no peers), and
   * nothing said on `onState`; every `oneChannel` call made on it fails `offline` (`relink` brings the next channel).
   */
  #lostAt: number | null = null;
  channelLostAt() { return this.#lostAt; }
  lose(): void {
    this.#lostAt = Date.now();
    this.#channel = false;
    for (const fail of [...this.#oneChannel]) fail();
    this.#oneChannel.clear();
    // as the act table: a channel-bound act not yet sent is refused, one sent ends unknown (it may have run)
    for (const act of this.acts) {
      if (act.request.oneChannel !== true || act.settled !== null) continue;
      act.settle(act.progress() === 'waiting' ? { state: 'refused', reason: 'offline' } : { state: 'unknown', reason: 'channel-lost' });
    }
    for (const listener of [...this.#channelListeners]) listener('lost');
  }

  /**
   * The question sheet's C6.2: the `sheet` feed as the link's table (subs.ts) judges it on the channel current, at its
   * making and on every channel after: sent where its endpoint listed `rl2.feeds` and `rl2.sheet`, ended `not-offered`,
   * never sent, where it listed either not, and held while no channel is current.
   */
  #judgeSheet(sub: FakeSub): void {
    const peers = this.peerCapabilities();
    if (peers === null || sub.closed) return;
    if (peers.includes('rl2.feeds') && peers.includes('rl2.sheet')) return void (sub.sent += 1);
    queueMicrotask(() => {
      if (!sub.closed) sub.sink.ended('not-offered');
    });
  }

  /** P5 O7 M5c: the next channel: a new peer list (its identity is the channel's, as the real link's is) and its `caps`. */
  relink(peers: string[] = [...this.peers]): void {
    this.peers = peers;
    this.#lostAt = null;
    this.#channel = true;
    for (const sub of this.subs) if (sub.request.feed === 'sheet') this.#judgeSheet(sub); // sent again, as every kept subscription is
    for (const listener of [...this.#channelListeners]) listener('current');
    this.setCaps(this.#caps!);
  }

  readonly #channelListeners = new Set<(event: 'current' | 'lost') => void>();
  onChannel(listener: (event: 'current' | 'lost') => void): () => void {
    this.#channelListeners.add(listener);
    return () => void this.#channelListeners.delete(listener);
  }

  readonly #probedListeners = new Set<() => void>();
  onProbed(listener: () => void): () => void {
    this.#probedListeners.add(listener);
    return () => void this.#probedListeners.delete(listener);
  }

  /** board 952: a probe answered on the channel it pinged, as the real link's `onProbed` says it. */
  probed(): void {
    for (const listener of [...this.#probedListeners]) listener();
  }

  readonly #oneChannel = new Set<() => void>();

  onClient(listener: (request: ClientRequest, answer: (answer: unknown) => void) => void): () => void {
    this.#clientListeners.add(listener);
    return () => void this.#clientListeners.delete(listener);
  }

  /** P5 O7 M5c: the endpoint's `client` request, and the device's answer (`{noClient: true}` with no listener, as the real link's). */
  ask(kind: string, request: unknown): Promise<unknown> {
    return new Promise((resolve) => {
      const id = `client-${++this.#clientN}`;
      let answered = false;
      const answer = (value: unknown) => {
        if (answered) return;
        answered = true;
        resolve(value);
      };
      if (this.#clientListeners.size === 0) return answer({ noClient: true });
      for (const listener of [...this.#clientListeners]) listener({ id, kind, request }, answer);
    });
  }

  /** As the RL2 link: `lacking`'s input to a peer without its capability, said `fellBack` (null peers: no channel, the input). */
  async call(name: string, input: unknown, options?: CallOptions): Promise<CallResult> {
    // P5 O7 M5c: as the real link, a `oneChannel` call goes only on the channel current when made, and fails at its end
    if (options?.oneChannel === true) {
      if (this.peerCapabilities() === null) return { ok: false, error: { code: 'offline' } };
      return this.#oneChannelCall(name, input, options);
    }
    return this.#call(name, input, options);
  }

  #oneChannelCall(name: string, input: unknown, options: CallOptions): Promise<CallResult> {
    return new Promise((resolve) => {
      const fail = () => resolve({ ok: false, error: { code: 'offline' } });
      this.#oneChannel.add(fail);
      void this.#call(name, input, options).then((result) => {
        this.#oneChannel.delete(fail);
        resolve(result);
      });
    });
  }

  async #call(name: string, input: unknown, options?: CallOptions): Promise<CallResult> {
    const fellBack = options?.lacking !== undefined && this.peerCapabilities() !== null && !this.peers.includes(options.lacking.capability);
    const sent = fellBack ? options!.lacking!.input : input;
    this.calls.push({ name, input: sent, ...(options?.session !== undefined && { session: options.session }) });
    const answer = this.answers.get(name);
    if (answer === undefined) return { ok: false, error: { code: 'not-offered' } };
    const result = await answer((sent ?? {}) as Record<string, unknown>);
    return fellBack ? { ...result, fellBack: true } : result;
  }

  act(request: ActRequest): ActHandle {
    const act = new FakeAct(request);
    // P5 O7 M5c: as the act table, a `oneChannel` act with no channel current is refused `offline` and never goes
    if (request.oneChannel === true && this.peerCapabilities() === null) {
      this.acts.push(act);
      act.settle({ state: 'refused', reason: 'offline' });
      return act;
    }
    this.acts.push(act);
    this.onAct(act);
    // As the link holds it: one never put on a channel by its `sendBy` is refused `offline` then.
    if (request.sendBy !== undefined)
      setTimeout(() => {
        if (act.settled === null && act.progress() === 'waiting') act.settle({ state: 'refused', reason: 'offline' });
      }, Math.max(0, request.sendBy - Date.now()));
    return act;
  }

  /** P5 O8 M6b: every act signed at once, each sent as `act` sends it when the suite's caller says. */
  actMany(requests: readonly ActRequest[]): Promise<ActManyResult> {
    return Promise.resolve({ ok: true, acts: requests.map((request, i) => ({ opId: `signed-${this.acts.length + i}`, send: () => this.act(request) })) });
  }

  /** P5 O7 M4: each op asked about again (`requery`), as an act the suite answers; it never sends the act. */
  readonly requeries: FakeAct[] = [];
  onRequery: (act: FakeAct) => void = () => {};
  requery(op: { opId: string; opCreated: string; executor: string }): ActHandle {
    const act = new FakeAct({ action: `requery ${op.opId}`, args: {}, executor: op.executor as ActRequest['executor'] }, 'unknown');
    this.requeries.push(act);
    this.onRequery(act);
    return act;
  }

  subscribe(request: SubscribeRequest, sink: SubscriptionSink, options: SubscribeOptions = {}): Subscription {
    // An `ended` is final: the real link removes the subscription, as the fake does.
    const sub: FakeSub = { id: `sub-${++this.#subN}`, request, sink: { ...sink, ended: (reason, why) => ((sub.closed = true), sink.ended(reason, why)) }, closed: false, at: request.cursor ?? null, sent: 0, first: options.first?.() === true };
    this.subs.push(sub);
    if (request.feed === 'sheet') this.#judgeSheet(sub);
    else sub.sent = 1;
    return {
      id: sub.id,
      cursor: () => sub.at,
      close: () => void (sub.closed = true),
    };
  }

  /** P5 O7 M3: each stream opened, as the suite reads it; its sink is the suite's to drive. */
  readonly streams: FakeStream[] = [];
  openStream(request: StreamRequest, sink: StreamSink): RemoteStream {
    const entry: FakeStream = { request, sink, closed: null, sent: [], controls: [], credited: 0 };
    this.streams.push(entry);
    let offset = request.pty?.inputFrom ?? 0;
    return {
      id: `stream-${this.streams.length}`,
      send: (bytes) => {
        if (sink.sending?.(offset + bytes.byteLength) === false) return;
        offset += bytes.byteLength;
        entry.sent.push(bytes);
      },
      control: (control) => void entry.controls.push(control),
      credit: (bytes) => void (entry.credited += bytes),
      close: (reason = 'closed') => void (entry.closed = reason),
      queued: () => 0,
    };
  }

  /** The subscriptions still open. */
  open(): FakeSub[] {
    return this.subs.filter((s) => !s.closed);
  }
}

/** A lane B event at its cursor, as the endpoint's plane delivers it (the sink's `event` moves the fake's cursor). */
export function deliver(sub: FakeSub, at: Cursor, body: unknown): void {
  sub.at = at;
  sub.sink.event(at, body);
}
