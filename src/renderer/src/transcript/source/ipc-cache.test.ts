// perf-under-load M4 (board 951; the spec's Design §6, "Retention is bounded"): the module's one source per key and client
// is let go with the key's state, when the store evicts a detached key or drops it, so what a source holds (a long
// transcript's history pager) goes with it.
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../../test/support/fake-client';
import { DETACHED_KEPT, useTranscriptStore } from '../../stores/transcript';
import type { TranscriptSource } from './types';
import { ipcSourceOver } from './ipc';

const fixed = (events: SessionEvent[] = []): TranscriptSource => ({ subscribe: () => () => {}, snapshot: () => Promise.resolve(events) });
const APP = 'cached-app' as AppSessionId;
const others = Array.from({ length: DETACHED_KEPT }, (_, n) => `cached-other-${n}`);

afterEach(() => {
  for (const key of [APP, ...others]) useTranscriptStore.getState().drop(key);
});

describe('the source cache', () => {
  it('keeps one source per key while the store holds the key', async () => {
    const { client } = fakeClient();
    const source = ipcSourceOver(client, APP);
    expect(ipcSourceOver(client, APP)).toBe(source); // made, not attached yet
    await useTranscriptStore.getState().attach(APP, fixed());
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
});
