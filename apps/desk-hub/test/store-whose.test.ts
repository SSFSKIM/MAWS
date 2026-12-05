// Whose record (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M2; acceptance 8 and 12, and the member's
// side of 1 to 4 and 10): at each place something leaves the hub, a member who owns neither the machine nor a session
// on it is sent nothing, and what they may not read is answered as what does not exist. A member who owns one session
// reads its records and no task; a file is served only through a record that names it, with the headers that keep a
// browser from running it; a press is answered to the member who pressed it alone; and a member who loses ownership is
// sent nothing from the next request.
import { generateSigningKey, keyId, recordDigest, shownStreamDigest, STORE_CALL_MAX_BYTES, STORE_PATHS, storeBytesPath, storePressPath, type StoreRecord } from 'org-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SILENCE_MS } from '../src/objects/store-times';
import { ORG, startLocalHub, type LocalHub } from './support/local';
import { BUCKET_FAULT_HEADER } from './support/send-fault';
import { TestOrg } from './support/rl1';
import { ON, sha, StoreMachine, streamRecord, wholeRecord } from './support/store-machine';
import { Feed, SITE, StoreMember, type Answered, type Way } from './support/store-member';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const HOUR_MS = 3_600_000;
let hub: LocalHub;
let org: TestOrg;
let owner: StoreMember;
let other: StoreMember;
let guest: StoreMember;
const machines: StoreMachine[] = [];
const feeds: Feed[] = [];
let named = 0;

async function machine(): Promise<StoreMachine> {
  const m = await StoreMachine.listed(org, `whose-${++named}`);
  machines.push(m);
  await m.ready();
  return m;
}

const bytesOf = (seed: number, length: number) => Uint8Array.from({ length }, (_, i) => (i * 13 + seed) % 241);
const files = (...all: Uint8Array[]) => new Map(all.map((b) => [sha(b), b]));
const base = (m: StoreMachine) => `/api/store/machines/${m.ref}`;
const fileOf = (m: StoreMachine, kind: string, record: string, bytes: Uint8Array) => `${base(m)}/bytes/${sha(bytes)}?kind=${kind}&record=${encodeURIComponent(record)}`;
/** A file of a record: its hash, size and an image's type. */
const pngOf = (bytes: Uint8Array) => ({ sha256: sha(bytes), size: bytes.length, type: 'image/png' });
const NOT_FOUND = { status: 404, body: { error: 'not-found' } };
/** The numbers a member's read of a stream answers, from the start. */
async function streamRead(member: StoreMember, m: StoreMachine, project: string, writer: string): Promise<number[]> {
  const read = await member.appFetch(`${base(m)}/stream?kind=message&project=${project}&writer=${encodeURIComponent(writer)}&after=0`);
  if (read.status !== 200) throw new Error(`stream: ${read.status} ${JSON.stringify(read.body)}`);
  return (read.body.records as Array<{ envelope: { stream: { seq: number } } }>).map((r) => r.envelope.stream.seq);
}
/** Whether the bucket still holds the file: an answer refused while its bytes are there is the record's, not the bucket's. */
const inBucket = async (m: StoreMachine, bytes: Uint8Array) => (await hub.bucketKeys(`${ORG}/${m.ref}/`)).includes(`${ORG}/${m.ref}/${sha(bytes)}`);
/** A session's record, owned by `owners`. */
const sessionWhose = (session: string, owners: string[]) => ({ of: 'session' as const, session, project: null, owners: [...owners].sort() });
/** A file's answer as the browser on the site's page is given it, its bytes whole. */
async function rawFile(member: StoreMember, path: string, headers: Record<string, string> = {}): Promise<Response> {
  return (await hub.mf().dispatchFetch(`https://${SITE}${path}`, {
    headers: { 'Cf-Access-Jwt-Assertion': await hub.standin.person(member.email), 'Sec-Fetch-Site': 'same-origin', Cookie: `__Host-store-session=${member.token}`, ...headers },
  })) as unknown as Response;
}
/** Whether a feed frame tells of `kind` of machine `m`. */
const tells = (m: StoreMachine, kind: string) => (f: Record<string, unknown>) => f.t === 'store' && f.machine === m.ref && (f.kinds as string[]).includes(kind);
const kept = (feed: Feed | number): Feed => {
  if (typeof feed === 'number') throw new Error(`the feed was refused ${feed}`);
  feeds.push(feed);
  return feed;
};
/** The ids the member's index shows for `kind`, or null when the kind is not in it. */
async function shown(member: StoreMember, m: StoreMachine, kind: string, way: Way = 'app'): Promise<string[] | null> {
  const index = await member.fetch(way, `${base(m)}/index`);
  if (index.status !== 200) throw new Error(`index: ${index.status} ${JSON.stringify(index.body)}`);
  const entry = (index.body.kinds as Array<{ kind: string; records?: Array<{ id: string }>; streams?: Array<{ project: string; writer: string }> }>).find((k) => k.kind === kind);
  if (!entry) return null;
  return entry.records ? entry.records.map((r) => r.id) : entry.streams!.map((s) => `${s.project}/${s.writer}`);
}

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: [SITE] } });
  hub.expectRuntimeLog(/a failure the suite injected/);
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  other = await StoreMember.join(org, 'other@example.com');
  guest = await StoreMember.join(org, 'guest@example.com');
  for (const member of [owner, other, guest]) await member.signIn();
});
afterAll(async () => {
  for (const feed of feeds) feed.close();
  for (const m of machines) m.close();
  await hub?.close();
});

