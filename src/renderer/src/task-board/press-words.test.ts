// What a card draws of a press made at a store's hub (the hosted store's H7, KS5 to KS7, S4, S7, S11): from where the
// part says it stands, its line where the host holds it, and what the memory kept of its answer.
import { describe, expect, it } from 'vitest';
import { PRESS_ENDS, PRESS_REFUSALS } from 'org-protocol';
import type { PressStanding, StorePress } from '@shared/store-host/host';
import { commentLine, deferLine, doneLine, seenLine } from '@shared/task-board/lines';
import type { BoardActLine } from '@shared/task-board/model';
import { BOARD_WORDS as W } from './copy';
import { drawnPress, notAppliedWhy } from './press-words';

const KEY = '00000000-0000-4000-8000-000000000001';
const at = '2026-12-06T10:00:00.000Z';
const done = doneLine({ key: KEY, task: 't7', revision: 3, text: 'paid it', wake: null });
const press = (standing: PressStanding, lines: BoardActLine[] | null = [done]): StorePress<BoardActLine> => ({ key: 'press-1', record: 't7', recorded: at, lines, standing });
const receipt = (verdict: Record<string, unknown>): PressStanding => ({ key: 'press-1', state: 'answered', at, receipt: { v: 1, key: KEY, ...verdict }, verdicts: {} });
type Answered = Extract<PressStanding, { state: 'answered' }>;

describe('drawnPress', () => {
  it('draws an open press with its line, a Cancel while it waits and none once handed', () => {
    expect(drawnPress(press({ state: 'waiting' }), 'studio', 't7', undefined)).toEqual({ is: 'open', key: 'press-1', line: done, cancel: true });
    expect(drawnPress(press({ state: 'handed' }), 'studio', 't7', undefined)).toEqual({ is: 'open', key: 'press-1', line: done, cancel: false });
  });

  it('draws a press of unknown arrival with its line', () => {
    expect(drawnPress(press({ state: 'unknown' }), 'studio', 't7', undefined)).toEqual({ is: 'unknown', key: 'press-1', line: done });
  });

  it('draws nothing of an open press whose lines the host does not hold, nor of any `seen`', () => {
    expect(drawnPress(press({ state: 'waiting' }, null), 'studio', 't7', undefined)).toBeNull();
    const seen = seenLine({ key: KEY, task: 't7', seq: 4 });
    expect(drawnPress(press({ state: 'waiting' }, [seen]), 'studio', 't7', undefined)).toBeNull();
    expect(drawnPress(press({ key: 'press-1', state: 'answered', at, refusal: 'read-only' }, [seen]), 'studio', 't7', 'folded')).toBeNull();
  });

  it('draws a press not applied once its answer was folded, until its note is closed', () => {
    const stale = press(receipt({ act: 'done', verdict: 'stale', task: 't7', revision: 4, state: 'open' }));
    expect(drawnPress(stale, 'studio', 't7', undefined)).toBeNull();
    expect(drawnPress(stale, 'studio', 't7', 'folded')).toEqual({ is: 'not-applied', key: 'press-1', line: done, reason: W.notApplied.stale.done });
    expect(drawnPress(stale, 'studio', 't7', 'closed')).toBeNull();
  });

  it('draws nothing of an applied press: the counts say it (S6)', () => {
    const applied = press(receipt({ act: 'done', verdict: 'applied', task: 't7', revision: 4, state: 'done', outcome: 't7.2', told: 'now' }));
    expect(drawnPress(applied, 'studio', 't7', 'folded')).toBeNull();
  });

  it('draws a press another page made, with no line, only from a receipt that reads as a verdict not applied (S7)', () => {
    expect(drawnPress(press(receipt({ act: 'done', verdict: 'closed', task: 't7', revision: 4, state: 'done' }), null), 'studio', 't7', 'folded')).toEqual({ is: 'not-applied', key: 'press-1', line: null, reason: 'Not applied: already answered at studio' });
    expect(drawnPress(press({ key: 'press-1', state: 'answered', at, refusal: 'read-only' }, null), 'studio', 't7', 'folded')).toBeNull();
    expect(drawnPress(press({ key: 'press-1', state: 'answered', at, end: 'expired' }, null), 'studio', 't7', 'folded')).toBeNull();
    expect(drawnPress(press(receipt({ unreadable: true }), null), 'studio', 't7', 'folded')).toBeNull();
    expect(drawnPress(press(receipt({ act: 'seen', verdict: 'unknown', task: 't7' }), null), 'studio', 't7', 'folded')).toBeNull();
  });
});

