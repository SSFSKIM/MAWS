// UX wave U3b, landing 2 (M8's fix wave; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md,
// decision 27, and decision 31: a row a mod draws has no scope): where an attached session's mod's site answers a row, a
// searched part's scope is drawn only where MAWS's own drawing of its words is shown unchanged. A site's answer that
// keeps the engine's drawing (no hook, or the props handed back as they were asked) leaves the scope, the presenter's too;
// one that rewrites the words, or that conceals MAWS's drawing, leaves none.
import { act, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandInput } from '@shared/ipc/schema';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../../test/support/builders';
import { fakeClient } from '../../../../../../test/support/fake-client';
import { resetSurfaceRegistry } from '../../../engine-surface/registry';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore } from '../../../stores/transcript';
import { BASH_RESULT, builder } from '../../model/test-events';
import type { Row } from '../../model/rows';
import { renderRow, rowOf, storeWith } from '../rows/test-support';
import { FIND_PART } from './scope';
import { drawnWordsOf } from './words';

const holder = vi.hoisted(() => ({ client: null as ReturnType<typeof fakeClient>['client'] | null }));
vi.mock('../../../ipc/client', () => ({ ipc: { invoke: (...args: Parameters<ReturnType<typeof fakeClient>['client']['invoke']>) => (holder.client!.invoke as unknown as (...a: unknown[]) => unknown)(...args) } }));
let fake: ReturnType<typeof fakeClient>;
const asks = () => fake.invoked('session.ui.render') as CommandInput<'session.ui.render'>[];
beforeEach(() => { resetSurfaceRegistry(); fake = fakeClient(); holder.client = fake.client; });
afterEach(() => {
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
});

async function attached(b: ReturnType<typeof builder>) {
  const store = await storeWith(b.events);
  const id = store.key as AppSessionId;
  useSessions.setState({ engine: new Map([[id, { ...status(id), uiSurface: { clientId: 'maws-main' } }]]) });
  return store;
}
const ENGINE = { type: 'engine', ref: 0 };
type Props = Record<string, unknown>;
// The site's answers, by the drawing they leave
const DRAWINGS: [string, (props: Props) => unknown, 'unchanged' | 'rewritten' | 'concealed'][] = [
  ['no hook', (props) => ({ tree: ENGINE, props, rewritten: false, hooked: false }), 'unchanged'],
  ['the engine’s drawing, its props handed back as asked', (props) => ({ tree: ENGINE, props: { ...props }, rewritten: true, hooked: true }), 'unchanged'],
  ['a rewrite of the words', (props) => ({ tree: ENGINE, props: { ...props, text: 'Words the mod wrote' }, rewritten: true, hooked: true }), 'rewritten'],
  ['a drawing of the mod’s own, with no slot for MAWS’s', (props) => ({ tree: { type: 'Box', children: [] }, props, rewritten: false, hooked: true }), 'concealed'],
];
const scopes = (root: Element) => [...root.querySelectorAll(`[${FIND_PART}]`)].map((scope) => scope.getAttribute(FIND_PART));
// The words read from the mounted row, as the detached drawing reads the row's own
const wordsOf = (root: Element, row: Row) => [...drawnWordsOf(row, root).entries()];

async function drawn(b: ReturnType<typeof builder>, kind: Row['kind'], component: string, answer: (props: Props) => unknown) {
  const store = await attached(b);
  const row = rowOf(store.rows(), kind);
  const view = renderRow(row, { storeKey: store.key });
  const asked = asks().find((ask) => ask.component === component)!;
  expect(asked, `the row asks ${component}`).toBeDefined();
  await act(() => fake.reply('session.ui.render', answer(asked.props)));
  return { root: view.container, row };
}
function holds(root: Element, row: Row, drawing: 'unchanged' | 'rewritten' | 'concealed', expected: string[]) {
  if (drawing === 'concealed') expect(root.querySelector('[data-engine-native][inert]'), 'MAWS’s drawing is in the document, concealed').not.toBeNull();
  if (drawing === 'unchanged') {
    expect(scopes(root)).toEqual(expected);
    expect(wordsOf(root, row)).toEqual([...drawnWordsOf(row, null).entries()]);
  } else expect(scopes(root)).toEqual([]);
}

describe('an attached session’s rows: a scope only for MAWS’s own drawing, shown unchanged (decisions 27 and 31)', () => {
  it.each(DRAWINGS)('an answer the site answers with %s', async (_, answer, drawing) => {
    const b = builder();
    b.turn('u');
    b.text('a', 0, 'Checking the north gauge first.');
    b.toolUse('t', 'Bash', { command: 'pwd' });
    const { root, row } = await drawn(b, 'assistant_text', 'AssistantMessage', answer);
    holds(root, row, drawing, ['text']);
  });

  it.each(DRAWINGS)('an answer the presenter draws, the site answering with %s', async (_, answer, drawing) => {
    const b = builder();
    b.turn('u');
    b.text('a', 0, 'Checked.\n\n<message>The north gauge is fixed.</message>');
    const { root, row } = await drawn(b, 'assistant_text', 'AssistantMessage', answer);
    if (drawing !== 'rewritten') expect(root.querySelector('.owner-message-ink'), 'the presenter draws it').not.toBeNull();
    holds(root, row, drawing, ['text']);
  });

  it.each(DRAWINGS)('a bubble the site answers with %s', async (_, answer, drawing) => {
    const b = builder();
    b.turn('u', 'Look at the north gauge');
    const { root, row } = await drawn(b, 'user', 'UserMessage', answer);
    holds(root, row, drawing, ['text:0']);
  });

  it('a run’s call whose ToolUse answer rewrites it has no scope; its neighbour, answered as asked, keeps its own', async () => {
    const b = builder();
    b.turn('u');
    b.toolUse('t1', 'Bash', { command: 'make north' });
    b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
    b.toolUse('t2', 'Bash', { command: 'make south' });
    b.result('t2', 'ok', { structured: BASH_RESULT('ok') });
    const store = await attached(b);
    act(() => useTranscriptStore.getState().toggleGroup(store.key, rowOf(store.rows(), 'group').id));
    const view = renderRow(rowOf(store.rows(), 'group'), { storeKey: store.key });
    // every ask answered in turn, the run's as asked and its calls' as asked but the first's, which the mod rewrites
    let answered = 0;
    while (fake.pending('session.ui.render') > 0) {
      const ask = asks()[answered]!;
      answered += 1;
      const props = ask.component === 'ToolUse' && ask.instanceId === 't1' ? { ...ask.props, input: { command: 'make west' } } : { ...ask.props };
      await act(() => fake.reply('session.ui.render', { tree: ENGINE, props, rewritten: ask.component === 'ToolUse', hooked: true }));
    }
    expect(asks().filter((ask) => ask.component === 'ToolUse').map((ask) => ask.instanceId)).toEqual(['t1', 't2']);
    expect(view.container.textContent).toContain('make west');
    expect(scopes(view.container)).toEqual(['line:cell:t2']);
  });
});
