import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SessionEventSchema } from '@shared/graph/events';
import type { AppSessionId, SessionId, TaskId } from '@shared/graph/ids';
import { readTolerant } from '@shared/ipc/tolerant';
import { parseJournalRow, type JournalRow } from '@shared/wire/journal';
import { parseTranscriptRecord } from '@shared/wire/transcript';
import { loadJournal, loadSyntheticJournal } from '../../test/support/fixtures';
import { applyTaskEvents, emptyGraph } from '../renderer/src/tools/agents/model/task-graph';
import { rowsOf, withAllExpanded } from '../renderer/src/transcript/model/derive';
import { applyEvents, createState } from '../renderer/src/transcript/model/reduce';
import { createBackfillContext, recordToEvents } from './fs/backfill';
import { Normalizer } from './normalizer';

const normalizer = () => new Normalizer({ appSessionId: 'fidelity' as AppSessionId, launchId: 'fixture', sessionId: null });

describe('recorded normalizer fidelity regressions', () => {
  it('plan-outcomes seq 120 never counts a skipped safeguard as reviewed', () => {
    const n = normalizer();
    const events = loadJournal('pass3', 'plan-outcomes').flatMap((row) => n.push(row));
    for (const e of events) SessionEventSchema.parse(e);
    expect(events.find((e) => e.seq === 120 && e.kind === 'tool.safeguard')).toMatchObject({ verdict: 'skipped' });
    const state = applyEvents(createState(null, null), events);
    const rows = rowsOf(withAllExpanded(state));
    const cells = rows.flatMap((row) => row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []);
    expect(cells.find((cell) => cell.toolUseId === 'toolu_01MmVYiQCVuXfxjFDLabEtVL')?.classification.safeguard).toBe('skipped');
    expect(rows.filter((row) => row.kind === 'divider').map((row) => row.summary.safeguard)).toEqual([
      { reviewed: 0, flagged: 0, notEvaluated: 4 },
      { reviewed: 0, flagged: 0, notEvaluated: 2 },
      { reviewed: 0, flagged: 0, notEvaluated: 1 },
    ]);
  });

  it('subagent completion replaces the last progress totals with the final usage', () => {
    const n = normalizer();
    const events = loadJournal('pass1', 'subagent').flatMap((row) => n.push(row));
    const finished = events.find((e) => e.seq === 335 && e.kind === 'subagent.finished');
    expect(finished).toMatchObject({ usage: { totalTokens: 11515, toolUses: 1, durationMs: 2788 } });
    for (const e of events) SessionEventSchema.parse(e);
    const graph = applyTaskEvents(emptyGraph(), events);
    expect(graph.tasks.get('ad286defbc77bc090' as TaskId)?.usage).toEqual({ totalTokens: 11515, toolUses: 1, durationMs: 2788 });
    expect(graph.tasks.get('ae75ba6ce5d866acc' as TaskId)?.usage).toEqual({ totalTokens: 11524, toolUses: 1, durationMs: 2693 });
  });

  it('retains progress usage when a completion has no usage report', () => {
    const n = normalizer();
    const events = loadJournal('pass1', 'subagent').flatMap((row) => {
      const frame = row.frame as Record<string, unknown>;
      return n.push(frame.subtype === 'task_notification' ? { ...row, frame: { ...frame, usage: undefined } } : row);
    });
    const graph = applyTaskEvents(emptyGraph(), events);
    expect(graph.tasks.get('ad286defbc77bc090' as TaskId)?.usage).toEqual({ totalTokens: 10899, toolUses: 1, durationMs: 1436 });
    expect(events.find((e) => e.seq === 335 && e.kind === 'subagent.finished')).not.toHaveProperty('usage');
  });

  // The long-output fixture supplies persistedOutputPath. Remove it to exercise the notice-only route, using the
  // CLI 2.1.283 formatter (cli.pretty.js:316303–316317), including its wrapper and newline-delimited path.
  it.each(['plain', 'wrapped', 'blocks'] as const)('preserves a space-containing spill path from the %s notice in live and disk replay', (shape) => {
    const path = '/Users/owner/Library/Application Support/MAWS/tool-results/toolu_synth_long_2.txt';
    const notice = `Output too large (184KB). Full output saved to: ${path}\n\nPreview (first 2KB):\n[1/1200] compiling src/app.ts`;
    const text = shape === 'plain' ? notice : `<persisted-output>\n${notice}\n</persisted-output>`;
    const content = shape === 'blocks' ? [{ type: 'text', text }] : text;
    const journal = loadSyntheticJournal('long-output');
    const row = journal.find((row) => row.seq === 26)!;
    const frame = row.frame as { uuid: string; timestamp: string; session_id: string; message: { role: string; content: Record<string, unknown>[] } };
    const result = { ...frame.message.content[0], content };
    const noticeFrame = { ...frame, tool_use_result: undefined, message: { ...frame.message, content: [result] } };
    const n = normalizer();
    const events = journal.flatMap((r) => n.push(r === row ? { ...r, frame: noticeFrame } : r));
    expect.soft(events.find((e) => e.kind === 'tool.result' && e.toolUseId === 'toolu_synth_long_2')).toMatchObject({ spillPath: path });
    const record = parseTranscriptRecord({ type: 'user', uuid: frame.uuid, timestamp: frame.timestamp, parentUuid: null, message: noticeFrame.message });
    const disk = recordToEvents(record, createBackfillContext({ sessionId: frame.session_id as SessionId, agent: null }));
    expect(disk.find((e) => e.kind === 'tool.result')).toMatchObject({ spillPath: path });
  });
});

