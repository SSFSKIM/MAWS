// Z7's neutral types (the hosted store's H7, M1): a press's standing narrows by its state, and an answered one by what
// answered it, so a card can draw each case apart.
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { PressEnd, PressRefusal } from 'org-protocol';
import { COPY_BEHIND_MS, copyBehind, unreadSince, type PressStanding } from './host';

/** What a card would draw of a standing: every case named, and the compiler holds that none is left over. */
function drawn(standing: PressStanding): string {
  switch (standing.state) {
    case 'unknown':
    case 'lost':
    case 'waiting':
    case 'handed':
      return standing.state;
    case 'answered':
      if ('end' in standing) {
        expectTypeOf(standing.end).toEqualTypeOf<PressEnd>();
        return `end ${standing.end}`;
      }
      if ('refusal' in standing) {
        expectTypeOf(standing.refusal).toEqualTypeOf<PressRefusal>();
        return `refusal ${standing.refusal}`;
      }
      expectTypeOf(standing.receipt).toEqualTypeOf<Record<string, unknown>>();
      expectTypeOf(standing.verdicts).toEqualTypeOf<Record<string, Record<string, unknown>>>();
      return `receipt ${Object.keys(standing.verdicts).length}`;
    default: {
      const none: never = standing;
      return none;
    }
  }
}

describe('PressStanding', () => {
  it('narrows by state, and an answer by the hub, a machine or a door', () => {
    const at = '2026-12-05T10:00:00.000Z';
    const standings: PressStanding[] = [
      { state: 'unknown' },
      { state: 'lost' },
      { state: 'waiting' },
      { state: 'handed' },
      { key: 'p1', state: 'answered', at, end: 'cancelled' },
      { key: 'p1', state: 'answered', at, refusal: 'read-only' },
      { key: 'p1', state: 'answered', at, receipt: { ok: true }, verdicts: { l1: { verdict: 'applied' } } },
    ];
    expect(standings.map(drawn)).toEqual(['unknown', 'lost', 'waiting', 'handed', 'end cancelled', 'refusal read-only', 'receipt 1']);
  });
});

describe('copyBehind (S9)', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('is ten minutes, the bound Fleet Web’s shell already draws by', () => {
    expect(COPY_BEHIND_MS).toBe(10 * 60_000);
  });

  it('holds a copy behind once its machine has made no store call for more than the bound, and not at it', () => {
    expect(copyBehind({ heard: ago(COPY_BEHIND_MS) }, now)).toBe(false);
    expect(copyBehind({ heard: ago(COPY_BEHIND_MS + 1) }, now)).toBe(true);
    expect(copyBehind({ heard: ago(60 * 60_000) }, now)).toBe(true);
    expect(copyBehind({ heard: null }, now)).toBe(true); // never heard from
  });

  it('reads the machine’s last call and never the copy’s own time: a list an hour old from a Mac heard a minute ago is not behind', () => {
    const copy = { listed: ago(60 * 60_000), heard: ago(60_000) };
    expect(copyBehind(copy, now)).toBe(false);
  });

  it('goes by the surface’s own link to the machine where it has one, whatever the last call says (H8)', () => {
    expect(copyBehind({ heard: ago(60 * 60_000), reachable: true }, now), 'awake, with nothing to say for an hour').toBe(false);
    expect(copyBehind({ heard: ago(1_000), reachable: { since: ago(60_000) } }, now)).toBe(true);
    expect(copyBehind({ heard: ago(1_000), reachable: { since: null } }, now)).toBe(true);
  });

  it('holds a copy behind while its machine cannot read the records itself, however well it is reached, as of when it last could', () => {
    const [listed, since] = [ago(60 * 60_000), ago(5 * 60_000)];
    expect(copyBehind({ heard: ago(1_000), reachable: true, unread: { since } }, now)).toBe(true);
    expect(copyBehind({ heard: ago(1_000), unread: { since: null } }, now)).toBe(true);
    expect(unreadSince({ listed, unread: { since } })).toBe(since);
    expect(unreadSince({ listed: since, unread: { since: listed } }), 'a list later than it was last heard to read').toBe(since);
    expect(unreadSince({ listed, unread: { since: null } }), 'not known').toBe(listed);
  });
});
