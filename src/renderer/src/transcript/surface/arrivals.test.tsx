// UX wave U3, first landing (docs/doperpowers/plans/2026-11-12-ux-wave-U3a-arrivals.md, M5; Acceptance 8): in a session
// whose mods surface is attached, the row of a message from another session and of a task's end from a replayed frame
// ask the engine's UserMessage site, and a message the agent sent asks ToolUse, so that a mod can fold or draw them as
// it does in the terminal; with a hook that keeps the engine's drawing, MAWS's line stands. The asks' props, and the
// rows that ask nothing, are adapters.test.ts's. Every word is invented.
import { act, cleanup, fireEvent, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArrivalEntry } from '@shared/engine/arrival-schema';
import type { CommandInput } from '@shared/ipc/schema';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { resetSurfaceRegistry } from '../../engine-surface/registry';
import { useSessions } from '../../stores/sessions';
import type { Row } from '../model/rows';
import { builder, uuid } from '../model/test-events';
import { renderRow, storeWith } from '../view/rows/test-support';

const holder = vi.hoisted(() => ({ client: null as ReturnType<typeof fakeClient>['client'] | null }));
vi.mock('../../ipc/client', () => ({ ipc: { invoke: (...args: Parameters<ReturnType<typeof fakeClient>['client']['invoke']>) => (holder.client!.invoke as unknown as (...a: unknown[]) => unknown)(...args) } }));
let fake: ReturnType<typeof fakeClient>;
const asks = (component: string) => (fake.invoked('session.ui.render') as CommandInput<'session.ui.render'>[]).filter((ask) => ask.component === component);
beforeEach(() => { resetSurfaceRegistry(); fake = fakeClient(); holder.client = fake.client; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function mounted(b: ReturnType<typeof builder>) {
  const store = await storeWith(b.events);
  const id = store.key as AppSessionId;
  useSessions.setState({ engine: new Map([[id, { ...status(id), uiSurface: { clientId: 'maws-main' } }]]) });
  return store;
}
const engine = { type: 'engine', ref: 0 };
const answer = (props: unknown, tree: unknown = engine) => ({ tree, props, rewritten: false, hooked: true });
const of = <K extends Row['kind']>(rows: Row[], kind: K) => rows.find((row): row is Extract<Row, { kind: K }> => row.kind === kind)!;

const inboxOf = (text: string) => `Another Claude session sent a message:\n<cross-session-message from-name="docs">\n${text}\n</cross-session-message>`;
const TASK = '<task-notification>\n<task-id>bt1</task-id>\n<tool-use-id>tu-bt1</tool-use-id>\n<status>failed</status>\n<summary>Background command "count files" failed with exit code 1</summary>\n</task-notification>';
const taskEnd: ArrivalEntry = { class: 'task', taskId: 'bt1', toolUseId: 'tu-bt1', runId: 'run-1', outcome: 'failed', summary: 'Background command "count files" failed with exit code 1', durationMs: null, outputFile: null, detail: null };

// A peer's message the engine's inbox delivered, in a turn it opened (left running, so its line is in the rows).
function inbound(text = 'the index is stale') {
  const b = builder();
  b.emit('turn.started', { userMessageUuid: null, origin: 'peer' });
  b.emit('user.message', { messageUuid: uuid('p1'), content: inboxOf(text), isReplay: true, isSynthetic: true, origin: 'peer', bash: null });
  b.emit('peer.message', { messageUuid: uuid('p1'), from: 'uds:/tmp/socks/docs.sock', fromSession: null, fromName: 'docs', fromMode: null, fromPlugin: null, hopChain: [], text, midTurn: false, lineage: 'peer', replyable: true });
  return b;
}
// A message's line: whom it is from, and its words (Tool rows, binding 4)
const message = (container: HTMLElement) => [container.querySelector('.transcript-peer-who')?.textContent, container.querySelector('.transcript-peer-body')?.textContent];
const line = (container: HTMLElement) => container.querySelector('.transcript-line-text')?.textContent;
// The native drawing is concealed (inert, out of the accessibility tree) when a mod's drawing replaces it.
const concealed = (container: HTMLElement, selector: string) => container.querySelector(selector)?.closest('[inert]') !== null;

describe('the arrival rows with a mods surface attached', () => {
  it('an answer that draws without the engine’s drawing replaces the line', async () => {
    const store = await mounted(inbound());
    const view = renderRow(of(store.rows(), 'agent_message'), { storeKey: store.key });
    await act(() => fake.reply('session.ui.render', answer(asks('UserMessage')[0]!.props, { type: 'Text', children: ['folded by a mod'] })));
    expect(view.container.querySelector('[data-plugin-drawn="UserMessage"]')?.textContent).toBe('folded by a mod');
    expect(concealed(view.container, '.transcript-peer')).toBe(true);
  });

  it('a message the agent sent asks ToolUse with its call’s props, and a drawing without the engine’s replaces its line', async () => {
    const b = builder();
    b.turn('u');
    b.toolUse('sm1', 'SendMessage', { to: 'uds:/tmp/socks/docs.sock', message: 'the index is fixed' });
    b.result('sm1', '{"success":true}');
    const store = await mounted(b);
    const view = renderRow(of(store.rows(), 'agent_message'), { storeKey: store.key });
    expect(asks('UserMessage')).toHaveLength(0);
    expect(asks('ToolUse')).toHaveLength(1);
    expect(asks('ToolUse')[0]).toMatchObject({ instanceId: 'sm1', props: { tool_use_id: 'sm1', tool: 'SendMessage', input: { to: 'uds:/tmp/socks/docs.sock', message: 'the index is fixed' }, isRunning: false, isErrored: false, output: '{"success":true}' } });
    expect(concealed(view.container, '.transcript-peer')).toBe(false);
    await act(() => fake.reply('session.ui.render', answer(asks('ToolUse')[0]!.props, { type: 'Text', children: ['sent, as a mod draws it'] })));
    expect(view.container.querySelector('[data-plugin-drawn="ToolUse"]')?.textContent).toBe('sent, as a mod draws it');
    expect(concealed(view.container, '.transcript-peer')).toBe(true);
  });
});

// The engine mounts one UserMessage site per carrier (its task renderer near cli.pretty.js:925119), so a carrier of two
// tasks' ends is one drawing: its first notice asks, with its own line's open state, and draws the mod's answer; the
// other asks nothing, is hidden where the mod replaced the carrier, and is MAWS's line where the mod kept the engine's.
describe('two notices from one carrier', () => {
  const TASK_TWO = '<task-notification>\n<task-id>bt2</task-id>\n<tool-use-id>tu-bt2</tool-use-id>\n<status>completed</status>\n<summary>Background command "sort names" completed</summary>\n</task-notification>';
  const secondEnd: ArrivalEntry = { ...taskEnd, taskId: 'bt2', toolUseId: 'tu-bt2', runId: 'run-2', outcome: 'completed', summary: 'Background command "sort names" completed' };
  async function both() {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: null, origin: 'engine' });
    b.emit('user.message', { messageUuid: uuid('n1'), content: `${TASK}\n${TASK_TWO}`, isReplay: true, isSynthetic: true, origin: 'task-notification', bash: null, arrival: [taskEnd, secondEnd] });
    const store = await mounted(b);
    const [first, second] = store.rows().filter((row): row is Extract<Row, { kind: 'notice' }> => row.kind === 'notice');
    return { store, first: renderRow(first!, { storeKey: store.key }), second: renderRow(second!, { storeKey: store.key }) };
  }

  it('one asks, and a drawing without the engine’s is drawn once, the other notice hidden', async () => {
    const { first, second } = await both();
    expect(asks('UserMessage')).toHaveLength(1);
    expect(asks('UserMessage')[0]).toMatchObject({ instanceId: 'n1', props: { isExpanded: false } });
    await act(() => fake.reply('session.ui.render', answer(asks('UserMessage')[0]!.props, { type: 'Text', children: ['two tasks, as a mod folds them'] })));
    expect(document.querySelectorAll('[data-plugin-drawn="UserMessage"]')).toHaveLength(1);
    expect(first.container.querySelector('[data-plugin-drawn="UserMessage"]')?.textContent).toBe('two tasks, as a mod folds them');
    expect(second.container.textContent).toBe('');
  });

  it('a hook that keeps the engine’s drawing leaves both of MAWS’s lines', async () => {
    const { first, second } = await both();
    await act(() => fake.reply('session.ui.render', answer(asks('UserMessage')[0]!.props)));
    expect(document.querySelectorAll('[data-plugin-drawn]')).toHaveLength(0);
    expect(line(first.container)).toBe('Background command "count files" failed with exit code 1');
    expect(line(second.container)).toBe('Background command "sort names" completed');
    expect(concealed(first.container, '.transcript-notice')).toBe(false);
  });

  it('opening the second notice’s line opens it and asks nothing; opening the first asks with the message expanded', async () => {
    const { first, second } = await both();
    await act(() => fake.reply('session.ui.render', answer(asks('UserMessage')[0]!.props)));
    fireEvent.click(within(second.container).getByRole('button', { name: /sort names/ }));
    expect(second.container.querySelector('.transcript-notice-detail')).not.toBeNull();
    expect(asks('UserMessage')).toHaveLength(1);
    fireEvent.click(within(first.container).getByRole('button', { name: /count files/ }));
    expect(asks('UserMessage')).toHaveLength(2);
    expect(asks('UserMessage')[1]?.props).toMatchObject({ isExpanded: true });
  });
});
