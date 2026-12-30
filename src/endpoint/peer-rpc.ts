// Phase 3: machine-to-machine live host presence, confidential peer RL2 channels, and local RL10 peer-hello door.
//
// Target side (server): accepts incoming `p1` channels relayed through `HubLink`, authenticates the calling machine via
// `acceptPeerChannel` (domain `smns-rl2-peer-v1`), checks target policy (`!read_only && allowsPeerRpc`), standing, and
// owner-subset (`owners_A ⊆ owners_B`) before sending `peer-ready`, forwards `peer-act`/`peer-query`/`peer-tombstone`
// to local sminos scoped by composite key `peer:<ref_A>:<opId>`, and re-checks every live peer channel synchronously
// whenever the org head, certificates, or local policy move.
//
// Initiator side (client): serves short-lived local RL10 `peer-hello` connections (never disturbing the persistent
// sminos uplink), checks initiator-side owner-subset + session-owner eligibility, dials `GET /machine/peer/:ref` on the
// hub with this machine's Access service token, negotiates a mutually authenticated `connectPeerChannel`, and executes
// `peer-act`, `peer-query`, or `peer-tombstone`.
import { randomBytes } from 'node:crypto';
import { bounded, PeerCallError, PeerRelayPool, remaining } from './peer-relay';
import {
  acceptPeerChannel,
  ChannelError,
  directoryMachines,
  FRESH_MS,
  OP_HORIZON_S,
  isIsoMillis,
  isMachineRef,
  machineKeys,
  machineNameKey,
  machineOwners,
  ownerMembers,
  peerActionFingerprint,
  readPeerMessage,
  type ByteDuplex,
  type Certificates,
  type Channel,
  type ChannelCloseReason,
  type ChannelMessage,
  type MachinePresence,
  type MachinesAllFrame,
  type MachinesDeltaFrame,
  type OrgState,
  type OrgView,
  type PeerActMessage,
  type PeerMachineIdentity,
  type PeerMessage,
  type PeerReadyMessage,
  type PeerStatusFrame,
  type Signed,
  type MachineCert,
} from 'org-protocol';
import type { ChannelHandler, HubTarget } from './hub-link';
import { aboveCeiling, allowsPeerRpc, type Policy } from './policy';
import { OP_ID, type QueryAnswer, type RpcResult } from './rl10/link';
import { RL10_PROTOCOL, type Frame, type Rl10Connection } from './rl10/server';

const PEER_RPC_TIMEOUT_MS = 120_000;
const PEER_QUERY_TIMEOUT_MS = 15_000;
const SYNC_COOLDOWN_MS = 10_000;

/** Peeks at a relayed channel `open` payload to distinguish peer-machine `p1` channels from device `h1` channels. */
export function isPeerChannelOpen(payload: Uint8Array): boolean {
  if (payload.byteLength === 0 || payload.byteLength > 32 * 1024) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength).toString('utf8')) as { t?: unknown };
    return parsed?.t === 'p1';
  } catch {
    return false;
  }
}

/** Whether `callerRef`'s resolved owner member set is non-empty and a subset of `targetRef`'s resolved owners. */
export async function ownersSubset(
  state: OrgState,
  certificates: Certificates,
  now: Date,
  callerRef: string,
  targetRef: string,
): Promise<boolean> {
  const [callerOwners, targetOwners] = await Promise.all([
    machineOwners(state, callerRef, certificates, now),
    machineOwners(state, targetRef, certificates, now),
  ]);
  if (callerOwners === null || targetOwners === null) return false;
  const callerMembers = ownerMembers(state, callerOwners);
  const targetMembers = new Set(ownerMembers(state, targetOwners));
  if (callerMembers.length === 0 || targetMembers.size === 0) return false;
  return callerMembers.every((m) => targetMembers.has(m));
}

/** Whether a calling local session's owners (expanding `@machine` to `selfRef`'s resolved owners) are non-empty and a subset of `targetRef`'s resolved owners. */
export async function sessionOwnersSubset(
  state: OrgState,
  certificates: Certificates,
  now: Date,
  selfRef: string,
  sessionOwners: readonly string[],
  targetRef: string,
): Promise<boolean> {
  const [selfOwnersRaw, targetOwners] = await Promise.all([
    machineOwners(state, selfRef, certificates, now),
    machineOwners(state, targetRef, certificates, now),
  ]);
  if (targetOwners === null) return false;
  const selfMembers = selfOwnersRaw === null ? [] : ownerMembers(state, selfOwnersRaw);
  const targetMembers = new Set(ownerMembers(state, targetOwners));
  const resolved: string[] = [];
  for (const entry of sessionOwners) {
    if (entry === '@machine') {
      if (selfMembers.length === 0) return false;
      resolved.push(...selfMembers);
    } else {
      resolved.push(entry);
    }
  }
  if (resolved.length === 0 || targetMembers.size === 0) return false;
  return resolved.every((m) => targetMembers.has(m));
}

/** Tracks live machine presence from RL1 `machines-all` / `machines` frames with monotonic `rev` fencing. */
export class PeerPresenceTracker {
  #hubConnected = false;
  #snapshotReady = false;
  #snapshotRev = -1;
  #peersSupported = false;
  readonly #machines = new Map<string, { rev: number; presence: MachinePresence }>();
  #lastStatusJson: string | null = null;

