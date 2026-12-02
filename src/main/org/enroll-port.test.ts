// The enrollment as the SSH run takes it (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M5, A34, Interfaces 6; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7): A34's classification reads the head and the slot as one snapshot, and a refusal's kind.
import { generateSigningKey, keyId, type OrgState, type SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import { describe, expect, it } from 'vitest';
import { createEnrollPort, type EnrollPortDeps } from './enroll-port';

const REF = 'AAAAAAAAAAAAAAAAAAAAAA';

function state(version: number, machines: OrgState['machines']): SignedOrgState {
  return { state: { org: 'org-a', version, machines, machineNames: [] } as unknown as OrgState, sigs: [] } as unknown as SignedOrgState;
}

function port(deps: Partial<EnrollPortDeps>) {
  return createEnrollPort({
    enrollment: {} as never,
    view: () => null,
    hub: () => 'https://hub.example.test',
    slot: () => null,
    reread: async () => {},
    onChanged: () => () => {},
    onEnded: () => () => {},
    ...deps,
  });
}

describe('A34: the candidate classified on one snapshot of the head and the slot', () => {
  it('reads both again when the head moves between them: an adoption that clears the slot is read as listed, with its version', async () => {
    const key = await generateSigningKey();
    const id = await keyId(key.pub);
    const before = state(4, []);
    const after = state(5, [{ name: 'build-box', ref: REF, pub: key.pub, owners: [] }]);
    let head = before;
    let slot: ReturnType<EnrollPortDeps['slot']> = { state: after.state, fork: false, waits: 'retrying' };
    let reads = 0;
    const p = port({
      view: () => ({ head: () => head, certificates: () => ({ certs: [] }) as never }),
      // the adoption lands right after the head's first read: the slot is cleared, the head moves
      slot: () => {
        if (reads++ === 0) {
          head = after;
          slot = null;
        }
        return slot;
      },
    });
    expect(await p.classify(REF, id)).toEqual({ kind: 'listed', version: 5 });
  });

  it('reads both again when the head is replaced at the same version (a recovery): the head after it decides', async () => {
    const key = await generateSigningKey();
    const id = await keyId(key.pub);
    const rewound = state(4, []);
    const recovered = state(4, [{ name: 'build-box', ref: REF, pub: key.pub, owners: [] }]);
    let head = rewound;
    let reads = 0;
    const p = port({
      view: () => ({ head: () => head, certificates: () => ({ certs: [] }) as never }),
      slot: () => {
        if (reads++ === 0) head = recovered; // replaced between the head's read and the slot's, its version unchanged
        return null;
      },
    });
    expect(await p.classify(REF, id)).toEqual({ kind: 'listed', version: 4 });
  });

  it('a slot that lists the key is pending with what it waits on, and a fork only on the signer’s own verdict', async () => {
    const key = await generateSigningKey();
    const id = await keyId(key.pub);
    const proposed = state(5, [{ name: 'build-box', ref: REF, pub: key.pub, owners: [] }]).state;
    const held = state(4, []);
    const view = () => ({ head: () => held, certificates: () => ({ certs: [] }) as never });
    const classify = async (slot: ReturnType<EnrollPortDeps['slot']>) => port({ view, slot: () => slot }).classify(REF, id);
    for (const waits of ['retrying', 'blocked', 'refused'] as const) expect(await classify({ state: proposed, fork: false, waits })).toEqual({ kind: 'pending', waits });
    expect(await classify({ state: proposed, fork: true, waits: 'refused' })).toEqual({ kind: 'fork' });
    expect(await classify(null)).toEqual({ kind: 'none' });
  });
});
