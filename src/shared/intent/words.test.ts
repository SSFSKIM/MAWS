// RW6: what a message's line says and offers (./words.ts), where that is worked out rather than looked up.
import { describe, expect, it } from 'vitest';
import { BACK_WORDS, lineButtons, STOPPED_THERE, STOPPED_WORDS, waitsWords } from './words';

describe('until when a message waits', () => {
  const said = (until: Date, now: Date) => waitsWords('mini', until.getTime(), now.getTime()).replace(/^Waits for mini until /, '');
  const dayOf = (words: string) => (words.startsWith('tomorrow, ') ? 'tomorrow' : /^\d/.test(words) ? 'today' : 'dated');

  // the defect: the day is counted as 24 hours, so a time after midnight reads today's, or a day of 23 or 25 hours is passed over
  it('is named by the day it falls on, whatever the hours between', () => {
    expect(dayOf(said(new Date(2026, 11, 28, 23, 59), new Date(2026, 11, 28, 0, 1)))).toBe('today');
    expect(dayOf(said(new Date(2026, 11, 29, 0, 1), new Date(2026, 11, 28, 23, 59)))).toBe('tomorrow');
    expect(dayOf(said(new Date(2026, 11, 29, 14, 5), new Date(2026, 11, 28, 14, 5)))).toBe('tomorrow');
    expect(dayOf(said(new Date(2027, 0, 1, 9, 0), new Date(2026, 11, 31, 9, 0)))).toBe('tomorrow');
    for (const [month, day] of [[2, 8], [9, 25], [10, 1], [2, 29]]) expect(dayOf(said(new Date(2026, month!, day! + 1, 14, 5), new Date(2026, month!, day!, 14, 5))), `${month}/${day}`).toBe('tomorrow');
    expect(dayOf(said(new Date(2026, 11, 30, 0, 1), new Date(2026, 11, 28, 23, 59))), 'the day after').toBe('dated');
  });
});

describe('what a person can do', () => {
  const offers = (stands: Parameters<typeof lineButtons>[0]['stands'], over: object = {}, mayWait = true) => lineButtons({ stands, text: 'hi', waitable: false, ...over }, mayWait);

  // the defect: words that can't be sent later as they are, or a machine that can be reached, offer to wait all the same
  it('is to wait only where main and the window both say so, in the place of Send again', () => {
    expect(offers('not-sent', { waitable: true })).toEqual(['wait', 'edit']);
    expect(offers('not-sent', { waitable: true }, false)).toEqual(['again', 'edit']);
    expect(offers('not-sent')).toEqual(['again', 'edit']);
    expect(offers('unknown', { waitable: true }), 'it may have arrived').toEqual(['again', 'dismiss']);
  });

  // The defect: “would stop to ask for approval as soon as it starts” with Send again beside it, which could only say so again
  it('is no Send again where the reason has to be put right first, and is where it passes by itself', () => {
    const same = (code: string) => offers('not-sent', { code });
    for (const code of ['read-only', 'mode', 'config', 'transcript', 'protected', 'cwd', 'archived', 'trust', 'older', 'no-wake', 'unsupported', 'not-offered', 'grade', 'ceiling']) expect(same(code), code).toEqual(['edit']);
    for (const code of ['busy', 'relay', 'start-failed', 'elsewhere', 'moved']) expect(same(code), code).toEqual(['again', 'edit']);
    expect(offers('not-sent', { code: 'mode', text: null })).toEqual(['dismiss']);
  });

  // RW10 G2. The defect: a press that is refused for want of a choice offers only the same press again
  it('is Resume & send where a person had stopped the session there, whether it waited or was just pressed', () => {
    expect(offers('not-sent', { code: STOPPED_THERE })).toEqual(['resume', 'edit']);
    expect(offers('asks', { machine: 'mini', why: STOPPED_WORDS('mini') })).toEqual(['resume', 'edit']);
    expect(offers('asks', { machine: 'mini', why: BACK_WORDS('mini') })).toEqual(['send', 'edit']);
  });

  // the defect: words nobody can read are offered to send or to edit
  it('is only to let it go where its words can’t be read', () => {
    for (const stands of ['not-sent', 'unknown', 'asks', 'waits'] as const) expect(offers(stands, { text: null, waitable: true })).toEqual([stands === 'waits' ? 'cancel' : 'dismiss']);
  });
});
