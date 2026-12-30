// P2-C (M6): the owner channel's two kinds on the attention surfaces. A question an agent left or a must-read opens at
// its mark: the session in the focused pane, the report view, the jump to the text its anchor names once the tab's
// transcript has its history (a notification's click, ⌘⇧J, the Needs-you row, a status's Open session). The
// Needs-you row reads the item's summary; its card in a status offers Mark read for a must-read and answers nothing.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, AttentionId, SessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { bareOf } from '@shared/machine/address';
import { markIdOf } from '@shared/owner/marks';
import { fakeClient } from '../../../../test/support/fake-client';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { REMOTE_UNAVAILABLE } from '@shared/ipc/remote-unavailable';
import { leaveRl2, overRl2 } from '../test-support/code-disk'; // ticket 627
import { markRead } from '../owner/report/answering'; // ticket 627
import { item } from '../../../../test/support/builders';
import { ipc } from '../ipc/client';
import { RequestCard } from '../request-card/RequestCard';
import { Sidebar } from '../sidebar/Sidebar';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { activeTab, allTabs } from '../stores/layout-model';
import { tabId } from '@shared/ipc/schema/layout';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { setHistoryHost } from '../transcript/far/ask';
import { farOf, leaveFar, setFar } from '../transcript/far/store';
import { TestHost } from '../transcript/far/test-host';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { BASH_RESULT, builder, uuid } from '../transcript/model/test-events';
import type { TranscriptSource } from '../transcript/source/types';
import { openAnchor } from './anchor';
import { connectAttention } from './navigation';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { preloadOf } from '../test-support/preload-of';
import { accessibleDescription } from '../test-support/accessible-text'; // board ticket 815

// P5 O6 M2: `file` is the scenario as main holds it (bare), which `fillStores` lifts into the stores; `nine` is the page's
// view of it, whose ids are addresses. `fake`, installed as `window.maws`, stands for main and is asked, and speaks, with bare ids.
const file = scenarioFile('nine-sessions');
const nine = pageScenario(file);
const APP = nine.sessions.find((r) => r.title.text === 'Charter + research')!.appId as AppSessionId;
const active = () => activeTab(useLayout.getState().main);
const mark = { messageUuid: uuid('m2-u0'), blockIndex: 0, span: 0 };
const anchor = { ...mark, conversation: null, written: false };
const NONE = { requestId: null, toolUseId: null, taskId: null, agentId: null };
const owner = (kind: 'async_input' | 'essential_unread', summary: string, at = '2026-09-28T08:00:00.000Z'): AttentionItem =>
  item(APP, kind, at, { id: `${APP}:${kind}:x` as AttentionId, request: NONE, summary, anchor: mark });

// A marked turn whose question sits in an unmarked turn's working record, so the jump has something to open.
function history(): SessionEvent[] {
  const b = builder();
  b.turn('u1');
  b.text('m1', 0, 'Looking.');
  b.toolUse('t1', 'Bash', { command: 'ls' });
  b.result('t1', 'ok', { structured: BASH_RESULT('ok') });
  b.text('m2', 0, '<need-input>Which backend?\n<choice>Postgres</choice>\n</need-input>');
  b.end(['u1']);
  return b.events;
}
// A source whose snapshot answers when the test says, as a tab's history arrives after the tab mounts.
function laterSource(events: SessionEvent[]) {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => (release = resolve));
  const source: TranscriptSource = { subscribe: () => () => {}, snapshot: () => ready.then(() => events) };
  return { source, release };
}

let fake: ReturnType<typeof fakeClient>;
let disconnect: () => void;
beforeEach(() => {
  resetShellStores();
  fillStores(file);
  fake = fakeClient({ 'attention.pendingNavigate': { navigate: null }, 'attention.request': () => ({ event: null }), 'ownerChannel.markRead': undefined });
  window.maws = preloadOf(fake);
  disconnect = connectAttention(ipc);
});
afterEach(() => {
  cleanup();
  disconnect();
  useTranscriptStore.getState().drop(APP);
});

