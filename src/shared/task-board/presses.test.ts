// The board's rules for a press and a copy (the hosted store's H7, M2: S3, S6; docs/doperpowers/plans/2026-12-06-hosted-
// store-h7-components.md, "The board's rules for a press and a copy"): a task's key among several machines', and which
// tasks the owner's done or decline keeps out of the counts.
import { describe, expect, it } from 'vitest';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { PressFate } from 'org-protocol';
import type { PressStanding, StorePress } from '@shared/store-host/host';
import { boardCounts } from './counts';
import { commentLine, declineLine, deferLine, doneLine, reopenLine, seenLine, undeferLine } from './lines';
import type { BoardActLine } from './model';
import { awaited, awaiting, receiptOf, refOfKey, resultOfFate, taskKey, verdictOfReceipt } from './presses';

const STUDIO = 'studio-0000000000a1'; // a valid ref: the fixture machine whose name is "studio"
const LOFT = 'loft-00000000000000b2';

describe('taskKey and refOfKey (S3)', () => {
  it('spells a task among several machines’ as an address is, and a task of one board with no machine by its id', () => {
    expect(taskKey(STUDIO, 't7')).toBe(`${STUDIO}/t7`);
    expect(taskKey(null, 't7')).toBe('t7');
    for (const ref of [STUDIO, LOFT, 'A_b-' + 'z'.repeat(60)]) expect(taskKey(ref, 't12')).toBe(addressOf(ref as MachineRef, 't12'));
  });

  it('splits a key back into its machine and its task, exactly', () => {
    expect(refOfKey(taskKey(STUDIO, 't7'))).toEqual({ machine: STUDIO, task: 't7' });
    expect(refOfKey(taskKey(LOFT, 't7'))).toEqual({ machine: LOFT, task: 't7' });
    expect(refOfKey('t7')).toEqual({ machine: null, task: 't7' });
  });
});

const KEY = '00000000-0000-4000-8000-000000000001';
const at = '2026-12-06T10:00:00.000Z';
const done = (task = 't7') => doneLine({ key: KEY, task, revision: 3, text: 'paid', wake: null });
const decline = (task = 't7') => declineLine({ key: KEY, task, revision: 3, text: 'not mine', wake: null });

let made = 0;
function press(lines: readonly BoardActLine[] | null, standing: PressStanding, record = lines?.[0]?.task ?? 't7'): StorePress<BoardActLine> {
  return { key: `press-${(made += 1)}`, record, recorded: standing.state === 'unknown' ? null : at, lines, standing };
}
const answered = (receipt: Record<string, unknown>): PressStanding => ({ key: 'p', state: 'answered', at, receipt, verdicts: {} });
const appliedDone = (task: string, outcome: string) => ({ v: 1, key: KEY, act: 'done', verdict: 'applied', task, revision: 4, state: 'done', outcome, told: 'now' });

// An open task as the copy holds it, with the outcomes it keeps
const open = (id: string, outcomes: string[] = [], state = 'open') => ({ id, state, outcomes: outcomes.map((key) => ({ key })) }) as never;