describe('up, whole or not at all, as a member reads it', () => {
  it('names a record under its digest only once its file is there, and the file reads back whole and by a range', async () => {
    const m = await machine();
    const file = bytesOf(1, 50_000);
    const r = wholeRecord('task', 't-up', { title: 'up' }, { bytes: [{ sha256: sha(file), size: file.length, type: 'image/png' }] });
    const list = m.list('task', [r]);
    await m.sendList(list);
    await m.sendRecords(list, [r]);
    expect(await shown(owner, m, 'task')).toEqual([]);
    expect((await m.put(file)).status).toBe(200);
    const index = await owner.appFetch(`${base(m)}/index`);
    expect(index.body.kinds[0].records).toEqual([{ id: 't-up', digest: list.form === 'whole' ? list.entries[0].digest : '' }]);
    for (const way of ['app', 'browser'] as const) {
      const whole = await owner.fetch(way, fileOf(m, 'task', 't-up', file));
      expect(whole.status, way).toBe(200);
      expect(whole.headers.get('accept-ranges')).toBe('bytes');
    }
    const whole = await rawFile(owner, fileOf(m, 'task', 't-up', file));
    expect(whole.status).toBe(200);
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(file);
    const ranged = await rawFile(owner, fileOf(m, 'task', 't-up', file), { Range: 'bytes=100-199' });
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get('content-range')).toBe(`bytes 100-199/${file.length}`);
    expect(new Uint8Array(await ranged.arrayBuffer())).toEqual(file.slice(100, 200));
    const beyond = await owner.browserFetch(fileOf(m, 'task', 't-up', file), { headers: { Range: `bytes=${file.length}-` } });
    expect(beyond.status).toBe(416);
  });

  it('shows a record sent again under a new digest as it was until its new file is there', async () => {
    const m = await machine();
    const before = wholeRecord('task', 't-again', { title: 'first' });
    await m.sync('task', [before]);
    const file = bytesOf(2, 1000);
    const after = wholeRecord('task', 't-again', { title: 'second' }, { bytes: [{ sha256: sha(file), size: file.length, type: 'image/png' }] });
    const list = m.list('task', [after]);
    await m.sendList(list);
    await m.sendRecords(list, [after]);
    const read = async () => (await owner.appFetch(`${base(m)}/records`, { body: { v: 1, kind: 'task', ids: ['t-again'] } })).body.records[0].body;
    expect(await read()).toEqual({ title: 'first' });
    await m.put(file);
    expect(await read()).toEqual({ title: 'second' });
  });
});

