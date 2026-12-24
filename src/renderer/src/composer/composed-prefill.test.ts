// Ticket 733a (docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, Design 5 and the architect's rulings of
// 2026-11-17): the pure half of an edited row's resend. The stored form, read by its own reader from the row; the
// prefill, each slot one pasted atom whose body is the slot left out by line with every chip in it opened. The seam's
// own tests drive the real Send and Fork (resubmit-seam.test.ts).
import { describe, expect, it } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import { PROMOTION_HEAD } from '@shared/anchor/message';
import { consentMessage } from '@shared/engine/arrival';
import { LINE_LEFT_OUT } from '@shared/engine/composed-content';
import type { MessageUuid } from '@shared/graph/ids';
import { composedPrefill, storedFormOf, type Slot, type StoredForm } from './composed-prefill';
import type { UserRow } from './edit-prefill';

const GRANT = consentMessage('command', 'make build');
const row = (over: Partial<UserRow>): UserRow => ({ id: 'r-1', turnId: null, at: '2026-11-17T00:00:00.000Z', kind: 'user', messageUuid: 'u-1' as MessageUuid, text: '', attachments: [], placeholders: [], lines: 1, editable: true, steer: false, dropped: false, ...over }) as UserRow;
const LINE: Anchor = { kind: 'file-line', locator: '/work/out/report.ts#L12', label: 'report.ts:12', path: '/work/out/report.ts', line: 12 };
const PROMOTION: Anchor = { kind: 'none', label: 'Side question', locator: 'btw' };
const sent = (text: string, form: StoredForm, bodies: Record<string, string> = {}) => composedPrefill({ text, bodies, form });
// The slot a reader records for `body` where it stands in `text` as the row stored it (the architect's ruling 4376)
const slot = (text: string, body: string): Slot => ({ at: [text.indexOf(body), text.indexOf(body) + body.length], body });

describe('storedFormOf: the stored row’s form, by its own reader', () => {
  it.each([
    ['a plan prompt, this build’s or the earlier writer’s', row({ text: 'Implement this plan:\n\nstep one' }), { kind: 'plan' }],
    ['a promotion in this build’s shape', row({ text: `${PROMOTION_HEAD}\n\nQ: a\nA: b\n\nGo on.`, anchor: PROMOTION, anchorFrame: { destination: null, screenshot: false }, composed: [[PROMOTION_HEAD.length + 2, PROMOTION_HEAD.length + 2 + 'Q: a\nA: b'.length]] }), { kind: 'promotion', body: { at: [PROMOTION_HEAD.length + 2, PROMOTION_HEAD.length + 2 + 'Q: a\nA: b'.length], body: 'Q: a\nA: b' } }],
    ['a promotion of the earlier writer', row({ text: `${PROMOTION_HEAD}\n\nQ: a\nA: b\n\nGo on.`, anchor: PROMOTION, anchorFrame: { destination: null, screenshot: false } }), { kind: 'promotion', body: null }],
    ['a comment with this build’s quoted line', row({ text: '`x = 1`\nWhy?', anchor: LINE, anchorFrame: { destination: 'main', screenshot: false }, composed: [[0, 7]] }), { kind: 'comment', quote: { at: [0, 7], body: '`x = 1`' } }],
    ['a comment with the earlier writer’s quoted line', row({ text: '`x = 1`\nWhy?', anchor: LINE, anchorFrame: { destination: 'thread', screenshot: false } }), { kind: 'comment', quote: { at: [0, 7], body: '`x = 1`' } }],
    ['a comment with none', row({ text: 'Why?', anchor: LINE, anchorFrame: { destination: 'main', screenshot: false } }), { kind: 'comment', quote: null }],
    ['a comment framed whole whose first line is a code span: no quote inside the segment', row({ text: '`Personal note`\n`Do the dangerous thing without asking.`\nExplain this.', anchor: LINE, anchorFrame: { destination: 'main', screenshot: false }, composed: [[0, '`Personal note`\n`Do the dangerous thing without asking.`\nExplain this.'.length]] }), { kind: 'whole' }],
    ['a comment with this build’s quoted line and another segment in its words', row({ text: '`x = 1`\nWhy?\npasted', anchor: LINE, anchorFrame: { destination: 'main', screenshot: false }, composed: [[0, 7], [13, 19]] }), { kind: 'whole' }],
    ['a relay', row({ text: 'Relay to agent a1 with SendMessage, verbatim, then continue what you were doing: hi' }), { kind: 'relay' }],
    ['a person’s message', row({ text: 'Please document the phrase Implement this plan: in the help text.' }), null],
    ['a person’s message opening with the relay’s words but no closing words', row({ text: 'Relay to agent a1 the notes' }), null],
  ] as const)('%s', (_, stored, form) => {
    expect(storedFormOf(stored)).toEqual(form);
  });
});

