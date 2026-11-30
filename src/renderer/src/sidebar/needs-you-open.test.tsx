// UX wave U1b M5 (the U1b document, Interfaces §E `showWaiting` and §I's row for `sidebar/NeedsYou.tsx`; the architect's
// ruling of 2026-11-15 on M5's open question): a Needs-you row opens its session its way and then goes to its request
// through the one way to a request from outside its transcript: its oldest item's when that item waits on an answer,
// else the session's oldest waiting request. A row of an owner-channel item opens at its mark and goes to no request.
// The session's transcript stands in as one mounted view, so the request each open shows is read where `show` is asked.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionId } from '@shared/graph/ids';
import { item } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import type { PreloadBridge } from '@shared/ipc/schema';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout'; // the Task Board's B3 M3
import { addressOf } from '@shared/machine/address'; // the Task Board's B3 M3
import { OTHER_MACHINE } from '../../../../test/support/machine'; // the Task Board's B3 M3
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { preloadOf } from '../test-support/preload-of';
import { Sidebar } from './Sidebar';
import { registerTranscriptActions } from '../transcript/view/registry'; // the question sheet's C3 M4

const shown: [string, AttentionId][] = [];
vi.mock('../transcript/view/waiting-view', async (original) => {
  const real = await original<typeof import('../transcript/view/waiting-view')>();
  return { ...real, waitingViewsOf: (key: string) => [{ show: (id: AttentionId) => (shown.push([key, id]), 'shown' as const) }] };
});

const nine = scenarioFile('nine-sessions');
const page = pageScenario(nine);
const idOf = (title: string) => page.sessions.find((r) => r.title.text === title)!.appId;
const pageItem = (...args: Parameters<typeof item>) => {
  const bare = item(...args);
  return { ...bare, id: at(bare.id), appSessionId: at(bare.appSessionId) };
};
const rowOf = (title: string) => within(screen.getByRole('list', { name: 'Needs you' })).getAllByRole('button').find((b) => b.dataset.needsYou === idOf(title))!;

