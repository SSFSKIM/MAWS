// RL2's channel (channel.ts, frames.ts) end to end over an in-memory carrier: the handshake both ways, org-state
// catch-up a page at a time, the sealed frames with their one sequence per direction and the ratcheting rekey, and each
// refusal, named by the first check that refuses it. The committed vectors pin the bytes, a receiver's sequence and epoch
// checks and the refusals of a device (vectors.test.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { canonicalize } from '../src/canonical.ts';
import {
  acceptChannel,
  ChannelError,
  connectChannel,
  openChannel,
  packMessage,
  PACED_CAPABILITY,
  type ByteDuplex,
  type Channel,
  type DeviceIdentity,
  type HandshakeOptions,
  type MachineIdentity,
} from '../src/channel.ts';
import { FRAME_PLAINTEXT_MAX, FrameOpener, FrameSealer, REKEY_FRAMES, REKEY_MS, rekeyDirection, sealFrame, type DirectionKeys } from '../src/frames.ts';
import { generateSigningKey, importSigningKey, keyId, utf8 } from '../src/keys.ts';
import { advanceHead, memoryOrgView } from '../src/org-view.ts';
import { endorseDevice, signOrgState, signTransition, stateHash } from '../src/org-state.ts';
import { VECTOR_KEYS, VECTORS } from '../vectors/index.ts';
import type { OrgState, RootTransition, Signed, SignedOrgState } from '../src/types.ts';
import { readMessage } from '../src/messages.ts';
import * as older from '../test-support/older/channel-1.47.js';
import { duplexPair, TamperRelay } from '../test-support/tamper-relay.ts';
import { buildRemoteOrg, KEY_NAMES, REF_MINI, type Keys, type RemoteOrg } from '../vectors/scenario.ts';

let keys: Keys;
let org: RemoteOrg;

beforeAll(async () => {
  keys = {} as Keys;
  for (const name of KEY_NAMES) keys[name] = await generateSigningKey(true);
  org = await buildRemoteOrg(keys);
});

const NOW = () => new Date('2026-10-28T00:00:00.000Z');
const chain = (to: keyof RemoteOrg['states']) => org.chain.slice(0, org.chain.findIndex((s) => s === org.states[to]) + 1);
const view = (to: keyof RemoteOrg['states']) => memoryOrgView({ chain: chain(to) });
const machine = (): MachineIdentity => ({ ref: REF_MINI, key: keys.mini, build: 'mawsd-test', capabilities: ['rl3'] });
const device = (id: 'a1' | 'b2'): DeviceIdentity => {
  const of = { a1: [org.members.A, keys.a1Channel], b2: [org.members.B, keys.b2Channel] } as const;
  const [member, channelKey] = of[id];
  return { org: org.id, member, device: `dev-${id}`, clientClass: 'native-mac', channelKey, build: 'test-device', capabilities: ['cards'] };
};
const options = (extra: Partial<HandshakeOptions> = {}): HandshakeOptions => ({ now: NOW, timeoutMs: 2_000, ...extra });

/** Both ends over one carrier; the endpoint sends `caps` first, as M4's does. */
async function connect(io: [ByteDuplex, ByteDuplex], { a = device('a1'), m = machine() } = {}) {
  const accepting = acceptChannel(io[1], m, view('r3'), options()).then(async (accepted) => {
    await accepted.channel.send({ t: 'caps', member: accepted.peer.member });
    return accepted;
  });
  const opening = openChannel(io[0], a, view('r3'), { ...options(), machine: REF_MINI });
  const [accepted, opened] = await Promise.allSettled([accepting, opening]);
  return { accepted, opened };
}

const next = (channel: Channel) => new Promise<Record<string, unknown>>((resolve) => {
  const off = channel.onMessage((message) => {
    off();
    resolve(message);
  });
});
const closed = (channel: Channel) => new Promise<string>((resolve) => channel.onClose((reason) => resolve(reason)));
const refusal = (settled: PromiseSettledResult<unknown>) => (settled.status === 'rejected' && settled.reason instanceof ChannelError ? settled.reason.reason : settled.status);

