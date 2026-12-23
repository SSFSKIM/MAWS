// A writer's rule on passkeys (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3; the Fleet View
// composite's D10): a successor that adds a device whose passkey another device of it lists, by credential id or by
// public key, certifies nothing (`checkCertified` takes a certificate only from a passkey exactly one device lists), so
// the approving writers refuse it. The rule judges only what a successor adds, and no verifier runs it: a state already
// signed with a shared passkey still verifies, and such a head blocks no unrelated change.
import { describe, expect, it } from 'vitest';
import { base64urlEncode } from '../src/base64url.ts';
import { generateSigningKey, keyId, type SigningKey } from '../src/keys.ts';
import { endorseDevice, signOrgState, stateHash, verifySuccessor } from '../src/org-state.ts';
import { addedPasskeyClashes } from '../src/passkeys.ts';
import type { Device, OrgState, Passkey, SignedOrgState } from '../src/types.ts';

const ORG = 'org-passkeys';
const A = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';
const B = '1a1b2c3d4e5f60718293a4b5c6d7e8f9';
const C = '2a1b2c3d4e5f60718293a4b5c6d7e8f9';

async function passkey(): Promise<Passkey> {
  return { credentialId: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), publicKey: (await generateSigningKey()).pub, rpId: 'site.test' };
}

async function browser(id: string, key: Passkey): Promise<Omit<Device, 'endorsement'>> {
  return { id, class: 'web-cards', keyStorage: 'webcrypto', channelPub: (await generateSigningKey()).pub, passkey: key };
}

/** A genesis of admin A, whose Mac `a1` is the root, with members B and C who have no device yet. */
async function world() {
  const root: SigningKey = await generateSigningKey();
  const a1: Device = { id: 'a1', class: 'native-mac', keyStorage: 'software', channelPub: (await generateSigningKey()).pub, stepUpPub: root.pub };
  const state: OrgState = {
    org: ORG,
    version: 1,
    prev: null,
    issued: new Date().toISOString(),
    root: { keys: [await keyId(root.pub)], recoveryPub: (await generateSigningKey()).pub },
    members: [
      { id: A, email: 'owner@example.com', role: 'admin', devices: [a1] },
      { id: B, email: 'bea@example.com', role: 'member', devices: [] },
      { id: C, email: 'cal@example.com', role: 'member', devices: [] },
    ],
    machines: [],
    machineNames: [],
    retired: [],
    revoked: [],
    delegations: [],
    projects: [],
  };
  const genesis = await signOrgState(state, [root]);
  /** The successor of `head`, changed by `edit`, signed by the root. */
  const next = async (head: SignedOrgState, edit: (s: OrgState) => void | Promise<void>): Promise<SignedOrgState> => {
    const s = structuredClone(head.state);
    s.version += 1;
    s.prev = await stateHash(head.state);
    await edit(s);
    return signOrgState(s, [root]);
  };
  /** `device` as A's later device, endorsed by the root Mac. */
  const endorsedByA = async (device: Omit<Device, 'endorsement'>): Promise<Device> => ({ ...device, endorsement: await endorseDevice(ORG, A, device, root.privateKey, root.pub) });
  const member = (s: OrgState, id: string) => s.members.find((m) => m.id === id)!;
  return { genesis, next, endorsedByA, member };
}

describe('addedPasskeyClashes', () => {
  it('names a device the successor adds whose passkey another device lists, by credential id or by public key, with its holders', async () => {
    const { genesis, next, endorsedByA, member } = await world();
    const listed = await passkey();
    const head = await next(genesis, async (s) => void member(s, A).devices.push(await endorsedByA(await browser('a-phone', listed))));
    const sameCredential = await next(head, async (s) => void member(s, B).devices.push(await browser('b-phone', { ...(await passkey()), credentialId: listed.credentialId })));
    expect(addedPasskeyClashes(head.state, sameCredential.state)).toEqual([{ device: 'b-phone', holders: ['a-phone'] }]);
    const sameKey = await next(head, async (s) => void member(s, B).devices.push(await browser('b-phone', { ...(await passkey()), publicKey: listed.publicKey })));
    expect(addedPasskeyClashes(head.state, sameKey.state)).toEqual([{ device: 'b-phone', holders: ['a-phone'] }]);
    // Two devices the same successor adds name each other.
    const both = await next(genesis, async (s) => {
      member(s, B).devices.push(await browser('b-phone', listed));
      member(s, C).devices.push(await browser('c-phone', listed));
    });
    expect(addedPasskeyClashes(genesis.state, both.state)).toEqual([
      { device: 'b-phone', holders: ['c-phone'] },
      { device: 'c-phone', holders: ['b-phone'] },
    ]);
    // A listed device whose passkey the successor swaps for another device's is a passkey it adds.
    const other = await passkey();
    const two = await next(head, async (s) => void member(s, B).devices.push(await browser('b-phone', other)));
    const swapped = await next(two, (s) => void (member(s, B).devices[0].passkey = listed));
    expect(addedPasskeyClashes(two.state, swapped.state)).toEqual([{ device: 'b-phone', holders: ['a-phone'] }]);
  });

  describe('a head that already holds a shared passkey', () => {
    async function shared() {
      const w = await world();
      const key = await passkey();
      const head = await w.next(w.genesis, async (s) => {
        w.member(s, A).devices.push(await w.endorsedByA(await browser('a-phone', key)));
        w.member(s, B).devices.push(await browser('b-phone', key));
      });
      return { ...w, head };
    }

    it('blocks no unrelated change: a member added, a refresh', async () => {
      const { head, next } = await shared();
      const joined = await next(head, (s) => void s.members.push({ id: '3a1b2c3d4e5f60718293a4b5c6d7e8f9', email: 'dee@example.com', role: 'member', devices: [] }));
      const refreshed = await next(head, () => {});
      for (const successor of [joined, refreshed]) {
        expect(addedPasskeyClashes(head.state, successor.state)).toEqual([]);
        expect(await verifySuccessor(head, successor, [])).toEqual({ ok: true });
      }
    });
  });
});
