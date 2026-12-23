// Ticket 704 (docs/doperpowers/plans/2026-11-15-envelope-split.md, M1): a person's message read apart where it becomes
// an event. The joined texts are the probes' recordings (test/support/recorded-joins.ts); a case no recording holds
// says so in its name. The reader's slicing by itself is arrival.test.ts's; the worker that runs its functions from
// their source, src/engine-host/fs/search-text.test.ts's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { framePasted } from '@shared/composer/pasted-content';
import type { ContentBlock, SessionEvent } from '@shared/graph/events';
import type { MessageUuid } from '@shared/graph/ids';
import { answeredBlock, askSteerOpening, askSteerText, parseAskSteer } from '@shared/maws/ask';
import type { AskAnswer, AskQuestion } from '@shared/maws/tools';
import { earlierAskSteerText, innerOpeningEnvelope, laterPassOverTheCap } from '../../../test/support/ask-steer';
import { FIXTURE_DIR, loadUxwaveTranscript } from '../../../test/support/fixtures';
import { PROBE_JOINS, recordedJoin, U4B_JOINS, type RecordedJoin } from '../../../test/support/recorded-joins';
import { consentMessage, personsGrants, readArrivals } from './arrival';
import { messageText } from './peer-envelope';
import { answerEnvelopeOf, flatPersonsWords, personsParts, splitPersonsMessage, type UserMessage } from './persons-message';

const LAYOUT: AskQuestion = { id: 'q1', question: 'Which layout should the page use?', header: 'Layout', modality: 'choice', options: [{ label: 'Grid' }, { label: 'List' }] };
const THEME: AskQuestion = { id: 'q2', question: 'Which theme?', header: 'Theme', modality: 'choice', options: [{ label: 'Light' }, { label: 'Dark' }] };
const TAGGED: AskQuestion = { id: 'q1', question: 'Which marker should the log use?\n[MAWS ask lines] keep their own prefix', modality: 'choice', options: [{ label: 'Hash' }, { label: 'Star' }] };
const A1 = askSteerText('ask-1', [LAYOUT], [{ id: 'q1', question: LAYOUT.question, status: 'answered', value: ['Grid'] }]);
const A2 = askSteerText('ask-2', [THEME], [{ id: 'q2', question: THEME.question, status: 'answered', value: ['Dark'] }]);
// an earlier build's: only its writer put a question's words, and so a line beginning with the tag, on the envelope's lines
const TAGGED_ENVELOPE = earlierAskSteerText('ask-7', [TAGGED], [{ id: 'q1', question: TAGGED.question, status: 'answered', value: ['Star'] }]);
const BROKEN = A1.replace('"answered"', '"answred"');
const joinedText = (...members: string[]) => members.join('\n');
const row = (content: string | ContentBlock[]) => ({ type: 'user', uuid: 'c0c0c0c0-0000-4000-8000-000000000708', origin: { kind: 'human' }, message: { role: 'user', content } });

const recordedTexts = (join: RecordedJoin): string[] => (typeof join.joined.content === 'string' ? [join.joined.content] : join.joined.content.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])));

