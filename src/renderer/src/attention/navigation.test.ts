import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, AttentionId, RequestId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { ASK_SHEET_TOOL_ID } from '@shared/maws/panes';
import { addressOf } from '@shared/machine/address';
import { item, remoteRow } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { useSessions, type ListedSession } from '../stores/sessions';
import { runAction } from '../keymap/actions-runtime';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { surfaceTabs } from '../panel/surface-model';
import { activeTab, currentSet } from '../stores/layout-model';
import { useNotices } from '../stores/notices';
import { registerFocusTarget, resetComposerStore, useComposerStore } from '../stores/composer';
import { hideSideChild, showSideChild } from '../side/store';
import { hideCardThread, showCardThread, showPeerThread } from '../side/card/store'; // P2-E1; Peers M3
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { applyAskEvents, resetAskSheets } from '../tools/maws/ask/store';
import { closeCard, floatSplit, useFloatingCard } from '../shell/floating'; // P4-B3
import { connectAttention } from './navigation';
import { registerTranscriptActions } from '../transcript/view/registry'; // the question sheet's C3 M4

// P5 O6 M2: `file` is the scenario as main holds it (bare), which `fillStores` lifts into the stores; `nine` is the page's
// view of it, whose ids are addresses. `fake` is the page's client, so its answers and events carry addresses too.
const file = scenarioFile('nine-sessions');
const nine = pageScenario(file);
const idOf = (title: string) => nine.sessions.find((r) => r.title.text === title)!.appId;
const active = () => activeTab(useLayout.getState().main)?.id;
let fake: ReturnType<typeof fakeClient>;
let disconnect: () => void;
// A surface opened beside the chat: the first in view, a second in the lower group (UX wave U8b: one tab in view per group).
const showSurface = (appSessionId: AppSessionId, toolId: string) => {
  const tab = { id: `${toolId}:probe`, toolId, pinned: false };
  useLayout.getState().setPanelTabs(appSessionId, { tabs: [...useLayout.getState().effectivePanelTabs(appSessionId), tab], activeTabId: tab.id });
  if (surfaceTabs(useLayout.getState(), appSessionId).length === 0) useLayout.getState().showSurfaceTab(appSessionId, tab.id);
  else useLayout.getState().moveSurfaceTab(appSessionId, tab.id, 'lower');
  return tab.id;
};

beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  fillStores(file);
  useNotices.setState({ notices: [] });
  fake = fakeClient({ 'attention.pendingNavigate': { navigate: null } });
  disconnect = connectAttention(fake.client);
});
afterEach(() => {
  disconnect();
  resetAskSheets();
  useFloatingCard.setState({ closed: false }); // P4-B3
});

// A blocking `maws` ask's originating event (what the Question sheet's store follows and `attention.request` answers).
const askOpened = (requestId: string): SessionEvent =>
  ({ id: `ev-${requestId}`, sessionId: 'eng', at: '2026-09-28T10:00:00Z', seq: 1, agentId: null, parentToolUseId: null, kind: 'maws.ask.opened', askId: `ask-${requestId}`, toolUseId: null, requestId, blocking: true, title: 'Setup', context: null, questions: [] }) as unknown as SessionEvent;

