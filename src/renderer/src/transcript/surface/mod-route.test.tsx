// @vitest-environment happy-dom
// UX wave U2b, M5 (the execution document, §A "What a window draws", §E, A15): a session MAWS runs where the to-human mod
// draws, over check 1's recordings. The seeded session the probe resumed is read by the file route, every site MAWS
// asks is answered with what the engine answered the probe for the same ask, and the window is read as a person sees it:
// which rows are in sight, which are the mod's drawing, and that MAWS adds no record line, no switch and no message of
// its own. Then the ask tool's call (reported point 21), the cells where neither draws (every site the engine's slot),
// and the sequences that hold the mod route open: the surface attaching over the mirror and going while a record is
// open, a jump while its target's ask is out. Every text is the probe's invented text or invented here.
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RenderAnswer } from '@shared/engine/surface';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, ToolUseId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { at } from '../../../../../test/support/machine';
import { resetSurfaceRegistry } from '../../engine-surface/registry';
import { useAttention } from '../../stores/attention';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { installFakeMain, ok } from '../../test-support/code';
import { builder } from '../model/test-events';
import type { Row } from '../model/rows';
import type { TranscriptSource } from '../source/types';
import { Transcript } from '../view/Transcript';
import { answerOf, recordedAsks, SEED, SEED_TEXT, seedEvents } from '../../test-support/mod-recordings';
import { accessibleDescription } from '../../test-support/accessible-text'; // ticket 815

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hasAttribute('data-transcript-scroller')) return 4000;
      if (this.hasAttribute('data-index')) return 40;
      return 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

type Ask = { component: string; instanceId: string; props: Record<string, unknown> };
const SITE_COMMANDS = new Set(['session.ui.render', 'session.ui.renderSite']);
// The engine's slot alone, as the engine answers where no plugin draws instead (u2b-mod-8-*: every row's answer)
const ENGINE = (props: Record<string, unknown>): RenderAnswer => ({ tree: { type: 'engine', ref: 1 }, props, rewritten: true, hooked: true });
let main: ReturnType<typeof installFakeMain>;
let reply: (ask: Ask) => RenderAnswer | Promise<RenderAnswer> | undefined;
let keys = 0;
let KEY: AppSessionId;

beforeEach(() => {
  resetSurfaceRegistry();
  KEY = at(`App-mod-route-${++keys}` as AppSessionId);
  reply = (ask) => ENGINE(ask.props);
  main = installFakeMain((name, input) => {
    if (!SITE_COMMANDS.has(name)) return ok({ activities: [] });
    const answer = reply(input as unknown as Ask);
    if (answer instanceof Promise) return answer.then(ok);
    return ok(answer ?? ENGINE((input as unknown as Ask).props));
  });
});
afterEach(() => {
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  useSessions.setState({ engine: new Map() });
  useAttention.setState({ receipts: new Map() });
  resetSurfaceRegistry();
  delete (window as { maws?: unknown }).maws;
});

const asks = (): Ask[] => main.calls.filter((call) => SITE_COMMANDS.has(call.name)).map((call) => call.input as unknown as Ask);
const asksOf = (instanceId: string) => asks().filter((ask) => ask.instanceId === instanceId);
const attach = () => useSessions.setState({ engine: new Map([[KEY, { ...status(KEY), uiSurface: { clientId: 'maws-main' } }]]) });
const detach = () => useSessions.setState({ engine: new Map([[KEY, status(KEY)]]) });

type Mount = { lane?: boolean; modDraws?: boolean };
async function mount(events: SessionEvent[], { lane = false, modDraws = true }: Mount = {}) {
  const source: TranscriptSource = { key: KEY, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) };
  const element = (m: Mount) => <Transcript source={source} variant="session" ownerLane={m.lane ?? lane} modDraws={m.modDraws ?? modDraws} browserActivity={false} />;
  const view = render(element({}));
  await waitFor(() => expect(useTranscriptStore.getState().entries[KEY]?.phase).toBe('live'));
  return { ...view, rerenderWith: (m: Mount) => view.rerender(element(m)) };
}

