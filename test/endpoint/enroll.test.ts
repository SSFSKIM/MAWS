// Enrollment against desk-hub's local runner (O10 M2): attended (`mawsd endpoint enroll`, the code as the CLI's secret)
// end to end, with the member's side done as the admin's app does it; `endpoint sync`; and `--replace`, refused where the
// hub answers with another org. The delegated enrollment is provision.test.ts'.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { base64urlEncode, keyId, signRecord, SIGNING_DOMAINS, type Grant } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { fakeServices, type FakeServices } from './fake-services';
import { startLocalHub, type LocalHub, type Member } from './local-hub';

let hub: LocalHub;
let member: Member;
const started: Array<{ endpoint: Endpoint; services: FakeServices }> = [];

beforeAll(async () => {
  hub = await startLocalHub();
  member = await hub.admin();
}, 120_000);
afterAll(async () => {
  for (const { endpoint, services } of started) {
    await endpoint.stop();
    services.cleanup();
  }
  await hub?.stop();
});

/** A started endpoint on a scratch profile; its waits are cut short, its fetches through `fetch`. */
async function endpointOn(options: { fetch?: typeof fetch } = {}) {
  const services = fakeServices();
  const endpoint = createEndpoint({
    fetch: options.fetch,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 50))),
  });
  await endpoint.start(services);
  started.push({ endpoint, services });
  return { endpoint, services };
}

const mode = (path: string) => fs.statSync(path).mode & 0o777;
const json = (out: string) => JSON.parse(out) as Record<string, unknown>;