describe('the frames', () => {
  const keysOf = (fill: number): DirectionKeys => ({ key: new Uint8Array(32).fill(fill), iv: new Uint8Array(4).fill(fill + 1) });
  const sealAll = async (sealer: FrameSealer, n: number) => {
    const out: Uint8Array[] = [];
    for (let i = 0; i < n; i++) out.push(await sealer.seal(Uint8Array.from([0, i])));
    return out;
  };

  it('rekey after 2^20 frames in an epoch, the sequence continuing, by a one-way ratchet', async () => {
    const start = { epoch: 0, seq: REKEY_FRAMES - 1, epochFrames: REKEY_FRAMES - 1 };
    const frames = await sealAll(new FrameSealer(keysOf(1), start), 2);
    expect([frames[0][1], frames[1][1]]).toEqual([0, 1]);
    const opener = new FrameOpener(keysOf(1), { epoch: 0, seq: REKEY_FRAMES - 1 });
    expect((await opener.open(frames[0])).ok).toBe(true);
    expect(await opener.open(frames[1])).toEqual({ ok: true, plaintext: Uint8Array.from([0, 1]) });
    const ratcheted = await rekeyDirection(keysOf(1));
    expect(await sealFrame(ratcheted, 1, REKEY_FRAMES, Uint8Array.from([0, 1]))).toEqual(frames[1]);
  });

  it('rekey after 24 hours, and the receiver needs no notice of it', async () => {
    let now = 0;
    const sealer = new FrameSealer(keysOf(1), { now: () => now });
    const first = await sealer.seal(Uint8Array.from([0]));
    now = REKEY_MS;
    const second = await sealer.seal(Uint8Array.from([0]));
    const third = await sealer.seal(Uint8Array.from([0]));
    expect([first[1], second[1], third[1]]).toEqual([0, 1, 1]);
    const opener = new FrameOpener(keysOf(1));
    expect((await opener.open(first)).ok).toBe(true);
    expect((await opener.open(second)).ok).toBe(true);
    expect((await opener.open(third)).ok).toBe(true); // the new epoch's key is kept, not only used once
  });
});

