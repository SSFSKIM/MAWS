// The toolbar's context ring (W2, C3; §5.4 and §5.5 as amended 2026-10-01): the digest's percent of the window, amber
// at the autocompact threshold, and the context window's popover (the engine's full reading on open, Compact when the
// catalogue lists it headless). The popover's reads and Compact were the status line's ctx field's, ported here.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge, SessionDigest } from '@shared/ipc/schema';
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
import { accessibleText } from '../../test-support/accessible-text';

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

function mount(answers: Parameters<typeof fakeClient>[0] = {}, context: SessionDigest['context'] = null) {
  fake = fakeClient({ 'session.status': status(A_ID), ...answers });
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ records: new Map([[A, pageRecord()]]), engine: new Map([[A, pageStatus()]]), digests: new Map([[A, digest(A, { context })]]) });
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

  it('draws the digest’s sample on the toolbar, and nothing for a session with no record', () => {
    mount({}, { percent: 91, totalTokens: 910_000, maxTokens: 1_000_000, autoCompactThreshold: 900_000 });
    expect(ring().getAttribute('data-context-ring')).toBe('91');
    expect(ring().querySelector('circle.stroke-warning')).not.toBeNull();
    cleanup();
    useSessions.setState({ records: new Map() });
    render(<ContextRing appSessionId={A} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  // The word cut (C46): the figures are one line; the percentage and what is left until compaction wait on that line,
  // which takes focus for them, and are its description at all times
  it('opens the context window: get_context_usage read on open, no Compact unless the catalogue lists it headless', async () => {
    mount({ 'session.getContextUsage': CONTEXT, 'session.catalog': catalog(['model', 'cost']) });
    fireEvent.click(ring());
    await settle();
    const popover = screen.getByRole('dialog', { name: 'Context window' });
    const figures = within(popover).getByText('47k of 200k · compacts at 167k');
    expect(accessibleText(popover)).not.toContain('% used');
    expect(document.getElementById(figures.getAttribute('aria-describedby')!)!.textContent).toBe('23.4% used · 120k until compaction');
    act(() => figures.focus());
    expect(document.activeElement).toBe(figures);
    expect(screen.getByRole('tooltip').textContent).toBe('23.4% used · 120k until compaction');
    expect(within(popover).queryByRole('button', { name: 'Compact' })).toBeNull();
    // opened again on the cached reading, the popover takes the focus itself, so the figures' tip waits for the person
    fireEvent.click(ring());
    await settle();
    expect(screen.queryByRole('dialog', { name: 'Context window' })).toBeNull();
    fireEvent.click(ring());
    await settle();
    expect(screen.getByRole('dialog', { name: 'Context window' })).toBe(document.activeElement);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(fake.invoked('session.getContextUsage')).toEqual([{ appSessionId: A_ID, detail: 'full' }]);
  });

  // The touch rule (ticket 830): where nothing points, what waits on the figures stands under them, drawn by the
  // stylesheet alone (ui/touch-fact.test.tsx) and hidden from assistive technology, which hears it as their description
  it('stands the percentage and what is left under the figures for a screen that cannot point, hidden from assistive technology', async () => {
    mount({ 'session.getContextUsage': CONTEXT, 'session.catalog': catalog(['model', 'cost']) });
    fireEvent.click(ring());
    await settle();
    const figures = within(screen.getByRole('dialog', { name: 'Context window' })).getByText('47k of 200k · compacts at 167k');
    const fact = [...figures.parentElement!.children].find((element) => element.hasAttribute('data-touch-fact'))!; // under the figures
    expect([fact.getAttribute('data-touch-fact'), fact.getAttribute('aria-hidden')]).toEqual(['block', 'true']);
    expect(fact.textContent).toBe('23.4% used · 120k until compaction');
    expect(fact.textContent).toBe(document.getElementById(figures.getAttribute('aria-describedby')!)!.textContent);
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
// when; "Not observed yet" where there is none; nothing is read from the engine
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

  it('says "Not observed yet" for a session MAWS never ran (a terminal-only one)', async () => {
    mountExited(null);
    await settle();
    expect(ring().getAttribute('aria-label')).toBe('Context window · no reading yet');
    fireEvent.click(ring());
    await settle();
    expect(within(screen.getByRole('dialog', { name: 'Context window' })).getByText('Not observed yet')).toBeTruthy();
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

  // M3 review (§10 Q7, acceptance 6): a terminal holding the session: the holder's actions where Refresh would be
  it('the popover of a session a terminal holds names the holder and offers its actions in place of Refresh', async () => {
    mountExited(null);
    act(() => useSessions.setState({ records: new Map([[A, pageRecord({ holder: { kind: 'terminal', pid: 4711 } })]]), digests: new Map([[A, digest(A, { context: null, availability: 'foreign_held' })]]) }));
    await settle();
    fireEvent.click(ring());
    await settle();
    const popover = screen.getByRole('dialog', { name: 'Context window' });
    expect(within(popover).getByText('Held by terminal · 4711')).toBeTruthy();
    expect(within(popover).getByRole('button', { name: 'Take over here' })).toBeTruthy();
    expect(within(popover).getByRole('button', { name: 'Fork a copy' })).toBeTruthy();
    expect(within(popover).queryByRole('button', { name: 'Start the session to refresh this' })).toBeNull();
    expect(fake.invoked('session.acquire')).toEqual([]);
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

  it('an exited ring with a digest sample draws the host’s dated reading, labelled with when', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000 - 60_000).toISOString();
    mountWith('exited', { 'session.observedFacts': observed({ value: { ...twelve, percent: 14 }, at: twoHoursAgo, launchId: 'L1' }) });
    await settle();
    expect(ring().getAttribute('aria-label')).toBe(`Context window 14% full of 200k · Last reading, ${REL.ago(2, 'hour')}`);
  });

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

  it('an exited ring whose host kept no reading keeps the digest’s sample; a live one reads no facts', async () => {
    mountWith('exited', { 'session.observedFacts': null });
    await settle();
    expect(ring().getAttribute('aria-label')).toBe('Context window 12% full of 200k');
    cleanup();
    mountWith('ready', {});
    await settle();
    expect(ring().getAttribute('aria-label')).toBe('Context window 12% full of 200k');
    expect(fake.invoked('session.observedFacts')).toEqual([]);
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