// What a person sees of an element: its text outside anything hidden (display none, inert, visibility hidden, the
// `hidden` attribute of a tip's description; ticket 815) and what only a screen that cannot point draws (a touch fact)
const hidden = (element: Element) => element instanceof HTMLElement && (element.style.display === 'none' || element.hasAttribute('inert') || element.hasAttribute('hidden') || element.hasAttribute('data-touch-fact') || element.style.visibility === 'hidden');
function inSight(element: Element): string {
  if (hidden(element)) return '';
  let text = '';
  for (const node of element.childNodes) text += node.nodeType === 3 ? node.textContent : node.nodeType === 1 ? inSight(node as Element) : '';
  return text;
}
const rowsOf = () => useTranscriptStore.getState().rows(KEY);
const slotOf = (row: Row) => document.querySelector(`[data-row-id="${CSS.escape(row.id)}"]`);
// Each drawn row by its kind and the text a person sees of it, in order
const sight = () => rowsOf().map((row) => ({ kind: row.kind, id: row.id, text: slotOf(row) ? inSight(slotOf(row)!).trim() : null }));
const rowOfKind = (kind: Row['kind'], nth = 0) => rowsOf().filter((row) => row.kind === kind)[nth]!;
const seen = (row: Row) => inSight(slotOf(row)!).trim();
const recordLines = () => [...document.querySelectorAll('button')].filter((button) => /^› /.test(button.textContent ?? '') && !hidden(button));

describe('where the mod draws, over the seeded session the probe resumed (u2b-mod-rows)', () => {
  const rows9 = recordedAsks('u2b-mod-rows');

  it('the report: the mod’s messages and record line in sight, the work it folds hidden, and nothing of MAWS’s own view', async () => {
    attach();
    reply = (ask) => answerOf(rows9, ['seed rows', 'folded'], ask);
    await mount(await seedEvents());
    await waitFor(() => expect(seen(rowOfKind('to_human'))).toContain(SEED_TEXT.sent));
    expect(document.querySelector('.owner-record-fold')).toBeNull(); // no record line of MAWS's
    expect(document.querySelector('[data-view-switch]')).toBeNull(); // no switch of MAWS's
    expect(useTranscriptStore.getState().entries[KEY]!.state.ui.noTurnFold).toBe(true); // the lane off, the mod drawing: no turn folds
    for (const kind of ['group', 'agent_list', 'notice', 'divider'] as const) expect(seen(rowOfKind(kind)), kind).toBe('');
    expect(seen(rowsOf().find((row) => row.kind === 'assistant_text' && row.messageUuid === SEED.a5)!)).toBe(''); // the unmarked text
    expect(seen(rowOfKind('user'))).toContain(SEED_TEXT.prompt);
    expect(accessibleDescription(slotOf(rowOfKind('question'))!.querySelector('[data-question-label]')!)).toBe(SEED_TEXT.question);
    const mixed = rowsOf().find((row) => row.kind === 'assistant_text' && row.messageUuid === SEED.a7)!;
    expect(seen(mixed)).toContain('› working record'); // the mod's record line, in its own drawing
    expect(slotOf(mixed)!.querySelector('[data-plugin-drawn]')).not.toBeNull();
    expect(recordLines().every((line) => line.closest('[data-plugin-drawn]') !== null)).toBe(true);
    expect(seen(rowsOf().find((row) => row.kind === 'assistant_text' && row.messageUuid === SEED.a9)!)).toContain('All three notes are sorted');
  });

  it('the full transcript: every row in sight, the message call the mod’s message; MAWS asked as the probe did', async () => {
    attach();
    reply = (ask) => answerOf(rows9, ['full transcript'], ask);
    await mount(await seedEvents());
    await waitFor(() => expect(seen(rowOfKind('group'))).not.toBe(''));
    for (const row of sight()) expect(row.text, `${row.kind} ${row.id}`).not.toBe('');
    expect(recordLines()).toHaveLength(0);
    // each ask the probe also sent, under the same site and instance, is one the probe sent with these props (the
    // adapters built both); `isExpanded` aside, a line's open state being the reader's, which the probe set as it chose.
    // The delivery's text the probe sent under three origins (C5), each answered alike; MAWS's file route reads it as
    // `unclassified`, one of them
    // A turn's line carries the turn's measured time, which the probe invented (42 s for the seed's first turn)
    const shape = (props: Record<string, unknown>) => JSON.stringify({ ...props, isExpanded: undefined, durationMs: undefined });
    const probe = new Map<string, Set<string>>();
    for (const ask of rows9) probe.set(`${ask.component} ${ask.instanceId}`, (probe.get(`${ask.component} ${ask.instanceId}`) ?? new Set()).add(shape(ask.props)));
    const matched = asks().filter((ask) => probe.has(`${ask.component} ${ask.instanceId}`));
    expect(new Set(matched.map((ask) => ask.instanceId)).size).toBeGreaterThanOrEqual(10);
    for (const ask of matched) expect(probe.get(`${ask.component} ${ask.instanceId}`)!.has(shape(ask.props)), `${ask.component} ${ask.instanceId} ${shape(ask.props)}`).toBe(true);
  });
});

