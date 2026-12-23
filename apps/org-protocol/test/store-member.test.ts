// Z4, what a member reads (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, Interfaces): each shape the
// member's routes carry refusing a value out of rule, and a stream's digest.
import { describe, expect, it } from 'vitest';
import { recordDigest, STORE_RECORDS_MAX } from '../src/store.ts';
import { streamDigest } from '../src/store-sync.ts';
import { isStoreFeedFrame, isStoreIndex, isStoreIndexKind, isStoreIndexStream, isStoreMachines, isStoreMarkCall, isStoreMemberRefused, isStorePressSummary, isStorePressView, isStorePush, isStorePushCall, isStoreRead, isStoreRecordsRead, isStoreWaiting, shownStreamDigest, STORE_PUSH_KINDS_MAX } from '../src/store-member.ts';
import { STORE_MEMBER_FIXTURES } from '../vectors/store.ts';
import { expectExact, expectRefused } from './support/store-shapes.ts';

const F = STORE_MEMBER_FIXTURES;
const [taskKind, messageKind] = F.index.kinds;
const stream = (messageKind as Extract<typeof messageKind, { form: 'streams' }>).streams[0];

describe('the member’s shapes', () => {
  it('refuse a value out of rule', () => {
    expectRefused(isStoreMachines, F.machines, { 'a machine named twice': { machines: [F.machines.machines[0], F.machines.machines[0]] }, 'a name that is no machine name': { machines: [{ ...F.machines.machines[0], name: 'a b' }] } });
    expectRefused(isStoreIndex, F.index, {
      'a kind listed twice': { kinds: [taskKind, taskKind] },
      'a heard that is no time': { heard: 'yesterday' },
      'a press summarized twice': { presses: [F.pressSummary, F.pressSummary] },
    });
    expectRefused(isStoreIndexKind, taskKind, { 'records under the streams form': { form: 'streams' }, 'a negative private count': { private: -1 }, 'a status with its private counts': { status: { ...taskKind.status, private: [] } } });
    expectRefused(isStoreIndexStream, stream, {
      'a range that ends before it starts': { from: 42, to: 41 },
      'a count above what its range holds': { count: 2 },
      'a mark of zero': { mark: 0 },
      'a digest that is not hexadecimal': { digest: 'numbers' },
    });
    expectRefused(isStorePressSummary, F.pressSummary, { 'a state no press has': { state: 'cancelled' }, 'parts below zero': { parts: -1 } });
    expectRefused(isStorePressView, F.pressViewLines, {
      'lines on an answered press': { fate: { key: F.pressView.fate.key, state: 'answered', at: '2026-12-03T09:00:02.000Z', end: 'cancelled' } },
      'no lines': { lines: [] },
      'a line with no key': { lines: [{ act: 'done' }] },
      'a line key twice': { lines: [F.pressViewLines.lines![0], F.pressViewLines.lines![0]] },
    });
    expectRefused(isStoreRead, F.read, { 'a digest that is not the record’s': { digest: 'f'.repeat(64) }, 'a body that is no object': { body: [] } });
    expectRefused(isStoreRecordsRead, F.recordsRead, {
      'no ids': { ids: [] },
      'an id twice': { ids: ['t-0001', 't-0001'] },
      'more ids than a call reads': { ids: Array.from({ length: STORE_RECORDS_MAX + 1 }, (_, i) => `t-${i}`) },
    });
    expectRefused(isStoreMarkCall, F.markCall, { 'a mark of zero': { seq: 0 }, 'a writer that is no name': { writer: 'a b' } });
    expectRefused(isStorePushCall, F.pushCall, {
      'an endpoint over plain HTTP': { endpoint: 'http://push.test/e' },
      'no kinds': { kinds: [] },
      'a kind twice': { kinds: ['task', 'task'] },
      'more kinds than a subscription reads': { kinds: Array.from({ length: STORE_PUSH_KINDS_MAX + 1 }, (_, i) => `k${i}`) },
      'an auth secret of 15 bytes': { keys: { ...F.pushCall.keys, auth: 'A'.repeat(20) } },
    });
    expectRefused(isStoreFeedFrame, F.feedStore, { 'no kinds': { kinds: [] }, 'another frame': { t: 'grid' } });
    expectRefused(isStorePush, F.pushNotice, { 'a line past its bound': { line: 'x'.repeat(241) }, 'a count of a store before 2026-12-22': { store: 'private', count: 1 } });
    expectRefused(isStorePush, F.pushNotice, { 'a question id with a leading zero': { notice: 'q07' }, 'a question id of zero': { notice: 'q0' }, 'a notice that is neither a key nor a question id': { notice: 'Q7' }, 'a bare q': { notice: 'q' } });
    expectRefused(isStoreMemberRefused, F.memberRefused, { 'an error no route answers': { error: 'stale-link' }, 'a refusal no machine sends': { refusal: 'busy' } });
  });

  it('take a push that names its thread and what waits, and one of before (H5, M1)', () => {
    expectExact(isStorePush, F.pushMessage, ['alias', 'waiting']);
    expectExact(isStoreWaiting, F.waiting);
    expect(isStorePush({ ...F.pushNotice, waiting: 0 }), 'nothing waits').toBe(true);
    expectRefused(isStorePush, F.pushNotice, { 'a negative count': { waiting: -1 }, 'a count that is no integer': { waiting: 1.5 }, 'a count that is no number': { waiting: '5' } });
    expect(isStorePush({ ...F.pushNotice, alias: 'x'.repeat(64) }), 'an alias at its bound').toBe(true);
    expectRefused(isStorePush, F.pushMessage, { 'an empty alias': { alias: '' }, 'an alias past its bound': { alias: 'x'.repeat(65) } });
    expect(isStoreWaiting({ v: 1, waiting: null }), 'a count that cannot be told').toBe(true);
    expect(isStoreWaiting({ v: 1, waiting: 0 })).toBe(true);
    expectRefused(isStoreWaiting, F.waiting, { 'a negative count': { waiting: -1 }, 'another version': { v: 2 } });
  });
});

describe('a stream’s digest in the index', () => {
  it('is the SHA-256 of the [seq, record digest] pairs in rising order, which a record replaced at its number changes', () => {
    const a = 'a'.repeat(64);
    const b = 'b'.repeat(64);
    // Computed outside the package: SHA-256 of `[[30,"b…b"],[41,"a…a"]]`.
    expect(shownStreamDigest([{ seq: 41, digest: a }, { seq: 30, digest: b }])).toBe('0399a8b69eb40805f2c84c91ca89159633d4c33c348e393ce74693908b0dca5f');
    expect(shownStreamDigest([{ seq: 30, digest: b }, { seq: 41, digest: 'c'.repeat(64) }])).toBe('b0b541d5d0be9f63193d1d1fda96d7ca52a735670264da78fac0d5d47064704c');
    expect(shownStreamDigest([{ seq: 30, digest: b }, { seq: 41, digest: a }])).not.toBe(streamDigest([30, 41]));
    // The fixture's index gives its one record's.
    const message = F.streamRead.records[0];
    expect(stream.digest).toBe(shownStreamDigest([{ seq: message.envelope.stream!.seq, digest: recordDigest(message.envelope, message.body) }]));
  });
});
