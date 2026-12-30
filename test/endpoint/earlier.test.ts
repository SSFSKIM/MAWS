// RW10 X8: how long a statement of sminos counts (src/endpoint/earlier.ts), apart from who asks for it.
import { expect, it } from 'vitest';
import type { SessionRanks } from '../../src/endpoint/authorize';
import { Earlier, GOOD_MS, REFUSED_MS, Statements } from '../../src/endpoint/earlier';
import type { OwnershipRead } from '../../src/endpoint/rl10/ownership';

const S = 'engine-before';
const of = (owner: string): OwnershipRead => ({ statement: { standing: 'ended', reason: 'replaced', record: 'final', lane: 'B', owners: [owner], named: [], machines: [] }, current: () => true });
const ranks = { current: () => true, holds: () => true, recorded: () => false } as unknown as SessionRanks;

function asked() {
  const waiting: Array<(read: OwnershipRead | null) => void> = [];
  const at = { now: 0 };
  const earlier = new Earlier({ given: () => true, ask: () => new Promise((resolve) => waiting.push(resolve)) }, () => at.now);
  const ask = async (read: OwnershipRead | null) => {
    const done = earlier.ask(S);
    waiting.shift()!(read);
    await done;
  };
  return { earlier, at, ask, theirs: (member: string) => earlier.over(ranks, member).ended!(S) };
}

it('for a while, then it is asked for anew; an ask that settled nothing for less', async () => {
  const { earlier, at, ask, theirs } = asked();
  expect([earlier.lacks(ranks, S), theirs('A')]).toEqual([true, false]);
  await ask(of('A'));
  expect([earlier.lacks(ranks, S), theirs('A'), theirs('B')]).toEqual([false, true, false]);
  at.now += GOOD_MS;
  expect([earlier.lacks(ranks, S), theirs('A')]).toEqual([true, false]);
  await ask(null);
  expect([earlier.lacks(ranks, S), earlier.refused(S), theirs('A')]).toEqual([false, true, false]);
  at.now += REFUSED_MS;
  expect(earlier.lacks(ranks, S)).toBe(true);
});

it('no longer than sminos’s record of the session is untouched, nor one asked for before that, whoever holds it', async () => {
  let answer: (read: OwnershipRead) => void = () => {};
  const statements = new Statements({ given: () => true, ask: () => new Promise((resolve) => (answer = resolve)) });
  const first = statements.ask(S);
  answer(of('A'));
  const late = statements.ask(S);
  const answerLate = answer;
  const one = (await first)!;
  expect(one.current()).toBe(true);
  statements.moved(S);
  answerLate(of('A'));
  expect([one.current(), (await late)!.current()]).toEqual([false, false]);
  const next = statements.ask(S);
  answer(of('B'));
  expect((await next)!.current()).toBe(true);
});
