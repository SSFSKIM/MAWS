// The live specs' journal readers over `status.journalPath`: a session's rows, its main lane's results and what its
// process cost.
import { readFileSync } from 'node:fs';
import type { JournalRow } from '@shared/wire/journal';

export function journal(path: string): JournalRow[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as JournalRow);
}

type Frame = Record<string, unknown> & { type?: string; subtype?: string; message?: { content?: unknown }; request?: { subtype?: string } };
const framesOf = (rows: JournalRow[], direction: 'in' | 'out') => rows.filter((r) => r.direction === direction).map((r) => ({ seq: r.seq, frame: r.frame as Frame }));
export const mainResults = (rows: JournalRow[]) => framesOf(rows, 'in').filter((f) => f.frame.type === 'result' && (f.frame.parent_tool_use_id ?? null) === null);

// What a journal's process cost: the engine's cumulative `total_cost_usd`, its largest main-lane figure.
export function processCost(rows: JournalRow[]): number {
  return Math.max(0, ...mainResults(rows).map((r) => (typeof r.frame.total_cost_usd === 'number' ? r.frame.total_cost_usd : 0)));
}