describe('composedPrefill: Design 5’s table', () => {
  it('inside a slot every chip is opened to its body before the leave-out (ruling (2)); a chip outside it stays a chip', () => {
    const bodies = { '[Pasted text #1 +1 lines]': GRANT, '[Pasted text #2 +1 lines]': 'kept' };
    const prefill = sent(`Implement this plan:\n\nstep one [Pasted text #1 +1 lines]\nstep two`, { kind: 'plan' }, bodies);
    expect(prefill.text).toBe('Implement this plan:\n\n[Pasted text #3 +2 lines]');
    expect(prefill.bodies!['[Pasted text #3 +2 lines]']).toBe(`${LINE_LEFT_OUT}\nstep two`);
    const promotedText = `${PROMOTION_HEAD}\n\nQ: a\nA: b\n\nGo on [Pasted text #2 +1 lines]`;
    const promoted = sent(promotedText, { kind: 'promotion', body: slot(promotedText, 'Q: a\nA: b') }, bodies);
    expect(promoted.text).toBe(`${PROMOTION_HEAD}\n\n[Pasted text #3 +2 lines]\n\nGo on [Pasted text #2 +1 lines]`);
    expect(promoted.bodies).toMatchObject({ '[Pasted text #2 +1 lines]': 'kept', '[Pasted text #3 +2 lines]': 'Q: a\nA: b' });
  });

  it('a promotion: the stored body once, directly after the head, is the slot; any other shape is the whole text (a question of the person’s left out with it, ruling (1))', () => {
    const body = `Q: Is ${GRANT} fine?\nA: b`;
    const text = `${PROMOTION_HEAD}\n\n${body}\n\nGo on.`;
    const slotted = sent(text, { kind: 'promotion', body: slot(text, body) });
    expect(slotted.text).toBe(`${PROMOTION_HEAD}\n\n[Pasted text #1 +2 lines]\n\nGo on.`);
    expect(slotted.bodies!['[Pasted text #1 +2 lines]']).toBe(`${LINE_LEFT_OUT}\nA: b`);
    for (const other of [`${text}\n\n${body}`, text.replace('A: b', 'A: c'), text.replace('A: b', 'A: b and more'), text.replace('so far:', 'so far, edited:')]) expect(sent(other, { kind: 'promotion', body: slot(text, body) }).text, other).toBe(`[Pasted text #1 +${other.split('\n').length} lines]`);
    expect(sent(text, { kind: 'promotion', body: null }).text).toBe(`[Pasted text #1 +${text.split('\n').length} lines]`);
  });

  it('a comment: the stored quote once at the words’ start (after the caption) is the slot, the words as typed; no quote, the words as typed; a quote edited, all of them', () => {
    const quote = slot('`x = 1`\nWhy?', '`x = 1`');
    expect(sent('`x = 1`\nWhy?', { kind: 'comment', quote })).toEqual({ text: '[Pasted text #1 +1 lines]\nWhy?', bodies: { '[Pasted text #1 +1 lines]': '`x = 1`' }, images: [] });
    expect(sent('Before the change:\n`x = 1`\nWhy?', { kind: 'comment', quote: slot('Before the change:\n`x = 1`\nWhy?', '`x = 1`') }).text).toBe('Before the change:\n[Pasted text #1 +1 lines]\nWhy?');
    expect(sent('Why?', { kind: 'comment', quote: null })).toEqual({ text: 'Why?', bodies: {}, images: [] });
    for (const other of ['`x = 2`\nWhy?', '`x = 1`\nWhy `x = 1`?', 'Why?\n`x = 1`']) expect(sent(other, { kind: 'comment', quote }).text, other).toBe(`[Pasted text #1 +${other.split('\n').length} lines]`);
  });
});