describe('a channel', () => {
  it('opens with each side authenticated, and carries messages both ways', async () => {
    const { accepted, opened } = await connect(duplexPair());
    if (accepted.status !== 'fulfilled' || opened.status !== 'fulfilled') throw new Error(`${refusal(accepted)} ${refusal(opened)}`);
    const { channel: endpoint, peer } = accepted.value;
    const deviceChannel = opened.value;
    expect(peer).toMatchObject({ member: org.members.A, device: 'dev-a1', clientClass: 'native-mac', stateVersion: 3, build: 'test-device', capabilities: ['cards'] });
    expect(deviceChannel.peer).toMatchObject({ build: 'mawsd-test', capabilities: ['rl3'], stateVersion: 3 });
    expect(endpoint.id).toBe(deviceChannel.id);
    expect(await next(deviceChannel)).toEqual({ t: 'caps', member: org.members.A });
    const got = next(endpoint);
    await deviceChannel.send({ t: 'call', id: '1', name: 'session.status', input: { appSessionId: 'x' } });
    expect(await got).toEqual({ t: 'call', id: '1', name: 'session.status', input: { appSessionId: 'x' } });
  });

  it('carries a message larger than a frame as parts', async () => {
    const { accepted, opened } = await connect(duplexPair());
    if (accepted.status !== 'fulfilled' || opened.status !== 'fulfilled') throw new Error('not opened');
    await next(opened.value);
    const body = 'x'.repeat(FRAME_PLAINTEXT_MAX * 2);
    const got = next(opened.value);
    await accepted.value.channel.send({ t: 'snap', body });
    expect(await got).toEqual({ t: 'snap', body });
  });

  it('delivers a sealed close that arrives just before the carrier ends, over a carrier with no timer turns', async () => {
    const { accepted, opened } = await connect(duplexPair({ turns: 'microtask' }));
    if (accepted.status !== 'fulfilled' || opened.status !== 'fulfilled') throw new Error(`${refusal(accepted)} ${refusal(opened)}`);
    const reason = new Promise<[string, number | undefined]>((resolve) => opened.value.onClose((r, v) => resolve([r, v])));
    accepted.value.channel.close('behind', 7);
    expect(await reason).toEqual(['behind', 7]);
  });

  it('refuses a machine whose ref or org the device did not ask for', async () => {
    const io = duplexPair();
    const accepting = acceptChannel(io[1], { ...machine(), ref: 'mref-other-000001' }, view('r3'), options());
    const opening = openChannel(io[0], device('a1'), view('r3'), { ...options(), machine: REF_MINI });
    expect(refusal((await Promise.allSettled([accepting]))[0])).toBe('wrong-machine');
    expect(refusal((await Promise.allSettled([opening]))[0])).toBe('closed');
  });

  it("refuses a machine key the device's state does not hold for the ref", async () => {
    const io = duplexPair();
    const accepting = acceptChannel(io[1], { ...machine(), key: keys.stranger }, view('r3'), options());
    const opening = openChannel(io[0], device('a1'), view('r3'), { ...options(), machine: REF_MINI });
    expect(refusal((await Promise.allSettled([opening]))[0])).toBe('unknown-machine');
    expect(refusal((await Promise.allSettled([accepting]))[0])).toBe('closed');
  });

  it('processes nothing but h1 before the handshake: a sealed-looking frame or a call closes it', async () => {
    const io = duplexPair();
    const accepting = acceptChannel(io[1], machine(), view('r3'), options());
    io[0].send(utf8(JSON.stringify({ t: 'call', id: '1', name: 'daemon.status', input: {} })));
    expect(refusal((await Promise.allSettled([accepting]))[0])).toBe('malformed');
  });

  it('refuses a peer of another major', async () => {
    const io = duplexPair();
    const accepting = acceptChannel(io[1], machine(), view('r3'), options());
    const h1 = { t: 'h1', protocol: { major: 2, minor: 0 }, build: 'x', capabilities: [], org: org.id, machine: REF_MINI, member: org.members.A, device: 'dev-a1', clientClass: 'native-mac', stateVersion: 3, e: keys.stranger.pub, n: 'A'.repeat(43) };
    io[0].send(utf8(canonicalize(h1)));
    expect(refusal((await Promise.allSettled([accepting]))[0])).toBe('protocol');
  });

  it('times out a silent peer', async () => {
    const io = duplexPair();
    const accepting = acceptChannel(io[1], machine(), view('r3'), options({ timeoutMs: 20 }));
    expect(refusal((await Promise.allSettled([accepting]))[0])).toBe('timeout');
  });
});

