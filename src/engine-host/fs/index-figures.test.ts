// The transcript index's counted figures (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, U-1 and U-4, M1a):
// the index's own report (B-16) over the scene's generator (test/support/load-transcript.ts) at a size a unit pool runs,
// and over every recorded transcript under test/fixtures/transcripts/. Counted, not timed: bytes, rows and events.
// MAWS_INDEX_FIGURES=1 reads them at 8 MiB and over the fixtures and prints them (names and sizes only, B-17); without
// it the suite checks, over 1 MiB of the generator, what they must satisfy.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { loadTranscriptLines } from '../../../test/support/load-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { parseLine } from './chain-follower';
import { Follow } from './follow';
import { workflowProgressEvent } from './workflows';
import type { WorkflowSnapshot } from '@shared/wire/store';
import { FormCodec, encode } from './index-form';
import type { IndexReport } from './transcript-index';

const PRINT = process.env.MAWS_INDEX_FIGURES === '1';
const SESSION = 'bdb23713-2f6c-40f3-8b18-b41a667a64e3' as SessionId;
const GENERATED_BYTES = 8 * 1024 * 1024; // the reading
const GUARD_BYTES = 1024 * 1024; // the checks every unit run makes

interface Figures {
  name: string;
  bytes: number;
  report: IndexReport;
  compacted: IndexReport; // after `compact()`: the growth slack of the occurrences and the rows given back (IX-18, M2b)
  formBytes: number;
  sliceBytes: number;
  mappedIds: number;
  literalByKind: Map<string, number>;
  noRow: NoRow; // U-5: the events with no source row, whose whole event is literal
}

interface NoRow {
  count: number;
  bytes: number; // literal bytes kept by occurrences with no row, encoded alone against no line, in the log's order
  byKind: Map<string, { count: number; bytes: number }>;
}

async function figures(name: string, bytes: Buffer, sessionId: SessionId, byKind = true): Promise<Figures> {
  const follow = new Follow({ appSessionId: 'app-figures' as AppSessionId, sessionId, agent: null, reader: new MemoryFileReader(bytes), emit: () => true, index: { measureSlices: true }, shadow: 'throw', quiet: true }); // a follow that keeps its log beside the index (the shadow's, M4), for the kinds' reading; quiet, so no first window is placed (and sized) before the figures are read
  await follow.started;
  const index = follow.transcriptIndex!;
  const report = follow.indexReport()!;
  index.compact();
  (follow as unknown as { follower: { compact(): void } }).follower.compact(); // the rows' columns too, as a follow going dormant gives them back (M2b)
  const compacted = follow.indexReport()!;
  const stats = index.formStats();
  // Where the kept bytes come from, by event kind: each event encoded again against its row's line, alone
  const lines = new Map<string, Buffer>();
  for (const line of bytes.toString('utf8').split('\n')) {
    const record = parseLine(Buffer.from(line));
    if (typeof record?.uuid === 'string' && !lines.has(record.uuid)) lines.set(record.uuid, Buffer.from(line));
  }
  const codec = new FormCodec();
  const literalByKind = new Map<string, number>();
  const noRow: NoRow = { count: 0, bytes: 0, byKind: new Map() };
  if (byKind) follow.log.forEach((event, p) => {
    const source = index.sourceOf(p);
    const line = source === null ? undefined : lines.get(source);
    const kept = encode(codec, event, line === undefined ? null : parseLine(line)).stats.literal;
    literalByKind.set(event.kind, (literalByKind.get(event.kind) ?? 0) + kept);
    if (source === null) { // U-5: no row, so nothing to read the event against
      const kind = noRow.byKind.get(event.kind) ?? { count: 0, bytes: 0 };
      noRow.byKind.set(event.kind, { count: kind.count + 1, bytes: kind.bytes + kept });
      noRow.count += 1;
      noRow.bytes += kept;
    }
  });
  expect(report.occurrences).toBe(follow.log.length);
  follow.stop();
  return { name, bytes: bytes.length, report, compacted, formBytes: stats.formBytes, sliceBytes: stats.sliceBytes, mappedIds: stats.mappedIds, literalByKind, noRow };
}

const total = (report: IndexReport): number => Object.values(report.bytes).reduce((sum, term) => sum + term, 0);
const per = (bytes: number, count: number): string => (count === 0 ? '-' : (bytes / count).toFixed(1));
const pct = (part: number, whole: number): string => (whole === 0 ? '-' : `${((100 * part) / whole).toFixed(1)}%`);

