// How long the hosted store keeps what a machine sent (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M1;
// acceptance 3, 4, 10 and 14): what a list drops goes at once and its file a day later; what lapses goes by the
// store's clock with no machine connected and before any alarm has run; a machine silent thirty days loses its copy; a
// machine that left the org is refused at once and purged a day later; and the store deletes on time with its switch
// off. The three orders the bucket is written and emptied in are each held open through a seam.
import { generateSigningKey, keyId, STORE_PATHS } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credentialHeaders } from '../fake-machine/link';
import { enrollDelegated, machineFetch, retirement, type DelegationKey } from '../fake-machine/org';
import { DAY_MS, PURGE_WAIT_MS, SILENCE_MS } from '../src/objects/store-times';
import { delegationFor } from '../src/protocol/identity';
import { provisioningKey } from './support/clients';
import { ADMIN, ORG, startLocalHub, type LocalHub } from './support/local';
import { TestOrg } from './support/rl1';
import { entryOf, sha, StoreMachine, streamRecord, wholeRecord } from './support/store-machine';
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

/** The org state's version at the hub now. */
async function stateVersion(): Promise<number> {
  const view = (await (await hub.fetchAs(ADMIN, '/api/org/state')).json()) as { head: { state: { version: number } } };
  return view.head.state.version;
}

