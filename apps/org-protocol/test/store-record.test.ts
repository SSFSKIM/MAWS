// Z1, the record (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, acceptance 1): the envelope the hub
// reads, the body it never reads, and the digest of the two together.
import { describe, expect, it } from 'vitest';
import {
  isStoreBody,
  isStoreEnvelope,
  isStoreId,
  isStoreKey,
  isStoreKind,
  isStoreNotice,
  isStoreNoticeId,
  isStoreRecord,
  isStoreStub,
  PUSH_CAPABILITIES,
  recordBytes,
  recordDigest,
  STORE_CALL_MAX_BYTES,
  STORE_KINDS,
  STORE_OWNERS_MAX,
  STORE_RECORD_MAX_BYTES,
  STORE_RECORD_MAX_FILES,
  whoseDigest,
  type StoreEnvelope,
} from '../src/store.ts';
import { STORE_FIXTURES, STORE_OTHER, STORE_OWNER, STORE_PINNED } from '../vectors/store.ts';
import { expectExact, expectRefused } from './support/store-shapes.ts';

const { task, closed, question, message, stub } = STORE_FIXTURES;

describe('a record’s envelope', () => {
  it('is held to its exact keys, the notice and the stream alone optional', () => {
    expectExact(isStoreEnvelope, task.envelope, ['notice']);
    expectExact(isStoreEnvelope, closed.envelope);
    expectExact(isStoreEnvelope, question.envelope, ['notice']);
    expectExact(isStoreEnvelope, message.envelope, ['stream']);
  });

  it('refuses a value out of its rule', () => {
    const file = closed.envelope.bytes[0];
    expectRefused(isStoreEnvelope, closed.envelope, {
      'another version': { v: 2 },
      'a kind out of the grammar': { kind: 'Task' },
      'an empty id': { id: '' },
      'an id with a space': { id: 't 1' },
      'a lapse that is no time': { lapses: '2026-12-31' },
      'a file named twice': { bytes: [file, file] },
      'a file with a hash that is not 64 hexadecimal digits': { bytes: [{ ...file, sha256: 'C'.repeat(64) }] },
      'a file with no type': { bytes: [{ ...file, type: '' }] },
      'a file with a key more': { bytes: [{ ...file, name: 'shot.png' }] },
      'a file larger than a file may be': { bytes: [{ ...file, size: 64 * 1024 * 1024 + 1 }] },
      'more files than a record names': { bytes: Array.from({ length: STORE_RECORD_MAX_FILES + 1 }, (_, i) => ({ ...file, sha256: i.toString(16).padStart(64, '0') })) },
      'whose with a key more': { whose: { of: 'machine', owners: [STORE_OWNER] } },
      'a session with no owner': { whose: { of: 'session', session: 's', project: null, owners: [] } },
      'more owners than a session has': { whose: { of: 'session', session: 's', project: null, owners: Array.from({ length: STORE_OWNERS_MAX + 1 }, (_, i) => i.toString(16).padStart(32, '0')) } },
      'owners out of order': { whose: { of: 'session', session: 's', project: null, owners: [STORE_OTHER, STORE_OWNER] } },
      'a notice with no line': { notice: { id: 'notice-0001' } },
      'a notice whose line is too long': { notice: { id: 'notice-0001', line: 'x'.repeat(241) } },
      'a stream with a seq of zero': { stream: { project: 'p', writer: 'mini/s', seq: 0 } },
    });
    expect(isStoreEnvelope({ ...question.envelope, whose: { of: 'session', session: 's', project: null, owners: [STORE_OWNER, STORE_OTHER] } })).toBe(true);
  });

  it('names its kind, id and keys by one grammar each', () => {
    for (const kind of [...Object.values(STORE_KINDS), 'prompt', 'thread-2']) expect(isStoreKind(kind), kind).toBe(true);
    for (const kind of ['', 'Task', '2nd', 'a_b', 'x'.repeat(33), 7]) expect(isStoreKind(kind), String(kind)).toBe(false);
    for (const id of ['t-0001', message.envelope.id, 'x'.repeat(200)]) expect(isStoreId(id), id).toBe(true);
    for (const id of ['', '-t', 'a b', 'x'.repeat(201), 3]) expect(isStoreId(id), String(id)).toBe(false);
    for (const key of ['00000000-0000-4000-8000-000000000001', 'page:1.2-x.y', 'x'.repeat(128)]) expect(isStoreKey(key), key).toBe(true);
    for (const key of ['short', 'has space1', 'x'.repeat(129), null]) expect(isStoreKey(key), String(key)).toBe(false);
    expect(isStoreNotice({ id: 'notice-0001', line: 'A title' })).toBe(true);
  });

  it('takes a notice that names who it is from, and one that does not (H5, M1)', () => {
    const notice = { id: 'bold-italic', line: 'Can I push to main?' };
    expectExact(isStoreNotice, { ...notice, alias: 'release-train' }, ['alias']);
    expect(isStoreNotice({ ...notice, alias: 'x'.repeat(64) }), 'an alias at its bound').toBe(true);
    expectRefused(isStoreNotice, notice, { 'an empty alias': { alias: '' }, 'an alias past its bound': { alias: 'x'.repeat(65) }, 'an alias that is no string': { alias: 7 } });
    expect(isStoreEnvelope({ ...message.envelope, notice: { ...notice, alias: 'release-train' } })).toBe(true);
    expect(isStoreEnvelope({ ...message.envelope, notice: { ...notice, alias: 'half \ud800 a pair' } }), 'an alias RFC 8785 cannot write').toBe(false);
  });

  it('takes a notice’s id that is a key or a sheet’s question id, and nothing else (H4, M1)', () => {
    // A question's id is sminos's grammar: `q`, then a number with no leading zero, at most nine digits.
    for (const id of ['q7', 'q1', 'q999999999']) {
      expect(isStoreNoticeId(id), id).toBe(true);
      expect(isStoreNotice({ id, line: 'Which branch ships?' }), id).toBe(true);
    }
    for (const id of ['q0', 'q07', 'Q7', 'q', 'q 7', 'q7 ', 7, null]) {
      expect(isStoreNoticeId(id), String(id)).toBe(false);
      expect(isStoreNotice({ id, line: 'Which branch ships?' }), String(id)).toBe(false);
    }
    // Every key is taken as before: `q1234567890` is one by its length, and is no question id.
    for (const id of ['00000000-0000-4000-8000-000000000001', 'page:1.2-x.y', 'notice-0001', 'q1234567890', 'x'.repeat(128)]) expect(isStoreNoticeId(id), id).toBe(true);
    for (const id of ['short', 'has space1', 'x'.repeat(129)]) expect(isStoreNoticeId(id), id).toBe(false);
  });
});