describe('awaited (S6)', () => {
  it('keeps out a task with an open press of the owner’s done or decline, waiting or handed, whose lines are held', () => {
    const presses = [press([done('t7')], { state: 'waiting' }), press([decline('t9')], { state: 'handed' })];
    expect([...awaited(presses, [open('t7'), open('t9'), open('t3')])].sort()).toEqual(['t7', 't9']);
  });

  it('takes nothing out for a waiting comment, deferral, Move to Open, reopen or seen', () => {
    const others: BoardActLine[] = [
      commentLine({ key: KEY, task: 't7', text: 'a note', wake: null }),
      deferLine({ key: KEY, task: 't7', revision: 3, text: '', until: null, wake: null }),
      undeferLine({ key: KEY, task: 't7' }),
      reopenLine({ key: KEY, task: 't7', revision: 3, text: '' }),
      seenLine({ key: KEY, task: 't7', seq: 9 }),
    ];
    expect(awaited(others.map((line) => press([line], { state: 'waiting' })), [open('t7')]).size).toBe(0);
  });

  it('takes nothing out for a press of unknown arrival, the owner still having something to do there', () => {
    expect(awaited([press([done()], { state: 'unknown' })], [open('t7')]).size).toBe(0);
  });

  it('takes nothing out for an open press whose lines the host does not hold (a hub of before #1087)', () => {
    expect(awaited([press(null, { state: 'waiting' }, 't7')], [open('t7')]).size).toBe(0);
  });

  it('keeps an applied Done out while the copy shows the task open without the receipt’s outcome: a receipt before its record', () => {
    const presses = [press([done()], answered(appliedDone('t7', 't7.4')))];
    expect([...awaited(presses, [open('t7', ['t7.1'])])]).toEqual(['t7']);
    expect(awaiting(presses, [open('t7', ['t7.1'])]).get('t7')).toBe('applied');
  });

  it('reads an applied receipt by its own act and outcome, so a press whose lines are not held counts too', () => {
    const decided = { ...appliedDone('t7', 't7.4'), act: 'decline', state: 'declined' };
    expect([...awaited([press(null, answered(decided), 't7')], [open('t7')])]).toEqual(['t7']);
  });

  it('leaves the counts to the copy once it shows the task closed: a record before its receipt', () => {
    const presses = [press([done()], { state: 'handed' })];
    const tasks = [{ id: 't7', state: 'done', class: 'blocking', deferred: null }] as const;
    expect(awaited(presses, []).size).toBe(0);
    expect(boardCounts(tasks, awaited(presses, []))).toEqual({ open: 0, blocking: 0 });
  });

  it('counts a task again that is open and holds the outcome: reopened since, a reopen copied before a late receipt', () => {
    const presses = [press([done()], answered(appliedDone('t7', 't7.4')))];
    expect(awaited(presses, [open('t7', ['t7.1', 't7.4'])]).size).toBe(0);
  });

  it('puts the task back at once for any other answer: a refusal, a stale or unknown verdict, the hub’s end, a receipt it cannot read', () => {
    const otherwise: PressStanding[] = [
      { key: 'p', state: 'answered', at, refusal: 'read-only' },
      { key: 'p', state: 'answered', at, end: 'expired' },
      answered({ v: 1, key: KEY, act: 'done', verdict: 'stale', task: 't7', revision: 5, state: 'open' }),
      answered({ v: 1, key: KEY, act: 'done', verdict: 'unknown', task: 't7' }),
      answered({ v: 1, key: KEY, act: 'done', verdict: 'applied', task: 't7' }), // no outcome: not a verdict this build reads
      answered({ v: 1, key: KEY, act: 'comment', verdict: 'applied', task: 't7', revision: 4, state: 'open', outcome: 't7.4', told: 'now' }),
    ];
    expect(awaited(otherwise.map((standing) => press([done()], standing)), [open('t7')]).size).toBe(0);
  });

  it('marks an open press waiting or handed and an applied one applied, which the row says apart', () => {
    const presses = [press([done('t7')], { state: 'waiting' }), press([done('t8')], { state: 'handed' }), press([done('t9')], answered(appliedDone('t9', 't9.2')))];
    expect([...awaiting(presses, [open('t7'), open('t8'), open('t9')])]).toEqual([
      ['t7', 'waiting'],
      ['t8', 'handed'],
      ['t9', 'applied'],
    ]);
  });
});

describe('boardCounts with what the owner already did (S6)', () => {
  const tasks = [
    { id: 't7', state: 'open', class: 'blocking', deferred: null },
    { id: 't9', state: 'open', class: 'blocking', deferred: null },
    { id: 't3', state: 'open', class: 'needed', deferred: null },
  ] as const;

  it('leaves the awaited tasks out of open and blocking', () => {
    expect(boardCounts(tasks, new Set(['t7']))).toEqual({ open: 2, blocking: 1 });
    expect(boardCounts(tasks, new Set(['t3', 't9']))).toEqual({ open: 1, blocking: 1 });
  });

  it('counts as before with none awaited, and with one argument', () => {
    expect(boardCounts(tasks, new Set())).toEqual({ open: 3, blocking: 2 });
    expect(boardCounts(tasks)).toEqual({ open: 3, blocking: 2 });
  });
});

describe('verdictOfReceipt', () => {
  it('reads a receipt by the model’s verdict schemas, each act’s own, and nothing else', () => {
    expect(verdictOfReceipt(appliedDone('t7', 't7.4'))?.verdict).toBe('applied');
    expect(verdictOfReceipt({ v: 1, key: KEY, act: 'reopen', verdict: 'refused', reason: 'too-many-open' })?.act).toBe('reopen');
    expect(verdictOfReceipt({ v: 1, key: KEY, act: 'defer', verdict: 'refused', reason: 'until-past' })?.act).toBe('defer');
    expect(verdictOfReceipt({ v: 1, key: KEY, act: 'dismiss', verdict: 'stale', task: 't7', revision: 2, state: 'open' })?.act).toBe('dismiss');
    expect(verdictOfReceipt({ v: 1, key: KEY, act: 'done', verdict: 'refused', reason: 'file-missing' })).toEqual({ v: 1, key: KEY, act: 'done', verdict: 'refused', reason: 'file-missing' });
    expect(verdictOfReceipt({ ok: true })).toBeNull();
  });
});