describe('capabilities past the 64 an older build reads', () => {
  const eighty = (of: string) => Array.from({ length: 80 }, (_, i) => `${of}.${i}`);
  /** One channel, each end of today's build or of RL2 1.47's, and what each read of the other. */
  async function read(ends: { device: Pick<typeof older, 'openChannel' | 'memoryOrgView'>; machine: Pick<typeof older, 'acceptChannel' | 'memoryOrgView'> }, lists: { device: string[]; machine: string[] }) {
    const io = duplexPair();
    const accepting = ends.machine.acceptChannel(io[1], { ...machine(), capabilities: lists.machine }, ends.machine.memoryOrgView({ chain: chain('r3') }), options()).then(async (accepted) => {
      await accepted.channel.send({ t: 'caps' });
      return accepted;
    });
    const opening = ends.device.openChannel(io[0], { ...device('a1'), capabilities: lists.device }, ends.device.memoryOrgView({ chain: chain('r3') }), { ...options(), machine: REF_MINI });
    const [accepted, opened] = await Promise.allSettled([accepting, opening]);
    if (accepted.status !== 'fulfilled' || opened.status !== 'fulfilled') return 'refused';
    return { ofDevice: accepted.value.peer.capabilities, ofMachine: opened.value.peer.capabilities };
  }
  const today = { acceptChannel, openChannel, memoryOrgView };

  it('are read whole between two of today’s', async () => {
    expect(await read({ device: today, machine: today }, { device: eighty('d'), machine: eighty('m') })).toEqual({ ofDevice: eighty('d'), ofMachine: eighty('m') });
  });

  it('cost an older device those names alone', async () => {
    expect(await read({ device: older, machine: today }, { device: ['d.0'], machine: eighty('m') })).toEqual({ ofDevice: ['d.0'], ofMachine: eighty('m').slice(0, 64) });
  });

  it('cost an older machine those names alone', async () => {
    expect(await read({ device: today, machine: older }, { device: eighty('d'), machine: ['m.0'] })).toEqual({ ofDevice: eighty('d').slice(0, 64), ofMachine: ['m.0'] });
  });

  it('are what an older build is refused for when it reads them in one list', async () => {
    expect(await read({ device: older, machine: older }, { device: ['d.0'], machine: eighty('m') })).toBe('refused');
    expect(await read({ device: older, machine: older }, { device: ['d.0'], machine: ['m.0'] })).toEqual({ ofDevice: ['d.0'], ofMachine: ['m.0'] });
  });

  it('are part of what each side signs', async () => {
    const io = duplexPair();
    const sent = io[1].send.bind(io[1]);
    io[1].send = (bytes) => {
      const text = new TextDecoder().decode(bytes);
      if (!text.includes('"moreCapabilities"')) return sent(bytes);
      const message = JSON.parse(text) as { moreCapabilities: string[] };
      sent(utf8(canonicalize({ ...message, moreCapabilities: message.moreCapabilities.slice(1) })));
    };
    const { opened } = await connect(io, { m: { ...machine(), capabilities: eighty('m') } });
    expect(refusal(opened)).toBe('bad-mac');
  });
});

describe('a paced channel (RW7, X6)', () => {
  const big = (n: number) => ({ t: 'result', n, text: `é${String(n).repeat(1_500_000)}` });
  /** Three large answers of two flows, then a small one: what came, in the order it was whole. */
  async function sent(sides: { device: boolean; machine: boolean }) {
    const listing = (on: boolean) => (on ? [PACED_CAPABILITY] : []);
    const { accepted, opened } = await connect(duplexPair({ turns: 'microtask' }), { a: { ...device('a1'), capabilities: listing(sides.device) }, m: { ...machine(), capabilities: listing(sides.machine) } });
    if (accepted.status !== 'fulfilled' || opened.status !== 'fulfilled') throw new Error('no channel');
    const endpoint = accepted.value.channel;
    const came: Array<Record<string, unknown>> = [];
    const all = new Promise<void>((resolve) => opened.value.onMessage((m) => (m.t === 'caps' || came.push(m) < 4 ? undefined : resolve())));
    for (const [flow, n] of [['a', 1], ['b', 2], ['a', 3]] as const) void endpoint.send(big(n), { flow, as: 'bulk' });
    void endpoint.send({ t: 'pong', n: 0 });
    await all;
    for (const m of came) if (m.t === 'result') expect(m).toEqual(big(m.n as number));
    return came.map((m) => m.n);
  }

  it('lets what is small pass what is large, and brings every large message whole, a flow’s in its order', async () => {
    const order = await sent({ device: true, machine: true });
    expect(order[0]).toBe(0);
    expect(order.indexOf(1)).toBeLessThan(order.indexOf(3));
  });

  it('sends as it always did to a side that does not pace', async () => {
    expect(await sent({ device: false, machine: true })).toEqual([1, 2, 3, 0]);
    expect(await sent({ device: true, machine: false })).toEqual([1, 2, 3, 0]);
  });
});