describe('dropped, lapsed, and gone, as a member reads it', () => {
  it('drops a record a list omits from every answer at once, a stream’s number among them, its file refused while the bucket still holds it', async () => {
    const m = await machine();
    const [fa, fb, fm] = [bytesOf(21, 300), bytesOf(22, 300), bytesOf(23, 300)];
    const a = wholeRecord('task', 't-a', { n: 1 }, { bytes: [pngOf(fa)] });
    const b = wholeRecord('task', 't-b', { n: 2 }, { bytes: [pngOf(fb)] });
    const messages = [1, 2].map((seq) => streamRecord('message', 'p-drop', 'mini/s-drop', seq, { text: `m${seq}` }, { whose: sessionWhose('s-drop', [owner.id]), ...(seq === 2 ? { bytes: [pngOf(fm)] } : {}) }));
    await m.sync('task', [a, b], files(fa, fb));
    await m.sync('message', messages, files(fm), { form: 'streams' });
    expect(await shown(owner, m, 'task')).toEqual(['t-a', 't-b']);
    expect((await owner.appFetch(fileOf(m, 'task', 't-b', fb))).status).toBe(200);
    expect(await streamRead(owner, m, 'p-drop', 'mini/s-drop')).toEqual([1, 2]);
    expect((await owner.appFetch(fileOf(m, 'message', messages[1].envelope.id, fm))).status).toBe(200);
    await m.sync('task', [a]);
    await m.sync('message', [messages[0]], new Map(), { form: 'streams' });
    expect(await shown(owner, m, 'task')).toEqual(['t-a']);
    expect((await owner.appFetch(`${base(m)}/records`, { body: { v: 1, kind: 'task', ids: ['t-b'] } })).body).toEqual({ v: 1, records: [], rest: [] });
    expect(await owner.appFetch(fileOf(m, 'task', 't-b', fb))).toMatchObject(NOT_FOUND);
    expect(await streamRead(owner, m, 'p-drop', 'mini/s-drop')).toEqual([1]);
    expect(await owner.appFetch(fileOf(m, 'message', messages[1].envelope.id, fm))).toMatchObject(NOT_FOUND);
    // The bytes are kept their day: what refuses them is the record's going.
    expect(await inBucket(m, fb)).toBe(true);
    expect(await inBucket(m, fm)).toBe(true);
  });

  it('serves no record whose whose changed, from the moment the list arrives, its file refused while the bucket still holds it', async () => {
    const m = await machine();
    const file = bytesOf(24, 300);
    await m.sync('question', [wholeRecord('question', 'q-1', { n: 1 }, { whose: sessionWhose('s-1', [owner.id]), bytes: [pngOf(file)] })], files(file));
    expect(await shown(owner, m, 'question')).toEqual(['q-1']);
    expect((await owner.appFetch(fileOf(m, 'question', 'q-1', file))).status).toBe(200);
    await m.sendList(m.list('question', [wholeRecord('question', 'q-1', { n: 1 }, { whose: sessionWhose('s-1', [other.id]), bytes: [pngOf(file)] })]));
    expect(await shown(owner, m, 'question')).toEqual([]);
    for (const member of [owner, other]) {
      expect((await member.appFetch(`${base(m)}/records`, { body: { v: 1, kind: 'question', ids: ['q-1'] } })).body).toEqual({ v: 1, records: [], rest: [] });
      expect(await member.appFetch(fileOf(m, 'question', 'q-1', file))).toMatchObject(NOT_FOUND);
    }
    expect(await inBucket(m, file)).toBe(true);
  });

  it('serves no record past its lapses, the alarm not yet run, a stream’s number among them, its file refused while the bucket still holds it', async () => {
    const m = await machine();
    const view = await hub.storeView(m.ref);
    const lapses = new Date(view.now + HOUR_MS).toISOString();
    const [ft, fm] = [bytesOf(25, 300), bytesOf(26, 300)];
    const record = wholeRecord('task', 't-lapse', { n: 1 }, { lapses, bytes: [pngOf(ft)] });
    const messages = [1, 2].map((seq) => streamRecord('message', 'p-lapse', 'mini/s-lapse', seq, { text: `m${seq}` }, { whose: sessionWhose('s-lapse', [owner.id]), ...(seq === 2 ? { lapses, bytes: [pngOf(fm)] } : {}) }));
    await m.sync('task', [record], files(ft));
    await m.sync('message', messages, files(fm), { form: 'streams' });
    expect(await shown(owner, m, 'task')).toEqual(['t-lapse']);
    expect(await streamRead(owner, m, 'p-lapse', 'mini/s-lapse')).toEqual([1, 2]);
    await hub.storeClock(m.ref, HOUR_MS + 1000);
    expect(await shown(owner, m, 'task')).toEqual([]);
    expect((await owner.appFetch(`${base(m)}/records`, { body: { v: 1, kind: 'task', ids: ['t-lapse'] } })).body).toEqual({ v: 1, records: [], rest: [] });
    expect(await owner.appFetch(fileOf(m, 'task', 't-lapse', ft))).toMatchObject(NOT_FOUND);
    expect(await streamRead(owner, m, 'p-lapse', 'mini/s-lapse')).toEqual([1]);
    expect(await owner.appFetch(fileOf(m, 'message', messages[1].envelope.id, fm))).toMatchObject(NOT_FOUND);
    expect(await inBucket(m, ft)).toBe(true);
    expect(await inBucket(m, fm)).toBe(true);
  });

  it('says a machine thirty days silent is silent, and serves nothing of its copy', async () => {
    const m = await machine();
    await m.sync('task', [wholeRecord('task', 't-quiet', { n: 1 })]);
    await hub.storeClock(m.ref, SILENCE_MS + HOUR_MS);
    expect((await owner.appFetch(`${base(m)}/index`)).body).toMatchObject({ silent: true, kinds: [] });
  });

  it('serves a machine that left the org to no one, its owner included, from the state that drops it', async () => {
    const m = await machine();
    const file = bytesOf(3, 100);
    await m.sync('task', [wholeRecord('task', 't-left', { n: 1 }, { bytes: [{ sha256: sha(file), size: file.length, type: 'image/png' }] })], files(file));
    const pub = m.rl1.machine.key.pub;
    const kid = await keyId(pub);
    await org.accept((s) => {
      s.machines = s.machines.filter((e) => e.ref !== m.ref);
      s.retired.push({ keyId: kid, pub, notAfter: new Date().toISOString(), holder: { machine: m.ref } });
    });
    for (const way of ['app', 'browser'] as const) {
      expect(await owner.fetch(way, `${base(m)}/index`), way).toMatchObject({ status: 404, body: { error: 'not-found' } });
      expect(await owner.fetch(way, `${base(m)}/records`, { body: { v: 1, kind: 'task', ids: ['t-left'] } }), way).toMatchObject(NOT_FOUND);
      expect(await owner.fetch(way, fileOf(m, 'task', 't-left', file)), way).toMatchObject(NOT_FOUND);
    }
    expect(await owner.appFetch(`/api/store/machines/mref-never-0000001/index`)).toMatchObject({ status: 404 });
    const relisted = await generateSigningKey();
    await org.accept((s) => s.machines.push({ name: m.rl1.name, ref: m.ref, pub: relisted.pub, owners: [org.admin] }));
  });
});

