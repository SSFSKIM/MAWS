// When a Mac's copy reads as behind (the hosted store's H7, S9), on a surface that has its own link to the machine (H8).
import { describe, expect, it } from 'vitest';
import { copyBehind, unreadSince } from './host';

describe('copyBehind (S9)', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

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