function print(rows: Figures[]): void {
  const lines = ['name | file B | R | E | r B/row (compacted) | e B/event (compacted) | literal B/event | dictionaries B | resolver B | index B | index/file | literal share | slices of literal | mapped ids'];
  for (const f of rows) {
    const { report } = f;
    lines.push([
      f.name, f.bytes, report.rows, report.occurrences, `${per(report.bytes.rows, report.rows)} (${per(f.compacted.bytes.rows, report.rows)})`, `${per(report.bytes.occurrences, report.occurrences)} (${per(f.compacted.bytes.occurrences, report.occurrences)})`,
      per(report.bytes.literal, report.occurrences), report.bytes.dictionaries, report.bytes.resolver, total(report), pct(total(report), f.bytes),
      pct(report.bytes.literal, total(report)), pct(f.sliceBytes, report.bytes.literal), f.mappedIds,
    ].join(' | '));
  }
  const recorded = rows.slice(1);
  const sum = (pick: (f: Figures) => number) => recorded.reduce((n, f) => n + pick(f), 0);
  lines.push(`recorded transcripts together | literal ${sum((f) => f.report.bytes.literal)} B of ${sum((f) => total(f.report))} B (${pct(sum((f) => f.report.bytes.literal), sum((f) => total(f.report)))}) | slices ${sum((f) => f.sliceBytes)} B (${pct(sum((f) => f.sliceBytes), sum((f) => f.report.bytes.literal))} of literal)`);
  const kinds = new Map<string, number>();
  for (const f of rows) for (const [kind, kept] of f.literalByKind) kinds.set(kind, (kinds.get(kind) ?? 0) + kept);
  const kept = [...kinds.values()].reduce((sum, n) => sum + n, 0);
  lines.push('', 'kept bytes by event kind, over all rows above:', ...[...kinds].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([kind, n]) => `${kind} | ${n} | ${pct(n, kept)}`));
  lines.push('', 'U-5, events with no row: name | no-row events | no-row literal B | share of index total | all literal B (report) | sum of kept by kind (cross-check)');
  for (const f of rows) lines.push([f.name, f.noRow.count, f.noRow.bytes, pct(f.noRow.bytes, total(f.report)), f.report.bytes.literal, [...f.literalByKind.values()].reduce((n, v) => n + v, 0)].join(' | '));
  const noRowAll = rows.reduce((n, f) => n + f.noRow.bytes, 0);
  const totalAll = rows.reduce((n, f) => n + total(f.report), 0);
  const recordedNoRow = recorded.reduce((n, f) => n + f.noRow.bytes, 0);
  const recordedTotal = recorded.reduce((n, f) => n + total(f.report), 0);
  lines.push(`no-row literal over all rows above: ${noRowAll} B of ${totalAll} B (${pct(noRowAll, totalAll)}); over the recorded transcripts alone: ${recordedNoRow} B of ${recordedTotal} B (${pct(recordedNoRow, recordedTotal)})`);
  const noRowKinds = new Map<string, { count: number; bytes: number }>();
  for (const f of rows) for (const [kind, v] of f.noRow.byKind) { const k = noRowKinds.get(kind) ?? { count: 0, bytes: 0 }; noRowKinds.set(kind, { count: k.count + v.count, bytes: k.bytes + v.bytes }); }
  lines.push('no-row literal by event kind, over all rows above (kind | events | bytes | share of no-row literal | share of index totals):', ...[...noRowKinds].sort((a, b) => b[1].bytes - a[1].bytes).map(([kind, v]) => `${kind} | ${v.count} | ${v.bytes} | ${pct(v.bytes, noRowAll)} | ${pct(v.bytes, totalAll)}`));
  process.stdout.write(`${lines.join('\n')}\n`);
}

