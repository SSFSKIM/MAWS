// A session moved, in the endpoint's policy cache (docs/doperpowers/plans/2026-12-27-session-transfer.md): the entry
// follows the moves its own machines signed, whatever order the log is told in, live or read back; nothing else moves it.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PolicyCache, type MoveTold, type Snapshot } from '../../../src/endpoint/rl10/policy-cache';

const [A, B, C, X] = ['a4Hc2Wv9Kp0Lm8Tr1Xy7Za', 'b1Hc2Wv9Kp0Lm8Tr1Xy7Zb', 'c3Hc2Wv9Kp0Lm8Tr1Xy7Zc', 'x3Hc2Wv9Kp0Lm8Tr1Xy7Zx'];
const S = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'rl10-move-'));
  fs.chmodSync(dir, 0o700);
  dirs.push(dir);
  return dir;
};

const at = (n: number) => new Date(Date.UTC(2026, 11, 27, 12, 0, n)).toISOString();
const snap = (machine: string, n: number, policyRev = 1, audience: string[] | null = ['m']): Snapshot => ({ session: S, machine, audience, policyRev, created: at(n), owners: ['m'] });
const move = (from: string, to: string, home: number): MoveTold => ({ from, to, home });
type Told = Snapshot | MoveTold;
const tell = (cache: PolicyCache, told: Told, rebuild: boolean) => ('from' in told ? cache.move(S, told, rebuild) : cache.take(told, rebuild));

function* orders<T>(items: T[]): Generator<T[]> {
  if (items.length < 2) return yield items;
  for (let i = 0; i < items.length; i++) for (const rest of orders([...items.slice(0, i), ...items.slice(i + 1)])) yield [items[i], ...rest];
}

describe('a moved session', () => {
  it("is taken from the machine its own moved to, and from no other; its audience holds until that machine's own snapshot is newer", () => {
    const cache = new PolicyCache(null, () => {});
    cache.take(snap(A, 1, 3));
    expect(cache.take(snap(B, 2, 9, null))).toBe(false);
    expect(cache.move(S, move(X, X, 1))).toBe(false);
    expect(cache.move(S, move(X, B, 1))).toBe(false);
    expect(cache.get(S)).toMatchObject({ machine: A, audience: ['m'], policyRev: 3 });
    const fresh = new PolicyCache(null, () => {});
    fresh.take(snap(A, 1, 3));
    expect(fresh.move(S, move(A, B, 1))).toBe(true);
    expect(fresh.get(S)).toMatchObject({ machine: B, audience: ['m'], policyRev: 3 });
    expect(fresh.take(snap(B, 5, 2, null))).toBe(false);
    expect(fresh.take(snap(B, 6, 4, ['m', 'n']))).toBe(true);
    expect(fresh.get(S)).toMatchObject({ machine: B, audience: ['m', 'n'], policyRev: 4 });
    // Sent again, nothing.
    expect(fresh.move(S, move(A, B, 1))).toBe(false);
  });

  it('comes to one answer in every order the log can be told in, live and read back: there, back, and on to a third machine', () => {
    const log: Told[] = [snap(A, 1), move(A, B, 1), snap(B, 3), move(B, A, 2), move(A, C, 3), snap(C, 6, 2, ['m', 'n'])];
    let n = 0;
    for (const order of orders(log)) {
      for (const rebuild of [true, false]) {
        const cache = new PolicyCache(null, () => {});
        for (const told of order) tell(cache, told, rebuild);
        expect(cache.get(S), `${rebuild ? 'read back' : 'live'}: ${order.map((t) => ('from' in t ? `move ${t.home}` : t.machine[0])).join(', ')}`).toEqual({ machine: C, audience: ['m', 'n'], policyRev: 2, created: at(6), owners: ['m'] });
        n++;
      }
    }
    expect(n).toBe(2 * 720);
  });

  it('read back with snapshots of a machine no move joins, stays unbound in every order; a forged move joins nothing', () => {
    const log: Told[] = [snap(A, 1), move(A, B, 1), snap(B, 3), snap(X, 4, 9, null), move(C, X, 2)];
    for (const order of orders(log)) {
      const cache = new PolicyCache(null, () => {});
      for (const told of order) tell(cache, told, true);
      expect(cache.get(S)).toBeNull();
    }
  });

  it('read back with one move of a chain missing, is unbound in every order until it comes; first met where it moved to, takes no word of the machine before', () => {
    for (const order of orders<Told>([snap(C, 6), snap(A, 1), move(A, C, 3), move(A, B, 1)])) {
      const cache = new PolicyCache(null, () => {});
      for (const told of order) tell(cache, told, true);
      expect(cache.get(S)).toBeNull();
      cache.move(S, move(B, A, 2), true);
      expect(cache.get(S)?.machine).toBe(C);
    }
    for (const rebuild of [true, false]) {
      const cache = new PolicyCache(null, () => {});
      cache.take(snap(B, 2, 2));
      for (const told of [move(X, B, 1), snap(X, 9, 9, null)]) tell(cache, told, rebuild);
      expect(cache.get(S)).toMatchObject({ machine: B, policyRev: 2, audience: ['m'] });
    }
  });

  it('is kept across a restart with what is still to be joined', () => {
    const dir = scratch();
    const first = new PolicyCache(() => dir, () => {});
    first.take(snap(A, 1));
    first.move(S, move(B, C, 2));
    first.take(snap(C, 5, 2));
    expect(first.get(S)?.machine).toBe(A);
    const again = new PolicyCache(() => dir, () => {});
    expect(again.get(S)?.machine).toBe(A);
    expect(again.move(S, move(A, B, 1))).toBe(true);
    expect(again.get(S)).toMatchObject({ machine: C, policyRev: 2 });
  });
});

