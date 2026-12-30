// RW10 P4 and P5 as the tab draws them: a far window over the present, with nothing in it that acts, the way back and what
// it says, and the handover where both stand alike. happy-dom lays nothing out, so rows get heights here and stand where
// the list puts them.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import { item } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { useAttention } from '../../stores/attention';
import { registerPanelTool, instanceOf } from '../../panel/host';
import { logTool, type LogHandle } from '../../tools/agents/log/LogTool';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { preloadOf } from '../../test-support/preload-of';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../../test-support/shell-stores';
import { chunksSettled } from '../lazy';
import { builder, parent, task, tool } from '../model/test-events';
import { paneControlsIn } from '../view/pane-controls';
import { registerTranscriptActions } from '../view/registry';
import { Transcript } from '../view/Transcript';
import { setHistoryHost } from './ask';
import { EndedAgent } from './FarView';
import { WithFar } from './FarLayer';
import { FarView } from './FarView';
import { goToPlace, readPlace } from './go';
import { farOf, leaveFar } from './store';
import { TestHost } from './test-host';

const file = scenarioFile('nine-sessions');
const APP = pageScenario(file).sessions[0]!.appId as AppSessionId;
const C = 'conversation' as SessionId;
const PANE = 400;
let farHeight: (id: string) => number = () => 40; // a row's height in a far window; 40 px in the present

const rowIdOf = (element: Element) => element.closest('[data-row-id]')?.getAttribute('data-row-id') ?? '';
// Find loads only on first use. Keep the compiler’s cold transform out of the seam test’s wait for the bar.
beforeAll(async () => {
  await Promise.all([chunksSettled, import('../view/find/index'), import('./find')]);
}, 60_000);
function layout() {
  const heightOf = (element: Element) => (element.closest('[data-far]') === null ? 40 : farHeight(rowIdOf(element)));
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-transcript-scroller') ? PANE : this.hasAttribute('data-index') ? heightOf(this) : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-transcript-scroller') ? PANE : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('data-transcript-scroller') ? Math.max(PANE, Number.parseFloat((this.firstElementChild as HTMLElement).style.height)) : 0;
  });
  vi.stubGlobal('ResizeObserver', class {
    private readonly targets = new Set<Element>();
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element) {
      this.targets.add(target);
      queueMicrotask(() => {
        if (!this.targets.has(target) || !target.isConnected) return;
        const box = { inlineSize: 800, blockSize: (target as HTMLElement).offsetHeight };
        this.callback([{ target, contentRect: new DOMRect(0, 0, 800, box.blockSize), borderBoxSize: [box], contentBoxSize: [box], devicePixelContentBoxSize: [box] }], this as never);
      });
    }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  });
  const offsets = new WeakMap<Element, number>();
  vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(function (this: HTMLElement) { return offsets.get(this) ?? 0; });
  vi.spyOn(HTMLElement.prototype, 'scrollTop', 'set').mockImplementation(function (this: HTMLElement, value: number) {
    const next = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight));
    if (next === (offsets.get(this) ?? 0)) return;
    offsets.set(this, next);
    queueMicrotask(() => this.dispatchEvent(new Event('scroll')));
  });
  HTMLElement.prototype.scrollTo = function (this: HTMLElement, options?: ScrollToOptions | number, y?: number) { this.scrollTop = (typeof options === 'number' ? y : options?.top) ?? 0; } as never;
  HTMLElement.prototype.scrollBy = function (this: HTMLElement, options?: ScrollToOptions | number, y?: number) { this.scrollTop += (typeof options === 'number' ? y : options?.top) ?? 0; } as never;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const scroller = this.closest('[data-transcript-scroller]');
    if (scroller === this) return new DOMRect(0, 0, 800, PANE);
    const row = this.closest<HTMLElement>('[data-row-id]');
    if (row === null || scroller === null) return new DOMRect(0, 0, 800, 0);
    return new DOMRect(0, Number.parseFloat(row.style.top) - scroller.scrollTop, 800, heightOf(row));
  });
}

const talk = (from: number, to: number) => {
  const b = builder();
  for (let n = 1; n <= to; n++) {
    b.turn(`u${n}`);
    b.text(`m${n}`, 0, `answer ${n}`);
    b.end([`u${n}`]);
  }
  return b.events.slice((from - 1) * 4).map((event) => ({ ...event, sessionId: C }));
};
let host: TestHost;
let fake: ReturnType<typeof fakeClient>;
const offs: (() => void)[] = [];
let hear: (events: SessionEvent[]) => void = () => {};

