// What a card draws of a press made at a store's hub (the hosted store's H7, KS5 to KS7, S4, S7, S11): from where the
// part says it stands, its line where the host holds it, and what the memory kept of its answer.
import { describe, expect, it } from 'vitest';
import { PRESS_ENDS, PRESS_REFUSALS } from 'org-protocol';
import type { PressStanding, StorePress } from '@shared/store-host/host';
import { commentLine, deferLine, dismissLine, doneLine, reopenLine, seenLine, undeferLine } from '@shared/task-board/lines';
import type { BoardActLine, BoardOutcome } from '@shared/task-board/model';
import { BOARD_WORDS as W } from './copy';
import { appliedInCopy, drawnPress, notAppliedWhy, standingWords, type ShownTask } from './press-words';

const KEY = '00000000-0000-4000-8000-000000000001';
const at = '2026-12-06T10:00:00.000Z';
const done = doneLine({ key: KEY, task: 't7', revision: 3, text: 'paid it', wake: null });
const press = (standing: PressStanding, lines: BoardActLine[] | null = [done]): StorePress<BoardActLine> => ({ key: 'press-1', record: 't7', recorded: at, lines, standing });
const receipt = (verdict: Record<string, unknown>): PressStanding => ({ key: 'press-1', state: 'answered', at, receipt: { v: 1, key: KEY, ...verdict }, verdicts: {} });