describe('org-state catch-up in the handshake', () => {
  /** Pages a catch-up of the device past an endpoint at `from`, one state per page, and lists each connection's end. */
  async function pagedCatchUp(endpointChain: SignedOrgState[], deviceChain: SignedOrgState[], who: DeviceIdentity, turns: 'timer' | 'microtask' = 'timer') {
    const endpointSide = memoryOrgView({ chain: endpointChain });
    const longest = [...endpointChain, ...deviceChain].map((s) => utf8(canonicalize(s)).length);
    const pageBytes = 1024 + Math.max(...longest);
    const connections: string[] = [];
    const settled: Promise<unknown>[] = [];
    const dial = () => {
      const io = duplexPair({ turns });
      settled.push(
        acceptChannel(io[1], machine(), endpointSide, options({ pageBytes })).then(
          async ({ channel }) => {
            connections.push('admitted');
            await channel.send({ t: 'caps' });
          },
          (error: ChannelError) => connections.push(error.reason === 'behind' ? `behind ${error.stateVersion}` : error.reason),
        ),
      );
      return io[0];
    };
    await connectChannel(dial, who, memoryOrgView({ chain: deviceChain }), { ...options({ pageBytes }), machine: REF_MINI });
    await Promise.all(settled);
    return { connections, endpointSide };
  }

  /** r3 and a successor at version 4 that `edit` makes, signed by the admin. */
  async function successorOfR3(edit: (s: OrgState) => Promise<void>): Promise<SignedOrgState> {
    const s = structuredClone(org.states.r3.state);
    s.version = 4;
    s.prev = await stateHash(org.states.r3.state);
    s.issued = '2026-10-27T03:00:00.000Z';
    await edit(s);
    return signOrgState(s, [keys.a1StepUp]);
  }

  it('pages a catch-up over a carrier with no timer turns, its behind close kept ahead of the carrier ending', async () => {
    const { connections } = await pagedCatchUp([org.states.r1], [org.states.r1, org.states.r2, org.states.r3], device('b2'), 'microtask');
    expect(connections).toEqual(['behind 2', 'admitted']);
  });

  it("pages an endpoint whose entry for the device holds a key the device rotated beyond the first page", async () => {
    const rotated = await successorOfR3(async (s) => {
      const old = s.members[0].devices[0];
      const fresh = { ...old, channelPub: keys.a3Channel.pub };
      delete fresh.endorsement;
      s.members[0].devices[0] = { ...fresh, endorsement: await endorseDevice(org.id, org.members.A, fresh, keys.a1StepUp.privateKey, keys.a1StepUp.pub) };
      s.retired.push({ keyId: await keyId(old.channelPub), pub: old.channelPub, notAfter: '2026-10-27T03:00:00.000Z', holder: { member: org.members.A, device: old.id, class: old.class, key: 'channel' } });
    });
    const who = { ...device('a1'), channelKey: keys.a3Channel };
    const { connections, endpointSide } = await pagedCatchUp([org.states.r1], [org.states.r1, org.states.r2, org.states.r3, rotated], who);
    expect(connections).toEqual(['behind 2', 'behind 3', 'admitted']);
    expect(endpointSide.head().state.version).toBe(4);
  });

  it("pages a device whose state holds a machine key the machine rotated beyond h2's first page", async () => {
    const rotated = await successorOfR3(async (s) => {
      s.machines[0].pub = keys.miniRotated.pub;
      s.retired.push({ keyId: await keyId(keys.mini.pub), pub: keys.mini.pub, notAfter: '2026-10-27T03:00:00.000Z', holder: { machine: REF_MINI } });
    });
    const deviceChain = [org.states.r1];
    const endpointChain = [org.states.r1, org.states.r2, org.states.r3, rotated];
    const pageBytes = 1024 + Math.max(...endpointChain.map((st) => utf8(canonicalize(st)).length));
    const endpointSide = memoryOrgView({ chain: endpointChain });
    const deviceSide = memoryOrgView({ chain: deviceChain });
    let connections = 0;
    const dial = () => {
      connections++;
      const io = duplexPair();
      void acceptChannel(io[1], { ...machine(), key: keys.miniRotated }, endpointSide, options({ pageBytes })).then(({ channel }) => channel.send({ t: 'caps' }), () => {});
      return io[0];
    };
    const channel = await connectChannel(dial, device('a1'), deviceSide, { ...options({ pageBytes }), machine: REF_MINI });
    expect(channel.peer.stateVersion).toBe(4);
    expect(deviceSide.head().state.version).toBe(4);
    expect(connections).toBe(3);
  });
});

