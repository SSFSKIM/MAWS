// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §4 and M3): a pane open on a continued
// session reads the old transcript's events, then the successor's whole backfill, which repeats the old history under
// the same event ids. The repeated history is dropped as seen and only the continuation is added: no reset, no second
// copy, the rows drawn before kept as they were. M0's recorded moves, backfilled by C4's chain follower.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { ChainFollower } from '../../../../engine-host/fs/chain-follower';
import { conversationRows, recordedMove } from '../../../../../test/support/bg-move';
import { MemoryFileReader } from '../../../../../test/support/memory-reader';
import { rowsOf } from './derive';
import { applyEvents, createState } from './reduce';
import type { Row } from './rows';

// The transcript's backfill while its conversation runs on (no exit supplied: the successor is run).
async function backfill(path: string, sessionId: SessionId): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  const follower = new ChainFollower(new MemoryFileReader(readFileSync(path)), sessionId, null, (e) => e.t === 'events' && events.push(...e.events), { runs: () => true });
  await follower.start();
  follower.stop();
  return events;
}

const messageOf = (row: Row): string | null => (row.kind === 'user' || row.kind === 'assistant_text' ? row.messageUuid : null);

describe('the transcript across the seam', () => {
  // plain: an idle move; busy-stream: a reply cut off at the move, resumed in the successor; agent: a background agent
  // running at the move, whose end opens the successor's first turn. Each then has the person's prompt to the successor
  // and its reply.
  it.each(['plain', 'busy-stream', 'agent'])('%s: the successor’s backfill after the old transcript’s events draws each row once, the rows before the move the same objects, its prompt and reply last', async (set) => {
    const { x, y, transcript } = recordedMove(set);
    const copied = new Set(conversationRows(transcript(x)).map((record) => record.uuid));
    const own = conversationRows(transcript(y)).filter((record) => !copied.has(record.uuid));
    const promptAt = own.findLastIndex((record) => record.type === 'user' && typeof record.message?.content === 'string' && !record.message.content.startsWith('<'));
    const prompt = own[promptAt]!.uuid;
    const reply = own.slice(promptAt).find((record) => record.type === 'assistant')!.uuid;

    const before = applyEvents(createState(x, null), await backfill(transcript(x), x));
    const rowsBefore = rowsOf(before); // the disclosure state stays as created, before and after
    const after = applyEvents(before, await backfill(transcript(y), y));
    expect(after.ui).toBe(before.ui);
    const rowsAfter = rowsOf(after);

    const ids = rowsAfter.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length); // nothing drawn twice
    expect(after.order.slice(0, before.order.length)).toEqual(before.order); // no reset: the turns go on, in order
    // every row of a turn that ended before the move is the very row drawn before, at its place
    const open = before.order.at(-1)!;
    const settled = rowsBefore.findIndex((row) => row.turnId === open);
    expect(settled).toBeGreaterThan(0);
    rowsBefore.slice(0, settled).forEach((row, i) => expect(rowsAfter[i]).toBe(row));
    // every row drawn before is drawn after, in the same order
    const drawn = new Set(rowsBefore.map((row) => row.id));
    expect(ids.filter((id) => drawn.has(id))).toEqual(rowsBefore.map((row) => row.id));
    // the successor's prompt and its reply come after every row drawn before, in one turn of their own, nothing between
    // them but that turn's rows, and nothing after them that is not that turn's
    const promptRow = rowsAfter.findIndex((row) => row.kind === 'user' && messageOf(row) === prompt);
    const replyRow = rowsAfter.findIndex((row) => row.kind === 'assistant_text' && messageOf(row) === reply);
    const lastDrawn = Math.max(...rowsAfter.flatMap((row, i) => (drawn.has(row.id) ? [i] : [])));
    expect(promptRow).toBeGreaterThan(lastDrawn);
    expect(replyRow).toBeGreaterThan(promptRow);
    const turn = rowsAfter[promptRow]!.turnId;
    expect(before.order).not.toContain(turn);
    expect(rowsAfter.slice(promptRow).every((row) => row.turnId === turn)).toBe(true);
  });
});
