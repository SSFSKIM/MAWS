// The toolbar's context ring (W2, C3; §5.4 and §5.5 as amended 2026-10-01): the digest's percent of the window, amber
// at the autocompact threshold, and the context window's popover (the engine's full reading on open, Compact when the
// catalogue lists it headless). The popover's reads and Compact were the status line's ctx field's, ported here.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { REGISTRY } from '@shared/ipc/registry';
import { addressingOf } from '@shared/machine/address';
import { digest, record, status } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { applyRemoteTerminal, resetTerminalRecords } from '../../lane-a/terminal-records';
import { laneAState } from '../../lane-a/test-support/lane-a-state';
import { applyLaneAState, noteLaneAUsage, resetLaneAStore } from '../../stores/lane-a';
import { resetCatalogStore } from '../../stores/catalog';
import { useSessions } from '../../stores/sessions';
import { resetShellStores } from '../../test-support/shell-stores';
import { useReadLoads } from '../../widgets/read';
import { ContextRing, contextRingOf } from './ContextRing';
import { REL } from '../../test-support/relative-time';

// P5 O6 M2: the store holds the page's id `A` (an address) and the builders' values lifted; `fake`, installed as
// `window.maws`, stands for main, asked and answering with the bare `A_ID`.
const A_ID = 'app-a' as AppSessionId;
const A = at(A_ID);
const addressing = addressingOf(REGISTRY);
const pageRecord = (over?: Parameters<typeof record>[1]) => addressing.output('session.get').lift(record(A_ID, over), TEST_MACHINE)!;
const pageStatus = (compact?: Parameters<typeof status>[1]) => addressing.output('engine.sessions').lift([status(A_ID, compact)], TEST_MACHINE)[0]!;
const CONTEXT = {
  categories: [
    { name: 'System prompt', tokens: 6810, kind: 'used' },
    { name: 'Messages', tokens: 40_000, kind: 'used' },
    { name: 'Free space', tokens: 153_190, kind: 'free' },
  ],
  totalTokens: 46_810, maxTokens: 200_000, percentage: 23.4, autoCompactThreshold: 167_000, isAutoCompactEnabled: true, model: 'claude-opus',
};
const catalog = (names: string[], terminalOnly: string[] = []) => ({
  commands: names.map((name) => ({ name, description: name, argumentHint: '' })), agents: [], skills: [], terminalSlashCommands: terminalOnly, revision: 1,
});

let fake: FakeClient;

function mount(answers: Parameters<typeof fakeClient>[0]) {
  fake = fakeClient({ 'session.status': status(A_ID), ...answers });
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ records: new Map([[A, pageRecord()]]), engine: new Map([[A, pageStatus()]]), digests: new Map([[A, digest(A, { context: null })]]) });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ContextRing appSessionId={A} />
    </QueryClientProvider>,
  );
}
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const ring = () => screen.getByRole('button', { name: /^Context window/ });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  resetShellStores();
});
afterEach(() => {
  cleanup();
  resetCatalogStore();
  useReadLoads.setState({ loads: new Map() }); // P2-A: a Refresh a case left unanswered
  delete (window as { maws?: PreloadBridge }).maws;
  vi.useRealTimers();
});

describe('the context ring', () => {
  it('reads the percent of the window, and turns amber at the autocompact threshold', () => {
    expect(contextRingOf(null)).toEqual({ percent: null, near: false, label: 'Context window · no reading yet' });
    expect(contextRingOf({ percent: 41.4, maxTokens: 200_000, autoCompactThreshold: 167_000 })).toEqual({ percent: 41, near: false, label: 'Context window 41% full of 200k' });
    expect(contextRingOf({ percent: 91, maxTokens: 1_000_000, autoCompactThreshold: 900_000 })).toEqual({ percent: 91, near: true, label: 'Context window 91% full of 1M · autocompacts soon' });
    expect(contextRingOf(null, 304_854)).toEqual({ percent: null, near: false, label: 'Context window · 305k tokens used' }); // its window not known
    expect(contextRingOf({ percent: 95, maxTokens: 200_000, autoCompactThreshold: null }).near).toBe(false);
  });

  it('Compact sends /compact when the catalogue lists it and it is not terminal-only (the word cut, C49: "Compact")', async () => {
    mount({ 'session.getContextUsage': CONTEXT, 'session.catalog': catalog(['compact']), 'session.send': { messageUuid: null, disposition: 'queued', queueId: 'q1' } });
    fireEvent.click(ring());
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    await settle();
    expect(fake.invoked('session.send')).toEqual([{ appSessionId: A_ID, content: '/compact' }]);
    expect(screen.queryByRole('dialog', { name: 'Context window' })).toBeNull(); // closed first
    cleanup();
    resetCatalogStore();
    mount({ 'session.getContextUsage': CONTEXT, 'session.catalog': catalog(['compact'], ['compact']) });
    fireEvent.click(ring());
    await settle();
    expect(screen.queryByRole('button', { name: 'Compact' })).toBeNull();
  });
});

