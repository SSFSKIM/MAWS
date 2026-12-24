// E3 (M3): the Side pane (E3 execution document, Design §6, M3's proofs): one tab per session, re-targeted by `open`;
// the chip strip of the session's threads, newest first; the thread view yielding to a main tab of the same thread
// and publishing the child it draws for the unread rule.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import { promotionMessage } from '@shared/anchor/message';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { Lineage, SessionRecord } from '@shared/graph/session';
import type { SideExchange } from '@shared/side/question';
import { record, status } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import { rowsOf } from '../transcript/model/derive';
import { applyEvents, createState } from '../transcript/model/reduce';
import { builder, uuid } from '../transcript/model/test-events';
import { instanceOf, panelHost } from '../panel/host';
import type { PanelToolContext } from '../panel/tool';
import { useLayout } from '../stores/layout';
import { activeTab, sessionOfTab } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import { A, B, panelOf, resetPanelStores } from '../test-support/panel';
import { openSideThread, SIDE_TOOL_ID } from './actions';
import { BtwWidget } from './BtwWidget'; // UX wave U4a
import { registerSidePane } from './register';
import { btwCardOf, resetSideQuestions, setInlineQuestions, sideChildrenShown, sidePaneOf, useBtwCards, useSidePane } from './store';
import { sideThreadsOf, sideTool } from './SideTool';
import { promotionQuestionOf } from './ThreadView';
import { registerPanelTool } from '../panel/host';
import { filesTool } from '../tools/code/files/FilesTool'; // UX wave U6b-1
import { useViewer } from '../tools/code/viewer/viewer-store';
import { openFile } from '../tools/code/open-file';
import { accessibleText } from '../test-support/accessible-text';

const descriptionOf = (element: Element) => document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent ?? null;

// UX wave U6b-4b (R4): the opener the answers' chips call, spied through to the real one, so a case counts its calls
vi.mock('../tools/code/open-file', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tools/code/open-file')>();
  return { ...actual, openFile: vi.fn(actual.openFile) };
});

const ONE = at('side-one' as AppSessionId);
const TWO = at('side-two' as AppSessionId);
const ANCHOR: Anchor = { kind: 'file-line', locator: '/work/app-a/x.ts#L42', label: 'x.ts:42', path: '/work/app-a/x.ts', line: 42 };

const lineage = (over: Partial<Lineage> = {}): Lineage => ({ kind: 'side-thread', parentAppSessionId: A, parentEngineSessionId: null, anchor: ANCHOR, openedBy: 'comment', ...over });
const thread = (id: AppSessionId, createdAt: string, over: Partial<Lineage> = {}): SessionRecord => ({ ...record(id), createdAt, lineage: lineage(over) });

const sideTabs = (id: AppSessionId) => (panelOf(id)?.tabs ?? []).filter((t) => t.toolId === SIDE_TOOL_ID);
const shown = () => sessionOfTab(activeTab(useLayout.getState().main));

function withThreads(...threads: SessionRecord[]) {
  const records = new Map(useSessions.getState().records);
  for (const t of threads) records.set(t.appId, t);
  useSessions.setState({ records });
}

function ctx(over: Partial<PanelToolContext> = {}): PanelToolContext {
  return { appSessionId: A, session: record(A), status: null, pinned: false, visible: true, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: panelHost.addTool, editorHost: { surface: 'panel', tabId: 'side:test' }, ...over };
}

function mount(over: Partial<PanelToolContext> = {}) {
  const Body = sideTool.render;
  return render(<Body state={{ appSessionId: A }} ctx={ctx(over)} />);
}

beforeEach(() => {
  resetPanelStores();
  useSidePane.setState({ panes: new Map() });
  registerSidePane();
});
afterEach(() => cleanup());

describe('the Side pane', () => {
  it('one tab per session: a second open re-targets it to the other thread', () => {
    act(() => openSideThread(A, ONE));
    act(() => openSideThread(A, TWO));
    const tabs = sideTabs(A);
    expect(tabs).toHaveLength(1);
    expect(panelOf(A)?.activeTabId).toBe(tabs[0].id);
    expect(instanceOf(tabs[0].id)?.state).toEqual({ appSessionId: A });
    expect(sidePaneOf(useSidePane.getState(), A).view).toEqual({ kind: 'thread', childAppSessionId: TWO });
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
  });

  it('lists the session’s side threads newest first, not its forks or another session’s threads', () => {
    const fork = { ...record(at('fork-x')), lineage: lineage({ kind: 'fork', openedBy: 'fork', anchor: undefined }) };
    const other = thread(at('other-thread' as AppSessionId), '2026-10-06T03:00:00.000Z', { parentAppSessionId: B });
    withThreads(thread(ONE, '2026-10-06T01:00:00.000Z'), thread(TWO, '2026-10-06T02:00:00.000Z', { anchor: undefined, openedBy: 'btw' }), fork, other);
    expect(sideThreadsOf(useSessions.getState().records, A).map((r) => r.appId)).toEqual([TWO, ONE]);
    mount();
    const chips = [...document.querySelectorAll('[data-side-chip]')]; // UX wave U4a: no question chip leads them
    expect(chips.map((chip) => chip.textContent?.replace(/^\W+/, ''))).toEqual(['Side question', 'x.ts:42']);
    expect(chips[0].getAttribute('aria-current')).toBe('true'); // no view chosen: the newest
  });

  it('the thread view yields to a tab of the thread, in either place, and comes back when that tab closes; it publishes the child only while drawn', async () => {
    withThreads(thread(ONE, '2026-10-06T01:00:00.000Z'));
    act(() => openSideThread(A, ONE));
    mount();
    expect(screen.getByRole('button', { name: 'Open x.ts:42' })).toBeTruthy();
    expect(sideChildrenShown()).toEqual(new Map([[A, ONE]]));
    await userEvent.click(screen.getByRole('button', { name: 'Open as tab' }));
    // the word cut (P424): only the button is drawn, the sentence its tooltip and description
    expect(descriptionOf(screen.getByRole('button', { name: 'Go to tab' }))).toBe('Open in a tab of its own');
    expect(accessibleText(document.body)).not.toContain('Open in a tab of its own');
    act(() => void useLayout.getState().moveTo(`session:${ONE}`, { place: 'side' }));
    expect(screen.getByRole('button', { name: 'Go to tab' })).toBeTruthy();
    expect(sideChildrenShown()).toEqual(new Map());
    act(() => useLayout.getState().closeTab(`session:${ONE}`));
    expect(screen.queryByRole('button', { name: 'Go to tab' })).toBeNull();
    expect(sideChildrenShown()).toEqual(new Map([[A, ONE]]));
    cleanup();
    mount({ visible: false });
    expect(sideChildrenShown()).toEqual(new Map());
  });
});

