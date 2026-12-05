// The hosted store's sync, the machine's side (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M1;
// acceptance 1 and 2): a list, its records and their files go up, and a record is shown only once it is whole; the
// fences of H0's transcripts hold against the hub, with the link its relay gave; and what the guards and the bucket
// refuse leaves nothing behind. What a Store holds and shows is read through its seam until a member's routes exist.
import { whoseDigest } from 'org-protocol';
import { STORE_FIXTURES, STORE_TRANSCRIPTS, type StoreTranscript } from 'org-protocol/vectors';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORG, startLocalHub, type LocalHub } from './support/local';
import { BUCKET_FAULT_HEADER } from './support/send-fault';
import { TestOrg } from './support/rl1';
import { entryOf, OFF, sha, StoreMachine, streamRecord, wholeRecord, type Called } from './support/store-machine';

let hub: LocalHub;
let org: TestOrg;
const machines: StoreMachine[] = [];
let named = 0;

async function machine(): Promise<StoreMachine> {
  const m = await StoreMachine.listed(org, `sync-${++named}`);
  machines.push(m);
  await m.ready();
  return m;
}

const bytesOf = (seed: number, length: number) => Uint8Array.from({ length }, (_, i) => (i * 31 + seed) % 251);
const fileOf = (bytes: Uint8Array, type = 'image/png') => ({ sha256: sha(bytes), size: bytes.length, type });
const keyOf = (m: StoreMachine, bytes: Uint8Array) => `${ORG}/${m.ref}/${sha(bytes)}`;
const recordsOf = async (m: StoreMachine) => (await hub.storeView(m.ref)).records.map(({ kind, id, state, seq }) => ({ kind, id, state, seq }));

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: ['site.test'] } });
  hub.expectRuntimeLog(/a failure the suite injected/);
  org = await TestOrg.root(hub);
});
afterAll(async () => {
  for (const m of machines) m.close();
  await hub?.close();
});

describe('a file’s upload', () => {
  it('is refused hash-mismatch for bytes that do not hash to its name, and the bucket keeps what it held', async () => {
    const m = await machine();
    const good = bytesOf(1, 4096);
    const bad = bytesOf(2, 4096);
    const r = wholeRecord('task', 't-file', { title: 'with a file' }, { bytes: [fileOf(good)] });
    await m.sync('task', [r]);
    expect(await m.put(bad, { name: sha(good) })).toMatchObject({ status: 422, body: { error: 'hash-mismatch' } });
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/`)).toEqual([]);
    expect(await m.put(good)).toEqual({ status: 200, body: { v: 1, sha256: sha(good), size: good.length } });
    expect(await m.put(good)).toEqual({ status: 200, body: { v: 1, sha256: sha(good), size: good.length } });
    expect(await m.put(bad, { name: sha(good) })).toMatchObject({ status: 422, body: { error: 'hash-mismatch' } });
    expect(await hub.bucketBytes(keyOf(m, good))).toEqual(good);
  });

  it('is refused bad-shape without a Content-Length, or with another than the record gives, and not-wanted for a file no record names', async () => {
    const m = await machine();
    const file = bytesOf(3, 1000);
    await m.sync('task', [wholeRecord('task', 't-size', { title: 'sized' }, { bytes: [{ ...fileOf(file), size: 999 }] })]);
    expect(await m.put(file, { chunked: true })).toMatchObject({ status: 400, body: { error: 'bad-shape' } });
    expect(await m.put(file)).toMatchObject({ status: 400, body: { error: 'bad-shape' } });
    const stray = bytesOf(4, 64);
    expect(await m.put(stray)).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/`)).toEqual([]);
  });

  it('is answered as the hub unavailable when the bucket fails midway, not as a malformed upload', async () => {
    const m = await machine();
    // Small, so the body is read off the connection whole although the bucket fails: a bare workerd may reset a
    // connection left with request bytes unread (drain.ts).
    const file = bytesOf(12, 1000);
    await m.sync('task', [wholeRecord('task', 't-fail', { title: 'bucket fails' }, { bytes: [fileOf(file)] })]);
    expect(await m.put(file, { headers: { [BUCKET_FAULT_HEADER]: 'put' } })).toMatchObject({ status: 503, body: { error: 'hub-unavailable' } });
    expect((await m.put(file)).status).toBe(200);
    expect(await recordsOf(m)).toEqual([{ kind: 'task', id: 't-fail', state: 'shown', seq: null }]);
  });
});

