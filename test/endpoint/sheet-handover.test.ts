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
