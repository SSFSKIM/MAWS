// How long the hosted store keeps what a machine sent (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M1;
// acceptance 3, 4, 10 and 14): what a list drops goes at once and its file a day later; what lapses goes by the
// store's clock with no machine connected and before any alarm has run; a machine silent thirty days loses its copy; a
// machine that left the org is refused at once and purged a day later; and the store deletes on time with its switch
// off. The orders the bucket is written and emptied in are held open through a seam.
import { generateSigningKey, keyId, STORE_PATHS } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enrollDelegated, machineFetch, retirement, type DelegationKey } from '../fake-machine/org';
import { DAY_MS, PURGE_WAIT_MS, SILENCE_MS } from '../src/objects/store-times';
import { delegationFor } from '../src/protocol/identity';
import { provisioningKey } from './support/clients';
import { ADMIN, ORG, startLocalHub, type LocalHub } from './support/local';
import { TestOrg } from './support/rl1';
import { sha, StoreMachine, wholeRecord } from './support/store-machine';
import { StoreMember } from './support/store-member';
import { storeRouteAnswers } from './support/store-off';

const SITES = ['site.test'];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const HOUR_MS = 3_600_000;
let hub: LocalHub;
let org: TestOrg;
let member: StoreMember;
const machines: StoreMachine[] = [];
let named = 0;

async function machine(): Promise<StoreMachine> {
  const m = await StoreMachine.listed(org, `kept-${++named}`);
  machines.push(m);
  await m.ready();
  return m;
}

const bytesOf = (seed: number, length: number) => Uint8Array.from({ length }, (_, i) => (i * 17 + seed) % 253);
const fileOf = (bytes: Uint8Array) => ({ sha256: sha(bytes), size: bytes.length, type: 'video/mp4' });
const files = (...all: Uint8Array[]) => new Map(all.map((b) => [sha(b), b]));
const prefix = (m: StoreMachine) => `${ORG}/${m.ref}/`;
const states = async (m: StoreMachine) => (await hub.storeView(m.ref)).records.map((r) => [r.id, r.state]);
/** An ISO time `ms` past the store's clock now. */
const fromNow = async (m: StoreMachine, ms: number) => new Date((await hub.storeView(m.ref)).now + ms).toISOString();

/** Takes the machine out of the org state, its key retired, as an admin's removal does. */
async function remove(m: StoreMachine): Promise<void> {
  const pub = m.rl1.machine.key.pub;
  const kid = await keyId(pub);
  await org.accept((s) => {
    s.machines = s.machines.filter((e) => e.ref !== m.ref);
    s.retired.push({ keyId: kid, pub, notAfter: new Date().toISOString(), holder: { machine: m.ref } });
  });
}

/** Lists the machine again under its name and ref, with a new key (a retired key never returns). */
async function relist(m: StoreMachine): Promise<void> {
  const key = await generateSigningKey();
  await org.accept((s) => {
    s.machines.push({ name: m.rl1.name, ref: m.ref, pub: key.pub, owners: [org.admin] });
  });
}

let delegations = 0;
/** A provisioning key the head re-issues as a delegation, for machines certified under it (no `machines` entry). */
async function delegated(): Promise<{ id: string; token: string; prefix: string; delegation: DelegationKey }> {
  const prefix = `sd${++delegations}-`;
  const key = await provisioningKey(hub, ADMIN, { label: `store ${delegations}`, prefix, max_uses: null, offline_revoke_s: null });
  const delegation = { id: key.id, key: await generateSigningKey() };
  await org.accept((s) => s.delegations.push(delegationFor(key.key, delegation.key.pub, 'org')));
  return { id: key.id, token: key.token, prefix, delegation };
}

/** A store call to the machine's presses, under `credentials`. */
const pressesCall = (credentials: Parameters<typeof machineFetch>[1]) => machineFetch(hub.url, credentials, STORE_PATHS.presses, { v: 1, after: null });

/** Runs the purge's passes until the Store holds nothing: a page of the bucket each, then the last look past the wait. */
async function finishPurge(m: StoreMachine): Promise<void> {
  for (let pass = 0; pass < 4 && (await hub.bucketKeys(prefix(m))).length > 0; pass++) await hub.storeAlarm(m.ref);
  await hub.storeClock(m.ref, PURGE_WAIT_MS);
  await hub.storeAlarm(m.ref);
}

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: SITES } });
  hub.expectRuntimeLog(/a failure the suite injected/);
  org = await TestOrg.root(hub);
  member = await StoreMember.owner(org);
});
afterAll(async () => {
  for (const m of machines) m.close();
  await hub?.close();
});

