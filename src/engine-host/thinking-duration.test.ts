// X1's recorded duration of a finished thinking block (UX wave U2, X1's amendment; the U2a execution document, M1 and
// decision 1): the engine writes one number per thought, `thinking_duration_ms` on the `assistant` frame that holds the
// block and `thinkingDurationMs` on the transcript row; both producers carry it on that block's
// `assistant.block.complete`, from a number that is a duration, and only when the frame or the row holds exactly one
// thinking block. Recorded sessions first, then constructed frames and rows (invented content).
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { JournalRow } from '@shared/wire/journal';
import { parseTranscriptRecord } from '@shared/wire/transcript';
import { loadUxwaveJournal, loadUxwaveTranscript } from '../../test/support/fixtures';
import { createBackfillContext, recordToEvents } from './fs/backfill';
import { Normalizer } from './normalizer';

type Complete = Extract<SessionEvent, { kind: 'assistant.block.complete' }>;
const SESSION = 'sess-1' as SessionId;
const AT = '2026-11-13T10:00:00.000Z';

const live = (rows: JournalRow[]): SessionEvent[] => {
  const normalizer = new Normalizer({ appSessionId: 'app-1' as AppSessionId, launchId: 'LAUNCH01', sessionId: null });
  return rows.flatMap((row) => normalizer.push(row));
};
const fromRecords = (records: unknown[]): SessionEvent[] => {
  const ctx = createBackfillContext({ sessionId: SESSION, agent: null });
  return records.flatMap((record) => recordToEvents(parseTranscriptRecord(record), ctx));
};
const thoughts = (events: SessionEvent[]): Complete[] =>
  events.filter((e): e is Complete => e.kind === 'assistant.block.complete' && e.block.type === 'thinking' && e.parentToolUseId === null);
const recorded = (events: SessionEvent[]) => thoughts(events).map((e) => e.thinkingDurationMs);

describe('the recorded duration, from recorded sessions', () => {
  it('u3-cron-r1: the thought before the run of two carries 10,192 ms from the wire journal and from the transcript file', () => {
    expect(recorded(live(loadUxwaveJournal('u3-cron-r1')))).toEqual([10_192]);
    expect(recorded(fromRecords(loadUxwaveTranscript('u3-cron-r1')))).toEqual([10_192]);
  });
});

// One `assistant` frame of a session MAWS runs, and the transcript row the engine writes for it.
const frame = (content: unknown[], extra: Record<string, unknown> = {}) => ({
  seq: 1, direction: 'in' as const, at: AT,
  frame: { type: 'assistant', uuid: 'a-1', session_id: 'sess-1', parent_tool_use_id: null, message: { id: 'msg_1', role: 'assistant', model: 'claude-test', content, stop_reason: null, usage: {} }, ...extra },
});
const row = (content: unknown[], extra: Record<string, unknown> = {}) => ({
  type: 'assistant', uuid: 'a-1', parentUuid: null, timestamp: AT, sessionId: 'sess-1', message: { id: 'msg_1', role: 'assistant', model: 'claude-test', content }, ...extra,
});
const THOUGHT = { type: 'thinking', thinking: 'Checking which of the two layouts the tests expect.', signature: 'sig' };
const OTHER_THOUGHT = { type: 'thinking', thinking: 'And whether the fixture is still current.', signature: 'sig' };

describe('the recorded duration, by producer', () => {
  const both = (content: unknown[], wire: Record<string, unknown>, file: Record<string, unknown>) =>
    [live([frame(content, wire)]), fromRecords([row(content, file)])] as const;

  it('sets none with two thinking blocks in the frame or the row: one number for two would be a guess', () => {
    for (const events of both([THOUGHT, OTHER_THOUGHT], { thinking_duration_ms: 12_400 }, { thinkingDurationMs: 12_400 })) {
      expect(thoughts(events)).toHaveLength(2);
      expect(thoughts(events).some((e) => 'thinkingDurationMs' in e)).toBe(false);
    }
  });
});