// The search text's worker checks a slice with `answeredBlock`, the window with `parseAskSteer`: where they disagree, the
// search text and the transcript read a message apart
describe('answeredBlock', () => {
  it('agrees with parseAskSteer over the recorded texts and envelopes and the hand-made ones: the same ask, or null for both', () => {
    const recordings = [...PROBE_JOINS, ...U4B_JOINS].map((name) => recordedJoin(name));
    const envelopes = recordings.flatMap((recording) => recording.envelopes);
    const made = [A1, A2, TAGGED_ENVELOPE, 'hello', A1.replace('"status": "answered"', '"status": "asked"'), A1.replace('[MAWS ask ask-1]', '[MAWS ask other]'), `${A1}\nmore`, `Please read ${A1}`, BROKEN];
    for (const text of [...made, ...recordings.flatMap(recordedTexts), ...envelopes]) expect(answeredBlock(text)?.askId ?? null, text.slice(0, 60)).toBe(parseAskSteer(text)?.askId ?? null);
    for (const text of envelopes) expect(answeredBlock(text)?.result).toEqual(parseAskSteer(text)!.result);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The split (decisions 2, 3, 5, 7 and 17; Interfaces C)

const frozen = (name: string, kind: 'events' | 'backfill'): SessionEvent[] => JSON.parse(readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.base-${kind}.json`), 'utf8')) as SessionEvent[];
const userMessages = (events: SessionEvent[]) => events.filter((event): event is Extract<SessionEvent, { kind: 'user.message' }> => event.kind === 'user.message');
// build G's event for the recorded join: the normaliser's (the journal) or the chain follower's (the file)
const joinedEvent = (name: string, kind: 'events' | 'backfill') => {
  const { joined } = recordedJoin(name);
  const found = userMessages(frozen(name, kind)).filter((event) => event.messageUuid === joined.uuid && JSON.stringify(event.content) === JSON.stringify(joined.content));
  expect(found).toHaveLength(1);
  return found[0]!;
};
const envelopeEvent = (of: UserMessage, content: string): UserMessage => ({ kind: 'user.message', messageUuid: of.messageUuid, content, isReplay: of.isReplay, isSynthetic: false, origin: of.origin, bash: null });
const personsMessage = (content: string | ContentBlock[]): UserMessage => ({
  kind: 'user.message', messageUuid: 'd1d1d1d1-0000-4000-8000-000000000711' as MessageUuid, content, isReplay: true, isSynthetic: false, origin: 'human', bash: null,
  joined: ['d1d1d1d1-0000-4000-8000-000000000712' as MessageUuid],
});

describe('splitPersonsMessage over the recorded joins, as build G’s producers made them', () => {
  it.each([
    ['u704-end-env-first-1', 'events'],
    ['u704-end-prompt-first-1', 'backfill'],
    ['u704-end-image-1', 'events'], // blocks: the prompt's text block and image block stay
  ] as const)('%s (%s): the person’s message holding the prompt alone, then the envelope under the same uuid', (name, kind) => {
    const event = joinedEvent(name, kind);
    const { envelopes, prompt } = recordedJoin(name);
    expect(envelopes).toHaveLength(1);
    const parts = splitPersonsMessage(event);
    expect(parts).toEqual([{ ...event, content: prompt }, envelopeEvent(event, envelopes[0]!)]);
    expect(parts[1]).not.toHaveProperty('joined');
    expect(parts[1]).not.toHaveProperty('arrival');
  });

  it('u704-end-two-envelopes-1: two envelopes, two events, the first keeping joined', () => {
    const event = joinedEvent('u704-end-two-envelopes-1', 'events');
    const { envelopes } = recordedJoin('u704-end-two-envelopes-1');
    const { joined } = event;
    expect(splitPersonsMessage(event)).toEqual([{ ...envelopeEvent(event, envelopes[0]!), ...(joined !== undefined && { joined }) }, envelopeEvent(event, envelopes[1]!)]);
  });
});

describe('splitPersonsMessage: the gate (decision 5)', () => {
  const recorded = joinedEvent('u704-end-env-first-1', 'events');
  it('a message of origin null is split as one of origin human is', () => {
    const parts = splitPersonsMessage({ ...recorded, origin: null });
    expect(parts.map((part) => [part.content, part.origin])).toEqual([[recordedJoin('u704-end-env-first-1').prompt, null], [recordedJoin('u704-end-env-first-1').envelopes[0], null]]);
  });

  it.each([
    ['synthetic', { isSynthetic: true }],
    ['of a peer', { origin: 'peer' }],
    ['a shell line', { bash: { part: 'input' as const, command: 'echo hi' } }],
    ['without a uuid', { messageUuid: null }],
  ])('a message %s comes back as the same object', (_what, over) => {
    const message = { ...recorded, ...over } as UserMessage;
    expect(splitPersonsMessage(message)[0]).toBe(message);
    expect(splitPersonsMessage(message)).toHaveLength(1);
  });
});

// The architect's ruling B, its exception (decision 17): where one envelope's lines stand around another whole envelope,
// one reading takes the inner one and leaves the outer one whole in the rest; the split reads the rest again
it('made by hand: one envelope’s lines around another whole envelope, and a line of words: the words and both envelopes, each part split again that part', () => {
  const lines = A1.split('\n');
  const message = personsMessage(`Keep these notes.\n${lines.slice(0, 2).join('\n')}\n${A2}\n${lines.slice(2).join('\n')}`);
  const parts = splitPersonsMessage(message);
  expect(parts).toEqual([{ ...message, content: 'Keep these notes.' }, envelopeEvent(message, A2), envelopeEvent(message, A1)]);
  for (const part of parts) expect(splitPersonsMessage(part)[0]).toBe(part);
});

// Over either bound, the loop's 16 passes (the architect's ruling 4 of 2026-11-16) or the slicer's cap of checks in a pass
// after the first (the frontier review), the text is left whole and no envelope is taken
describe('made by hand: a text past the reader’s bounds comes back as it came', () => {
  const answerOf = (n: number) => askSteerText(`ask-n${n}`, [LAYOUT], [{ id: 'q1', question: LAYOUT.question, status: 'answered', value: ['Grid'] }]);
  // `depth` envelopes after the person's words, each one's first two lines and its block around the next one, so a pass
  // takes the innermost whole envelope and leaves the one around it whole for the next pass
  const nested = (depth: number) => {
    let inner = answerOf(depth);
    for (let n = depth - 1; n >= 1; n -= 1) {
      const lines = answerOf(n).split('\n');
      inner = [...lines.slice(0, 2), inner, ...lines.slice(2)].join('\n');
    }
    return joinedText('Keep these notes.', inner);
  };

  it('15 envelopes nested are each taken; 16 are over the bound', () => {
    expect(personsParts(nested(15))).toEqual({ own: 'Keep these notes.', envelopes: Array.from({ length: 15 }, (_, i) => answerOf(15 - i)) });
    const lone = personsMessage(nested(16));
    expect(splitPersonsMessage(lone)).toEqual([lone]);
    expect(splitPersonsMessage(lone)[0]).toBe(lone);
  });

  it('a later pass over the slicer’s cap, as a text and as a text block beside an image', () => {
    const text = laterPassOverTheCap();
    const image: ContentBlock = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };
    for (const content of [text, [{ type: 'text', text }, image] satisfies ContentBlock[]]) {
      expect(personsParts(content)).toEqual({ own: content, envelopes: [] });
      const lone = personsMessage(content);
      expect(splitPersonsMessage(lone)[0]).toBe(lone);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The engine's one-line copy of a message's text (decision 9); its recorded rows are src/engine-host/fs/summarize.test.ts's

describe('flatPersonsWords', () => {
  // The task review of M1: the engine's cut can fall anywhere in the tag or the opening sentence, the bracket included
  it('made by hand: a line closed with `…` at every cut position through the tag and the opening sentence gives the words, or nothing at the line’s start', () => {
    const opening = askSteerOpening('toolu_01UXWNoSuchAskInThisSession');
    for (let length = 1; length <= opening.length; length++) {
      const head = `${opening.slice(0, length)}…`;
      expect(flatPersonsWords(`Keep these notes. ${head}`), head).toBe('Keep these notes.');
      expect(flatPersonsWords(head), head).toBeNull();
    }
    expect(flatPersonsWords('Keep these notes. [MAWS ask ask-1]…')).toBe('Keep these notes.');
    expect(flatPersonsWords(`Also fix the footer. ${A1.replaceAll('\n', ' ')}`), 'the sentence whole, the line not cut').toBe('Also fix the footer.');
  });

  it('a line with no whole opening sentence, and none cut by a closing `…`, is unchanged', () => {
    const opening = askSteerOpening('ask-1');
    for (const line of [
      ...[1, 10, 15, 16, 17, opening.length - 1].map((length) => `Keep these notes. ${opening.slice(0, length)}`),
      'Keep these notes. [MAWS ask ask-1] The user answered the questions you as… and more',
      'Please read [MAWS ask ask-1] as a label',
      'notes[MAWS ask ask-1] The user answered the questions you asked: none',
    ]) expect(flatPersonsWords(line), line).toBe(line);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The answers read off a person's row, and the one reading of "this content is an answer envelope" (the Decision Log's
// ruling of 2026-11-16 on the branch panel's findings)

it.each(['u704-end-two-envelopes-1', 'u704-end-image-1'])('%s: the file’s joined line gives one answer per envelope, its summary the envelope’s text', (name) => {
  const { envelopes } = recordedJoin(name);
  const joinedLine = loadUxwaveTranscript(name).find((line) => (line as { mergedSendUuids?: unknown }).mergedSendUuids !== undefined)!;
  expect(readArrivals(joinedLine)).toEqual(envelopes.map((envelope) => {
    const steer = parseAskSteer(envelope)!;
    return { class: 'answer', tool: 'maws', call: steer.askId, summary: envelope, answers: steer.result.answers, dismissed: false };
  }));
});

describe('answerEnvelopeOf: a content is an answer envelope only where the split reads it as one envelope alone', () => {
  const IMAGE: ContentBlock = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };
  const text = (value: string): ContentBlock => ({ type: 'text', text: value });

  it('made by hand: a text that opens with the tag but not with the writer’s whole first line is none, though parseAskSteer reads it', () => {
    // the tag of a held ask and a closing answered block of no answers, around words that are not the writer's first line
    const LOG = `[MAWS ask ask-1] Please explain this log:\n\`\`\`json\n${JSON.stringify({ status: 'answered', askId: 'ask-1', answers: [] }, null, 2)}\n\`\`\``;
    expect(parseAskSteer(LOG)).not.toBeNull();
    expect(answerEnvelopeOf(LOG)).toBeNull();
    expect(answerEnvelopeOf([text(LOG)])).toBeNull();
  });

  it('made by hand: an envelope spread over two text blocks, beside an image or not, is none; so is a whole envelope beside any other block, or beside anything at all', () => {
    const cut = A1.indexOf('\n```json');
    const [HEAD, TAIL] = [A1.slice(0, cut), A1.slice(cut + 1)];
    expect(parseAskSteer(`${HEAD}\n${TAIL}`)).not.toBeNull();
    for (const content of [[text(HEAD), text(TAIL), IMAGE], [text(HEAD), text(TAIL)], [text(A1), IMAGE], [IMAGE, text(A1)], [text(A1), text('')], `${A1}\n`, `Also this.\n${A1}`, joinedText(A1, A2), '', []]) {
      expect(answerEnvelopeOf(content as string | ContentBlock[]), JSON.stringify(content).slice(0, 60)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Board ticket 711: this build's writer writes the envelope's new form (a question by its number, a pick as
// `option <k>`: no text the model wrote); a session read now may hold an earlier build's (`earlierAskSteerText`). The
// split and the exact reader read either alike. Every envelope here is written by the real writers.

type Writer = (askId: string, questions: readonly AskQuestion[], answers: readonly AskAnswer[]) => string;
const FORMS: [string, Writer][] = [['the new form', askSteerText], ['an earlier build’s form', earlierAskSteerText]];
const TONE: AskQuestion = { id: 'tone', question: 'Which tone should the copy take?', header: 'Tone', modality: 'choice', options: [{ label: 'Plain' }, { label: 'Warm' }] };
const FOOTER: AskQuestion = { id: 'footer', question: 'What should the footer say?', modality: 'text' };
const SIZE: AskQuestion = { id: 'size', question: 'How large should the tiles be?', header: 'Size', modality: 'choice', options: [{ label: 'Small' }, { label: 'Large' }] };
// a choice with a note, a text answer and a skipped one
const ANSWERED: AskAnswer[] = [
  { id: 'tone', question: TONE.question, status: 'answered', value: ['Warm'], note: 'for the landing page' },
  { id: 'footer', question: FOOTER.question, status: 'answered', value: 'Made with care' },
  { id: 'size', question: SIZE.question, status: 'skipped' },
];
const WORDS = 'Also fix the footer.';

describe.each(FORMS)('%s of the envelope (board ticket 711)', (_, write) => {
  const E = write('toolu_n1', [TONE, FOOTER, SIZE], ANSWERED);

  it('an envelope alone: the same object from the split, and the exact reader’s answer, its ask and its block’s answers', () => {
    const lone = personsMessage(E);
    expect(splitPersonsMessage(lone)).toHaveLength(1);
    expect(splitPersonsMessage(lone)[0]).toBe(lone);
    const answer = { class: 'answer', tool: 'maws', call: 'toolu_n1', summary: E, answers: parseAskSteer(E)!.result.answers, dismissed: false };
    expect(answerEnvelopeOf(E)).toEqual(answer);
    expect(answerEnvelopeOf([{ type: 'text', text: E }])).toEqual(answer);
  });

  it('the person’s words and an envelope, in either order: the words, then the envelope byte for byte under the same uuid, `joined` on the first', () => {
    for (const text of [joinedText(WORDS, E), joinedText(E, WORDS)]) {
      const message = personsMessage(text);
      expect(splitPersonsMessage(message)).toEqual([{ ...message, content: WORDS }, envelopeEvent(message, E)]);
    }
  });

  // the landing's case (c), U1c's Decision Log 56: the consent sentence the person typed as a text answer is a JSON
  // string on the envelope's line and inside its block, never a line of their own words
  it('a typed text answer that holds the consent sentence: no grant, the envelope alone or beside the person’s words', () => {
    const sentence = consentMessage('command', 'pnpm test');
    const typed = write('toolu_n3', [FOOTER], [{ id: 'footer', question: FOOTER.question, status: 'answered', value: sentence }]);
    expect(typed.split('\n')).not.toContain(sentence);
    for (const text of [typed, joinedText(WORDS, typed), joinedText(typed, WORDS)]) {
      for (const part of splitPersonsMessage(personsMessage(text))) expect(personsGrants(messageText(part.content)), String(part.content).slice(0, 40)).toEqual([]);
      expect(personsGrants(text)).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The grants beside an envelope are read by rule R on the whole joined text (ticket 704, the architect's ruling 1 of
// 2026-11-16), never on the part the split draws as the person's: it fails closed on an opening line it cannot read
// strictly, on an earlier build's envelope, and on an envelope's tag left anywhere.

describe('rule R beside the split: the grants of the whole joined text', () => {
  const GRANT = consentMessage('command', 'make deploy');
  const DEPLOY = { class: 'consent', kind: 'command', subject: 'make deploy' };
  const consents = (content: string | ContentBlock[]) => readArrivals(row(content)).filter((arrival) => arrival.class === 'consent');
  // an earlier build's envelope whose question holds the sentence and another ask's opening line on lines of their own
  const INNER = innerOpeningEnvelope('toolu_A', GRANT);

  it('made by hand: the earlier review’s envelope, its question holding the consent sentence and another ask’s opening line, alone or beside the person’s words: no grant, no consent, and the text stays the person’s', () => {
    expect(INNER.split('\n')).toEqual(expect.arrayContaining([GRANT, askSteerOpening('toolu_inner')]));
    for (const text of [INNER, joinedText('Keep these notes.', INNER), joinedText(INNER, 'Keep these notes.')]) {
      expect(personsGrants(text), text.slice(0, 40)).toEqual([]);
      expect(consents(text), text.slice(0, 40)).toEqual([]);
      expect(personsParts(text)).toEqual({ own: text, envelopes: [] });
    }
  });

  it('made by hand: an envelope cut before its block, beside a grant line in either order: its opening line does not read strictly, so no grant', () => {
    const CUT = A1.slice(0, A1.indexOf('\n```json'));
    for (const text of [joinedText(GRANT, CUT), joinedText(CUT, GRANT)]) {
      expect(personsGrants(text), text.slice(0, 40)).toEqual([]);
      expect(consents(text), text.slice(0, 40)).toEqual([]);
    }
  });

  it('a grant beside a pasted segment that holds an envelope: read beside this build’s envelope; none beside an earlier build’s, its tag left over failing closed', () => {
    expect(consents(joinedText(GRANT, framePasted('a1b2', A1)))).toEqual([DEPLOY]);
    expect(consents(joinedText(framePasted('a1b2', INNER), GRANT))).toEqual([]);
  });

  // The split reads each text block by itself and does not read an envelope spread over two (decision 7); rule R reads the
  // joined text, where this build's envelope is whole again and an earlier build's fails closed
  it('made by hand: an envelope spread over two text-only blocks is no answer; the grant beside this build’s is read, none in an earlier build’s that quotes the sentence', () => {
    const block = (text: string): ContentBlock => ({ type: 'text', text });
    const spread = (envelope: string, at: number, ...after: string[]) => [block(envelope.split('\n').slice(0, at).join('\n')), block([...envelope.split('\n').slice(at), ...after].join('\n'))];
    expect(readArrivals(row(spread(A1, 2, GRANT)))).toEqual([DEPLOY]);
    expect(readArrivals(row(spread(INNER, 3)))).toEqual([]);
  });
});
