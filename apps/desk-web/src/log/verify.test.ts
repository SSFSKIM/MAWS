// Every log event is verified before it is drawn (§6): the dual-coded events the hub serves pass, and a withheld
// tombstone is told apart. The code itself is the protocol's (desk-hub's test/protocol/codes.test.ts), and a forged or
// malformed event kept out of what is drawn is project-log.test.ts's.
import { describe, expect, it } from 'vitest';
import { importOrgKey } from 'desk-hub/protocol';
import { DUAL_VECTORS, VECTOR_KEY, VECTOR_PROJECT } from '../../test/vectors';
import { verifyLogEvent } from './verify';

describe('verifyLogEvent', () => {
  it("passes a dual-coded event, whose mac covers the v2 sig it carries, and fails it once the sig is touched", async () => {
    expect(DUAL_VECTORS.length).toBeGreaterThan(0);
    for (const v of DUAL_VECTORS) {
      const k = await importOrgKey(v.orgKey);
      expect(await verifyLogEvent(k, v.project, v.event), v.name).toEqual({ ok: true });
      const sig = v.event.sig!;
      expect(await verifyLogEvent(k, v.project, { ...v.event, sig: { ...sig, value: `${sig.value.slice(0, -2)}AA` } }), v.name).toEqual({ ok: false, reason: 'bad-code' });
    }
  });

  // P5 O18 D5: the hub keeps a content-free tombstone at a position it withheld, and serves it in its writer's stream
  // so readers continue past it. It is no event and no forgery: neither drawn nor reported.
  it('reads a withheld tombstone as withheld, and one with anything more as malformed', async () => {
    const k = await importOrgKey(VECTOR_KEY);
    expect(await verifyLogEvent(k, VECTOR_PROJECT, { writer: 'mini/s1', seq: 3, withheld: true })).toEqual({ ok: false, reason: 'withheld' });
    expect(await verifyLogEvent(k, VECTOR_PROJECT, { writer: 'mini/s1', seq: 3, withheld: true, text: 'hi' })).toEqual({ ok: false, reason: 'malformed' });
  });
});
