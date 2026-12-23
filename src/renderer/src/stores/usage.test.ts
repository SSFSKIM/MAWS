import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { AccountUsage, UsageSnapshot, UsageWindow } from '@shared/usage/types';
import { record, status } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { createLayoutStore } from './layout';
import { createSessionsStore } from './sessions';
import { connectUsage, createUsageStore, ROUTE_HOLD_MS, windowsFor, type Windows } from './usage';
import { at, TEST_MACHINE } from '../../../../test/support/machine';

const w = (percent: number): UsageWindow => ({ percent, resetsAt: '2026-09-29T11:20:00Z', recordedAt: '2026-09-29T07:34:17Z' });
const windows = (five: number, seven: number): Windows => ({ fiveHour: w(five), sevenDay: w(seven), scoped: [] });

function account(uuid: string, win: Windows): AccountUsage {
  return {
    uuid, email: `${uuid}@example.test`, displayName: uuid, planLabel: 'Max', rateLimitTier: null, needsReauthentication: false, lastSeenActive: null, pinnedSessionCount: 0,
    credentialOwnership: null, windows: win,
  };
}

const SNAP: UsageSnapshot = {
  available: true, dataDir: '/cu', readAt: '2026-09-29T07:35:00Z', error: null, drainTarget: 'drain', drainTargetIsManual: false,
  accounts: [account('drain', windows(53, 63)), account('other', windows(77, 44))], pinsFor: { 'eng-pinned': 'other' }, gateway: null, codex: null, activity: null,
};

