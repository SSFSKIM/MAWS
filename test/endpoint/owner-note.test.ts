import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { generateSigningKey, keyId, NO_CERTIFICATES, SIGNING_DOMAINS, signRecord, type Owners } from 'org-protocol';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import { EndpointState } from '../../src/endpoint/state/store';
import { theirsAlone } from '../../src/endpoint/whose-session';
import { fakeServices, mintRef } from './fake-services';
import { makeOrg, ORG, HUB, openRemote, sminos, startEndpoint, stopAll, until, waitFor, type Fixture } from './sub-harness';
import { genesis, iso, memberId, newDevice, revokedDevice, successor, transition } from './org-fixtures';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'owner-note-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const A = memberId();
const B = memberId();
const now = Date.now();
async function setup(owners: Owners = [A], org = 'test', certificate = false, path = dir) {
  const state = EndpointState.open(path);
  const [a, b, key, recovery, delegation] = await Promise.all([newDevice('a'), newDevice('b'), generateSigningKey(true), generateSigningKey(), generateSigningKey()]);
  const d = memberId();
  const ref = certificate ? mintRef(d) : mintRef();
  const name = 'vm-one';
  const kid = await keyId(key.pub);
  const one = await genesis(org, A, a, recovery, iso(now - 60_000));
  const two = await successor(one, [a], s => {
    s.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [b.device] });
    if (certificate) s.delegations.push({ id: d, prefix: 'vm-', pub: delegation.pub, owners, expires: iso(now + 86400000), maxUses: 10, offlineRevokeS: 0 });
    else {
      s.machines.push({ name, ref, pub: key.pub, owners });
      s.machineNames.push({ name, ref });
    }
  });
  const cert = await signRecord(SIGNING_DOMAINS.machineCert, { org, machine: ref, name, pub: key.pub, delegation: d, use: 1, issued: iso(now) }, delegation.privateKey, delegation.pub);
  state.setMachineKey({ version: 1, keyId: kid, jwk: await crypto.subtle.exportKey('jwk', key.privateKey), created: iso(now) });
  state.setLedger({ version: 1, heldKeys: [kid], grants: {}, highWater: {} });
  state.setEnrollment({ version: 1, state: 'org-listed', name, ref, org, hub: HUB, enrollment: 'e', credentials: { clientId: 'id', clientSecret: 'test' }, at: iso(now), ...(certificate && { cert }) });
  state.setOrg({ version: 1, org, pinned: { roots: one.state.root.keys, recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
  const view = new EndpointOrg(state, { log: () => {} });
  expect((await view.adopt([one,two], [])).adopted).toBe(2);
  return { state, view, one, two, key, a, recovery, ref, cert, delegation };
}

const alone = async (member = A) => (await theirsAlone(EndpointState.open(dir), member, now))();
it.each([[A], [A,B], ['org']] as string[][])('only a sole member, not an org even with one admin (%s)', async (...owners: string[]) => {
  await setup(owners[0] === 'org' ? 'org' : owners);
  expect(await alone()).toBe(owners.length === 1 && owners[0] === A);
});

it('requires the same sole owner throughout retained states of a machine that launched this conversation', async () => {
  const { state, view, two, a } = await setup();
  const key = await generateSigningKey();
  const ref = mintRef();
  const three = await successor(two, [a], s => {
    s.machines.push({ name: 'other', ref, pub: key.pub, owners: [A] });
    s.machineNames.push({ name: 'other', ref });
  });
  expect((await view.adopt([three], [])).adopted).toBe(1);
  const first = await theirsAlone(state, A, now);
  expect(first('other')).toBe(true);
  expect(first('unknown')).toBe(false);
  const four = await successor(three, [a], s => { s.machines[1]!.owners = [A,B]; });
  const five = await successor(four, [a], s => { s.machines[1]!.owners = [A]; });
  expect((await view.adopt([four,five], [])).adopted).toBe(2);
  expect(first('other')).toBe(false);
  expect((await theirsAlone(state, A, now))('other')).toBe(false);
  expect(await alone()).toBe(true);
});

it('keeps a second owner who appeared and left inside one catch-up, before pruning', async () => {
  const { state, two, a } = await setup();
  const three = await successor(two, [a], s => { s.machines[0]!.owners = [A,B]; });
  const four = await successor(three, [a], s => { s.machines[0]!.owners = [A]; });
  const old = new EndpointOrg(state, { log: () => {}, now: () => now + 40 * 86400000 });
  expect(await old.adopt([three,four], [])).toMatchObject({ adopted: 2 });
  expect(old.since(0).states).toHaveLength(1);
  expect(await alone()).toBe(false);
});

it('does not forget an abandoned branch when a recovery rewinds it', async () => {
  const { view, two, a, recovery } = await setup();
  const other = await successor(two, [a], s => { s.machines[0]!.owners = [B]; });
  expect((await view.adopt([other], [])).adopted).toBe(1);
  const a2 = await newDevice('a2');
  const t = await transition('test', 2, [a2], recovery);
  const recovered = await successor(two, [a2], async s => {
    s.members[0]!.devices = [a2.device];
    s.root.keys = [await keyId(a2.stepUp.pub)];
    s.revoked.push(...await revokedDevice(A, a.device));
  });
  expect((await view.adopt([recovered], [t])).rewound).toBe(true);
  expect(await alone()).toBe(false);
});

it.each([{ owner: B, org: 'test' }, { owner: A, org: 'another' }])('remembers across unenrollment ($org)', async ({owner,org}) => {
  const { state } = await setup();
  expect(await alone()).toBe(true);
  await state.unenroll(now);
  await setup([owner], org);
  expect(await alone(owner)).toBe(false);
});

it('an unreadable note fails closed without disabling the endpoint', async () => {
  const { state } = await setup();
  writeFileSync(join(dir, 'owner-note.json'), '{broken', { mode: 0o600 });
  expect((await theirsAlone(state, A, now))()).toBe(false);
  expect(EndpointState.open(dir).refusing).toBeNull();
  expect(await alone()).toBe(false);
});

it.each(['null', 'missing signature', 'wrong signature'])('an unjudged certificate (%s) blocks the claim, never startup or a future good reading', async bad => {
  const { state, view, cert, two } = await setup([A], 'test', true);
  const broken = bad === 'null' ? null : bad === 'missing signature' ? { body: cert.body } : { ...cert, sig: { ...cert.sig, value: cert.sig.value.replace(/^./, c => c === 'a' ? 'b' : 'a') } };
  const sync = (certs: unknown[]) => view.sync(async () => ({ head: two, chain: [], transitions: [], certificates: { certs: certs as typeof cert[], retirements: [] }, more: false }));
  await sync([broken]);
  expect((await theirsAlone(state, A, now))()).toBe(false);
  expect(EndpointState.open(dir).refusing).toBeNull();
  expect(await alone()).toBe(false);
  await sync([cert]);
  expect(await alone()).toBe(true);
});

it('a malformed entry on disk never prevents opening the endpoint', async () => {
  const { state } = await setup();
  writeFileSync(join(dir, 'org.json'), JSON.stringify({ ...state.org, certificates: { certs: [null], retirements: [] } }));
  expect(EndpointState.open(dir).refusing).toBeNull();
  expect(await alone()).toBe(false);
});

it('a certificate that only claims this name cannot permanently record a second owner', async () => {
  const { view, two, a, cert } = await setup([A], 'test', true);
  const id = memberId();
  const other = await generateSigningKey();
  const three = await successor(two, [a], s => {
    s.delegations.push({ ...s.delegations[0]!, id, pub: other.pub, owners: [B], prefix: 'other-' });
  });
  const falseClaim = { ...cert, body: { ...cert.body, delegation: id, machine: mintRef(id) } };
  await view.sync(async () => ({ head: three, chain: [three], transitions: [], certificates: { certs: [falseClaim], retirements: [] }, more: false }));
  expect(await alone()).toBe(false);
  await view.sync(async () => ({ head: three, chain: [], transitions: [], certificates: { certs: [cert], retirements: [] }, more: false }));
  expect(await alone()).toBe(true);
});

it('a second certificate under the same head can take away the claim, and the delegation can add an owner', async () => {
  const { view, two, a, cert, delegation } = await setup([A], 'test', true);
  expect(await alone()).toBe(true);
  const other = await generateSigningKey();
  const another = await signRecord(SIGNING_DOMAINS.machineCert, { ...cert.body, pub: other.pub, use: 2 }, delegation.privateKey, delegation.pub);
  const sync = (certs: typeof cert[]) => view.sync(async () => ({ head: two, chain: [], transitions: [], certificates: { certs, retirements: [] }, more: false }));
  await sync([cert, another]);
  expect(await alone()).toBe(false);
  await sync([cert]);
  expect(await alone()).toBe(true);
  const three = await successor(two, [a], s => { s.delegations[0]!.owners = [A,B]; });
  const four = await successor(three, [a], s => { s.delegations[0]!.owners = [A]; });
  expect((await view.adopt([three, four], [])).adopted).toBe(2);
  expect(await alone()).toBe(false);
});

it.each([false, true])('a real device reads through a certificate alone only for its sole owner (shared: %s)', async shared => {
  const started: Fixture[] = [];
  const path = join(dir, 'mawsd', 'endpoint');
  const { key, one, two, cert, ref, a, recovery, view } = await setup(shared ? [A, B] : [A], ORG, true, path);
  const certificates = { certs: [cert], retirements: [] };
  await view.sync(async () => ({ head: two, chain: [], transitions: [], certificates, more: false }));
  const services = fakeServices({ profileDir: dir, ref });
  const org = { ...await makeOrg(), A, a1: a, recovery };
  try {
    const f = await startEndpoint(org, started, { key, chain: [one, two], services });
    const s = await sminos(f, [], ['ownership']);
    await until(() => f.endpoint.rl10.members.linked(), 'restated');
    const remote = await openRemote(f, a, A, { certificates });
    const conversation = '6c000001-0000-4000-8000-0000000000c1';
    f.host.reads.set('history.window', () => ({ is: 'window', conversation, branch: 'b', before: null, after: 'e', end: true,
      session: { is: 'ended', at: null, title: null }, events: [] }));
    await remote.channel.send({ t: 'call', name: 'history.window', id: 'test', input: { of: { conversation }, from: { end: true }, maxBytes: 8192 } });
    for (let i = 0; i < (shared ? 1 : 2); i++) {
      const ask = await s.next(m => m.t === 'ownership?', 'sminos read', 1000);
      s.send({ ...ask, t: 'ownership', standing: 'ended', reason: 'retire', record: 'final', lane: 'B', owners: ['@machine'], named: [], machines: [] });
    }
    const out = (await waitFor(remote, m => m.t === 'result' && m.id === 'test', 'page')).output;
    expect(out).toMatchObject(shared ? { is: 'unavailable' } : { is: 'window', session: { is: 'ended' } });
  } finally {
    await stopAll(started);
  }
});

it('a delegation with two owners is not one member’s', async () => {
  await setup([A,B], 'test', true);
  expect(await alone()).toBe(false);
});

// Losing the listing or gaining it rewrites the enrollment's marker outside the adoptions' queue, in answer to the head
// before: a delivery judged meanwhile, which may hold a removal, is taken all the same.
it('adopts a delivered state whenever the machine’s listing is written meanwhile', async () => {
  const { state } = await setup();
  for (let step = 0; step < 20; step++) {
    const highWater = 10 + step;
    const adopting = state.adoptOrg({ ...state.org!, highWater });
    for (let i = 0; i < step; i++) await Promise.resolve();
    state.setEnrollment({ ...state.enrollment!, state: step % 2 ? 'org-listed' : 'hub-confirmed' });
    await adopting;
    expect(state.org!.highWater).toBe(highWater);
  }
});