describe('dropped by its machine', () => {
  it('removes a record a list omits at once, and its file a day later', async () => {
    const m = await machine();
    const file = bytesOf(1, 2048);
    const kept = wholeRecord('task', 't-kept', { title: 'kept' });
    const dropped = wholeRecord('task', 't-dropped', { title: 'dropped' }, { bytes: [fileOf(file)] });
    await m.sync('task', [kept, dropped], files(file));
    expect(await states(m)).toEqual([['t-dropped', 'shown'], ['t-kept', 'shown']]);
    await m.sync('task', [kept]);
    expect(await states(m)).toEqual([['t-kept', 'shown']]);
    await hub.storeClock(m.ref, DAY_MS - HOUR_MS);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(prefix(m))).toEqual([`${prefix(m)}${sha(file)}`]);
    await hub.storeClock(m.ref, 2 * HOUR_MS);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    expect((await hub.storeView(m.ref)).files).toEqual([]);
  });
});

describe('lapsed with no machine connected', () => {
  it('erases a record at its lapses before any alarm, its file a day later, and does not ask for it again', async () => {
    const m = await machine();
    const file = bytesOf(2, 4096);
    const r = wholeRecord('task', 't-lapse', { title: 'closed' }, { bytes: [fileOf(file)], lapses: await fromNow(m, HOUR_MS) });
    await m.sync('task', [r], files(file));
    expect(await states(m)).toEqual([['t-lapse', 'shown']]);
    m.rl1.close();
    await hub.storeClock(m.ref, HOUR_MS + 1000);
    // No alarm has run: the read applies what is due.
    expect(await states(m)).toEqual([['t-lapse', 'erased']]);
    expect(await hub.bucketKeys(prefix(m))).toEqual([`${prefix(m)}${sha(file)}`]);
    await hub.storeClock(m.ref, DAY_MS);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    await m.rl1.connect();
    await m.ready();
    expect((await m.sendList(m.list('task', [r]))).body.want).toEqual([]);
    expect(await states(m)).toEqual([['t-lapse', 'erased']]);
  });
});