describe('the index\'s counted figures (U-1, U-4)', () => {
  it('over a small run of the scene\'s generator, the forms keep little and the index is a small part of the file', async () => {
    const generated = loadTranscriptLines({ sessionId: SESSION, cwd: '/work/load', bytes: GUARD_BYTES });
    const scene = await figures('generator (1 MiB)', Buffer.from(`${generated.lines.join('\n')}\n`), SESSION, false);
    // The form leaves the payload to the line, so what it keeps is a small share of the index; and the index stays under
    // half the file, the log being about its size or more (K-15). Compacted, an occurrence costs at most 60 B besides its
    // literal (IX-18's aim is about 45), and a row, held in columns (M2b, IX-19), at most 100 B (§8 plans about 64, 84 measured; an
    // object a row was 528)
    expect(scene.report.bytes.literal).toBeLessThan(total(scene.report) / 10);
    expect(total(scene.report)).toBeLessThan(scene.bytes / 2);
    expect(scene.compacted.bytes.occurrences / scene.compacted.occurrences).toBeLessThan(60);
    expect(scene.compacted.bytes.rows / scene.compacted.rows).toBeLessThan(100);
  });

  it.runIf(PRINT)('reads them over 8 MiB of the generator and every recorded transcript', async () => {
    const generated = loadTranscriptLines({ sessionId: SESSION, cwd: '/work/load', bytes: GENERATED_BYTES });
    const rows: Figures[] = [await figures(`generator (${GENERATED_BYTES >> 20} MiB)`, Buffer.from(`${generated.lines.join('\n')}\n`), SESSION)];
    for (const name of readdirSync(TRANSCRIPT_FIXTURE_DIR).filter((file) => file.endsWith('.jsonl')).sort()) {
      const bytes = readFileSync(join(TRANSCRIPT_FIXTURE_DIR, name));
      const session = /"sessionId":"([^"]+)"/.exec(bytes.toString('utf8'))?.[1] ?? SESSION;
      rows.push(await figures(name, bytes, session as SessionId));
    }
    print(rows);
  }, 60_000);

  // U-5's workflow reading: the service's own `workflow.progress` events, delivered through `Follow.deliver` as `syncWorkflows`
  // does (one per change of a run, the whole snapshot each time, `@n` for the n-th delivery of an id)
  it.runIf(PRINT)('reads the no-row bytes of workflow progress: the recorded run, and a run of many agents', async () => {
    const probe = join(process.cwd(), 'spikes/protocol-probe/fixtures/pass2');
    const disk = JSON.parse(readFileSync(join(probe, 'workflow-disk/wf_7cacbb2d-902.json'), 'utf8')) as WorkflowSnapshot;
    // The recorded run's progress, as the wire carried it at each step (pass2/workflow.jsonl: three `task_progress` frames
    // with `workflow_progress`); the disk snapshot is the last of them, completed
    const steps = readFileSync(join(probe, 'workflow.jsonl'), 'utf8').split('\n').filter((line) => line !== '').flatMap((line) => {
      const progress = (JSON.parse(line) as { frame?: { workflow_progress?: unknown[] } }).frame?.workflow_progress;
      return progress === undefined ? [] : [progress];
    });
    const recorded = steps.map((workflowProgress, i): WorkflowSnapshot => ({ ...disk, workflowProgress, status: i === steps.length - 1 ? 'completed' : 'running' }));
    const agentEntry = (disk.workflowProgress as { type: string }[]).filter((entry) => entry.type === 'workflow_agent');
    const agentBytes = agentEntry.map((entry) => JSON.stringify(entry).length);
    // A run of `agents` agents and `changes` changes: each change moves one agent on (start, then a token count, then done), as the recorded entries do
    const synthetic = (agents: number, changes: number): WorkflowSnapshot[] => {
      const template = agentEntry[0] as Record<string, unknown>;
      const entries = Array.from({ length: agents }, (_, i) => ({ ...template, index: i + 1, label: `agent-${i + 1}`, agentId: `a${String(i).padStart(16, '0')}`, state: 'start' as string, tokens: 0, durationMs: 0, lastProgressAt: 0, resultPreview: undefined as string | undefined }));
      const out: WorkflowSnapshot[] = [];
      for (let c = 0; c < changes; c += 1) {
        const entry = entries[c % agents]!;
        const stage = Math.floor(c / agents);
        entry.tokens = (stage + 1) * 1000 + c;
        entry.durationMs = (stage + 1) * 1200 + c;
        entry.lastProgressAt = 1790589568321 + c * 997;
        if (c >= changes - agents) { entry.state = 'done'; entry.resultPreview = `result of agent ${entry.index}`; }
        out.push({ ...disk, status: c === changes - 1 ? 'completed' : 'running', workflowProgress: [{ type: 'workflow_phase', index: 1, title: 'Echo' }, ...entries.map((e) => ({ ...e }))] });
      }
      return out;
    };
    const base = async (name: string): Promise<{ follow: Follow; bytes: Buffer; session: SessionId }> => {
      const bytes = name === '' ? Buffer.alloc(0) : readFileSync(join(TRANSCRIPT_FIXTURE_DIR, name));
      const session = (name === '' ? SESSION : /"sessionId":"([^"]+)"/.exec(bytes.toString('utf8'))?.[1] ?? SESSION) as SessionId;
      const follow = new Follow({ appSessionId: 'app-workflow' as AppSessionId, sessionId: session, agent: null, reader: new MemoryFileReader(bytes), emit: () => true, index: { measureSlices: true }, shadow: 'throw', quiet: true });
      await follow.started;
      return { follow, bytes, session };
    };
    const lines: string[] = [];
    const run = async (label: string, name: string, snapshots: WorkflowSnapshot[]): Promise<void> => {
      const { follow, bytes, session } = await base(name);
      const index = follow.transcriptIndex!;
      const before = follow.indexReport()!;
      const literalBefore = index.formStats().literal;
      const seen = new Map<string, number>();
      let eventBytes = 0;
      const perSnapshot: string[] = [];
      for (const snapshot of snapshots) {
        const id = `workflow:${snapshot.runId}:${JSON.stringify(snapshot.workflowProgress)}`; // a stand-in for the digest: the same progress, the same id
        const occurrence = (seen.get(id) ?? 0) + 1;
        seen.set(id, occurrence);
        const event = workflowProgressEvent(session, snapshot, occurrence);
        const literalA = index.formStats().literal;
        const totalA = total(follow.indexReport()!);
        follow.deliver([event]);
        eventBytes += JSON.stringify(event).length;
        perSnapshot.push(`${JSON.stringify(event).length} json / ${index.formStats().literal - literalA} literal / ${total(follow.indexReport()!) - totalA} index`);
      }
      const after = follow.indexReport()!;
      index.compact();
      const compacted = follow.indexReport()!;
      const literal = index.formStats().literal - literalBefore;
      lines.push(`${label} | base ${name === '' ? 'empty' : name} (${bytes.length} B file, index ${total(before)} B) | ${snapshots.length} snapshots | json ${eventBytes} B | literal ${literal} B (${per(literal, snapshots.length)} per snapshot) | index grew ${total(after) - total(before)} B (compacted ${total(compacted) - total(before)}) | share of index after ${pct(literal, total(after))}`);
      if (snapshots.length <= 5) lines.push(`  per snapshot (json / literal / index growth): ${perSnapshot.join('; ')}`);
      follow.stop();
    };
    lines.push(`recorded run: ${recorded.length} snapshots; agent entries ${agentBytes.join(', ')} B of JSON each; snapshot file ${JSON.stringify(disk).length} B`);
    await run('recorded run alone', '', recorded);
    await run('recorded run on a fixture', 'w1-steer-next-disk.jsonl', recorded);
    await run('recorded run on a fixture', 'subagent-parent.jsonl', recorded);
    for (const [agents, changes] of [[2, 6], [5, 50], [20, 20], [20, 100], [20, 200], [20, 400], [40, 200]] as const) await run(`synthetic ${agents} agents`, '', synthetic(agents, changes));
    // the same 20-agent 200-change run delivered into 8 MiB of the generator
    const generated = loadTranscriptLines({ sessionId: SESSION, cwd: '/work/load', bytes: GENERATED_BYTES });
    {
      const bytes = Buffer.from(`${generated.lines.join('\n')}\n`);
      const follow = new Follow({ appSessionId: 'app-workflow' as AppSessionId, sessionId: SESSION, agent: null, reader: new MemoryFileReader(bytes), emit: () => true, index: { measureSlices: true }, shadow: 'throw', quiet: true });
      await follow.started;
      const index = follow.transcriptIndex!;
      const before = total(follow.indexReport()!);
      const literalBefore = index.formStats().literal;
      const snapshots = synthetic(20, 200);
      snapshots.forEach((snapshot, i) => follow.deliver([workflowProgressEvent(SESSION, snapshot, 1 + 0 * i)]));
      const after = total(follow.indexReport()!);
      lines.push(`synthetic 20 agents, 200 changes into the generator (8 MiB): index ${before} B -> ${after} B, +${after - before} B (${pct(after - before, after)} of the index after), literal +${index.formStats().literal - literalBefore} B`);
      follow.stop();
    }
    process.stdout.write(`${lines.join('\n')}\n`);
  }, 120_000);
});