describe('the other member', () => {
  it('is sent nothing at any exit: the index, a read, a stream, a file, a mark, the feed', async () => {
    const m = await machine();
    const file = bytesOf(4, 300);
    const task = wholeRecord('task', 't-mine', { title: 'mine' }, { bytes: [{ sha256: sha(file), size: file.length, type: 'image/png' }] });
    const messages = [1, 2].map((seq) => streamRecord('message', 'p-1', 'mini/s-1', seq, { text: `m${seq}` }, { whose: sessionWhose('s-1', [owner.id]) }));
    const otherFeed = kept(await other.feed('browser'));
    const ownerFeed = kept(await owner.feed('browser'));
    await m.sync('task', [task], files(file));
    await m.sync('message', messages, new Map(), { form: 'streams' });
    await ownerFeed.next((f) => f.t === 'store' && (f.kinds as string[]).includes('message'), 'the owner’s frame');
    for (const way of ['app', 'browser'] as const) {
      expect((await other.fetch(way, `${base(m)}/index`)).body, way).toEqual({ v: 1, machine: m.ref, heard: expect.any(String), silent: false, kinds: [], presses: [] });
      expect((await other.fetch(way, `${base(m)}/records`, { body: { v: 1, kind: 'task', ids: ['t-mine', 't-none'] } })).body, way).toEqual({ v: 1, records: [], rest: [] });
      expect(await other.fetch(way, `${base(m)}/stream?kind=message&project=p-1&writer=mini%2Fs-1&after=0`), way).toMatchObject({ status: 404, body: { error: 'not-found' } });
      expect(await other.fetch(way, `${base(m)}/stream?kind=message&project=p-1&writer=mini%2Fs-9&after=0`), way).toMatchObject({ status: 404, body: { error: 'not-found' } });
      const otherFile = await other.fetch(way, fileOf(m, 'task', 't-mine', file));
      expect(otherFile, way).toMatchObject(NOT_FOUND);
      expect(otherFile.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await other.fetch(way, `${base(m)}/marks`, { method: 'PUT', body: { v: 1, kind: 'message', project: 'p-1', writer: 'mini/s-1', seq: 1 } }), way).toMatchObject({ status: 404 });
    }
    // A file is never reached by its hash alone, through a record that does not name it.
    await m.sync('task', [task, wholeRecord('task', 't-plain', { n: 1 })], files(file));
    expect((await owner.appFetch(fileOf(m, 'task', 't-plain', file))).status).toBe(404);
    await sleep(200);
    expect(otherFeed.frames).toEqual([]);
  });

  it('is answered nothing of the owner’s press: its fate, its cancel, the index, the feed, its replay and the machine’s routes are the presser’s and the machine’s alone', async () => {
    const m = await machine();
    const otherFeed = kept(await other.feed('browser'));
    const ownerFeed = kept(await owner.feed('browser'));
    // An open press with a file it brings, held: what a wrong fetch or a wrong presses page would give away.
    const file = bytesOf(31, 2_000);
    expect((await owner.upload('app', m.ref, file)).status).toBe(200);
    const press = await owner.press('mac', m.ref, { bytes: [sha(file)] });
    expect((await owner.send('app', press)).status).toBe(201);
    const told = (from: number) => ownerFeed.next((f) => f.t === 'press' && f.machine === m.ref && f.key === press.key, 'the owner’s press frame', from);
    await told(0);
    for (const way of ['app', 'browser'] as const) {
      expect(await other.fate(way, m.ref, press.key), way).toMatchObject({ status: 404, body: { error: 'not-found' } });
      expect(await other.cancel(way, m.ref, press.key), way).toMatchObject({ status: 404, body: { error: 'not-found' } });
      expect((await other.fetch(way, `${base(m)}/index`)).body.presses, way).toEqual([]);
      // The owner's press sent again by another member is not taken as theirs, nor answered with its fate.
      expect(await other.send(way, press), way).toMatchObject({ status: 403, body: { error: 'not-yours' } });
      // A member is no machine: the presses page and the file a press brings are the machine's alone.
      expect(await other.fetch(way, STORE_PATHS.presses, { body: { v: 1, after: null } }), way).toMatchObject({ status: 404, body: { error: 'not-found' } });
      expect(await other.fetch(way, storeBytesPath(sha(file))), way).toMatchObject({ status: 404, body: { error: 'not-found' } });
    }
    // Nor is another machine this one: its page holds none of this one's presses, and the file is not its to fetch.
    const elsewhere = await machine();
    expect((await elsewhere.presses()).body.presses).toEqual([]);
    expect((await elsewhere.fetchFile(sha(file))).status).toBe(404);
    expect((await owner.fate('app', m.ref, press.key)).body.fate).toEqual({ key: press.key, state: 'waiting' });
    expect(await m.fetchFile(sha(file))).toEqual({ status: 200, bytes: file });
    const from = ownerFeed.frames.length;
    await m.presses();
    await m.answers([{ v: 1, key: press.key, at: new Date().toISOString(), part: 'receipt', receipt: { verdict: 'applied' } }]);
    await told(from);
    await sleep(200);
    expect(otherFeed.frames).toEqual([]);
  });

  it('who owns one session reads its records and no task, though a task names them among a session’s owners', async () => {
    const m = await machine();
    await m.sync('question', [
      wholeRecord('question', 'q-theirs', { n: 1 }, { whose: sessionWhose('s-guest', [guest.id]) }),
      wholeRecord('question', 'q-owner', { n: 2 }, { whose: sessionWhose('s-owner', [owner.id]) }),
    ]);
    await m.sync('task', [wholeRecord('task', 't-sessioned', { n: 1 }, { whose: sessionWhose('s-guest', [guest.id]) })]);
    expect(await shown(guest, m, 'question')).toEqual(['q-theirs']);
    const read = await guest.appFetch(`${base(m)}/records`, { body: { v: 1, kind: 'question', ids: ['q-theirs', 'q-owner'] } });
    expect(read.body).toMatchObject({ v: 1, records: [{ envelope: { id: 'q-theirs' }, body: { n: 1 } }], rest: [] });
    expect(await shown(guest, m, 'task')).toBeNull();
    expect((await guest.appFetch(`${base(m)}/records`, { body: { v: 1, kind: 'task', ids: ['t-sessioned'] } })).body).toEqual({ v: 1, records: [], rest: [] });
    expect(await shown(owner, m, 'task')).toEqual(['t-sessioned']);
    // An owner of the machine reads a session's record only where its envelope names them.
    expect(await shown(owner, m, 'question')).toEqual(['q-owner']);
  });

  it('named only by a private count’s owner set has that kind with its count and no record, and hears of a task’s count only as an owner', async () => {
    const m = await machine();
    const guestFeed = kept(await guest.feed('browser'));
    const ownerFeed = kept(await owner.feed('browser'));
    const status = { ...ON, private: [{ owners: [guest.id], count: 3, notices: [] }, { owners: [owner.id, other.id].sort(), count: 2, notices: [] }] };
    await m.sendList(m.list('question', [], { status }));
    await guestFeed.next(tells(m, 'question'), 'the guest’s count');
    const index = (await guest.appFetch(`${base(m)}/index`)).body;
    expect(index.kinds).toEqual([{ kind: 'question', listed: expect.any(String), status: { on: true, readOnly: false, set: null }, private: 3, form: 'whole', records: [] }]);
    expect((await other.appFetch(`${base(m)}/index`)).body.kinds[0]).toMatchObject({ kind: 'question', private: 2, records: [] });
    // A private count of tasks is given only to an owner of the machine: in the index, and on the feed.
    const from = guestFeed.frames.length;
    await m.sendList(m.list('task', [], { status: { ...ON, private: [{ owners: [guest.id], count: 1, notices: [] }] } }));
    await ownerFeed.next(tells(m, 'task'), 'the owner’s task frame');
    expect((await guest.appFetch(`${base(m)}/index`)).body.kinds.map((k: { kind: string }) => k.kind)).toEqual(['question']);
    // The count goes, and the status moves, so the owner hears of it: the guest hears of neither.
    const ownerFrom = ownerFeed.frames.length;
    await m.sendList(m.list('task', [], { status: { ...ON, readOnly: true } }));
    await ownerFeed.next(tells(m, 'task'), 'the owner’s second task frame', ownerFrom);
    await sleep(200);
    expect(guestFeed.frames.slice(from).filter((f) => f.machine === m.ref)).toEqual([]);
  });

  it('who reads a session’s record, or whom a private count names, hears of a change to the kind’s status', async () => {
    const m = await machine();
    const record = wholeRecord('question', 'q-status', { n: 1 }, { whose: sessionWhose('s-status', [guest.id]) });
    const counted = [{ owners: [other.id], count: 1, notices: [] }];
    await m.sync('question', [record]);
    const guestFeed = kept(await guest.feed('browser'));
    const otherFeed = kept(await other.feed('browser'));
    await m.sendList(m.list('question', [record], { status: { ...ON, private: counted } }));
    await otherFeed.next(tells(m, 'question'), 'the count');
    const guestFrom = guestFeed.frames.length;
    const otherFrom = otherFeed.frames.length;
    await m.sendList(m.list('question', [record], { status: { ...ON, readOnly: true, private: counted } }));
    await guestFeed.next(tells(m, 'question'), 'the status at the session’s reader', guestFrom);
    await otherFeed.next(tells(m, 'question'), 'the status at the count’s member', otherFrom);
    expect((await guest.appFetch(`${base(m)}/index`)).body.kinds[0]).toMatchObject({ kind: 'question', status: { readOnly: true }, records: [{ id: 'q-status' }] });
  });

  it('is told what fell due when an upload’s leave applied it, though the upload is refused', async () => {
    const m = await machine();
    const view = await hub.storeView(m.ref);
    const ownerFeed = kept(await owner.feed('browser'));
    await m.sync('task', [wholeRecord('task', 't-due', { n: 1 }, { lapses: new Date(view.now + HOUR_MS).toISOString() })]);
    await ownerFeed.next(tells(m, 'task'), 'the record');
    const from = ownerFeed.frames.length;
    await hub.storeClock(m.ref, HOUR_MS + 1000);
    expect((await m.put(bytesOf(9, 10))).status).toBe(409);
    await ownerFeed.next(tells(m, 'task'), 'the lapse, told at the upload’s leave', from);
  });

  it('who loses ownership is sent nothing from the next request, with no reconnect', async () => {
    const m = await machine();
    await org.accept((s) => {
      s.machines.find((e) => e.ref === m.ref)!.owners = [org.admin, other.id].sort();
    });
    await m.sync('task', [wholeRecord('task', 't-shared', { n: 1 })]);
    expect(await shown(other, m, 'task', 'browser')).toEqual(['t-shared']);
    const feed = kept(await other.feed('browser'));
    await org.accept((s) => {
      s.machines.find((e) => e.ref === m.ref)!.owners = [org.admin];
    });
    expect(await shown(other, m, 'task', 'browser')).toBeNull();
    await m.sync('task', [wholeRecord('task', 't-shared', { n: 1 }), wholeRecord('task', 't-later', { n: 2 })]);
    await sleep(200);
    expect(feed.frames).toEqual([]);
  });
});