beforeEach(() => {
  layout();
  farHeight = () => 40;
  resetShellStores();
  fillStores(file);
  fake = fakeClient({});
  window.maws = preloadOf(fake);
  const record = { ...useSessions.getState().records.get(APP)!, engineSessionId: C };
  useSessions.setState({ records: new Map([...useSessions.getState().records, [APP, record]]), engine: new Map() });
  useAttention.setState({ bySession: new Map() });
  useLayout.getState().openSession(APP);
  host = new TestHost();
  offs.push(setHistoryHost(host));
});
afterEach(() => {
  act(() => leaveFar(APP));
  cleanup();
  offs.splice(0).forEach((off) => off());
  useTranscriptStore.getState().drop(APP);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function shown(present: SessionEvent[]) {
  const source = { key: APP, subscribe: (listener: typeof hear) => { hear = listener; return () => {}; }, snapshot: () => Promise.resolve(present) };
  render(<StrictMode><WithFar tab={APP}><Transcript source={source} variant="session" /></WithFar></StrictMode>); // as the app mounts it
  await waitFor(() => expect(useTranscriptStore.getState().entries[APP]?.phase).toBe('live'));
}
const go = (message: string, more: object = {}) => act(() => goToPlace({ tab: APP, machine: TEST_MACHINE, place: { conversation: C, message: message as MessageUuid, ...more } }));
const far = () => document.querySelector<HTMLElement>('[data-far]')!;
const under = () => document.querySelector<HTMLElement>('[data-present]')!;
const farRows = () => useTranscriptStore.getState().entries[farOf(APP).open!.window.key]!.rows;
const scrollerIn = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-transcript-scroller]')!;
const settle = (ms = 30) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/** The reader's own wheel, one notch, as the browser scrolls for it. */
async function wheel(root: HTMLElement, by: number) {
  const scroller = scrollerIn(root);
  await act(async () => {
    fireEvent.wheel(scroller, { deltaY: by });
    if (scroller.isConnected) scroller.scrollTop += by;
    await new Promise((resolve) => setTimeout(resolve, 90));
  });
}

describe('a far window over its tab', () => {
  it.each([false, true])('an ended agent opened in the panel pages the host’s reading rather than the current tab (continued: %s)', async (continued) => {
    const child = 'side' as AgentId;
    const other = 'earlier' as SessionId;
    const resolved = continued ? 'successor' as SessionId : other;
    host.keep(resolved, []).agents.set(child, talk(1, 16).map(e => ({ ...e, agentId: child, sessionId: resolved })));
    if (continued) {
      const first = await host.ask(TEST_MACHINE, { of: { conversation: resolved }, from: { end: true }, agent: child });
      host.asked.length = 0;
      host.first.push(first);
    }
    render(<EndedAgent tab={APP} machine={TEST_MACHINE} conversation={other} agent={child} />);
    await screen.findByText('answer 16');
    expect(host.asked[0]?.ask).toMatchObject({ of: { conversation: other }, from: { end: true }, agent: child });
    await wheel(document.body, -1200);
    await waitFor(() => expect(host.asked.some(({ ask }) => 'before' in ask.from)).toBe(true));
    expect(host.asked.slice(1).every(({ ask }) => 'conversation' in ask.of && ask.of.conversation === resolved && ask.agent === child)).toBe(true);
    expect(fake.invoked('fs.agentEvents')).toHaveLength(0);
  });

  it('reopens a panel child at the visible message after a stale edge and scrolls both ways', async () => {
    const child = 'side' as AgentId;
    const other = 'earlier' as SessionId;
    const history = new TestHost(24);
    offs.push(setHistoryHost(history));
    history.keep(other, []).agents.set(child, talk(1, 72).map(e => ({ ...e, agentId: child, sessionId: other })));
    render(<EndedAgent tab={APP} machine={TEST_MACHINE} conversation={other} agent={child} />);
    await screen.findByText('answer 72');
    await settle();
    const scroller = scrollerIn(document.body);
    await wheel(document.body, 1_200 - scroller.scrollTop); // more than two screens from its beginning: nothing older is asked for yet
    const asked = history.asked.length;
    history.restart();
    await wheel(document.body, 500 - scroller.scrollTop); // the first message of the window is out of view
    await settle();
    const renewed = history.asked.flatMap(({ ask }) => 'around' in ask.from ? [ask.from.around] : []);
    expect(renewed).toHaveLength(1);
    const before = history.asked[asked]?.ask.from;
    if (!before || !('before' in before)) throw new Error('no older edge');
    expect(renewed[0]?.message).not.toBe('u' + (Number(before.before) / 4 + 1));
    await wheel(document.body, -10_000);
    await waitFor(() => expect(history.asked.some(({ ask }) => 'before' in ask.from && ask.from.branch === 'b101')).toBe(true));
    await wheel(document.body, 10_000);
    await waitFor(() => expect(history.asked.some(({ ask }) => 'after' in ask.from && ask.from.branch === 'b101')).toBe(true));
    for (let i = 0; i < 3 && !screen.queryByText('answer 72'); i++) await wheel(document.body, 10_000);
    await screen.findByText('answer 72');
    expect(history.asked.every(({ ask }) => 'conversation' in ask.of && ask.of.conversation === other && ask.agent === child)).toBe(true);
  });

  it.each(['Bash', 'otherTool', 'mcp__docs__search', 'Grep', 'Read', 'WebSearch'])('opens the middle of a loaded inline %s result without another read', async (name) => {
    offs.push(registerPanelTool(logTool));
    const b = builder();
    b.turn('u1');
    b.toolUse('one', name, { command: 'build', query: 'q', pattern: 'p', file_path: '/repo/work' });
    b.result('one', '');
    b.end(['u1']);
    const events = b.events.map(e => ({ ...e, sessionId: C }));
    const stub = events.find(e => e.kind === 'tool.result')!;
    const text = 'a'.repeat(40_000) + '\nmissing middle\n' + 'z'.repeat(40_000);
    const content = JSON.stringify({ ...stub, content: name.startsWith('mcp') ? [{ type: 'text', text }] : text });
    const bytes = Buffer.byteLength(content);
    host.first.push({ is: 'window', branch: 'b1', conversation: C, session: { is: 'there', appSessionId: APP }, before: null, after: null, end: true,
      events, omitted: [{ event: stub.id, bytes }] });
    await shown(talk(8, 9));
    await go('u1');
    act(() => useTranscriptStore.getState().expandAll(farOf(APP).open!.window.key, { cells: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open full result' }));
    await act(() => fake.reply('history.result', { is: 'part', offset: 0, length: bytes, bytes, content, version: 'v1', truncated: false }));
    await waitFor(() => expect(far().querySelector('[data-omitted]')).not.toBeNull());
    expect(far().textContent?.includes('missing middle')).toBe(false);
    fireEvent.click(within(far()).getByRole('button', { name: 'Open full log' }));
    const tab = useLayout.getState().panelBySession.get(APP)?.activeTabId;
    const log = tab ? instanceOf(tab)?.state as LogHandle : null;
    expect(log?.snapshot().pages.get(0)?.text).toBe(text);
    expect(fake.invoked('history.result')).toHaveLength(1);
    expect(fake.invoked('fs.readSpill')).toHaveLength(0);
  });

  it('opens the held diff in pages when the tab now shows another conversation', async () => {
    offs.push(registerPanelTool(logTool));
    const openFile = vi.fn();
    offs.push(registerTranscriptActions({ openFile }));
    const b = builder();
    b.turn('u1');
    b.toolUse('one', 'Edit', { file_path: '/repo/a.ts', old_string: 'old', new_string: 'different now' });
    const lines = Array.from({ length: 70 }, (_, i) => '+' + i + 'x'.repeat(4000));
    const hunks = [
      { oldStart: 1, oldLines: 1, newStart: 1, newLines: 70, lines: ['-old', ...lines] },
      { oldStart: 12, oldLines: 1, newStart: 81, newLines: 1, lines: ['-then', '+last'] },
    ];
    b.result('one', 'ok', { structured: { filePath: '/repo/a.ts', structuredPatch: hunks } });
    b.end(['u1']);
    host.keep(C, b.events);
    const other = 'another' as SessionId;
    useSessions.setState({ records: new Map([[APP, { ...useSessions.getState().records.get(APP)!, engineSessionId: other }]]) });
    await shown(talk(8, 9).map(e => ({ ...e, sessionId: other })));
    await go('u1');
    act(() => farOf(APP).said!.open!());
    await settle();
    act(() => useTranscriptStore.getState().expandAll(farOf(APP).open!.window.key, { cells: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open full log' }));
    expect(openFile).not.toHaveBeenCalled();
    const tab = useLayout.getState().panelBySession.get(APP)?.activeTabId;
    const log = tab ? instanceOf(tab)?.state as LogHandle : null;
    expect(log?.snapshot()).toMatchObject({ path: null, inline: true, window: { from: 0, to: 0 } });
    act(() => leaveFar(APP));
    await log!.loadMore();
    const pages = [...log!.snapshot().pages.values()];
    expect(pages).toHaveLength(2);
    expect(pages.map(p => p.text).join('')).toBe(['@@ -1,1 +1,70 @@', '-old', ...lines, '@@ -12,1 +81,1 @@', '-then', '+last'].join('\n'));
    expect(fake.invoked('fs.readSpill')).toHaveLength(0);
  });

  it('asks for an omitted picture by the window’s branch and event, resuming after a cut', async () => {
    const events = talk(1, 2);
    const user = events.find(e => e.kind === 'user.message')!;
    if (user.kind !== 'user.message') throw new Error('no user');
    const body = JSON.stringify({ ...user, content: [{ type: 'text', text: 'caption' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }] });
    const bytes = Buffer.byteLength(body);
    host.first.push({ is: 'window', branch: 'b1', conversation: C, session: { is: 'there', appSessionId: APP }, before: null, after: null, end: true,
      events, omitted: [{ event: user.id, bytes, picture: 9 }] });
    await shown(talk(8, 9));
    await go('u1');
    fireEvent.click(await screen.findByRole('button', { name: /Load picture/ }));
    await waitFor(() => expect(fake.invoked('history.result')).toHaveLength(1));
    expect(fake.invoked('history.result')[0]).toMatchObject({ of: { conversation: C }, item: { is: 'event', event: user.id }, branch: 'b1', offset: 0 });
    await act(() => fake.reply('history.result', { is: 'part', offset: 0, length: 10, bytes, content: body.slice(0, 10), version: 'v1', truncated: true }));
    await act(() => fake.fail('history.result', 'cut', 'host_unavailable'));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fake.invoked('history.result')[2]).toMatchObject({ offset: 10, version: 'v1' }));
    await act(() => fake.reply('history.result', { is: 'part', offset: 10, length: bytes - 10, bytes, content: body.slice(10), version: 'v1', truncated: false }));
    await waitFor(() => expect(far().querySelector('img[src="data:image/png;base64,iVBORw0KGgo="]')).not.toBeNull());
  });

  it('covers the present, which stays and hears, says what it is, and lands on the message', async () => {
    host.keep(C, talk(1, 40));
    await shown(talk(36, 40));
    await go('m2-u0', { words: 'answer' });
    await settle();
    expect(far().getAttribute('aria-label')).toBe('Earlier in this conversation');
    expect(under().inert).toBe(true);
    expect(within(under()).getByText('answer 40')).toBeTruthy();
    expect(document.activeElement?.textContent).toContain('answer 2');
    expect(document.activeElement?.hasAttribute('data-landed')).toBe(true);
    expect(within(far()).queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  it('is asked for anew at the block being read, once its machine has lost the reading', async () => {
    const b = builder();
    b.turn('u1');
    for (let block = 0; block < 12; block++) b.text('m1', block, `part ${block}`);
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'done');
    b.end(['u1']);
    const one = b.events.map((event) => (event.kind === 'assistant.block.complete' && event.apiMessageId === 'm1' ? { ...event, messageUuid: 'm1' as MessageUuid } : event));
    host.keep(C, [...one, ...talk(2, 40).slice(-8)]);
    await shown(talk(39, 40));
    await go('m1', { block: 7 });
    await settle();
    const { window } = farOf(APP).open!;
    const top = [...far().querySelectorAll('[data-row-id^="text:m1:"]')].find((row) => row.getBoundingClientRect().bottom > scrollerIn(far()).getBoundingClientRect().top + 1)!.getAttribute('data-row-id')!;
    expect(top).not.toBe('text:m1:0');
    const asked = host.asked.length;
    host.restart();
    await act(async () => window.loadNewer());
    await settle();
    expect(host.asked.slice(asked).flatMap(({ ask }) => ('around' in ask.from ? [ask.from.around] : []))).toEqual([{ message: 'm1', block: Number(top.split(':')[2]) }]);
  });

  it('goes back at one press, and says when something new is there and when it waits for the person', async () => {
    host.keep(C, talk(1, 40));
    await shown(talk(36, 40));
    await go('m2-u0');
    const back = () => within(far()).getByRole('button', { name: /Back to now/ });
    expect(back().textContent).toBe('Back to now');
    act(() => hear(talk(41, 41)));
    expect(back().textContent).toBe('New messages');
    act(() => useAttention.setState({ bySession: new Map([[APP, [item(APP, 'question', '2026-12-30T10:00:00.000Z') as AttentionItem]]]) }));
    expect(back().textContent).toBe('Waiting for you');
    fireEvent.click(back());
    expect(far()).toBeNull();
    expect(under().inert).toBe(false);
    expect(within(under()).getByText('answer 41')).toBeTruthy();
  });

  it('gives way to a message the person sends and to a jump in the present', async () => {
    host.keep(C, talk(1, 40));
    await shown(talk(36, 40));
    await go('m2-u0');
    act(() => useTranscriptStore.getState().requestSendFollow(APP));
    expect(far()).toBeNull();
    await go('m2-u0');
    act(() => useTranscriptStore.getState().jumpTo(APP, 'text:m40:0' as never));
    expect(far()).toBeNull();
  });

  it('says of an ended conversation when and where it ended, over what its tab shows of it', async () => {
    host.keep(C, talk(1, 9)).ended = { at: '2026-12-01T12:00:00.000Z', title: 'Old work' };
    await shown(talk(8, 9));
    await go('m2-u0');
    expect(within(far()).getByRole('heading').textContent).toBe('Old work');
    expect(far().textContent).toMatch(/Ended .*Dec.* · on /);
    fireEvent.click(within(far()).getByRole('button', { name: /Back to now/ }));
    expect(far()).toBeNull();
  });

  it('does not hand an ended conversation over to the present by itself, nor says that it goes on', async () => {
    host.keep(C, talk(1, 40)).ended = { at: null, title: 'Old work' };
    await shown(talk(20, 40));
    await go('m14-u0');
    await settle();
    for (let i = 0; i < 40 && far() !== null; i++) await wheel(far(), 60);
    expect(far()).not.toBeNull();
    expect(screen.queryByText('The conversation goes on now')).toBeNull();
  });

  // RW10 P2: the row a place lands on is marked, and the words in it
  it('marks the words of a place in the present as it does in a window, also when it comes back from one', async () => {
    const marks = new Map<string, { ranges: Range[] }>();
    vi.stubGlobal('Highlight', class { readonly ranges: Range[]; constructor(...ranges: Range[]) { this.ranges = ranges; } });
    const { escape } = CSS;
    vi.stubGlobal('CSS', { escape, highlights: marks });
    const marked = () => [...marks.values()].flatMap(({ ranges }) => ranges).map((range) => [range.toString(), rowIdOf(range.startContainer.parentElement!)]);
    host.keep(C, talk(1, 40));
    await shown(talk(36, 40));
    await go('m39-u0', { words: 'answer' });
    await settle();
    expect(far()).toBeNull();
    expect(marked()).toEqual([['answer', 'text:m39:0']]);
    expect(document.activeElement?.hasAttribute('data-landed')).toBe(true);
    await go('m2-u0', { words: 'answer' });
    await settle();
    expect(marked()).toEqual([['answer', 'text:m2:0']]);
    await go('m38-u0', { words: 'answer' });
    await settle();
    expect(marked()).toEqual([['answer', 'text:m38:0']]);
  });
});

describe('nothing in a far window acts (P5)', () => {
  function everything() {
    const b = builder();
    b.turn('u1', 'Look at /repo/a.ts');
    b.toolUse('read', 'Read', { file_path: '/repo/a.ts' });
    b.result('read', '1\tx', { structured: { type: 'text', file: { filePath: '/repo/a.ts', content: 'x', numLines: 1, startLine: 1, totalLines: 1 } } as never });
    b.toolUse('edit', 'Edit', { file_path: '/repo/a.ts', old_string: 'x', new_string: 'y' });
    b.result('edit', 'ok', { structured: { filePath: '/repo/a.ts', oldString: 'x', newString: 'y', originalFile: 'x', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-x', '+y'] }], userModified: false, replaceAll: false } as never });
    b.toolUse('denied', 'Bash', { command: 'rm -rf x' });
    b.result('denied', 'No', { isError: true, denial: 'permission-rule' as never });
    b.toolUse('agent', 'Agent', { description: 'Survey', prompt: 'Look around', subagent_type: 'Explore' });
    b.emit('subagent.started', { taskId: task('task-1'), toolUseId: tool('agent'), agentId: 'a1', description: 'Survey', subagentType: 'Explore', prompt: 'Look around', isBackground: false } as never);
    b.emit('tool.use', { toolUseId: tool('inner'), toolName: 'Bash', input: { command: 'ls' }, apiMessageId: 'x' as never, messageUuid: 'x' as never }, { parentToolUseId: parent('agent') });
    b.result('agent', 'found it', { structured: { agentId: 'a1' } as never });
    b.toolUse('send', 'SendMessage', { to: 'other', message: 'hello' });
    b.result('send', 'ok');
    b.toolUse('list', 'ListAgents', {});
    b.result('list', 'none');
    b.toolUse('plan', 'ExitPlanMode', { plan: '# A plan\n\n1. Do it' });
    b.text('m1', 0, 'See [the docs](https://example.com) and `/repo/a.ts`.\n\n```ts\nconst a = 1;\n```');
    b.toolUse('ask', 'AskUserQuestion', { questions: [{ question: 'Which one?', header: 'Pick', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] });
    return b.events;
  }
  const given = () => ({
    openFile: vi.fn(), openExternal: vi.fn(), openSubagent: vi.fn(), openFullLog: vi.fn(), reviewChanges: vi.fn(), editAndResubmit: vi.fn(), editPrompt: vi.fn(), loadSpill: vi.fn(() => Promise.resolve('')),
    openAsk: vi.fn(), openArtifact: vi.fn(), openSideThread: vi.fn(), openSheet: vi.fn(), openTaskBoard: vi.fn(), openBrowserUrl: vi.fn(), openBrowserTab: vi.fn(), replyToPeer: vi.fn(() => Promise.resolve()), openDelivered: vi.fn(() => Promise.resolve(null)), revealDelivered: vi.fn(() => Promise.resolve(null)),
  });
  async function opened(inPresent: boolean) {
    host.keep(C, everything()).agents.set('a1', talk(1, 1));
    if (!inPresent) useSessions.setState({ records: new Map([...useSessions.getState().records].map(([id, record]) => [id, { ...record, engineSessionId: 'another' as SessionId }])) });
    const acts = given();
    offs.push(registerTranscriptActions(acts as never));
    await shown(talk(39, 40).map((event) => ({ ...event, sessionId: (inPresent ? C : 'another') as SessionId })));
    useAttention.setState({ bySession: new Map([[APP, [item(APP, 'question', '2026-12-30T10:00:00.000Z', { request: { requestId: 'r', toolUseId: 'ask', taskId: null, agentId: null } as never }) as AttentionItem]]]) });
    await go('u1');
    if (!inPresent) act(() => farOf(APP).said!.open!());
    await settle();
    act(() => useTranscriptStore.getState().expandAll(farOf(APP).open!.window.key, { cells: true }));
    await settle();
    return acts;
  }

  it('holds no control of a question, a permission, a plan or a message, though one of the same call waits now', async () => {
    const acts = await opened(true);
    const asked = fake.calls.length;
    expect(within(far()).getAllByText(/Which one\?/).length).toBeGreaterThan(0);
    for (const control of far().querySelectorAll<HTMLElement>('button, a, [role="button"], input, textarea')) {
      if (control.matches('.far-now, .far-goes-on')) continue;
      act(() => void fireEvent.click(control));
      act(() => void fireEvent.keyDown(control, { key: 'Enter' }));
      if (far() === null) throw new Error(`${control.textContent} left the window`);
    }
    await settle();
    for (const [name, act_] of Object.entries(acts)) if (!['openFile', 'openExternal', 'loadSpill'].includes(name)) expect(act_, name).not.toHaveBeenCalled();
    expect(far().querySelector('[data-request-waiting]')).toBeNull();
    expect(fake.calls.slice(asked).filter((call) => call.startsWith('invoke ') && call !== 'invoke ownerChannel.state')).toEqual([]);
  });

  it('opens a file by the session’s own id where the session is in this conversation, and is its name elsewhere', async () => {
    const acts = await opened(true);
    fireEvent.click(within(far()).getAllByRole('button', { name: /a\.ts/ }).at(-1)!);
    expect(acts.openFile).toHaveBeenCalled();
    expect(acts.openFile.mock.calls.every((call: unknown[]) => call[2] === APP)).toBe(true);
    cleanup();
    act(() => leaveFar(APP));
    useTranscriptStore.getState().drop(APP);
    const others = await opened(false);
    expect(far().querySelectorAll('button.transcript-chip').length).toBe(0);
    expect(far().textContent).toContain('a.ts');
    expect(others.openFile).not.toHaveBeenCalled();
  });

  it('opens a link as one of the machine it was read on, whatever the session’s own is', async () => {
    const acts = await opened(true);
    fireEvent.click(within(far()).getByRole('link', { name: 'the docs' }));
    expect(acts.openExternal).toHaveBeenLastCalledWith('https://example.com/', APP, { machine: TEST_MACHINE });
  });

  it('opens a link in a tab of no session as one of the machine it was read on', async () => {
    const acts = given();
    offs.push(registerTranscriptActions(acts as never));
    host.keep(C, everything()).ended = { at: null, title: null };
    await act(() => readPlace('reading', { machine: OTHER_MACHINE, place: { conversation: C, message: 'm1-u0' as MessageUuid } }, () => {}));
    render(<FarView tab="reading" session={null} />);
    fireEvent.click(await screen.findByRole('link', { name: 'the docs' }));
    expect(acts.openExternal).toHaveBeenLastCalledWith('https://example.com/', null, { machine: OTHER_MACHINE });
    act(() => leaveFar('reading'));
  });

  it('opens no file of an ended conversation as the live session’s', async () => {
    host.keep(C, everything()).ended = { at: null, title: 'Old work' };
    const acts = given();
    offs.push(registerTranscriptActions(acts as never));
    await shown(talk(39, 40));
    await go('u1');
    await settle();
    act(() => useTranscriptStore.getState().expandAll(farOf(APP).open!.window.key, { cells: true }));
    await settle();
    expect(far().dataset.far).toBe('ended');
    expect(far().querySelectorAll('button.transcript-chip').length).toBe(0);
    expect(within(far()).getByRole('button', { name: /Back to now/ })).toBeTruthy();
  });

  it('opens an agent’s transcript as history over it, and comes back to where it was', async () => {
    const acts = await opened(true);
    await act(async () => { fireEvent.click(within(far()).getByRole('button', { name: "Survey" })); });
    await settle();
    expect(acts.openSubagent).not.toHaveBeenCalled();
    expect(far().dataset.far).toBe('agent');
    expect(host.asked.at(-1)!.ask).toEqual({ of: { conversation: C }, agent: 'a1' as AgentId, from: { end: true } });
    expect(within(far()).getByText('answer 1')).toBeTruthy();
    fireEvent.click(within(far()).getByRole('button', { name: /Back to the conversation/ }));
    await settle();
    expect(far().dataset.far).toBe('window');
    expect(farRows().length).toBeGreaterThan(0);
  });
});

describe('the seam (P4)', () => {
  const tops = (root: HTMLElement) => new Map([...root.querySelectorAll('[data-row-id]')].map((row) => [row.getAttribute('data-row-id')!, row.getBoundingClientRect().top] as const).filter(([, top]) => top > -40 && top < PANE));
  async function towards(steps = 60) {
    let before = new Map<string, number>();
    for (let i = 0; i < steps && far() !== null; i++) {
      before = tops(far());
      const scroller = scrollerIn(far());
      const at = scroller.scrollTop;
      await wheel(far(), 60);
      if (far() === null) before = new Map([...before].map(([id, top]) => [id, top - (Math.min(at + 60, Infinity) - at)] as const));
    }
    return before;
  }

  it('is the present, standing as the window stood, once the reader comes to it', async () => {
    host.keep(C, talk(1, 40));
    await shown(talk(20, 40));
    await go('m14-u0');
    await settle();
    const before = await towards();
    expect(far()).toBeNull();
    const after = tops(under());
    const both = [...before].filter(([id, top]) => after.has(id) && top > 0);
    expect(both.length).toBeGreaterThan(3);
    for (const [id, top] of both) expect(Math.abs(after.get(id)! - top), id).toBeLessThanOrEqual(1);
    expect(document.querySelectorAll('[data-row-id="text:m22:0"]').length).toBeLessThanOrEqual(1);
  });

  it('never happens under a reader who doesn’t move, or has words selected', async () => {
    host.keep(C, talk(1, 40));
    await shown(talk(1, 40).map((event) => (event.kind === 'user.message' && event.messageUuid === 'u3' ? { ...event, messageUuid: 'u3x' as MessageUuid } : event)));
    await go('u3');
    await settle(300);
    expect(far()).not.toBeNull();
    vi.spyOn(document, 'getSelection').mockReturnValue({ isCollapsed: false, anchorNode: far() } as never);
    await wheel(far(), 200);
    await wheel(far(), 200);
    expect(far()).not.toBeNull();
  });

  it('waits for an open find bar, which would go with the window', async () => {
    host.keep(C, talk(1, 40));
    await shown(talk(20, 40));
    await go('m14-u0');
    act(() => paneControlsIn(far())!.find!.open());
    await waitFor(() => expect(far().querySelector('[data-transcript-find]')).not.toBeNull(), { timeout: 5000 });
    act(() => far().focus());
    await towards(40);
    expect(far()).not.toBeNull();
    fireEvent.keyDown(far().querySelector('.transcript')!, { key: 'Escape' });
    await waitFor(() => expect(far().querySelector('[data-transcript-find]')).toBeNull());
    await wheel(far(), -60);
    await towards();
    expect(far()).toBeNull();
  });

  it('is a line that the conversation goes on now where the two are not the same', async () => {
    const events = talk(1, 24);
    host.keep(C, events);
    // the present took back what the transcript still has
    await shown(events.slice(84).filter((event) => !(event.kind === 'assistant.block.complete' && event.apiMessageId === 'm24')));
    await go('m21-u0');
    expect(far()).not.toBeNull();
    await towards(20);
    expect(far()).not.toBeNull();
    const line = within(far()).getByRole('button', { name: 'The conversation goes on now' });
    fireEvent.click(line);
    expect(far()).toBeNull();
    expect(screen.queryByText('The conversation goes on now')).toBeNull();
  });

  it('waits while a row in view stands elsewhere in the present, and comes once it is behind the reader', async () => {
    farHeight = (id) => (id === 'text:m15:0' ? 130 : 40); // as one still in its light form there, or drawn by a mod
    host.keep(C, talk(1, 40));
    await shown(talk(12, 40));
    await go('m9-u0');
    let seen = 0;
    for (let i = 0; i < 60 && far() !== null; i++) {
      if (tops(far()).has('text:m15:0')) seen += 1;
      await wheel(far(), 60);
    }
    expect(seen).toBeGreaterThan(3);
    expect(far()).toBeNull();
    expect(tops(under()).has('text:m15:0')).toBe(false);
  });

  it('leaves the present where its reader left it, whatever was tried', async () => {
    farHeight = () => 44;
    host.keep(C, talk(1, 40));
    await shown(talk(12, 40));
    await go('m9-u0');
    const at = tops(under());
    await towards(12);
    expect(tops(under())).not.toEqual(at);
    fireEvent.click(within(far()).getByRole('button', { name: 'Back to now' }));
    await settle();
    expect(tops(under())).toEqual(at);
  });
});

// RW10 P7 as the person meets it
describe('Find past what is loaded', () => {
  const words = (n: number) => ([4, 40, 41].includes(n) ? `answer ${n}: a gauge` : `answer ${n}`);
  const spoken = (from: number, to: number) => {
    const b = builder();
    for (let n = 1; n <= to; n++) {
      b.turn(`u${n}`);
      b.text(`m${n}`, 0, words(n));
      b.end([`u${n}`]);
    }
    return b.events.slice((from - 1) * 4).map((event) => ({ ...event, sessionId: C }));
  };
  const bar = (root: ParentNode = document) => root.querySelector<HTMLElement>('[data-transcript-find]');
  const field = () => bar()!.querySelector('input')!;
  const count = () => bar()!.querySelector('[role="status"]')!.firstChild!.textContent;
  const press = (name: string) => act(async () => void fireEvent.click(within(bar()!).getByText(name)));
  const enter = (shiftKey = false) => act(async () => void fireEvent.keyDown(field(), { key: 'Enter', shiftKey }));
  async function find(query: string) {
    act(() => paneControlsIn(under())!.find!.open());
    await waitFor(() => expect(bar()).not.toBeNull(), { timeout: 5000 });
    fireEvent.change(field(), { target: { value: query } });
    await waitFor(() => expect(count()).toMatch(/ \/ |^0$/), { timeout: 2000 });
  }
  beforeEach(async () => {
    host.keep(C, spoken(1, 60), APP);
    const source = { key: APP, subscribe: () => () => {}, snapshot: () => Promise.resolve(spoken(56, 60)), older: { state: createStore(() => ({ more: true, loadingOlder: false, olderFailed: null, revision: 0 })), loadOlder: () => {} } };
    render(<StrictMode><WithFar tab={APP}><Transcript source={source} variant="session" navigationKeys /></WithFar></StrictMode>);
    await waitFor(() => expect(useTranscriptStore.getState().entries[APP]?.phase).toBe('live'));
  });

  it('goes to the match in a far window, whose bar has the words, the match and the keyboard', async () => {
    await find('gauge');
    expect(count()).toBe('0');
    await press('Search earlier messages');
    await waitFor(() => expect(far()).not.toBeNull());
    await waitFor(() => expect(bar(far())).not.toBeNull());
    expect(bar(under())).toBeNull();
    expect(document.querySelectorAll('[data-transcript-find]').length).toBe(1);
    expect(field().value).toBe('gauge');
    expect(document.activeElement).toBe(field());
    await waitFor(() => expect(count()).toBe('2 / 2')); // the answers of 40 and 41
    // on from its first, and again
    await enter(true);
    expect(count()).toBe('1 / 2');
    await enter(true);
    await waitFor(() => expect(farRows().map((row) => row.id)).toContain('text:m4:0'));
    await waitFor(() => expect(count()).toMatch(/^1 \/ /));
    expect(document.activeElement).toBe(field());
    await enter(true);
    await waitFor(() => expect(bar()!.textContent).toContain('Nothing earlier matches'));
    // Esc closes it, and the window has the keyboard
    fireEvent.keyDown(field(), { key: 'Escape' });
    await waitFor(() => expect(bar()).toBeNull());
    expect(document.activeElement).toBe(far());
  });

  it('is the present again, with its bar, at a match there', async () => {
    await go('u20');
    act(() => paneControlsIn(far())!.find!.open());
    await waitFor(() => expect(bar(far())).not.toBeNull());
    fireEvent.change(field(), { target: { value: 'answer 58' } });
    await waitFor(() => expect(count()).toBe('0'), { timeout: 2000 });
    await enter();
    await waitFor(() => expect(far()).toBeNull());
    await waitFor(() => expect(bar(under())).not.toBeNull());
    await waitFor(() => expect(count()).toBe('1 / 1'));
    expect(document.activeElement).toBe(field());
  });

  it('says the share searched while it looks, and Esc ends it', async () => {
    host.findStep = 8;
    host.findDelayMs = 60;
    await find('gyroscope');
    await press('Search earlier messages');
    await waitFor(() => expect(bar()!.textContent).toMatch(/Searching earlier messages…\d+%/));
    fireEvent.keyDown(field(), { key: 'Escape' });
    await waitFor(() => expect(bar()!.textContent).toContain('Search earlier messages'));
    const { length } = host.searches;
    await settle(200);
    expect(host.searches.length).toBe(length);
  });
});
