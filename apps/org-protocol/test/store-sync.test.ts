// Z1, the sync (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, acceptance 2 and 6): the list in its
// two forms, the hub's answers, the records call, the refusals, the transcripts both sides replay, and RL1's two nudges.
import { describe, expect, it } from 'vitest';
import { isCapabilities, isNotify, isStoreAsk, isStoreReady, RL1_CAPABILITIES } from '../src/relay.ts';
import { isStoreRecord, PUSH_CAPABILITIES, recordDigest, recordFits, STORE_CALL_MAX_BYTES, STORE_LIST_MAX_ENTRIES, STORE_LIST_MAX_STREAMS, STORE_OWNERS_MAX, STORE_PRIVATE_MAX, STORE_PRIVATE_NOTICES_MAX, STORE_RECORDS_MAX, STORE_WAITS_MAX } from '../src/store.ts';
import { isStoreAnswersAnswer, isStoreAnswersCall, isStorePressesAnswer, isStorePressesCall } from '../src/store-answer.ts';
import {
  isStoreBytesAnswer,
  isStoreList,
  isStoreListAnswer,
  isStoreRecordsAnswer,
  isStoreRecordsCall,
  isStoreRefused,
  isStoreStatus,
  STORE_PATHS,
  STORE_REFUSALS,
  storeBytesPath,
  storeCallFits,
  streamDigest,
} from '../src/store-sync.ts';
import { pressTranscripts, STORE_FIXTURES, STORE_OTHER, STORE_OWNER, STORE_TRANSCRIPTS, type StoreStep } from '../vectors/store.ts';
import { StoreSigner } from '../test-support/store-signer.ts';
import { expectExact, expectRefused } from './support/store-shapes.ts';

const { wholeList, streamList, wholeAnswer, streamAnswer, recordsCall, recordsAnswer, bytesAnswer, status, statusWaits, task, file } = STORE_FIXTURES;
const utf8Length = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