describe('what a build before moves kept', () => {
  const written = (sessions: Record<string, unknown>, done: string[]) => {
    const dir = scratch();
    fs.writeFileSync(join(dir, 'cache.json'), JSON.stringify({ v: 1, done, sessions, local: {} }), { mode: 0o600 });
    return () => dir;
  };

  it("heals when the log is read back with its moves: a session left at the old machine, and one left unbound; a live snapshot binds neither", () => {
    const policy = { machine: A, audience: ['m'], policyRev: 1, created: at(1), owners: ['m'] };
    for (const kept of [policy, { unbound: true }]) {
      const cache = new PolicyCache(written({ [S]: kept }, ['p']), () => {});
      expect([cache.done('p'), cache.doneWithMoves('p')]).toEqual([true, false]);
      expect(cache.take(snap(B, 3))).toBe(false);
      for (const told of [snap(B, 3), snap(A, 1), move(A, B, 1)]) tell(cache, told, true);
      cache.markDone('p', true);
      expect(cache.get(S)).toMatchObject({ machine: B });
      expect(cache.doneWithMoves('p')).toBe(true);
    }
  });

  it('is written as that build reads it: the policy beside the rest', () => {
    const dir = scratch();
    const cache = new PolicyCache(() => dir, () => {});
    cache.take(snap(A, 1));
    const file = () => (JSON.parse(fs.readFileSync(join(dir, 'cache.json'), 'utf8')) as { sessions: Record<string, unknown> }).sessions[S];
    expect(file()).toEqual({ machine: A, audience: ['m'], policyRev: 1, created: at(1), owners: ['m'] });
    cache.move(S, move(A, B, 1));
    expect(file()).toMatchObject({ machine: B, audience: ['m'], policyRev: 1, created: at(1), owners: ['m'] });
  });
});