describe('opening an owner-channel item at its mark', () => {
  it('opens the tab, waits for its history, then shows the report and jumps to the anchored text (opening its record)', async () => {
    const later = laterSource(history());
    const attached = useTranscriptStore.getState().attach(APP, later.source);
    useTranscriptStore.getState().setToHumanView(APP, { lane: true, tailMessage: false });
    useTranscriptStore.getState().setView(APP, 'transcript'); // the reader had chosen the full transcript
    openAnchor(APP, anchor);
    expect(active()).toMatchObject({ kind: 'session', appSessionId: APP });
    expect(useTranscriptStore.getState().entries[APP]!.jump).toBeNull(); // still hydrating: nothing to jump to
    later.release();
    await act(() => attached);
    const entry = useTranscriptStore.getState().entries[APP]!;
    expect(entry.state.ui.view).toBe('report');
    expect(entry.jump).toMatchObject({ rowId: expect.stringContaining('m2') });
  });

  it('waits past a kept transcript that predates the anchored text, and jumps once the fresh history holds it', async () => {
    const before = history().filter((event) => !JSON.stringify(event).includes(uuid('m2-u0')));
    const stale = laterSource(before);
    const first = useTranscriptStore.getState().attach(APP, stale.source);
    stale.release();
    await act(() => first);
    useTranscriptStore.getState().detach(APP); // the tab closed: its entry is kept, live, without the newer text
    useTranscriptStore.getState().setToHumanView(APP, { lane: true, tailMessage: false });
    openAnchor(APP, anchor);
    expect(useTranscriptStore.getState().entries[APP]!.jump).toBeNull(); // the kept history has nothing to jump to yet
    const fresh = laterSource(history());
    const attached = useTranscriptStore.getState().attach(APP, fresh.source); // the tab's transcript mounts again
    fresh.release();
    await act(() => attached);
    const entry = useTranscriptStore.getState().entries[APP]!;
    expect(entry.state.ui.view).toBe('report');
    expect(entry.jump).toMatchObject({ rowId: expect.stringContaining('m2') });
  });

  it('waits through a load that failed, and jumps once the Retry brings the history', async () => {
    let fail = true;
    const source: TranscriptSource = { subscribe: () => () => {}, snapshot: () => (fail ? Promise.reject(new Error('host down')) : Promise.resolve(history())) };
    await useTranscriptStore.getState().attach(APP, source);
    expect(useTranscriptStore.getState().entries[APP]!.phase).toBe('failed');
    useTranscriptStore.getState().setToHumanView(APP, { lane: true, tailMessage: false });
    openAnchor(APP, anchor);
    expect(useTranscriptStore.getState().entries[APP]!.reach).toBeUndefined(); // no jump started over a history that never came
    fail = false;
    await act(() => useTranscriptStore.getState().retry(APP));
    expect(useTranscriptStore.getState().entries[APP]!.jump).toMatchObject({ rowId: expect.stringContaining('m2') });
  });

  it('a notification’s click on an owner item opens it at its mark', async () => {
    await useTranscriptStore.getState().attach(APP, laterSourceNow(history()));
    useTranscriptStore.getState().setToHumanView(APP, { lane: true, tailMessage: false });
    const question = owner('async_input', 'Question — Which backend?');
    act(() => useAttention.getState().applyChanged({ appSessionId: APP, items: [question] }, TEST_MACHINE));
    fake.event('attention.navigate', { appSessionId: bareOf(APP), attentionId: bareOf(question.id), source: 'notification' });
    expect(active()).toMatchObject({ appSessionId: APP });
    expect(useTranscriptStore.getState().entries[APP]!.jump).toMatchObject({ rowId: expect.stringContaining('m2') });
  });
});

const laterSourceNow = (events: SessionEvent[]): TranscriptSource => ({ subscribe: () => () => {}, snapshot: () => Promise.resolve(events) });

