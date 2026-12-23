import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandInput } from '@shared/ipc/schema';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { resetSurfaceRegistry } from '../../engine-surface/registry';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { BASH_RESULT, builder } from '../model/test-events';
import { renderRow, rowOf, storeWith } from '../view/rows/test-support';

const holder = vi.hoisted(() => ({ client: null as ReturnType<typeof fakeClient>['client'] | null }));
vi.mock('../../ipc/client', () => ({ ipc: { invoke: (...args: Parameters<ReturnType<typeof fakeClient>['client']['invoke']>) => (holder.client!.invoke as unknown as (...a: unknown[]) => unknown)(...args) } }));
let fake: ReturnType<typeof fakeClient>;
const asks = () => fake.invoked('session.ui.render') as CommandInput<'session.ui.render'>[];
beforeEach(() => { resetSurfaceRegistry(); fake = fakeClient(); holder.client = fake.client; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function mounted(b: ReturnType<typeof builder>) {
  const store = await storeWith(b.events); const id = store.key as AppSessionId;
  useSessions.setState({ engine: new Map([[id, { ...status(id), uiSurface: { clientId: 'maws-main' } }]]) });
  return store;
}
const engine = { type: 'engine', ref: 0 };
const answer = (props: Record<string, unknown>, tree: unknown = engine, rewritten = false) => ({ tree, props, rewritten, hooked: true });

describe('mounted transcript surface integration', () => {
  it('draws a rewritten assistant body where commentary belongs and releases its ask on unmount', async () => {
    const b = builder(); b.turn('u'); b.text('a', 0, 'working text'); b.toolUse('t', 'Bash', { command: 'pwd' });
    const store = await mounted(b); const row = rowOf(store.rows(), 'assistant_text');
    expect(row.phase).toBe('commentary');
    const view = renderRow(row, { storeKey: store.key });
    expect(asks()[0]).toMatchObject({ component: 'AssistantMessage', instanceId: 'a-u0' });
    await act(() => fake.reply('session.ui.render', answer({ text: 'modded commentary', isFirstOfReply: true }, engine, true)));
    expect(view.container.querySelector('.transcript-commentary')?.textContent).toBe('modded commentary');
    expect(useTranscriptStore.getState().rows(store.key).find((r) => r.id === row.id)).toMatchObject({ markdown: 'working text' });
    view.unmount();
  });

  it('sends display headers to the mod but keeps ANSI out of the unhooked native drawing', async () => {
    const text = '\u001b[1;36mto human\u001b[0m\nHello';
    const b = builder(); b.turn('u'); b.text('a', 0, text);
    const store = await mounted(b); const view = renderRow(rowOf(store.rows(), 'assistant_text'), { storeKey: store.key });
    expect(asks()[0].props.text).toBe(text);
    await act(() => fake.reply('session.ui.render', { ...answer(asks()[0].props), hooked: false }));
    expect(view.container.textContent).toBe('to human\nHello');
  });

  // UX wave U2b (M5, §E): the run is a full site: a group mod that draws nothing hides the run, its calls with it
  it('hides the run, calls and all, when its group mod draws nothing, and honors an expansion rewrite', async () => {
    const b = builder(); b.turn('u'); b.toolUse('t1', 'Bash', { command: 'first' }); b.result('t1', 'ok'); b.toolUse('t2', 'Bash', { command: 'second' });
    const store = await mounted(b); const row = rowOf(store.rows(), 'group');
    const view = renderRow(row, { storeKey: store.key });
    expect(view.container.querySelectorAll('[data-cell-id]')).toHaveLength(0); // UX wave U2 (O-29): folded, the run mounts no call
    const asked = asks()[0];
    expect(asked).toMatchObject({ component: 'ToolGroup', instanceId: 'group:t1', props: { isExpanded: false } });
    await act(() => fake.reply('session.ui.render', answer({ ...asked.props, isExpanded: true }, { type: 'Box', children: [] }, true)));
    await waitFor(() => expect(rowOf(store.rows(), 'group').expanded).toBe(true));
    view.rerenderRow(rowOf(store.rows(), 'group'));
    expect(view.container.querySelector('[data-cell-count]')?.getAttribute('data-cell-count')).toBe('2');
    expect(Array.from(view.container.querySelectorAll('[data-cell-id]'), (cell) => cell.getAttribute('data-cell-id'))).toEqual(['cell:t1', 'cell:t2']);
    expect(view.container.querySelector('.transcript-run-line')?.getAttribute('aria-expanded')).toBe('true');
    expect(view.container.querySelector('.transcript-group')!.closest('[inert]')).not.toBeNull(); // concealed: the mod drew nothing
    await waitFor(() => expect(asks().filter((x) => x.component === 'ToolUse').map((x) => x.instanceId)).toEqual(['t1', 't2']));
    expect(asks().filter((x) => x.component === 'ToolResult')).toHaveLength(0);
  });

  // Board ticket 788: an engine that draws the run's own node answers `rewritten: true` with the props it was handed, the
  // props having crossed the wire. Once the reader closes the run, the answer to its opening (`isExpanded: true`) stays
  // the site's until the close's own ask is answered: it is no rewrite of the close, and the run stays folded.
  it.each(['pointer', 'keyboard'] as const)('a click on an open run’s line folds it while the engine draws the run (%s)', async (by) => {
    const user = userEvent.setup();
    const b = builder(); b.turn('u'); b.toolUse('t1', 'Bash', { command: 'first' }); b.result('t1', 'ok'); b.toolUse('t2', 'Bash', { command: 'second' }); b.result('t2', 'ok');
    const store = await mounted(b);
    const view = renderRow(rowOf(store.rows(), 'group'), { storeKey: store.key });
    const line = () => view.container.querySelector<HTMLButtonElement>('.transcript-run-line')!;
    const expanded = () => rowOf(store.rows(), 'group').expanded;
    const press = async () => {
      if (by === 'pointer') await user.click(line());
      else { line().focus(); await user.keyboard('{Enter}'); }
      view.rerenderRow(rowOf(store.rows(), 'group'));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); // the gesture's release
      view.rerenderRow(rowOf(store.rows(), 'group'));
    };
    let answered = 0;
    const echo = async () => { // every ask so far answered as the engine draws it: its own props, handed back
      while (fake.pending('session.ui.render') > 0) {
        const asked = asks()[answered]!;
        answered += 1;
        await act(() => fake.reply('session.ui.render', answer(asked.props, engine, true)));
      }
      view.rerenderRow(rowOf(store.rows(), 'group'));
    };
    await echo();
    await press();
    expect(expanded()).toBe(true);
    expect(asks().filter((x) => x.component === 'ToolGroup').at(-1)!.props).toMatchObject({ isExpanded: true });
    await echo();
    await press();
    expect(expanded()).toBe(false);
    expect(line().getAttribute('aria-expanded')).toBe('false');
    await echo(); // the close's own answer keeps it folded
    expect(expanded()).toBe(false);
    await press(); // and the next click opens it again
    expect(expanded()).toBe(true);
  });

  // UX wave U2 (the U2a document, M4 "The mods' site"; C13)
  it('a run the tab’s jump landed in asks nothing at ToolGroup, and asks again under the same instance id once the next jump names another row', async () => {
    const b = builder();
    b.turn('u1'); b.toolUse('t1', 'Bash', { command: 'first' }); b.result('t1', 'ok'); b.toolUse('t2', 'Bash', { command: 'second' }); b.result('t2', 'ok'); b.end(['u1']);
    b.turn('u2'); b.toolUse('t3', 'Bash', { command: 'third' }); b.result('t3', 'ok'); b.end(['u2']);
    const store = await mounted(b);
    act(() => useTranscriptStore.getState().jumpTo(store.key, 'cell:t2' as never));
    const view = renderRow(rowOf(store.rows(), 'group'), { storeKey: store.key });
    const groupAsks = () => asks().filter((x) => x.component === 'ToolGroup').map((x) => x.instanceId);
    expect(groupAsks()).toEqual([]);
    act(() => useTranscriptStore.getState().jumpTo(store.key, 'cell:t3' as never));
    view.rerenderRow(rowOf(store.rows(), 'group'));
    await waitFor(() => expect(groupAsks()).toEqual(['group:t1']));
  });

  it('asks ToolResult for only the mounted standalone resolved output and applies its rewrite inside detail', async () => {
    const b = builder(); b.turn('u'); b.toolUse('t', 'Bash', { command: 'pwd' }); b.result('t', 'original', { structured: BASH_RESULT('original') }); b.end(['u']);
    const store = await mounted(b); act(() => useTranscriptStore.getState().expandAll(store.key));
    const row = rowOf(store.rows(), 'cell'); const view = renderRow(row, { storeKey: store.key });
    // board ticket 852: a run of one, opened (expandAll), shows its call's detail at once, so its run's ask and the
    // detail's ToolResult ask are both out before any answer; each is answered as its own
    await waitFor(() => expect(asks().map((x) => x.component).sort()).toEqual(['ToolGroup', 'ToolResult']));
    const result = asks().findIndex((x) => x.component === 'ToolResult');
    await act(() => fake.reply('session.ui.render', { ...answer({}), hooked: false }, 1 - result)); // the run's
    const props = asks()[result]!.props;
    await act(() => fake.reply('session.ui.render', answer({ ...props, output: BASH_RESULT('rewritten output') }, engine, true))); // the detail's, the one left
    expect(view.container.textContent).toContain('rewritten output'); expect(view.container.textContent).not.toContain('original');
  });

  // UX wave U2b (M5's fix wave 1, §E): a closed call that the live derivation drew as a run asks its run's site; the
  // ToolUse drawing beside a ToolResult is a call's that never joins a run (here the pane-opening call, which stands alone)
  it.each([true, false])('asks ToolResult from original provenance and preserves the ToolUse drawing (rewrite=%s)', async (rewrite) => {
    const b = builder(); b.turn('u'); b.toolUse('t', 'mcp__maws__show_pane', { code: 'pwd' }); b.result('t', 'original'); b.end(['u']);
    const store = await mounted(b); act(() => useTranscriptStore.getState().expandAll(store.key));
    const view = renderRow(rowOf(store.rows(), 'cell'), { storeKey: store.key });
    const toolUse = asks().find((x) => x.component === 'ToolUse')!;
    await act(() => fake.reply('session.ui.render', answer({ ...toolUse.props, tool: 'RenamedShell', input: { code: 'echo drawn command' }, output: 'ToolUse output' }, engine, true)));
    fireEvent.click(screen.getByRole('button', { name: /RenamedShell/ }));
    view.rerenderRow(rowOf(store.rows(), 'cell'));
    await waitFor(() => expect(asks().some((x) => x.component === 'ToolResult')).toBe(true));
    const result = asks().find((x) => x.component === 'ToolResult')!;
    expect(result.props).toEqual({ tool_use_id: 't', tool: 'mcp__maws__show_pane', output: 'original', isErrored: false });
    const stored = structuredClone(useTranscriptStore.getState().rows(store.key));
    // the call is asked again as it opens (`isExpanded`), beside its result: the result is answered, the call's drawing stands
    const waiting = asks().slice(-fake.pending('session.ui.render'));
    expect(waiting.find((x) => x.component === 'ToolUse')?.props).toMatchObject({ isExpanded: true });
    await act(() => fake.reply('session.ui.render', answer(rewrite ? { ...result.props, output: 'ToolResult output' } : result.props, engine, rewrite), waiting.indexOf(result)));
    expect(view.container.textContent).toContain('RenamedShell');
    expect(view.container.textContent).toContain(rewrite ? 'ToolResult output' : 'ToolUse output');
    expect(view.container.textContent).not.toContain(rewrite ? 'ToolUse output' : 'ToolResult output');
    expect(useTranscriptStore.getState().rows(store.key)).toEqual(stored);
  });


  it('lets each hooked read disclose its own native detail', async () => {
    fake = fakeClient({ 'session.ui.render': (request: CommandInput<'session.ui.render'>) => answer(request.props) }); holder.client = fake.client;
    const b = builder(); b.turn('u'); b.toolUse('r1', 'Read', { file_path: '/a' }); b.result('r1', 'first file'); b.toolUse('r2', 'Read', { file_path: '/b' }); b.result('r2', 'second file'); b.toolUse('g', 'Grep', { pattern: 'find' });
    const store = await mounted(b); act(() => useTranscriptStore.getState().expandAll(store.key));
    const view = renderRow(rowOf(store.rows(), 'group'), { storeKey: store.key });
    await waitFor(() => expect(asks().filter((x) => x.component === 'ToolUse')).toHaveLength(3));
    const first = view.container.querySelector('[data-cell-id="cell:r1"] button')!;
    const second = view.container.querySelector('[data-cell-id="cell:r2"] button')!;
    expect(first).not.toBeNull(); expect(second).not.toBeNull();
    fireEvent.click(first);
    view.rerenderRow(rowOf(store.rows(), 'group'));
    await waitFor(() => expect(first.getAttribute('aria-expanded')).toBe('true'));
    expect(second.getAttribute('aria-expanded')).toBe('false');
  });

  it('does not ask sites for other row kinds or queued prompts', async () => {
    const b = builder(); b.turn('u'); const store = await mounted(b); const row = rowOf(store.rows(), 'user');
    renderRow({ ...row, pending: 'next' }, { storeKey: store.key });
    expect(asks()).toHaveLength(0);
    renderRow(rowOf(store.rows(), 'divider'), { storeKey: store.key });
    expect(asks().filter((x) => x.component !== 'Spinner')).toHaveLength(0);
  });
});
