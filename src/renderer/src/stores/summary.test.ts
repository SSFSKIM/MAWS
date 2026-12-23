import { describe, expect, it } from 'vitest';
import { fakeClient } from '../../../../test/support/fake-client';
import { createSummaryStore } from './summary';

const DELAY = 5;
const wait = (ms = DELAY * 4) => new Promise((resolve) => setTimeout(resolve, ms));

describe('summary store', () => {
  it('reads summary.sections once, at first use', async () => {
    const fake = fakeClient({ 'layout.get': { value: { version: 1, collapsed: ['sources', 'push'] } } });
    const store = createSummaryStore(fake.client, { writeDelayMs: DELAY });
    expect(fake.invoked('layout.get')).toEqual([]);
    await store.getState().load();
    await store.getState().load();
    expect(fake.invoked('layout.get')).toEqual([{ key: 'summary.sections' }]);
    expect([...store.getState().collapsed]).toEqual(['sources', 'push']);
    expect(store.getState().loaded).toBe(true);
  });

  it('writes summary.sections once, a debounce after the last toggle', async () => {
    const fake = fakeClient({ 'layout.get': { value: null }, 'layout.set': undefined });
    const store = createSummaryStore(fake.client, { writeDelayMs: DELAY });
    await store.getState().load();
    store.getState().toggle('sources');
    store.getState().toggle('push');
    store.getState().toggle('push');
    expect(store.getState().collapsed.has('sources')).toBe(true);
    expect(fake.invoked('layout.set')).toEqual([]);
    await wait();
    expect(fake.invoked('layout.set')).toEqual([{ key: 'summary.sections', value: { version: 1, collapsed: ['sources'] } }]);
  });

  it('flushes a pending write when the page unloads', async () => {
    const fake = fakeClient({ 'layout.get': { value: null }, 'layout.set': undefined });
    const store = createSummaryStore(fake.client, { writeDelayMs: 10_000 });
    await store.getState().load();
    store.getState().toggle('background');
    window.dispatchEvent(new Event('beforeunload'));
    expect(fake.invoked('layout.set')).toEqual([{ key: 'summary.sections', value: { version: 1, collapsed: ['background'] } }]);
    window.dispatchEvent(new Event('beforeunload'));
    expect(fake.invoked('layout.set')).toHaveLength(1);
  });
});