describe('up, whole or not at all', () => {
  it('shows a record once its file is there, and the file reads back whole and by a range', async () => {
    const m = await machine();
    const file = bytesOf(5, 70_000);
    const r = wholeRecord('task', 't-whole', { title: 'whole' }, { bytes: [fileOf(file)] });
    const list = m.list('task', [r]);
    expect((await m.sendList(list)).body).toMatchObject({ want: ['t-whole'] });
    expect((await m.sendRecords(list, [r])).body).toMatchObject({ records: [{ id: 't-whole', taken: true, lacks: [sha(file)] }] });
    expect(await recordsOf(m)).toEqual([{ kind: 'task', id: 't-whole', state: 'arriving', seq: null }]);
    // The same list again still wants it: it is held, and not whole.
    expect((await m.sendList(list)).body).toMatchObject({ want: ['t-whole'] });
    expect((await m.put(file)).status).toBe(200);
    expect(await recordsOf(m)).toEqual([{ kind: 'task', id: 't-whole', state: 'shown', seq: null }]);
    expect((await m.sendList(list)).body).toMatchObject({ want: [] });
    expect(await hub.bucketBytes(keyOf(m, file))).toEqual(file);
    expect(await hub.bucketBytes(keyOf(m, file), { offset: 1000, length: 5000 })).toEqual(file.slice(1000, 6000));
  });

  it('shows a record sent again under a new digest as it was until its new file is there', async () => {
    const m = await machine();
    const first = bytesOf(6, 512);
    const second = bytesOf(7, 512);
    const before = wholeRecord('task', 't-again', { title: 'before' }, { bytes: [fileOf(first)] });
    await m.sync('task', [before], new Map([[sha(first), first]]));
    const after = wholeRecord('task', 't-again', { title: 'after' }, { bytes: [fileOf(second)] });
    await m.sync('task', [after]);
    const digestOf = (r: typeof before) => entryOf(r).digest;
    expect((await hub.storeView(m.ref)).records.map((r) => [r.state, r.digest])).toEqual([
      ['shown', digestOf(before)],
      ['arriving', digestOf(after)],
    ]);
    expect((await m.put(second)).status).toBe(200);
    const now = await hub.storeView(m.ref);
    expect(now.records.map((r) => [r.state, r.digest])).toEqual([['shown', digestOf(after)]]);
    // The first file is named by nothing now: it is kept a day from this moment.
    expect(now.files.find((f) => f.sha256 === sha(first))).toMatchObject({ state: 'held', unnamed: expect.any(Number) });
  });

  it('never shows a record arriving under a list that named it with another whose, though its digest is the same', async () => {
    const m = await machine();
    const file = bytesOf(15, 128);
    const record = wholeRecord('task', 't-whose', { title: 'whose' }, { bytes: [fileOf(file)] });
    const list = m.list('task', [record]);
    expect((await m.sendList(list)).status).toBe(200);
    expect((await m.sendRecords(list, [record])).body.records).toMatchObject([{ taken: true, lacks: [sha(file)] }]);
    // The next list names the record under the same digest and another whose, before its file is sent.
    const theirs = whoseDigest({ of: 'session', session: 's-whose', project: null, owners: [org.admin] });
    const relisted = m.list('task', [record]);
    expect((await m.sendList({ ...relisted, entries: [{ ...entryOf(record), whose: theirs }] })).status).toBe(200);
    expect(await m.put(file)).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
    expect(await recordsOf(m)).toEqual([]);
  });

  it('makes whole only a record that gives its file the size its bytes have, before the upload and after', async () => {
    const m = await machine();
    const file = bytesOf(11, 600);
    const right = wholeRecord('task', 't-right', { n: 1 }, { bytes: [fileOf(file)] });
    const wrong = wholeRecord('task', 't-wrong', { n: 2 }, { bytes: [{ ...fileOf(file), size: 601 }] });
    await m.sync('task', [right, wrong]);
    expect((await m.put(file)).status).toBe(200);
    expect(await recordsOf(m)).toEqual([
      { kind: 'task', id: 't-right', state: 'shown', seq: null },
      { kind: 'task', id: 't-wrong', state: 'arriving', seq: null },
    ]);
    // The file is held now: a record that gives it another size still lacks it.
    const later = wholeRecord('task', 't-later', { n: 3 }, { bytes: [{ ...fileOf(file), size: 599 }] });
    const list = m.list('task', [right, wrong, later]);
    expect((await m.sendList(list)).status).toBe(200);
    expect((await m.sendRecords(list, [later])).body.records).toEqual([{ id: 't-later', taken: true, digest: entryOf(later).digest, lacks: [sha(file)] }]);
    expect((await recordsOf(m)).find((r) => r.id === 't-later')).toMatchObject({ state: 'arriving' });
  });
});

