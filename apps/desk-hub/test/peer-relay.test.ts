// Phase 3 Step A2: live host presence, delegation cert push, rollout capability negotiation, and blind peer relay.
import {
  acceptPeerChannel,
  base64urlEncode,
  connectPeerChannel,
  decodeChannelFrame,
  encodeChannelFrame,
  generateSigningKey,
  keyId,
  memoryOrgView,
  readPeerMessage,
  RL1_CAPABILITIES,
  type ByteDuplex,
  type ChannelMessage,
  type MachinePresence,
  type PeerMachineIdentity,
  type SignedOrgState,
  type SigningKey,
} from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { FakeEndpoint } from '../fake-machine/endpoint';
import { enrollDelegated, enrollV2, retirement, type DelegationKey, type V2Machine } from '../fake-machine/org';
import { delegationFor, encodeEnrollmentCodeV2 } from '../src/protocol/identity';
import { provisioningKey } from './support/clients';
import { ADMIN, ORG, startLocalHub, type LocalHub } from './support/local';
import { genesis, newDevice, next, signedBy, type TestDevice } from './support/org';

let hub: LocalHub;
let a1: TestDevice;
let recovery: SigningKey;
let head: SignedOrgState;
let chain: SignedOrgState[];
let A: string;
let macA: V2Machine;
let macB: V2Machine;
let macOld: V2Machine;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function accept(edit: Parameters<typeof next>[1]): Promise<void> {
  const s = await signedBy(await next(head, edit), a1);
  const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: s });
  if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
  head = s;
  chain.push(s);
}

async function listed(name: string, keep?: V2Machine): Promise<V2Machine> {
  const response = await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} });
  const { token } = (await response.json()) as { token: string };
  const code = encodeEnrollmentCodeV2({
    hub: hub.url,
    token,
    roots: [await keyId(a1.stepUp!.pub)],
    recoveryPub: recovery.pub,
    k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))),
  });
  const machine = await enrollV2(code, name, keep);
  if (keep) return machine;
  await accept((s) => {
    s.machines.push({ name, ref: machine.ref, pub: machine.key.pub, owners: [A] });
    s.machineNames.push({ name, ref: machine.ref });
  });
  return machine;
}

async function openPeerSocket(caller: V2Machine, targetRef: string): Promise<{ ws: WebSocket; frames: unknown[]; binaries: Uint8Array[] }> {
  const wsUrl = hub.url.replace(/^http/, 'ws') + `/machine/peer/${encodeURIComponent(targetRef)}`;
  const ws = new WebSocket(wsUrl, {
    headers: {
      'CF-Access-Client-Id': caller.credentials.clientId,
      'CF-Access-Client-Secret': caller.credentials.clientSecret,
    },
  });
  const frames: unknown[] = [];
  const binaries: Uint8Array[] = [];
  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      binaries.push(new Uint8Array(data as Buffer));
    } else {
      frames.push(JSON.parse((data as Buffer).toString('utf8')));
    }
  });
  ws.on('close', () => frames.push({ t: 'closed' }));
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
  return { ws, frames, binaries };
}

async function waitFor<T>(fn: () => T | undefined, ms = 5000, label = 'condition'): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const v = fn();
    if (v !== undefined) return v;
    await sleep(20);
  }
  throw new Error(`timed out waiting for ${label}`);
}

beforeAll(async () => {
  hub = await startLocalHub();
  a1 = await newDevice('a1');
  recovery = await generateSigningKey();
  A = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  head = await signedBy(await genesis(ORG, A, ADMIN, a1, recovery), a1);
  chain = [head];
  const posted = await hub.fetchAs(ADMIN, '/api/org/state', { body: head });
  expect(posted.status).toBe(201);
  macA = await listed('mac-a');
  macB = await listed('mac-b');
  macOld = await listed('mac-old');
}, 60_000);

afterAll(async () => {
  await hub?.close();
});

