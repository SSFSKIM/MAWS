// The endpoint's channel table (O10 M4), over in-memory carriers: RL2's handshake through `acceptChannel`, `caps`
// first, the per-channel loop, liveness, holds, `caps` again on a change of grades, and the relay carrier's stream, held
// until the hub link has room. The suite over the hub and the direct listener is channel-suite.ts.
import { generateSigningKey, memoryOrgView, type ByteDuplex, type Channel, type ChannelMessage, type OrgView, type Right, type SignedOrgState, type SigningKey } from 'org-protocol';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { duplexPair } from '../../apps/org-protocol/test-support/tamper-relay.ts';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import { createEndpoint } from '../../src/endpoint';
import { Channels, type RemoteChannel } from '../../src/endpoint/channels';
import type { ChannelHandler } from '../../src/endpoint/hub-link';
import { fakeServices, mintRef } from './fake-services';
import { genesis, memberId, newDevice, successor, type TestDevice } from './org-fixtures';

const ORG = 'org-m4';
const REF = mintRef();
const OWNER_GRADES: Right[] = ['spawn', 'shell', 'machine-admin'];
let machineKey: SigningKey;
let a1: TestDevice;
let b1: TestDevice;
let b2: TestDevice;
const A = memberId();
const B = memberId();
let chain: SignedOrgState[];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  machineKey = await generateSigningKey();
  a1 = await newDevice('a1');
  b1 = await newDevice('b1');
  b2 = await newDevice('b2');
  const g = await genesis(ORG, A, a1, await generateSigningKey());
  const s2 = await successor(g, [a1], (s) => {
    s.machines.push({ name: 'mini', ref: REF, pub: machineKey.pub, owners: [A] });
    s.machineNames.push({ name: 'mini', ref: REF });
    s.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [b1.device, b2.device] });
  });
  chain = [g, s2];
});

type Harness = {
  channels: Channels;
  view: OrgView;
  log: string[];
  holds: Set<string>;
  counts: { relayed: number; direct: number };
  rights: Map<string, Right[]>;
  serving: { on: boolean };
};
const live: Harness[] = [];

afterEach(async () => {
  for (const h of live.splice(0)) await h.channels.closeAll('restart');
});

function harness(options: { pingMs?: [number, number]; gate?: { reached(): void; open: Promise<void> } } = {}): Harness {
  const view = memoryOrgView({ chain: [...chain] });
  const log: string[] = [];
  const holds = new Set<string>();
  const counts = { relayed: 0, direct: 0 };
  const rights = new Map<string, Right[]>([[A, OWNER_GRADES]]);
  const serving = { on: true };
  let n = 0;
  const channels: Channels = new Channels({
    identity: () => (serving.on ? { ref: REF, key: machineKey, build: 'm4-unit', capabilities: [] } : null),
    org: () => view,
    adopt: async (states, transitions) => {
      await view.advance(states as SignedOrgState[], transitions as never);
      channels.adopted(view.head().state);
    },
    rights: async (member) => {
      options.gate?.reached();
      await options.gate?.open;
      return rights.get(member) ?? [];
    },
    hold: (reason, standing) => {
      const id = `${reason}${standing ? ' (standing)' : ''}#${n++}`;
      holds.add(id);
      return () => void holds.delete(id);
    },
    counts: (c) => Object.assign(counts, c),
    log: (line) => void log.push(line),
    pingMs: options.pingMs,
  });
  const h = { channels, view, log, holds, counts, rights, serving };
  live.push(h);
  return h;
}

function device(who: TestDevice, member: string, clientClass: 'native-mac' | 'web-cards' = 'native-mac', view = memoryOrgView({ chain: [...chain] })): Device {
  return new Device({ identity: { org: ORG, member, device: who.device.id, clientClass, channelKey: who.channel, build: 'device', capabilities: [] }, org: view });
}

/** A carrier pair whose endpoint end the harness accepts as a direct channel. */
const dialDirect = (h: Harness, deadlineMs?: number) => () => {
  const [mine, theirs] = duplexPair();
  void h.channels.accept('direct', theirs, deadlineMs === undefined ? {} : { deadlineMs });
  return mine;
};

/** Messages a channel received, in order, and its close. */
function watch(channel: Channel): { messages: ChannelMessage[]; closed: Promise<string> } {
  const messages: ChannelMessage[] = [];
  channel.onMessage((m) => void messages.push(m));
  const closed = new Promise<string>((resolve) => channel.onClose((reason) => resolve(reason)));
  return { messages, closed };
}

