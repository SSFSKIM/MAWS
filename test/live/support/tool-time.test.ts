// P4-A2 (X34): the tool-time guard's reader over a launch's rotations (the `in` echo of an answer never read as one, a
// withdrawn call kept apart), and its bounds over synthetic journals: a median over half the bound, a store call and a
// render call each over its own.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { JournalRow } from '@shared/wire/journal';
import { expectToolTime, guardToolTime, readToolCalls, readToolSpans, RENDER_TOOL_TIME_BOUND_MS } from './tool-time';

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

const T0 = Date.parse('2026-10-19T10:00:00.000Z');
const at = (ms: number) => new Date(T0 + ms).toISOString();
// A synthetic launch: each call `[name, startMs, ms | null]` journaled as the engine's `tools/call` in and MAWS's answer
// out (none for null), with the recording's `in` echo of the answer after it and a `tools/list` before them.
function launch(calls: [name: string, start: number, ms: number | null][]): JournalRow[] {
  const rows: JournalRow[] = [];
  const push = (direction: JournalRow['direction'], ms: number, frame: unknown) => rows.push({ seq: rows.length + 1, direction, at: at(ms), frame });
  const answer = (requestId: string) => ({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { mcp_response: { jsonrpc: '2.0', id: 0, result: { content: [] } } } } });
  push('in', 0, { type: 'control_request', request_id: 'r-list', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 0, method: 'tools/list' } } });
  push('out', 0, answer('r-list'));
  const events = calls.flatMap(([name, start, ms], i) => {
    const call = { type: 'control_request', request_id: `r${i}`, request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name, arguments: {}, _meta: { 'claudecode/toolUseId': `toolu_${i}` } } } } };
    return [{ ms: start, order: 0, direction: 'in' as const, frame: call }, ...(ms === null ? [] : [{ ms: start + ms, order: 1, direction: 'out' as const, frame: answer(`r${i}`) }, { ms: start + ms, order: 2, direction: 'in' as const, frame: answer(`r${i}`) }])];
  });
  for (const event of events.sort((a, b) => a.ms - b.ms || a.order - b.order)) push(event.direction, event.ms, event.frame);
  return rows;
}

describe('readToolSpans', () => {
  it('reads a launch’s base file with its rotations, keeping a call answered after the rotation and the unanswered one apart', () => {
    dir = mkdtempSync(join(tmpdir(), 'maws-tool-time-'));
    const rows = launch([['artifact_edit', 1_000, 90], ['artifact_read', 2_000, null]]);
    const write = (file: string, part: JournalRow[]) => writeFileSync(join(dir!, file), part.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const cut = rows.findIndex((r) => r.direction === 'out' && r.seq > 3); // the edit's answer opens the rotation
    write('abcd1234.jsonl', rows.slice(0, cut));
    write('abcd1234.1.jsonl', rows.slice(cut));
    write('other999.jsonl', rows); // another launch's file
    const calls = readToolCalls(join(dir, 'abcd1234.jsonl'));
    expect(calls).toEqual(readToolCalls(rows));
    expect(calls.spans).toEqual([{ toolUseId: 'toolu_0', name: 'artifact_edit', requestSeq: 3, responseSeq: 4, startedAt: at(1_000), answeredAt: at(1_090), ms: 90 }]);
    expect(calls.unanswered).toEqual([{ toolUseId: 'toolu_1', name: 'artifact_read', requestSeq: 6, startedAt: at(2_000) }]);
    expect(readToolSpans(join(dir, 'abcd1234.jsonl'))).toEqual(calls.spans);
  });
});

describe('expectToolTime', () => {
  it('fails a median over half the bound though no call is over it', () => {
    const spans = readToolSpans(launch([['artifact_publish', 0, 600], ['artifact_read', 1_000, 100], ['artifact_publish', 2_000, 700], ['artifact_read', 3_000, 520]]));
    expect(() => expectToolTime(spans)).toThrow(/^MAWS's tool time is over the X34 bound \(test\/live\/support\/tool-time\.ts\):\n {2}the median of the 4 calls is 560 ms, over 500 ms$/);
    expect(() => expectToolTime(spans.slice(1, 2))).not.toThrow(); // the median of the one read alone, 100 ms
  });
});

describe('guardToolTime', () => {
  it('fails a render call over its own bound and a store call over the store bound in one error', () => {
    const rows = launch([['artifact_export', 0, RENDER_TOOL_TIME_BOUND_MS + 1], ['artifact_dataset', 10_000, 1_500], ['artifact_read', 20_000, 10], ['artifact_list', 21_000, 1]]);
    expect(() => guardToolTime(rows)).toThrow(/ {2}artifact_dataset toolu_1 took 1,500 ms, over the 1,000 ms bound\n {2}artifact_export toolu_0 took 3,501 ms, over the 3,500 ms bound$/);
  });
});