describe('a page of records', () => {
  it('fits a call’s bytes with its rest counted, answers at least one record, and names no unreadable id', async () => {
    const m = await machine();
    // Ids of 196 characters, near the guard's 200; three records near a third of a call each; the rest of the readable
    // ids and the unreadable ones many enough that a page counting only its bodies would pass the call's bound.
    const long = (tag: string, i: number) => `${tag}-${String(i).padStart(3, '0')}-${'x'.repeat(190)}`;
    const big = [0, 1, 2].map((i) => wholeRecord('question', long('b', i), { text: 'y'.repeat(348_400) }));
    const small = Array.from({ length: 30 }, (_, i) => wholeRecord('question', long('s', i), { n: i }));
    const hidden = Array.from({ length: 29 }, (_, i) => wholeRecord('question', long('h', i), { n: i }, { whose: sessionWhose('s-hidden', [other.id]) }));
    const all = [...big, ...small, ...hidden];
    const list = m.list('question', all);
    expect((await m.sendList(list)).status).toBe(200);
    for (const r of big) expect((await m.sendRecords(list, [r])).status).toBe(200);
    expect((await m.sendRecords(list, [...small, ...hidden])).status).toBe(200);
    const read = await owner.appFetch(`${base(m)}/records`, { body: { v: 1, kind: 'question', ids: all.map((r) => r.envelope.id) } });
    expect(read.status).toBe(200);
    expect(Buffer.byteLength(JSON.stringify(read.body))).toBeLessThanOrEqual(STORE_CALL_MAX_BYTES);
    const records = (read.body.records as Array<{ envelope: { id: string } }>).map((r) => r.envelope.id);
    expect(records.length).toBeGreaterThan(0);
    expect([...records, ...(read.body.rest as string[])].sort()).toEqual([...big, ...small].map((r) => r.envelope.id).sort());
  });
});

