// perf-under-load M4 (board 951; the spec's Design §6, "Retention is bounded"): the pager of a long transcript holds the
// history it rebuilds from, and lets a block's deltas go once the block completes, since the complete carries the text.
// The block's first delta stays: it places the row and starts a thinking block's clock. A rebuild from what it holds
// derives the rows the whole stream derives.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import { rowsOf, withAllExpanded } from '../model/derive';
import { applyEvents, createState } from '../model/reduce';
import { api, builder, type Builder } from '../model/test-events';
import { HistoryPager } from './older';

type Delta = Extract<SessionEvent, { kind: 'assistant.block.delta' }>;
const delta = (b: Builder, apiId: string | null, index: number, piece: string, type: 'text' | 'thinking' | 'tool_use' = 'text'): Delta =>
  b.emit('assistant.block.delta', { apiMessageId: apiId === null ? null : api(apiId), blockIndex: index, blockType: type, textDelta: type === 'text' ? piece : null, thinkingDelta: type === 'thinking' ? piece : null, inputJsonDelta: type === 'tool_use' ? piece : null, userMessageUuid: null });

// What a pager holds once an older page joins: its history, as the rebuild's snapshot answers it.
async function heldAfterAPage(snapshot: SessionEvent[], batches: SessionEvent[][]): Promise<SessionEvent[]> {
  const pager = new HistoryPager(() => Promise.resolve({ events: [], complete: true }), (page) => page, () => {});
  pager.started(snapshot, 'older' as EventId);
  for (const batch of batches) pager.delivered(batch);
  pager.onRebuild(() => {});
  pager.loadOlder();
  await pager.idle();
  return pager.takeRebuilt()!;
}

const rowsFrom = (events: SessionEvent[]) => rowsOf(withAllExpanded(applyEvents(createState(null, null), events)));

// A turn whose text, thinking and call blocks stream and complete; then a second turn whose answer streams, is cut by
// the turn's end before it completes, and a third whose answer is still streaming.
function stream() {
  const b = builder();
  b.turn('u1');
  const thinking = [delta(b, 'm1', 0, '', 'thinking'), delta(b, 'm1', 0, 'Let me', 'thinking'), delta(b, 'm1', 0, ' think', 'thinking')];
  b.thinking('m1', 0, 'Let me think');
  const call = [delta(b, 'm1', 1, '{"command":', 'tool_use'), delta(b, 'm1', 1, '"ls"}', 'tool_use')];
  b.toolUse('t1', 'Bash', { command: 'ls' }, 'm1', 1);
  b.result('t1', 'a');
  const text = [delta(b, 'm2', 0, 'Done'), delta(b, 'm2', 0, ', all '), delta(b, 'm2', 0, 'listed.')];
  b.text('m2', 0, 'Done, all listed.');
  b.end(['u1']);
  b.turn('u2');
  const cut = [delta(b, 'm3', 0, 'Half'), delta(b, 'm3', 0, ' an answer')];
  b.end(['u2'], { terminalReason: 'aborted_streaming' });
  b.turn('u3');
  const open = [delta(b, 'm4', 0, 'Still'), delta(b, 'm4', 0, ' going')];
  return { events: b.events, completed: [thinking, call, text], kept: [...cut, ...open] };
}

describe('the pager’s held history', () => {
  it('lets a completed block’s deltas go but its first, and keeps every delta of a block that did not complete', async () => {
    const { events, completed, kept } = stream();
    const held = await heldAfterAPage(events.slice(0, 2), [events.slice(2, 9), events.slice(9)]);
    const ids = new Set(held.map((event) => event.id));
    for (const deltas of completed) {
      expect(ids.has(deltas[0]!.id)).toBe(true);
      for (const later of deltas.slice(1)) expect(ids.has(later.id)).toBe(false);
    }
    for (const event of kept) expect(ids.has(event.id)).toBe(true);
    expect(held.filter((event) => event.kind !== 'assistant.block.delta')).toEqual(events.filter((event) => event.kind !== 'assistant.block.delta'));
  });

  it('a rebuild from what it holds derives the rows the whole stream derives', async () => {
    const { events } = stream();
    const held = await heldAfterAPage([], [events]);
    expect(held.length).toBeLessThan(events.length);
    expect(rowsFrom(held)).toEqual(rowsFrom(events));
  });

  it('lets them go from the snapshot it starts from too', async () => {
    const { events, completed } = stream();
    const held = await heldAfterAPage(events, []);
    const ids = new Set(held.map((event) => event.id));
    for (const deltas of completed) for (const later of deltas.slice(1)) expect(ids.has(later.id)).toBe(false);
    expect(rowsFrom(held)).toEqual(rowsFrom(events));
  });

  // The reducer pairs a complete with the delta's block only when both name one type at one identity; deltas of another
  // type there belong to another block, and stay.
  it('keeps deltas whose block type differs from the complete at their identity', async () => {
    const b = builder();
    b.turn('u1');
    const thinking = [delta(b, 'm1', 0, 'a', 'thinking'), delta(b, 'm1', 0, 'b', 'thinking')];
    b.text('m1', 0, 'text');
    const held = await heldAfterAPage([], [b.events]);
    for (const event of thinking) expect(held).toContain(event);
    expect(rowsFrom(held)).toEqual(rowsFrom(b.events));
  });

  it('holds a long stream of completed blocks in about one event a block', async () => {
    const b = builder();
    b.turn('u1');
    for (let n = 0; n < 200; n++) {
      for (let d = 0; d < 50; d++) delta(b, `m${n}`, 0, `${d} `);
      b.text(`m${n}`, 0, 'text');
    }
    const held = await heldAfterAPage([], b.events.map((event) => [event]));
    expect(held).toHaveLength(2 + 200 * 2); // the turn's two, and each block's first delta and complete
    expect(rowsFrom(held)).toEqual(rowsFrom(b.events));
  });
});
