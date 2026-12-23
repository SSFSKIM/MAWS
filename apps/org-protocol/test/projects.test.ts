// The projects record and the org's projects assembled from records (the project registry, M1; Interfaces §A of
// docs/doperpowers/plans/2026-11-10-project-registry.md): the machine names, a certificate-only VM's among
// them, and `assembleProjects`' grouping, exclusions and names. The record's own verdicts are the vectors'
// (vectors.test.ts).
import { describe, expect, it } from 'vitest';
import { importSigningKey, keyId } from '../src/keys.ts';
import { assembleProjects, directoryMachineNames, directoryMachines, machineProjectNames } from '../src/projects.ts';
import { NO_CERTIFICATES, signRecord, verifyMachineCert } from '../src/records.ts';
import { SIGNING_DOMAINS, type Certificates, type OrgState, type ProjectLocation, type ProjectsRecord, type SignedOrgState } from '../src/types.ts';
import { ORG, REF_MINI, REF_VM1, REF_VM_BUILD, VECTOR_KEYS, VECTORS } from '../vectors/index.ts';

const NOW = new Date('2026-10-28T00:00:00.000Z');
const fixture = <T>(name: string) => VECTORS.fixtures[name] as T;
const V2 = fixture<SignedOrgState>('v2').state;
const VM1_CERTS: Certificates = { certs: [fixture<Certificates['certs'][number]>('cert vm-1')], retirements: [] };
/** vm-1's certificate reissued under its name to another ref and key, later, signed by its delegation's key. */
async function reissued(old: Certificates['certs'][number]): Promise<Certificates['certs'][number]> {
  const delegation = await importSigningKey(VECTOR_KEYS.delegation.jwk);
  const body = { ...old.body, machine: `${REF_VM1}-next`, pub: VECTOR_KEYS.vm1Next.pub, issued: '2026-10-27T12:00:00.000Z' };
  return signRecord(SIGNING_DOMAINS.machineCert, body, delegation.privateKey, delegation.pub);
}

/** V2 with an admin's retirement of `cert`'s key (the state's `retired`), an hour before it was reissued. */
async function retiredByState(cert: Certificates['certs'][number]): Promise<OrgState> {
  const state = structuredClone(V2);
  state.retired.push({ keyId: await keyId(cert.body.pub), pub: cert.body.pub, notAfter: '2026-10-27T11:00:00.000Z', holder: { machine: cert.body.machine } });
  return state;
}
/** A retirement record of `cert`'s key, signed by its own delegation's key. */
async function retiredByRecord(cert: Certificates['certs'][number]): Promise<Certificates['retirements'][number]> {
  const delegation = await importSigningKey(VECTOR_KEYS.delegation.jwk);
  return signRecord(SIGNING_DOMAINS.certRetire, { org: ORG, keyId: await keyId(cert.body.pub), notAfter: '2026-10-27T11:00:00.000Z' }, delegation.privateKey, delegation.pub);
}