describe("this machine's own moves", () => {
  const own = (dir: (() => string) | null = null) => new PolicyCache(dir, () => {}, () => A);
  const policy = { audience: ['m'], policyRev: 3, created: at(1), owners: ['m'] };
  let seqs = 0;
  /** `told` signed and offered, at a place of its own, and answered by the hub as `verdict` says (null: not yet). */
  function leave(cache: PolicyCache, told: MoveTold, by: typeof policy | null, verdict: 'taken' | 'withheld' | null = 'taken'): string[] {
    const seq = ++seqs;
    cache.offer({ session: S, move: told, policy: by, project: 'p', writer: `a/${S}`, seq, hash: 'h' });
    return cache.answered('p', (o) => (o.seq === seq ? verdict : null));
  }

  it('make a local session a remote one: its history says nothing, what it was given away with holds, and the new machine speaks for it', () => {
    const cache = own();
    cache.remember(S, 3, ['m']);
    expect(leave(cache, move(A, B, 1), policy)).toEqual([S]);
    expect(cache.before(S, Number.MAX_SAFE_INTEGER)).toBeUndefined();
    expect(cache.get(S)).toMatchObject({ machine: B, audience: ['m'], policyRev: 3 });
    expect(cache.take(snap(X, 4, 9, null))).toBe(false);
    expect(cache.take(snap(B, 4, 4, null))).toBe(true);
    expect(cache.get(S)).toMatchObject({ machine: B, audience: null, policyRev: 4 });
  });

  it('count once the hub has taken them, across a restart; one it withheld leaves the session, its history and its home as they were', () => {
    const dir = scratch();
    const first = own(() => dir);
    first.remember(S, 3, ['m']);
    expect(leave(first, move(A, X, 1), policy, null)).toEqual([]);
    expect([first.get(S), first.away(S)]).toEqual([null, false]);
    const cache = own(() => dir);
    expect(cache.answered('q', () => 'taken')).toEqual([]); // another project's log
    expect(cache.answered('p', () => 'withheld')).toEqual([]);
    expect([cache.get(S), cache.away(S)]).toEqual([null, false]);
    expect(cache.before(S, 9)).toEqual({ policyRev: 3, audience: ['m'] });
    expect(leave(cache, move(A, B, 1), policy)).toEqual([S]);
    expect(own(() => dir).get(S)?.machine).toBe(B);
  });

  it('withheld, take a session bound elsewhere from no one; taken, they stand above what the entry was first bound to', () => {
    const cache = own();
    cache.take(snap(X, 1));
    leave(cache, move(A, B, 1), policy, 'withheld');
    expect(cache.get(S)?.machine).toBe(X);
    leave(cache, move(A, B, 1), policy);
    expect(cache.get(S)?.machine).toBe(B);
  });

  it('are undone by a move back: the session is this machine’s to speak for, its history begun anew, and an old one sent again takes nothing', () => {
    const cache = own();
    cache.remember(S, 3, ['m']);
    leave(cache, move(A, B, 1), policy);
    cache.take(snap(B, 2, 4));
    expect(cache.move(S, move(B, A, 2))).toBe(true);
    expect([cache.get(S), cache.policies(), cache.away(S)]).toEqual([null, [], false]);
    expect(cache.before(S, Number.MAX_SAFE_INTEGER)).toBeUndefined();
    cache.remember(S, 4, ['m']);
    expect(leave(cache, move(A, B, 1), policy)).toEqual([]);
    expect(cache.before(S, Number.MAX_SAFE_INTEGER)).toEqual({ policyRev: 4, audience: ['m'] });
    leave(cache, move(A, C, 3), { ...policy, policyRev: 4, created: at(5) });
    expect(cache.get(S)).toMatchObject({ machine: C, policyRev: 4 });
    expect(cache.before(S, Number.MAX_SAFE_INTEGER)).toBeUndefined();
  });

  it('read back beside the other machines’, come to the live answer in every order', () => {
    const log: Told[] = [move(A, B, 1), snap(B, 3), move(B, A, 2), move(A, C, 3), snap(C, 6, 2)];
    for (const order of orders(log)) {
      const cache = own();
      for (const told of order) if ('from' in told && told.from === A) leave(cache, told, null); else tell(cache, told, true);
      expect(cache.get(S)).toMatchObject({ machine: C, policyRev: 2 });
      expect(cache.away(S)).toBe(true);
    }
  });

  it('keep the owners the session left with, less those its machine has since stated otherwise, until it comes back', () => {
    const cache = own();
    expect(cache.given(S)).toBeNull();
    leave(cache, move(A, B, 1), { ...policy, owners: ['m', 'n'] });
    expect(cache.given(S)).toEqual({ owners: ['m', 'n'], project: 'p' });
    cache.take({ ...snap(B, 2, 4), owners: ['n', 'o'] });
    expect(cache.given(S)).toEqual({ owners: ['n'], project: 'p' });
    cache.take({ ...snap(B, 3, 5), owners: [] });
    expect(cache.given(S)).toBeNull();
    cache.move(S, move(B, A, 2));
    expect(cache.given(S)).toBeNull();
    // A session of another machine's, wherever it moved, was never this one's to give.
    const theirs = own();
    theirs.take(snap(B, 1));
    theirs.move(S, move(B, C, 1));
    expect(theirs.given(S)).toBeNull();
  });

  it('read back with the one that brought the session home, leave what its record says here now', () => {
    for (const order of orders<MoveTold>([move(A, B, 1), move(B, A, 2)])) {
      const cache = own();
      cache.remember(S, 5, ['m']); // its member frame, before the reading
      for (const told of order) if (told.from === A) leave(cache, told, null); else cache.move(S, told, true);
      expect(cache.away(S)).toBe(false);
      expect(cache.before(S, 6)).toEqual({ policyRev: 5, audience: ['m'] });
    }
  });
});
