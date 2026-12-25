// The sidebar's Inbox row: drawn all the time, so a change that moves neither of its numbers draws nothing; and what opens
// the board from elsewhere.
import { act, cleanup, render } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../test/support/fake-client';
import { openTaskBoard } from '../main/task-board';
import { useLayout } from '../stores/layout';
import { resetShellStores } from '../test-support/shell-stores';
import { InboxRow } from './InboxRow';
import type { WaitingItem } from './model';
import { connectInboxMessages, EVERY_MS, useInboxMessages } from './messages-store';
import { useInboxWaiting } from './waiting';

const asked = (title: string): WaitingItem => ({ kind: 'questions', id: 'one', project: 'chats', since: 1, holds: true, count: 2, mac: null, session: 'one' as AppSessionId, sheet: 'one', title, asks: '' });
beforeEach(resetShellStores);
afterEach(() => {
  cleanup();
  useInboxWaiting.setState({ items: [], away: [] });
  useInboxMessages.setState({ projects: null, trouble: false });
});

it('draws again for its two numbers and nothing else', () => {
  let commits = 0;
  render(<Profiler id="row" onRender={() => void (commits += 1)}><InboxRow /></Profiler>);
  act(() => useInboxWaiting.setState({ items: [asked('a name')] }));
  act(() => useInboxMessages.setState({ projects: [{ id: 'p', name: null, folder: null, unread: 3, lastAt: '2026-12-25T10:00:00.000Z', stamp: '1' }] }));
  expect(document.querySelector('[data-inbox-row]')!.textContent).toBe('Inbox23');
  const before = commits;
  act(() => useInboxWaiting.setState({ items: [asked('another name')] }));
  act(() => useInboxMessages.setState({ projects: [{ id: 'p', name: null, folder: null, unread: 3, lastAt: '2026-12-25T10:05:00.000Z', stamp: '2' }] }));
  expect(commits).toBe(before);
});

it('stands still while the counts are read again and none has moved', async () => {
  vi.useFakeTimers();
  const fake = fakeClient({ 'messages.overview': () => ({ projects: [{ id: 'p', name: null, folder: null, unread: 3, lastAt: '2026-12-25T10:00:00.000Z', stamp: '1' }] }) });
  const off = connectInboxMessages(fake.client, () => true);
  try {
    let commits = 0;
    render(<Profiler id="row" onRender={() => void (commits += 1)}><InboxRow /></Profiler>);
    await act(() => vi.advanceTimersByTimeAsync(0));
    const [before, told] = [commits, useInboxMessages.getState()];
    await act(() => vi.advanceTimersByTimeAsync(3 * EVERY_MS.counted));
    expect(fake.invoked('messages.overview').length).toBeGreaterThan(2);
    expect(useInboxMessages.getState()).toBe(told);
    expect(commits).toBe(before);
  } finally {
    off();
    vi.useRealTimers();
  }
});

it('openTaskBoard opens the page at a task, and a second at another changes only its task', () => {
  act(() => openTaskBoard('t7'));
  expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7' });
  act(() => openTaskBoard('t9'));
  expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't9' });
  act(() => openTaskBoard());
  expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: null });
});