describe('⌘⇧J (attention.next)', () => {
  it('goes to the oldest Needs-you session, then the next one from there', () => {
    runAction('attention.next');
    expect(active()).toBe(`session:${idOf('Fix sidebar drag')}`);
    runAction('attention.next');
    expect(active()).toBe(`session:${idOf('Sidebar interaction pass')}`);
  });

  // UX wave U7b (§N): behind a page the waiting session's tab is not on screen; ⌘⇧J opens it, which leaves the page.
  it('with the one waiting session’s tab in front behind a page, opens that session, which leaves the page', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!;
    useAttention.setState({ bySession: new Map([[fix.appSessionId, fix.items]]), version: useAttention.getState().version + 1 });
    useLayout.getState().openSession(fix.appSessionId);
    useLayout.getState().openDestination({ kind: 'projects' });
    runAction('attention.next');
    expect(useLayout.getState().destination).toBeNull();
    expect(active()).toBe(`session:${fix.appSessionId}`);
  });

  // The architect's ruling (§N, the second table): behind a page no session is current, so with two waiting rows the
  // first, the session behind the page, is opened, not passed over.
  it('with two waiting rows, the first the session behind a page, opens that session and the page closes', () => {
    const [first, second] = [idOf('Fix sidebar drag'), idOf('Sidebar interaction pass')];
    runAction('attention.next');
    expect(active(), 'the first waiting row is the oldest').toBe(`session:${first}`);
    useLayout.getState().openDestination({ kind: 'library' });
    runAction('attention.next');
    expect(useLayout.getState().destination).toBeNull();
    expect(active()).toBe(`session:${first}`);
    runAction('attention.next');
    expect(active(), 'with the page gone, the session in front is passed over again').toBe(`session:${second}`);
  });

  it('goes to the waiting session’s own space, whatever stands in the one shown, a split among it', () => {
    const idle = idOf('Settings idle probe');
    useLayout.getState().openSession(idle);
    useLayout.getState().openSession(idOf('Charter + research'), { here: { place: 'main', pane: 'other' } });
    expect(currentSet(useLayout.getState().main).focusedPane).toBe(1);
    runAction('attention.next');
    expect(useLayout.getState().shown).toBe(idOf('Fix sidebar drag'));
    expect(currentSet(useLayout.getState().main).panes.map((pane) => pane.tabs.map((tab) => tab.id))).toEqual([[`session:${idOf('Fix sidebar drag')}`]]);
    expect(useLayout.getState().spaces.get(idle)?.main.panes).toHaveLength(2);
  });

  // Binding 5: a visit for something in particular shows it where the chat stands
  it('brings the waiting session’s chat into view where it stands in its space', () => {
    const fix = idOf('Fix sidebar drag');
    useLayout.getState().openSession(fix);
    useLayout.getState().openTab({ kind: 'diagnostics' });
    useLayout.getState().goTo(null);
    runAction('attention.next');
    expect(useLayout.getState().shown).toBe(fix);
    expect(active()).toBe(`session:${fix}`);
  });

  it('does nothing when nothing needs you', () => {
    useAttention.setState({ bySession: new Map(), version: useAttention.getState().version + 1 });
    runAction('attention.next');
    expect(useLayout.getState().main).toBe(LAYOUT_DEFAULTS.main); // still the empty pane: no tab opened
  });
});

describe('attention.navigate', () => {
  it('opens the session’s tab, with an item or without', () => {
    const appSessionId = idOf('Charter + research');
    fake.event('attention.navigate', { appSessionId, attentionId: at('att-1'), source: 'notification' });
    expect(active()).toBe(`session:${appSessionId}`);
    const other = idOf('Quota reset recovery');
    fake.event('attention.navigate', { appSessionId: other, attentionId: null, source: 'menu' });
    expect(active()).toBe(`session:${other}`);
  });
});

// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §19, Q12): this machine's board
// item, the next row's oldest, opens the board at its task, with no tab opened or moved in any pane, behind a page too;
// another machine's t7, which this machine's store may also hold, opens that machine's session as today and never the
// local board
describe('a board item', () => {
  const task = (appSessionId: AppSessionId, id: string): AttentionItem => ({
    ...item(appSessionId, 'async_input', '2026-01-01T00:00:00.000Z', { request: { requestId: 't7' as RequestId, toolUseId: null, taskId: null, agentId: null }, summary: 'Log in to the cloud console' }),
    id: id as AttentionId,
  });
  const only = (appSessionId: AppSessionId, items: AttentionItem[]) => useAttention.setState({ bySession: new Map([[appSessionId, items]]), version: useAttention.getState().version + 1 });

  it('of this machine: ⌘⇧J and a notice’s button open the board at its task and no tab, behind a page the same', () => {
    const fix = idOf('Fix sidebar drag');
    only(fix, [task(fix, at('board:t7'))]);
    const main = useLayout.getState().main;
    runAction('attention.next');
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7' });
    expect(useLayout.getState().main, 'no tab opened or moved').toBe(main);
    useLayout.getState().openDestination({ kind: 'projects' });
    runAction('attention.next');
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7' });
    useLayout.getState().closeDestination();
    fake.event('attention.navigate', { appSessionId: fix, attentionId: at('board:t7'), source: 'notification' });
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7' });
    expect(useLayout.getState().main).toBe(main);
  });

  it('of another machine: opens that machine’s session through its lane’s opener as any of its items does, and never this machine’s board', () => {
    const board: string[] = [];
    const offBoard = registerTranscriptActions({ openTaskBoard: (id) => void board.push(id) });
    const theirs = addressOf(OTHER_MACHINE, 'b7' as AppSessionId);
    const opened: ListedSession[] = [];
    const offOpener = registerRemoteOpener('B', (listed) => opened.push(listed));
    useSessions.setState({ listed: new Map([[theirs, { ...remoteRow(OTHER_MACHINE, 'b7', { title: 'Studio b7' }), appId: theirs }]]), listedMachines: new Set([OTHER_MACHINE]) });
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [task(theirs, addressOf(OTHER_MACHINE, 'board:t7'))], greyed: false });
    try {
      runAction('attention.next');
      expect(opened.map((l) => l.appId)).toEqual([theirs]);
      expect(useLayout.getState().destination).toBeNull();
      expect(board, 'another store’s t7 opens nothing of this machine’s').toEqual([]);
    } finally {
      offOpener();
      offBoard();
      useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false });
    }
  });
});

// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6): another machine's item, with no tab open and
// no record, opens through its lane's opener (M2's pane) from ⌘⇧J, a notification click and a fallback toast; a greyed
// machine's item is never ⌘⇧J's answer.
describe('another machine’s items', () => {
  const onB = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
  const listedB = (id: string): ListedSession => ({ ...remoteRow(OTHER_MACHINE, id, { title: `Studio ${id}` }), appId: onB(id) });
  const b1 = item(onB('b1'), 'permission', '2026-09-28T01:00:00Z', { id: addressOf(OTHER_MACHINE, 'att-b1' as AttentionId) }); // older than every local item
  let opened: ListedSession[];
  let offOpener: () => void;
  beforeEach(() => {
    opened = [];
    offOpener = registerRemoteOpener('B', (listed) => opened.push(listed));
    useSessions.setState({ listed: new Map([[onB('b1'), listedB('b1')]]), listedMachines: new Set([OTHER_MACHINE]) });
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1], greyed: false });
  });
  afterEach(() => {
    offOpener();
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false });
  });

  it('⌘⇧J opens the oldest, a listed session with no record, through its lane’s opener', () => {
    runAction('attention.next');
    expect(opened.map((l) => l.appId)).toEqual([onB('b1')]);
  });

  it('⌘⇧J skips a greyed machine’s item, oldest or not', () => {
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [b1], greyed: true });
    runAction('attention.next');
    expect(opened).toEqual([]);
    expect(active()).toBe(`session:${idOf('Fix sidebar drag')}`);
  });

  it('a notification click from the machine opens its item through the opener', () => {
    fake.event('attention.navigate', { appSessionId: onB('b1'), attentionId: b1.id, source: 'notification' }, OTHER_MACHINE);
    expect(opened.map((l) => l.appId)).toEqual([onB('b1')]);
    expect(active()).toBe(`session:${onB('b1')}`); // and its conversation is uncovered where it stands (Binding 5)
  });

  it('a fallback toast names the listed row, and its action opens through the opener; it leaves with its item', () => {
    fake.event('attention.notified', { appSessionId: onB('b1'), attentionId: b1.id, delivery: 'fallback', at: b1.createdAt }, OTHER_MACHINE);
    const [toast] = useNotices.getState().notices;
    expect(toast).toMatchObject({ text: `Studio b1 needs you · ${b1.summary}` });
    toast.actions[0].run();
    expect(opened.map((l) => l.appId)).toEqual([onB('b1')]);
    act(() => useAttention.getState().applyChanged({ appSessionId: onB('b1'), items: [] }, OTHER_MACHINE));
    expect(useNotices.getState().notices).toEqual([]);
  });
});

describe('a navigation queued while no page could hear it (attention.pendingNavigate)', () => {
  it('subscribes first, then asks once; a late answer still opens the session', async () => {
    disconnect();
    const late = fakeClient();
    disconnect = connectAttention(late.client);
    const calls = late.calls.filter((c) => c.includes('attention.navigate') || c.includes('attention.pendingNavigate'));
    expect(calls).toEqual(['on attention.navigate', 'invoke attention.pendingNavigate']);
    const appSessionId = idOf('Quota reset recovery');
    await late.reply('attention.pendingNavigate', { navigate: { appSessionId, attentionId: at('att-q'), source: 'notification' } });
    expect(active()).toBe(`session:${appSessionId}`);
  });

  it('an empty answer opens nothing', async () => {
    disconnect();
    const late = fakeClient();
    disconnect = connectAttention(late.client);
    await late.reply('attention.pendingNavigate', { navigate: null });
    expect(useLayout.getState().main).toBe(LAYOUT_DEFAULTS.main); // still the empty pane: no tab opened
  });
});

