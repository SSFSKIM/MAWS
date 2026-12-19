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
import { WebSocket } from 'ws';
import {
  acceptPeerChannel,
  ChannelError,
  connectPeerChannel,
  decodeChannelFrame,
  directoryMachines,
  encodeChannelFrame,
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
  type PeerRpcName,
  type PeerStatusFrame,
  type Signed,
  type MachineCert,
} from 'org-protocol';
import type { ChannelHandler, HubTarget } from './hub-link';
import { aboveCeiling, allowsPeerRpc, type Policy } from './policy';
import { OP_ID, type QueryAnswer, type RpcResult } from './rl10/link';
import { RL10_PROTOCOL, type Frame, type Rl10Connection } from './rl10/server';

const PEER_OPEN_MS = 10_000;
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
  #peersSupported = false;
  readonly #machines = new Map<string, { rev: number; presence: MachinePresence }>();
  #lastStatusJson: string | null = null;

  get hubConnected(): boolean {
    return this.#hubConnected;
  }

  get peersSupported(): boolean {
    return this.#peersSupported;
  }

  welcomed(peersSupported: boolean): void {
    this.#hubConnected = true;
    this.#peersSupported = peersSupported;
    this.#machines.clear();
    this.#lastStatusJson = null;
  }

  ended(): void {
    this.#hubConnected = false;
    this.#peersSupported = false;
    this.#machines.clear();
    this.#lastStatusJson = null;
  }

  /** Applies a `machines-all` snapshot or monotonic-`rev` `machines` delta; returns true when state moved. */
  apply(frame: MachinesAllFrame | MachinesDeltaFrame): boolean {
    if (frame.t === 'machines-all') {
      this.#machines.clear();
      for (const m of frame.machines) {
        this.#machines.set(m.ref, { rev: frame.rev, presence: m });
      }
      return true;
    }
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
  syncNow(): Promise<unknown>;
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
    onResult(listener: (result: RpcResult) => void): () => void;
    restate(): void;
  };
  now(): number;
  log(line: string): void;
};