// P2-A start (2026-10-09; X17): with no live process and no sample in the digest, the last reading the host kept, with
// when; nothing is read from the engine
describe('the context ring of a session with no live process', () => {
  const observed = (contextUsage: unknown) => ({
    version: 1, appSessionId: A_ID, engineSessionId: null, writtenAt: '2026-10-09T09:00:00.000Z', source: 'live', launches: ['L1'],
    engineVersion: null, model: null, effort: null, mode: null, outputStyle: null, plugins: null, contextUsage, complete: true,
  });
  function mountExited(facts: unknown) {
    fake = fakeClient({ 'session.observedFacts': facts });
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.setState({ records: new Map([[A, pageRecord()]]), engine: new Map([[A, pageStatus({ process: 'exited' })]]), digests: new Map([[A, digest(A, { context: null })]]) });
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ContextRing appSessionId={A} />
      </QueryClientProvider>,
    );
  }

  it('draws the last reading, its label saying when, and the popover says the same with no engine read', async () => {
    const threeHoursAgo = new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString();
    mountExited(observed({ value: { percent: 41, totalTokens: 82_000, maxTokens: 200_000, autoCompactThreshold: 167_000 }, at: threeHoursAgo, launchId: 'L1' }));
    await settle();
    expect(ring().getAttribute('data-context-ring')).toBe('41');
    expect(ring().getAttribute('aria-label')).toBe(`Context window 41% full of 200k · Last reading, ${REL.ago(3, 'hour')}`);
    fireEvent.click(ring());
    await settle();
    const popover = screen.getByRole('dialog', { name: 'Context window' });
    expect(within(popover).getByText('41% of 200k used')).toBeTruthy();
    expect(within(popover).getByText(`Last reading, ${REL.ago(3, 'hour')}`)).toBeTruthy();
    expect(fake.invoked('session.getContextUsage')).toEqual([]);
  });

  // M3: the popover's Refresh is the owner's gesture that starts the session; opening the popover starts nothing
  it('the popover offers Refresh, which acquires the session for a read; opening it acquired nothing', async () => {
    mountExited(null);
    await settle();
    fireEvent.click(ring());
    await settle();
    expect(fake.invoked('session.acquire')).toEqual([]);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Context window' })).getByRole('button', { name: 'Start the session to refresh this' }));
    await settle();
    expect(fake.invoked('session.acquire')).toEqual([{ appSessionId: A_ID, reason: 'read' }]);
  });

  // the review's fix: a dormant ring always says when its reading was taken, when the host kept it
  const twelve = { percent: 12, totalTokens: 24_000, maxTokens: 200_000, autoCompactThreshold: null };
  function mountWith(process: 'ready' | 'exited', answers: Parameters<typeof fakeClient>[0]) {
    fake = fakeClient(answers);
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.setState({ records: new Map([[A, pageRecord()]]), engine: new Map([[A, pageStatus({ process })]]), digests: new Map([[A, digest(A, { context: twelve })]]) });
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ContextRing appSessionId={A} />
      </QueryClientProvider>,
    );
  }

  // A terminal's bridge pushes the tokens and the most the model can hold, never the window its settings give it: until the
  // engine's reading is in, or where the bridge serves none, that is worked out by the session's machine
  it('a terminal session driven through its bridge takes the window its machine works out, for the model it runs now', async () => {
    const said = (model: string) => ({ ...observed({ value: { percent: 40, totalTokens: 220_000, maxTokens: 550_000, autoCompactThreshold: 517_000 }, at: new Date().toISOString(), launchId: 'transcript' }), launches: [], model: { value: model, at: new Date().toISOString(), launchId: 'transcript' } });
    const drive = async (model: string) => {
      mountExited(said(model));
      act(() => {
        useSessions.setState({ engine: new Map() });
        applyLaneAState(A, laneAState(A, { model: 'claude-opus-5-6' }));
        noteLaneAUsage(A, { context: { tokens: 275_000, percent: 28, window: 1_000_000 }, cost: null });
      });
      await settle();
    };
    onTestFinished(() => resetLaneAStore());
    await drive('claude-opus-5-6[1m]');
    expect(ring().getAttribute('aria-label')).toBe('Context window 50% full of 550k');
    cleanup();
    await drive('claude-haiku-5-5'); // what it ran before a /model: another model's window
    expect(ring().getAttribute('aria-label')).toBe('Context window · 275k tokens used');
  });

  it('a session a terminal holds on another machine has a ring too', async () => {
    mountExited(observed({ value: { ...twelve }, at: new Date().toISOString(), launchId: 'transcript' }));
    act(() => useSessions.setState({ records: new Map(), engine: new Map(), digests: new Map() }));
    await settle();
    expect(screen.queryByRole('button', { name: /^Context window/ })).toBeNull();
    act(() => applyRemoteTerminal({ appSessionId: A, standing: 'held', record: pageRecord() }));
    onTestFinished(() => resetTerminalRecords());
    await settle();
    expect(ring().getAttribute('data-context-ring')).toBe('12');
  });

  it('a popover opened live keeps no cached full read once the session exits: the dated reading replaces it', async () => {
    const hourAgo = new Date(Date.now() - 3_600_000 - 60_000).toISOString();
    mountWith('ready', { 'session.getContextUsage': CONTEXT, 'session.catalog': catalog([]), 'session.observedFacts': observed({ value: { ...twelve, percent: 31 }, at: hourAgo, launchId: 'L1' }) });
    fireEvent.click(ring());
    await settle();
    const popover = () => screen.getByRole('dialog', { name: 'Context window' });
    expect(within(popover()).getByText('47k of 200k · compacts at 167k')).toBeTruthy();
    act(() => useSessions.setState({ engine: new Map([[A, pageStatus({ process: 'exited' })]]) }));
    await settle();
    expect(within(popover()).queryByText('47k of 200k · compacts at 167k')).toBeNull();
    expect(within(popover()).getByText('31% of 200k used')).toBeTruthy();
    expect(within(popover()).getByText(`Last reading, ${REL.ago(1, 'hour')}`)).toBeTruthy();
    expect(ring().getAttribute('aria-label')).toBe(`Context window 31% full of 200k · Last reading, ${REL.ago(1, 'hour')}`);
  });
});
// P2-A end