describe('a machine that goes', () => {
  it('loses its copy and files thirty days after its last call, keeps its link, and is asked for its lists again', async () => {
    const m = await machine();
    const file = bytesOf(3, 1024);
    await m.sync('task', [wholeRecord('task', 't-silent', { title: 'silent' }, { bytes: [fileOf(file)] })], files(file));
    const link = m.link;
    await hub.storeClock(m.ref, SILENCE_MS - HOUR_MS);
    expect(await states(m)).toEqual([['t-silent', 'shown']]);
    await hub.storeClock(m.ref, 2 * HOUR_MS);
    const view = await hub.storeView(m.ref);
    expect(view).toMatchObject({ records: [], lists: [], maxLink: link, silent: expect.any(Number) });
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    expect(await m.ready()).toMatchObject({ lists: true });
  });

  it('is answered as for a moment, and served nothing, while whether it left cannot be settled', async () => {
    const m = await machine();
    await hub.storeUnsettled(m.ref);
    expect(await m.sendList(m.list('task', [wholeRecord('task', 't-unsettled', { n: 1 })]))).toMatchObject({ status: 503, body: { error: 'hub-unavailable' } });
    expect((await hub.storeView(m.ref)).lists).toEqual([]);
    expect((await m.sendList(m.list('task', []))).status).toBe(200);
  });

  it('is refused its store calls from the state that drops it, and purged a day later', async () => {
    const m = await machine();
    const file = bytesOf(4, 512);
    await m.sync('task', [wholeRecord('task', 't-left', { title: 'left' }, { bytes: [fileOf(file)] })], files(file));
    // A machine the store serves is judged again within a day, whatever else the Registry has to do.
    const alarm = await hub.registryAlarm();
    expect(alarm).not.toBeNull();
    expect(alarm!).toBeLessThanOrEqual(Date.now() + DAY_MS);
    await remove(m);
    expect(await m.sendList(m.list('task', []))).toMatchObject({ status: 403, body: { error: 'not-enrolled' } });
    expect(await m.sendRecordsCall({ v: 1, link: m.link, list: 1, kind: 'task', records: [wholeRecord('task', 't-left', { title: 'left' }, { bytes: [fileOf(file)] })] })).toMatchObject({ status: 403, body: { error: 'not-enrolled' } });
    expect(await m.put(file)).toMatchObject({ status: 403, body: { error: 'not-enrolled' } });
    const owed = await hub.storeOwed();
    expect(owed.owed.map((o) => o.ref)).toContain(m.ref);
    // Within the day, nothing is removed.
    await hub.registrySweep();
    expect(await states(m)).toEqual([['t-left', 'shown']]);
    await hub.storeOwed(DAY_MS);
    await hub.registrySweep();
    expect((await hub.storeView(m.ref)).purging).not.toBeNull();
    expect((await hub.storeOwed()).owed.map((o) => o.ref)).not.toContain(m.ref);
    await finishPurge(m);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    expect(await hub.storeView(m.ref)).toMatchObject({ rows: 0, purging: null, maxLink: null });
  });

  it('renamed is served to the name a live certificate binds it by, and to no older enrollment of its old name', async () => {
    const { token, prefix, delegation } = await delegated();
    const old = await enrollDelegated(hub.url, token, `${prefix}old`, delegation);
    expect((await pressesCall(old.credentials)).status).toBe(200);
    // The old name's certificate retired by the delegation's key, and the ref certified under a new name.
    expect((await hub.fetchAs(ADMIN, '/api/org/cert-retirements', { body: await retirement(ORG, old.key, delegation) })).status).toBe(201);
    const renamed = await enrollDelegated(hub.url, token, `${prefix}new`, delegation, { ref: old.ref });
    expect((await pressesCall(renamed.credentials)).status).toBe(200);
    const refused = await pressesCall(old.credentials);
    expect([refused.status, await refused.json()]).toMatchObject([409, { error: 'not-listed' }]);
  });

  it('known by a certificate alone, has its day counted from its certificate’s end, not from the pass that meets it', async () => {
    const { id, token, prefix, delegation } = await delegated();
    const vm = await enrollDelegated(hub.url, token, `${prefix}vm`, delegation);
    // A member's upload has the Registry's pass judge the machine, though the machine made no store call.
    expect((await member.upload('app', vm.ref, bytesOf(9, 64))).status).toBe(200);
    // Far enough on that a busy runner has the state accepted before it: accepted later, the day would count from there.
    const end = Date.now() + 1_500;
    await org.accept((s) => void (s.delegations.find((d) => d.id === id)!.expires = new Date(end).toISOString()));
    // The certificate runs out by its date, which no event announces; the pass meets it later.
    await sleep(end - Date.now() + 300);
    await hub.registrySweep();
    expect((await hub.storeOwed()).owed.find((o) => o.ref === vm.ref)).toEqual({ ref: vm.ref, since: end, due: end + DAY_MS });
  });

  it('keeps its copy when it is listed again within the day', async () => {
    const m = await machine();
    await m.sync('task', [wholeRecord('task', 't-back', { title: 'back' })]);
    await remove(m);
    expect((await hub.storeOwed()).owed.map((o) => o.ref)).toContain(m.ref);
    await relist(m);
    expect((await hub.storeOwed()).owed.map((o) => o.ref)).not.toContain(m.ref);
    await hub.storeOwed(DAY_MS);
    await hub.registrySweep();
    expect(await hub.storeView(m.ref)).toMatchObject({ purging: null, records: [expect.objectContaining({ id: 't-back', state: 'shown' })] });
  });

  it('finishes a purge whose alarm failed midway at the next', async () => {
    const m = await machine();
    const one = bytesOf(5, 100);
    const two = bytesOf(6, 100);
    await m.sync('task', [wholeRecord('task', 't-a', { n: 1 }, { bytes: [fileOf(one)] }), wholeRecord('task', 't-b', { n: 2 }, { bytes: [fileOf(two)] })], files(one, two));
    await hub.storePurge(m.ref);
    await hub.storeFault(m.ref, 'bucket');
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(prefix(m))).toHaveLength(2);
    await finishPurge(m);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    expect(await hub.storeView(m.ref)).toMatchObject({ rows: 0, purging: null });
  });
});