// RW10 P1: which conversation is asked, of a machine that serves places
describe('the conversation an item says', () => {
  const NOW = 'conversation-now' as SessionId;
  const BEFORE = 'conversation-before' as SessionId;
  let host: TestHost;
  let off: () => void;
  beforeEach(async () => {
    host = new TestHost();
    off = setHistoryHost(host);
    useSessions.setState((state) => ({ records: new Map(state.records).set(APP, { ...state.records.get(APP)!, engineSessionId: NOW }), engine: new Map() }));
    const b = builder();
    b.turn('u9');
    b.text('m9', 0, 'After the clear.');
    b.end(['u9']);
    await useTranscriptStore.getState().attach(APP, laterSourceNow(b.events.map((event) => ({ ...event, sessionId: NOW }))));
  });
  afterEach(() => {
    act(() => leaveFar(APP));
    setFar(APP, { said: null });
    off();
  });
  const press = (sessionId: SessionId | null, markConversation?: SessionId) => {
    act(() => useAttention.getState().applyChanged({ appSessionId: APP, items: [{ ...owner('async_input', 'Question'), sessionId, ...(markConversation !== undefined && { markConversation }) }] }, TEST_MACHINE));
    fake.event('attention.navigate', { appSessionId: bareOf(APP), attentionId: bareOf(owner('async_input', '').id), source: 'notification' });
  };

  it('is asked for the message, and offers it where the session has started over since', async () => {
    host.keep(BEFORE, history());
    press(BEFORE);
    await waitFor(() => expect(farOf(APP).said?.why).toBe('moved-on'));
    expect(host.asked[0]!.ask).toMatchObject({ of: { conversation: BEFORE }, from: { around: { message: 'm2-u0' } } });
    act(() => farOf(APP).said!.open!());
    expect(farOf(APP).open?.window.held.conversation).toBe(BEFORE);
  });

  it('says no more of a mark from before a clear than that it isn’t in the present one, whichever the item says', async () => {
    host.keep(NOW, []); // the item was raised anew after the clear, and says the conversation it was raised in
    press(NOW);
    await waitFor(() => expect(farOf(APP).said?.why).toBe('not-here'));
  });

  it('is the one the mark was written in, where the item says that, whichever its session is in now', async () => {
    host.keep(NOW, []);
    host.keep(BEFORE, history());
    press(NOW, BEFORE);
    await waitFor(() => expect(farOf(APP).said?.why).toBe('moved-on'));
    expect(host.asked.map(({ ask }) => ask.of)).toEqual([{ conversation: BEFORE }]);
    act(() => farOf(APP).said!.open!());
    expect(farOf(APP).open?.window.held.conversation).toBe(BEFORE);
  });

  it('says the message isn’t in it any more, where the mark was written in it', async () => {
    host.keep(NOW, []);
    press(NOW, NOW);
    await waitFor(() => expect(farOf(APP).said?.why).toBe('absent'));
  });

  it('is the session’s own where the item says none', async () => {
    host.keep(NOW, history(), APP);
    press(null);
    await waitFor(() => expect(host.asked[0]?.ask.of).toEqual({ appSessionId: APP }));
  });
});