describe('usage store: windowsFor', () => {
  it('returns the pinned account’s windows for a record whose engine id is in pinsFor, the drain target’s otherwise', () => {
    const usage = createUsageStore();
    usage.getState().applySnapshot(SNAP);
    const pinned = windowsFor(usage.getState(), record('pinned'), null);
    expect(pinned).toMatchObject({ source: 'pinned', account: { uuid: 'other' }, windows: windows(77, 44) });
    const unpinned = windowsFor(usage.getState(), record('free'), null);
    expect(unpinned).toMatchObject({ source: 'drain', account: { uuid: 'drain' }, windows: windows(53, 63) });
    expect(usage.getState().windows).toEqual(windows(53, 63)); // C5's field: the drain target's
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): a pin made under an id the engine
  // since moved the session from is still the session's: the current id's first, then each earlier one's, newest first
  it('finds a continued session’s pin under its current id, else under each earlier one, newest first', () => {
    const usage = createUsageStore();
    usage.getState().applySnapshot({ ...SNAP, pinsFor: { 'eng-pinned': 'other', 'eng-middle': 'drain' } });
    expect(windowsFor(usage.getState(), record('next', { continuedFrom: ['eng-pinned' as never] }), null)).toMatchObject({ source: 'pinned', account: { uuid: 'other' } });
    expect(windowsFor(usage.getState(), record('next', { continuedFrom: ['eng-pinned', 'eng-middle'] as never[] }), null)).toMatchObject({ source: 'pinned', account: { uuid: 'drain' } });
    expect(windowsFor(usage.getState(), record('middle', { continuedFrom: ['eng-pinned' as never] }), null), 'its own first').toMatchObject({ source: 'pinned', account: { uuid: 'drain' } });
  });

  it('returns the direct fallback’s for gateway.mode direct, and for an exited session whose record says unrouted', () => {
    const usage = createUsageStore();
    usage.getState().applySnapshot(SNAP);
    const base = status('pinned');
    const direct = { ...base, gateway: { ...base.gateway, mode: 'direct' as const } };
    expect(windowsFor(usage.getState(), record('pinned'), direct)).toEqual({ source: 'direct', account: null, windows: null, readAt: null });
    usage.getState().setDirect('pinned' as AppSessionId, { windows: windows(12, 34), readAt: '2026-09-29T08:00:00Z' });
    expect(windowsFor(usage.getState(), record('pinned'), direct)).toEqual({ source: 'direct', account: null, windows: windows(12, 34), readAt: '2026-09-29T08:00:00Z' });
    const unrouted = record('pinned', { gateway: { routed: false, baseUrl: null, autoModeServer: 'unknown' } });
    expect(windowsFor(usage.getState(), unrouted, null).source).toBe('direct');
  });

  // P5 O7 M9: the machine route keys on what was observed, never on the route chosen or the legacy field alone
  it('keys on what the machine was observed reaching: the engine’s windows for its login or another host, the relay’s for ClaudeUsage', () => {
    const usage = createUsageStore();
    usage.getState().applySnapshot(SNAP);
    const base = status('pinned');
    const login = { ...base, gateway: { ...base.gateway, mode: 'gateway' as const, route: 'machine' as const, observed: { kind: 'login' as const, baseUrl: null } } };
    expect(windowsFor(usage.getState(), record('pinned'), login).source).toBe('direct');
    const relay = { ...base, gateway: { ...base.gateway, mode: 'direct' as const, route: 'machine' as const, observed: { kind: 'claudeusage' as const, baseUrl: 'http://127.0.0.1:8641' } } };
    expect(windowsFor(usage.getState(), record('pinned'), relay).source).toBe('pinned');
    const host = record('pinned', { gateway: { routed: true, baseUrl: 'https://llm.example.test', autoModeServer: 'unknown', route: 'machine', observed: { kind: 'host', baseUrl: 'https://llm.example.test' } } });
    expect(windowsFor(usage.getState(), host, null).source).toBe('direct');
  });

  it('has nothing to show before the first snapshot or when ClaudeUsage is unavailable', () => {
    const usage = createUsageStore();
    expect(windowsFor(usage.getState(), record('a'), null)).toEqual({ source: 'drain', account: null, windows: null, readAt: null });
    usage.getState().applySnapshot({ ...SNAP, available: false, accounts: [], drainTarget: null, error: 'absent' });
    expect(windowsFor(usage.getState(), record('a'), null).windows).toBeNull();
    expect(usage.getState().windows).toBeNull();
  });
});

// W6 route executor: a Route ClaudeUsage answered is laid over the snapshots until C7's reader names its drain target.
describe('usage store: a Route ClaudeUsage answered', () => {
  const THREE: UsageSnapshot = { ...SNAP, accounts: [...SNAP.accounts, account('third', windows(5, 6))] };
  const naming = (drainTarget: string, drainTargetIsManual: boolean): UsageSnapshot => ({ ...THREE, drainTarget, drainTargetIsManual });
  afterEach(() => vi.useRealTimers());

  it('holds over every snapshot, an event’s or a reply’s, until one names its drain target, then follows them', () => {
    const usage = createUsageStore();
    usage.getState().applySnapshot(THREE);
    usage.getState().applyRoute('other', true);
    expect(usage.getState().snapshot).toMatchObject({ drainTarget: 'other', drainTargetIsManual: true });
    expect(usage.getState().windows).toEqual(windows(77, 44));
    usage.getState().applySnapshot({ ...THREE, readAt: '2026-09-29T07:35:05Z', pinsFor: {} }, 'merge'); // an unrelated file changed
    expect(usage.getState().snapshot).toMatchObject({ drainTarget: 'other', drainTargetIsManual: true, readAt: '2026-09-29T07:35:05Z' });
    expect(usage.getState().windows).toEqual(windows(77, 44));
    expect(usage.getState().pinsFor).toEqual({ 'eng-pinned': 'other' });
    usage.getState().applySnapshot(THREE); // settings.usage's reply
    expect(usage.getState().snapshot!.drainTarget).toBe('other');
    usage.getState().applySnapshot(naming('other', true)); // the reader caught up
    expect(usage.getState().snapshot).toMatchObject({ drainTarget: 'other', drainTargetIsManual: true });
    usage.getState().applySnapshot(naming('third', false)); // ClaudeUsage moved on by itself: the reader is the word again
    expect(usage.getState().snapshot).toMatchObject({ drainTarget: 'third', drainTargetIsManual: false });
    expect(usage.getState().windows).toEqual(windows(5, 6));
  });

  it('lets go after its bound, and another Route replaces it', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-09-29T07:35:00Z'));
    const usage = createUsageStore();
    usage.getState().applySnapshot(THREE);
    usage.getState().applyRoute('other', true);
    vi.advanceTimersByTime(ROUTE_HOLD_MS - 1);
    usage.getState().applySnapshot(THREE);
    expect(usage.getState().snapshot!.drainTarget).toBe('other');
    vi.advanceTimersByTime(1);
    usage.getState().applySnapshot(THREE);
    expect(usage.getState().snapshot).toMatchObject({ drainTarget: 'drain', drainTargetIsManual: false });

    usage.getState().applyRoute('other', true);
    usage.getState().applyRoute('third', false);
    usage.getState().applySnapshot(naming('other', true)); // the first Route's write, overtaken by the second
    expect(usage.getState().snapshot).toMatchObject({ drainTarget: 'third', drainTargetIsManual: false });
    expect(usage.getState().windows).toEqual(windows(5, 6));
  });

  it('lets go when the routed account is gone from the next available snapshot', () => {
    const usage = createUsageStore();
    usage.getState().applySnapshot(THREE);
    usage.getState().applyRoute('other', true);
    usage.getState().applySnapshot({ ...THREE, accounts: THREE.accounts.filter((a) => a.uuid !== 'other'), drainTarget: 'drain' }); // the account was removed before the reader named it
    expect(usage.getState().snapshot).toMatchObject({ drainTarget: 'drain', drainTargetIsManual: false });
    expect(usage.getState().routed).toBeNull();
    expect(usage.getState().windows).toEqual(windows(53, 63));
  });
});