async function until<T>(probe: () => T | undefined | false, what: string, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = probe();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(5);
  }
}

describe('admission', () => {
  it('sends `caps` first, with the member’s grades on the machine, holds mawsd while the channel is open and counts it by carrier', async () => {
    const h = harness();
    const channel = await device(a1, A).open(dialDirect(h), REF);
    const seen = watch(channel);
    const caps = await until(() => seen.messages[0], 'caps');
    expect(caps).toEqual({ t: 'caps', member: A, device: 'a1', clientClass: 'native-mac', machine: { grades: OWNER_GRADES }, stateVersion: 2 });
    expect(h.counts).toEqual({ relayed: 0, direct: 1 });
    expect(h.holds.size).toBe(1);
    expect([...h.holds][0]).toMatch(/^channel \(standing\)#/); // P5 Decision Log 273: a connection's hold, no operation
    const other = await device(b1, B).open(dialDirect(h), REF);
    const b = watch(other);
    expect(await until(() => b.messages[0], 'caps')).toMatchObject({ t: 'caps', member: B, device: 'b1', machine: { grades: [] } });
    expect(h.counts.direct).toBe(2);
    expect(h.holds.size).toBe(1);
    channel.close('done');
    other.close('done');
    await until(() => h.counts.direct === 0, 'both channels gone');
    expect(h.holds.size).toBe(0);
  });

  it('closes, and never registers, a channel whose handshake finished as the endpoint stopped serving', async () => {
    let open!: () => void;
    let reached!: () => void;
    const verified = new Promise<void>((resolve) => (reached = resolve));
    const h = harness({ gate: { reached, open: new Promise<void>((resolve) => (open = resolve)) } });
    const [mine, theirs] = duplexPair();
    const accepting = h.channels.accept('direct', theirs);
    const opening = device(a1, A).open(() => mine, REF);
    const refused = expect(opening).rejects.toThrow('unavailable');
    await verified;
    h.serving.on = false;
    open();
    expect(await accepting).toBeNull();
    await refused;
    expect(h.counts.direct).toBe(0);
    expect(h.holds.size).toBe(0);
  });

  it('closes a handshake still unfinished at its deadline', async () => {
    const h = harness();
    const [mine, theirs] = duplexPair();
    const closed = new Promise<string>((resolve) => mine.onClose?.(resolve));
    const started = Date.now();
    expect(await h.channels.accept('direct', theirs, { deadlineMs: 100 })).toBeNull();
    expect(await closed).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('the loop', () => {
  it('answers `ping` with `pong`, ignores a kind it doesn’t know with one log line, and closes on a malformed known one', async () => {
    const h = harness();
    const dev = device(a1, A);
    const channel = await dev.open(dialDirect(h), REF);
    const pong = await dev.request(channel, { t: 'ping', at: 42 }, (m): m is ChannelMessage => m.t === 'pong');
    expect(pong).toEqual({ t: 'pong', at: 42, received: expect.any(Number), sent: expect.any(Number) });
    await channel.send({ t: 'gossip', words: 'from a newer device' });
    await channel.send({ t: 'gossip' });
    expect(await dev.request(channel, { t: 'ping', at: 43 }, (m): m is ChannelMessage => m.t === 'pong')).toMatchObject({ t: 'pong', at: 43 });
    expect(h.log.filter((line) => line.includes('gossip'))).toHaveLength(1);
    const seen = watch(channel);
    await channel.send({ t: 'call', name: 'daemon.status' });
    expect(await seen.closed).toBe('malformed');
  });

  it('keeps a channel that answers its pings, and closes one that misses two', async () => {
    const h = harness({ pingMs: [40, 60] });
    const answering = await device(a1, A).open(dialDirect(h), REF);
    let pings = 0;
    answering.onMessage((m) => {
      if (m.t !== 'ping') return;
      pings++;
      void answering.send({ t: 'pong', at: m.at });
    });
    const silent = await device(b1, B).open(dialDirect(h), REF);
    const seen = watch(silent);
    expect(await seen.closed).toBe('timeout');
    expect(seen.messages.filter((m) => m.t === 'ping')).toHaveLength(2);
    await sleep(300);
    expect(answering.closed).toBe(false);
    expect(pings).toBeGreaterThanOrEqual(2);
    expect(h.counts.direct).toBe(1);
  });
});

describe('a new head', () => {
  it('sends `caps` again when the device’s grades change, and not otherwise', async () => {
    const h = harness();
    const b = watch(await device(b1, B).open(dialDirect(h), REF));
    await until(() => b.messages.length === 1, 'caps');
    h.channels.refreshCaps();
    await sleep(50);
    expect(b.messages).toHaveLength(1);
    h.rights.set(B, ['spawn']);
    h.channels.refreshCaps();
    const again = await until(() => b.messages[1], 'caps again');
    expect(again).toMatchObject({ t: 'caps', member: B, device: 'b1', machine: { grades: ['spawn'] } });
  });
});

describe('the relay carrier', () => {
  /** The hub's side of RL1's multiplex for one app channel: the device's first message opens it, numbered 7. */
  function relayed(h: Harness, writable?: (signal?: AbortSignal) => Promise<void>): ByteDuplex {
    const toDevice: Array<(bytes: Uint8Array) => void> = [];
    const deviceClose: Array<(reason: string) => void> = [];
    let opened = false;
    const handler: ChannelHandler = h.channels.relay({
      sendChannel: (channel, bytes) => {
        expect(channel).toBe(7);
        const copy = Uint8Array.from(bytes);
        setTimeout(() => toDevice.forEach((l) => l(copy)), 0);
        return true;
      },
      closeChannel: (channel) => {
        expect(channel).toBe(7);
        setTimeout(() => deviceClose.forEach((l) => l('closed')), 0);
      },
      ...(writable === undefined ? {} : { writable }),
    });
    return {
      send: (bytes) => {
        const copy = Uint8Array.from(bytes);
        setTimeout(() => {
          if (!opened) {
            opened = true;
            handler.opened(7, copy);
          } else handler.data(7, copy);
        }, 0);
      },
      onBytes: (l) => void toDevice.push(l),
      onClose: (l) => void deviceClose.push(l),
      close: () => setTimeout(() => handler.closed(7, 'closed'), 0),
    };
  }

  it('holds a relayed channel’s stream until the hub link has room, and never its control messages', async () => {
    const h = harness();
    let room: () => void = () => {};
    let full = true;
    const writable = () => (full ? new Promise<void>((resolve) => (room = resolve)) : Promise.resolve());
    let remote: RemoteChannel | null = null;
    h.channels.setRoutes({ call: (ch) => void (remote = ch) });
    const channel = await device(a1, A).open(() => relayed(h, writable), REF);
    const seen = watch(channel);
    await channel.send({ t: 'call', id: 'c1', name: 'daemon.status', input: {} });
    const ch = await until(() => remote ?? undefined, 'the call');
    let taken = false;
    const streamed = ch.transmit({ t: 'ev', sub: 's', epoch: 'e', seq: 1, body: 'one' }).then((ok) => void (taken = ok));
    ch.send({ t: 'result', id: 'c1', ok: true, output: null });
    // Both reach the device in the order they were sent; only the stream's sender waits for room.
    await until(() => seen.messages.length === 3, 'the stream message and the result');
    expect(seen.messages.slice(1).map((m) => m.t)).toEqual(['ev', 'result']);
    expect(taken).toBe(false);
    full = false;
    room();
    await streamed;
    expect(taken).toBe(true);
  });
});

describe('which daemon binds the direct listener', () => {
  it('a unit daemon does; a private one only under MAWS_ENDPOINT_DIRECT=1', async () => {
    const cases: Array<['unit' | 'private', Record<string, string>, boolean]> = [
      ['unit', {}, true],
      ['private', {}, false],
      ['private', { MAWS_ENDPOINT_DIRECT: '1' }, true],
      ['private', { MAWS_ENDPOINT_DIRECT: 'yes' }, false],
    ];
    for (const [kind, env, binds] of cases) {
      const services = fakeServices({ kind });
      const endpoint = createEndpoint({ env, direct: { interfaces: () => ({}) } });
      await endpoint.start(services);
      expect(endpoint.direct !== null).toBe(binds);
      // Unenrolled, it serves nothing: the listener waits for the machine to be listed.
      expect(endpoint.status().listener).toEqual({ bound: false });
      await endpoint.stop();
      services.cleanup();
    }
  });
});
