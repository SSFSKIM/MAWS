// @vitest-environment happy-dom
// A terminal session's thinking block as it streams (P5 O7 M10, defect C: "Thinking · 0s" never counts up). The lane A
// overlay draws the block from the bridge's chunks, which carry no thinking text, so its row reads the live label with
// the time it has run. That time is the block's own, on this window's clock from when the block was first drawn: never
// the transcript store's clock, which follows the rows on disk (none arrive while a reply streams) and the digest's word
// on the process (`foreign` while the bridge is still starting). Once the block closes (the next block of its message
// starts, or the engine writes its row) it reads its final duration, and one with neither text nor a figure leaves.
import { act, cleanup, screen } from '@testing-library/react';
import type { SessionMessage } from 'desk-hub/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTranscriptStore } from '../../stores/transcript';
import { builder } from '../../transcript/model/test-events';
import type { Row } from '../../transcript/model/rows';
import { renderRow, storeWith } from '../../transcript/view/rows/test-support';
import { LaneAOverlay } from '../stream/overlay';
import { rowsOf } from '../../transcript/model/derive';
import { applyEvents, createState } from '../../transcript/model/reduce';
import { joinsRun, latestTurn, underRun } from './streaming-rows';

const msg = (kind: string, body: unknown, n = 1) => ({ project: '', machine: 'm', session: 'eng-1', kind, sub: 'w-1', n, body }) as unknown as SessionMessage;
const step = { turnId: 'turn-1', agentId: null, step: 0 };
const snapshot = (streaming: unknown[] = []) => msg('snapshot', { streaming, usage: null }, 0);
const thinking = (chunkIndex: number, index = 0, text = '') => msg('chunk', { ...step, chunkIndex, chunk: { kind: 'thinking', index, text } });
const tool = (chunkIndex: number, index: number) => msg('chunk', { ...step, chunkIndex, chunk: { kind: 'tool', index, id: 'toolu_1', name: 'Bash' } });
const ROW = '0d4c4001-0000-4000-8000-000000000009';

const storeKeys: string[] = [];
let overlay: LaneAOverlay;
let drawn: Row[] = [];
// As the pane's hook draws it (use-overlay.ts): the rows read again on every change.
const watch = () => {
  drawn = [];
  overlay = new LaneAOverlay(() => false, () => (drawn = overlay.rows(null)));
};
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-09-28T10:00:00.200Z'), toFake: ['Date', 'setInterval', 'clearInterval'] });
  watch();
});
afterEach(() => {
  cleanup();
  overlay.dispose();
  vi.useRealTimers();
  for (const key of storeKeys.splice(0)) useTranscriptStore.getState().drop(key);
});

// The session's transcript as the disk follow gave it: the prompt's rows, stamped from 10:00:00.
async function transcript() {
  const b = builder();
  b.turn('u1');
  const store = await storeWith(b.events);
  storeKeys.push(store.key);
  return store;
}
const thinkingRow = (): Extract<Row, { kind: 'thinking' }> => {
  const row = drawn.find((r) => r.kind === 'thinking');
  if (row?.kind !== 'thinking') throw new Error('no thinking row');
  return row;
};
const label = () => document.querySelector('.transcript-thinking')!.textContent;

