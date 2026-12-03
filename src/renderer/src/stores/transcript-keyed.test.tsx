// perf-under-load M4 (board 951; the spec's Design §6, "Stores notify by key"): a write to one transcript key runs that
// key's readers alone. Before, every batch ran `set({ entries })`, so every selector of every mounted view and row ran
// whatever session the batch was for.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { api, builder } from '../transcript/model/test-events';
import type { TranscriptSource } from '../transcript/source/types';
import { createTranscriptStore, useTranscriptEntry, useTranscriptStore } from './transcript';

function pushSource(snapshot: SessionEvent[] = []) {
  let listener: ((events: SessionEvent[]) => void) | null = null;
  const source: TranscriptSource = {
    subscribe(l) {
      listener = l;
      return () => (listener = null);
    },
    snapshot: () => Promise.resolve(snapshot),
  };
  return { source, push: (events: SessionEvent[]) => listener?.(events) };
}

// One open turn whose answer streams: its start, then a delta per push.
function streaming(id: string) {
  const b = builder();
  b.turn(`u-${id}`);
  const start = [...b.events];
  let n = 0;
  const delta = () => [b.emit('assistant.block.delta', { apiMessageId: api(`m-${id}`), blockIndex: 0, blockType: 'text', textDelta: `piece ${(n += 1)} `, thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null, toolUseId: null, toolName: null })];
  return { start, delta };
}

const A = 'keyed-a';
const B = 'keyed-b';

afterEach(() => {
  cleanup();
  useTranscriptStore.getState().drop(A);
  useTranscriptStore.getState().drop(B);
});

async function twoStreaming() {
  const a = streaming('a');
  const b = streaming('b');
  const sa = pushSource(a.start);
  const sb = pushSource(b.start);
  await useTranscriptStore.getState().attach(A, sa.source);
  await useTranscriptStore.getState().attach(B, sb.source);
  return { pushA: () => sa.push(a.delta()), pushB: () => sb.push(b.delta()) };
}

describe('the transcript store notifies by key', () => {
  it('a write to key A runs no reader of key B: its hook’s selector, its key subscription, nor a hook over the store’s other fields', async () => {
    const { pushA, pushB } = await twoStreaming();
    let ofB = 0;
    let ofLive = 0;
    const entryOfB = renderHook(() => useTranscriptEntry(B, (entry) => ((ofB += 1), entry?.rows.length ?? 0)));
    renderHook(() => useTranscriptStore((s) => ((ofLive += 1), s.live[B] ?? null)));
    let heardB = 0;
    const off = useTranscriptStore.keyed.subscribe(B, () => (heardB += 1));
    const before = { ofB, ofLive };
    act(() => {
      for (let i = 0; i < 20; i++) pushA();
    });
    expect({ ofB: ofB - before.ofB, ofLive: ofLive - before.ofLive, heardB }).toEqual({ ofB: 0, ofLive: 0, heardB: 0 });
    expect(useTranscriptStore.getState().entries[A]!.state.turns.size).toBe(1); // A's batches did apply
    act(() => pushB());
    expect(heardB).toBe(1);
    expect(ofB).toBeGreaterThan(before.ofB);
    expect(entryOfB.result.current).toBe(useTranscriptStore.getState().rows(B).length);
    off();
  });

  it('a hook over a key reads its entry as it changes, and undefined once the key is dropped', async () => {
    const { pushB } = await twoStreaming();
    const hook = renderHook(() => useTranscriptEntry(B, (entry) => entry?.state));
    const first = hook.result.current;
    act(() => pushB());
    expect(hook.result.current).not.toBe(first);
    expect(hook.result.current).toBe(useTranscriptStore.getState().entries[B]!.state);
    act(() => useTranscriptStore.getState().drop(B));
    expect(hook.result.current).toBeUndefined();
  });

  // The store's own `set({})` on detach existed so a selector reading `attached(key)` is asked again (UX wave U5a,
  // Decision Log 52); it is now a notification of that key alone (M4, Decisions).
  it('the last detach of a key notifies that key’s readers alone', async () => {
    await twoStreaming();
    const attachedB = renderHook(() => useTranscriptEntry(B, () => useTranscriptStore.getState().attached(B)));
    let heardA = 0;
    const off = useTranscriptStore.keyed.subscribe(A, () => (heardA += 1));
    expect(attachedB.result.current).toBe(true);
    act(() => useTranscriptStore.getState().detach(B));
    expect(attachedB.result.current).toBe(false);
    expect(heardA).toBe(0);
    off();
  });

  it('the store’s `subscribe` hears every change, any key’s entry or the store’s own fields', async () => {
    const { pushA, pushB } = await twoStreaming();
    let heard = 0;
    const off = useTranscriptStore.subscribe(() => (heard += 1));
    pushA();
    pushB();
    useTranscriptStore.getState().setLive(A, true);
    expect(heard).toBe(3);
    off();
    useTranscriptStore.getState().setLive(A, null);
  });

  // Tests and the harness seed entries through `setState`: the entries it names go through the keyed store, so the key's
  // readers hear them, and `getState().entries` reads them.
  it('a `setState` that names entries writes them through the keyed store', () => {
    const store = createTranscriptStore();
    let heard = 0;
    store.keyed.subscribe('x', () => (heard += 1));
    const entry = { rows: [] } as never;
    store.setState({ entries: { x: entry } });
    expect(store.getState().entries.x).toBe(entry);
    expect(Object.keys(store.getState().entries)).toEqual(['x']);
    expect(heard).toBe(1);
    store.setState((s) => ({ entries: { ...s.entries, y: entry } }));
    expect(heard).toBe(1); // x unchanged: not written again
    expect(Object.keys(store.getState().entries)).toEqual(['x', 'y']);
    store.setState({ entries: {} });
    expect(heard).toBe(2);
    expect(store.getState().entries.x).toBeUndefined();
  });
});
