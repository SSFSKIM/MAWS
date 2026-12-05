// The hub's double (store-hub.ts) held to H0 (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1, "The
// hub's double is held to H0, not to this engine"): it answers every step of H0's transcripts (`STORE_TRANSCRIPTS`,
// `pressTranscripts`) as they are written, each on a double of its own, and every answer it gives in shape passes the
// guard of its call. A step it could not answer as written would be a disagreement between two readings of H0.
import { isStoreAnswersAnswer, isStoreBytesAnswer, isStoreListAnswer, isStorePressesAnswer, isStoreRecordsAnswer, isStoreRefused, recordDigest, storeCallFits, STORE_REFUSALS, streamDigest, whoseDigest, type Press, type StoredPress, type StoreRecord } from 'org-protocol';
import { createHash } from 'node:crypto';
import { StoreSigner } from '../../apps/org-protocol/test-support/store-signer.ts';
import { pressTranscripts, STORE_FIXTURES, STORE_TRANSCRIPTS, type StoreTranscript } from '../../apps/org-protocol/vectors/store.ts';
import { describe, expect, it } from 'vitest';
import { StoreHub, type StoreCall } from './store-hub';

const DAY_MS = 86_400_000;
const GUARDS: Record<StoreCall, (value: unknown) => boolean> = {
  list: isStoreListAnswer,
  records: isStoreRecordsAnswer,
  'bytes-put': isStoreBytesAnswer,
  'bytes-get': () => true,
  bytes: () => true,
  presses: isStorePressesAnswer,
  answers: isStoreAnswersAnswer,
};

/** Replays `transcript` on a fresh double whose present link is the transcript's (the highest link it names). */
async function replay(transcript: StoreTranscript, setUp: (hub: StoreHub) => void = () => {}): Promise<void> {
  const hub = new StoreHub();
  const links = transcript.steps.flatMap((step) => (typeof (step.body as { link?: unknown } | undefined)?.link === 'number' ? [(step.body as { link: number }).link] : []));
  const present = Math.max(1, ...links);
  while (hub.link < present) hub.connect();
  setUp(hub);
  for (const [i, step] of transcript.steps.entries()) {
    // the one step whose note moves the hub's clock: the press let go a week and more after it was answered
    if (/a week and more later/.test(step.note)) hub.advance(8 * DAY_MS);
    const bytes = step.call === 'bytes-put' ? { sha256: STORE_FIXTURES.file, data: new Uint8Array([1, 2, 3]) } : undefined;
    const { status, answer } = await hub.step(step.call, step.body, bytes);
    const where = `${transcript.name}, step ${i + 1} (${step.note})`;
    expect(status, where).toBe(step.status);
    expect(answer, where).toEqual(step.answer);
    if (status === 200) expect(GUARDS[step.call](answer), where).toBe(true);
    else expect(isStoreRefused(answer) && STORE_REFUSALS[answer.error] === status, where).toBe(true);
  }
}

describe('the hub’s double replays H0’s transcripts as written', () => {
  for (const transcript of STORE_TRANSCRIPTS) {
    it(transcript.name, async () => {
      await replay(transcript);
    });
  }

  it('and the two that hand a press, around one the owner’s Mac signed', async () => {
    const signer = await StoreSigner.make();
    const stored: StoredPress = { press: await signer.native(), recorded: '2026-12-03T09:00:01.000Z' };
    for (const transcript of pressTranscripts(stored, { verdict: 'applied', task: 't-0001', revision: 4 })) {
      await replay(transcript, (hub) => hub.record(stored));
    }
  });
});