describe('a streamed thinking block’s time', () => {
  it('counts up from when the block was drawn while the digest still says no process (the bridge is starting)', async () => {
    const store = await transcript();
    useTranscriptStore.getState().setLive(store.key, false); // the digest's `foreign` until the bridge is live
    vi.setSystemTime(Date.parse('2026-09-28T10:00:02.000Z'));
    overlay.receive({ kind: 'messages', messages: [snapshot(), thinking(0)] });
    renderRow(thinkingRow(), { storeKey: store.key });
    expect(label()).toBe('Thinking · 0s');
    act(() => vi.advanceTimersByTime(6_000)); // no chunk, no row on disk
    expect(label()).toBe('Thinking · 6s');
    act(() => vi.advanceTimersByTime(6_000));
    expect(label()).toBe('Still thinking · 12s');
  });

  it('counts up from when the block was drawn however late the disk rows before it arrived', async () => {
    vi.setSystemTime(Date.parse('2026-09-28T10:00:30.000Z')); // the prompt's rows reached the store 30 s after they were written
    const store = await transcript();
    overlay.receive({ kind: 'messages', messages: [snapshot(), thinking(0)] });
    renderRow(thinkingRow(), { storeKey: store.key });
    act(() => vi.advanceTimersByTime(6_000));
    expect(label()).toBe('Thinking · 6s');
  });

  // A terminal's thoughts carry no text by default: the time is all a finished one has to say, and the engine's row then
  // says it too (`groups.ts`, `thoughtRow`).
  it('a textless block keeps its time at close: once the next block of its message starts, or once the engine writes its row', async () => {
    const store = await transcript();
    overlay.receive({ kind: 'messages', messages: [snapshot(), thinking(0)] });
    vi.advanceTimersByTime(8_000);
    overlay.receive({ kind: 'messages', messages: [tool(1, 1)] });
    renderRow(thinkingRow(), { storeKey: store.key });
    expect(label()).toBe('Thought for 8s');
    expect(screen.queryByRole('button')).toBeNull(); // nothing to open

    overlay.dispose();
    watch();
    overlay.receive({ kind: 'messages', messages: [snapshot(), thinking(0)] });
    vi.advanceTimersByTime(5_000);
    overlay.receive({ kind: 'messages', messages: [msg('block-row', { ...step, uuid: ROW, index: 0 })] });
    expect(thinkingRow()).toMatchObject({ live: false, durationMs: 5_000 });
  });

  // `thinkingDisplay: "updates"`: the thought's time in one block, its summary in the next
  it('a thought’s summary block goes on with the time of the block before it, streaming and at close', async () => {
    const store = await transcript();
    overlay.receive({ kind: 'messages', messages: [snapshot(), thinking(0)] });
    vi.advanceTimersByTime(12_000);
    overlay.receive({ kind: 'messages', messages: [thinking(1, 1)] });
    expect(drawn.filter((row) => row.kind === 'thinking')).toHaveLength(1);
    renderRow(thinkingRow(), { storeKey: store.key });
    act(() => vi.advanceTimersByTime(1_000)); // the label's clock moves at each whole second
    expect(label()).toBe('Still thinking · 12s');
    cleanup();
    overlay.receive({ kind: 'messages', messages: [tool(2, 2)] });
    expect(drawn.filter((row) => row.kind === 'thinking')).toHaveLength(1);
    renderRow(thinkingRow(), { storeKey: store.key });
    expect(label()).toBe('Thought for 13s');
  });

  it('a textless block leaves at close when it ran under a second, or was first seen already closed', () => {
    overlay.receive({ kind: 'messages', messages: [snapshot(), thinking(0)] });
    vi.advanceTimersByTime(900);
    overlay.receive({ kind: 'messages', messages: [tool(1, 1)] });
    expect(drawn.some((row) => row.kind === 'thinking')).toBe(false);

    overlay.dispose();
    watch();
    overlay.receive({ kind: 'messages', messages: [snapshot(), thinking(0), tool(1, 1)] });
    expect(drawn.some((row) => row.kind === 'thinking')).toBe(false);
  });

  // The engine's row joins the run above it, which draws no thought under ten seconds: no time is shown to be taken back.
  it('a finished thought that will join a standing run is drawn only at ten seconds or more', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'ls' });
    b.result('t1', 'a.ts');
    const stored = rowsOf(applyEvents(createState(null, null), b.events));
    const turn = latestTurn(stored);
    const thought = (durationMs: number | null, live = false) => ({ id: 'x', turnId: null, at: '2026-09-28T10:00:00.000Z', kind: 'thinking', messageUuid: null, text: '', live, durationMs, recordedMs: null }) as unknown as Row;
    expect(joinsRun(stored, turn)).toBe(true);
    expect(underRun([thought(6_000), thought(12_000), thought(null, true)]).map((row) => row.kind === 'thinking' && row.durationMs)).toEqual([12_000, null]);
    expect(joinsRun(rowsOf(applyEvents(createState(null, null), b.events.slice(0, 2))), turn)).toBe(false);
  });

  it('a block with text reads its final duration at close; first seen already closed, Thought with no time it never saw', async () => {
    const store = await transcript();
    overlay.receive({ kind: 'messages', messages: [snapshot(), thinking(0, 0, 'Weigh it.')] });
    vi.advanceTimersByTime(8_000);
    overlay.receive({ kind: 'messages', messages: [tool(1, 1)] });
    expect(thinkingRow()).toMatchObject({ live: false, durationMs: 8_000 });
    vi.advanceTimersByTime(5_000); // still drawn while the call streams: the time stays the block's
    renderRow(thinkingRow(), { storeKey: store.key });
    expect(label()).toBe('Thought for 8s');

    cleanup();
    overlay.dispose();
    watch();
    overlay.receive({ kind: 'messages', messages: [snapshot([{ ...step, upTo: 1, blocks: [{ index: 0, kind: 'thinking', text: 'Weigh it.', upTo: 0 }, { index: 1, kind: 'tool', text: '', upTo: 1, id: 'toolu_1', name: 'Bash' }] }])] });
    expect(thinkingRow()).toMatchObject({ live: false, durationMs: null });
    renderRow(thinkingRow(), { storeKey: store.key });
    expect(screen.getByText('Thought')).toBeTruthy();
  });
});
