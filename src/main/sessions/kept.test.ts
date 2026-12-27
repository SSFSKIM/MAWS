// What is kept of other machines' sessions no window has open (./kept.ts): how much, and what ends it.
import { describe, expect, it } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import type { RemoteLink } from '../machines/remote/link';
import { createKeptSessions, type KeptSessionsDeps } from './kept';

function lab(over: Partial<KeptSessionsDeps> = {}) {
  let link: RemoteLink = new FakeLink();
  const kept = createKeptSessions({ remote: (machine: MachineRef) => (machine === MINI ? link : null), sessions: 3, bytes: 100, ...over });
  return { kept, link: link as FakeLink, relink: () => (link = new FakeLink()) };
}
const held = ({ kept, link }: ReturnType<typeof lab>, ids: string) => [...ids].filter((id) => kept.look(link, id) !== null).join('');

describe('what is kept of a session', () => {
  it('is taken once, the least lately let go of too many giving way, and of too many bytes', () => {
    const l = lab();
    for (const id of 'abcd') l.kept.put(l.link, id, { id }, 10);
    expect(held(l, 'abcd')).toBe('bcd');
    expect(l.kept.take(l.link, 'b')).toEqual({ id: 'b' });
    expect(l.kept.take(l.link, 'b')).toBeNull();
    const bytes = lab({ sessions: 30 });
    for (const id of 'abcdef') bytes.kept.put(bytes.link, id, { id }, 25);
    bytes.kept.put(bytes.link, 'g', {}, 26); // a quarter of all is the most one may weigh
    expect([held(bytes, 'abcdefg'), bytes.kept.size()]).toEqual(['cdef', { sessions: 4, bytes: 100 }]);
  });

  it('goes with the link it came over, with access to it, with another owner, and with its machine’s having it no more', () => {
    const owners = new Map([['a', 'ana'], ['b', 'ana'], ['c', 'ana']]);
    let moved = '';
    const l = lab({ ownerOf: (_machine, session) => owners.get(session), movedFrom: (_machine, session) => session === moved });
    for (const id of 'abc') l.kept.put(l.link, id, { id }, 10);
    owners.delete('a'); // the lists say nothing for now
    owners.set('b', 'ben');
    moved = 'c';
    expect(held(l, 'abc')).toBe('a');
    l.kept.refresh();
    expect(l.kept.size().sessions).toBe(1);
    expect(l.kept.seen(l.link, 'b'), 'a window may still draw it').toBe(true);
    l.relink();
    expect(held(l, 'a')).toBe('');
  });
});
