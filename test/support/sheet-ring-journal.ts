// The question sheet's C5, M5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §Y): the wire sitting's
// recordings of the real engine and sminos (spikes/protocol-probe/fixtures/qsheet/qsheet-c5-m1-*) as MAWS's own journal
// holds them, derived, never edited. The sitting's scenario wrote each ring itself; MAWS journals a ring's uuid in a
// `sheet_ring` meta row just before the ring's `out` row (§V, the steer's preface), so that row is put before each `out`
// row of the ring's text, and the rows are numbered again in order. The scenario's own meta rows stay: the normaliser
// maps none of them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHEET_RING } from '@shared/maws/sheet-ring';
import { parseJournalRow, type JournalRow } from '@shared/wire/journal';
import { FIXTURE_DIR } from './fixtures';

export interface RingJournal {
  rows: JournalRow[];
  /** The rings' uuids, in the order written. */
  rings: string[];
}

export function ringJournal(cell: string): RingJournal {
  const raw = readFileSync(join(FIXTURE_DIR, 'qsheet', `qsheet-c5-m1-${cell}.jsonl`), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { seq: number; direction: string; at: string; frame: Record<string, unknown> });
  const rings: string[] = [];
  const rows = raw.flatMap((row) => {
    const message = row.frame.message as { content?: unknown } | undefined;
    if (row.direction !== 'out' || row.frame.type !== 'user' || message?.content !== SHEET_RING) return [row];
    rings.push(row.frame.uuid as string);
    return [{ seq: 0, direction: 'meta', at: row.at, frame: { event: 'sheet_ring', messageUuid: row.frame.uuid } }, row];
  });
  return { rows: rows.map((row, i) => parseJournalRow({ ...row, seq: i + 1 })), rings };
}
