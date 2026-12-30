// RW11 H3: what a machine's replaced key still says while its `notAfter` lies ahead. It speaks for what its own machine
// wrote until then, and for nothing else: no channel, no record of the machine's, no grant bound to it anew, no return.
import { generateSigningKey, grantProblems, keyId, machineKeys, NO_CERTIFICATES, signEvent, signRecord, SIGNING_DOMAINS, verifyEndpointRecord, verifyEvent, verifyListing, verifyProjectsRecord, verifySuccessor, type EndpointRecord, type Grant, type Listing, type ProjectsRecord, type SignedOrgState } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { speaksFor } from '../../src/endpoint/enroll';
import type { EnrollmentFile } from '../../src/endpoint/state/store';
import { genesis, iso, memberId, newDevice, successor } from './org-fixtures';

const REF = 'q4Hc2Wv9Kp0Lm8Tr1Xy7Za' as Grant['machine'];

describe('a replaced key inside its time', () => {
  it('speaks for its own machine’s writings and nothing else', async () => {
    const [owner, a1, old, next] = [memberId(), await newDevice('a1'), await generateSigningKey(), await generateSigningKey()];
    let head: SignedOrgState = await genesis('acme', owner, a1, await generateSigningKey());
    head = await successor(head, [a1], (s) => {
      s.machines.push({ name: 'host', ref: REF, pub: old.pub, owners: [owner] });
      s.machineNames.push({ name: 'host', ref: REF });
    });
    const kid = await keyId(old.pub);
    const [now, notAfter] = [Date.now(), Date.now() + 25 * 3_600_000];
    const replaced = await successor(head, [a1], (s) => {
      s.machines[0].pub = next.pub;
      s.retired.push({ keyId: kid, pub: old.pub, notAfter: iso(notAfter), holder: { machine: REF } });
    });
    const at = new Date(now + 1000);
    const written = (writer: string, created: string) => signEvent({ org: 'acme', project: 'p' }, { ts: created, created, writer, seq: 1, kind: 'say' }, old.privateKey, old.pub);
    const judge = async (writer: string, created: number) => {
      const verdict = await verifyEvent({ org: 'acme', project: 'p' }, replaced.state, (await written(writer, iso(created))) as never, NO_CERTIFICATES, at);
      return verdict.ok || verdict.code;
    };
    expect(await judge('host/human', now + 500)).toBe(true);
    expect(await judge('host/human', notAfter + 1)).toBe('expired');
    expect(await judge('other/human', now + 500)).toBe('unknown-signer');

    // No channel: a device takes only the ref's current key, and the machine doesn't take itself for the ref with it.
    expect((await machineKeys(replaced.state, REF, NO_CERTIFICATES, at)).keys).toEqual([next.pub]);
    expect(await speaksFor(replaced, NO_CERTIFICATES, { ref: REF } as EnrollmentFile, kid, at)).toBe(false);
    // No record of the machine's.
    const listing: Listing = { org: 'acme', machine: REF, session: crypto.randomUUID(), revision: 1, issued: iso(now), fields: { owners: [owner], project: null, lane: 'A', state: 'idle', title: '' } };
    const endpoint: EndpointRecord = { org: 'acme', machine: REF, addresses: [], issued: iso(now) };
    const projects = { org: 'acme', machine: REF, revision: 1, issued: iso(now), locations: [] } as unknown as ProjectsRecord;
    expect((await verifyListing(replaced.state, await signRecord(SIGNING_DOMAINS.listing, listing, old.privateKey, old.pub), NO_CERTIFICATES, at)).ok).toBe(false);
    expect((await verifyEndpointRecord(replaced.state, await signRecord(SIGNING_DOMAINS.endpoint, endpoint, old.privateKey, old.pub), NO_CERTIFICATES, at)).ok).toBe(false);
    expect((await verifyProjectsRecord(replaced.state, await signRecord(SIGNING_DOMAINS.projects, projects, old.privateKey, old.pub), NO_CERTIFICATES, at)).ok).toBe(false);
    // Under the current key the same records are taken, so it is the key that is refused.
    expect((await verifyEndpointRecord(replaced.state, await signRecord(SIGNING_DOMAINS.endpoint, endpoint, next.privateKey, next.pub), NO_CERTIFICATES, at)).ok).toBe(true);
    // No grant is made for it, and no state lists it again.
    const grant: Grant = { org: 'acme', machine: REF, machineKey: kid, member: owner, rights: ['shell'], version: 1, issued: iso(now) };
    expect(await grantProblems(replaced.state, NO_CERTIFICATES, grant, await keyId(a1.stepUp.pub), at)).not.toEqual([]);
    const back = await successor(replaced, [a1], (s) => void (s.machines[0].pub = old.pub));
    expect((await verifySuccessor(replaced, back, [])).ok).toBe(false);
  });
});