/** Waits until one of the machines' Stores holds a call at `gate`, and answers that machine. */
async function heldAt(gate: 'purge', ...ms: StoreMachine[]): Promise<StoreMachine> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    for (const m of ms) if (await hub.storeHolding(m.ref, gate)) return m;
    if (Date.now() > deadline) throw new Error(`no ${gate} was held`);
    await sleep(20);
  }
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

  it('stops showing a record whose whose changed from the moment the list arrives', async () => {
    const m = await machine();
    const before = wholeRecord('task', 't-whose', { title: 'whose' });
    await m.sync('task', [before]);
    const after = wholeRecord('task', 't-whose', { title: 'whose' }, { whose: { of: 'session', session: 's-1', project: null, owners: [org.admin] } });
    const list = m.list('task', [after]);
    expect((await m.sendList(list)).body.want).toEqual(['t-whose']);
    expect(await states(m)).toEqual([]);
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

  it('leaves one record at a stream’s number when a replacement under another id lapses waiting for its file', async () => {
    const m = await machine();
    const one = streamRecord('message', 'p-lapse', 'mini/s-6', 1, { text: 'one' });
    const two = streamRecord('message', 'p-lapse', 'mini/s-6', 2, { text: 'two' });
    await m.sync('message', [one, two], new Map(), { form: 'streams' });
    const file = bytesOf(14, 256);
    const base = streamRecord('message', 'p-lapse', 'mini/s-6', 2, { text: 'two, again' }, { bytes: [fileOf(file)], lapses: await fromNow(m, HOUR_MS) });
    const replacement = { ...base, envelope: { ...base.envelope, id: 'p-lapse/mini/s-6/2-again' } };
    const list = m.list('message', [one, replacement], { form: 'streams' });
    expect((await m.sendList(list)).status).toBe(200);
    expect((await m.sendRecords(list, [replacement])).body.records).toMatchObject([{ taken: true, lacks: [sha(file)] }]);
    await hub.storeClock(m.ref, HOUR_MS + 1000);
    const atTwo = (await hub.storeView(m.ref)).records.filter((r) => r.seq === 2).map((r) => [r.id, r.state, r.digest]);
    expect(atTwo).toEqual([[replacement.envelope.id, 'erased', entryOf(replacement).digest]]);
  });

  it('takes a record that arrives already lapsed as erased', async () => {
    const m = await machine();
    const r = wholeRecord('task', 't-late', { title: 'late' }, { lapses: await fromNow(m, -1000) });
    await m.sync('task', [r]);
    expect(await states(m)).toEqual([['t-late', 'erased']]);
    expect((await m.sendList(m.list('task', [r]))).body.want).toEqual([]);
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
    expect(await m.sendList(m.list('task', []))).toMatchObject({ status: 409, body: { error: 'not-listed' } });
    expect(await m.sendRecordsCall({ v: 1, link: m.link, list: 1, kind: 'task', records: [wholeRecord('task', 't-left', { title: 'left' }, { bytes: [fileOf(file)] })] })).toMatchObject({ status: 409, body: { error: 'not-listed' } });
    expect(await m.put(file)).toMatchObject({ status: 409, body: { error: 'not-listed' } });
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

  it('is purged a day after it left when only a member ever wrote to its store, and shown as no store machine till then', async () => {
    const m = await machine();
    const file = bytesOf(8, 256);
    expect((await member.upload('app', m.ref, file)).status).toBe(200);
    expect(await hub.bucketKeys(prefix(m))).toEqual([`${prefix(m)}${sha(file)}`]);
    const listed = (await member.fetch('app', '/api/store/machines')).body.machines as Array<{ ref: string; store: boolean }>;
    expect(listed.find((x) => x.ref === m.ref)).toMatchObject({ store: false });
    await remove(m);
    expect((await hub.storeOwed()).owed.map((o) => o.ref)).toContain(m.ref);
    await hub.storeOwed(DAY_MS);
    await hub.registrySweep();
    expect((await hub.storeView(m.ref)).purging).not.toBeNull();
    await finishPurge(m);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    expect(await hub.storeView(m.ref)).toMatchObject({ rows: 0, purging: null });
  });

  it('is refused a call whose body it was still sending when it left the org', async () => {
    const m = await machine();
    const encoder = new TextEncoder();
    let finish = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"v":1,'));
        finish = () => {
          controller.enqueue(encoder.encode('"after":null}'));
          controller.close();
        };
      },
    });
    const answer = fetch(`${hub.url}${STORE_PATHS.presses}`, { method: 'POST', headers: { ...credentialHeaders(m.rl1.creds), 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);
    // The Worker holds the call, its body still coming, when the state that drops the machine is accepted.
    await sleep(500);
    await remove(m);
    finish();
    const response = await answer;
    expect([response.status, await response.json()]).toMatchObject([409, { error: 'not-listed' }]);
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
    const end = Date.now() + 2_000;
    await org.accept((s) => void (s.delegations.find((d) => d.id === id)!.expires = new Date(end).toISOString()));
    expect((await hub.storeOwed()).owed.map((o) => o.ref)).not.toContain(vm.ref);
    // The certificate runs out by its date, which no event announces; the pass meets it later.
    await sleep(end - Date.now() + 1_500);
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

  it('purges no machine listed again while the same pass was purging another', async () => {
    const a = await machine();
    const b = await machine();
    for (const m of [a, b]) await m.sync('task', [wholeRecord('task', 't-pass', { ref: m.ref })]);
    await remove(a);
    await remove(b);
    // Armed before the purges fall due: the Registry's own alarm, which the removals set about a second on, can run the
    // pass that reaches them as well as the suite's sweep, and whichever pass reaches one first is held there.
    for (const m of [a, b]) await hub.storeHold(m.ref, 'purge');
    await hub.storeOwed(DAY_MS);
    const sweep = hub.registrySweep();
    const first = await heldAt('purge', a, b);
    const other = first === a ? b : a;
    await hub.storeDisarm(other.ref, 'purge');
    // The other machine is listed again while the pass waits on the first purge (its own pass queues behind this one).
    const version = await stateVersion();
    const back = relist(other);
    while ((await stateVersion()) === version) await sleep(20);
    await hub.storeRelease(first.ref, 'purge');
    await sweep;
    await back;
    expect((await hub.storeView(first.ref)).purging).not.toBeNull();
    expect(await hub.storeView(other.ref)).toMatchObject({ purging: null, records: [expect.objectContaining({ id: 't-pass', state: 'shown' })] });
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

describe('the bucket’s three orders', () => {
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

  it('takes no list that was waiting on the relay check when a purge began', async () => {
    const m = await machine();
    const list = m.list('task', [wholeRecord('task', 't-waiting', { title: 'waiting' })]);
    await hub.storeHold(m.ref, 'link');
    const late = m.sendList(list);
    await hub.storeHeld(m.ref, 'link');
    await hub.storePurge(m.ref);
    await hub.storeRelease(m.ref, 'link');
    expect(await late).toMatchObject({ status: 404, body: { error: 'not-found' } });
    expect((await hub.storeView(m.ref)).lists).toEqual([]);
  });

  it('takes no records that were waiting on a deletion when a purge began', async () => {
    const m = await machine();
    const file = bytesOf(11, 512);
    await m.sync('task', [wholeRecord('task', 't-old', { n: 1 }, { bytes: [fileOf(file)] })], files(file));
    await m.sync('task', []);
    await hub.storeClock(m.ref, DAY_MS + 1000);
    await hub.storeHold(m.ref, 'delete');
    const collecting = hub.storeAlarm(m.ref);
    await hub.storeHeld(m.ref, 'delete');
    const r = wholeRecord('task', 't-waits', { n: 2 }, { bytes: [fileOf(file)] });
    const list = m.list('task', [r]);
    expect((await m.sendList(list)).status).toBe(200);
    const taking = m.sendRecords(list, [r]);
    await sleep(200);
    await hub.storePurge(m.ref);
    await hub.storeRelease(m.ref, 'delete');
    await collecting;
    expect(await taking).toMatchObject({ status: 404, body: { error: 'not-found' } });
    expect(await states(m)).toEqual([]);
  });

  it('confirms no upload admitted before a purge that finished, though the copy wants the file again', async () => {
    const m = await machine();
    const file = bytesOf(12, 1024);
    const r = wholeRecord('task', 't-life', { title: 'life' }, { bytes: [fileOf(file)] });
    await m.sync('task', [r]);
    await hub.storeHold(m.ref, 'admit');
    const old = m.put(file);
    await hub.storeHeld(m.ref, 'admit');
    await hub.storePurge(m.ref);
    await finishPurge(m);
    // The copy begins again, and wants the file: its own upload is held before its confirmation.
    await m.sync('task', [r]);
    await hub.storeHold(m.ref, 'confirm');
    const fresh = m.put(file);
    await hub.storeHeld(m.ref, 'confirm');
    await hub.storeRelease(m.ref, 'admit');
    expect(await old).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
    expect(await states(m)).toEqual([['t-life', 'arriving']]);
    await hub.storeRelease(m.ref, 'confirm');
    expect((await fresh).status).toBe(200);
    expect(await states(m)).toEqual([['t-life', 'shown']]);
    expect(await hub.bucketBytes(`${prefix(m)}${sha(file)}`)).toEqual(file);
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

  it('deletes a refused upload’s bytes at the next alarm when its first deletion failed', async () => {
    const m = await machine();
    const file = bytesOf(15, 1024);
    await m.sync('task', [wholeRecord('task', 't-stray', { title: 'stray' }, { bytes: [fileOf(file)] })]);
    // An upload is admitted, and its row is collected before it writes; the deletion of what it then writes fails once.
    await hub.storeHold(m.ref, 'admit');
    const late = m.put(file);
    await hub.storeHeld(m.ref, 'admit');
    await m.sync('task', []);
    await hub.storeClock(m.ref, DAY_MS + 1000);
    await hub.storeAlarm(m.ref);
    expect((await hub.storeView(m.ref)).files).toEqual([]);
    await hub.storeFault(m.ref, 'bucket');
    await hub.storeHold(m.ref, 'delete');
    await hub.storeRelease(m.ref, 'admit');
    // While the deletion is outstanding, the duty is stored and the alarm that retries it is set within the minute.
    await hub.storeHeld(m.ref, 'delete');
    const owed = await hub.storeView(m.ref);
    expect(owed.files).toEqual([expect.objectContaining({ sha256: sha(file), state: 'leaving' })]);
    expect(owed.alarm).not.toBeNull();
    expect(owed.alarm!).toBeLessThanOrEqual(owed.now + 60_000);
    await hub.storeRelease(m.ref, 'delete');
    expect(await late).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
    expect(await hub.bucketKeys(prefix(m))).toEqual([`${prefix(m)}${sha(file)}`]);
    expect((await hub.storeView(m.ref)).files).toEqual([expect.objectContaining({ sha256: sha(file), state: 'leaving' })]);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(prefix(m))).toEqual([]);
    expect((await hub.storeView(m.ref)).files).toEqual([]);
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
