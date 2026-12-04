// Z4, what a member reads (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, Interfaces): each shape the
// member's routes carry, held to its exact keys and refusing a value out of rule, and the paths the routes are at.
import { describe, expect, it } from 'vitest';
import { STORE_RECORDS_MAX } from '../src/store.ts';
import {
  isStoreFeedFrame,
  isStoreIndex,
  isStoreIndexKind,
  isStoreIndexStream,
  isStoreMachines,
  isStoreMark,
  isStoreMarkCall,
  isStoreMemberRefused,
  isStorePressCall,
  isStorePressSummary,
  isStorePressView,
  isStorePush,
  isStorePushCall,
  isStoreRead,
  isStoreRecordsRead,
  isStoreRecordsReadAnswer,
  isStoreStreamRead,
  STORE_MEMBER_PATHS,
  STORE_MEMBER_REFUSALS,
  STORE_PUSH_KINDS_MAX,
  storeCancelPath,
  storeFilePath,
  storeIndexPath,
  storeMarksPath,
  storePressPath,
  storePressesPath,
  storeRecordsPath,
  storeStreamPath,
  storeUploadPath,
} from '../src/store-member.ts';
import { STORE_FIXTURES, STORE_MACHINE, STORE_MEMBER_FIXTURES } from '../vectors/store.ts';
import { StoreSigner } from '../test-support/store-signer.ts';
import { expectExact, expectRefused } from './support/store-shapes.ts';

const F = STORE_MEMBER_FIXTURES;
const [taskKind, messageKind] = F.index.kinds;
const stream = (messageKind as Extract<typeof messageKind, { form: 'streams' }>).streams[0];

describe('the member’s shapes', () => {
  it('are each held to their exact keys', async () => {
    expectExact(isStoreMachines, F.machines);
    expectExact(isStoreIndex, F.index);
    expectExact(isStoreIndexKind, taskKind);
    expectExact(isStoreIndexKind, messageKind);
    expectExact(isStoreIndexStream, stream);
    expectExact(isStorePressSummary, F.pressSummary);
    expectExact(isStorePressView, F.pressView);
    expectExact(isStoreRead, F.read);
    expectExact(isStoreRecordsRead, F.recordsRead);
    expectExact(isStoreRecordsReadAnswer, F.recordsReadAnswer);
    expectExact(isStoreStreamRead, F.streamRead);
    expectExact(isStoreMarkCall, F.markCall);
    expectExact(isStoreMark, F.mark);
    expectExact(isStorePushCall, F.pushCall);
    expectExact(isStoreFeedFrame, F.feedStore);
    expectExact(isStoreFeedFrame, F.feedPress);
    expectExact(isStorePush, F.pushNotice);
    expectExact(isStorePush, F.pushPrivate);
    expectExact(isStoreMemberRefused, F.memberRefused, ['message', 'refusal', 'detail']);
    expectExact(isStorePressCall, { v: 1, press: await (await StoreSigner.make()).native() });
  });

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
    expectRefused(isStorePush, F.pushNotice, { 'a line past its bound': { line: 'x'.repeat(241) }, 'a private push’s count': { count: 1 } });
    expectRefused(isStorePush, F.pushPrivate, { 'a count of zero': { count: 0 } });
    expectRefused(isStoreMemberRefused, F.memberRefused, { 'an error no route answers': { error: 'stale-link' }, 'a refusal no machine sends': { refusal: 'busy' } });
  });

  it('answer every refusal under its status', () => {
    expect(STORE_MEMBER_REFUSALS).toMatchObject({ 'no-session': 401, 'foreign-site': 403, 'not-found': 404, 'key-used': 409, range: 416, 'press-refused': 422 });
  });
});

describe('the routes', () => {
  it('are each at the path Z4 gives, built for one machine and refused for what names none', () => {
    const m = `/api/store/machines/${STORE_MACHINE}`;
    const sha = STORE_FIXTURES.file;
    expect(STORE_MEMBER_PATHS).toEqual({ challenge: '/api/store/session/challenge', session: '/api/store/session', machines: '/api/store/machines', push: '/api/store/push', socket: '/api/store/socket' });
    expect(storeIndexPath(STORE_MACHINE)).toBe(`${m}/index`);
    expect(storeRecordsPath(STORE_MACHINE)).toBe(`${m}/records`);
    expect(storeStreamPath(STORE_MACHINE, { kind: 'message', project: 'p', writer: 'mini/s 1', after: 0 })).toBe(`${m}/stream?kind=message&project=p&writer=mini%2Fs%201&after=0`);
    expect(storeFilePath(STORE_MACHINE, sha, { kind: 'task', record: 't-0002' })).toBe(`${m}/bytes/${sha}?kind=task&record=t-0002`);
    expect(storeMarksPath(STORE_MACHINE)).toBe(`${m}/marks`);
    expect(storeUploadPath(STORE_MACHINE, sha)).toBe(`${m}/uploads/${sha}`);
    expect(storePressesPath(STORE_MACHINE)).toBe(`${m}/presses`);
    expect(storePressPath(STORE_MACHINE, '00000000-0000-4000-8000-000000000001')).toBe(`${m}/presses/00000000-0000-4000-8000-000000000001`);
    expect(storeCancelPath(STORE_MACHINE, '00000000-0000-4000-8000-000000000001')).toBe(`${m}/presses/00000000-0000-4000-8000-000000000001/cancel`);
    expect(() => storeIndexPath('mini')).toThrow(TypeError);
    expect(() => storeFilePath(STORE_MACHINE, 'x', { kind: 'task', record: 't' })).toThrow(TypeError);
    expect(() => storePressPath(STORE_MACHINE, 'short')).toThrow(TypeError);
  });
});
