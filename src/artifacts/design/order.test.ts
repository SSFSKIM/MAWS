// P3-E1 M1: the manifest's order merged board by board (order.ts), so unrelated re-orders land together and a clash
// names the board.
import { describe, expect, it } from 'vitest';
import { mergeBoardOrder } from './order';

const base = ['a', 'b', 'c', 'd'];

describe('mergeBoardOrder', () => {
  it('places a created board right after its predecessor in the sent order (first when it has none), and keeps a board the sent order leaves out where it is', () => {
    expect(mergeBoardOrder(base, ['a', 'n', 'b', 'c', 'd'], base, ['n'], false).desired).toEqual(['a', 'n', 'b', 'c', 'd']);
    expect(mergeBoardOrder(base, ['n', 'a', 'b', 'c', 'd'], ['b', 'a', 'c', 'd'], ['n'], false).desired).toEqual(['n', 'b', 'a', 'c', 'd']);
    expect(mergeBoardOrder(base, ['b', 'a', 'd'], base, [], false)).toEqual({ desired: ['b', 'a', 'c', 'd'], clashes: [] });
  });

  it('forced, keeps every pair the agent re-ordered and every pair all three orders agree on whatever the owner did (every order of three, four and five boards on each side; design-workbench review, L251)', () => {
    const orders = (ids: string[]): string[][] => (ids.length <= 1 ? [ids] : ids.flatMap((id) => orders(ids.filter((x) => x !== id)).map((rest) => [id, ...rest])));
    // the agent swapped b and c; the owner swapped a with b and c with d: a before c, as all three have it, stays
    const agreed = mergeBoardOrder(base, ['a', 'c', 'b', 'd'], ['b', 'a', 'd', 'c'], [], true).desired;
    expect(agreed.indexOf('a')).toBeLessThan(agreed.indexOf('c'));
    expect(agreed.indexOf('c')).toBeLessThan(agreed.indexOf('b'));
    for (const read of [['a', 'b', 'c'], base, ['a', 'b', 'c', 'd', 'e']]) {
      const all = orders(read);
      const broken: string[] = [];
      for (const sent of all)
        for (const live of all) {
          const { desired } = mergeBoardOrder(read, sent, live, [], true);
          const at = `${sent} / ${live} -> ${desired}`;
          if ([...desired].sort().join() !== [...read].sort().join()) broken.push(`${at}: not the boards read`);
          const now = pairsOf(read, sent, live, desired);
          broken.push(...[...now.lost, ...now.inverted].map((pair) => `${at}: ${pair}`));
        }
      expect(broken.slice(0, 5), `${read.length} boards: ${broken.length} broken`).toEqual([]);
    }
  });

  it('forced, settles the pairs the agent re-ordered before the pairs all three orders agree on, so the first placement’s slip does not take every board into the sent order (L251)', () => {
    // the agent turned b, c and d around; the owner put c and e first, and d before a
    const [read, sent, live] = [['a', 'b', 'c', 'd', 'e'], ['a', 'd', 'c', 'b', 'e'], ['c', 'e', 'd', 'a', 'b']];
    // b, placed right after its sent predecessor c, lands before a (c, b, e, a, d): settling the agent's own pairs (b, c
    // and d, in their places) puts it after a again, so a and e keep the owner's places; counting a before b from the
    // first round settled a too, which then jumped e, until all five took the sent order
    expect(mergeBoardOrder(read, sent, live, [], true)).toEqual({ desired: ['d', 'c', 'e', 'a', 'b'], clashes: [] });
  });

  it('forced, takes the settle that counts both kinds from the first round where it keeps more of the owner’s re-orders (L251)', () => {
    // the agent moved a after d and c after a; the owner moved b and c last. The first placement (d, a, c, e, b) loses the
    // agent's b before a and inverts b before c: settling a and b alone sends a last, past c and e, and settling those
    // then puts c before e; settling a, b and c together keeps the owner's e before c
    expect(mergeBoardOrder(['a', 'b', 'c', 'd', 'e'], ['b', 'd', 'a', 'c', 'e'], ['a', 'd', 'e', 'b', 'c'], [], true).desired).toEqual(['d', 'b', 'a', 'e', 'c']);
  });
});

/**
 * A forced result read pair by pair: the agent's re-orders it lost, and the pairs all three orders agree on it inverted.
 */
function pairsOf(read: string[], sent: string[], live: string[], desired: string[]): { lost: string[]; inverted: string[] } {
  const out = { lost: [] as string[], inverted: [] as string[] };
  for (const [i, x] of read.entries())
    for (const y of read.slice(i + 1)) {
      const [s, b, l, d] = [sent, read, live, desired].map((seq) => seq.indexOf(x) < seq.indexOf(y));
      if (s !== b && d !== s) out.lost.push(`the agent's ${x} ${s ? 'before' : 'after'} ${y} lost`);
      if (s === b && l === b && d !== b) out.inverted.push(`${x} ${b ? 'before' : 'after'} ${y}, as all three have it, inverted`);
    }
  return out;
}
