// The sidebar's Inbox row: drawn all the time, so a change that moves neither of its numbers draws nothing; and what opens
// the board from elsewhere.
import { act, cleanup, render } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { openTaskBoard } from '../main/task-board';
import { useLayout } from '../stores/layout';
import { resetShellStores } from '../test-support/shell-stores';
import { InboxRow } from './InboxRow';
import type { WaitingItem } from './model';
import { useInboxMessages } from './messages-store';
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
  act(() => useInboxMessages.setState({ projects: [{ id: 'p', name: null, unread: 3, lastAt: '2026-12-25T10:00:00.000Z', stamp: '1' }] }));
  expect(document.querySelector('[data-inbox-row]')!.textContent).toBe('Inbox23');
  const before = commits;
  act(() => useInboxWaiting.setState({ items: [asked('another name')] }));
  act(() => useInboxMessages.setState({ projects: [{ id: 'p', name: null, unread: 3, lastAt: '2026-12-25T10:05:00.000Z', stamp: '2' }] }));
  expect(commits).toBe(before);
});

it('openTaskBoard opens the page at a task, and a second at another changes only its task', () => {
  act(() => openTaskBoard('t7'));
  expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7' });
  act(() => openTaskBoard('t9'));
  expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't9' });
  act(() => openTaskBoard());
  expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: null });
});