// Reported point 21 with R13: the question's row carries its receipt, so its answer's notice, a delivery the mod folds
// (check 1's C5: a `UserMessage` of origin `plugin` anchored after the question heads a record line of its own), is no
// second statement of the answer; the row is the one statement, outside the folded record
describe('the ask tool’s question with its receipt (point 21, R13)', () => {
  const rows9 = recordedAsks('u2b-mod-rows');
  const QUESTION = 'Which archive should the notes go to?';
  it('asks AskUserQuestion under its call’s id and no ToolUse; MAWS’s QuestionRow draws the receipt; the answer is stated once, outside the folded record', async () => {
    const b = builder();
    b.turn('u1', 'Sort the notes');
    b.text('m0', 0, '<message>Sorting.</message>');
    b.toolUse('q5', 'mcp__sminos__AskUserQuestion', { questions: [{ question: QUESTION, header: 'Archive', multiSelect: false, options: [{ label: 'Old', description: 'The old archive' }, { label: 'New', description: 'A new archive' }] }], async: true });
    b.result('q5', 'Your questions are waiting for the human; this call does not wait for them. Their answer will reach you in a later message that quotes each question. Go on with work that does not depend on it.');
    const summary = `Your questions have been answered: "${QUESTION}"="Old".`;
    b.emit('user.message', { messageUuid: 'd1' as never, content: summary, isReplay: true, isSynthetic: true, origin: 'task-notification', bash: null, arrival: [{ class: 'answer', tool: 'sminos', call: 'q5', summary, answers: null, dismissed: false }] });
    b.toolUse('t2', 'Bash', { command: 'mv notes archive/old' });
    b.result('t2', 'ok');
    b.text('m1', 0, '<message>Moved to the old archive.</message>');
    b.end(['u1']);
    attach();
    // the receipt, where QuestionRow reads it (the attention store's, as the card's follower writes it)
    useAttention.setState((s) => ({ receipts: new Map([...s.receipts, [KEY, new Map([['q5' as ToolUseId, { answers: { [QUESTION]: 'Old' } }]])]]) }));
    const folded = rows9.find((ask) => ask.label.startsWith('folded: C5 answer notice'))!.answer; // the mod's answer to the notice
    reply = (ask) => (ask.component === 'UserMessage' && (ask.props.origin as { kind?: string } | undefined)?.kind === 'plugin' ? { ...folded, props: ask.props } : ENGINE(ask.props));
    await mount(b.events);
    const question = rowsOf().find((row): row is Extract<Row, { kind: 'question' }> => row.kind === 'question')!;
    const notice = rowsOf().find((row): row is Extract<Row, { kind: 'notice' }> => row.kind === 'notice' && row.class === 'answer')!;
    expect(notice).toBeDefined();
    await waitFor(() => expect(asksOf(question.toolUseId).length).toBeGreaterThan(0));
    expect(asksOf(question.toolUseId).map((ask) => ask.component)).toEqual(['AskUserQuestion']);
    expect(asks().some((ask) => ask.component === 'ToolUse' && ask.instanceId === question.toolUseId)).toBe(false);
    const drawn = slotOf(question)!;
    expect(accessibleDescription(drawn.querySelector('[data-question-label]')!)).toBe(QUESTION);
    expect(drawn.querySelector('[data-answer]')!.textContent).toBe('Old'); // the receipt, drawn
    expect(drawn.querySelector('[data-answer="none"]')).toBeNull();
    // the notice asked as the delivery the mod folds, and folded: it heads a record line, the answer nowhere in it
    await waitFor(() => expect(seen(notice)).toBe('› working record'));
    expect(asks().find((ask) => ask.instanceId.endsWith(`~${notice.id}`))!.props.origin).toEqual({ kind: 'plugin', name: 'sminos' });
    // the answer stated once in sight, by the question's row
    expect(sight().filter((row) => row.text !== null && /\bOld\b/.test(row.text)).map((row) => row.kind)).toEqual(['question']);
  });
});

