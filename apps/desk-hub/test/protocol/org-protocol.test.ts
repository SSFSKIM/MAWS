// The protocol package (apps/org-protocol) as the hub consumes it: each dual-coded event's v1 mac verifies with DX1's
// `verify`, unchanged (M1's dual coding order).
import { VECTORS } from 'org-protocol/vectors';
import { describe, expect, it } from 'vitest';
import { base64urlDecode } from '../../src/protocol/base64url';
import { importOrgKey, verify } from '../../src/protocol/codes';

describe('the protocol package, in Node', () => {
  it("dual-codes events DX1's verify accepts unchanged, and refuses once the v2 sig is touched", async () => {
    expect(VECTORS.dual.length).toBeGreaterThan(0);
    for (const { orgKey, project, event } of VECTORS.dual) {
      const key = await importOrgKey(base64urlDecode(orgKey));
      expect(await verify(key, 'log', project, event)).toBe(true);
      const sig = event.sig as { kid: string; value: string };
      const touched = { ...event, sig: { ...sig, value: `${sig.value.slice(0, -2)}AA` } };
      expect(await verify(key, 'log', project, touched)).toBe(false);
    }
  });
});