describe('usage store: connectUsage', () => {
  const setup = () => {
    const fake = fakeClient();
    const usage = createUsageStore();
    const sessions = createSessionsStore();
    const layout = createLayoutStore();
    const onPage = (id: string, over: Partial<SessionRecord> = {}) => record(id, { appId: at(id) as AppSessionId, ...over }); // the page holds addresses; the engine ids stay main's
    sessions.getState().applyList({ sessions: [onPage('a'), onPage('b'), onPage('c', { engineSessionId: null })], revision: 1 }, TEST_MACHINE);
    layout.setState({ hydrated: true });
    return { fake, usage, sessions, layout };
  };

  // the word cut (P596): a failed read is held apart from the last good snapshot, so the account line settles on it; a
  // later snapshot (a reply or an event) clears it
  it('holds a failed read until a snapshot answers', async () => {
    const { fake, usage, sessions, layout } = setup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const off = connectUsage(fake.client, { usage, sessions, layout });
    expect(usage.getState().readError).toBeNull();
    await fake.fail('settings.usage', 'pins.json unreadable');
    expect(usage.getState()).toMatchObject({ snapshot: null, readError: 'pins.json unreadable' });
    fake.event('settings.usageChanged', SNAP);
    expect(usage.getState().readError).toBeNull();
    expect(usage.getState().snapshot).not.toBeNull();
    off();
    vi.restoreAllMocks();
  });

  it('subscribes before it asks, and asks with the engine ids of the open session tabs', async () => {
    const { fake, usage, sessions, layout } = setup();
    layout.getState().openSession(at('a') as AppSessionId);
    layout.getState().openSession(at('c') as AppSessionId); // shown now, with no engine id yet; the one shown before it is open still
    const off = connectUsage(fake.client, { usage, sessions, layout });
    expect(fake.calls.slice(0, 2)).toEqual(['on settings.usageChanged', 'invoke settings.usage']);
    expect(fake.invoked('settings.usage')).toEqual([{ engineSessionIds: ['eng-a'] }]);
    await fake.reply('settings.usage', { ...SNAP, pinsFor: { 'eng-a': 'other' } });
    expect(usage.getState().pinsFor).toEqual({ 'eng-a': 'other' });
    off();
  });

  it('asks for a chat that stands in the right sidebar', async () => {
    const { fake, usage, sessions, layout } = setup();
    layout.getState().openSession(at('a') as AppSessionId);
    layout.getState().openSession(at('b') as AppSessionId, { here: { place: 'side' } });
    const off = connectUsage(fake.client, { usage, sessions, layout });
    expect(fake.invoked('settings.usage')).toEqual([{ engineSessionIds: ['eng-a', 'eng-b'] }]);
    off();
  });

  // Board 940: and with each earlier id of a continued session, whose pin may have been made under one of them
  it('asks with a continued session’s earlier engine ids beside its current one', async () => {
    const { fake, usage, sessions, layout } = setup();
    sessions.getState().applyList({ sessions: [record('d', { appId: at('d') as AppSessionId, continuedFrom: ['eng-old' as never] })], revision: 2 }, TEST_MACHINE);
    layout.getState().openSession(at('d') as AppSessionId);
    const off = connectUsage(fake.client, { usage, sessions, layout });
    expect(fake.invoked('settings.usage')).toEqual([{ engineSessionIds: ['eng-d', 'eng-old'] }]);
    off();
  });

  it('asks again when the open tabs change, and not when they do not', async () => {
    const { fake, usage, sessions, layout } = setup();
    const off = connectUsage(fake.client, { usage, sessions, layout });
    await fake.reply('settings.usage', SNAP);
    layout.getState().openSession(at('b') as AppSessionId);
    expect(fake.invoked('settings.usage').at(-1)).toEqual({ engineSessionIds: ['eng-b'] });
    await fake.reply('settings.usage', SNAP);
    layout.getState().setSplitRatio(0.4);
    expect(fake.invoked('settings.usage')).toHaveLength(2);
    off();
  });

  it('applies settings.usageChanged at once, keeps its pins beside the held ones, and asks again for the open tabs', async () => {
    const { fake, usage, sessions, layout } = setup();
    layout.getState().openSession(at('a') as AppSessionId);
    const off = connectUsage(fake.client, { usage, sessions, layout });
    await fake.reply('settings.usage', { ...SNAP, pinsFor: { 'eng-a': 'other' } });
    fake.event('settings.usageChanged', { ...SNAP, accounts: [account('drain', windows(60, 63))], pinsFor: {} });
    expect(usage.getState().windows?.fiveHour?.percent).toBe(60);
    expect(usage.getState().pinsFor).toEqual({ 'eng-a': 'other' });
    expect(fake.invoked('settings.usage')).toHaveLength(2);
    off();
  });

  it('drops a reply that an event overtook', async () => {
    const { fake, usage, sessions, layout } = setup();
    const off = connectUsage(fake.client, { usage, sessions, layout });
    fake.event('settings.usageChanged', { ...SNAP, accounts: [account('drain', windows(60, 63))] });
    await fake.reply('settings.usage', SNAP); // asked before the event: stale
    expect(usage.getState().windows?.fiveHour?.percent).toBe(60);
    off();
  });
});