type ActivePeer = {
  readonly key: string;
  readonly peerRef: string;
  readonly peerPub: string;
  readonly peerCert?: Signed<MachineCert>;
  readonly channel: Channel;
  readonly pendingOps: Set<string>;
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
  readonly #unsubscribeResult: () => void;
  #lastSyncAt = 0;

  constructor(ctx: PeerRpcContext) {
    this.#ctx = ctx;
    this.#unsubscribeResult = ctx.rl10.onResult((result) => this.#onRpcResult(result));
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
    if (this.presence.apply(frame)) this.#ctx.rl10.restate();
  }

  sminosMoved(): void {
    this.publishStatus();
    this.#ctx.rl10.restate();
  }

  policyMoved(): void {
    this.publishStatus();
    this.#ctx.rl10.restate();
    void this.recheckActive();
  }

  adopted(): void {
    void this.recheckActive();
  }

  closeAll(reason: string): void {
    for (const active of [...this.#active]) {
      this.#active.delete(active);
      active.channel.close(reason);
    }
    for (const carrier of [...this.#carriers.values()]) carrier.end(reason);
    this.#carriers.clear();
  }

  stop(): void {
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
    const refusal = await this.#authorizeTarget(peer.peer);
    if (refusal !== null) {
      this.#ctx.log(`endpoint: peer channel ${number} from ${peer.peer} refused: ${refusal}`);
      channel.close(refusal);
      return;
    }
    const active: ActivePeer = {
      key: `peer:${number}`,
      peerRef: peer.peer,
      peerPub: peer.pub,
      ...(peer.cert === undefined ? {} : { peerCert: peer.cert }),
      channel,
      pendingOps: new Set(),
    };
    this.#active.add(active);
    channel.onClose(() => this.#active.delete(active));
    channel.onMessage((raw) => void this.#handlePeerMessage(active, raw));

    const ready: PeerReadyMessage = {
      t: 'peer-ready',
      ref: identity.ref,
      stateVersion: org.head().state.version,
      capabilities: this.#ctx.rl10.peerRpcSupported ? ['peer-rpc'] : [],
    };
    channel.send(ready);
  }

  async #authorizeTarget(peerRef: string): Promise<string | null> {
    const identity = this.#ctx.identity();
    const org = this.#ctx.org();
    if (identity === null || org === null) return 'not-ready';
    const stale = org.actionsRefusal();
    if (stale !== null) return stale;
    const policy = this.#ctx.policy();
    if (policy.read_only) return 'read-only';
    if (!allowsPeerRpc(policy)) return 'peer-rpc-disabled';
    const ok = await ownersSubset(org.head().state, org.certificates(), new Date(this.#ctx.now()), peerRef, identity.ref);
    if (!ok) return 'not-owner-subset';
    return null;
  }

  async recheckActive(): Promise<void> {
    const identity = this.#ctx.identity();
    const org = this.#ctx.org();
    const now = new Date(this.#ctx.now());
    for (const active of [...this.#active]) {
      if (identity === null || org === null) {
        this.#closeActive(active, 'removed');
        continue;
      }
      const head = org.head().state;
      const certs = org.certificates();
      const extraCerts = active.peerCert === undefined ? certs : { ...certs, certs: [...certs.certs, active.peerCert] };
      const keys = await machineKeys(head, active.peerRef, extraCerts, now);
      if (keys.contested || !keys.keys.includes(active.peerPub)) {
        this.#closeActive(active, 'removed');
        continue;
      }
      const refusal = await this.#authorizeTarget(active.peerRef);
      if (refusal !== null) this.#closeActive(active, refusal);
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
        active.channel.send({ t: 'pong' });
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
      case 'peer-query': {
        if (!OP_ID.test(msg.opId)) {
          active.channel.send({ t: 'peer-queried', opId: msg.opId, state: 'unavailable' });
          return;
        }
        const answer = await this.#ctx.rl10.peerQuery(active.peerRef, msg.opId, msg.opCreated);
        active.channel.send({
          t: 'peer-queried',
          opId: msg.opId,
          state: answer.state,
          ...(answer.outcome !== undefined ? { outcome: answer.outcome } : {}),
        });
        return;
      }
      case 'peer-tombstone': {
        if (!OP_ID.test(msg.opId)) {
          active.channel.send({ t: 'peer-tombstoned', opId: msg.opId, ok: false, state: 'unavailable' });
          return;
        }
        const answer = await this.#ctx.rl10.peerTombstone(active.peerRef, msg.opId, msg.opCreated);
        active.channel.send({
          t: 'peer-tombstoned',
          opId: msg.opId,
          ok: answer.ok === true,
          state: answer.state,
          ...(answer.outcome !== undefined ? { outcome: answer.outcome } : {}),
        });
        return;
      }
    }
  }

  async #handlePeerAct(active: ActivePeer, msg: PeerActMessage): Promise<void> {
    const refuse = (code: string, message: string) => {
      active.channel.send({ t: 'peer-ack', opId: msg.opId, state: 'refused', code, message });
    };
    const identity = this.#ctx.identity();
    if (identity === null) return refuse('unavailable', 'endpoint identity unavailable');
    if (!OP_ID.test(msg.opId)) return refuse('malformed', 'invalid opId');
    const authRefusal = await this.#authorizeTarget(active.peerRef);
    if (authRefusal !== null) return refuse(authRefusal, `target refused peer RPC: ${authRefusal}`);
    if (!this.#ctx.rl10.peerRpcSupported) {
      return refuse('sminos-no-peer-rpc', 'target sminos daemon is not connected or lacks peer-rpc support');
    }
    if (msg.rpc === 'peer.spawn') {
      const policy = this.#ctx.policy();
      if (aboveCeiling(msg.args.permission_mode, policy, () => this.#ctx.settingsMode())) {
        return refuse('ceiling', `requested permission mode exceeds target ceiling (${this.effectiveCeiling()})`);
      }
    }
    const fingerprint = await peerActionFingerprint({ rpc: msg.rpc, project: msg.project, peer: active.peerRef, target: identity.ref, args: msg.args });
    active.pendingOps.add(msg.opId);
    const dispatched = this.#ctx.rl10.peerRpc(active.peerRef, msg, fingerprint);
    if (!dispatched.ok) {
      active.pendingOps.delete(msg.opId);
      return refuse(dispatched.code, dispatched.message);
    }
    active.channel.send({ t: 'peer-ack', opId: msg.opId, state: 'accepted' });
  }

  #onRpcResult(result: RpcResult): void {
    if (result.peer === undefined || result.opId === undefined) return;
    for (const active of this.#active) {
      if (active.peerRef === result.peer && active.pendingOps.has(result.opId)) {
        active.pendingOps.delete(result.opId);
        active.channel.send({ t: 'peer-done', opId: result.opId, outcome: result.outcome });
      }
    }
  }

  // ---- Local RL10 peer-hello door (initiator side) --------------------------------------------------------------

  handleDoorHello(connection: Rl10Connection): void {
    const identity = this.#ctx.identity();
    connection.send({
      t: 'peer-welcome',
      protocol: RL10_PROTOCOL,
      ref: identity?.ref ?? null,
      name: identity?.name ?? null,
      hub_connected: this.presence.hubConnected,
      peers_supported: this.presence.peersSupported,
    });
  }

  async handleDoorFrame(connection: Rl10Connection, frame: Frame): Promise<void> {
    const reqId = typeof frame.id === 'string' ? frame.id : undefined;
    const replyErr = (code: string, message: string) =>
      connection.send({ t: 'peer-error', ...(reqId !== undefined ? { id: reqId } : {}), code, message });
    if (frame.t !== 'peer-rpc' && frame.t !== 'peer-query' && frame.t !== 'peer-tombstone') {
      return replyErr('unknown-frame', `unsupported peer-door frame: ${frame.t}`);
    }
    const rawTarget = typeof frame.target === 'string' ? frame.target.trim() : '';
    if (rawTarget === '') return replyErr('malformed', 'missing target ref or machine name');
    const opId = typeof frame.opId === 'string' ? frame.opId : '';
    const opCreated = typeof frame.opCreated === 'string' ? frame.opCreated : '';
    if (!OP_ID.test(opId)) return replyErr('malformed', 'invalid opId');

    const identity = this.#ctx.identity();
    const hubTarget = this.#ctx.target();
    const org = this.#ctx.org();
    if (identity === null || hubTarget === null || org === null) {
      return replyErr('not-enrolled', 'local endpoint is not enrolled or org state is not ready');
    }
    if (!this.presence.hubConnected) {
      return replyErr('hub-disconnected', 'local endpoint is disconnected from the hub');
    }
    if (!this.presence.peersSupported) {
      return replyErr('hub-no-peers', 'connected hub does not advertise peer relay capability');
    }

    const targetRef = await this.#resolveTargetRef(rawTarget);
    if (targetRef === null) return replyErr('unknown-machine', `unknown target machine: ${rawTarget}`);
    if (targetRef === identity.ref) return replyErr('wrong-machine', 'cannot peer-RPC self');

    const now = new Date(this.#ctx.now());
    const head = org.head().state;
    const certs = org.certificates();
    if (!(await ownersSubset(head, certs, now, identity.ref, targetRef))) {
      return replyErr('not-owner-subset', `machine ${identity.name} is not owner-eligible for target ${rawTarget}`);
    }
    if (frame.t === 'peer-rpc' && typeof frame.session === 'string' && frame.session !== '') {
      const sessOwners = this.#ctx.rl10.sessionOwners(frame.session);
      if (sessOwners !== null && !(await sessionOwnersSubset(head, certs, now, identity.ref, sessOwners, targetRef))) {
        return replyErr('not-owner-subset', `calling session ${frame.session} has an owner outside target ${rawTarget}'s owners`);
      }
    }

    const timeoutMs =
      typeof frame.timeoutMs === 'number' && Number.isFinite(frame.timeoutMs) && frame.timeoutMs > 0
        ? Math.min(300_000, frame.timeoutMs)
        : frame.t === 'peer-rpc'
          ? PEER_RPC_TIMEOUT_MS
          : PEER_QUERY_TIMEOUT_MS;

    try {
      const result = await this.#runPeerCall(hubTarget, identity, org, targetRef, frame, opId, opCreated, timeoutMs);
      connection.send({ ...(reqId !== undefined ? { id: reqId } : {}), ...result });
    } catch (error) {
      if (error instanceof PeerCallError) {
        return replyErr(error.code, error.message);
      }
      if (error instanceof ChannelError) {
        return replyErr(error.reason, error.message);
      }
      return replyErr('peer-failed', error instanceof Error ? error.message : String(error));
    }
  }

  async #resolveTargetRef(rawTarget: string): Promise<string | null> {
    const find = async (): Promise<string | null> => {
      const org = this.#ctx.org();
      if (org === null) return null;
      const { machines } = await directoryMachines(org.head().state, org.certificates(), new Date(this.#ctx.now()));
      const byRef = machines.find((m) => m.ref === rawTarget);
      if (byRef) return byRef.ref;
      const key = machineNameKey(rawTarget);
      const byName = machines.find((m) => machineNameKey(m.name) === key);
      return byName?.ref ?? null;
    };
    const first = await find();
    if (first !== null) return first;
    // Bounded immediate sync on unknown target (freshly enrolled devcloud VM bootstrap, Spec C1).
    const nowMs = this.#ctx.now();
    if (nowMs - this.#lastSyncAt >= SYNC_COOLDOWN_MS) {
      this.#lastSyncAt = nowMs;
      try {
        await this.#ctx.syncNow();
      } catch {
        // ignore transient sync failure; fall through to unknown-machine
      }
      return await find();
    }
    return null;
  }

  async #runPeerCall(
    hubTarget: HubTarget,
    identity: PeerMachineIdentity & { name: string },
    org: OrgView,
    targetRef: string,
    frame: Frame,
    opId: string,
    opCreated: string,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    const wsUrl = hubTarget.hub.replace(/^http/i, (m) => (m.toLowerCase() === 'https' ? 'wss' : 'ws')).replace(/\/$/, '') + `/machine/peer/${encodeURIComponent(targetRef)}`;
    const ws = new WebSocket(wsUrl, {
      headers: {
        'CF-Access-Client-Id': hubTarget.credentials.clientId,
        'CF-Access-Client-Secret': hubTarget.credentials.clientSecret,
      },
      handshakeTimeout: PEER_OPEN_MS,
    });
    const textFrames: Array<Record<string, unknown>> = [];
    const textWaiters: Array<(f: Record<string, unknown>) => void> = [];
    const binListeners = new Set<(raw: Uint8Array) => void>();
    const closeListeners = new Set<(why: string) => void>();
    let wsClosed = false;

    const notifyClose = (why: string) => {
      if (wsClosed) return;
      wsClosed = true;
      for (const fn of closeListeners) fn(why);
      closeListeners.clear();
    };

    try {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => {
          ws.terminate();
          reject(new PeerCallError('hub-timeout', 'timed out opening peer relay socket'));
        }, PEER_OPEN_MS);
        t.unref?.();
        ws.once('open', () => {
          clearTimeout(t);
          resolve();
        });
        ws.once('unexpected-response', (_req, res) => {
          clearTimeout(t);
          const status = res.statusCode ?? 0;
          reject(new PeerCallError(status === 404 ? 'unknown-machine' : `hub-http-${status}`, `hub refused peer relay (${status})`));
        });
        ws.once('error', (err) => {
          clearTimeout(t);
          reject(new PeerCallError('hub-unreachable', err.message));
        });
      });

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
          const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
          for (const fn of binListeners) fn(u8);
        } else {
          try {
            const parsed = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
            const waiter = textWaiters.shift();
            if (waiter) waiter(parsed);
            else textFrames.push(parsed);
          } catch {
            // ignore non-json
          }
        }
      });
      ws.on('close', () => notifyClose('hub-closed'));
      ws.on('error', () => notifyClose('hub-error'));

      // Wait for initial {t: 'presence', online} from target's Relay DO
      const presence = await new Promise<Record<string, unknown>>((resolve, reject) => {
        if (textFrames.length > 0) return resolve(textFrames.shift()!);
        const t = setTimeout(() => reject(new PeerCallError('hub-timeout', 'no presence frame on peer socket')), PEER_OPEN_MS);
        t.unref?.();
        textWaiters.push((f) => {
          clearTimeout(t);
          resolve(f);
        });
        closeListeners.add(() => {
          clearTimeout(t);
          reject(new PeerCallError('hub-closed', 'peer socket closed before presence'));
        });
      });
      if (presence.t !== 'presence' || presence.online !== true) {
        throw new PeerCallError('target-offline', `target machine ${targetRef} is offline`);
      }

      let nextTag = 1;
      const dial = (): ByteDuplex => {
        const tag = nextTag++;
        let assignedId: number | null = null;
        let opened = false;
        const pendingSend: Uint8Array[] = [];
        let onFrame: ((bytes: Uint8Array) => void) | null = null;
        let onClose: ((reason: string) => void) | null = null;
        let closed = false;
        const finish = (reason: string) => {
          if (closed) return;
          closed = true;
          binListeners.delete(onBin);
          closeListeners.delete(finish);
          onClose?.(reason);
        };
        const onBin = (raw: Uint8Array) => {
          const decoded = decodeChannelFrame(raw);
          if (decoded === null) return;
          if (decoded.type === 'open' && decoded.payload.byteLength === 4) {
            const replyTag = new DataView(decoded.payload.buffer, decoded.payload.byteOffset, 4).getUint32(0);
            if (replyTag === tag) {
              assignedId = decoded.channel;
              while (pendingSend.length > 0 && !closed && ws.readyState === WebSocket.OPEN) {
                ws.send(encodeChannelFrame('data', assignedId, pendingSend.shift()!));
              }
            }
            return;
          }
          if (assignedId === null || decoded.channel !== assignedId) return;
          if (decoded.type === 'data') onFrame?.(decoded.payload);
          else if (decoded.type === 'close') finish('channel-closed');
        };
        binListeners.add(onBin);
        closeListeners.add(finish);
        return {
          send(bytes: Uint8Array) {
            if (closed || ws.readyState !== WebSocket.OPEN) return;
            if (!opened) {
              opened = true;
              ws.send(encodeChannelFrame('open', tag, bytes));
            } else if (assignedId === null) {
              pendingSend.push(bytes);
            } else {
              ws.send(encodeChannelFrame('data', assignedId, bytes));
            }
          },
          close() {
            if (!closed && assignedId !== null && ws.readyState === WebSocket.OPEN) {
              ws.send(encodeChannelFrame('close', assignedId, new Uint8Array()));
            }
            finish('closed');
          },
          onBytes(fn) {
            onFrame = fn;
          },
          onClose(fn) {
            onClose = fn;
          },
        };
      };

      const channel = await connectPeerChannel(dial, identity, org, {
        machine: targetRef,
        timeoutMs: Math.min(timeoutMs, PEER_OPEN_MS),
        now: () => new Date(this.#ctx.now()),
      });

      const queuedMsgs: PeerMessage[] = [];
      let closedReason: string | null = null;
      let waiter: { resolve(m: PeerMessage): void; reject(e: Error): void } | null = null;
      channel.onMessage((raw) => {
        const parsed = readPeerMessage(raw);
        if (parsed.ok !== true) return;
        if (waiter !== null) {
          const w = waiter;
          waiter = null;
          w.resolve(parsed.message);
        } else {
          queuedMsgs.push(parsed.message);
        }
      });
      channel.onClose((reason) => {
        closedReason = reason || 'closed';
        if (waiter !== null) {
          const w = waiter;
          waiter = null;
          w.reject(new PeerCallError(closedReason, `peer channel closed: ${closedReason}`));
        }
      });
      const nextMsg = (waitMs: number): Promise<PeerMessage> => {
        if (queuedMsgs.length > 0) return Promise.resolve(queuedMsgs.shift()!);
        if (closedReason !== null) return Promise.reject(new PeerCallError(closedReason, `peer channel closed: ${closedReason}`));
        return new Promise((resolve, reject) => {
          const t = setTimeout(() => {
            if (waiter?.resolve === resolve) waiter = null;
            reject(new PeerCallError('timeout', 'timed out waiting for peer reply'));
          }, waitMs);
          t.unref?.();
          waiter = {
            resolve: (m) => {
              clearTimeout(t);
              resolve(m);
            },
            reject: (e) => {
              clearTimeout(t);
              reject(e);
            },
          };
        });
      };

      try {
        // First sealed message must be peer-ready (a target close rejects nextMsg with PeerCallError(reason))
        const first = await nextMsg(Math.min(timeoutMs, PEER_OPEN_MS));
        if (first.t !== 'peer-ready') {
          throw new PeerCallError('protocol', `expected peer-ready, got ${first.t}`);
        }
        if (frame.t === 'peer-rpc') {
          if (!first.capabilities.includes('peer-rpc')) {
            throw new PeerCallError('sminos-no-peer-rpc', 'target sminos does not advertise peer-rpc');
          }
          const rpc = frame.rpc;
          if (rpc !== 'peer.spawn' && rpc !== 'peer.stop') {
            throw new PeerCallError('malformed', `unsupported peer rpc: ${String(rpc)}`);
          }
          const args = typeof frame.args === 'object' && frame.args !== null && !Array.isArray(frame.args) ? (frame.args as Record<string, unknown>) : {};
          const nowIso = new Date(this.#ctx.now()).toISOString();
          const act: PeerActMessage = {
            t: 'peer-act',
            opId,
            opCreated: opCreated || nowIso,
            created: typeof frame.created === 'string' && frame.created !== '' ? frame.created : nowIso,
            nonce: typeof frame.nonce === 'string' && frame.nonce !== '' ? frame.nonce : opId,
            rpc: rpc as PeerRpcName,
            ...(typeof frame.project === 'string' && frame.project !== '' ? { project: frame.project } : {}),
            args,
          };
          channel.send(act);
          const ack = await nextMsg(Math.min(timeoutMs, PEER_QUERY_TIMEOUT_MS));
          if (ack.t !== 'peer-ack' || ack.opId !== opId) {
            throw new PeerCallError('protocol', `expected peer-ack for ${opId}, got ${ack.t}`);
          }
          if (ack.state === 'refused') {
            return { t: 'peer-result', targetRef, opId, refused: true, code: ack.code, message: ack.message };
          }
          const done = await nextMsg(timeoutMs);
          if (done.t !== 'peer-done' || done.opId !== opId) {
            throw new PeerCallError('protocol', `expected peer-done for ${opId}, got ${done.t}`);
          }
          return { t: 'peer-result', targetRef, opId, outcome: done.outcome };
        }
        if (frame.t === 'peer-query') {
          channel.send({ t: 'peer-query', opId, opCreated: opCreated || new Date(this.#ctx.now()).toISOString() });
          const ans = await nextMsg(timeoutMs);
          if (ans.t !== 'peer-queried' || ans.opId !== opId) throw new PeerCallError('protocol', `expected peer-queried, got ${ans.t}`);
          return { t: 'peer-queried', targetRef, opId, state: ans.state, ...(ans.outcome !== undefined ? { outcome: ans.outcome } : {}) };
        }
        // peer-tombstone
        channel.send({ t: 'peer-tombstone', opId, opCreated: opCreated || new Date(this.#ctx.now()).toISOString() });
        const ans = await nextMsg(timeoutMs);
        if (ans.t !== 'peer-tombstoned' || ans.opId !== opId) throw new PeerCallError('protocol', `expected peer-tombstoned, got ${ans.t}`);
        return { t: 'peer-tombstoned', targetRef, opId, ok: ans.ok, state: ans.state, ...(ans.outcome !== undefined ? { outcome: ans.outcome } : {}) };
      } finally {
        channel.close('done');
      }
    } finally {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }
}

class PeerCallError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
