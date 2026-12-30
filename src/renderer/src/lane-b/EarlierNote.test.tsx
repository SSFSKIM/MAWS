// RW10 G13: a list made of what is loaded of a session says that earlier ones aren't in it, and loads them.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';

const window = vi.hoisted(() => ({ hear: [] as ((told: unknown) => void)[], pages: [] as (() => 'read' | 'none')[], events: [] as unknown[], tally: null as unknown }));
vi.mock('../ipc/client', async (load) => ({
  ...(await load<object>()),
  ipc: { localMachine: 'here', on: (_name: string, listener: (told: unknown) => void) => (window.hear.push(listener), () => {}), invoke: async () => ({ ok: true, value: { tally: window.tally } }), onSessionEvents: () => () => {} },
}));
vi.mock('./open-launch', async (load) => ({
  ...(await load<object>()),
  partOf: () => ({ launchId: 'l1', events: window.events }),
  readEarlier: async () => window.pages.shift()?.() ?? 'none',
}));
const { useTranscriptStore } = await import('../stores/transcript');
const { agentsNotHere, EARLIER, EarlierNote, useLaunchTally } = await import('./EarlierNote');

const APP = 'app-1' as AppSessionId;
const started = (taskId: string) => ({ kind: 'subagent.started', taskId }) as unknown as SessionEvent;
const outcomes = { running: 0, completed: 0, failed: 0, stopped: 0, exited: 0, unknown: 0 };
const tally = (completed: number) => ({ launchId: 'l1', agents: { ...outcomes, completed }, tasks: outcomes, reviews: { evaluated: 0, flagged: 0 }, blocked: 0, prompts: 0 });
let from: { seq: number; idx: number } | undefined;
const attach = () => act(() => useTranscriptStore.getState().attach(APP, { subscribe: () => () => {}, snapshot: async () => [], from: () => from }));

beforeEach(() => {
  from = { seq: 9, idx: 0 };
  [window.pages, window.events, window.tally] = [[], [], null];
});
afterEach(() => {
  cleanup();
  useTranscriptStore.getState().detach(APP);
  useTranscriptStore.getState().drop(APP);
});

it('says nothing of a launch that is all here', async () => {
  from = undefined;
  await attach();
  render(<EarlierNote appSessionId={APP} count={0} />);
  expect(screen.queryByRole('status')).toBeNull();
});

it('reads back until the list has grown', async () => {
  await attach();
  const List = ({ count }: { count: number }) => <EarlierNote appSessionId={APP} count={count} />;
  const { rerender } = render(<List count={2} />);
  expect(screen.getByRole('status').textContent).toContain(EARLIER.notLoaded(null));
  let read = 0;
  window.pages = [() => ((read += 1), 'read'), () => ((read += 1), setTimeout(() => rerender(<List count={3} />)), 'read'), () => ((read += 1), 'read')];
  fireEvent.click(screen.getByRole('button', { name: EARLIER.load }));
  expect(screen.getByRole('status').textContent).toBe(EARLIER.loading);
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain(EARLIER.notLoaded(null)));
  expect(read).toBe(2);
  expect(screen.getByRole('status').textContent).toContain(EARLIER.notLoaded(null));
});

it('says that they did not load, and tries again', async () => {
  await attach();
  render(<EarlierNote appSessionId={APP} count={0} missing={3} />);
  expect(screen.getByRole('status').textContent).toContain('3 earlier ones aren’t loaded');
  window.pages = [() => { throw new Error('no link'); }];
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: EARLIER.load })));
  expect(screen.getByRole('status').textContent).toContain(EARLIER.failed);
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: EARLIER.retry })));
  expect(screen.getByRole('status').textContent).toContain('3 earlier ones aren’t loaded');
});

it('counts the agents this window has nothing of from the host’s own tally, as it says it', async () => {
  await attach();
  window.events = [started('a'), started('a'), started('b')];
  window.tally = tally(5);
  const Count = () => <span data-testid="n">{String(agentsNotHere(APP, useLaunchTally(APP)))}</span>;
  await act(async () => void render(<Count />));
  expect(screen.getByTestId('n').textContent).toBe('3');
  act(() => window.hear.forEach((hear) => hear({ appSessionId: APP, tally: tally(6) })));
  expect(screen.getByTestId('n').textContent).toBe('4');
  act(() => window.hear.forEach((hear) => hear({ appSessionId: APP, tally: { ...tally(9), launchId: 'l2' } }))); // another launch's
  expect(screen.getByTestId('n').textContent).toBe('null');
});
