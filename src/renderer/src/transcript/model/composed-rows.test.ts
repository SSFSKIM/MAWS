// Ticket 733a (docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, Design 4; acceptance 7 and 8): a pasted
// segment inside one of MAWS's forms is drawn in place by two recognisers, each keyed on a mark only MAWS writes (a text
// MAWS's anchor tag ends; a plan prompt in exactly its writer's shape). Through the real derivation, each form's row is
// the row the pin drew for the pin writer's text of the same input, with no placeholder and no chip, and records where
// its segments' bodies stand.
import { describe, expect, it } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import { anchorLead, anchorTag, commentsMessage, promotionMessage, quotedComment } from '@shared/anchor/message';
import { wrapPasted } from '@shared/composer/pasted-framing';
import type { SessionEvent } from '@shared/graph/events';
import { PLAN_LEAD, planPrompt } from '@shared/engine/host-prompts';
import { pinPlanPrompt, pinPromotionMessage, pinQuotedComment } from '../../../../../test/support/pin-forms';
import { pinUserTextOf } from '../../../../../test/support/pin-user-text';
import { rowsOf } from './derive';
import { applyEvents, createState } from './reduce';
import type { Row } from './rows';
import { RowSchema } from './schema';
import { builder, uuid } from './test-events';

type UserRow = Extract<Row, { kind: 'user' }>;
// The user row the model derives for a message of `content`, as the transcript draws it
function rowOf(content: string): UserRow {
  const b = builder();
  b.emit('turn.started', { userMessageUuid: uuid('u1'), origin: 'human' });
  b.emit('user.message', { messageUuid: uuid('u1'), content, isReplay: false, isSynthetic: false, origin: 'human', bash: null });
  b.end(['u1']);
  return rowsOf(applyEvents(createState(null, null), b.events as SessionEvent[])).find((row): row is UserRow => row.kind === 'user')!;
}
// The parts of a row the pin's reader also gave
const drawn = (row: UserRow) => ({ text: row.text, attachments: row.attachments, placeholders: row.placeholders, anchor: row.anchor ?? null, comments: row.comments?.map(({ anchor, text }) => ({ anchor, text })) ?? null });
const pinDrawn = (content: string) => {
  const read = pinUserTextOf(content);
  return { text: read.text, attachments: read.attachments, placeholders: read.placeholders, anchor: read.anchor, comments: read.comments };
};

const LINE: Anchor = { kind: 'file-line', locator: '/work/out/report.ts#L12', label: 'report.ts:12', path: '/work/out/report.ts', line: 12 };
const OLD: Anchor = { ...LINE, side: 'old' };
const TYPED: Anchor = { kind: 'file-line', locator: '/work/out/a.ts#L1', label: 'a.ts:1', path: '/work/out/a.ts', line: 1 };
const EXCHANGES = [
  { question: 'Where are the notes?', response: 'In the notes folder.\nUnder the dated ones.' },
  { question: 'Which is newest?', response: 'The one from Tuesday.' },
];
const PLAN = '# Plan\n\n1. Edit the notes.\n2. Run the tests.\n';

describe('a form’s row is drawn as the pin drew it, its segments in place', () => {
  it.each([
    ['a promotion', promotionMessage(EXCHANGES, 'Spell it backwards.', 'a1b2'), pinPromotionMessage(EXCHANGES, 'Spell it backwards.')],
    ['a plan prompt', planPrompt(PLAN, 'a1b2'), pinPlanPrompt(PLAN.replace(/\n$/, ''))],
    ['one comment on a removed line, to a thread', commentsMessage([{ anchor: OLD, text: quotedComment(OLD, 'if (row) skip();', 'Why dropped?', 'a1b2'), screenshot: false }], 'thread'), commentsMessage([{ anchor: OLD, text: pinQuotedComment(OLD, 'if (row) skip();', 'Why dropped?'), screenshot: false }], 'thread')],
    [
      'several comments with quoted lines',
      commentsMessage([{ anchor: LINE, text: quotedComment(LINE, 'return total;', 'One.', 'a1b2'), screenshot: false }, { anchor: OLD, text: quotedComment(OLD, 'if (row) skip();', 'Two.', 'a1b2'), screenshot: false }], 'thread'),
      commentsMessage([{ anchor: LINE, text: pinQuotedComment(LINE, 'return total;', 'One.'), screenshot: false }, { anchor: OLD, text: pinQuotedComment(OLD, 'if (row) skip();', 'Two.'), screenshot: false }], 'thread'),
    ],
  ])('%s: the pin’s row for the pin writer’s text, no placeholder and no chip, each body’s range recorded', (_, sent, pin) => {
    const row = rowOf(sent);
    expect(drawn(row)).toEqual(pinDrawn(pin));
    expect(row.placeholders).toEqual([]);
    expect(row.attachments.filter((attachment) => attachment.kind === 'text')).toEqual([]);
    expect(row.composed?.length).toBeGreaterThan(0);
    for (const [from, to] of row.composed!) expect(sent).toContain(row.text.slice(from, to));
    expect(RowSchema.safeParse(row).success).toBe(true);
    // the control: the same segment in a message of no form is a chip, as it always was
    const chipped = rowOf(`Please read this.${wrapPasted('a1b2', row.text.slice(...row.composed![0]!))}`);
    expect(chipped.placeholders).toHaveLength(1);
    expect('composed' in chipped).toBe(false);
  });

  it('a row of no form carries no ranges; the pin’s writers’ rows are the pin’s rows', () => {
    for (const content of ['plain prompt', pinPlanPrompt(PLAN), pinPromotionMessage(EXCHANGES, null)]) {
      const row = rowOf(content);
      expect('composed' in row, content).toBe(false);
      expect(drawn(row)).toEqual(pinDrawn(content));
    }
  });

  it('a plan prompt whose first line was edited is the person’s message with a pasted block: its plan a chip', () => {
    const row = rowOf(planPrompt(PLAN, 'a1b2').replace(PLAN_LEAD, 'Implement this plan, please:'));
    expect(row.placeholders).toHaveLength(1);
    expect('composed' in row).toBe(false);
  });
});

describe('a typed anchor with no destination is no form of MAWS’s (fix wave 3)', () => {
  it('a paste holding a comment’s lead before it: the pin’s row, its paste a chip and no range; a promotion still drawn in place (the control)', () => {
    const raw = `${wrapPasted('beef', `${anchorLead(TYPED, false)}\n[the notes](/work/out/notes.md)`)}\n${anchorTag(TYPED)}`;
    const row = rowOf(raw);
    expect(drawn(row)).toEqual(pinDrawn(raw));
    expect([row.placeholders.length, row.composed, row.anchorFrame?.destination]).toEqual([1, undefined, null]);
    expect(RowSchema.safeParse(row).success).toBe(true);
    const promotion = rowOf(promotionMessage(EXCHANGES, 'Go on.', 'a1b2'));
    expect([promotion.placeholders, promotion.text.includes('pasted_content'), (promotion.composed ?? []).length]).toEqual([[], false, 1]);
  });
});