describe('a list', () => {
  it('is held to its exact keys in both forms', () => {
    expectExact(isStoreList, wholeList);
    expectExact(isStoreList, streamList);
    expectExact(isStoreStatus, status);
    expectExact(isStoreListAnswer, wholeAnswer);
    expectExact(isStoreListAnswer, streamAnswer);
  });

  it('refuses a value out of its rule', () => {
    const [first] = wholeList.entries;
    expectRefused(isStoreList, wholeList, {
      'a link of zero': { link: 0 },
      'a list number that is no integer': { list: 1.5 },
      'entries under the streams form': { form: 'streams' },
      'a record named twice': { entries: [first, first] },
      'an entry with a key more': { entries: [{ ...first, seq: 1 }] },
      'an entry whose digest is not hexadecimal': { entries: [{ ...first, digest: 'z'.repeat(64) }] },
      'more entries than a list holds': { entries: Array.from({ length: STORE_LIST_MAX_ENTRIES + 1 }, (_, i) => ({ ...first, id: `t-${i}` })) },
      'a status with a key more': { status: { ...status, kinds: [] } },
      'a private count of zero': { status: { ...status, private: [{ owners: [STORE_OWNER], count: 0, notices: [] }] } },
      'one set of owners counted twice': { status: { ...status, private: [status.private[0], status.private[0]] } },
      'a kind that is off and names a record': { status: { ...status, on: false } },
      'a private notice with a line': { status: { ...status, private: [{ owners: [STORE_OWNER], count: 1, notices: [{ id: 'private-0001', line: 'x' }] }] } },
    });
    const [stream] = streamList.streams;
    expectRefused(isStoreList, streamList, {
      'a stream named twice': { streams: [stream, stream] },
      'a range that ends before it starts': { streams: [{ ...stream, from: 42, to: 41, count: 0 }] },
      'a count above what the range holds': { streams: [{ ...stream, from: 40, to: 41, count: 3 }] },
      'a count of zero': { streams: [{ ...stream, count: 0 }] },
      'a digest that is not hexadecimal': { streams: [{ ...stream, digest: 'numbers' }] },
      'a project longer than a project is': { streams: [{ ...stream, project: 'p'.repeat(65) }] },
      'a writer with a character a name has not': { streams: [{ ...stream, writer: 'mini/세션' }] },
      'a writer that RFC 8785 cannot write': { streams: [{ ...stream, writer: 'mini/\ud800' }] },
      'a kind that is off and names a stream': { status: { ...streamList.status, on: false } },
      'more streams than a list holds': { streams: Array.from({ length: STORE_LIST_MAX_STREAMS + 1 }, (_, i) => ({ ...stream, writer: `mini/s-${i}` })) },
    });
    expectRefused(isStoreListAnswer, streamAnswer, {
      'holding more than lies at or below `after`': { want: [{ ...streamAnswer.want[0], after: 2, held: 3 }] },
      'holding some of a stream it wants whole': { want: [{ ...streamAnswer.want[0], after: null, held: 1 }] },
    });
    expect(isStoreListAnswer({ ...streamAnswer, want: [{ ...streamAnswer.want[0], after: null, held: 0 }] })).toBe(true);
    expect(isStoreList({ ...wholeList, status: { ...status, on: false }, entries: [] }), 'a kind that is off, with nothing named').toBe(true);
  });

  it('digests the numbers a stream keeps, whatever order they are given in', () => {
    expect(streamDigest([30, 33, 38, 41])).toBe(streamList.streams[0].digest);
    expect(streamDigest([41, 30, 38, 33])).toBe(streamDigest([30, 33, 38, 41]));
    expect(streamDigest([30, 33, 38, 41])).toBe('ecdf86a8b04689c375115ba1100f512a8fade2206e9fa98132a5598b78f6e088');
    expect(streamDigest([30, 34, 38, 41])).not.toBe(streamDigest([30, 33, 38, 41]));
  });

  it('fits a call at its largest, its status at its largest too', () => {
    const member = (n: number) => n.toString(16).padStart(32, '0');
    const groups = Array.from({ length: STORE_PRIVATE_MAX }, (_, g) => ({
      owners: Array.from({ length: STORE_OWNERS_MAX }, (_, i) => member(g * STORE_OWNERS_MAX + i)),
      count: Number.MAX_SAFE_INTEGER,
      notices: Array.from({ length: STORE_PRIVATE_NOTICES_MAX }, (_, i) => `${'n'.repeat(120)}-${String(g).padStart(2, '0')}-${String(i).padStart(4, '0')}`),
    }));
    const fullest = { on: true, readOnly: false, set: Number.MAX_SAFE_INTEGER, private: groups };
    expect(isStoreStatus(fullest)).toBe(true);
    expect(isStoreStatus({ ...fullest, private: [...groups, { owners: [member(99_999)], count: 1, notices: [] }] }), 'one owner set more').toBe(false);
    const id = 'x'.repeat(200);
    const entries = Array.from({ length: STORE_LIST_MAX_ENTRIES }, (_, i) => ({ id: `${id.slice(String(i).length)}${i}`, digest: 'a'.repeat(64), whose: 'b'.repeat(64) }));
    const largest = { ...wholeList, status: fullest, entries };
    expect(isStoreList(largest)).toBe(true);
    expect(utf8Length(largest)).toBeLessThan(STORE_CALL_MAX_BYTES);
    const streams = Array.from({ length: STORE_LIST_MAX_STREAMS }, (_, i) => ({ project: 'p'.repeat(64), writer: `${'w'.repeat(150)}/${String(i).padStart(9, '0')}`, whose: 'b'.repeat(64), from: 1, to: Number.MAX_SAFE_INTEGER, count: Number.MAX_SAFE_INTEGER, digest: 'd'.repeat(64) }));
    const widest = { ...streamList, status: fullest, streams };
    expect(isStoreList(widest)).toBe(true);
    expect(utf8Length(widest)).toBeLessThan(STORE_CALL_MAX_BYTES);
    // H5: `waits` at its bound is taken and fits a call by itself, but not beside every other bound at once. No list
    // relies on the guard for that: a machine sends no list past `storeCallFits`, and the hub reads no call past it.
    const waits = Array.from({ length: STORE_WAITS_MAX }, (_, g) => ({ owners: Array.from({ length: STORE_OWNERS_MAX }, (_, i) => member(g * STORE_OWNERS_MAX + i)), count: Number.MAX_SAFE_INTEGER }));
    const counted = { ...fullest, waits };
    expect(isStoreStatus(counted)).toBe(true);
    expect(utf8Length(counted)).toBeLessThan(STORE_CALL_MAX_BYTES / 2);
    expect(storeCallFits({ ...largest, status: counted })).toBe(false);
  });

  it('may say what waits on each owner set, and refuses a count out of its rule (H5, M1)', () => {
    expectExact(isStoreStatus, statusWaits, ['waits']);
    expect(isStoreStatus({ ...status, waits: [] }), 'nothing waits').toBe(true);
    expect(isStoreList({ ...wholeList, status: statusWaits }), 'a list whose status says what waits').toBe(true);
    const sets = (n: number) => Array.from({ length: n }, (_, i) => ({ owners: [i.toString(16).padStart(32, '0')], count: 1 }));
    expect(isStoreStatus({ ...status, waits: sets(STORE_WAITS_MAX) }), 'as many owner sets as a status counts').toBe(true);
    expectRefused(isStoreStatus, status, {
      'a count of zero': { waits: [{ owners: [STORE_OWNER], count: 0 }] },
      'a count that is no integer': { waits: [{ owners: [STORE_OWNER], count: 1.5 }] },
      'one owner set twice': { waits: [{ owners: [STORE_OWNER], count: 1 }, { owners: [STORE_OWNER], count: 2 }] },
      'owners out of order': { waits: [{ owners: [STORE_OTHER, STORE_OWNER], count: 1 }] },
      'no owners': { waits: [{ owners: [], count: 1 }] },
      'an entry with a key more': { waits: [{ owners: [STORE_OWNER], count: 1, notices: [] }] },
      'one owner set more than a status counts': { waits: sets(STORE_WAITS_MAX + 1) },
      'waits that is no list': { waits: { owners: [STORE_OWNER], count: 1 } },
      'a kind that is off and says what waits': { on: false, private: [], waits: [] },
    });
    // A list whose kind is off names nothing, and says nothing of what waits: refused as one that names something is.
    const off = { ...status, on: false, private: [] };
    expect(isStoreList({ ...wholeList, status: off, entries: [] })).toBe(true);
    expect(isStoreList({ ...wholeList, status: { ...off, waits: [{ owners: [STORE_OWNER], count: 1 }] }, entries: [] })).toBe(false);
  });
});