describe('the tamper relay', () => {
  const opened = async (relay: TamperRelay) => {
    const { accepted, opened: device } = await connect([relay.device, relay.endpoint]);
    if (accepted.status !== 'fulfilled' || device.status !== 'fulfilled') throw new Error('not opened');
    await next(device.value);
    return { endpoint: accepted.value.channel, device: device.value };
  };

  for (const [tamper, reason] of [
    [{ flip: -1 }, 'tag'],
    ['drop', 'sequence'],
  ] as const) {
    it(`closes the channel on a frame it ${typeof tamper === 'string' ? `${tamper}s` : 'alters'}`, async () => {
      const relay = new TamperRelay();
      const { endpoint, device } = await opened(relay);
      const closing = closed(endpoint);
      relay.tamper('to-endpoint', tamper);
      await device.send({ t: 'ping', at: 1 });
      await device.send({ t: 'ping', at: 2 });
      expect(await closing).toBe(reason);
    });
  }
});

// The peer that packed a message can be another member's machine (RW5): what it inflates to is held to a message's bound
describe('a packed message', () => {
  const bomb = async () => {
    const deflating = new CompressionStream('deflate-raw');
    const writer = deflating.writable.getWriter();
    const bytes = new Response(deflating.readable).arrayBuffer();
    for (let n = 0; n < 64; n += 1) await writer.write(new Uint8Array(1024 * 1024).fill(32)); // 64 MB of blanks, in some 64 KB
    await writer.close();
    return { t: 'x', packed: Uint8Array.from([1, ...new Uint8Array(await bytes)]) };
  };

  it('arrives as it was, in one frame or in parts and in its order; one past the bound, or of no message, ends the channel', async () => {
    const { accepted, opened } = await connect(duplexPair());
    if (accepted.status !== 'fulfilled' || opened.status !== 'fulfilled') throw new Error('not opened');
    const [endpoint, device] = [accepted.value.channel, opened.value];
    await next(device);
    const heard: Record<string, unknown>[] = [];
    device.onMessage((message) => void heard.push(message));
    const noise = Array.from({ length: 60_000 }, (_, n) => ((n * 2654435761) >>> 0).toString(36)).join(''); // some 400 KB that deflates little
    const sent = [{ t: 'snap', body: 'word '.repeat(500_000) }, { t: 'snap', body: noise }, { t: 'pong', at: 1 }];
    await Promise.all([endpoint.send(await packMessage(sent[0]!)), endpoint.send(await packMessage(sent[1]!)), endpoint.send(sent[2]!)]);
    while (heard.length < 3) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(heard).toEqual(sent);

    const closing = closed(device);
    await endpoint.send(await bomb());
    expect(await closing).toBe('too-large');
    expect(heard).toHaveLength(3);

    const other = await connect(duplexPair());
    if (other.accepted.status !== 'fulfilled' || other.opened.status !== 'fulfilled') throw new Error('not opened');
    const ending = closed(other.opened.value);
    await other.accepted.value.channel.send({ t: 'x', packed: Uint8Array.from([1, 7, 7, 7]) });
    expect(await ending).toBe('malformed');
  });
});