/** The transcript's bodies and answers with the fixture's links (12, 13) as the hub gave them. */
const relinked = <T>(value: T, links: Record<number, number>): T =>
  value === undefined
    ? value
    : JSON.parse(JSON.stringify(value), (key, v: unknown) => (key === 'link' && typeof v === 'number' ? (links[v] ?? v) : v)) as T;

async function play(m: StoreMachine, transcript: StoreTranscript, links: Record<number, number>): Promise<void> {
  for (const step of transcript.steps) {
    const body = relinked(step.body, links);
    let got: Called;
    if (step.call === 'list') got = await m.sendList(body);
    else if (step.call === 'records') got = await m.sendRecordsCall(body);
    else got = await m.put(bytesOf(8, 2048), { name: STORE_FIXTURES.file });
    const answer = relinked(step.answer, links) as Record<string, unknown>;
    expect({ step: step.note, status: got.status }).toEqual({ step: step.note, status: step.status });
    if (got.status === 200) expect({ step: step.note, body: got.body }).toEqual({ step: step.note, body: answer });
    else expect({ step: step.note, error: got.body.error }).toEqual({ step: step.note, error: answer.error });
  }
}

describe('the fences', () => {
  const transcript = (name: string) => STORE_TRANSCRIPTS.find((t) => t.name === name)!;

  it('answers a list answered twice as its transcript says', async () => {
    const m = await machine();
    await play(m, transcript('a list answered twice'), { 12: m.link });
  });

  it('answers a record sent for an older list as its transcript says', async () => {
    const m = await machine();
    await play(m, transcript('a record sent for an older list'), { 12: m.link });
  });

  it('answers a call under an older link as its transcript says', async () => {
    const m = await machine();
    const older = m.link;
    await m.reconnect();
    await play(m, transcript('a call under an older link'), { 12: older, 13: m.link });
  });

  it('refuses a list of a link below the highest taken, though the relay check passed first', async () => {
    const m = await machine();
    const older = m.list('task', [wholeRecord('task', 't-old', { title: 'old' })]);
    await hub.storeHold(m.ref, 'link');
    const late = m.sendList(older);
    await hub.storeHeld(m.ref, 'link');
    await m.reconnect();
    const newer = m.list('task', []);
    expect((await m.sendList(newer)).status).toBe(200);
    await hub.storeRelease(m.ref, 'link');
    expect(await late).toMatchObject({ status: 409, body: { error: 'stale-link' } });
    expect((await hub.storeView(m.ref)).lists).toEqual([expect.objectContaining({ kind: 'task', link: m.link, list: newer.list })]);
  });
});