describe('attended enrollment', () => {
  it('redeems the code, posts its key under the pairing MAC, and is org-listed once the member lists it', async () => {
    const { endpoint, services } = await endpointOn();
    const issued = await member.code();
    const enrolling = endpoint.cli('enroll', ['--name', 'mini', '--wait', '30', '--json'], issued.code);
    expect((await member.awaitPosted(issued.enrollment))?.ref).toBe(services.machine.ref);
    await member.list(issued.enrollment, issued.k);
    const result = await enrolling;
    expect(result.code).toBe(0);
    expect(json(result.out)).toMatchObject({ enrollment: 'org-listed', name: 'mini', org: 'local' });
    const dir = services.machine.stateDir;
    expect(mode(dir)).toBe(0o700);
    for (const name of ['machine-key.json', 'grants.json', 'enrollment.json', 'org.json']) expect(mode(join(dir, name))).toBe(0o600);
    const keys = await endpoint.cli('keys', ['--json']);
    expect(keys.code).toBe(0);
    expect(json(keys.out)).toMatchObject({ enrollment: 'org-listed', name: 'mini', org: 'local', ref: services.machine.ref });
    expect(endpoint.status()).toMatchObject({ enrollment: 'org-listed', name: 'mini', org: 'local', stateVersion: (await member.head()).state.version });
    // Neither the code, its pairing secret nor the service token's secret is written anywhere it could be read back.
    const enrollment = JSON.parse(fs.readFileSync(join(dir, 'enrollment.json'), 'utf8')) as { credentials: { clientSecret: string } };
    const said = [...services.lines, result.out, keys.out, JSON.stringify(endpoint.status())].join('\n');
    for (const secret of [issued.code, issued.token, base64urlEncode(issued.k), enrollment.credentials.clientSecret]) expect(said).not.toContain(secret);
    for (const name of fs.readdirSync(dir)) {
      if (fs.statSync(join(dir, name)).isFile()) expect(fs.readFileSync(join(dir, name), 'utf8')).not.toContain(base64urlEncode(issued.k));
    }
    // Enrolling again needs --replace.
    const again = await endpoint.cli('enroll', ['--name', 'mini'], (await member.code()).code);
    expect(again.code).toBe(1);
    expect(again.out).toMatch(/--replace/);
  });

  // P5 O7 M10: the bench's "listing on demand". An enrollment returns `hub-confirmed` once its key is posted, and the
  // endpoint's own reads come every 10 minutes (SYNC_EVERY_MS), so the member's listing is read now only when asked.
  it('`endpoint sync` reads the org state now and promotes a hub-confirmed enrollment the member has listed, answering as `status`', async () => {
    const { endpoint } = await endpointOn();
    const unenrolled = await endpoint.cli('sync', ['--json']);
    expect(unenrolled.code).toBe(1);
    expect(unenrolled.out).toMatch(/not enrolled/);
    const issued = await member.code();
    expect((await endpoint.cli('enroll', ['--name', 'synced', '--json'], issued.code)).code).toBe(4);
    const before = await endpoint.cli('sync', ['--json']);
    expect(before.code).toBe(4);
    expect(json(before.out)).toMatchObject({ enrollment: 'hub-confirmed', name: 'synced' });
    await member.awaitPosted(issued.enrollment);
    await member.list(issued.enrollment, issued.k);
    const after = await endpoint.cli('sync', ['--json']);
    expect(after.code).toBe(0);
    expect(json(after.out)).toEqual(JSON.parse(JSON.stringify(endpoint.status())));
    expect(json(after.out)).toMatchObject({ enrollment: 'org-listed', name: 'synced', org: 'local', stateVersion: (await member.head()).state.version });
    const text = await endpoint.cli('sync', []);
    expect(text.out).toMatch(/^enrollment: org-listed \(synced in local\)/);
  });

  it('re-enrolls with --replace: the same ref, a new key added to the held keys, a grant in force kept', async () => {
    const { endpoint, services } = await endpointOn();
    const first = await member.code();
    const enrolling = endpoint.cli('enroll', ['--name', 'studio', '--wait', '30'], first.code);
    await member.awaitPosted(first.enrollment);
    await member.list(first.enrollment, first.k);
    expect((await enrolling).code).toBe(0);
    const ledger = () => JSON.parse(fs.readFileSync(join(services.machine.stateDir, 'grants.json'), 'utf8')) as { heldKeys: string[]; grants: Record<string, unknown> };
    const [oldKey] = ledger().heldKeys;

    // The owner grants their own member `shell` on this machine's key, out of band.
    const grant: Grant = { org: 'local', machine: services.machine.ref, machineKey: oldKey, member: member.id, rights: ['shell'], version: 1, issued: new Date().toISOString() };
    const signed = await signRecord(SIGNING_DOMAINS.grant, grant, member.device.stepUp.privateKey, member.device.stepUp.pub);
    const file = join(services.machine.profileDir, 'grant.json');
    fs.writeFileSync(file, JSON.stringify(signed), { mode: 0o600 });
    expect((await endpoint.cli('grant', [file])).code).toBe(0);

    const again = await member.code('studio');
    // Re-enrolled, it is the hub's at once, but listed only once a state lists the new key: the old key's listing doesn't count.
    const replaced = await endpoint.cli('enroll', ['--replace', '--json'], again.code);
    expect(replaced.code).toBe(4);
    expect(json(replaced.out)).toMatchObject({ enrollment: 'hub-confirmed', name: 'studio', ref: services.machine.ref });
    const posted = await member.awaitPosted(again.enrollment, 0);
    expect(posted?.ref).toBe(services.machine.ref);
    await member.list(again.enrollment, again.k);
    // A read already in flight may predate the listing; the one after it doesn't.
    await endpoint.syncNow();
    await endpoint.syncNow();
    expect(endpoint.status()).toMatchObject({ enrollment: 'org-listed', name: 'studio' });
    const newKey = await keyId(posted!.pub);
    expect(ledger().heldKeys).toEqual([oldKey, newKey]);
    expect(Object.keys(ledger().grants)).toEqual([member.id]);
  });

  it('refuses a re-enrollment the hub answers with another org under the same pins, and keeps its high-water mark', async () => {
    let renaming = false;
    const renamingHub: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (!renaming || !String(input).endsWith('/machine/enroll') || response.status !== 200) return response;
      return Response.json({ ...((await response.json()) as object), org: 'elsewhere' });
    };
    const { endpoint, services } = await endpointOn({ fetch: renamingHub });
    const first = await member.code();
    const enrolling = endpoint.cli('enroll', ['--name', 'kept', '--wait', '30'], first.code);
    await member.awaitPosted(first.enrollment);
    await member.list(first.enrollment, first.k);
    expect((await enrolling).code).toBe(0);
    const orgFile = () => JSON.parse(fs.readFileSync(join(services.machine.stateDir, 'org.json'), 'utf8')) as { org: string; highWater: number; head: { state: { version: number } } | null };
    const before = orgFile();
    expect(before.highWater).toBeGreaterThan(1);

    renaming = true;
    const replaced = await endpoint.cli('enroll', ['--replace'], (await member.code('kept')).code);
    expect(replaced.code).toBe(1);
    expect(replaced.out).toMatch(/elsewhere/);
    expect(orgFile()).toMatchObject({ org: 'local', highWater: before.highWater, head: { state: { version: before.head!.state.version } } });
  });
});
