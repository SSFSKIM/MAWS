// The page's leaving of a signed-in state (leave.ts): the document replaced at the page's start, and a note of two flags
// read once by the next.
import { describe, expect, it } from 'vitest';
import { leaveTo, takeLeft } from './leave';

function tab() {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  const replaced: string[] = [];
  return { kept, storage, location: { replace: (to: string) => void replaced.push(to) }, replaced };
}

describe('leaving a signed-in page', () => {
  it('replaces the document with the page’s start, and the next reads the note once', () => {
    const t = tab();
    leaveTo(() => t.storage, t.location, { pushNote: true, notEnded: false });
    expect(t.replaced).toEqual(['/']);
    expect([...t.kept.values()]).toEqual([JSON.stringify({ pushNote: true, notEnded: false })]);
    expect(takeLeft(() => t.storage)).toEqual({ pushNote: true, notEnded: false });
    expect(takeLeft(() => t.storage)).toBeNull();
  });

  it('leaves anyway where the storage refuses the note, and reads a note it cannot parse as none', () => {
    const t = tab();
    leaveTo(() => ({ setItem: () => { throw new Error('full'); } }), t.location, { pushNote: false, notEnded: true });
    leaveTo(() => { throw new Error('storage refused'); }, t.location, { pushNote: false, notEnded: true });
    expect(t.replaced).toEqual(['/', '/']);
    expect(takeLeft(() => { throw new Error('storage refused'); })).toBeNull();
    t.kept.set('fleet.left', '{not json');
    expect(takeLeft(() => t.storage)).toBeNull();
  });
});
