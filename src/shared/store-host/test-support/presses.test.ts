// The fixture store hosts' presses (the hosted store's H7, M1): what H7's pictures and suites move a press through.
import { describe, expect, it } from 'vitest';
import { fixturePresses, partCopyOf } from './presses';

const AT = '2026-12-05T10:00:00.000Z';
const now = () => AT;

describe('fixturePresses', () => {
  it('gives the store layer’s three outcomes as Pressed, and holds each press that left', async () => {
    const answers = [{ key: 'p1' }, { unknown: 'p2', retry: () => Promise.resolve({ key: 'p2' }) }, { refused: 'Too old.' }];
    const presses = fixturePresses<string>({ now, outcome: () => answers.shift()! });
    expect(await presses.press('t1', ['done'])).toEqual({ sent: 'recorded', press: 'p1' });
    expect(await presses.press('t1', ['comment'])).toEqual({ sent: 'unknown', press: 'p2' });
    expect(await presses.press('t2', ['done'])).toEqual({ sent: 'no', message: 'Too old.' });
    expect(presses.presses).toEqual([
      { key: 'p1', record: 't1', recorded: AT, lines: ['done'], standing: { state: 'waiting' } },
      { key: 'p2', record: 't1', recorded: null, lines: ['comment'], standing: { state: 'unknown' } },
    ]);
  });

  it('moves a press of unknown arrival to waiting when its retry is answered, and keeps it unknown when not', async () => {
    let found = false;
    const presses = fixturePresses<string>({ now, outcome: () => ({ unknown: 'p1', retry: () => (found ? Promise.resolve({ key: 'p1' }) : Promise.reject(new Error('unknown'))) }) });
    await presses.press('t1', ['done']);
    presses.again('p1');
    await presses.settled();
    expect(presses.presses[0]!.standing).toEqual({ state: 'unknown' });
    found = true;
    presses.again('p1');
    await presses.settled();
    expect(presses.presses[0]).toMatchObject({ recorded: AT, standing: { state: 'waiting' } });
    expect(presses.agained).toEqual(['p1', 'p1']);
  });

  it('cancels a waiting press and leaves a handed one, and follows the index and a fate', async () => {
    const presses = fixturePresses<string>({ now });
    const first = await presses.press('t1', ['done']);
    const second = await presses.press('t2', ['done']);
    if (first.sent !== 'recorded' || second.sent !== 'recorded') throw new Error('recorded');
    presses.summary({ key: second.press, kind: 'task', record: 't2', recorded: AT, state: 'handed', parts: 0 });
    presses.cancel(first.press);
    presses.cancel(second.press);
    expect(presses.presses.map((press) => press.standing)).toEqual([{ key: first.press, state: 'answered', at: AT, end: 'cancelled' }, { state: 'handed' }]);
    const receipt = { key: second.press, state: 'answered' as const, at: AT, receipt: { ok: true }, verdicts: { l1: { verdict: 'applied' } } };
    presses.fate(receipt);
    expect(presses.presses[1]).toMatchObject({ lines: ['done'], standing: receipt });
    // A press another page made, shown by the index with no lines held, and then with them (MAWS #1087)
    presses.summary({ key: 'p9', kind: 'task', record: 't3', recorded: AT, state: 'waiting', parts: 0 });
    expect(presses.presses[2]).toEqual({ key: 'p9', record: 't3', recorded: AT, lines: null, standing: { state: 'waiting' } });
    presses.summary({ key: 'p9', kind: 'task', record: 't3', recorded: AT, state: 'handed', parts: 0 }, ['done']);
    expect(presses.presses[2]).toMatchObject({ lines: ['done'], standing: { state: 'handed' } });
  });

  it('leaves a press the copy showed arrived while its retry was out, and gives each fixture its own keys', async () => {
    let answer: () => void = () => undefined;
    const presses = fixturePresses<string>({ now, outcome: () => ({ unknown: 'p1', retry: () => new Promise((done) => (answer = () => done({ key: 'p1' }))) }) });
    await presses.press('t1', ['done']);
    presses.again('p1');
    presses.summary({ key: 'p1', kind: 'task', record: 't1', recorded: AT, state: 'handed', parts: 0 });
    answer();
    await presses.settled();
    expect(presses.presses[0]!.standing).toEqual({ state: 'handed' });

    const other = fixturePresses<string>({ now });
    const mine = fixturePresses<string>({ now });
    const theirs = await other.press('t1', ['done']);
    if (theirs.sent !== 'recorded') throw new Error('recorded');
    mine.summary({ key: theirs.press, kind: 'task', record: 't1', recorded: AT, state: 'waiting', parts: 0 });
    await mine.press('t1', ['comment']);
    expect(mine.presses.map((press) => press.key)).toHaveLength(2);
  });

  it('takes an answered press as its first sight, with no lines, from its view', () => {
    const presses = fixturePresses<string>({ now });
    const fate = { key: 'p7', state: 'answered' as const, at: AT, refusal: 'read-only' as const };
    presses.view({ fate, kind: 'task', record: 't4', recorded: AT });
    expect(presses.presses).toEqual([{ key: 'p7', record: 't4', recorded: AT, lines: null, standing: fate }]);
  });

  it('reads a part’s copy from the index', () => {
    const kind = { kind: 'task', listed: AT, status: { on: true, readOnly: false, set: 7 }, private: 2, form: 'whole' as const, records: [] };
    expect(partCopyOf({ heard: AT, silent: false }, kind)).toEqual({ listed: AT, heard: AT, gone: false, on: true, readOnly: false, set: 7, private: 2 });
    expect(partCopyOf({ heard: null, silent: true }, null)).toEqual({ listed: null, heard: null, gone: true, on: false, readOnly: false, set: null, private: 0 });
  });
});
