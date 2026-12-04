// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4's fix rounds; the
// dispatcher's ruling, H15, N28): what a sheet's publication names of other sessions, as a caller is told it. A step
// stand-in admits the sessions the caller views; nothing else is read.
import { describe, expect, it } from 'vitest';
import { outcomeAsSeen, successorsAsSeen } from '../../src/endpoint/sheet-handover';
import type { SheetStanding } from '../../src/endpoint/sheet-standing';

const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const [X, Y, Z] = [session(0xc8d1), session(0xc8d2), session(0xc8d3)];
const AT = '2026-11-23T10:00:00.000Z';
/** A step that holds `view` on `viewed` alone. */
const viewing =
  (...viewed: string[]): SheetStanding =>
  (asked) =>
    viewed.includes(asked) ? { is: 'holds', lane: 'A', keeper: asked, keeperGen: 0 } : { is: 'lost' };

describe('a successor as a caller is told it', () => {
  it('names a summary’s successor and an outcome’s to a caller who views it, and to any other says moved and keeps the disposition', () => {
    const told = { sessions: [{ session: X, movedTo: Y }], items: [{ part: 'pending', outcome: { key: 'k', notDelivered: { at: AT, successor: Y } } }] };
    expect(successorsAsSeen(viewing(X, Y), told)).toEqual(told);
    expect(successorsAsSeen(viewing(X), told)).toEqual({ sessions: [{ session: X, moved: true }], items: [{ part: 'pending', outcome: { key: 'k', notDelivered: { at: AT } } }] });
  });
});

// M4's fix round 2: a put's outcome is a door's loose result, which may name a keeper or a pair
describe('a put’s outcome as its caller is told it', () => {
  it('leaves out every session it names that the caller does not view, a keeper and a pair among them, and keeps the rest', () => {
    const outcome = { state: 'done', result: { ok: true, results: [{ key: 'desk-0000c8d1', state: 'queued', keeper: Z, keeperGen: 2, session: X }] } };
    expect(outcomeAsSeen(viewing(X, Z), outcome)).toEqual(outcome);
    expect(outcomeAsSeen(viewing(X), outcome)).toEqual({ state: 'done', result: { ok: true, results: [{ key: 'desk-0000c8d1', state: 'queued', keeperGen: 2, session: X }] } });
    expect(JSON.stringify(outcomeAsSeen(viewing(), outcome))).not.toMatch(/5eed0000/);
  });
});

// The C6 recomposition (A-F3): a surface mints its own inbox keys, and the key grammar admits a bare UUID, which is shaped
// like a session id. A field that holds a key is never a session's, so it is kept
describe('a put’s outcome whose keys are bare UUIDs', () => {
  it('keeps every field that holds a key, and still leaves out a session the caller does not view', () => {
    const [k1, k2, k3, k4] = ['0b5e6a1c-7d2f-4e3a-9c8b-1a2b3c4d5e61', '0b5e6a1c-7d2f-4e3a-9c8b-1a2b3c4d5e62', '0b5e6a1c-7d2f-4e3a-9c8b-1a2b3c4d5e63', '0b5e6a1c-7d2f-4e3a-9c8b-1a2b3c4d5e64'];
    const results = [
      { key: k1, state: 'queued' },
      { key: k2, state: 'too-late', kind: 'retract', at: AT, target: k1 },
      { key: k3, state: 'retracted', kind: 'unseen', at: AT, by: k4, batch: k4 },
    ];
    const outcome = { state: 'done', result: { ok: true, results } };
    expect(outcomeAsSeen(viewing(X), outcome)).toEqual(outcome);
    const naming = { state: 'done', result: { ok: true, results: [{ key: k1, state: 'queued', keeper: Z }] } };
    expect(outcomeAsSeen(viewing(X), naming)).toEqual({ state: 'done', result: { ok: true, results: [{ key: k1, state: 'queued' }] } });
  });
});