describe('a stream and its mark', () => {
  it('answers a stream in rising order from after, says when more remain, and keeps a mark that only rises', async () => {
    const m = await machine();
    const records: StoreRecord[] = Array.from({ length: 70 }, (_, i) => streamRecord('message', 'p-2', 'mini/s-2', i + 1, { text: `m${i + 1}` }, { whose: sessionWhose('s-2', [owner.id]) }));
    await m.sync('message', records, new Map(), { form: 'streams' });
    const path = (after: number) => `${base(m)}/stream?kind=message&project=p-2&writer=mini%2Fs-2&after=${after}`;
    const first = (await owner.appFetch(path(0))).body;
    expect(first.records.map((r: { envelope: { stream: { seq: number } } }) => r.envelope.stream.seq)).toEqual(Array.from({ length: 64 }, (_, i) => i + 1));
    expect(first.more).toBe(true);
    const rest = (await owner.appFetch(path(64))).body;
    expect(rest).toMatchObject({ more: false });
    expect(rest.records.map((r: { envelope: { stream: { seq: number } } }) => r.envelope.stream.seq)).toEqual([65, 66, 67, 68, 69, 70]);
    const marks = `${base(m)}/marks`;
    const mark = (seq: number) => owner.appFetch(marks, { method: 'PUT', body: { v: 1, kind: 'message', project: 'p-2', writer: 'mini/s-2', seq } });
    expect((await mark(40)).body).toEqual({ v: 1, seq: 40 });
    expect((await mark(10)).body).toEqual({ v: 1, seq: 40 });
    expect((await owner.browserFetch(marks, { method: 'PUT', body: { v: 1, kind: 'message', project: 'p-2', writer: 'mini/s-2', seq: 41 } })).body).toEqual({ v: 1, seq: 41 });
    const index = (await owner.appFetch(`${base(m)}/index`)).body;
    const digest = shownStreamDigest(records.map((r) => ({ seq: r.envelope.stream!.seq, digest: recordDigest(r.envelope, r.body) })));
    expect(index.kinds[0].streams).toEqual([{ project: 'p-2', writer: 'mini/s-2', session: 's-2', from: 1, to: 70, count: 70, digest, mark: 41 }]);
    expect(await mark(0)).toMatchObject({ status: 400, body: { error: 'bad-shape' } });
  });

  it('gives a stream’s digest of the records shown, which a record replaced at its number changes once the replacement is whole', async () => {
    const m = await machine();
    const project = 'p-replaced';
    const writer = 'mini/s-r';
    const at = (seq: number, body: Record<string, unknown>, more = {}) => streamRecord('message', project, writer, seq, body, more);
    await m.sync('message', [at(1, { n: 1 }), at(2, { n: 2 })], new Map(), { form: 'streams' });
    const indexed = async () => (await owner.appFetch(`${base(m)}/index`)).body.kinds[0].streams[0] as { count: number; digest: string };
    /** The digest a page computes from the records it reads. */
    const readDigest = async () => {
      const read = await owner.appFetch(`${base(m)}/stream?kind=message&project=${project}&writer=${encodeURIComponent(writer)}&after=0`);
      return shownStreamDigest((read.body.records as Array<{ envelope: { stream: { seq: number } }; digest: string }>).map((r) => ({ seq: r.envelope.stream.seq, digest: r.digest })));
    };
    const before = await indexed();
    expect(before.digest).toBe(await readDigest());
    const file = bytesOf(30, 64);
    const replaced = at(2, { n: 2, again: true }, { bytes: [pngOf(file)] });
    const list = m.list('message', [at(1, { n: 1 }), replaced], { form: 'streams' });
    expect((await m.sendList(list)).status).toBe(200);
    expect((await m.sendRecords(list, [replaced])).body.records).toMatchObject([{ taken: true, lacks: [sha(file)] }]);
    // Shown as it was until the replacement is whole.
    expect(await indexed()).toEqual(before);
    expect((await m.put(file)).status).toBe(200);
    const after = await indexed();
    expect(after.count).toBe(before.count);
    expect(after.digest).not.toBe(before.digest);
    expect(after.digest).toBe(await readDigest());
  });
});