describe('a record’s body and its digest', () => {
  it('takes any plain JSON object as a body, and nothing else', () => {
    for (const body of [{}, task.body, { nested: { list: [1, 'two', null, true] } }]) expect(isStoreBody(body)).toBe(true);
    for (const body of [null, [], 'text', { at: undefined, f: () => 1 }, { n: Number.NaN }, { text: '\ud800' }, new (class Thing {})()]) expect(isStoreBody(body)).toBe(false);
    expect(isStoreRecord(task)).toBe(true);
    expect(isStoreRecord({ ...task, extra: 1 })).toBe(false);
    expect(isStoreRecord({ envelope: task.envelope })).toBe(false);
  });

  it('digests the envelope and the body together, as the pinned fixture reads', () => {
    expect(recordDigest(task.envelope, task.body)).toBe(STORE_PINNED.digest);
    expect(recordBytes(task.envelope, task.body)).toBe(STORE_PINNED.bytes);
    expect(whoseDigest({ of: 'machine' })).toBe(STORE_PINNED.machineWhose);
  });

  it('changes with whose it is while the body stays', () => {
    const before = recordDigest(question.envelope, question.body);
    const wider: StoreEnvelope = { ...question.envelope, whose: { of: 'session', session: STORE_FIXTURES.session, project: STORE_FIXTURES.project, owners: [STORE_OWNER, STORE_OTHER] } };
    expect(recordDigest(wider, question.body)).not.toBe(before);
    expect(whoseDigest(wider.whose)).not.toBe(whoseDigest(question.envelope.whose));
    expect(recordDigest(question.envelope, { ...question.body, generation: 2 })).not.toBe(before);
    // the order a writer listed the keys in is not part of it
    expect(recordDigest({ ...question.envelope }, Object.fromEntries(Object.entries(question.body).reverse()))).toBe(before);
  });

  it('counts a record in UTF-8 bytes, and a stub is a body of three keys', () => {
    expect(recordBytes(task.envelope, { text: '한' })).toBe(recordBytes(task.envelope, { text: 'a' }) + 2);
    expect(STORE_RECORD_MAX_BYTES * 2).toBe(STORE_CALL_MAX_BYTES);
    expectExact(isStoreStub, stub);
    expectRefused(isStoreStub, stub, { 'another reason': { stub: 'gone' }, 'no title': { title: '' } });
    expect(PUSH_CAPABILITIES.storeNotice).toBe('store-notice');
  });
});