describe('the records call and the bytes', () => {
  it('is held to its exact keys, each record taken or not by itself', () => {
    expectExact(isStoreRecordsCall, recordsCall);
    expectExact(isStoreRecordsAnswer, recordsAnswer);
    expectExact(isStoreBytesAnswer, bytesAnswer);
    expect(isStoreRecordsAnswer({ ...recordsAnswer, records: [{ id: 't-0001', taken: false, why: 'other-digest' }, { id: 't-0002', taken: false, why: 'not-listed' }, { id: 't-0003', taken: false, why: 'too-large' }] })).toBe(true);
    expectRefused(isStoreRecordsAnswer, recordsAnswer, {
      'a record not taken for a reason with no name': { records: [{ id: 't-0001', taken: false, why: 'busy' }] },
      'a record taken with no digest': { records: [{ id: 't-0001', taken: true, lacks: [] }] },
      'a record both taken and refused': { records: [{ id: 't-0001', taken: true, digest: recordDigest(task.envelope, task.body), lacks: [], why: 'too-large' }] },
    });
    // a record too large to take does not fail its call: the hub answers it `too-large` by itself
    const large = { envelope: { ...task.envelope, id: 't-large' }, body: { text: 'x'.repeat(600_000) } };
    expect(isStoreRecord(large) && !recordFits(large) && recordFits(task)).toBe(true);
    expect(isStoreRecordsCall({ ...recordsCall, records: [task, large] })).toBe(true);
    expect(storeCallFits({ ...recordsCall, records: [task, large] })).toBe(true);
    expect(storeCallFits({ ...recordsCall, records: [large, { ...large, envelope: { ...large.envelope, id: 't-larger' } }] })).toBe(false);
    expectRefused(isStoreRecordsCall, recordsCall, {
      'no record': { records: [] },
      'a record of another kind than the call’s': { kind: 'question' },
      'more records than a call holds': { records: Array.from({ length: STORE_RECORDS_MAX + 1 }, (_, i) => ({ envelope: { ...task.envelope, id: `t-${i}` }, body: task.body })) },
      'a record named twice': { records: [task, task] },
    });
  });

  it('names its routes and its refusals', () => {
    expect(STORE_PATHS).toEqual({ list: '/machine/store/list', records: '/machine/store/records', bytes: '/machine/store/bytes/', presses: '/machine/store/presses', answers: '/machine/store/answers' });
    expect(storeBytesPath(file)).toBe(`/machine/store/bytes/${file}`);
    expect(() => storeBytesPath('../list')).toThrow(TypeError);
    expect(STORE_REFUSALS).toEqual({ 'bad-shape': 400, 'not-found': 404, 'stale-link': 409, 'stale-list': 409, 'list-reused': 409, 'not-wanted': 409, 'too-large': 413, 'hash-mismatch': 422 });
    expectExact(isStoreRefused, { error: 'stale-link', message: 'a newer connection of this machine opened meanwhile' }, ['message']);
    expect(isStoreRefused({ error: 'busy' })).toBe(false);
  });
});

