import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { BudgetState } from '@shared/ipc/schema/engine';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { useNotices } from '../stores/notices';
import { BUDGET_BANNER_ID, connectBudget, resetBudgetStore, useBudget } from './store';

const A = 'app-a' as AppSessionId;
const B = 'app-b' as AppSessionId;
const GiB = 1024 * 1024;
const state = (over: Partial<BudgetState> = {}): BudgetState => ({
  enabled: true, limitKiB: 8 * GiB, totalKiB: 3.1 * GiB, sampledAt: '2026-09-29T14:02:00.000Z', over: false, overWithoutCandidate: false, candidates: 0, settling: 0,
  releasing: null, blocked: [], lastRelease: null, ...over,
});
const over = (blocked: AppSessionId[]) => state({ totalKiB: 9 * GiB, over: true, overWithoutCandidate: true, blocked: blocked.map((appSessionId) => ({ appSessionId, reasons: ['turn' as const] })) });
const banners = () => useNotices.getState().notices.filter((n) => n.id === BUDGET_BANNER_ID);

describe('the budget store and its banner', () => {
  let fake: FakeClient;
  let off: () => void;
  beforeEach(() => {
    resetBudgetStore();
    useNotices.setState({ notices: [] });
    fake = fakeClient();
    off = connectBudget(fake.client);
  });
  afterEach(() => off());

  it('subscribes before it reads the snapshot, and an event wins over a snapshot still on its way', async () => {
    expect(fake.calls).toEqual(['on engine.budget', 'on engine.hostState', 'invoke engine.budget']);
    fake.event('engine.budget', state({ totalKiB: 5 * GiB }));
    await fake.reply('engine.budget', state({ totalKiB: 1 * GiB }));
    expect(useBudget.getState().state?.totalKiB).toBe(5 * GiB);
  });

  it('shows the banner once per crossing of the host’s flag; a dismissal holds until the next crossing; it goes when the flag clears', async () => {
    await fake.reply('engine.budget', state());
    expect(banners()).toEqual([]);
    fake.event('engine.budget', state({ over: true })); // over, not yet debounced by the host: no banner
    expect(banners()).toEqual([]);
    fake.event('engine.budget', over([A, B]));
    expect(banners()).toMatchObject([{ level: 'warning', text: 'Memory budget exceeded · 2 sessions hold work MAWS will not stop', dismissible: true, actions: [{ label: 'Review…' }] }]);
    fake.event('engine.budget', over([A, B, A]));
    expect(banners()).toHaveLength(1); // kept current in place
    useNotices.getState().dismiss(BUDGET_BANNER_ID);
    fake.event('engine.budget', over([A]));
    expect(banners()).toEqual([]); // dismissed for this crossing
    fake.event('engine.budget', state());
    fake.event('engine.budget', over([A]));
    expect(banners()).toHaveLength(1); // the next crossing
    fake.event('engine.budget', state());
    expect(banners()).toEqual([]);
  });

  // W7: the budget switched off in settings; the host's state says so
  it('withdraws the banner and closes a sheet when the budget is switched off, and raises none while it stays off', async () => {
    await fake.reply('engine.budget', over([A]));
    useBudget.getState().open({ kind: 'blocked' });
    expect(banners()).toHaveLength(1);
    fake.event('engine.budget', state({ enabled: false, totalKiB: 9 * GiB }));
    expect(banners()).toEqual([]);
    expect(useBudget.getState()).toMatchObject({ sheet: null, state: { enabled: false, totalKiB: 9 * GiB } });
    fake.event('engine.budget', { ...over([A]), enabled: false }); // not a state the host sends; the page holds the line anyway
    expect(banners()).toEqual([]);
  });
});

// M2 review: the store follows the engine host's generations. A snapshot the host could not answer is read again when it
// is ready; a host that goes away takes its state and banner with it, and its restart is read afresh.
describe('the budget store across engine host generations', () => {
  let fake: FakeClient;
  let off: () => void;
  const host = (state: 'starting' | 'ready' | 'crashed' | 'restarting', revision: number) => fake.event('engine.hostState', { state, pid: state === 'ready' ? 7 : null, restarts: 0, revision });
  beforeEach(() => {
    resetBudgetStore();
    useNotices.setState({ notices: [] });
    fake = fakeClient();
    off = connectBudget(fake.client);
  });
  afterEach(() => off());

  // The branch review: the budget is this machine's engine host's (`engine.budget` crosses no link), while
  // `engine.hostState` crosses machine links; another machine's host coming and going leaves it as it is.
  it('another machine’s engine host leaving or returning keeps this machine’s budget and banner, and reads nothing', async () => {
    await fake.reply('engine.budget', over([A]));
    expect(banners()).toHaveLength(1);
    fake.event('engine.hostState', { state: 'restarting', pid: null, restarts: 1, revision: 40 }, OTHER_MACHINE);
    fake.event('engine.hostState', { state: 'ready', pid: 9, restarts: 1, revision: 41 }, OTHER_MACHINE);
    expect(useBudget.getState().state).toEqual(over([A]));
    expect(banners()).toHaveLength(1);
    expect(fake.calls.filter((call) => call === 'invoke engine.budget')).toHaveLength(1);
  });

  it('a startup read the host refused is made again once the host is ready', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fake.fail('engine.budget', 'engine-host is starting');
    expect(warn).toHaveBeenCalledExactlyOnceWith('[budget] engine.budget unavailable', { code: 'internal', message: 'engine-host is starting' });
    warn.mockRestore();
    expect(useBudget.getState().state).toBeNull();
    host('ready', 2);
    expect(fake.pending('engine.budget')).toBe(1);
    await fake.reply('engine.budget', state());
    expect(useBudget.getState().state).toEqual(state());
  });

  it('a host that goes away clears its over-budget state and banner; the restarted host is read afresh', async () => {
    await fake.reply('engine.budget', over([A, B]));
    expect(banners()).toHaveLength(1);
    host('crashed', 3);
    expect(useBudget.getState().state).toBeNull();
    expect(banners()).toEqual([]);
    host('restarting', 4);
    host('ready', 5);
    await fake.reply('engine.budget', state());
    expect(useBudget.getState().state).toEqual(state());
    expect(banners()).toEqual([]);
  });

  it('an event of the new generation wins over its snapshot, and a late answer of an old generation is dropped', async () => {
    await fake.reply('engine.budget', state());
    host('ready', 2); // a restart the page saw only as ready: read again
    host('crashed', 3);
    host('ready', 4);
    fake.event('engine.budget', state({ totalKiB: 5 * GiB }));
    await fake.reply('engine.budget', state({ totalKiB: 1 * GiB })); // generation 2's answer
    await fake.reply('engine.budget', state({ totalKiB: 2 * GiB })); // generation 4's, overtaken by its event
    expect(useBudget.getState().state?.totalKiB).toBe(5 * GiB);
  });
});