describe('what a list does', () => {
  it('installs and answers a list of 2,500 entries, and answers it again from what is held', async () => {
    const m = await machine();
    const records = Array.from({ length: 2500 }, (_, i) => wholeRecord('task', `t-${String(i).padStart(5, '0')}`, { n: i }));
    const list = m.list('task', records);
    const first = await m.sendList(list);
    expect(first.status).toBe(200);
    expect(first.body.want).toHaveLength(2500);
    expect((await m.sendRecords(list, records.slice(0, 64))).status).toBe(200);
    expect(((await m.sendList(list)).body.want as string[]).length).toBe(2436);
    const next = m.list('task', records);
    expect(((await m.sendList(next)).body.want as string[]).length).toBe(2436);
  });

  it('never takes a list that names a record while its kind is off, and empties the kind for one that says off', async () => {
    const m = await machine();
    const r = wholeRecord('task', 't-on', { title: 'on' });
    await m.sync('task', [r]);
    expect(await m.sendList(m.list('task', [r], { status: OFF }))).toMatchObject({ status: 400, body: { error: 'bad-shape' } });
    expect(await recordsOf(m)).toEqual([{ kind: 'task', id: 't-on', state: 'shown', seq: null }]);
    expect((await m.sendList(m.list('task', [], { status: OFF }))).status).toBe(200);
    expect(await recordsOf(m)).toEqual([]);
  });

  it('refuses a records call whose record names a file twice', async () => {
    const m = await machine();
    const file = bytesOf(9, 10);
    const r = wholeRecord('task', 't-twice', { title: 'twice' }, { bytes: [fileOf(file), fileOf(file)] });
    const list = m.list('task', [wholeRecord('task', 't-twice', { title: 'twice' })]);
    await m.sendList(list);
    expect(await m.sendRecords(list, [r])).toMatchObject({ status: 400, body: { error: 'bad-shape' } });
  });

  it('answers each record by itself: not named, another digest, too large', async () => {
    const m = await machine();
    const r = wholeRecord('task', 't-one', { title: 'one' });
    const list = m.list('task', [r]);
    await m.sendList(list);
    const stranger = wholeRecord('task', 't-stranger', { title: 'not listed' });
    const changed = wholeRecord('task', 't-one', { title: 'changed' });
    const large = wholeRecord('task', 't-one', { text: 'x'.repeat(600_000) });
    const answered = await m.sendRecords(list, [stranger]);
    expect(answered.body.records).toEqual([{ id: 't-stranger', taken: false, why: 'not-listed' }]);
    expect((await m.sendRecords(list, [changed])).body.records).toEqual([{ id: 't-one', taken: false, why: 'other-digest' }]);
    expect((await m.sendRecords(list, [large])).body.records).toEqual([{ id: 't-one', taken: false, why: 'too-large' }]);
    expect((await m.sendRecords(list, [r])).body.records).toEqual([{ id: 't-one', taken: true, digest: expect.any(String), lacks: [] }]);
  });

  it('never shows a number of a sparse stream that a list without it left arriving', async () => {
    const m = await machine();
    const project = 'p-sparse';
    const writer = 'mini/s-1';
    const file = bytesOf(10, 300);
    const one = streamRecord('message', project, writer, 1, { text: 'one' });
    const two = streamRecord('message', project, writer, 2, { text: 'two' }, { bytes: [fileOf(file)] });
    const three = streamRecord('message', project, writer, 3, { text: 'three' });
    await m.sync('message', [one, two, three], new Map(), { form: 'streams' });
    expect(await recordsOf(m)).toEqual([
      { kind: 'message', id: one.envelope.id, state: 'shown', seq: 1 },
      { kind: 'message', id: two.envelope.id, state: 'arriving', seq: 2 },
      { kind: 'message', id: three.envelope.id, state: 'shown', seq: 3 },
    ]);
    // Listed again as exactly 1 and 3: nothing is wanted, and 2 is no longer the copy's.
    const again = m.list('message', [one, three], { form: 'streams' });
    expect((await m.sendList(again)).body.want).toEqual([]);
    expect(await m.put(file)).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
    expect((await recordsOf(m)).map((r) => r.seq)).toEqual([1, 3]);
  });

  it('replaces a stream’s record sent again at its number under another digest, and shows it once whole', async () => {
    const m = await machine();
    const project = 'p-again';
    const writer = 'mini/s-3';
    const one = streamRecord('message', project, writer, 1, { text: 'one' });
    const two = streamRecord('message', project, writer, 2, { text: 'two' });
    await m.sync('message', [one, two], new Map(), { form: 'streams' });
    const file = bytesOf(13, 256);
    const changed = streamRecord('message', project, writer, 2, { text: 'two, again' }, { bytes: [fileOf(file)] });
    const list = m.list('message', [one, changed], { form: 'streams' });
    expect((await m.sendList(list)).status).toBe(200);
    expect((await m.sendRecords(list, [changed])).body.records).toEqual([{ id: changed.envelope.id, taken: true, digest: entryOf(changed).digest, lacks: [sha(file)] }]);
    const digests = async () => (await hub.storeView(m.ref)).records.map((r) => [r.seq, r.state, r.digest]);
    // Shown as it was until the new copy is whole.
    expect(await digests()).toEqual([
      [1, 'shown', entryOf(one).digest],
      [2, 'shown', entryOf(two).digest],
      [2, 'arriving', entryOf(changed).digest],
    ]);
    // The upload is lost, and the next list drops the arriving copy: the number is asked for again, not taken as held.
    const again = m.list('message', [one, changed], { form: 'streams' });
    expect((await m.sendList(again)).body.want).toEqual([{ project, writer, after: 1, held: 1 }]);
    expect(await digests()).toEqual([
      [1, 'shown', entryOf(one).digest],
      [2, 'shown', entryOf(two).digest],
    ]);
    expect((await m.sendRecords(again, [changed])).body.records).toEqual([{ id: changed.envelope.id, taken: true, digest: entryOf(changed).digest, lacks: [sha(file)] }]);
    expect((await m.put(file)).status).toBe(200);
    expect(await digests()).toEqual([
      [1, 'shown', entryOf(one).digest],
      [2, 'shown', entryOf(changed).digest],
    ]);
  });

  it('drops a replaced number that the next sparse list no longer names, and shows nothing for it', async () => {
    const m = await machine();
    const project = 'p-sparse-again';
    const writer = 'mini/s-5';
    const at = (seq: number, body: Record<string, unknown>, more = {}) => streamRecord('message', project, writer, seq, body, more);
    await m.sync('message', [at(1, { n: 1 }), at(2, { n: 2 }), at(3, { n: 3 })], new Map(), { form: 'streams' });
    const file = bytesOf(14, 128);
    const changed = at(2, { n: 2, again: true }, { bytes: [fileOf(file)] });
    const list = m.list('message', [at(1, { n: 1 }), changed, at(3, { n: 3 })], { form: 'streams' });
    expect((await m.sendList(list)).status).toBe(200);
    expect((await m.sendRecords(list, [changed])).body.records).toMatchObject([{ taken: true, lacks: [sha(file)] }]);
    // The machine drops number 2 before the file is sent: the stream is 1 and 3 now, which the hub holds.
    expect((await m.sendList(m.list('message', [at(1, { n: 1 }), at(3, { n: 3 })], { form: 'streams' }))).body.want).toEqual([]);
    expect((await recordsOf(m)).map((r) => [r.seq, r.state])).toEqual([[1, 'shown'], [3, 'shown']]);
    expect(await m.put(file)).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
  });

  it('changes nothing for a stream’s record sent again as it was', async () => {
    const m = await machine();
    const one = streamRecord('message', 'p-same', 'mini/s-4', 1, { text: 'one' });
    await m.sync('message', [one], new Map(), { form: 'streams' });
    const before = (await hub.storeView(m.ref)).records;
    const list = m.list('message', [one], { form: 'streams' });
    expect((await m.sendList(list)).status).toBe(200);
    expect((await m.sendRecords(list, [one])).body.records).toEqual([{ id: one.envelope.id, taken: true, digest: entryOf(one).digest, lacks: [] }]);
    expect((await hub.storeView(m.ref)).records).toEqual(before);
  });

  it('wants a stream from above the highest number held, and all of one held under another whose', async () => {
    const m = await machine();
    const project = 'p-stream';
    const writer = 'mini/s-2';
    const at = (seq: number, more = {}) => streamRecord('message', project, writer, seq, { seq }, more);
    await m.sync('message', [at(1), at(2)], new Map(), { form: 'streams' });
    expect((await m.sendList(m.list('message', [at(1), at(2), at(3)], { form: 'streams' }))).body.want).toEqual([{ project, writer, after: 2, held: 2 }]);
    const theirs = { whose: { of: 'session' as const, session: 's-2', project: null, owners: [org.admin] } };
    expect((await m.sendList(m.list('message', [at(1, theirs), at(2, theirs)], { form: 'streams' }))).body.want).toEqual([{ project, writer, after: null, held: 0 }]);
    expect(await recordsOf(m)).toEqual([]);
  });
});