  get hubConnected(): boolean {
    return this.#hubConnected;
  }

  get ready(): boolean {
    return this.#hubConnected && this.#peersSupported && this.#snapshotReady;
  }

  get peersSupported(): boolean {
    return this.#peersSupported;
  }

  welcomed(peersSupported: boolean): void {
    this.#hubConnected = true;
    this.#peersSupported = peersSupported;
    this.#machines.clear();
    this.#snapshotReady = false;
    this.#snapshotRev = -1;
    this.#lastStatusJson = null;
  }

  ended(): void {
    this.#hubConnected = false;
    this.#peersSupported = false;
    this.#machines.clear();
    this.#snapshotReady = false;
    this.#snapshotRev = -1;
    this.#lastStatusJson = null;
  }

  /** Applies a `machines-all` snapshot or monotonic-`rev` `machines` delta; returns true when state moved. */
  apply(frame: MachinesAllFrame | MachinesDeltaFrame): boolean {
    if (!this.#hubConnected || !this.#peersSupported) return false;
    if (frame.t === 'machines-all') {
      if (this.#snapshotReady) return false;
      this.#snapshotReady = true;
      this.#snapshotRev = frame.rev;
      this.#machines.clear();
      for (const m of frame.machines) {
        this.#machines.set(m.ref, { rev: frame.rev, presence: m });
      }
      return true;
    }
    if (!this.#snapshotReady || frame.rev <= this.#snapshotRev) return false;
    const existing = this.#machines.get(frame.machine.ref);
    if (existing !== undefined && frame.rev <= existing.rev) return false;
    this.#machines.set(frame.machine.ref, { rev: frame.rev, presence: frame.machine });
    return true;
  }

  get(ref: string): MachinePresence | null {
    return this.#machines.get(ref)?.presence ?? null;
  }

  /** Returns a `peer-status` frame to send if connected with `peers` and status changed since last send. */
  nextStatus(status: Omit<PeerStatusFrame, 't'>): PeerStatusFrame | null {
    if (!this.#hubConnected || !this.#peersSupported) return null;
    const frame: PeerStatusFrame = { t: 'peer-status', ...status };
    const encoded = JSON.stringify(frame);
    if (encoded === this.#lastStatusJson) return null;
    this.#lastStatusJson = encoded;
    return frame;
  }
}

export type PeerRpcContext = {
  /** Machine identity for peer RL2 handshakes (`null` while not speaking). */
  identity(): (PeerMachineIdentity & { name: string }) | null;
  /** Hub connection target (`hub`, `credentials`, `ref`); null while unenrolled/not listed. */
  target(): HubTarget | null;
  /** Org view for handshake verification and head adoption. */
  org(): (OrgView & { actionsRefusal(): string | null; head(): { state: OrgState }; certificates(): Certificates }) | null;
  /** Adopts states/transitions delivered inside an authenticated peer channel. */
  adopt(states: unknown, transitions: unknown): Promise<unknown>;
  policy(): Policy;
  settingsMode(): string;
  /** Sends a text frame up RL1 (for `peer-status`). */
  sendHub(frame: PeerStatusFrame): boolean;
  /** Triggers a bounded sync from the hub when discovering a newly delegated peer. */
  syncAfter(): Promise<unknown>;
  /** Local RL10 bridge for peer-scoped RPC/query/tombstone execution and session-owner lookup. */
  rl10: {
    readonly peerRpcSupported: boolean;
    sessionOwners(sessionId: string): readonly string[] | null;
    peerRpc(
      peerRef: string,
      msg: PeerActMessage,
      fingerprint: string,
    ): { ok: true } | { ok: false; code: string; message: string };
    peerQuery(peerRef: string, opId: string, opCreated?: string): Promise<QueryAnswer>;
    peerTombstone(peerRef: string, opId: string, opCreated?: string): Promise<QueryAnswer>;
    onPeerResult(listener: (result: RpcResult) => void): () => void;
    restate(): void;
  };
  now(): number;
  log(line: string): void;
};

type ActivePeer = {
  readonly peerRef: string;
  readonly peerPub: string;
  readonly peerCert?: Signed<MachineCert>;
  readonly channel: Channel;
  verifiedEpoch: number;
};

class PeerCarrierDuplex implements ByteDuplex {
  #onBytes: ((bytes: Uint8Array) => void) | null = null;
  #onClose: ((reason: string) => void) | null = null;
  readonly #queued: Uint8Array[] = [];
  #closed = false;

  constructor(
    private readonly sendFn: (bytes: Uint8Array) => void,
    private readonly closeFn: () => void,
    first?: Uint8Array,
  ) {
    if (first !== undefined) this.#queued.push(first);
  }

  send(bytes: Uint8Array): void {
    if (this.#closed) return;
    this.sendFn(bytes);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.closeFn();
    this.#onClose?.('closed');
  }

  onBytes(fn: (bytes: Uint8Array) => void): void {
    this.#onBytes = fn;
    while (this.#queued.length > 0 && !this.#closed) fn(this.#queued.shift()!);
  }

  onClose(fn: (reason: string) => void): void {
    this.#onClose = fn;
  }

  deliver(bytes: Uint8Array): void {
    if (this.#closed) return;
    if (this.#onBytes) this.#onBytes(bytes);
    else this.#queued.push(bytes);
  }

  end(reason: string): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#onClose?.(reason);
  }
}

export class PeerRpc {
  readonly presence = new PeerPresenceTracker();
  readonly #ctx: PeerRpcContext;
  readonly #carriers = new Map<number, PeerCarrierDuplex>();
  readonly #active = new Set<ActivePeer>();
  // The ledger id survives retries; the nonce selects just one channel and attempt.
  readonly #pendingOps = new Map<string, Map<string, { active: ActivePeer; opId: string }>>();
  readonly #unsubscribeResult: () => void;
  #lastSyncAt = -Infinity;
  #discovering?: Promise<unknown>;
  #standingEpoch = 0;
  #stopped = false;
  readonly #pool = new PeerRelayPool();
  readonly #settingsTimer: ReturnType<typeof setInterval>;

  constructor(ctx: PeerRpcContext) {
    this.#ctx = ctx;
    this.#unsubscribeResult = ctx.rl10.onPeerResult((result) => this.#onRpcResult(result));
    this.#settingsTimer = setInterval(() => {
      if (this.presence.peersSupported && this.#ctx.policy().ceiling === 'settings') this.publishStatus();
    }, 15_000);
    this.#settingsTimer.unref();
  }

  /** Effective resolved ceiling (`settings` resolved to settings.json `defaultMode`). */
  effectiveCeiling(): string {
    const p = this.#ctx.policy();
    return p.ceiling === 'settings' ? this.#ctx.settingsMode() : p.ceiling;
  }

  /** Pushes `peer-status` up RL1 when connected with `peers` capability and anything changed. */
  publishStatus(): void {
    const p = this.#ctx.policy();
    const frame = this.presence.nextStatus({
      sminosPeerRpc: this.#ctx.rl10.peerRpcSupported,
      readOnly: p.read_only,
      allowPeerRpc: allowsPeerRpc(p),
      ceiling: this.effectiveCeiling(),
    });
    if (frame !== null) this.#ctx.sendHub(frame);
  }

  hubWelcomed(capabilities: readonly string[]): void {
    this.presence.welcomed(capabilities.includes('peers'));
    this.publishStatus();
    this.#ctx.rl10.restate();
  }

  hubEnded(): void {
    this.presence.ended();
    this.#ctx.rl10.restate();
  }

  hubMachines(frame: MachinesAllFrame | MachinesDeltaFrame): void {
    if (!this.presence.apply(frame)) return;
    this.#ctx.rl10.restate();
    const entries = frame.t === 'machines-all' ? frame.machines : [frame.machine];
    void this.#discover(entries).catch((error) => this.#ctx.log(`endpoint: peer discovery failed: ${String(error)}`));
  }

  async #discover(entries: MachinePresence[]): Promise<void> {
    const org = this.#ctx.org();
    if (!org || !entries.length || this.#ctx.now() - this.#lastSyncAt < SYNC_COOLDOWN_MS) return;
    const { machines } = await directoryMachines(org.head().state, org.certificates(), new Date(this.#ctx.now()));
    const known = new Set(machines.map((m) => m.ref));
    if (entries.some((entry) => !known.has(entry.ref))) await this.#syncUnknown();
  }

  async #syncUnknown(): Promise<void> {
    if (this.#discovering) {
      await this.#discovering;
      return;
    }
    const now = this.#ctx.now();
    if (this.#stopped || now - this.#lastSyncAt < SYNC_COOLDOWN_MS) return;
    this.#lastSyncAt = now;
    this.#discovering = this.#ctx.syncAfter();
    try {
      await this.#discovering;
    } finally {
      this.#discovering = undefined;
    }
  }

  policyMoved(): void {
    this.#standingEpoch++;
    this.publishStatus();
    this.#ctx.rl10.restate();
    void this.recheckActive();
  }

  adopted(): void {
    this.#standingEpoch++;
    this.#pool.recheck((ref, identity, pub) => this.#authorizeInitiator(identity, ref, pub));
    void this.recheckActive();
  }

  closeAll(reason: string): void {
    this.#standingEpoch++;
    this.#pool.closeAll(reason);
    this.#pendingOps.clear();
    for (const active of [...this.#active]) {
      this.#active.delete(active);
      active.channel.close(reason);
    }
    for (const carrier of [...this.#carriers.values()]) carrier.end(reason);
    this.#carriers.clear();
  }

  stop(): void {
    this.#stopped = true;
    clearInterval(this.#settingsTimer);
    this.#unsubscribeResult();
    this.closeAll('stopping');
  }

  // ---- Incoming peer-machine RL2 channels (target side) ---------------------------------------------------------

  /** Wraps a device `ChannelHandler` so `p1` opens route here and everything else (`h1`) goes to device `Channels`. */
  wrapRelayedChannels(
    link: { sendChannel(channel: number, payload: Uint8Array): boolean; closeChannel(channel: number): void },
    deviceHandler: ChannelHandler,
  ): ChannelHandler {
    return {
      opened: (number, payload) => {
        if (!isPeerChannelOpen(payload)) return deviceHandler.opened(number, payload);
        const carrier = new PeerCarrierDuplex(
          (bytes) => {
            if (!link.sendChannel(number, bytes)) carrier.end('endpoint-gone');
          },
          () => {
            if (this.#carriers.get(number) !== carrier) return;
            this.#carriers.delete(number);
            link.closeChannel(number);
          },
          payload,
        );
        this.#carriers.set(number, carrier);
        void this.#accept(number, carrier);
      },
      data: (number, payload) => {
        const carrier = this.#carriers.get(number);
        if (carrier !== undefined) return carrier.deliver(payload);
        deviceHandler.data(number, payload);
      },
      closed: (number, reason: ChannelCloseReason | null) => {
        const carrier = this.#carriers.get(number);
        if (carrier !== undefined) {
          this.#carriers.delete(number);
          return carrier.end(reason ?? 'closed');
        }
        deviceHandler.closed(number, reason);
      },
    };
  }

  async #accept(number: number, io: PeerCarrierDuplex): Promise<void> {
    const identity = this.#ctx.identity();
    const org = this.#ctx.org();
    if (identity === null || org === null) {
      io.close();
      return;
    }
    let accepted: { channel: Channel; peer: { peer: string; pub: string; cert?: Signed<MachineCert> } };
    try {
      accepted = await acceptPeerChannel(io, identity, org, { now: () => new Date(this.#ctx.now()) });
    } catch (error) {
      this.#ctx.log(`endpoint: peer channel ${number} refused handshake: ${error instanceof Error ? error.message : String(error)}`);
      io.close();
      return;
    }
    const { channel, peer } = accepted;
    const active: ActivePeer = {
      verifiedEpoch: this.#standingEpoch,
      peerRef: peer.peer,
      peerPub: peer.pub,
      ...(peer.cert === undefined ? {} : { peerCert: peer.cert }),
      channel,
    };
    const epoch = this.#standingEpoch;
    const refusal = await this.#authorizeTarget(active).catch(() => 'unavailable');
    if (refusal || epoch !== this.#standingEpoch || this.#carriers.get(number) !== io || channel.closed) {
      channel.close(refusal ?? 'removed');
      return;
    }
    this.#active.add(active);
    channel.onClose(() => {
      this.#active.delete(active);
      const pending = this.#pendingOps.get(active.peerRef);
      if (!pending) return;
      for (const [nonce, attempt] of pending) if (attempt.active === active) pending.delete(nonce);
      if (!pending.size) this.#pendingOps.delete(active.peerRef);
    });
    channel.onMessage((raw) => {
      void this.#handlePeerMessage(active, raw).catch(() => this.#closeActive(active, 'unavailable'));
    });

    const ready: PeerReadyMessage = {
      t: 'peer-ready',
      ref: identity.ref,
      stateVersion: org.head().state.version,
      capabilities: this.#ctx.rl10.peerRpcSupported ? ['peer-rpc'] : [],
    };
    await channel.send(ready).catch(() => this.#closeActive(active, 'unavailable'));
  }

  async #authorizeTarget(active: ActivePeer): Promise<string | null> {
    const identity = this.#ctx.identity();
    const org = this.#ctx.org();
    if (identity === null || org === null || this.#stopped) return 'not-ready';
    const head = org.head().state;
    const certs = org.certificates();
    const { peerCert, peerRef, peerPub } = active;
    const extraCerts = peerCert ? { ...certs, certs: [...certs.certs, peerCert] } : certs;
    const now = new Date(this.#ctx.now());
    const keys = await machineKeys(head, peerRef, extraCerts, now);
    if (keys.contested || !keys.keys.includes(peerPub)) return 'removed';
    const stale = org.actionsRefusal();
    if (stale !== null) return stale;
    const policy = this.#ctx.policy();
    if (policy.read_only) return 'read-only';
    if (!allowsPeerRpc(policy)) return 'peer-rpc-disabled';
    return (await ownersSubset(head, extraCerts, now, peerRef, identity.ref)) ? null : 'not-owner-subset';
  }

  /** No yield between this fence and the RL10 send: policy/head changes invalidate even pending verifications. */
  #canDispatch(active: ActivePeer, epoch: number): boolean {
    const policy = this.#ctx.policy();
    return this.#active.has(active) && !active.channel.closed && this.#standingEpoch === epoch &&
      this.#ctx.org()?.actionsRefusal() === null && !policy.read_only && allowsPeerRpc(policy);
  }

  async recheckActive(): Promise<void> {
    await Promise.all([...this.#active].map((active) => this.#verifyStanding(active)));
  }

  async #verifyStanding(active: ActivePeer): Promise<void> {
    const epoch = this.#standingEpoch;
    const refusal = await this.#authorizeTarget(active).catch(() => 'unavailable');
    if (epoch !== this.#standingEpoch) return;
    if (refusal !== null) this.#closeActive(active, refusal);
    else active.verifiedEpoch = epoch;
  }

  // An adoption invalidates every pending reply synchronously, before its async standing check can finish.
  async #reply(active: ActivePeer, message: ChannelMessage): Promise<void> {
    while (this.#active.has(active) && !active.channel.closed) {
      if (active.verifiedEpoch === this.#standingEpoch) return active.channel.send(message);
      await this.#verifyStanding(active);
    }
  }

  #closeActive(active: ActivePeer, reason: string): void {
    this.#active.delete(active);
    active.channel.close(reason);
  }

  async #handlePeerMessage(active: ActivePeer, raw: ChannelMessage): Promise<void> {
    const parsed = readPeerMessage(raw);
    if (parsed.ok === false) {
      this.#closeActive(active, 'malformed');
      return;
    }
    if (parsed.ok === 'unknown') return;
    const msg: PeerMessage = parsed.message;
    switch (msg.t) {
      case 'ping':
        await this.#reply(active, { t: 'pong' });
        return;
      case 'pong':
      case 'peer-ready':
      case 'peer-ack':
      case 'peer-done':
      case 'peer-queried':
      case 'peer-tombstoned':
        return;
      case 'state': {
        await this.#ctx.adopt(msg.states, msg.transitions ?? []);
        await this.recheckActive();
        return;
      }
      case 'peer-act':
        await this.#handlePeerAct(active, msg);
        return;
      case 'peer-query':
      case 'peer-tombstone': {
        const epoch = this.#standingEpoch;
        const query = msg.t === 'peer-query';
        const refusal = await this.#authorizeTarget(active);
        if (refusal) return this.#closeActive(active, refusal);
        if (!this.#canDispatch(active, epoch)) return this.#closeActive(active, 'removed');
        const lookup = () => this.#ctx.rl10.peerQuery(active.peerRef, msg.opId, msg.opCreated);
        let answer = query ? await lookup() : await this.#ctx.rl10.peerTombstone(active.peerRef, msg.opId, msg.opCreated);
        if (!query && answer.ok === true) {
          answer = { ok: true, state: 'tombstoned' };
        } else if (terminalLedger(answer.state) && !record(answer.outcome)) {
          // Older sminos versions report only the winning state and binding on a lost tombstone race.
          if (!this.#canDispatch(active, epoch)) return this.#closeActive(active, 'removed');
          const winner = query ? null : await lookup().catch(() => null);
          answer = winner && winner.state === answer.state && record(winner.outcome)
            ? { state: winner.state, outcome: winner.outcome }
            : { state: 'unavailable' };
        }
        await this.#reply(active, {
          t: query ? 'peer-queried' : 'peer-tombstoned',
          opId: msg.opId,
          ...(!query ? { ok: answer.ok === true } : {}),
          state: answer.state,
          ...(answer.outcome !== undefined ? { outcome: answer.outcome } : {}),
        });
        return;
      }
    }
  }

  async #handlePeerAct(active: ActivePeer, msg: PeerActMessage): Promise<void> {
    const refuse = (code: string, message: string) =>
      this.#reply(active, { t: 'peer-ack', opId: msg.opId, state: 'refused', code, message });
    const epoch = this.#standingEpoch;
    const identity = this.#ctx.identity();
    if (identity === null) return refuse('unavailable', 'endpoint identity unavailable');
    const invalid = validateAction(msg, this.#ctx.now());
    if (invalid) return refuse(invalid.code, invalid.message);
    const authRefusal = await this.#authorizeTarget(active);
    if (authRefusal !== null) return refuse(authRefusal, `target refused peer RPC: ${authRefusal}`);
    if (!this.#ctx.rl10.peerRpcSupported) {
      return refuse('sminos-no-peer-rpc', 'target sminos daemon is not connected or lacks peer-rpc support');
    }
    if (msg.rpc === 'peer.spawn') {
      const effectiveMode = msg.args.permission_mode ?? 'auto';
      msg = { ...msg, args: { ...msg.args, permission_mode: effectiveMode } };
    }
    const fingerprint = await peerActionFingerprint({ rpc: msg.rpc, project: msg.project, peer: active.peerRef, target: identity.ref, args: msg.args });
    if (msg.rpc === 'peer.spawn' && aboveCeiling(msg.args.permission_mode, this.#ctx.policy(), () => this.#ctx.settingsMode())) {
      return refuse('ceiling', `requested permission mode exceeds target ceiling (${this.effectiveCeiling()})`);
    }
    const pending = this.#pendingOps.get(active.peerRef) ?? new Map<string, { active: ActivePeer; opId: string }>();
    if (pending.has(msg.nonce)) return refuse('malformed', 'duplicate attempt nonce');
    if (!this.#canDispatch(active, epoch)) return this.#closeActive(active, 'removed');
    const dispatched = this.#ctx.rl10.peerRpc(active.peerRef, msg, fingerprint);
    if (!dispatched.ok) return refuse(dispatched.code, dispatched.message);
    pending.set(msg.nonce, { active, opId: msg.opId });
    this.#pendingOps.set(active.peerRef, pending);
    await this.#reply(active, { t: 'peer-ack', opId: msg.opId, state: 'accepted' });
  }

  #onRpcResult(result: RpcResult): void {
    if (result.peer === undefined || result.opId === undefined) return;
    const pending = this.#pendingOps.get(result.peer);
    const attempt = pending?.get(result.nonce);
    if (!pending || !attempt || attempt.opId !== result.opId) return;
    pending.delete(result.nonce);
    if (!pending.size) this.#pendingOps.delete(result.peer);
    const { active } = attempt;
    if (!this.#active.has(active) || active.channel.closed) return;
    void this.#reply(active, { t: 'peer-done', opId: result.opId, outcome: result.outcome })
      .catch(() => this.#closeActive(active, 'unavailable'));
  }

  // ---- Local RL10 peer-hello door (initiator side) --------------------------------------------------------------

  handleDoorHello(connection: Rl10Connection): void {
    const identity = this.#ctx.identity();
    connection.send({
      t: 'peer-welcome',
      protocol: RL10_PROTOCOL,
      capabilities: ['peer-caller'], // G8: recovery holds the caller to the same session-owner check as dispatch
      ref: identity?.ref ?? null,
      name: identity?.name ?? null,
      hub_connected: this.presence.ready,
      peers_supported: this.presence.peersSupported,
    });
  }

  /** Check both ends of the authenticated session against one current head, including the key, not just its ref. */
  async #authorizeInitiator(identity: PeerMachineIdentity, ref: string, pub?: string, session?: string): Promise<number> {
    const epoch = this.#standingEpoch;
    const org = this.#ctx.org();
    const local = this.#ctx.identity();
    if (this.#stopped || !org || !local || local.ref !== identity.ref || local.org !== identity.org || local.key.pub !== identity.key.pub) {
      throw new PeerCallError('removed', 'local identity changed');
    }
    const head = org.head().state;
    const certs = org.certificates();
    const now = new Date(this.#ctx.now());
    const [self, target, eligible] = await Promise.all([
      machineKeys(head, identity.ref, certs, now),
      machineKeys(head, ref, certs, now),
      ownersSubset(head, certs, now, identity.ref, ref),
    ]);
    if (self.contested || !self.keys.includes(identity.key.pub) || target.contested ||
        !target.keys.length || (pub !== undefined && !target.keys.includes(pub))) {
      throw new PeerCallError('removed', 'machine key no longer stands');
    }
    if (!eligible) throw new PeerCallError('not-owner-subset', 'machine is not owner-eligible for target');
    if (session) {
      const owners = this.#ctx.rl10.sessionOwners(session);
      if (!owners) throw new PeerCallError('session-unknown', 'calling session is not a current local member');
      if (!(await sessionOwnersSubset(head, certs, now, identity.ref, owners, ref))) {
        throw new PeerCallError('not-owner-subset', 'calling session has an owner outside target owners');
      }
      const current = this.#ctx.rl10.sessionOwners(session);
      if (!current || current.length !== owners.length || current.some((owner, i) => owner !== owners[i])) {
        throw new PeerCallError('session-unknown', 'calling session changed before dispatch');
      }
    }
    if (epoch !== this.#standingEpoch || this.#ctx.org() !== org) throw new PeerCallError('removed', 'local standing changed');
    return epoch;
  }

  async handleDoorFrame(connection: Rl10Connection, frame: Frame): Promise<void> {
    const id = typeof frame.id === 'string' ? frame.id : undefined;
    const opId = typeof frame.opId === 'string' ? frame.opId : '';
    const action = frame.t === 'peer-rpc';
    const tombstone = frame.t === 'peer-tombstone';
    const recovery = tombstone || frame.t === 'peer-query';
    const pinnedAction = action && frame.targetRef !== undefined;
    let targetRef = (recovery || pinnedAction) && isMachineRef(frame.targetRef) ? frame.targetRef : null;
    let dispatched = false;
    let answered = false;
    const result = (state: string, fields: Record<string, unknown> = {}) => {
      if (answered || connection.closed) return;
      answered = true;
      connection.send({
        t: 'peer-result', id, opId, ...(targetRef ? { targetRef } : {}),
        ...(tombstone ? { ok: false } : {}), state, ...fields,
      });
    };
    const refuse = (code: string, message: string) => result('refused', { code, message });
    if (!action && !recovery) return refuse('unknown-frame', 'unsupported peer door frame');
    if (!OP_ID.test(opId) || !isIsoMillis(frame.opCreated)) return refuse('malformed', 'invalid opId or opCreated');
    const opCreated = frame.opCreated;
    if (pinnedAction && !targetRef) return refuse('malformed', 'invalid targetRef');
    const target = pinnedAction ? targetRef : action ? frame.target : targetRef;
    if (typeof target !== 'string' || !target.trim()) return refuse('malformed', action ? 'missing target' : 'invalid targetRef');
    const timeout = typeof frame.timeoutMs === 'number' && Number.isFinite(frame.timeoutMs) && frame.timeoutMs > 0
      ? Math.min(300_000, frame.timeoutMs) : action ? PEER_RPC_TIMEOUT_MS : PEER_QUERY_TIMEOUT_MS;
    const controller = new AbortController();
    const signal = connection.signal ? AbortSignal.any([connection.signal, controller.signal]) : controller.signal;
    const budget = { deadlineMs: Date.now() + timeout, signal };
    const timer = setTimeout(() => controller.abort(new PeerCallError('timeout', 'peer request timed out')), timeout);
    timer.unref();
    try {
      const identity = this.#ctx.identity();
      const hub = this.#ctx.target();
      const org = this.#ctx.org();
      if (this.#stopped || !identity || !hub || !org) throw new PeerCallError('not-enrolled', 'endpoint is not enrolled or ready');
      const ref = await bounded(this.#resolveTargetRef(action ? target.trim() : target, recovery || pinnedAction), budget);
      if (!ref) throw new PeerCallError('unknown-machine', 'unknown target machine');
      targetRef = ref;
      if (ref === identity.ref) throw new PeerCallError('wrong-machine', 'cannot peer-RPC self');
      if (!this.presence.hubConnected) throw new PeerCallError('hub-disconnected', 'endpoint is disconnected from the hub');
      if (!this.presence.peersSupported) throw new PeerCallError('hub-updating', 'hub does not advertise peer relay capability');
      const caller = frame.caller;
      if (caller !== undefined && (!record(caller) || (caller.session !== undefined && !nonempty(caller.session)))) {
        return refuse('malformed', 'invalid caller');
      }
      const session = record(caller) && typeof caller.session === 'string' ? caller.session : undefined;
      await bounded(this.#authorizeInitiator(identity, ref, undefined, session), budget);
      const lane = recovery ? 'ledger' : frame.rpc === 'peer.stop' ? 'stop' : 'spawn';
      await this.#pool.use({ ref, hub, identity, org, now: () => new Date(this.#ctx.now()) }, lane, budget, async ({ channel, capabilities, next, identity: authenticated }) => {
        // A queued call or p2 catch-up may have moved the head. Reauthorize the actual channel before sending.
        const authorize = () => this.#authorizeInitiator(authenticated, ref, channel.responderPub, session);
        const epoch = await authorize();
        if (channel.closed || this.#stopped || epoch !== this.#standingEpoch) throw new PeerCallError('removed', 'local standing changed');
        if (!capabilities.includes('peer-rpc')) throw new PeerCallError('sminos-no-peer-rpc', 'target lacks peer-rpc support');
        if (action) {
          if ((frame.rpc !== 'peer.spawn' && frame.rpc !== 'peer.stop') || !record(frame.args) ||
              (frame.project !== undefined && typeof frame.project !== 'string') ||
              (frame.created !== undefined && !isIsoMillis(frame.created))) return refuse('malformed', 'invalid action');
          const act: PeerActMessage = {
            t: 'peer-act', opId, opCreated,
            created: typeof frame.created === 'string' ? frame.created : new Date(this.#ctx.now()).toISOString(),
            nonce: randomBytes(16).toString('base64url'),
            rpc: frame.rpc,
            ...(typeof frame.project === 'string' ? { project: frame.project } : {}),
            args: frame.args,
          };
          remaining(budget);
          dispatched = true;
          await channel.send(act);
          const ack = await next(Math.min(remaining(budget), PEER_QUERY_TIMEOUT_MS));
          if (ack.t !== 'peer-ack' || ack.opId !== opId) throw new PeerCallError('protocol', 'expected peer-ack');
          if (ack.state === 'refused') return refuse(ack.code, ack.message);
          const done = await next(remaining(budget));
          if (done.t !== 'peer-done' || done.opId !== opId) throw new PeerCallError('protocol', 'expected peer-done');
          // Local membership can change without moving the org head. Check it again before releasing an outcome.
          if (session) await authorize();
          const outcome = done.outcome;
          if (record(outcome)) {
            if (outcome.state === 'done' && 'result' in outcome) return result('done', { outcome });
            const error = outcome.state === 'refused' && outcome.error === undefined ? outcome : outcome.error;
            if ((outcome.state === 'failed' || outcome.state === 'refused') && record(error) &&
                nonempty(error.code) && typeof error.message === 'string') {
              return result(outcome.state, { outcome, code: error.code, message: error.message });
            }
          }
          throw new PeerCallError('protocol', 'invalid peer-done outcome');
        }
        remaining(budget);
        await channel.send({ t: frame.t, opId, opCreated });
        const answer = await next(remaining(budget));
        if ((answer.t !== 'peer-queried' && answer.t !== 'peer-tombstoned') || answer.opId !== opId ||
            (answer.t === 'peer-tombstoned') !== tombstone) throw new PeerCallError('protocol', 'unexpected ledger reply');
        if (answer.t === 'peer-tombstoned' && answer.ok) return result('tombstoned', { ok: true });
        let outcome = answer.outcome;
        if (terminalLedger(answer.state) && !record(outcome)) {
          if (!tombstone) return result('unavailable');
          // A pre-upgrade endpoint may itself have forwarded a lost race without looking up its winner.
          if (session) await authorize();
          if (epoch !== this.#standingEpoch) return result('unavailable');
          remaining(budget);
          await channel.send({ t: 'peer-query', opId, opCreated });
          const winner = await next(remaining(budget));
          if (winner.t !== 'peer-queried' || winner.opId !== opId || winner.state !== answer.state || !record(winner.outcome)) {
            throw new PeerCallError('protocol', 'missing durable ledger verdict');
          }
          outcome = winner.outcome;
        }
        if (answer.t === 'peer-tombstoned' && !['done', 'in-progress', 'refused', 'expired', 'unavailable'].includes(answer.state)) {
          throw new PeerCallError('protocol', 'invalid tombstone state');
        }
        if (session && outcome !== undefined) await authorize();
        return result(answer.state, {
          ...(answer.t === 'peer-tombstoned' ? { ok: answer.ok } : {}),
          ...(outcome !== undefined ? { outcome } : {}),
        });
      });
    } catch (error) {
      const code = error instanceof PeerCallError ? error.code : error instanceof ChannelError ? error.reason : 'peer-failed';
      const message = error instanceof Error ? error.message : String(error);
      result(dispatched ? 'unknown' : recovery || code === 'hub-updating' ? 'unavailable' : 'refused', { code, message });
    } finally {
      clearTimeout(timer);
    }
  }

  async #resolveTargetRef(target: string, pinned: boolean): Promise<string | null> {
    const find = async () => {
      const org = this.#ctx.org();
      if (!org) return null;
      const { machines } = await directoryMachines(org.head().state, org.certificates(), new Date(this.#ctx.now()));
      if (machines.some((m) => m.ref === target)) return target;
      if (pinned) return null;
      const key = machineNameKey(target);
      return machines.find((m) => machineNameKey(m.name) === key)?.ref ?? null;
    };
    const first = await find();
    if (first) return first;
    await this.#syncUnknown();
    return find();
  }
}

const terminalLedger = (state: string) => state === 'done' || state === 'refused';
const PROJECT = /^[A-Za-z0-9._-]{1,64}$/;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const SPAWN = new Set(['alias', 'task', 'cwd', 'origin', 'remote', 'channel', 'worktree', 'brief', 'model', 'effort', 'permission_mode', 'channels', 'no_channel', 'agent', 'by', 'thread', 'org']);
const STOP = new Set(['mode', 'session', 'thread', 'project', 'force', 'purge']);
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nonempty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

function validateAction(msg: PeerActMessage, now: number): { code: string; message: string } | null {
  // readPeerMessage already requires a plain args object, ISO millisecond timestamps and an OP_ID.
  const created = Date.parse(msg.created);
  const opCreated = Date.parse(msg.opCreated);
  if (Math.abs(now - created) > FRESH_MS) return { code: 'stale', message: 'peer action is not fresh' };
  if (now - opCreated > OP_HORIZON_S * 1000) return { code: 'expired', message: 'operation is outside the ledger horizon' };
  const malformed = (message: string) => ({ code: 'malformed', message });
  if (opCreated > created + FRESH_MS) return malformed('opCreated is later than created');
  const { args, project } = msg;
  const spawn = msg.rpc === 'peer.spawn';
  const allowed = spawn ? SPAWN : STOP;
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) return { code: 'spec-field', message: 'unsupported ' + msg.rpc + ' field: ' + key };
  }
  if (project && !PROJECT.test(project)) return malformed('invalid project');
  if (!project && (spawn ? ![args.cwd, args.origin, args.remote].some(nonempty) : project !== '')) return malformed('missing project');
  if (spawn) {
    if (!nonempty(args.task) || Buffer.byteLength(args.task) > 256 * 1024) return malformed('invalid task');
    for (const key of ['alias', 'cwd', 'model', 'effort', 'permission_mode', 'agent', 'org']) {
      if (args[key] !== undefined && typeof args[key] !== 'string') return malformed('invalid ' + key);
    }
    if (args.no_channel !== undefined && typeof args.no_channel !== 'boolean') return malformed('invalid no_channel');
    for (const key of ['origin', 'remote']) {
      if (args[key] != null && typeof args[key] !== 'string') return malformed('invalid ' + key);
    }
    const validChannelItem = (entry: unknown) =>
      nonempty(entry) || (record(entry) && nonempty(entry.id) && (entry.name === undefined || typeof entry.name === 'string') &&
        Object.keys(entry).every((key) => key === 'id' || key === 'name'));
    if (args.channel != null && typeof args.channel !== 'string' && (!Array.isArray(args.channel) || !args.channel.every(validChannelItem))) {
      return malformed('invalid channel');
    }
    const { channels, thread } = args;
    if (channels != null && (!Array.isArray(channels) || !channels.every(validChannelItem))) return malformed('invalid channels');
    if (thread != null && typeof thread !== 'string' && (!record(thread) ||
      !Object.entries(thread).every(([k, v]) => (k === 'report_to' || k === 'by_agent') && typeof v === 'string'))) return malformed('invalid thread');
    if (args.by != null && !record(args.by)) return malformed('invalid by');
    for (const key of ['brief', 'worktree']) {
      if (args[key] !== undefined && typeof args[key] !== 'boolean' && typeof args[key] !== 'string') return malformed('invalid ' + key);
    }
  } else {
    if (args.mode !== 'halt' && args.mode !== 'retire') return malformed('invalid stop mode');
    if (!nonempty(args.session) || !UUID.test(args.session) || (args.thread !== undefined && typeof args.thread !== 'string')) return malformed('invalid session or thread');
    if (args.project !== undefined && args.project !== project) return malformed('invalid stop project');
    for (const key of ['force', 'purge']) {
      if (args[key] !== undefined && typeof args[key] !== 'boolean') return malformed('invalid ' + key);
    }
  }
  return null;
}