describe('the double’s own fences, beyond the transcripts', () => {
  it('takes a file only at the length its record names, from a body whose length is known', async () => {
    const hub = new StoreHub();
    hub.connect();
    const { closed } = STORE_FIXTURES;
    const list = { ...STORE_FIXTURES.wholeList, link: 1, entries: [{ id: closed.envelope.id, digest: recordDigest(closed.envelope, closed.body), whose: STORE_FIXTURES.wholeList.entries[1].whose }] };
    expect((await hub.step('list', list)).status).toBe(200);
    expect((await hub.step('records', { ...STORE_FIXTURES.recordsCall, link: 1, records: [closed] })).status).toBe(200);
    // the record names 2,048 bytes: three are refused as out of shape, and a stream (chunked) is too
    expect(await hub.step('bytes-put', null, { sha256: STORE_FIXTURES.file, data: new Uint8Array([1, 2, 3]) })).toEqual({ status: 400, answer: { error: 'bad-shape' } });
    const chunked = await hub.fetch(`https://hub.test/machine/store/bytes/${STORE_FIXTURES.file}`, { method: 'PUT', body: new Blob([new Uint8Array(2048)]).stream(), duplex: 'half' } as RequestInit);
    expect(chunked.status).toBe(400);
    // the right length with bytes that are not its name's
    expect(await hub.step('bytes-put', null, { sha256: STORE_FIXTURES.file, data: new Uint8Array(2048) })).toEqual({ status: 422, answer: { error: 'hash-mismatch' } });
  });

  it('takes a press key once: a second press under it is not kept', async () => {
    const signer = await StoreSigner.make();
    const first: StoredPress = { press: await signer.native(), recorded: '2026-12-03T09:00:01.000Z' };
    const second: StoredPress = { press: await signer.native({ record: 't-0002' }), recorded: '2026-12-03T09:00:02.000Z' };
    const hub = new StoreHub();
    expect(hub.record(first)).toBe(true);
    expect(hub.record(second)).toBe(false);
    hub.connect();
    const { answer } = await hub.step('presses', { v: 1, after: null });
    expect(answer).toEqual({ v: 1, presses: [first], more: false });
  });

  it('keeps a stream’s record once by its number: the same record again is confirmed, another at that number replaces it', async () => {
    const hub = new StoreHub();
    hub.connect();
    const whose = { of: 'machine' } as const;
    const at = (id: string, text: string): StoreRecord => ({ envelope: { v: 1, kind: 'message', id, stream: { project: 'p1', writer: 'w1', seq: 1 }, whose, lapses: null, bytes: [] }, body: { text } });
    const list = { v: 1, link: 1, list: 1, kind: 'message', status: { on: true, readOnly: false, set: null, private: [] }, form: 'streams', streams: [{ project: 'p1', writer: 'w1', whose: whoseDigest(whose), from: 1, to: 1, count: 1, digest: streamDigest([1]) }] };
    expect((await hub.step('list', list)).status).toBe(200);
    const first = at('p1/w1/1', 'the first');
    const again = at('p1/w1/one', 'the same number again');
    expect((await hub.step('records', { v: 1, link: 1, list: 1, kind: 'message', records: [first] })).status).toBe(200);
    const same = await hub.step('records', { v: 1, link: 1, list: 1, kind: 'message', records: [first] });
    expect(same.answer).toMatchObject({ records: [{ id: 'p1/w1/1', taken: true, digest: recordDigest(first.envelope, first.body), lacks: [] }] });
    const other = await hub.step('records', { v: 1, link: 1, list: 1, kind: 'message', records: [again] });
    expect(other.answer).toMatchObject({ records: [{ id: 'p1/w1/one', taken: true, digest: recordDigest(again.envelope, again.body), lacks: [] }] });
    expect(hub.records('message').map((r) => [r.id, r.digest])).toEqual([['p1/w1/one', recordDigest(again.envelope, again.body)]]);
  });

  it('shows the held stream record until the one taken in its place is whole, as H1’s hub does', async () => {
    const hub = new StoreHub();
    hub.connect();
    const whose = { of: 'machine' } as const;
    const data = new Uint8Array([7, 7, 7]);
    const sha = createHash('sha256').update(data).digest('hex');
    const at = (bytes: StoreRecord['envelope']['bytes'], text: string): StoreRecord => ({ envelope: { v: 1, kind: 'message', id: 'p1/w1/1', stream: { project: 'p1', writer: 'w1', seq: 1 }, whose, lapses: null, bytes }, body: { text } });
    const list = { v: 1, link: 1, list: 1, kind: 'message', status: { on: true, readOnly: false, set: null, private: [] }, form: 'streams', streams: [{ project: 'p1', writer: 'w1', whose: whoseDigest(whose), from: 1, to: 1, count: 1, digest: streamDigest([1]) }] };
    expect((await hub.step('list', list)).status).toBe(200);
    const first = at([], 'the first');
    const next = at([{ sha256: sha, size: 3, type: 'image/png' }], 'the next, with a picture');
    await hub.step('records', { v: 1, link: 1, list: 1, kind: 'message', records: [first] });
    const taken = await hub.step('records', { v: 1, link: 1, list: 1, kind: 'message', records: [next] });
    expect(taken.answer).toMatchObject({ records: [{ taken: true, digest: recordDigest(next.envelope, next.body), lacks: [sha] }] });
    expect(hub.records('message').map((r) => r.digest)).toEqual([recordDigest(first.envelope, first.body)]);
    expect((await hub.step('bytes-put', null, { sha256: sha, data })).status).toBe(200);
    expect(hub.records('message').map((r) => [r.digest, r.whole])).toEqual([[recordDigest(next.envelope, next.body), true]]);
  });

  it('hands as many presses as fit a call in bytes as well as in count', async () => {
    const hub = new StoreHub();
    hub.connect();
    const stored = (i: number): StoredPress => ({ press: { key: `press-key-000${i}`, pad: 'x'.repeat(400_000) } as unknown as Press, recorded: `2026-12-03T09:00:0${i}.000Z` });
    for (const i of [1, 2, 3]) hub.record(stored(i));
    const { answer } = await hub.step('presses', { v: 1, after: null });
    expect(answer).toMatchObject({ more: true });
    expect((answer as { presses: unknown[] }).presses).toHaveLength(2);
    expect(storeCallFits(answer)).toBe(true);
  });
});