describe('desk-hub Phase 3 peer presence, certs push, rollout negotiation, and blind peer relay', () => {
  it('negotiates peers capability only when both Worker (?reads=peers) and Registry (keepsPeers) support it', async () => {
    // 1. Both present -> welcome includes peers
    const ep = new FakeEndpoint({ hub: hub.url, credentials: macA.credentials, ref: macA.ref, capabilities: [RL1_CAPABILITIES.peers] });
    const w1 = await ep.connect();
    expect(w1.capabilities).toContain(RL1_CAPABILITIES.peers);
    await ep.close();

    // 2. Registry lacks keepsPeers -> welcome omits peers
    await hub.registryLacks('peers');
    try {
      const ep2 = new FakeEndpoint({ hub: hub.url, credentials: macA.credentials, ref: macA.ref, capabilities: [RL1_CAPABILITIES.peers] });
      const w2 = await ep2.connect();
      expect(w2.capabilities).not.toContain(RL1_CAPABILITIES.peers);
      await ep2.close();
    } finally {
      await hub.registryLacks(null);
    }

    // 3. Older Worker omitting ?reads=... -> welcome omits peers
    await hub.relayWorkerBefore(macA.ref, true);
    try {
      const ep3 = new FakeEndpoint({ hub: hub.url, credentials: macA.credentials, ref: macA.ref, capabilities: [RL1_CAPABILITIES.peers] });
      const w3 = await ep3.connect();
      expect(w3.capabilities).not.toContain(RL1_CAPABILITIES.peers);
      await ep3.close();
    } finally {
      await hub.relayWorkerBefore(macA.ref, false);
    }
  });

  it('tracks connection-fenced live presence, peer-status updates, generation resets, older-endpoint visibility, and independent lease expiry', async () => {
    const epA = new FakeEndpoint({ hub: hub.url, credentials: macA.credentials, ref: macA.ref, capabilities: [RL1_CAPABILITIES.peers] });
    await epA.connect();
    const snapA = (await epA.next((f) => f.t === 'machines-all', 'machines-all for A')) as unknown as { rev: number; machines: MachinePresence[] };
    expect(snapA.machines.some((m) => m.ref === macA.ref && m.online && m.endpointPeerRpc && !m.sminosPeerRpc)).toBe(true);

    // Connect an OLD endpoint (without peers capability) -> A still learns it is online with endpointPeerRpc=false!
    const fromOld = epA.frames.length;
    const epOld = new FakeEndpoint({ hub: hub.url, credentials: macOld.credentials, ref: macOld.ref });
    await epOld.connect();
    const dOld = (await epA.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macOld.ref, 'old endpoint delta', fromOld)) as unknown as { rev: number; machine: MachinePresence };
    expect(dOld.machine.online).toBe(true);
    expect(dOld.machine.endpointPeerRpc).toBe(false);
    expect(dOld.machine.sminosPeerRpc).toBe(false);
    await epOld.close();
    await epA.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macOld.ref && (f.machine as MachinePresence).online === false, 'old endpoint offline');

    // Connect B with peers, push peer-status -> A receives delta with monotonic rev
    const fromB = epA.frames.length;
    const epB = new FakeEndpoint({ hub: hub.url, credentials: macB.credentials, ref: macB.ref, capabilities: [RL1_CAPABILITIES.peers] });
    await epB.connect();
    const dB1 = (await epA.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macB.ref && (f.machine as MachinePresence).online === true, 'B online', fromB)) as unknown as { rev: number; machine: MachinePresence };
    expect(dB1.machine.sminosPeerRpc).toBe(false);
    expect(dB1.machine.ceiling).toBe(null);

    const fromStatus = epA.frames.length;
    epB.sendText({ t: 'peer-status', sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto' });
    const dB2 = (await epA.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macB.ref && (f.machine as MachinePresence).sminosPeerRpc === true, 'B peer-status', fromStatus)) as unknown as { rev: number; machine: MachinePresence };
    expect(dB2.rev).toBeGreaterThan(dB1.rev);
    expect(dB2.machine).toMatchObject({
      ref: macB.ref,
      online: true,
      endpointPeerRpc: true,
      sminosPeerRpc: true,
      readOnly: false,
      allowPeerRpc: true,
      ceiling: 'auto',
    });

    // Replace B with a new connection (generation+1) under a short lease -> resets sminosPeerRpc/policy until fresh peer-status,
    // and the displaced connection's disconnect cannot overwrite the newer generation offline!
    await hub.timing(`ref:${macB.ref}`, { heartbeatMs: 150, leaseMs: 600, graceMs: 200 });
    const fromReplace = epA.frames.length;
    const epB2 = new FakeEndpoint({ hub: hub.url, credentials: macB.credentials, ref: macB.ref, capabilities: [RL1_CAPABILITIES.peers], heartbeats: false });
    await epB2.connect();
    const dBReset = (await epA.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macB.ref && (f.machine as MachinePresence).online === true && (f.machine as MachinePresence).sminosPeerRpc === false, 'B reset on new gen', fromReplace)) as unknown as { rev: number; machine: MachinePresence };
    expect(dBReset.rev).toBeGreaterThan(dB2.rev);
    expect(dBReset.machine.ceiling).toBe(null);

    // Since epB2 has heartbeats: false (simulating a silently vanished 0-project endpoint) and leaseMs is 600ms,
    // Machine/Relay DO's alarm retires it automatically without any TCP close or Project DO involvement!
    const fromLease = epA.frames.length;
    const dBExpired = (await epA.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macB.ref && (f.machine as MachinePresence).online === false, 'B lease expiry', fromLease, 6000)) as unknown as { rev: number; machine: MachinePresence };
    expect(dBExpired.rev).toBeGreaterThan(dBReset.rev);

    await hub.timing(`ref:${macB.ref}`, { heartbeatMs: 15_000, leaseMs: 60_000, graceMs: 60_000 });
    await epB2.close();
    await epB.close();
    await epA.close();
  }, 20_000);

  const endpoint = (m: V2Machine) => new FakeEndpoint({ hub: hub.url, credentials: m.credentials, ref: m.ref, capabilities: ['peers'], heartbeats: false });
  const status = { t: 'peer-status', sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto' };

  it('keeps publishing under a new name whose generation starts over', async () => {
    const old = await listed('before-rename');
    const first = endpoint(old);
    await first.connect();
    await first.next((f) => f.t === 'machines-all', 'first snapshot');
    await first.close();
    const second = endpoint(old);
    expect((await second.connect()).generation).toBe(2);
    await second.next((f) => f.t === 'machines-all', 'second snapshot');
    await accept((s) => {
      s.machines.find((m) => m.ref === old.ref)!.name = 'after-rename';
      s.machineNames.push({ name: 'after-rename', ref: old.ref });
    });
    const renamed = endpoint(await listed('after-rename', old));
    expect((await renamed.connect()).generation).toBe(1);
    await renamed.next((f) => f.t === 'machines-all', 'renamed snapshot');
    renamed.sendText(status);
    await renamed.next((f) => f.t === 'machines' && (f.machine as MachinePresence).sminosPeerRpc, 'renamed readiness');
    await renamed.close();
    await second.close();
  }, 15_000);

  it.each(['presence-offline', 'presence-status', 'presence-short'])('Registry expiry and heartbeat recovery after %s', async (fault) => {
    const observer = endpoint(macA);
    const target = endpoint(macB);
    const offline = fault === 'presence-offline';
    await hub.timing(`ref:${macB.ref}`, { heartbeatMs: 150, leaseMs: offline ? 600 : 4000, graceMs: 200 });
    try {
      await observer.connect();
      await observer.next((f) => f.t === 'machines-all', 'observer snapshot');
      await target.connect();
      await target.next((f) => f.t === 'machines-all', 'target snapshot');
      await hub.registryLacks(fault);
      const start = observer.frames.length;
      if (offline) await target.close();
      else target.sendText(status);
      if (fault !== 'presence-status') {
        await observer.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macB.ref && !(f.machine as MachinePresence).online, 'independent Registry expiry', start, 5000);
      }
      if (!offline) {
        await sleep(2100);
        await hub.registryLacks(null);
        const from = observer.frames.length;
        target.sendText({ t: 'hb', generation: target.generation });
        const delta = await observer.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macB.ref, 'heartbeat readiness', from);
        expect(delta.machine).toMatchObject({ online: true, sminosPeerRpc: true, readOnly: false, allowPeerRpc: true, ceiling: 'auto' });
      }
    } finally {
      await hub.registryLacks(null);
      await hub.timing(`ref:${macB.ref}`, { heartbeatMs: 15_000, leaseMs: 60_000, graceMs: 60_000 });
      await observer.close();
      await target.close();
    }
  }, 12_000);

  it('sweeps a legacy endpoint after its offline publication fails, even with a long grace period', async () => {
    const observer = endpoint(macA);
    const legacy = new FakeEndpoint({ hub: hub.url, credentials: macOld.credentials, ref: macOld.ref, heartbeats: false });
    await hub.timing(`ref:${macOld.ref}`, { heartbeatMs: 150, leaseMs: 600, graceMs: 60_000 });
    try {
      await observer.connect();
      await observer.next((f) => f.t === 'machines-all', 'snapshot');
      await legacy.connect();
      await observer.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macOld.ref && (f.machine as MachinePresence).online, 'legacy online');
      await hub.registryLacks('presence-offline');
      const from = observer.frames.length;
      await legacy.close();
      await observer.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macOld.ref && !(f.machine as MachinePresence).online, 'legacy lease expiry', from, 2500);
    } finally {
      await hub.registryLacks(null);
      await hub.timing(`ref:${macOld.ref}`, { heartbeatMs: 15_000, leaseMs: 60_000, graceMs: 60_000 });
      await observer.close();
      await legacy.close();
    }
  });

  it('redelivers a lost readiness delta without a reconnect or a new status change', async () => {
    const observer = endpoint(macA);
    const target = endpoint(macB);
    try {
      await observer.connect();
      await observer.next((f) => f.t === 'machines-all', 'snapshot');
      await target.connect();
      await target.next((f) => f.t === 'machines-all', 'target snapshot');
      await observer.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macB.ref, 'initial target delta');
      await hub.relayFault(macA.ref, 'relayPresence', 1);
      const from = observer.frames.length;
      target.sendText(status);
      await observer.next((f) => f.t === 'machines' && (f.machine as MachinePresence).ref === macB.ref && (f.machine as MachinePresence).sminosPeerRpc, 'recovered readiness', from, 4000);
      expect(observer.ends).toEqual([]);
    } finally {
      await observer.close();
      await target.close();
    }
  }, 8000);

  it('redelivers a dropped certificate retirement notification without reconnecting', async () => {
    const key = await provisioningKey(hub, ADMIN, { label: 'devcloud-retry', prefix: 'vmr-', max_uses: null, offline_revoke_s: null });
    const delegation: DelegationKey = { id: key.id, key: await generateSigningKey() };
    await accept((s) => s.delegations.push(delegationFor(key.key, delegation.key.pub, 'org')));
    const observer = endpoint(macA);
    try {
      await observer.connect();
      await observer.next((f) => f.t === 'machines-all', 'snapshot');
      const fromCert = observer.frames.length;
      const vm = await enrollDelegated(hub.url, key.token, 'vmr-retry', delegation);
      await observer.next((f) => f.t === 'certs', 'initial cert notice', fromCert);
      await hub.relayFault(macA.ref, 'relayCerts', 1);
      const from = observer.frames.length;
      const ret = await retirement(ORG, vm.key, delegation);
      expect((await hub.fetchAs(ADMIN, '/api/org/cert-retirements', { body: ret })).status).toBe(201);
      await observer.next((f) => f.t === 'certs', 'recovered cert retirement notice', from, 4000);
      expect(observer.ends).toEqual([]);
    } finally {
      await observer.close();
    }
  }, 15_000);

  it('forces reconnect rather than leaving discovery without a snapshot', async () => {
    const ep = endpoint(macA);
    await hub.registryLacks('presence-snapshot');
    try {
      await ep.connect();
      expect(await waitFor(() => ep.ends[0], 2500)).toMatchObject({ reason: 'presence-unavailable' });
    } finally {
      await hub.registryLacks(null);
      await ep.close();
    }
  });

  it('pushes {t: "certs"} immediately when a delegated certificate is stored or retired', async () => {
    const key = await provisioningKey(hub, ADMIN, { label: 'devcloud', prefix: 'vm-', max_uses: null, offline_revoke_s: null });
    const delegation: DelegationKey = { id: key.id, key: await generateSigningKey() };
    await accept((s) => s.delegations.push(delegationFor(key.key, delegation.key.pub, 'org')));

    const epA = new FakeEndpoint({ hub: hub.url, credentials: macA.credentials, ref: macA.ref, capabilities: [RL1_CAPABILITIES.peers] });
    await epA.connect();
    await epA.next((f) => f.t === 'machines-all', 'A snapshot');

    const fromCert = epA.frames.length;
    const vm = await enrollDelegated(hub.url, key.token, 'vm-1', delegation);
    await epA.next((f) => f.t === 'certs', 'certs push on storeCert', fromCert);

    const fromRetire = epA.frames.length;
    const ret = await retirement(ORG, vm.key, delegation);
    const retRes = await hub.fetchAs(ADMIN, '/api/org/cert-retirements', { body: ret });
    expect(retRes.status).toBe(201);
    await epA.next((f) => f.t === 'certs', 'certs push on retireCert', fromRetire);

    await epA.close();
  }, 20_000);

  it('relays blind RL2 peer channels via GET /machine/peer/:ref without leaking pending counts, rejecting self and unknown targets', async () => {
    // Reject self-dial (400 wrong-machine) and unknown target (404 unknown-machine)
    const selfRes = await fetch(`${hub.url}/machine/peer/${encodeURIComponent(macA.ref)}`, {
      headers: { 'CF-Access-Client-Id': macA.credentials.clientId, 'CF-Access-Client-Secret': macA.credentials.clientSecret },
    });
    expect(selfRes.status).toBe(400);
    expect((await selfRes.json()) as { error: string }).toMatchObject({ error: 'wrong-machine' });

    for (const name of ['mac-b', 'long-machine-name-as-a-ref']) {
      if (name !== 'mac-b') await listed(name);
      const byName = await fetch(`${hub.url}/machine/peer/${name}`, {
        headers: { 'CF-Access-Client-Id': macA.credentials.clientId, 'CF-Access-Client-Secret': macA.credentials.clientSecret },
      });
      expect([400, 404]).toContain(byName.status);
      expect(await byName.json()).toMatchObject({ error: 'unknown-machine' });
    }
    const unkRes = await fetch(`${hub.url}/machine/peer/nonexistent-ref-0000`, {
      headers: { 'CF-Access-Client-Id': macA.credentials.clientId, 'CF-Access-Client-Secret': macA.credentials.clientSecret },
    });
    expect(unkRes.status).toBe(404);
    expect(await unkRes.json()).toEqual({ error: 'unknown-machine' });

    const orgView = memoryOrgView({ chain });
    const idA: PeerMachineIdentity = { org: ORG, ref: macA.ref, key: macA.key, build: 'test-a', capabilities: ['peer-rpc'] };
    const idB: PeerMachineIdentity = { org: ORG, ref: macB.ref, key: macB.key, build: 'test-b', capabilities: ['peer-rpc'] };

    // Bring up target B handling incoming peer channels through acceptPeerChannel
    let acceptedPeerRef = '';
    const acceptedMsgs: unknown[] = [];
    const chanHandlers = new Map<number, { recv: (payload: Uint8Array) => void; closed: () => void }>();
    const epB = new FakeEndpoint({
      hub: hub.url,
      credentials: macB.credentials,
      ref: macB.ref,
      capabilities: [RL1_CAPABILITIES.peers],
      channels: {
        opened(channel, payload) {
          let onFrame: ((bytes: Uint8Array) => void) | null = null;
          let onClose: ((reason: string) => void) | null = null;
          const queued: Uint8Array[] = [payload];
          const io: ByteDuplex = {
            send: (bytes) => epB.sendData(channel, bytes),
            close: () => epB.closeChannel(channel, 'closed'),
            onBytes: (fn) => {
              onFrame = fn;
              while (queued.length > 0) fn(queued.shift()!);
            },
            onClose: (fn) => {
              onClose = fn;
            },
          };
          chanHandlers.set(channel, {
            recv: (b) => (onFrame ? onFrame(b) : queued.push(b)),
            closed: () => onClose?.('closed'),
          });
          void acceptPeerChannel(io, idB, orgView).then(({ channel: ch, peer }) => {
            acceptedPeerRef = peer.peer;
            ch.onMessage((raw) => {
              const parsed = readPeerMessage(raw);
              if (parsed.ok === true) {
                acceptedMsgs.push(parsed.message);
                if (parsed.message.t === 'ping') ch.send({ t: 'pong' });
              }
            });
            ch.send({ t: 'peer-ready', ref: macB.ref, stateVersion: head.state.version, capabilities: ['peer-rpc'] });
          });
        },
        data(channel, payload) {
          chanHandlers.get(channel)?.recv(payload);
        },
        closed(channel) {
          chanHandlers.get(channel)?.closed();
          chanHandlers.delete(channel);
        },
      },
    });
    await epB.connect();

    // Open A's peer socket to B via GET /machine/peer/:ref
    const sock = await openPeerSocket(macA, macB.ref);
    const presence = await waitFor(() => sock.frames[0] as Record<string, unknown> | undefined, 3000, 'peer presence');
    expect(presence).toEqual({ t: 'presence', online: true });
    expect('pending' in presence).toBe(false);

    // Run full connectPeerChannel over Relay's tag->assigned-id channel multiplex
    const tag = 7;
    let assignedId: number | null = null;
    let opened = false;
    const pendingSend: Uint8Array[] = [];
    let onFrame: ((bytes: Uint8Array) => void) | null = null;
    let onClose: ((reason: string) => void) | null = null;
    const dispatchBin = (raw: Uint8Array) => {
      const f = decodeChannelFrame(raw);
      if (!f) return;
      if (f.type === 'open' && f.payload.length === 4) {
        const replyTag = new DataView(f.payload.buffer, f.payload.byteOffset, 4).getUint32(0);
        if (replyTag === tag) {
          assignedId = f.channel;
          while (pendingSend.length > 0) sock.ws.send(encodeChannelFrame('data', assignedId, pendingSend.shift()!));
        }
        return;
      }
      if (assignedId === null || f.channel !== assignedId) return;
      if (f.type === 'data') onFrame?.(f.payload);
      else if (f.type === 'close') onClose?.('closed');
    };
    for (const b of sock.binaries) dispatchBin(b);
    sock.ws.on('message', (data, isBinary) => {
      if (isBinary) dispatchBin(new Uint8Array(data as Buffer));
    });
    const makeIo = (): ByteDuplex => ({
      send(bytes) {
        if (!opened) {
          opened = true;
          sock.ws.send(encodeChannelFrame('open', tag, bytes));
        } else if (assignedId === null) {
          pendingSend.push(bytes);
        } else {
          sock.ws.send(encodeChannelFrame('data', assignedId, bytes));
        }
      },
      close() {
        if (assignedId !== null) sock.ws.send(encodeChannelFrame('close', assignedId, new Uint8Array()));
      },
      onBytes: (fn) => {
        onFrame = fn;
      },
      onClose: (fn) => {
        onClose = fn;
      },
    });
    const ch = await connectPeerChannel(makeIo, idA, orgView, { machine: macB.ref, timeoutMs: 5000 });
    const first = await new Promise<ChannelMessage>((resolve) => {
      const off = ch.onMessage((msg) => {
        off();
        resolve(msg);
      });
    });
    expect(readPeerMessage(first)).toEqual({
      ok: true,
      message: { t: 'peer-ready', ref: macB.ref, stateVersion: head.state.version, capabilities: ['peer-rpc'] },
    });
    expect(acceptedPeerRef).toBe(macA.ref);

    // Exchange an encrypted ping/pong through the blind hub
    const gotPong = new Promise<void>((resolve) => {
      ch.onMessage((raw) => {
        const parsed = readPeerMessage(raw);
        if (parsed.ok === true && parsed.message.t === 'pong') resolve();
      });
    });
    ch.send({ t: 'ping' });
    await gotPong;
    expect(acceptedMsgs).toEqual([{ t: 'ping' }]);

    // When target B disconnects, the peer socket receives {t: 'presence', online: false} (still no pending) and closes the channel
    const closedP = new Promise<string>((resolve) => ch.onClose((r) => resolve(r)));
    await epB.close();
    await closedP;
    const offline = await waitFor(
      () => sock.frames.find((f) => (f as { t?: string; online?: boolean }).t === 'presence' && (f as { online?: boolean }).online === false) as Record<string, unknown> | undefined,
      3000,
      'peer offline presence',
    );
    expect(offline).toEqual({ t: 'presence', online: false });
    expect('pending' in offline).toBe(false);
    sock.ws.close();
  }, 20_000);
});