describe('a member’s answers', () => {
  it('are each kept by no cache, a refusal’s and the Worker’s own guard’s included', async () => {
    const m = await machine();
    await m.sync('message', [streamRecord('message', 'p-cache', 'mini/s-c', 1, { n: 1 })], new Map(), { form: 'streams' });
    const answers: Array<[string, Answered]> = [
      ['index', await owner.appFetch(`${base(m)}/index`)],
      ['records', await owner.browserFetch(`${base(m)}/records`, { method: 'POST', body: { v: 1, kind: 'task', ids: ['t-none'] } })],
      ['stream', await owner.appFetch(`${base(m)}/stream?kind=message&project=p-cache&writer=mini%2Fs-c&after=0`)],
      ['a press’s fate', await owner.browserFetch(storePressPath(m.ref, crypto.randomUUID()))],
      ['the session', await owner.browserFetch('/api/store/session')],
      ['the machines', await owner.appFetch('/api/store/machines')],
      ['no session', await owner.browserFetch(`${base(m)}/index`, { cookie: null })],
      ['a foreign site', await owner.browserFetch(`${base(m)}/index`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })],
    ];
    expect(answers.map(([what, a]) => [what, a.status])).toEqual([
      ['index', 200],
      ['records', 200],
      ['stream', 200],
      ['a press’s fate', 404],
      ['the session', 200],
      ['the machines', 200],
      ['no session', 401],
      ['a foreign site', 403],
    ]);
    for (const [what, answered] of answers) expect(answered.headers.get('cache-control'), what).toBe('private, no-store');
  });
});

