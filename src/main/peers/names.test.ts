// A sminos machine name to its one ref (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §3): over the org
// protocol's shared vectors, an enrolled machine, a renamed one, and a delegated VM named by its certificate, retired and
// recreated under its name.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importSigningKey, keyId, NO_CERTIFICATES, signRecord, SIGNING_DOMAINS, type Certificates, type SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import { namesOf } from './names';

// the shared vectors, read as files (main's project does not compile the vectors' module)
const VECTORS_DIR = join(__dirname, '../../../apps/org-protocol/vectors');
const VECTORS = JSON.parse(readFileSync(join(VECTORS_DIR, 'vectors.json'), 'utf8')) as { fixtures: Record<string, unknown> };
const VECTOR_KEYS = (JSON.parse(readFileSync(join(VECTORS_DIR, 'keys.json'), 'utf8')) as { keys: Record<'delegation' | 'vm1Next', { pub: string; jwk: JsonWebKey }> }).keys;
const NOW = new Date('2026-10-28T00:00:00.000Z');
const fixture = <T>(name: string) => VECTORS.fixtures[name] as T;
const V2 = fixture<SignedOrgState>('v2').state;
const VM1 = fixture<Certificates['certs'][number]>('cert vm-1');
const ORG = VM1.body.org;
const REF_VM1 = VM1.body.machine;
const REF_MINI = V2.machines.find((machine) => machine.name === 'mini')!.ref;

/** vm-1's certificate issued again under its name, to another ref and key, by its delegation. */
async function recreated(): Promise<Certificates['certs'][number]> {
  const delegation = await importSigningKey(VECTOR_KEYS.delegation.jwk);
  const body = { ...VM1.body, machine: `${REF_VM1}-next`, pub: VECTOR_KEYS.vm1Next.pub, issued: '2026-10-27T12:00:00.000Z' };
  return signRecord(SIGNING_DOMAINS.machineCert, body, delegation.privateKey, delegation.pub);
}

/** The first vm-1's retirement, signed by its delegation. */
async function retirement(): Promise<Certificates['retirements'][number]> {
  const delegation = await importSigningKey(VECTOR_KEYS.delegation.jwk);
  return signRecord(SIGNING_DOMAINS.certRetire, { org: ORG, keyId: await keyId(VM1.body.pub), notAfter: '2026-10-27T11:00:00.000Z' }, delegation.privateKey, delegation.pub);
}

describe('a machine name’s ref', () => {
  it('maps an enrolled machine’s name without regard to case, a live certificate’s name, and no unknown name', async () => {
    const refOf = await namesOf(V2, { certs: [VM1], retirements: [] }, NOW);
    expect(refOf('MINI')).toBe(REF_MINI);
    expect(refOf('vm-1')).toBe(REF_VM1);
    expect(refOf('nowhere')).toBeNull();
    expect((await namesOf(V2, NO_CERTIFICATES, NOW))('vm-1')).toBeNull();
  });

  it('maps a VM retired and recreated under its name to the new ref alone, the retired certificate counting for none', async () => {
    const refOf = await namesOf(V2, { certs: [VM1, await recreated()], retirements: [await retirement()] }, NOW);
    expect(refOf('vm-1')).toBe(`${REF_VM1}-next`);
  });

  it('maps a name two live certificates claim under two refs to none', async () => {
    const refOf = await namesOf(V2, { certs: [VM1, await recreated()], retirements: [] }, NOW);
    expect(refOf('vm-1')).toBeNull();
  });
});