describe('failed notification actions', () => {
  it('retains an unsent reply after dismissing its error and adds it to the restored draft without replacing it', async () => {
    const appSessionId = idOf('Charter + research');
    fake.event('attention.notified', { appSessionId, attentionId: null, delivery: 'in-app', at: '2026-10-23T00:00:00Z', error: 'Session unavailable', reply: 'Continue with the next task' });
    const [notice] = useNotices.getState().notices;
    expect(notice).toMatchObject({ level: 'danger', text: expect.stringContaining('Session unavailable') });
    useNotices.getState().dismiss(notice.id);
    expect(useComposerStore.getState().attachmentQueue.get(appSessionId)).toEqual([{ files: [], text: 'Continue with the next task' }]);
    let draft = 'Existing draft';
    const off = registerFocusTarget(appSessionId, {
      focusEditor() {}, focusFrame() {}, attachFiles: async () => true,
      insertText: (text, options) => { draft += `${options?.separated ? ' ' : ''}${text}`; },
    });
    try {
      await vi.waitFor(() => expect(draft).toBe('Existing draft Continue with the next task'));
      expect(useComposerStore.getState().attachmentQueue.has(appSessionId)).toBe(false);
      expect(useComposerStore.getState().prefills.has(appSessionId)).toBe(false);
    } finally { off(); }
  });
});