describe("the machine names: the directory's and the registry's", () => {
  it('name the enrolled machines and a VM that exists only by its certificate', () => {
    for (const names of [directoryMachineNames, machineProjectNames]) {
      expect(names(V2, NO_CERTIFICATES, NOW)).toEqual(['builder', 'mini']);
      expect(names(V2, VM1_CERTS, NOW)).toEqual(['builder', 'mini', 'vm-1']);
    }
  });

  it('leave out a certificate whose delegation is gone, expired or revoked', () => {
    const revoked = structuredClone(V2);
    revoked.revoked.push({ keyId: 'AAAAAAAAAAAAAAAAAAAAAA', holder: { delegation: V2.delegations[0].id, prefix: V2.delegations[0].prefix } });
    for (const names of [directoryMachineNames, machineProjectNames]) {
      expect(names(fixture<SignedOrgState>('v2 without the delegation').state, VM1_CERTS, NOW)).toEqual(['builder', 'mini']);
      expect(names(V2, VM1_CERTS, new Date('2026-12-01T00:00:00.000Z'))).toEqual(['builder', 'mini']);
      expect(names(revoked, VM1_CERTS, NOW)).toEqual(['builder', 'mini']);
    }
  });

  // M12's re-review, finding 1, as the certificates' standing judges it (branch fix 2): a VM retired and its name
  // reissued is one machine, the replacement; two live certificates of one name under two refs are contested
  it('are one per name: a retired certificate none, two live of one name contested, an enrolled machine before any', async () => {
    const old = VM1_CERTS.certs[0]!;
    const replacement = await reissued(old);
    const retired = await retiredByState(old);
    const vm1 = async (state: OrgState, certs: Certificates['certs']) => {
      const read = await directoryMachines(state, { certs, retirements: [] }, NOW);
      return { machines: read.machines.filter((m) => m.name === 'vm-1'), contested: read.contested };
    };
    expect(await vm1(retired, [old, replacement])).toEqual({ machines: [{ ref: `${REF_VM1}-next`, name: 'vm-1' }], contested: [] });
    expect(await vm1(retired, [old]), 'a retired certificate alone').toEqual({ machines: [], contested: [] });
    expect(await vm1(V2, [replacement, old]), 'two live certificates of one name under two refs').toEqual({ machines: [], contested: ['vm-1'] });
    const enrolledToo = structuredClone(V2);
    enrolledToo.machines.push({ ...enrolledToo.machines[0]!, name: 'VM-1', ref: 'mref-enrolled-vm1' });
    const read = await directoryMachines(enrolledToo, VM1_CERTS, NOW);
    expect([read.machines.filter((m) => m.name.toLowerCase() === 'vm-1'), read.contested], 'an enrolled machine before a certificate').toEqual([[{ ref: 'mref-enrolled-vm1', name: 'VM-1' }], []]);
  });

  // branch fix 2: a retirement record its own delegation's key signed retires the certificate, as the state's entry does
  it('take no target from a certificate a delegation-signed retirement record retired', async () => {
    const old = VM1_CERTS.certs[0]!;
    const retirement = await retiredByRecord(old);
    const read = await directoryMachines(V2, { certs: [old], retirements: [retirement] }, NOW);
    expect([read.machines.map((m) => m.name), read.contested]).toEqual([['builder', 'mini'], []]);
    const replaced = await directoryMachines(V2, { certs: [old, await reissued(old)], retirements: [retirement] }, NOW);
    expect([replaced.machines.find((m) => m.name === 'vm-1'), replaced.contested], 'its replacement the one').toEqual([{ ref: `${REF_VM1}-next`, name: 'vm-1' }, []]);
  });

  // branch review 1, P1: the hub's set is only shape-checked, so a certificate names a target only once it verifies
  it('take no target from a certificate `verifyMachineCert` refuses: a copy with its ref or its issued time altered', async () => {
    const genuine = VM1_CERTS.certs[0]!;
    const toMini = { ...genuine, body: { ...genuine.body, machine: REF_MINI, issued: '2026-10-27T12:00:00.000Z' } }; // another machine's ref
    const later = { ...genuine, body: { ...genuine.body, machine: `${REF_VM1}-forged`, issued: '2026-10-27T12:00:00.000Z' } }; // its delegation's shape
    for (const forged of [toMini, later]) {
      expect((await verifyMachineCert(V2, forged, NOW)).ok).toBe(false);
      const certs: Certificates = { certs: [genuine, forged], retirements: [] };
      expect(await directoryMachines(V2, certs, NOW), 'the forgery contests nothing').toMatchObject({ machines: expect.arrayContaining([{ ref: REF_VM1, name: 'vm-1' }]), contested: [] });
      expect((await directoryMachines(V2, { certs: [forged], retirements: [] }, NOW)).machines.map((m) => m.name), 'a forged certificate alone').not.toContain('vm-1');
    }
  });

  it("take a renamed machine's old name into the registry's set alone, and no name of a ref the head no longer enrolls", () => {
    const renamed = fixture<SignedOrgState>('v3 renamed').state;
    expect(directoryMachineNames(renamed, NO_CERTIFICATES, NOW)).toEqual(['builder', 'studio']);
    expect(machineProjectNames(renamed, NO_CERTIFICATES, NOW)).toEqual(['builder', 'mini', 'studio']);
    const dropped = structuredClone(renamed);
    dropped.machines = dropped.machines.filter((m) => m.name !== 'studio');
    expect(machineProjectNames(dropped, NO_CERTIFICATES, NOW)).toEqual(['builder']);
  });
});

