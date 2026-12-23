// An asynchronous ask's answer in landing 1's readers (UX wave U3b, at the cascade of the coming master; board ticket
// 711's security fix). The message that carries an ask's answers holds no text the model wrote: a question by its
// number, a picked option as `option <k>`, the block's `question` empty (`askSteerText`); a session read now may still
// hold an earlier build's message (`earlierAskSteerText`). Every reader of landing 1 that takes a person's message reads
// either form alike: never the person's own words, never a turn-opening prompt of theirs, never an answer block. Each case
// goes through the real derivation, the envelope written by the real writer; questions and answers are invented.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { askSteerText } from '@shared/maws/ask';
import type { AskAnswer, AskQuestion } from '@shared/maws/tools';
import { earlierAskSteerText } from '../../../../test/support/ask-steer';
import { answerActionsOf, answerMarkdownOf } from './model/answer-actions';
import { rowsOf, withAllExpanded } from './model/derive';
import { turnId as turnIdOf } from './model/keys';
import { applyEvents, createState, type TranscriptState } from './model/reduce';
import type { Row } from './model/rows';
import { builder, uuid, type Builder } from './model/test-events';

type Writer = (askId: string, questions: readonly AskQuestion[], answers: readonly AskAnswer[]) => string;
const FORMS: [string, Writer][] = [['this build’s form', askSteerText], ['an earlier build’s form', earlierAskSteerText]];
const LAYOUT: AskQuestion = { id: 'q1', question: 'Which layout should the page use?', header: 'Layout', modality: 'choice', options: [{ label: 'Grid' }, { label: 'List' }] };
const ASK = 'toolu_ask_layout';
const envelope = (write: Writer) => write(ASK, [LAYOUT], [{ id: 'q1', question: LAYOUT.question, status: 'answered', value: ['Grid'] }]);
const REPLY = '<message>Grid it is: the page now lays its cards out in a grid.</message>';

// the plain transcript with every turn's work open
const stateOf = (events: SessionEvent[]): TranscriptState => withAllExpanded(applyEvents(createState(null, null), events));
const users = (rows: readonly Row[]) => rows.filter((row): row is Extract<Row, { kind: 'user' }> => row.kind === 'user');

/** The ask raised in the person's first turn, without a wait; its answers then open the next turn, which replies. */
function answeredSession(write: Writer, then?: (b: Builder) => void): SessionEvent[] {
  const b = builder();
  b.turn('u0', 'Plan the landing page.');
  b.toolUse(ASK, 'mcp__maws__ask', { blocking: false, questions: [LAYOUT] });
  b.result(ASK, [{ type: 'text', text: JSON.stringify({ status: 'asked', askId: ASK }) }]);
  b.text('m0', 0, '<message>I asked which layout the page should use.</message>');
  b.end(['u0']);
  b.turn('u1', envelope(write));
  b.text('m1', 0, REPLY);
  then?.(b);
  b.end(['u1']);
  return b.events;
}

describe.each(FORMS)('an ask’s answers, %s', (_, write) => {
  it('open a turn with no prompt of the person’s: no bubble, no prompt stop, the action row under the reply, Copy the reply alone', () => {
    const state = stateOf(answeredSession(write));
    const rows = rowsOf(state);
    expect(users(rows).map((row) => row.text)).toEqual(['Plan the landing page.']);
    expect([...answerActionsOf(rows).values()]).toEqual([{ turnId: turnIdOf.ofMessage(uuid('u1')), rewindTo: null, fork: true }]);
    expect(answerActionsOf(rows).has(rows.find((row) => row.kind === 'assistant_text' && row.markdown.includes('I asked'))!.id)).toBe(false);
    expect(answerMarkdownOf(state, turnIdOf.ofMessage(uuid('u1')))).toBe(REPLY);
  });

  it('rewound to, give the boundary no words of the person’s', () => {
    const events = answeredSession(write, (b) => void b.emit('boundary.rewind', { targetMessageUuid: uuid('u1'), precedingAssistantUuid: uuid('m0-u0'), prefillText: envelope(write) }));
    const boundary = rowsOf(stateOf(events)).find((row) => row.kind === 'boundary' && row.boundaryKind === 'rewind');
    expect(boundary).toMatchObject({ detail: '' });
  });
});