describe('drawnPress', () => {
  it('draws an open press with its line, waiting or handed', () => {
    expect(drawnPress(press({ state: 'waiting' }), 'studio', undefined, null)).toEqual({ is: 'open', key: 'press-1', line: done, standing: 'waiting' });
    expect(drawnPress(press({ state: 'handed' }), 'studio', undefined, null)).toEqual({ is: 'open', key: 'press-1', line: done, standing: 'handed' });
  });

  it('draws no open press whose doing the copy already shows: one card never says it was done and that it is on its way (H8)', () => {
    const none = { state: 'done' as const, revision: 3, outcomes: [] };
    const closed = { how: 'done' as const, seq: 5, at, text: 'paid it' };
    for (const state of ['waiting', 'handed'] as const) {
      const open = press({ state });
      const draws = (shown: ShownTask) => drawnPress(open, 'studio', undefined, shown) !== null;
      // by the time it was pressed, on whatever the act made
      expect(draws({ ...none, outcomes: [{ press: { at } } as BoardOutcome] })).toBe(false);
      expect(draws({ ...none, closed: { ...closed, press: { at } } })).toBe(false);
      expect(draws({ ...none, state: 'open', outcomes: [{ press: { at: '2026-12-06T09:00:00.000Z' } } as BoardOutcome] })).toBe(true);
      // from a board that keeps no such time: the person's own closing, of its kind and words, at its revision
      expect(draws({ ...none, closed })).toBe(false);
      expect(draws({ ...none, revision: 4, closed })).toBe(true);
      expect(draws({ ...none, closed: { ...closed, text: 'other words' } })).toBe(true);
      expect(draws({ ...none, closed: { ...closed, how: 'declined' } })).toBe(true);
      expect(draws({ ...none, closed: { ...closed, dismissed: true } })).toBe(true);
      expect(draws({ ...none, closed: { ...closed, by: { thread: null, session: KEY, alias: null, project: null } } })).toBe(true);
      expect(draws({ ...none, closed: { ...closed, press: { at: '2026-12-06T09:00:00.000Z' } } }), 'closed by another press').toBe(true);
    }
    const comment = press({ state: 'handed' }, [commentLine({ key: KEY, task: 't7', text: 'paid it', wake: null })]);
    expect(drawnPress(comment, 'studio', undefined, { ...none, closed })).not.toBeNull();
  });

  it('draws a press of unknown arrival with its line', () => {
    expect(drawnPress(press({ state: 'unknown' }), 'studio', undefined, null)).toEqual({ is: 'unknown', key: 'press-1', line: done });
  });

  it('draws an act the hub never had as one not applied, once folded (H8)', () => {
    expect(notAppliedWhy(press({ state: 'lost' }), 'studio')).toBe('Not applied: it never reached studio.');
    expect(drawnPress(press({ state: 'lost' }), 'studio', undefined, null)).toBeNull();
    expect(drawnPress(press({ state: 'lost' }), 'studio', 'folded', null)).toEqual({ is: 'not-applied', key: 'press-1', line: done, reason: 'Not applied: it never reached studio.' });
  });

  it('draws nothing of an open press whose lines the host does not hold, nor of any `seen`', () => {
    expect(drawnPress(press({ state: 'waiting' }, null), 'studio', undefined, null)).toBeNull();
    const seen = seenLine({ key: KEY, task: 't7', seq: 4 });
    expect(drawnPress(press({ state: 'waiting' }, [seen]), 'studio', undefined, null)).toBeNull();
    expect(drawnPress(press({ key: 'press-1', state: 'answered', at, refusal: 'read-only' }, [seen]), 'studio', 'folded', null)).toBeNull();
  });

  it('draws a press not applied once its answer was folded, until its note is closed', () => {
    const stale = press(receipt({ act: 'done', verdict: 'stale', task: 't7', revision: 4, state: 'open' }));
    expect(drawnPress(stale, 'studio', undefined, null)).toBeNull();
    expect(drawnPress(stale, 'studio', 'folded', null)).toEqual({ is: 'not-applied', key: 'press-1', line: done, reason: W.notApplied.stale.done });
    expect(drawnPress(stale, 'studio', 'closed', null)).toBeNull();
  });

  it('draws an applied press with its line, in the door’s word, until the copy shows what it did (M3, clause 5)', () => {
    const appliedDone = receipt({ act: 'done', verdict: 'applied', task: 't7', revision: 4, state: 'done', outcome: 't7.2', told: 'now' });
    expect(drawnPress(press(appliedDone), 'studio', 'folded', { state: 'open', revision: 3, outcomes: [] })).toEqual({ is: 'open', key: 'press-1', line: done, standing: 'applied' });
    expect(drawnPress(press(appliedDone), 'studio', undefined, null)).toMatchObject({ standing: 'applied' }); // folded or not
    expect(drawnPress(press(appliedDone), 'studio', 'folded', { state: 'done', revision: 4, outcomes: [{ key: 't7.2' } as BoardOutcome] })).toBeNull();
    expect(drawnPress(press(appliedDone, null), 'studio', 'folded', null)).toBeNull(); // no line: the counts say it (S6)
    const reopen = reopenLine({ key: KEY, task: 't7', revision: 3, text: '' });
    const appliedReopen = receipt({ act: 'reopen', verdict: 'applied', task: 't7', revision: 4, state: 'open' });
    expect(drawnPress(press(appliedReopen, [reopen]), 'studio', 'folded', { state: 'open', revision: 3, outcomes: [] })).toMatchObject({ standing: 'applied' });
    expect(drawnPress(press(appliedReopen, [reopen]), 'studio', 'folded', { state: 'open', revision: 4, outcomes: [] })).toBeNull();
    expect(standingWords({ is: 'open', key: 'p', line: done, standing: 'applied' }, 'studio')).toBe('Applied on studio · updating');
  });

  it('draws an applied Move to Open until the copy shows the deferral gone, whose revision it does not move (B8)', () => {
    const undefer = undeferLine({ key: KEY, task: 't7' });
    const applied = receipt({ act: 'undefer', verdict: 'applied', task: 't7', revision: 1, state: 'open' }); // as the pin's verdicts.json has it
    const deferral = { seq: 2, at, until: null, text: '', outcome: 't7.1' };
    expect(drawnPress(press(applied, [undefer]), 'studio', 'folded', { state: 'open', revision: 1, outcomes: [], deferred: deferral })).toMatchObject({ standing: 'applied' });
    expect(drawnPress(press(applied, [undefer]), 'studio', 'folded', { state: 'open', revision: 1, outcomes: [], deferred: null })).toBeNull();
  });

  it('settles an applied press for good: once the memory marks it shown, and on its revision where the act advances it', () => {
    const reopen = reopenLine({ key: KEY, task: 't7', revision: 3, text: 'again' });
    const applied = press(receipt({ act: 'reopen', verdict: 'applied', task: 't7', revision: 4, state: 'open' }), [reopen]);
    const doneSince = { state: 'done' as const, revision: 4, outcomes: [] }; // reopened, then done at the same revision
    expect(appliedInCopy(applied, { state: 'done', revision: 3, outcomes: [] })).toBe(false); // a copy from before the reopen
    expect(appliedInCopy(applied, { state: 'open', revision: 4, outcomes: [] })).toBe(true);
    expect(appliedInCopy(applied, doneSince)).toBe(true); // a reopen advances the revision: closed since, it is in the copy still
    expect(drawnPress(applied, 'studio', 'shown', { state: 'done', revision: 3, outcomes: [] })).toBeNull(); // once marked, for good
    // a Move to Open leaves the revision, so it is read by the deferral, and the mark keeps it settled after a new one
    const undefer = undeferLine({ key: KEY, task: 't7' });
    const moved = press(receipt({ act: 'undefer', verdict: 'applied', task: 't7', revision: 1, state: 'open' }), [undefer]);
    const deferral = { seq: 2, at, until: null, text: '', outcome: 't7.1' };
    expect(drawnPress(moved, 'studio', 'folded', { state: 'open', revision: 1, outcomes: [], deferred: deferral })).toMatchObject({ standing: 'applied' });
    expect(drawnPress(moved, 'studio', 'shown', { state: 'open', revision: 1, outcomes: [], deferred: deferral })).toBeNull();
  });

  it('never settles a `seen`, applied or not: it is never kept (S11)', () => {
    const seen = seenLine({ key: KEY, task: 't7', seq: 4 });
    const applied = receipt({ act: 'seen', verdict: 'applied', task: 't7', revision: 3, state: 'open' });
    expect(appliedInCopy(press(applied, [seen]), { state: 'open', revision: 3, outcomes: [] })).toBe(false);
    expect(appliedInCopy(press(applied, null), { state: 'open', revision: 3, outcomes: [] })).toBe(false);
  });

  it('draws an applied dismissal and reopen until the copy shows the state each left', () => {
    const dismissed = receipt({ act: 'dismiss', verdict: 'applied', task: 't7', revision: 4, state: 'done' });
    const dismiss = dismissLine({ key: KEY, task: 't7', revision: 3, text: '' });
    expect(drawnPress(press(dismissed, [dismiss]), 'studio', 'folded', { state: 'open', revision: 4, outcomes: [] })).toMatchObject({ standing: 'applied' });
    expect(drawnPress(press(dismissed, [dismiss]), 'studio', 'folded', { state: 'done', revision: 4, outcomes: [] })).toBeNull();
  });

  it('reads a receipt for another line, act or task as one it cannot read (one reading with the fold and the counts)', () => {
    const otherKey = receipt({ act: 'done', verdict: 'applied', task: 't7', revision: 4, state: 'done', outcome: 't7.2', told: 'now', key: '00000000-0000-4000-8000-0000000000ff' });
    const otherTask = receipt({ act: 'done', verdict: 'applied', task: 't8', revision: 4, state: 'done', outcome: 't8.2', told: 'now' });
    for (const standing of [otherKey, otherTask]) expect(drawnPress(press(standing), 'studio', 'folded', null)).toMatchObject({ is: 'not-applied', unread: true, reason: W.notApplied.unreadable('studio') });
    expect(drawnPress(press(otherTask, null), 'studio', 'folded', null)).toBeNull();
  });

  it('draws a press another page made, with no line, only from a receipt that reads as a verdict not applied (S7)', () => {
    expect(drawnPress(press(receipt({ act: 'done', verdict: 'closed', task: 't7', revision: 4, state: 'done' }), null), 'studio', 'folded', null)).toEqual({ is: 'not-applied', key: 'press-1', line: null, reason: 'Not applied: already answered at studio' });
    expect(drawnPress(press({ key: 'press-1', state: 'answered', at, refusal: 'read-only' }, null), 'studio', 'folded', null)).toBeNull();
    expect(drawnPress(press({ key: 'press-1', state: 'answered', at, end: 'expired' }, null), 'studio', 'folded', null)).toBeNull();
    expect(drawnPress(press(receipt({ unreadable: true }), null), 'studio', 'folded', null)).toBeNull();
    expect(drawnPress(press(receipt({ act: 'seen', verdict: 'unknown', task: 't7' }), null), 'studio', 'folded', null)).toBeNull();
  });
});