describe('assembleProjects', () => {
  /** A caller's map from machine names to their projects' ids; the endpoint and the app use `machineProjectId`. */
  const machineId = (name: string) => `machine-${name.toLowerCase()}`;
  const machines = new Set(machineProjectNames(V2, VM1_CERTS, NOW).map(machineId));
  const at = (pid: string, path: string, id: string, extra: Partial<ProjectLocation> = {}): ProjectLocation => ({
    pid,
    id,
    key: `folder:${path}`,
    name: path.slice(path.lastIndexOf('/') + 1),
    path,
    source: 'folder',
    ...extra,
  });
  const record = (machine: string, locations: ProjectLocation[], known: ProjectsRecord['known'] = [], revision = 1): ProjectsRecord => ({
    org: ORG,
    machine,
    revision,
    issued: '2026-10-27T03:00:00.000Z',
    locations,
    known,
  });
  const only = (records: ProjectsRecord[]) => {
    const projects = assembleProjects(records, machines);
    expect(projects).toHaveLength(1);
    return projects[0];
  };

  it('gives one project for two records naming one id, its locations by machine ref then path', () => {
    const p = only([
      record(REF_VM_BUILD, [at('b1', '/srv/scrape', 'scrape-id', { stated: 'linked' })]),
      record(REF_MINI, [at('m2', '/srv/zeta', 'scrape-id'), at('m1', '/srv/alpha', 'scrape-id', { stated: 'minted' })]),
      record(REF_VM1, [], [{ id: 'scrape-id', name: 'scrape' }]),
    ]);
    expect(p.id).toBe('scrape-id');
    expect(p.locations.map((l) => [l.machine, l.path])).toEqual([
      [REF_MINI, '/srv/alpha'],
      [REF_MINI, '/srv/zeta'],
      [REF_VM_BUILD, '/srv/scrape'],
    ]);
    expect(p.known).toEqual([REF_VM1]);
    expect(p).toMatchObject({ hub: true, renamable: true });
  });

  it("leaves out each machine's own project, a certificate-only VM's included, as a location or a known project", () => {
    const projects = assembleProjects(
      [
        record(REF_MINI, [at('m1', '/Users/a', machineId('mini')), at('m2', '/Users/a/work', 'work-id')]),
        record(REF_VM1, [at('v1', '/root', machineId('vm-1'))], [{ id: machineId('builder'), name: 'builder' }]),
      ],
      machines,
    );
    expect(projects.map((p) => p.id)).toEqual(['work-id']);
    // A session recorded under a renamed machine's old machine-project id registers nothing.
    const renamed = new Set(machineProjectNames(fixture<SignedOrgState>('v3 renamed').state, NO_CERTIFICATES, NOW).map(machineId));
    expect(assembleProjects([record(REF_MINI, [], [{ id: machineId('mini'), name: 'mini' }])], renamed)).toEqual([]);
    expect(assembleProjects([record(REF_VM1, [at('v1', '/root', machineId('vm-1'))])], new Set(machineProjectNames(V2, NO_CERTIFICATES, NOW).map(machineId)))).toHaveLength(1);
  });

  it("takes each machine's highest revision, and orders the projects by id", () => {
    const projects = assembleProjects(
      [record(REF_MINI, [at('m1', '/new', 'b-id')], [], 2), record(REF_MINI, [at('m1', '/old', 'c-id')], [], 1), record(REF_VM_BUILD, [at('b1', '/x', 'a-id')])],
      machines,
    );
    expect(projects.map((p) => [p.id, p.locations.map((l) => l.path)])).toEqual([
      ['a-id', ['/x']],
      ['b-id', ['/new']],
    ]);
  });

  it('marks a project off the hub when any location says so', () => {
    expect(only([record(REF_MINI, [at('m1', '/a', 'p', { source: 'smns', hub: false })]), record(REF_VM_BUILD, [at('b1', '/b', 'p')])]).hub).toBe(false);
  });

  describe("names a project by §A's order", () => {
    it('first, the name of the first location whose .smns decides, which is not renamable', () => {
      const p = only([
        record(REF_MINI, [at('m1', '/a', 'p', { name: 'renamed', nameRev: 4 })]),
        record(REF_VM_BUILD, [at('b1', '/b', 'p', { source: 'smns', name: 'by-file' }), at('b2', '/c', 'p', { source: 'smns', name: 'later' })]),
      ]);
      expect(p).toMatchObject({ name: 'by-file', renamable: false });
      // A file under a stored statement names nothing.
      const stated = only([record(REF_MINI, [at('m1', '/a', 'p', { source: 'smns', stated: 'linked', name: 'shadowed' }), at('m2', '/b', 'p', { name: 'chosen', nameRev: 1 })])]);
      expect(stated).toMatchObject({ name: 'chosen', renamable: true });
    });

    it('then the highest nameRev, a tie to the earlier location', () => {
      expect(only([record(REF_MINI, [at('m1', '/a', 'p', { name: 'old', nameRev: 1 })]), record(REF_VM_BUILD, [at('b1', '/b', 'p', { name: 'new', nameRev: 2 })])]).name).toBe('new');
      expect(only([record(REF_VM_BUILD, [at('b1', '/a', 'p', { name: 'later-ref', nameRev: 2 })]), record(REF_MINI, [at('m1', '/z', 'p', { name: 'earlier-ref', nameRev: 2 })])]).name).toBe('earlier-ref');
      expect(only([record(REF_MINI, [at('m1', '/a', 'p', { name: 'first', remote: 'github.com/example/x' }), at('m2', '/b', 'p', { name: 'renamed', nameRev: 1 })])]).name).toBe('renamed');
    });

    it('then the first location with a remote that is not linked', () => {
      const p = only([
        record(REF_MINI, [at('m1', '/a', 'p', { name: 'linked-clone', remote: 'github.com/example/other', stated: 'linked' }), at('m2', '/b', 'p', { name: 'plain' })]),
        record(REF_VM_BUILD, [at('b1', '/c', 'p', { name: 'alpha', remote: 'github.com/example/alpha', source: 'remote' })]),
      ]);
      expect(p.name).toBe('alpha');
    });

    it('then the first location, those not linked before those that are', () => {
      expect(only([record(REF_MINI, [at('m1', '/a', 'p', { name: 'linked', stated: 'linked' })]), record(REF_VM_BUILD, [at('b1', '/b', 'p', { name: 'minted', stated: 'minted' })])]).name).toBe('minted');
      expect(only([record(REF_MINI, [at('m1', '/a', 'p', { name: 'one', stated: 'linked' })]), record(REF_VM_BUILD, [at('b1', '/b', 'p', { name: 'two', stated: 'linked' })])]).name).toBe('one');
    });
  });
});
