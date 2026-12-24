// The project channel's verification (P5 O8 M7a, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M7a's
// *Verification* and Proves for verify.test.ts): a device's `human` verified by its signature alone, its member the
// author; a machine's v2 event with its attested owners; and DX1 history's checkpoints, made and extended only over the
// very events their records attest. What a held log then reads is cache.test.ts's. Real signed states, events and
// records, made with the protocol package's own signing.
import { describe, expect, it } from 'vitest';
import { ChannelOrg as Org, ORG, S1 } from '../../../../test/org/channel-world';
import { checkpointOf, eventHash, extendCheckpoint, judgeEvent } from './verify';

describe("a device's human", () => {
  it('verifies by its signature alone, its author the writer\'s member as the held head names them', async () => {
    const o = await Org.make();
    const words = await o.human(o.B, o.bDevice, 1, 'hello from Ana');
    expect(await judgeEvent(words, o.judging())).toEqual({ label: 'verified', author: { id: o.B, email: 'ana@example.com', name: 'Ana' } });
    const mine = await o.human(o.A, o.app, 1, 'hi');
    expect(await judgeEvent(mine, o.judging())).toEqual({ label: 'verified', author: { id: o.A, email: 'sam.owner@example.com', name: 'Sam' } });
  });

  it("fails when its writer's member is not the event's member, whoever signed it", async () => {
    const o = await Org.make();
    const elsewhere = await o.human(o.B, o.bDevice, 1, 'mine, filed as A', o.A);
    expect(await judgeEvent(elsewhere, o.judging())).toMatchObject({ failed: expect.any(String) });
  });

  it("fails when another member's device signed it", async () => {
    const o = await Org.make();
    const forged = await o.human(o.A, o.bDevice, 1, 'B signing as A');
    expect(await judgeEvent(forged, o.judging())).toMatchObject({ failed: expect.any(String) });
  });
});

describe("a machine's v2 event", () => {
  it('verifies with its attested owners, named from the held head', async () => {
    const o = await Org.make();
    expect(await judgeEvent(await o.say(o.mini, 1, 'hello'), o.judging())).toEqual({
      label: 'verified',
      owners: [{ id: o.A, email: 'sam.owner@example.com', name: 'Sam' }],
    });
  });

  it('verifies without owners when its attestation claims an owner the machine lacks', async () => {
    const o = await Org.make();
    expect(await judgeEvent(await o.say(o.mini, 1, 'B owns me', [o.B]), o.judging())).toEqual({ label: 'verified' });
  });
});

describe('DX1 history', () => {
  async function attested(o: Org, count = 3) {
    const events = Array.from({ length: count }, (_, i) => o.dx1('oldmini', i + 1));
    const record = await o.attest(events);
    const cp = await checkpointOf(record, events, o.judging());
    return { events, record, cp };
  }

  it("makes no checkpoint from a record the events don't fold to, from one missing a position, or from another project's", async () => {
    const o = await Org.make();
    const events = [o.dx1('oldmini', 1), o.dx1('oldmini', 2)];
    const record = await o.attest(events);
    expect(await checkpointOf(record, [events[0], o.dx1('oldmini', 2, 'swapped')], o.judging())).toBeNull();
    expect(await checkpointOf(record, [events[1]], o.judging())).toBeNull();
    expect(await checkpointOf(record, events, { ...o.judging(), ctx: { org: ORG, project: '2f0e2d3c-4b5a-4968-8776-a5b4c3d2e1f0' } })).toBeNull();
  });

  it('extends a checkpoint over the newer events alone, by the chain its record fixes, and only with them whole and in turn', async () => {
    const o = await Org.make();
    const { events, cp } = await attested(o, 3);
    const newer = [o.dx1('oldmini', 4), o.dx1('oldmini', 5)];
    const record = await o.attest([...events, ...newer]);
    const next = await extendCheckpoint(cp!, record, newer, o.judging()); // the prefix isn't given
    expect(next).toMatchObject({ writer: events[0].writer, upTo: 5, by: { ref: o.mini.ref, name: 'mini' }, record });
    expect(next!.hashes).toEqual({ ...cp!.hashes, '4': eventHash(newer[0]), '5': eventHash(newer[1]) });
    expect(await extendCheckpoint(cp!, record, [newer[1]], o.judging())).toBeNull(); // a position missing
    expect(await extendCheckpoint(cp!, record, [...newer, o.dx1('oldmini', 5, 'a second copy')], o.judging())).toBeNull(); // one repeated
    expect(await extendCheckpoint(cp!, record, [newer[0], o.dx1('oldmini', 5, 'swapped')], o.judging())).toBeNull(); // other bytes
    const forged = { ...record, sig: { ...record.sig, value: `${record.sig.value.slice(0, -6)}AAAAAA` } };
    expect(await extendCheckpoint(cp!, forged, newer, o.judging())).toBeNull(); // no signer
    expect(await extendCheckpoint(cp!, await o.attest(events.slice(0, 2)), [], o.judging())).toBeNull(); // no further
  });
});

describe('the rest', () => {
  it('fails an event with neither a signature nor a code, and one without a position', async () => {
    const o = await Org.make();
    expect(await judgeEvent({ writer: `mini/${S1}`, seq: 1, kind: 'say', text: 'bare' }, o.judging())).toMatchObject({ failed: 'malformed' });
    expect(await judgeEvent({ kind: 'say' }, o.judging())).toMatchObject({ failed: 'malformed' });
  });
});