describe('notAppliedWhy (KS7)', () => {
  const NOW = Date.parse('2026-12-06T10:00:00.000Z');
  const why = (standing: PressStanding, line: BoardActLine | null = done) => notAppliedWhy(press(standing, line === null ? null : [line]), 'studio', NOW);
  const reopen = reopenLine({ key: KEY, task: 't7', revision: 3, text: '' });
  const undefer = undeferLine({ key: KEY, task: 't7' });

  it('says each door verdict in the store’s words, each leading with “Not applied:”, “this Mac” given the Mac’s name', () => {
    expect(why(receipt({ act: 'done', verdict: 'stale', task: 't7', revision: 4, state: 'open' }))).toBe('Not applied: the task changed before your Done arrived. Your note is kept. Read the task again, then choose Done.');
    expect(why(receipt({ act: 'done', verdict: 'closed', task: 't7', revision: 4, state: 'done' }))).toBe('Not applied: already answered at studio');
    expect(why(receipt({ act: 'done', verdict: 'unknown', task: 't7' }))).toBe('Not applied: this task is no longer on studio’s board.');
    expect(why(receipt({ act: 'done', verdict: 'refused', reason: 'key-reused' }))).toBe(W.notApplied.keyReused);
    expect(why(receipt({ act: 'reopen', verdict: 'refused', reason: 'too-many-open' }), reopen)).toBe(W.notApplied.tooManyOpen);
    expect(why(receipt({ act: 'reopen', verdict: 'open', task: 't7', revision: 4, state: 'open' }), reopen)).toBe('Not applied: t7 was already reopened.');
    expect(why(receipt({ act: 'done', verdict: 'refused', reason: 'file-missing' }))).toBe(W.notApplied.fileMissing);
    expect(why(receipt({ act: 'undefer', verdict: 'open', task: 't7', revision: 4, state: 'open' }), undefer)).toBe('applied');
    // H8 (T7): a deferral made or undone since, at the revision the card showed
    const defer = deferLine({ key: KEY, task: 't7', revision: 3, text: '', until: null, wake: null, deferral: null });
    expect(why(receipt({ act: 'defer', verdict: 'stale', task: 't7', revision: 3, state: 'open' }), defer)).toBe('Not applied: the task or its deferral changed before your Defer arrived. Look at it again, then choose Defer.');
    expect(why(receipt({ act: 'undefer', verdict: 'stale', task: 't7', revision: 3, state: 'open' }), undefer)).toBe('Not applied: the task’s deferral changed before your Move to Open arrived. Look at it again, then choose Move to Open.');
  });

  it('names the day a refused deferral asked for, as the board writes a day, where its line is held', () => {
    const untilPast = receipt({ act: 'defer', verdict: 'refused', reason: 'until-past' });
    expect(why(untilPast, deferLine({ key: KEY, task: 't7', revision: 3, text: '', until: '2026-12-01', wake: null }))).toBe('Not applied: Dec 1 has already come. Pick a later day.');
    expect(why(untilPast, null)).toBe('Not applied: that day has already come. Pick a later day.'); // no line held: no day
    expect(why(untilPast)).toBe(W.notApplied.unreadable('studio')); // the held line is no deferral: not its answer
  });

  it('says every refusal of the machine’s and every end of the hub’s, each in words of its own', () => {
    const refusals = PRESS_REFUSALS.map((refusal) => why({ key: 'press-1', state: 'answered', at, refusal }));
    expect(refusals).toEqual([
      'Not applied: studio could not read it.',
      'Not applied: studio could not read it.',
      'Not applied: studio does not list this device. Pair it again at a Mac.',
      'Not applied: you are no longer an owner of studio.',
      'Not applied: studio is set read-only.',
      'Not applied: tasks are switched off on studio.',
      'Not applied: sminos on studio needs an update to take this from here.',
      W.notApplied.fileMissing,
      'Not applied: studio was not reached within 30 days.',
    ]);
    expect(why({ key: 'press-1', state: 'answered', at, refusal: 'switched-off', detail: 'no-record' })).toBe('Not applied: studio no longer shares this task.');
    expect(PRESS_ENDS.map((end) => why({ key: 'press-1', state: 'answered', at, end }))).toEqual(['Not applied: taken back.', 'Not applied: studio was not reached within 30 days.', 'Not applied: studio has not been heard from for 30 days.']);
  });

  it('says a receipt this build cannot read, where the line is held', () => {
    expect(why(receipt({ act: 'done', verdict: 'applied' }))).toBe('studio answered, and this version cannot read the answer. The task below is as studio has it.');
    expect(why(receipt({ act: 'done', verdict: 'applied' }), null)).toBeNull();
    expect(drawnPress(press(receipt({ act: 'done', verdict: 'applied' })), 'studio', 'folded', null)).toMatchObject({ is: 'not-applied', unread: true }); // which the row says apart
    expect(drawnPress(press({ key: 'press-1', state: 'answered', at, refusal: 'read-only' }), 'studio', 'folded', null)).not.toHaveProperty('unread');
  });

  it('draws no `seen`’s answer, and reads an applied verdict as applied', () => {
    expect(why(receipt({ act: 'seen', verdict: 'applied', task: 't7', revision: 4, state: 'open' }), null)).toBeNull();
    const comment = commentLine({ key: KEY, task: 't7', text: 'ok', wake: null });
    expect(why(receipt({ act: 'comment', verdict: 'applied', task: 't7', revision: 4, state: 'open', outcome: 't7.3', told: 'now' }), comment)).toBe('applied');
  });
});