describe('the bucket’s orders', () => {
  it('leaves no object after a purge that an admitted upload outlived', async () => {
    const m = await machine();
    const file = bytesOf(7, 8192);
    await m.sync('task', [wholeRecord('task', 't-race', { title: 'race' }, { bytes: [fileOf(file)] })]);
    await hub.storeHold(m.ref, 'admit');
    await hub.storeFault(m.ref, 'held');
    const upload = m.put(file);
    await hub.storeHeld(m.ref, 'admit');
    await hub.storePurge(m.ref);
    await hub.storeRelease(m.ref, 'admit');
    // The write lands after the purge began, and its `bytesHeld` is lost: the bytes are in the bucket with no row.
    expect((await upload).status).toBe(500);
    expect(await hub.bucketKeys(prefix(m))).toEqual([`${prefix(m)}${sha(file)}`]);
    await finishPurge(m);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
  });

  it('keeps a file admitted again while a refused upload’s bytes were being deleted', async () => {
    const m = await machine();
    const file = bytesOf(13, 2048);
    await m.sync('task', [wholeRecord('task', 't-gone', { title: 'gone' }, { bytes: [fileOf(file)] })]);
    // The upload's bytes are written; its confirmation waits while the file goes unnamed and is deleted.
    await hub.storeHold(m.ref, 'confirm');
    const refused = m.put(file);
    await hub.storeHeld(m.ref, 'confirm');
    await m.sync('task', []);
    await hub.storeClock(m.ref, DAY_MS + 1000);
    await hub.storeAlarm(m.ref);
    expect((await hub.storeView(m.ref)).files).toEqual([]);
    // Refused, its bytes are deleted, and that deletion is held while a record names the file and it is sent again.
    await hub.storeHold(m.ref, 'delete');
    await hub.storeRelease(m.ref, 'confirm');
    await hub.storeHeld(m.ref, 'delete');
    const again = m.sync('task', [wholeRecord('task', 't-again', { title: 'again' }, { bytes: [fileOf(file)] })], files(file));
    await Promise.race([again, sleep(1000)]);
    await hub.storeRelease(m.ref, 'delete');
    await again;
    expect(await refused).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
    expect(await states(m)).toEqual([['t-again', 'shown']]);
    expect(await hub.bucketBytes(`${prefix(m)}${sha(file)}`)).toEqual(file);
  });

  it('shows no record without its file when a records call meets a file being deleted', async () => {
    const m = await machine();
    const file = bytesOf(8, 4096);
    const first = wholeRecord('task', 't-first', { title: 'first' }, { bytes: [fileOf(file)] });
    await m.sync('task', [first], files(file));
    await m.sync('task', []);
    await hub.storeClock(m.ref, DAY_MS + 1000);
    await hub.storeHold(m.ref, 'delete');
    const collecting = hub.storeAlarm(m.ref);
    await hub.storeHeld(m.ref, 'delete');
    const second = wholeRecord('task', 't-second', { title: 'second' }, { bytes: [fileOf(file)] });
    const list = m.list('task', [second]);
    expect((await m.sendList(list)).body.want).toEqual(['t-second']);
    const taking = m.sendRecords(list, [second]);
    await hub.storeRelease(m.ref, 'delete');
    await collecting;
    // The file was gone when the record was taken: it lacks it, and is shown once it is sent again.
    expect((await taking).body.records).toEqual([{ id: 't-second', taken: true, digest: expect.any(String), lacks: [sha(file)] }]);
    expect(await states(m)).toEqual([['t-second', 'arriving']]);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    expect((await m.put(file)).status).toBe(200);
    expect(await states(m)).toEqual([['t-second', 'shown']]);
    expect(await hub.bucketBytes(`${prefix(m)}${sha(file)}`)).toEqual(file);
  });

  it('makes a record whole after its bytesHeld was lost, when the file is sent again', async () => {
    const m = await machine();
    const file = bytesOf(9, 2048);
    const r = wholeRecord('task', 't-lost', { title: 'lost' }, { bytes: [fileOf(file)] });
    await m.sync('task', [r]);
    await hub.storeFault(m.ref, 'held');
    expect((await m.put(file)).status).toBe(500);
    expect(await states(m)).toEqual([['t-lost', 'arriving']]);
    const list = m.list('task', [r]);
    expect((await m.sendList(list)).body.want).toEqual(['t-lost']);
    expect((await m.sendRecords(list, [r])).body.records).toEqual([{ id: 't-lost', taken: true, digest: expect.any(String), lacks: [sha(file)] }]);
    expect((await m.put(file)).status).toBe(200);
    expect(await states(m)).toEqual([['t-lost', 'shown']]);
  });
});

describe('off, and still deleting', () => {
  it('answers no store route with the switch off, and still lapses a record and deletes its file', async () => {
    const m = await machine();
    const file = bytesOf(10, 1024);
    await m.sync('task', [wholeRecord('task', 't-off', { title: 'off' }, { bytes: [fileOf(file)], lapses: await fromNow(m, HOUR_MS) })], files(file));
    await hub.restart({ store: null });
    try {
      await m.rl1.connect();
      expect(await hub.bucketKeys(prefix(m))).toEqual([`${prefix(m)}${sha(file)}`]);
      for (const [route, answer] of await storeRouteAnswers(m, member)) expect(answer, route).toEqual({ status: 404, error: 'not-found' });
      await hub.storeClock(m.ref, HOUR_MS + 1000);
      expect(await states(m)).toEqual([['t-off', 'erased']]);
      await hub.storeClock(m.ref, DAY_MS);
      await hub.storeAlarm(m.ref);
      expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    } finally {
      await hub.restart({ store: { sites: SITES } });
    }
  });
});