describe('resultOfFate (M3, S5)', () => {
  type Answered = Extract<PressFate, { state: 'answered' }>;
  const fate = (receipt: Record<string, unknown>): Answered => ({ key: 'p', state: 'answered', at, receipt, verdicts: {} });
  const verdict = (act: string, rest: Record<string, unknown>) => ({ v: 1, key: KEY, act, ...rest });

  it('puts the receipt’s one verdict in the list its act rides, as a door’s call answers it', () => {
    const applied = appliedDone('t7', 't7.4');
    expect(resultOfFate(done(), fate(applied))).toEqual({ ok: true, verdicts: [applied] });
    const reopen = verdict('reopen', { verdict: 'open', task: 't7', revision: 4, state: 'open' });
    expect(resultOfFate(reopenLine({ key: KEY, task: 't7', revision: 3, text: '' }), fate(reopen))).toEqual({ ok: true, verdicts: [], reopened: [reopen] });
    const past = verdict('defer', { verdict: 'refused', reason: 'until-past' });
    expect(resultOfFate(deferLine({ key: KEY, task: 't7', revision: 3, text: '', until: '2026-12-08', wake: null }), fate(past))).toEqual({ ok: true, verdicts: [], deferred: [past] });
    const open = verdict('undefer', { verdict: 'open', task: 't7', revision: 3, state: 'open' });
    expect(resultOfFate(undeferLine({ key: KEY, task: 't7' }), fate(open))).toEqual({ ok: true, verdicts: [], deferred: [open] });
    const moved = verdict('undefer', { verdict: 'stale', task: 't7', revision: 3, state: 'open' });
    expect(resultOfFate(undeferLine({ key: KEY, task: 't7', deferral: 't7.1' }), fate(moved))).toEqual({ ok: true, verdicts: [], undeferStale: [moved] });
    const dismissed = verdict('dismiss', { verdict: 'stale', task: 't7', revision: 4, state: 'open' });
    expect(resultOfFate(null, fate(dismissed))).toEqual({ ok: true, verdicts: [], dismissed: [dismissed] });
  });

  it('names a file-missing refusal by its key, as the door’s call does', () => {
    expect(resultOfFate(done(), fate(verdict('done', { verdict: 'refused', reason: 'file-missing' })))).toEqual({ ok: true, verdicts: [], fileMissing: [KEY] });
  });

  it('reads the receipt’s own key and act where no line is held, and holds a held line to them', () => {
    const stale = verdict('decline', { verdict: 'stale', task: 't7', revision: 4, state: 'open' });
    expect(resultOfFate(null, fate(stale))).toEqual({ ok: true, verdicts: [stale] });
    expect(resultOfFate(decline(), fate(stale))).toEqual({ ok: true, verdicts: [stale] });
    expect(resultOfFate(done(), fate(stale))).toBeNull(); // another act's verdict
    expect(resultOfFate(doneLine({ key: '00000000-0000-4000-8000-0000000000ff', task: 't7', revision: 3, text: '', wake: null }), fate(appliedDone('t7', 't7.4')))).toBeNull(); // another line's
  });

  it('answers null for a fate that is no receipt, and for a receipt this build does not read', () => {
    expect(resultOfFate(done(), { key: 'p', state: 'answered', at, refusal: 'read-only' })).toBeNull();
    expect(resultOfFate(done(), { key: 'p', state: 'answered', at, end: 'cancelled' })).toBeNull();
    expect(resultOfFate(done(), fate(verdict('done', { verdict: 'exploded', task: 't7' })))).toBeNull();
    expect(resultOfFate(seenLine({ key: KEY, task: 't7', seq: 4 }), fate({ ok: true }))).toBeNull();
  });
});

describe('receiptOf: the one reading of a receipt that folding, drawing and counting share (M3)', () => {
  const OTHER = '00000000-0000-4000-8000-0000000000ff';
  const t7 = { id: 't7', state: 'open' as const, outcomes: [] };

  it('reads a receipt held to the press’s line and task, and the receipt’s own where no line is held', () => {
    expect(receiptOf(press([done()], answered(appliedDone('t7', 't7.4'))))).toMatchObject({ verdict: 'applied', outcome: 't7.4' });
    expect(receiptOf(press(null, answered(appliedDone('t7', 't7.4'))))).toMatchObject({ verdict: 'applied' });
    expect(receiptOf(press([done()], { state: 'waiting' }))).toBeNull();
    expect(receiptOf(press([done()], { key: 'p', state: 'answered', at, refusal: 'read-only' }))).toBeNull();
  });

  it('reads none for a receipt of another line, another act or another task, and the counts then keep nothing out', () => {
    const otherKey = press([done()], answered({ ...appliedDone('t7', 't7.4'), key: OTHER }));
    const otherAct = press([decline()], answered(appliedDone('t7', 't7.4')));
    const otherTask = press(null, answered(appliedDone('t8', 't8.4')), 't7');
    for (const mismatched of [otherKey, otherAct, otherTask]) {
      expect(receiptOf(mismatched)).toBeNull();
      expect(awaited([mismatched], [t7])).toEqual(new Set());
    }
    expect(awaited([press([done()], answered(appliedDone('t7', 't7.4')))], [t7])).toEqual(new Set(['t7']));
  });
});