describe('the surfaces', () => {
  const needsRow = () => document.querySelector<HTMLElement>(`[data-testid="sidebar-tree"] [data-menu="session:${APP}"]`)!;
  it('the sidebar’s row under Needs attention opens at the mark of what it waits for', async () => {
    await useTranscriptStore.getState().attach(APP, laterSourceNow(history()));
    useTranscriptStore.getState().setToHumanView(APP, { lane: true, tailMessage: false });
    act(() => useAttention.getState().applyChanged({ appSessionId: APP, items: [owner('essential_unread', 'Must read — The README is unverified.')] }, TEST_MACHINE));
    render(<Sidebar />);
    const row = needsRow();
    expect(row.dataset.place).toBe('attention');
    fireEvent.click(row);
    expect(active()).toMatchObject({ appSessionId: APP });
    expect(useTranscriptStore.getState().entries[APP]!.jump).toMatchObject({ rowId: expect.stringContaining('m2') });
  });

  // every activation of an owner row goes through the anchor opener, and keeps its way of opening the session
  it.each([
    ['a click goes to its space', (row: HTMLElement) => fireEvent.click(row), false],
    ['⌘-click opens it here, beside what is shown', (row: HTMLElement) => fireEvent.click(row, { metaKey: true }), true],
    ['a middle click opens it here, beside what is shown', (row: HTMLElement) => fireEvent(row, new MouseEvent('auxclick', { bubbles: true, button: 1 })), true],
  ] as const)('the sidebar’s row: %s and still lands on the mark', async (_name, activate, kept) => {
    const other = nine.sessions.find((r) => r.appId !== APP)!.appId as AppSessionId;
    act(() => useLayout.getState().openSession(other));
    await useTranscriptStore.getState().attach(APP, laterSourceNow(history()));
    useTranscriptStore.getState().setToHumanView(APP, { lane: true, tailMessage: false });
    act(() => useAttention.getState().applyChanged({ appSessionId: APP, items: [owner('async_input', 'Question — Which backend?')] }, TEST_MACHINE));
    render(<Sidebar />);
    activate(needsRow());
    expect(active()).toMatchObject({ appSessionId: APP });
    expect(allTabs(useLayout.getState().main).some((t) => t.id === tabId({ kind: 'session', appSessionId: other }))).toBe(kept);
    expect(useTranscriptStore.getState().entries[APP]!.jump).toMatchObject({ rowId: expect.stringContaining('m2') });
  });

  it('its card in a status offers Mark read for a must-read, and nothing to answer for a question', () => {
    const must = owner('essential_unread', 'Must read — Mind the migration.');
    render(<RequestCard item={must} request={null} placement="card" paneIndex={0} />);
    expect(screen.getByText('Must read — Mind the migration.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark read' }));
    expect(fake.invoked('ownerChannel.markRead')).toEqual([{ appSessionId: bareOf(APP), markIds: [markIdOf(bareOf(APP), 'essential', anchor)] }]); // main's mark ids are built on its bare id
    cleanup();
    render(<RequestCard item={owner('async_input', 'Question — Which backend?')} request={null} placement="card" paneIndex={0} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Open session']);
  });

  it('the card’s Mark read whose invoke was rejected says so on the card, which keeps it', async () => {
    window.maws = {
      ...fake.client,
      invoke: (name: string, input: unknown, ...rest: unknown[]) =>
        name !== 'ownerChannel.markRead' ? (fake.client.invoke as unknown as (...a: unknown[]) => Promise<never>)(name, input, ...rest)
          : Promise.reject(new Error('the bridge is gone')), // main's failure envelope: owner/report/answering.test.tsx
    } as unknown as PreloadBridge;
    render(<RequestCard item={owner('essential_unread', 'Must read — Mind the migration.')} request={null} placement="card" paneIndex={0} />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark read' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.getByRole('alert').textContent).toBe('Not marked read: the bridge is gone');
    expect(screen.getByRole('button', { name: 'Mark read' })).toBeTruthy();
  });

  // Ticket 627: an item of a session on another machine over RL2 is drawn with Mark read greyed, its sentence as the
  // tip (board ticket 815: it keeps the keyboard), and marking it read sends nothing
  it('the card’s Mark read is greyed for an item of a session on another machine, in either lane', async () => {
    for (const lane of ['B', 'A'] as const) {
      const elsewhere = addressOf(OTHER_MACHINE, `app-${lane}` as AppSessionId);
      overRl2(elsewhere, {}, lane);
      const must = item(elsewhere, 'essential_unread', '2026-09-28T08:00:00.000Z', { id: `${elsewhere}:essential_unread:x` as AttentionId, request: NONE, summary: 'Must read — Mind the migration.', anchor });
      render(<RequestCard item={must} request={null} placement="card" paneIndex={0} />);
      const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Mark read' });
      expect([button.disabled, button.getAttribute('aria-disabled')]).toEqual([false, 'true']);
      expect(accessibleDescription(button)).toBe(REMOTE_UNAVAILABLE['ownerChannel.markRead']);
      expect(await markRead(elsewhere, 'all')).toBe(REMOTE_UNAVAILABLE['ownerChannel.markRead']);
      cleanup();
    }
    expect(fake.invoked('ownerChannel.markRead')).toEqual([]);
    leaveRl2();
  });
});