describe('where neither draws: every site answers the engine’s slot (u2b-mod-8-*)', () => {
  it('every row in sight, each message a message, no record line, no blank row, the action rows standing', async () => {
    const recorded = recordedAsks('u2b-mod-8-after');
    attach();
    reply = (ask) => answerOf(recorded, ['pass 2'], ask); // an ask the probe did not send: the engine's slot
    await mount(await seedEvents());
    await waitFor(() => expect(document.querySelector('[data-to-human-call] .owner-message-ink')).not.toBeNull());
    for (const row of sight()) expect(row.text, `${row.kind} ${row.id}`).not.toBe('');
    expect(recordLines()).toHaveLength(0);
    expect(document.querySelector('.owner-record-fold')).toBeNull();
    expect(document.querySelector('[data-view-switch]')).toBeNull();
    expect(document.querySelectorAll('.owner-message-ink').length).toBeGreaterThanOrEqual(3); // the call's, the mixed text's, the final's
    expect(document.querySelector('[data-plugin-drawn]')).toBeNull();
    expect(document.querySelector('.transcript-answer-actions')).not.toBeNull();
  });
});

describe('the sequences that hold the mod route open', () => {
  const marked = () => {
    const b = builder();
    b.turn('u1', 'Tidy the notes');
    b.toolUse('t1', 'Bash', { command: 'ls notes' });
    b.result('t1', 'notes.md');
    b.text('m1', 0, '<message>The notes are tidy.</message>');
    b.end(['u1']);
    b.turn('u2', 'And the rest');
    b.toolUse('t2', 'Bash', { command: 'ls rest' });
    b.result('t2', 'rest.md');
    b.text('m2', 0, '<message>The rest are tidy too.</message>');
    b.end(['u2']);
    return b.events;
  };
  const folds = () => document.querySelectorAll('.owner-record-fold');

  it('the surface goes while a record is open in the mod’s view: the mirror draws, every stretch closed', async () => {
    const view = await mount(marked(), { lane: true, modDraws: false });
    await waitFor(() => expect(folds().length).toBe(2));
    fireEvent.click(folds()[0]!.querySelector('button')!);
    await waitFor(() => expect(document.querySelectorAll('.owner-record-fold[data-open]').length).toBeGreaterThan(0)); // the mirror's stretch open
    act(() => { attach(); view.rerenderWith({ modDraws: true }); });
    expect(folds()).toHaveLength(0);
    act(() => { detach(); view.rerenderWith({ modDraws: false }); });
    await waitFor(() => expect(folds().length).toBe(2));
    expect(document.querySelectorAll('.owner-record-fold[data-open]')).toHaveLength(0);
  });

  it('a jump lands while its target’s ask is out: the target is revealed and draws MAWS’s own; the late answer is dropped', async () => {
    attach();
    const TARGET = '<message>The notes are tidy.</message>';
    const EMPTY = (props: Record<string, unknown>): RenderAnswer => ({ tree: { type: 'Box', children: [] }, props, rewritten: false, hooked: true });
    let release: (() => void) | null = null;
    reply = (ask) => {
      if (ask.component !== 'AssistantMessage' || ask.props.text !== TARGET || release !== null) return EMPTY(ask.props);
      return new Promise<RenderAnswer>((resolve) => { release = () => resolve(EMPTY(ask.props)); });
    };
    await mount(marked());
    const target = rowsOf().find((row) => row.kind === 'assistant_text' && row.markdown === TARGET)!;
    await waitFor(() => expect(release).not.toBeNull());
    act(() => useTranscriptStore.getState().jumpTo(KEY, target.id));
    expect(useTranscriptStore.getState().entries[KEY]!.state.ui.revealed).toBe(target.id);
    await waitFor(() => expect(seen(rowsOf().find((row) => row.id === target.id)!)).toContain('The notes are tidy.'));
    await act(async () => release!()); // the answer to the ask made before the jump: it would hide the row
    expect(seen(rowsOf().find((row) => row.id === target.id)!)).toContain('The notes are tidy.');
    expect(document.querySelector(`[data-row-id="${CSS.escape(target.id)}"] [data-plugin-drawn]`)).toBeNull();
  });
});
