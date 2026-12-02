// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §4 and M3): a pane open on a continued
// session reads the old transcript's events, then the successor's whole backfill, which repeats the old history under
// the same event ids. The repeated history is dropped as seen and only the continuation is added: no reset, no second
// copy, the rows drawn before kept as they were. M0's recorded moves, backfilled by C4's chain follower.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { SessionId } from '@shared/graph/ids';
import { ChainFollower } from '../../../../engine-host/fs/chain-follower';
import { FIXTURE_DIR } from '../../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../../test/support/memory-reader';
import { rowsOf, withAllExpanded } from './derive';
import { applyEvents, createState } from './reduce';

const MOVES = join(FIXTURE_DIR, 'uxwave/bg-move');

function moveOf(set: string): { x: SessionId; y: SessionId; folder: string } {
  const x = (JSON.parse(readFileSync(join(MOVES, set, 'run.json'), 'utf8')) as { old: SessionId }).old;
  const folder = join(MOVES, set, 'config/projects/-scratch-work');
  const names = readdirSync(folder);
  const y = names.map((name) => name.replace(/\.jsonl$/, '')).find((id) => id !== x && names.includes(`${id}.jsonl`))!;
  return { x, y: y as SessionId, folder };
}

// The transcript's backfill while its conversation runs on (no exit supplied: the successor is run).
async function backfill(path: string, sessionId: SessionId): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  const follower = new ChainFollower(new MemoryFileReader(readFileSync(path)), sessionId, null, (e) => e.t === 'events' && events.push(...e.events), { runs: () => true });
  await follower.start();
  follower.stop();
  return events;
}

describe('the transcript across the seam', () => {
  // plain: an idle move then a prompt to the successor; busy-stream: a reply cut off at the move, resumed in the successor
  it.each(['plain', 'busy-stream', 'agent'])('%s: the old transcript’s events, then the successor’s whole backfill, draw each row once, in order, the rows drawn before kept', async (set) => {
    const { x, y, folder } = moveOf(set);
    const old = await backfill(join(folder, `${x}.jsonl`), x);
    const next = await backfill(join(folder, `${y}.jsonl`), y);
    const before = applyEvents(createState(x, null), old);
    const rowsBefore = rowsOf(withAllExpanded(before));
    const turnsBefore = [...before.order];
    const settledBefore = turnsBefore.slice(0, -1).map((id) => before.turns.get(id));
    const after = applyEvents(before, next);
    const rowsAfter = rowsOf(withAllExpanded(after));
    const ids = rowsAfter.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length); // nothing drawn twice
    expect(after.order.slice(0, turnsBefore.length)).toEqual(turnsBefore); // no reset: the turns go on, in order
    // every row drawn before is drawn after, in the same order, and the continuation comes after the last of them
    const drawn = rowsBefore.map((row) => row.id);
    expect(ids.filter((id) => drawn.includes(id))).toEqual(drawn);
    expect(ids.length).toBeGreaterThan(drawn.length);
    // every turn closed before the move is the same object: the history was not read again into the model
    turnsBefore.slice(0, -1).forEach((id, i) => expect(after.turns.get(id)).toBe(settledBefore[i]));
  });
});