describe('a file is served safely', () => {
  it('with nosniff, a sandbox and no cache on every answer; a PNG and an MP4 inline under their types, an SVG, HTML and a script a download of bytes', async () => {
    const m = await machine();
    // A file not shown inline is served as bytes whatever type its envelope gives, so no stored file comes back under a
    // type a browser runs, a page's `<script src>` or a worker's `register()` among the ways it could be loaded.
    const kinds = [
      ['image/png', 'inline', 'image/png'],
      ['video/mp4', 'inline', 'video/mp4'],
      ['image/svg+xml', 'attachment', 'application/octet-stream'],
      ['text/html', 'attachment', 'application/octet-stream'],
      ['text/javascript', 'attachment', 'application/octet-stream'],
    ] as const;
    const made = kinds.map(([type], i) => ({ bytes: bytesOf(10 + i, 64 + i), type }));
    const records = made.map((f, i) => wholeRecord('task', `t-file-${i}`, { n: i }, { bytes: [{ sha256: sha(f.bytes), size: f.bytes.length, type: f.type }] }));
    await m.sync('task', records, files(...made.map((f) => f.bytes)));
    const safe = (answered: { status: number; headers: Headers }, what: string) => {
      expect(answered.headers.get('x-content-type-options'), what).toBe('nosniff');
      expect(answered.headers.get('content-security-policy'), what).toBe("sandbox; default-src 'none'");
      expect(answered.headers.get('cache-control'), what).toBe('private, no-store');
    };
    for (const [i, [type, disposition, served]] of kinds.entries()) {
      const answered = await owner.browserFetch(fileOf(m, 'task', `t-file-${i}`, made[i].bytes));
      expect(answered.status, type).toBe(200);
      expect(answered.headers.get('content-type'), type).toBe(served);
      expect(answered.headers.get('content-disposition'), type).toBe(disposition);
      safe(answered, type);
    }
    // A refusal of the file's route is an answer of it too: the way in's, the Worker's own guard's, the record's, the range's.
    const path = fileOf(m, 'task', 't-file-0', made[0].bytes);
    const none = await owner.browserFetch(path, { cookie: null });
    expect(none.status).toBe(401);
    safe(none, 'no session');
    const foreign = await owner.browserFetch(path, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    expect(foreign.status).toBe(403);
    safe(foreign, 'a foreign site');
    const theirs = await other.browserFetch(path);
    expect(theirs.status).toBe(404);
    safe(theirs, 'a record not readable');
    const ranged = await owner.browserFetch(path, { headers: { Range: 'bytes=0-9' } });
    expect(ranged.status).toBe(206);
    safe(ranged, 'a range');
    const failed = await owner.browserFetch(path, { headers: { [BUCKET_FAULT_HEADER]: 'get' } });
    expect(failed).toMatchObject({ status: 503, body: { error: 'hub-unavailable' } });
    safe(failed, 'the bucket failing');
    const beyond = await owner.browserFetch(path, { headers: { Range: `bytes=${made[0].bytes.length}-` } });
    expect(beyond.status).toBe(416);
    safe(beyond, 'a range the file cannot satisfy');
    expect(beyond.headers.get('accept-ranges')).toBe('bytes');
    expect(beyond.headers.get('content-range')).toBe(`bytes */${made[0].bytes.length}`);
  });
});

describe('the list of machines', () => {
  it('names every machine to every member, with whether the store serves it', async () => {
    const m = await machine();
    await m.sync('task', []);
    const listed = (await guest.appFetch('/api/store/machines')).body;
    expect(listed.machines).toContainEqual({ ref: m.ref, name: m.rl1.name, store: true });
  });
});