describe('notAppliedWhy (KS7)', () => {
  const NOW = Date.parse('2026-12-06T10:00:00.000Z');
  const why = (standing: PressStanding, line: BoardActLine | null = done) => notAppliedWhy(standing as Answered, line, 'studio', 't7', NOW);

  it('says each door verdict in the store’s words, each leading with “Not applied:”, “this Mac” given the Mac’s name', () => {
    expect(why(receipt({ act: 'done', verdict: 'stale', task: 't7', revision: 4, state: 'open' }))).toBe('Not applied: the task changed before your Done arrived. Your note is kept. Read the task again, then choose Done.');
    expect(why(receipt({ act: 'done', verdict: 'closed', task: 't7', revision: 4, state: 'done' }))).toBe('Not applied: already answered at studio');
    expect(why(receipt({ act: 'done', verdict: 'unknown', task: 't7' }))).toBe('Not applied: this task is no longer on studio’s board.');
    expect(why(receipt({ act: 'done', verdict: 'refused', reason: 'key-reused' }))).toBe(W.notApplied.keyReused);
    expect(why(receipt({ act: 'reopen', verdict: 'refused', reason: 'too-many-open' }))).toBe(W.notApplied.tooManyOpen);
    expect(why(receipt({ act: 'reopen', verdict: 'open', task: 't7', revision: 4, state: 'open' }))).toBe('Not applied: t7 was already reopened.');
    expect(why(receipt({ act: 'done', verdict: 'refused', reason: 'file-missing' }))).toBe(W.notApplied.fileMissing);
    expect(why(receipt({ act: 'undefer', verdict: 'open', task: 't7', revision: 4, state: 'open' }))).toBe('applied');
  });

  it('names the day a refused deferral asked for, as the board writes a day, where its line is held', () => {
    const untilPast = receipt({ act: 'defer', verdict: 'refused', reason: 'until-past' });
    expect(why(untilPast, deferLine({ key: KEY, task: 't7', revision: 3, text: '', until: '2026-12-01', wake: null }))).toBe('Not applied: Dec 1 has already come. Pick a later day.');
    expect(why(untilPast)).toBe('Not applied: that day has already come. Pick a later day.'); // the line is no deferral's
    expect(why(untilPast, null)).toBe('Not applied: that day has already come. Pick a later day.');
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
    expect(drawnPress(press(receipt({ act: 'done', verdict: 'applied' })), 'studio', 't7', 'folded')).toMatchObject({ is: 'not-applied', unread: true }); // which the row says apart
    expect(drawnPress(press({ key: 'press-1', state: 'answered', at, refusal: 'read-only' }), 'studio', 't7', 'folded')).not.toHaveProperty('unread');
  });

  it('draws no `seen`’s answer, and reads an applied verdict as applied', () => {
    expect(why(receipt({ act: 'seen', verdict: 'applied', task: 't7', revision: 4, state: 'open' }))).toBeNull();
    const comment = commentLine({ key: KEY, task: 't7', text: 'ok', wake: null });
    expect(why(receipt({ act: 'comment', verdict: 'applied', task: 't7', revision: 4, state: 'open', outcome: 't7.3', told: 'now' }), comment)).toBe('applied');
  });
});