describe('the fallback toast', () => {
  it('uses the complete layout for the floating card and toasts only once that card closes', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    const notify = () => fake.event('attention.notified', { appSessionId: fix.appSessionId, attentionId: fix.id, delivery: 'fallback', at: fix.createdAt });
    useLayout.getState().openSession(fix.appSessionId);
    showSurface(fix.appSessionId, 'terminal');
    useLayout.getState().setPanel({ floating: true });
    notify();
    expect(useNotices.getState().notices).toEqual([]);
    closeCard();
    notify();
    expect(useNotices.getState().notices.map((notice) => notice.id)).toEqual([`attention:${fix.id}`]);
  });

  it('counts the remembered context’s top Side slot while another tool is active, but not once that slot hides', () => {
    const parent = idOf('Fix sidebar drag');
    const child = idOf('Quota reset recovery');
    const item = nine.attention.find((a) => a.appSessionId === child)!.items[0];
    const notify = () => fake.event('attention.notified', { appSessionId: child, attentionId: item.id, delivery: 'fallback', at: item.createdAt });
    useLayout.getState().openSession(parent);
    showSurface(parent, 'side');
    const terminal = showSurface(parent, 'terminal');
    useLayout.getState().openTab({ kind: 'artifact', artifactId: 'doc', machine: TEST_MACHINE });
    showSideChild(parent, child);
    try {
      notify();
      expect(useNotices.getState().notices).toEqual([]);
      useLayout.getState().moveSurfaceTab(parent, terminal, 'upper'); // the terminal alone in view
      notify();
      expect(useNotices.getState().notices.map((notice) => notice.id)).toEqual([`attention:${item.id}`]);
    } finally { hideSideChild(parent, child); }
  });

  it('counts an Ask sheet in either slot rather than any open panel', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    const question: AttentionItem = { ...fix, id: at('att-stacked-ask' as AttentionId), kind: 'question', request: { ...fix.request, requestId: 'req-stacked' as RequestId } };
    act(() => useAttention.getState().applyChanged({ appSessionId: fix.appSessionId, items: [question] }, TEST_MACHINE));
    applyAskEvents(fix.appSessionId, [askOpened('req-stacked')]);
    useLayout.getState().openSession(fix.appSessionId);
    showSurface(fix.appSessionId, ASK_SHEET_TOOL_ID);
    const terminal = showSurface(fix.appSessionId, 'terminal');
    useLayout.getState().openTab({ kind: 'file', path: '/p/a.ts', line: null, appSessionId: fix.appSessionId, machine: TEST_MACHINE });
    const notify = () => fake.event('attention.notified', { appSessionId: question.appSessionId, attentionId: question.id, delivery: 'fallback', at: question.createdAt });
    notify();
    expect(useNotices.getState().notices).toEqual([]);
    useLayout.getState().moveSurfaceTab(fix.appSessionId, terminal, 'upper'); // the terminal alone in view
    notify();
    expect(useNotices.getState().notices.map((notice) => notice.id)).toEqual([`attention:${question.id}`]);
  });

  it('reads "<title> needs you · <summary>" when delivery falls back, and its action opens the session', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    fake.event('attention.notified', { appSessionId: fix.appSessionId, attentionId: fix.id, delivery: 'fallback', at: fix.createdAt });
    const [toast] = useNotices.getState().notices;
    expect(toast).toMatchObject({ kind: 'toast', text: `Fix sidebar drag needs you · ${fix.summary}`, dismissible: true });
    toast.actions[0].run();
    expect(active()).toBe(`session:${fix.appSessionId}`);
  });

  // The question sheet's C3 M4 (its review): a notice may come before the page's list holds its item; Open session reads
  // the item at the press, so a sheet question's notice still shows the session's sheet at its question
  it('a notice that came before its item: once the list holds it, Open session shows the sheet at its question', () => {
    const opened: [string, string | null][] = [];
    const off = registerTranscriptActions({ openSheet: (appSessionId, questionId) => void opened.push([appSessionId, questionId]) });
    const session = idOf('Fix sidebar drag');
    const id = addressOf(TEST_MACHINE, 'sheet:5eed0000-0000-4000-8000-000000000042:q3') as AttentionId;
    fake.event('attention.notified', { appSessionId: session, attentionId: id, delivery: 'fallback', at: '2026-09-28T10:00:00Z' });
    const [toast] = useNotices.getState().notices;
    expect(toast).toMatchObject({ id: `attention:${id}`, text: 'Fix sidebar drag needs you' }); // no item yet: no summary
    const asked = item(session, 'async_input', '2026-09-28T10:00:00.000Z', { id, summary: 'Which berth?', request: { requestId: 'q3' as RequestId, toolUseId: 'toolu_sheet' as never, taskId: null, agentId: null } });
    act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [asked] }, TEST_MACHINE));
    toast.actions[0].run();
    expect(active()).toBe(`session:${session}`);
    expect(opened).toEqual([[session, 'q3']]);
    off();
  });

  it('posts no toast when the OS delivered the notification', () => {
    fake.event('attention.notified', { appSessionId: idOf('Fix sidebar drag'), attentionId: at('att-x' as AttentionId), delivery: 'os', at: '2026-09-28T10:00:00Z' });
    expect(useNotices.getState().notices).toEqual([]);
  });

  // E11 (W-C; E1's live sitting): the session in front of the reader shows its own request (the docked card, or the
  // Question sheet E1 opens for the shown session), so a toast would only cover the panel's action bar
  it('posts no toast for the shown session, and still one for another session', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    const plan = nine.attention.find((a) => a.appSessionId === idOf('Quota reset recovery'))!.items[0];
    useLayout.getState().openSession(fix.appSessionId);
    fake.event('attention.notified', { appSessionId: fix.appSessionId, attentionId: fix.id, delivery: 'fallback', at: fix.createdAt });
    expect(useNotices.getState().notices).toEqual([]);
    fake.event('attention.notified', { appSessionId: plan.appSessionId, attentionId: plan.id, delivery: 'fallback', at: plan.createdAt });
    expect(useNotices.getState().notices.map((n) => n.id)).toEqual([`attention:${plan.id}`]);
    useLayout.getState().openTab({ kind: 'file', path: '/p/a.ts', line: null, appSessionId: fix.appSessionId, machine: TEST_MACHINE }); // the docked card is not in a file tab
    fake.event('attention.notified', { appSessionId: fix.appSessionId, attentionId: fix.id, delivery: 'fallback', at: fix.createdAt });
    expect(useNotices.getState().notices.map((n) => n.id)).toEqual([`attention:${plan.id}`, `attention:${fix.id}`]);
  });

  // UX wave U7b (§N): behind a page the shown session's request is not on screen, so its notice falls back to a toast.
  it('toasts for the shown session while a page covers it, and not once the page is left', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    useLayout.getState().openSession(fix.appSessionId);
    useLayout.getState().openDestination({ kind: 'library' });
    fake.event('attention.notified', { appSessionId: fix.appSessionId, attentionId: fix.id, delivery: 'fallback', at: fix.createdAt });
    expect(useNotices.getState().notices.map((n) => n.id)).toEqual([`attention:${fix.id}`]);
    useNotices.setState({ notices: [] });
    useLayout.getState().closeDestination();
    fake.event('attention.notified', { appSessionId: fix.appSessionId, attentionId: fix.id, delivery: 'fallback', at: fix.createdAt });
    expect(useNotices.getState().notices).toEqual([]);
  });

  // P4-B3 (its Decision Log 11): a pane that yielded into the split's card keeps its tab active, but the request shows
  // only in the card: on screen while the card is open, not behind its pill
  it('counts the split’s card: its session’s request is on screen while the card is open, not behind the pill', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    const notify = () => fake.event('attention.notified', { appSessionId: fix.appSessionId, attentionId: fix.id, delivery: 'fallback', at: fix.createdAt });
    useLayout.getState().openSession(fix.appSessionId);
    useLayout.getState().openTab({ kind: 'diagnostics' }, { pane: 1 });
    floatSplit(`session:${fix.appSessionId}`);
    notify();
    expect(useNotices.getState().notices).toEqual([]);
    closeCard();
    notify();
    expect(useNotices.getState().notices.map((n) => n.id)).toEqual([`attention:${fix.id}`]);
  });

  // W-C review m1: a maximized panel covers the main region, so a session tab in front there shows nothing; an ask's
  // surface is the panel's Question sheet, which E1 opens for the shown session (a file tab of it counts)
  it('counts the panel: a maximized one hides the session tab’s card; an open one shows the shown session’s Question sheet', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    const question: AttentionItem = { ...fix, id: at('att-ask' as AttentionId), kind: 'question', request: { ...fix.request, requestId: 'req-ask' as RequestId } };
    act(() => useAttention.getState().applyChanged({ appSessionId: fix.appSessionId, items: [fix, question] }, TEST_MACHINE));
    applyAskEvents(fix.appSessionId, [askOpened('req-ask')]); // a maws ask: the Question sheet's store holds it
    const notify = (item: AttentionItem) => fake.event('attention.notified', { appSessionId: item.appSessionId, attentionId: item.id, delivery: 'fallback', at: item.createdAt });
    const toasted = () => useNotices.getState().notices.map((n) => n.id);
    useLayout.getState().openSession(fix.appSessionId);
    showSurface(fix.appSessionId, ASK_SHEET_TOOL_ID);
    useLayout.getState().setPanel({ maximized: true, collapsed: false });
    notify(fix); // the docked card is under the maximized panel
    expect(toasted()).toEqual([`attention:${fix.id}`]);
    notify(question); // the Question sheet is in the panel, in front
    expect(toasted()).toEqual([`attention:${fix.id}`]);
    useNotices.setState({ notices: [] });
    useLayout.getState().setPanel({ maximized: false });
    useLayout.getState().openTab({ kind: 'file', path: '/p/a.ts', line: null, appSessionId: fix.appSessionId, machine: TEST_MACHINE });
    notify(question); // a file tab of the session shows its sheet in the open panel
    expect(toasted()).toEqual([]);
    notify(fix); // but not its docked card
    expect(toasted()).toEqual([`attention:${fix.id}`]);
    useLayout.getState().setPanel({ collapsed: true });
    notify(question); // a collapsed panel shows no sheet
    expect(toasted()).toEqual([`attention:${fix.id}`, `attention:${question.id}`]);
  });

  // scale-review C scalpel-3#1: only a `maws` ask is on the panel's Question sheet; the engine's AskUserQuestion is a
  // `question` item too, but its card docks in the session's own composer, so the open panel does not show it
  it('an engine AskUserQuestion is not on the panel: a file tab of its session in front still toasts; a maws ask read as one does not', () => {
    const fix = nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    const engineAsk: AttentionItem = { ...fix, id: at('att-auq' as AttentionId), kind: 'question', request: { ...fix.request, requestId: 'req-auq' as RequestId } };
    const mawsAsk: AttentionItem = { ...fix, id: at('att-maws' as AttentionId), kind: 'question', request: { ...fix.request, requestId: 'req-maws' as RequestId } };
    act(() => useAttention.getState().applyChanged({ appSessionId: fix.appSessionId, items: [fix, engineAsk, mawsAsk] }, TEST_MACHINE));
    useAttention.setState({ requests: new Map([[engineAsk.id, { ...askOpened('req-auq'), kind: 'question.requested' } as unknown as SessionEvent], [mawsAsk.id, askOpened('req-maws')]]) });
    const notify = (item: AttentionItem) => fake.event('attention.notified', { appSessionId: item.appSessionId, attentionId: item.id, delivery: 'fallback', at: item.createdAt });
    useLayout.getState().openSession(fix.appSessionId);
    showSurface(fix.appSessionId, ASK_SHEET_TOOL_ID);
    useLayout.getState().setPanel({ maximized: false, collapsed: false });
    useLayout.getState().openTab({ kind: 'file', path: '/p/a.ts', line: null, appSessionId: fix.appSessionId, machine: TEST_MACHINE });
    notify(engineAsk);
    notify(mawsAsk); // its originating event read as `maws.ask.opened`
    expect(useNotices.getState().notices.map((n) => n.id)).toEqual([`attention:${engineAsk.id}`]);
  });

  // scale-review C scalpel-2#3: a side thread drawn in its parent's Side pane is its whole session pane, docked card and
  // all, as visibility.ts counts it, so its request is on screen while the panel is open
  it('posts no toast for a thread drawn in the open Side pane, and one once the panel is collapsed or the thread hidden', () => {
    const parent = idOf('Fix sidebar drag');
    const child = idOf('Quota reset recovery') as AppSessionId;
    const item = nine.attention.find((a) => a.appSessionId === child)!.items[0];
    const notify = () => fake.event('attention.notified', { appSessionId: child, attentionId: item.id, delivery: 'fallback', at: item.createdAt });
    const toasted = () => useNotices.getState().notices.map((n) => n.id);
    useLayout.getState().openSession(parent);
    showSurface(parent, 'side');
    useLayout.getState().setPanel({ maximized: false, collapsed: false });
    showSideChild(parent, child);
    try {
      notify();
      expect(toasted()).toEqual([]);
      useLayout.getState().setPanel({ collapsed: true });
      notify();
      expect(toasted()).toEqual([`attention:${item.id}`]);
      useNotices.setState({ notices: [] });
      useLayout.getState().setPanel({ collapsed: false });
      hideSideChild(parent, child);
      notify();
      expect(toasted()).toEqual([`attention:${item.id}`]);
    } finally {
      hideSideChild(parent, child);
    }
  });

  // P2-E1: a thread a comment card shows draws its requests inline (C7's card in the card's thread), so its request is
  // on screen while the card publishes it, whatever the panel shows; once the card closes, a toast again
  it('posts no toast for a thread a comment card shows, and one once the card closes', () => {
    const parent = idOf('Fix sidebar drag');
    const child = idOf('Quota reset recovery') as AppSessionId;
    const item = nine.attention.find((a) => a.appSessionId === child)!.items[0];
    const notify = () => fake.event('attention.notified', { appSessionId: child, attentionId: item.id, delivery: 'fallback', at: item.createdAt });
    const toasted = () => useNotices.getState().notices.map((n) => n.id);
    useLayout.getState().setPanel({ collapsed: true });
    showCardThread(parent, child, 'panel');
    try {
      notify();
      expect(toasted()).toEqual([]);
      hideCardThread(child);
      notify();
      expect(toasted()).toEqual([`attention:${item.id}`]);
    } finally {
      hideCardThread(child);
    }
  });

  // Peers M3, the closing review's sweep#7: a Peers drill-in draws the requests its transcript places, and a sheet
  // question is placed nowhere in a transcript (the drill-in mounts no sheet), so its notice still toasts
  it('posts no toast for a request a Peers drill-in draws, and one for a sheet question it does not', () => {
    const child = idOf('Quota reset recovery') as AppSessionId;
    const drawn = nine.attention.find((a) => a.appSessionId === child)!.items[0];
    const sheet = item(child, 'async_input', '2026-09-28T10:00:00.000Z', { id: addressOf(TEST_MACHINE, 'sheet:5eed0000-0000-4000-8000-000000000042:q3') as AttentionId, request: { requestId: 'q3' as RequestId, toolUseId: null, taskId: null, agentId: null } });
    act(() => useAttention.getState().applyChanged({ appSessionId: child, items: [drawn, sheet] }, TEST_MACHINE));
    const notify = (one: AttentionItem) => fake.event('attention.notified', { appSessionId: child, attentionId: one.id, delivery: 'fallback', at: one.createdAt });
    const toasted = () => useNotices.getState().notices.map((n) => n.id);
    useLayout.getState().setPanel({ collapsed: true });
    const hide = showPeerThread(child);
    try {
      notify(drawn);
      expect(toasted()).toEqual([]);
      notify(sheet);
      expect(toasted()).toEqual([`attention:${sheet.id}`]);
    } finally {
      hide();
    }
  });

  // E11 (W-C; E10's crash screenshot; A-47): the toast names an item; once that item is no longer open (answered,
  // retired, or cleared with its dead host), the toast goes with it
  describe('leaves with its item', () => {
    const fix = () => nine.attention.find((a) => a.appSessionId === idOf('Fix sidebar drag'))!.items[0];
    const toasted = () => useNotices.getState().notices.map((n) => n.id);
    const notify = (item: AttentionItem) => fake.event('attention.notified', { appSessionId: item.appSessionId, attentionId: item.id, delivery: 'fallback', at: item.createdAt });

    // W-C review m2, UC-1: main lists only the items that wait (attention/service.ts drops the rest, an answered one
    // included), so an answered request reaches the page as its item leaving the session's list
    it('a permission request answered: its item leaves the list and the toast is dismissed', () => {
      const item = fix();
      expect(item.kind).toBe('permission');
      notify(item);
      expect(toasted()).toEqual([`attention:${item.id}`]);
      act(() => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: [] }, TEST_MACHINE)); // answered: main lists it no more
      expect(toasted()).toEqual([]);
    });

    // UC-1 (A17): an answered request waits nowhere, so its notice is not raised, and one standing goes at the answer
    it('an answered request: no toast is raised for it, and a standing one is dismissed at the answer', () => {
      const item = fix();
      act(() => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: [{ ...item, state: 'delivered' }] }, TEST_MACHINE));
      notify(item);
      expect(toasted()).toEqual([]);
      act(() => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: [item] }, TEST_MACHINE));
      notify(item);
      expect(toasted()).toEqual([`attention:${item.id}`]);
      act(() => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: [{ ...item, state: 'delivered' }] }, TEST_MACHINE));
      expect(toasted()).toEqual([]);
    });

    it('its item cleared with a dead host (gone from the list), or retired, while another toast stays', () => {
      const item = fix();
      const plan = nine.attention.find((a) => a.appSessionId === idOf('Quota reset recovery'))!.items[0];
      notify(item);
      notify(plan);
      act(() => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: [] }, TEST_MACHINE));
      expect(toasted()).toEqual([`attention:${plan.id}`]);
      act(() => useAttention.getState().applyChanged({ appSessionId: plan.appSessionId, items: [{ ...plan, state: 'retired' }] }, TEST_MACHINE));
      expect(toasted()).toEqual([]);
    });

    it('an item the page’s list does not hold yet keeps its toast until it has been seen open and then leaves', () => {
      const item = { ...fix(), id: at('att-late' as AttentionId) };
      notify(item);
      act(() => useAttention.getState().applyChanged({ appSessionId: idOf('Quota reset recovery'), items: [] }, TEST_MACHINE)); // another session's change
      expect(toasted()).toEqual([`attention:${item.id}`]);
      act(() => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: [fix(), item] }, TEST_MACHINE));
      expect(toasted()).toEqual([`attention:${item.id}`]);
      act(() => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: [fix()] }, TEST_MACHINE));
      expect(toasted()).toEqual([]);
    });

    it('an item already settled when its notice arrives raises no toast', () => {
      const item = fix();
      act(() => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: [{ ...item, state: 'retired' }] }, TEST_MACHINE));
      notify(item);
      expect(toasted()).toEqual([]);
    });
  });
});

// P3-G (§D1.2, the table's last row): a floating panel docks the same way.
it.each([
  ['next', 'maximized'],
  ['notification', 'maximized'],
  ['next', 'floating'],
  ['notification', 'floating'],
] as const)('restores main when attention arrives through %s while the panel is %s', (via, state) => {
  // the waiting session's own space, left with its column over its chat
  const fix = idOf('Fix sidebar drag');
  useLayout.getState().openSession(fix);
  showSurface(fix, 'terminal');
  useLayout.getState().setPanel({ [state]: true, collapsed: false, width: 444 });
  useLayout.getState().openSession(idOf('Settings idle probe'));
  if (via === 'next') runAction('attention.next');
  else fake.event('attention.navigate', { appSessionId: fix, attentionId: null, source: 'notification' });
  expect(active()).toBe(`session:${fix}`);
  expect(useLayout.getState().regions.panel).toEqual({ maximized: false, floating: false, collapsed: false, width: 444 });
});