// E3 (M4): side questions, under a thread in the pane since UX wave U4a moved a session's own to its card (Design §7),
// and a promoted thread's header (M3's review)
describe('the Side pane and side questions', () => {
  beforeEach(() => resetSideQuestions());

  // M7's review, 2: a pick of /btw (or a bare /btw) in a thread hosted in its parent's pane answers where a typed question
  // does, under the thread, with its field focused; no card opens in the thread's pane
  it('a pick of /btw in a hosted thread opens the questions under its thread view, focused, and no card', async () => {
    withThreads(thread(ONE, '2026-10-06T01:00:00.000Z'));
    window.maws = fakeClient({ 'side.question.list': { exchanges: [] } }).client as unknown as PreloadBridge;
    useSessions.setState((s) => ({ engine: new Map(s.engine).set(ONE, status(ONE, { process: 'ready' } as never)) }));
    act(() => openSideThread(A, ONE));
    mount();
    expect(sideChildrenShown().get(A)).toBe(ONE); // hosted: the pane draws it
    const close = vi.fn();
    render(<BtwWidget appSessionId={ONE} args="" close={close} />);
    expect(close).toHaveBeenCalledTimes(1);
    const view = document.querySelector<HTMLElement>(`[data-side-thread-view="${ONE}"] [data-side-btw-view="${ONE}"]`);
    expect(view).not.toBeNull();
    expect(document.activeElement).toBe(view!.querySelector('textarea'));
    expect(document.querySelector('[data-btw-card]')).toBeNull();
    expect(btwCardOf(useBtwCards.getState(), ONE).view).toBe('closed');
  });

  it('a thread promoted inside a promoted thread names its own question, the last promotion prompt, after a disk read', () => {
    const b = builder();
    b.emit('turn.started', { userMessageUuid: uuid('u1'), origin: 'human' });
    b.emit('user.message', { messageUuid: uuid('u1'), content: promotionMessage([{ question: 'The outer question?', response: 'Outer.' }], null, 'a1b2'), isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    b.end(['u1']);
    b.emit('turn.started', { userMessageUuid: uuid('u2'), origin: 'human' });
    b.emit('user.message', { messageUuid: uuid('u2'), content: promotionMessage([{ question: 'The inner question?', response: 'Inner.' }], null, 'a1b2'), isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    expect(promotionQuestionOf(rowsOf(applyEvents(createState(null, null), b.events)))).toBe('The inner question?');
  });
});

// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R4, L6): a path in a side thread's question
// answers opens the file for the thread's own session, as a chip of its transcript does, with its parent in front.
describe('a path in a side thread’s question answers (U6b-4b)', () => {
  const answer = (response: string): SideExchange => ({ id: 'op-1', question: 'Where?', state: 'answered', response, synthetic: false, error: null, askedAt: '2026-10-06T10:00:00.000Z', answeredAt: '2026-10-06T10:00:02.000Z' });
  const filesBeside = (id: AppSessionId) => (panelOf(id)?.tabs ?? []).filter((tab) => tab.toolId === 'files').map((tab) => useLayout.getState().panelParams[tab.id]);
  let unregister: () => void;
  beforeEach(() => {
    resetSideQuestions();
    useViewer.getState().reset();
    vi.mocked(openFile).mockClear();
    unregister = registerPanelTool(filesTool);
  });
  afterEach(() => unregister());

  it('a click opens the file beside the thread’s own chat at its line', async () => {
    withThreads(thread(ONE, '2026-10-06T01:00:00.000Z'));
    window.maws = fakeClient({ 'side.question.list': { exchanges: [answer('See [a](/work/a.ts#L12).')] }, 'files.watch': undefined, 'files.unwatch': undefined }).client as unknown as PreloadBridge;
    act(() => openSideThread(A, ONE));
    mount();
    act(() => setInlineQuestions(ONE, true));
    const chip = await screen.findByRole('button', { description: '/work/a.ts' }); // board ticket 815: a path link's path is its tip
    expect(chip.closest(`[data-side-btw-view="${ONE}"]`)).not.toBeNull();
    expect(shown()).toBe(A); // the parent in front
    act(() => void fireEvent.click(chip));
    expect(vi.mocked(openFile).mock.calls).toEqual([[ONE, '/work/a.ts', 12, { main: false, apart: true }]]); // one open per click, the tabs' reuse aside
    expect(filesBeside(ONE)).toEqual([{ file: '/work/a.ts', line: 12 }]); // a kept tab, as from the transcript (U6b-1's Decision Log 27)
    expect(filesBeside(A)).toEqual([]);
  });
});
