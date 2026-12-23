// RL1's own shapes (Interfaces §C): the channel multiplex's binary frames, and the endpoint's text frames that are not
// DX2's log plane. Both ends and the hub read them through these, so a frame one writes the others parse alike.
import { describe, expect, it } from 'vitest';
import { CHANNEL_HEADER_BYTES, decodeChannelFrame, encodeChannelFrame, isEndpointHello, RL1_PROTOCOL } from '../src/relay.ts';

const bytes = (...values: number[]) => new Uint8Array(values);

describe('the channel multiplex', () => {
  it('is [u8 type][u32 channel, big-endian][payload]', () => {
    const frame = encodeChannelFrame('data', 0x01020304, bytes(9, 8, 7));
    expect([...frame]).toEqual([2, 1, 2, 3, 4, 9, 8, 7]);
    expect(CHANNEL_HEADER_BYTES).toBe(5);
  });

  it('refuses a frame shorter than its header, an unknown type, and a channel id out of range', () => {
    expect(decodeChannelFrame(bytes(2, 0, 0, 0))).toBeNull();
    expect(decodeChannelFrame(bytes(4, 0, 0, 0, 1))).toBeNull();
    expect(decodeChannelFrame(bytes(0, 0, 0, 0, 1))).toBeNull();
    expect(() => encodeChannelFrame('data', -1, bytes())).toThrow(TypeError);
    expect(() => encodeChannelFrame('data', 2 ** 32, bytes())).toThrow(TypeError);
  });
});

describe("the endpoint's text frames", () => {
  const ref = 'Qm9vdHN0cmFwUmVmMDAx';
  it('tells the endpoint hello from a project hello', () => {
    expect(isEndpointHello({ t: 'hello', protocol: RL1_PROTOCOL, build: 'mawsd@1', machine: ref })).toBe(true);
    expect(isEndpointHello({ t: 'hello', protocol: RL1_PROTOCOL, build: 'mawsd@1', machine: ref, leaseGeneration: 4 })).toBe(true);
    expect(isEndpointHello({ t: 'hello', project: '5b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', name: 'demo', have: {} })).toBe(false);
    expect(isEndpointHello({ t: 'hello', protocol: { major: 1 }, build: 'x', machine: ref })).toBe(false);
    expect(isEndpointHello({ t: 'hello', protocol: RL1_PROTOCOL, build: 'x', machine: 'not a ref' })).toBe(false);
    expect(isEndpointHello({ t: 'hello', protocol: RL1_PROTOCOL, build: 'x', machine: ref, leaseGeneration: -1 })).toBe(false);
  });
});
