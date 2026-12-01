// The side chat card's size (the owner, 2026-12-01): its bounds in a pane, and the one size every side chat shares, read
// once from the layout key `btw.size` and written a debounce after the last change, as `summary.sections` is.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeClient } from '../../../../test/support/fake-client';
import { BTW_MIN, btwBounds, clampTo, createBtwSizeStore } from './btw-size';

const DELAY = 5;
const wait = (ms = DELAY * 4) => new Promise((resolve) => setTimeout(resolve, ms));
afterEach(() => vi.restoreAllMocks());

describe('the side chat’s bounds', () => {
  it('runs from 280 × 200 to the pane less the corner’s insets (24 px across, 68 px down)', () => {
    const bounds = btwBounds({ width: 900, height: 700 });
    expect(bounds).toEqual({ w: { min: BTW_MIN.w, max: 876 }, h: { min: BTW_MIN.h, max: 632 } });
    expect(clampTo(100, bounds.w)).toBe(280);
    expect(clampTo(5000, bounds.w)).toBe(876);
    expect(clampTo(150, bounds.h)).toBe(200);
    expect(clampTo(5000, bounds.h)).toBe(632);
    expect(clampTo(333.6, bounds.w)).toBe(334);
  });

  it('shrinks with its pane, under the minimum where the pane has no more room, and never past it', () => {
    expect(btwBounds({ width: 250, height: 230 })).toEqual({ w: { min: 226, max: 226 }, h: { min: 162, max: 162 } });
    expect(clampTo(876, btwBounds({ width: 500, height: 400 }).w)).toBe(476);
    expect(btwBounds({ width: 0, height: 0 })).toEqual({ w: { min: 0, max: 0 }, h: { min: 0, max: 0 } });
  });
});

describe('the side chat’s size, kept', () => {
  it('reads btw.size once, at first use; absent, invalid or refused, both sides are the default', async () => {
    const fake = fakeClient({ 'layout.get': { value: { version: 1, w: 420, h: 300 } } });
    const store = createBtwSizeStore(fake.client, { writeDelayMs: DELAY });
    expect(fake.invoked('layout.get')).toEqual([]);
    await store.getState().load();
    await store.getState().load();
    expect(fake.invoked('layout.get')).toEqual([{ key: 'btw.size' }]);
    expect(store.getState()).toMatchObject({ w: 420, h: 300, loaded: true });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const value of [null, { version: 1, w: 420.5, h: null }, { version: 2, w: 420, h: 300 }, [420, 300]]) {
      const other = createBtwSizeStore(fakeClient({ 'layout.get': { value } }).client, { writeDelayMs: DELAY });
      await other.getState().load();
      expect(other.getState(), JSON.stringify(value)).toMatchObject({ w: null, h: null, loaded: true });
    }
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = fakeClient();
    const refused = createBtwSizeStore(failing.client, { writeDelayMs: DELAY });
    const read = refused.getState().load();
    await failing.fail('layout.get');
    await read;
    expect(refused.getState()).toMatchObject({ w: null, h: null, loaded: true });
  });

  it('writes the size once, a debounce after the last change, in whole px', async () => {
    const fake = fakeClient({ 'layout.get': { value: null }, 'layout.set': undefined });
    const store = createBtwSizeStore(fake.client, { writeDelayMs: DELAY });
    await store.getState().load();
    store.getState().resize({ w: 300.4 });
    store.getState().resize({ w: 360, h: 250 });
    store.getState().resize({ h: 280 });
    expect(store.getState()).toMatchObject({ w: 360, h: 280 });
    expect(fake.invoked('layout.set')).toEqual([]);
    await wait();
    expect(fake.invoked('layout.set')).toEqual([{ key: 'btw.size', value: { version: 1, w: 360, h: 280 } }]);
    store.getState().resize({ w: 360 }); // no change: nothing written
    await wait();
    expect(fake.invoked('layout.set')).toHaveLength(1);
  });

  it('the reset (a double-click or Enter on a handle) writes both sides back to the default', async () => {
    const fake = fakeClient({ 'layout.get': { value: { version: 1, w: 420, h: 300 } }, 'layout.set': undefined });
    const store = createBtwSizeStore(fake.client, { writeDelayMs: DELAY });
    await store.getState().load();
    store.getState().reset();
    expect(store.getState()).toMatchObject({ w: null, h: null });
    await wait();
    expect(fake.invoked('layout.set')).toEqual([{ key: 'btw.size', value: { version: 1, w: null, h: null } }]);
    store.getState().reset(); // at the default already: nothing written
    await wait();
    expect(fake.invoked('layout.set')).toHaveLength(1);
  });

  // Review round 2, finding 3: an edit before the read answered wins for the sides it set, and the read keeps the other
  it('keeps a change made before the read answered for the side it set, the other as read, and writes it once the read has', async () => {
    const fake = fakeClient({ 'layout.set': undefined });
    const store = createBtwSizeStore(fake.client, { writeDelayMs: DELAY });
    void store.getState().load();
    store.getState().resize({ w: 400 });
    await wait();
    expect(fake.invoked('layout.set')).toEqual([]);
    await fake.reply('layout.get', { value: { version: 1, w: 500, h: 300 } });
    expect(store.getState()).toMatchObject({ w: 400, h: 300 });
    await wait();
    expect(fake.invoked('layout.set')).toEqual([{ key: 'btw.size', value: { version: 1, w: 400, h: 300 } }]);
  });

  it('a reset before the read answered is an edit of both sides: the read’s size is not taken', async () => {
    const fake = fakeClient({ 'layout.set': undefined });
    const store = createBtwSizeStore(fake.client, { writeDelayMs: DELAY });
    void store.getState().load();
    store.getState().reset();
    await fake.reply('layout.get', { value: { version: 1, w: 500, h: 300 } });
    expect(store.getState()).toMatchObject({ w: null, h: null });
    await wait();
    expect(fake.invoked('layout.set')).toEqual([{ key: 'btw.size', value: { version: 1, w: null, h: null } }]);
  });

  it('flushes a pending write when the page unloads', async () => {
    const fake = fakeClient({ 'layout.get': { value: null }, 'layout.set': undefined });
    const store = createBtwSizeStore(fake.client, { writeDelayMs: 10_000 });
    await store.getState().load();
    store.getState().resize({ h: 260 });
    window.dispatchEvent(new Event('beforeunload'));
    expect(fake.invoked('layout.set')).toEqual([{ key: 'btw.size', value: { version: 1, w: null, h: 260 } }]);
    window.dispatchEvent(new Event('beforeunload'));
    expect(fake.invoked('layout.set')).toHaveLength(1);
  });
});
