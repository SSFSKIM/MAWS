// Z1, the record (docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md, acceptance 1): the envelope the hub
// reads, the body it never reads, and the digest of the two together.
import { describe, expect, it } from 'vitest';
import { isStoreEnvelope, isStoreNotice, isStoreNoticeId, recordBytes, recordDigest, STORE_OWNERS_MAX, STORE_RECORD_MAX_FILES, whoseDigest } from '../src/store.ts';
import { STORE_FIXTURES, STORE_OTHER, STORE_OWNER, STORE_PINNED } from '../vectors/store.ts';
import { expectRefused } from './support/store-shapes.ts';

const { task, closed, question } = STORE_FIXTURES;

describe('a record’s envelope', () => {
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
  it('digests the envelope and the body together, as the pinned fixture reads', () => {
    expect(recordDigest(task.envelope, task.body)).toBe(STORE_PINNED.digest);
    expect(recordBytes(task.envelope, task.body)).toBe(STORE_PINNED.bytes);
    expect(whoseDigest({ of: 'machine' })).toBe(STORE_PINNED.machineWhose);
  });
});