describe('the org view', () => {
  it('serializes concurrent advances, so a page that verified against an older head never lands after a newer one', async () => {
    for (const pages of [
      [[org.states.r2, org.states.r3, org.states.r4], [org.states.r2]],
      [[org.states.r2], [org.states.r2, org.states.r3, org.states.r4]],
    ]) {
      const v = view('r1');
      await Promise.all(pages.map((page) => v.advance(page, [])));
      expect(v.head().state.version).toBe(4);
      expect(v.since(1).states.map((s) => s.state.version)).toEqual([2, 3, 4]);
    }
  });

  it('takes only the transition that authorized the adopted successor, not another genuine one held beside it', async () => {
    const recovery = await importSigningKey(VECTOR_KEYS.recovery.jwk);
    const authorizing = VECTORS.fixtures['a rewind from a forged head by the pinned recovery key'] as Signed<RootTransition>;
    const other = await signTransition({ ...authorizing.body, newRootKeys: [VECTOR_KEYS.a4StepUp.pub], issued: '2026-10-27T09:00:00.000Z' }, recovery.privateKey, recovery.pub);
    const result = await advanceHead(VECTORS.fixtures['remote r3'] as SignedOrgState, [VECTORS.fixtures['remote r4 under the recovered root']], [other, authorizing]);
    expect(result.head.state.version).toBe(4);
    expect(result.transitions).toEqual([authorizing]);
  });

  it('takes only transitions the recovery key signed, never one a peer forged beside a successor', async () => {
    const forged = await signTransition({ org: org.id, fromVersion: 1, newRootKeys: [keys.a3StepUp.pub], issued: '2099-01-01T00:00:00.000Z' }, keys.stranger.privateKey, keys.stranger.pub);
    const result = await advanceHead(org.states.r1, [org.states.r2], [forged]);
    expect(result.head.state.version).toBe(2);
    expect(result.transitions).toEqual([]);
  });
});

describe('the message vocabulary', () => {
  it('reads a known message, passes over an unknown kind, and refuses a known one out of shape', () => {
    expect(readMessage('device', { t: 'sub', sub: 's1', session: { lane: 'B', id: 'x' }, cursor: { epoch: 'launch', seq: 4, idx: 2 }, credit: 1024 }).kind).toBe('message');
    expect(readMessage('device', { t: 'sub', sub: 's1', session: { lane: 'A', id: 'x' }, cursor: { epoch: 'sub-1', seq: 4, idx: 2 }, credit: 1024 }).kind).toBe('malformed');
    expect(readMessage('device', { t: 'sub', sub: 's1', session: { lane: 'A', id: 'x' }, cursor: null, credit: 5 * 1024 * 1024 }).kind).toBe('malformed');
    expect(readMessage('device', { t: 'future-thing', x: 1 })).toEqual({ kind: 'unknown', t: 'future-thing' });
    expect(readMessage('device', { t: 'constructor' })).toEqual({ kind: 'unknown', t: 'constructor' });
    expect(readMessage('device', { t: 'caps' }).kind).toBe('unknown'); // the endpoint's, not a device's
    expect(readMessage('endpoint', { t: 'caps', member: 'm', device: 'd', clientClass: 'web-cards', machine: { grades: ['spawn'] }, stateVersion: 3 }).kind).toBe('message');
    expect(readMessage('endpoint', { t: 'ack', opId: 'op-0123456789abcdef', state: 'refused' }).kind).toBe('malformed');
    expect(readMessage('endpoint', { t: 'close', reason: 'behind', stateVersion: 4 }).kind).toBe('message');
    expect(readMessage('device', { t: 'part', id: 0, index: 0, count: 2, data: '' }).kind).toBe('malformed');
  });
});
