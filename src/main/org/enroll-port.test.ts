// The enrollment as the SSH run takes it (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M5, A34, Interfaces 6; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7): A34's classification reads the head and the slot as one snapshot, and a refusal's kind.
import { generateSigningKey, keyId, type OrgState, type SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import { describe, expect, it } from 'vitest';
import { createEnrollPort, refusalKind, type EnrollPortDeps } from './enroll-port';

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
    let slot: ReturnType<EnrollPortDeps['slot']> = { state: after.state, fork: false, refused: null };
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

  it('a slot that lists the key is pending, or a fork when the signer judged it one or the hub refused it for good', async () => {
    const key = await generateSigningKey();
    const id = await keyId(key.pub);
    const proposed = state(5, [{ name: 'build-box', ref: REF, pub: key.pub, owners: [] }]).state;
    const view = () => ({ head: () => state(4, []), certificates: () => ({ certs: [] }) as never });
    const kind = async (slot: ReturnType<EnrollPortDeps['slot']>) => (await port({ view, slot: () => slot }).classify(REF, id)).kind;
    expect(await kind({ state: proposed, fork: false, refused: null })).toBe('pending');
    expect(await kind({ state: proposed, fork: false, refused: '503 hub-updating' })).toBe('pending');
    expect(await kind({ state: proposed, fork: false, refused: 'not-head' })).toBe('pending');
    expect(await kind({ state: proposed, fork: true, refused: 'not-head' })).toBe('fork');
    expect(await kind({ state: proposed, fork: false, refused: '409 bad-signature' })).toBe('fork');
    expect(await kind(null)).toBe('none');
  });

  it('reads a refusal as transient or terminal', () => {
    expect(refusalKind(null)).toBeNull();
    for (const detail of ['503 hub-updating', '502', 'not-head', 'rollback', 'credentials (401)', 'denied (403)', 'unreachable (fetch failed)']) expect(refusalKind(detail), detail).toBe('transient');
    for (const detail of ['409 bad-signature', '400 malformed', '409 not-root-signed']) expect(refusalKind(detail), detail).toBe('terminal');
  });
});
