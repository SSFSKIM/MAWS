// The history rail's api on A's IPC (M8 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md, D10; Decision Log 28
// to 30): the last view the committed one the host answers, and new versions heard from `artifacts.changed` for this
// artifact.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandName, EventName, EventSource, MawsBridge } from '@shared/ipc/schema';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { createHistoryApi } from './history-api';

const A = '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e';
const OTHER = '9f1e2d3c-4b5a-4968-8778-695a4b3c2d1e';

function bridge(answers: Partial<Record<CommandName, unknown>> = {}) {
  const listeners = new Map<string, Set<(payload: unknown, from: EventSource) => void>>();
  const ipc: Pick<MawsBridge, 'invoke' | 'on'> = {
    invoke: (async (name: CommandName) => ({ ok: true, value: answers[name] })) as unknown as MawsBridge['invoke'],
    on: ((name: EventName, listener: (payload: unknown, from: EventSource) => void) => {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set);
      set.add(listener);
      return () => set.delete(listener);
    }) as MawsBridge['on'],
  };
  const emit = (name: string, payload: unknown) => {
    for (const listener of listeners.get(name) ?? []) listener(payload, { machine: TEST_MACHINE });
  };
  return { ipc, emit };
}

afterEach(() => vi.useRealTimers());

describe('the history api on A’s IPC', () => {
  it('takes the seen revision and time from the committed host look, not the renderer clock', async () => {
    const b = bridge({ 'artifacts.markViewed': undefined, 'artifacts.get': { artifact: { lastViewedAt: 1200, lastViewedSeq: 12 } } });
    let at = 1000;
    let seq = 10;
    const api = createHistoryApi({ artifactId: A, ipc: b.ipc, host: { versionState: vi.fn(), attributions: vi.fn() }, viewedAt: { get: () => at, set: value => { at = value; } }, viewedSeq: { get: () => seq, set: value => { seq = value; } }, log: vi.fn() });
    expect(await api.lastViewedSeq!()).toBe(10);
    await api.markViewed();
    expect(await api.lastViewedSeq!()).toBe(12);
    expect(await api.lastViewedAt()).toBe(1200);
  });

  it('hears new versions from this artifact’s changes, coalesced, and stops when asked', async () => {
    vi.useFakeTimers();
    const { ipc, emit } = bridge();
    const api = createHistoryApi({ artifactId: A, ipc, host: { versionState: vi.fn(), attributions: vi.fn() }, viewedAt: { get: () => null, set: () => {} }, log: vi.fn() });
    const heard = vi.fn();
    const off = api.onVersions!(heard);
    emit('artifacts.changed', { artifactId: A, kind: 'document', revision: 3, change: 'updated' });
    emit('artifacts.changed', { artifactId: A, kind: 'document', revision: 4, change: 'updated' });
    emit('artifacts.changed', { artifactId: OTHER, kind: 'document', revision: 9, change: 'updated' });
    expect(heard).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(heard).toHaveBeenCalledOnce();
    off();
    emit('artifacts.changed', { artifactId: A, kind: 'document', revision: 5, change: 'updated' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(heard).toHaveBeenCalledOnce();
  });
});