// P5 O7 M8 (m8-1; "What draws Working…"): a remote device reads each event with `readTolerant(SessionEventSchema)` and
// leaves out one that doesn't read. The sitting's VM ran 75944744d against the MacBook's 01d4488cf, and neither the
// normalizer, the event schema nor that reader changed between them (nor since), so the older build's `turn.ended` is
// this one's: every event the normalizer makes from every recorded journal, each `turn.ended` among them, reads.
describe('the remote reader over the recorded journals', () => {
  const FIXTURES = join(__dirname, '../../spikes/protocol-probe/fixtures');
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.jsonl') ? [path] : [];
  });
  // The fixtures that are no probe journal, by name: engine transcripts and subagent sidecars kept beside a probe, the
  // holder's gate fixture and the workflow probe's own launch log. Any other file is a journal, and a row in it that
  // doesn't parse fails with its file and line, so no journal can drop out of the walk unseen.
  const NOT_JOURNALS = [
    'p5/p5-o16-gate.jsonl',
    ...['kill-after-rewind-1s', 'kill-after-rewind-200ms', 'kill-after-rewind', 'plain-release', 'post', 'pre-files', 'pre-release', 'pre', 'same-release'].map((arm) => `p5/p5-o3-rewind-resume-transcripts/p5-o3-rewind-resume-${arm}.jsonl`),
    'pass2/workflow-disk/journal.jsonl',
    'pass3/e7-peer-transcripts/07b1a2b6-2ef6-48ef-93ba-1841c4634739.jsonl',
    'pass3/e7-peer-transcripts/129dfa09-096e-4626-a92d-715896d83e6e.jsonl',
    'pass3/e7-peer-transcripts/db45d92e-e979-4edf-a62a-61f21dc01acb.jsonl',
    'pass3/e7-team-terminal/b4b10738-4b3f-4539-906b-fcb5da9669a5.jsonl',
    'pass3/e7-team-terminal/b4b10738-4b3f-4539-906b-fcb5da9669a5/subagents/agent-ascout-bcbb17e39be8c1bd.jsonl',
    'pass3/nested-agents-sidecars/agent-a38d4aebfaea9f6b1.jsonl',
    'pass3/nested-agents-sidecars/agent-a425e926e506edeb1.jsonl',
    'pass3/w7-collision-disk/transcript.jsonl',
    'subagent-sidecars/agent-ad286defbc77bc090.jsonl',
    'subagent-sidecars/agent-ae75ba6ce5d866acc.jsonl',
    // The UX wave's probes (2026-11-12): U3's engine transcripts kept beside their journals, and U5 P2's renderer
    // measurements.
    ...readdirSync(join(FIXTURES, 'uxwave')).filter((name) => name.endsWith('.transcript.jsonl')).map((name) => `uxwave/${name}`),
    'uxwave/u5-p2-diffview.jsonl',
    // The continued session's M0 (2026-12-01): each set is an engine config folder as recorded (transcripts, agent
    // sidecars, the background host's job timelines), with no probe journal in it.
    ...files(join(FIXTURES, 'uxwave/bg-move')).map((path) => path.slice(FIXTURES.length + 1)),
    // A `.jsonl` under a fixtures folder named `…-subagents/` is an agent's transcript kept beside its session's, not a journal.
    ...files(FIXTURES).map((path) => path.slice(FIXTURES.length + 1)).filter((name) => name.split('/').slice(0, -1).some((dir) => dir.endsWith('-subagents'))),
  ];
  const named = (file: string) => file.slice(FIXTURES.length + 1);
  const journal = (file: string): JournalRow[] =>
    readFileSync(file, 'utf8').split('\n').flatMap((line, i) => {
      if (line.length === 0) return [];
      try {
        return [parseJournalRow(JSON.parse(line))];
      } catch (error) {
        throw new Error(`${named(file)}:${i + 1}: ${(error as Error).message.slice(0, 200)}`, { cause: error });
      }
    });

  it('reads every event the normalizer makes from them, each turn’s end included', () => {
    const all = files(FIXTURES).map(named);
    expect(NOT_JOURNALS.filter((name) => !all.includes(name))).toEqual([]); // each named exception still exists
    const unread: string[] = [];
    let ends = 0;
    for (const file of files(FIXTURES).filter((path) => !NOT_JOURNALS.includes(named(path)))) {
      const rows = journal(file);
      const n = normalizer();
      for (const event of rows.flatMap((row) => n.push(row))) {
        if (event.kind === 'turn.ended') ends++;
        const read = readTolerant(SessionEventSchema, JSON.parse(JSON.stringify(event)));
        if (!read.ok) unread.push(`${named(file)} seq ${event.seq} ${event.kind}`);
      }
    }
    expect(ends).toBeGreaterThan(300);
    expect(unread).toEqual([]);
    // The case walks every recorded journal, so its time grows with the fixture set (each engine probe adds journals):
    // it ran longer than the 5 s default under load once the set grew beyond about 800 files. Its own bound, so the file's other
    // cases keep the default and a real hang there still fails fast.
  }, 60_000);
});