describe('the transcripts', () => {
  const guards: Record<StoreStep['call'], { body: (v: unknown) => boolean; answer: (v: unknown) => boolean }> = {
    list: { body: isStoreList, answer: isStoreListAnswer },
    records: { body: isStoreRecordsCall, answer: isStoreRecordsAnswer },
    presses: { body: isStorePressesCall, answer: isStorePressesAnswer },
    answers: { body: isStoreAnswersCall, answer: isStoreAnswersAnswer },
    bytes: { body: () => false, answer: () => false },
    'bytes-put': { body: (v) => v === undefined, answer: isStoreBytesAnswer },
  };

  it('are the five both sides agree on, every body and answer in its shape', async () => {
    const signer = await StoreSigner.make();
    const stored = { press: await signer.native(), recorded: '2026-12-03T09:00:01.000Z' };
    const all = [...STORE_TRANSCRIPTS, ...pressTranscripts(stored, { verdict: 'applied' })];
    expect(all.map((t) => t.name)).toEqual(['a list answered twice', 'a record sent for an older list', 'a call under an older link', 'an answer not confirmed', 'a press handed twice']);
    for (const transcript of all) {
      for (const step of transcript.steps) {
        const where = `${transcript.name}: ${step.note}`;
        expect(guards[step.call].body(step.body), `${where} (body)`).toBe(true);
        if (step.status === 200) {
          expect(guards[step.call].answer(step.answer), `${where} (answer)`).toBe(true);
        } else {
          expect(isStoreRefused(step.answer), `${where} (refusal)`).toBe(true);
          expect(STORE_REFUSALS[(step.answer as { error: keyof typeof STORE_REFUSALS }).error], where).toBe(step.status);
        }
      }
    }
  });

  it('answer a list again from what is lacked then, and refuse what a newer list or link overtook', () => {
    const [twice, older, link] = STORE_TRANSCRIPTS;
    expect(twice.steps.map((step) => step.call)).toEqual(['list', 'list', 'records', 'list', 'list']);
    expect(twice.steps[1].body).toEqual(twice.steps[0].body);
    expect(twice.steps[1].answer).toEqual(twice.steps[0].answer);
    expect(twice.steps[3].body).toEqual(twice.steps[0].body);
    expect(twice.steps[3].answer).not.toEqual(twice.steps[0].answer);
    expect(older.steps[2].answer).toEqual({ error: 'stale-list' });
    expect(link.steps[1].answer).toEqual({ error: 'stale-link' });
  });
});

describe('RL1’s part', () => {
  it('names the capability, and holds the two nudges to their exact keys', () => {
    expect(RL1_CAPABILITIES.store).toBe('store');
    expect(RL1_CAPABILITIES.storeWaits).toBe('store-waits');
    expect(isCapabilities([RL1_CAPABILITIES.store, RL1_CAPABILITIES.storeWaits])).toBe(true);
    expect(isCapabilities([RL1_CAPABILITIES.store, PUSH_CAPABILITIES.storeNotice])).toBe(true);
    expectExact(isStoreReady, { t: 'store-ready' });
    const ask = { t: 'store-ask', link: 12, lists: true, presses: false, sites: ['site.test'] };
    expectExact(isStoreAsk, ask);
    expect(isStoreAsk({ ...ask, sites: [] })).toBe(true);
    expectRefused(isStoreAsk, ask, {
      'a link of zero': { link: 0 },
      'a flag that is no boolean': { presses: 1 },
      'another frame': { t: 'store-ready' },
      'a site that is an origin, not a host': { sites: ['https://site.test'] },
      'a site named twice': { sites: ['site.test', 'site.test'] },
      'more sites than a hub names': { sites: Array.from({ length: 9 }, (_, i) => `site-${i}.test`) },
    });
  });

  it('lets a notify say which cause moved its count, and reads one that says none as before', () => {
    const notify = { t: 'notify', session: 's', project: 'p', kind: 'waiting', pending: 2 };
    expect(isNotify(notify)).toBe(true);
    for (const cause of ['question', 'message', 'request']) expect(isNotify({ ...notify, cause }), cause).toBe(true);
    for (const cause of ['task', '', 3, null]) expect(isNotify({ ...notify, cause }), String(cause)).toBe(false);
  });

  it('keeps a member the list does not name out of a private count', () => {
    expect(isStoreStatus({ ...status, private: [{ owners: [STORE_OWNER], count: 1, notices: [] }, { owners: [STORE_OWNER, STORE_OTHER], count: 3, notices: ['private-0002'] }] })).toBe(true);
  });
});