beforeEach(() => {
  resetShellStores();
  fillStores(nine);
  shown.length = 0;
  window.maws = preloadOf(fakeClient({ 'attention.request': () => ({ event: null }) }));
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('a Needs-you row’s open', () => {
  it('a click and a ⌘-click (a tab of its own) go to the row’s request, its oldest item’s', () => {
    const session = idOf('Fix sidebar drag');
    const oldest = useAttention.getState().bySession.get(session)!.find((i) => i.kind === 'permission')!;
    render(<Sidebar />);
    fireEvent.click(rowOf('Fix sidebar drag'));
    fireEvent.click(rowOf('Fix sidebar drag'), { metaKey: true });
    expect(shown).toEqual([
      [session, oldest.id],
      [session, oldest.id],
    ]);
  });

  it('a row whose oldest item waits on no answer names none, and reaches the session’s oldest waiting request', () => {
    const session = idOf('Fix sidebar drag');
    const failed = pageItem(session, 'error', '2026-09-01T00:00:00.000Z', { request: { requestId: null, toolUseId: null, taskId: null, agentId: null } });
    const later = pageItem(session, 'permission', '2026-09-02T00:00:00.000Z');
    act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [failed, later] }, TEST_MACHINE));
    render(<Sidebar />);
    fireEvent.click(rowOf('Fix sidebar drag'));
    expect(shown).toEqual([[session, later.id]]);
  });

  it('a row of an owner-channel item opens at its mark and goes to no request', () => {
    const session = idOf('Fix sidebar drag');
    const anchored = pageItem(session, 'async_input', '2026-09-01T00:00:00.000Z', {
      request: { requestId: null, toolUseId: null, taskId: null, agentId: null },
      summary: 'Which name should it take?',
      anchor: { messageUuid: 'msg-owner-1' as never, blockIndex: 0, span: 0 },
    });
    const later = pageItem(session, 'permission', '2026-09-02T00:00:00.000Z');
    act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [anchored, later] }, TEST_MACHINE));
    render(<Sidebar />);
    fireEvent.click(rowOf('Fix sidebar drag'));
    fireEvent.click(rowOf('Fix sidebar drag'), { metaKey: true });
    expect(shown).toEqual([]);
  });

  // The question sheet's C3 M4 (the look's L5; §H): a row whose waiting items are all sheet questions is drawn calm, and
  // its open shows the session's sheet at its oldest question; a row with another item waiting keeps today's mark
  it('a row of sheet questions alone is calm and opens the session’s sheet at its oldest; another item waiting keeps the warning mark', () => {
    const opened: [string, string | null][] = [];
    const off = registerTranscriptActions({ openSheet: (appSessionId, questionId) => void opened.push([appSessionId, questionId]) });
    const session = idOf('Fix sidebar drag');
    const sheetSession = '5eed0000-0000-4000-8000-000000000042';
    const asked = (question: string, at0: string) =>
      pageItem(session, 'async_input', at0, { id: `sheet:${sheetSession}:${question}` as AttentionId, request: { requestId: question as never, toolUseId: 'toolu_sheet' as never, taskId: null, agentId: null } });
    act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [asked('q2', '2026-09-02T00:00:00.000Z'), asked('q1', '2026-09-01T00:00:00.000Z')] }, TEST_MACHINE));
    const view = render(<Sidebar />);
    const mark = () => rowOf('Fix sidebar drag').querySelector<HTMLElement>('[aria-hidden]')!;
    expect(mark().dataset.tone).toBe('calm');
    expect(mark().className).toContain('text-info');
    fireEvent.click(rowOf('Fix sidebar drag'));
    expect(opened).toEqual([[session, 'q1']]);
    expect(shown).toEqual([]);
    act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [asked('q1', '2026-09-01T00:00:00.000Z'), pageItem(session, 'permission', '2026-09-03T00:00:00.000Z')] }, TEST_MACHINE));
    expect(mark().dataset.tone).toBe('warning');
    view.unmount();
    off();
  });

  // The Task Board's B3 M3 (Q12; §19): a row whose item is this machine's task reads "Task for you" and opens the board at
  // the task, moving no tab and going to no request; another machine's task is that machine's, and opens its session as
  // any item of it does
  it('a row of this machine’s task reads Task for you and opens the board at it, with no tab moved; another machine’s opens no board', () => {
    const session = idOf('Fix sidebar drag');
    const task = pageItem(session, 'async_input', '2026-09-01T00:00:00.000Z', { id: at('board:t7') as AttentionId, request: { requestId: 't7' as never, toolUseId: null, taskId: null, agentId: null }, summary: 'Log in to the cloud console' });
    const later = pageItem(session, 'permission', '2026-09-02T00:00:00.000Z');
    act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [task, later] }, TEST_MACHINE));
    const tabs = JSON.stringify(useLayout.getState().main);
    const view = render(<Sidebar />);
    expect(rowOf('Fix sidebar drag').getAttribute('aria-label')).toMatch(/ · Task for you$/);
    fireEvent.click(rowOf('Fix sidebar drag'));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7' });
    expect(JSON.stringify(useLayout.getState().main), 'no tab opened or moved').toBe(tabs);
    expect(shown).toEqual([]);
    view.unmount();

    act(() => useLayout.getState().closeDestination());
    const theirs = { ...task, id: addressOf(OTHER_MACHINE, 'board:t7') as AttentionId };
    act(() => useAttention.getState().applyChanged({ appSessionId: session, items: [theirs, later] }, TEST_MACHINE));
    render(<Sidebar />);
    fireEvent.click(rowOf('Fix sidebar drag'));
    expect(useLayout.getState().destination, 'no board of this machine’s').toBeNull();
    expect(shown, 'nothing of a transcript shows another store’s task').toEqual([]);
  });
});
