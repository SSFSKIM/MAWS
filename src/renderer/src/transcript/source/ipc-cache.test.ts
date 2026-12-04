// perf-under-load M4 (board 951; the spec's Design §6, "Retention is bounded"): the module keeps one source per key and
// client, and lets it go with the key's state: when the store evicts a detached key or drops it, and, for a source
// obtained and never attached, when its grace ends with the store holding nothing of the key. What a source holds (a long transcript's history pager) goes with it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { DETACHED_KEPT, useTranscriptStore } from '../../stores/transcript';
import type { TranscriptSource } from './types';
import { ipcSourceOver, UNATTACHED_SOURCE_MS } from './ipc';

const fixed = (events: SessionEvent[] = []): TranscriptSource => ({ subscribe: () => () => {}, snapshot: () => Promise.resolve(events) });
const APP = at('cached-app' as AppSessionId);
const others = Array.from({ length: DETACHED_KEPT }, (_, n) => `cached-other-${n}`);

afterEach(() => {
  vi.useRealTimers();
  for (const key of [APP, ...others]) useTranscriptStore.getState().drop(key);
});

describe('the source cache', () => {
  it('hands two consumers one source, attached or not, while the store holds the key', async () => {
    const { client } = fakeClient();
    const source = ipcSourceOver(client, APP);
    await useTranscriptStore.getState().attach(others[0]!, fixed()); // another key's notice, before the first consumer attaches
    expect(ipcSourceOver(client, APP)).toBe(source); // the second consumer, the first not attached yet
    void useTranscriptStore.getState().attach(APP, ipcSourceOver(client, APP)); // the real source: its read stays out
    useTranscriptStore.getState().detach(APP);
    expect(ipcSourceOver(client, APP)).toBe(source); // detached, its state kept
  });

  it('lets a key’s source go when the store drops the key', async () => {
    const { client } = fakeClient();
    const source = ipcSourceOver(client, APP);
    await useTranscriptStore.getState().attach(APP, fixed());
    useTranscriptStore.getState().drop(APP);
    expect(ipcSourceOver(client, APP)).not.toBe(source);
  });

  it('lets a key’s source go when the store evicts the key, a seventeenth detached key after it', async () => {
    const { client } = fakeClient();
    const source = ipcSourceOver(client, APP);
    await useTranscriptStore.getState().attach(APP, fixed());
    useTranscriptStore.getState().detach(APP);
    for (const key of others) {
      await useTranscriptStore.getState().attach(key, fixed());
      useTranscriptStore.getState().detach(key);
    }
    expect(useTranscriptStore.getState().entries[APP]).toBeUndefined();
    expect(ipcSourceOver(client, APP)).not.toBe(source);
  });

  // Landing 2 review (scalpel-2#1): a returning tab gets its source during render, and the outgoing tab's cleanup can
  // evict the key before the returning tab's effect attaches it. The attach takes that source back into the cache, so a
  // second consumer gets the same object and joins its attachment instead of replacing it.
  it('takes a let-go source back when its key attaches it again, so the key keeps one source', async () => {
    const { client } = fakeClient();
    const source = ipcSourceOver(client, APP); // the returning tab's render
    void useTranscriptStore.getState().attach(APP, source); // shown once before (its read stays out)
    useTranscriptStore.getState().detach(APP);
    for (const key of others) {
      await useTranscriptStore.getState().attach(key, fixed());
      useTranscriptStore.getState().detach(key); // the last is the outgoing tab's cleanup: it evicts APP
    }
    expect(useTranscriptStore.getState().entries[APP]).toBeUndefined();
    void useTranscriptStore.getState().attach(APP, source); // the returning tab's effect
    expect(ipcSourceOver(client, APP)).toBe(source); // a second consumer
  });

  // Round 2: the grace is a timer of its own; nothing else need write to the store for it to end.
  it('lets a source obtained and never attached go once its grace has passed, with nothing else written meanwhile', () => {
    vi.useFakeTimers();
    const { client } = fakeClient();
    const source = ipcSourceOver(client, APP);
    vi.advanceTimersByTime(UNATTACHED_SOURCE_MS - 1);
    expect(ipcSourceOver(client, APP)).toBe(source);
    vi.advanceTimersByTime(1);
    expect(ipcSourceOver(client, APP)).not.toBe(source);
  });

  it('keeps a source past its grace while the store holds its key, and lets it go when the store does', () => {
    vi.useFakeTimers();
    const { client } = fakeClient();
    const source = ipcSourceOver(client, APP);
    void useTranscriptStore.getState().attach(APP, source); // the real source: its read stays out
    vi.advanceTimersByTime(UNATTACHED_SOURCE_MS * 2);
    expect(ipcSourceOver(client, APP)).toBe(source);
    useTranscriptStore.getState().detach(APP);
    vi.advanceTimersByTime(UNATTACHED_SOURCE_MS * 2);
    expect(ipcSourceOver(client, APP), 'detached, its state kept').toBe(source);
    useTranscriptStore.getState().drop(APP);
    expect(ipcSourceOver(client, APP)).not.toBe(source);
  });
});
