// The transcript index's counted figures (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, U-1 and U-4, M1a):
// the index's own report (B-16) over the scene's generator (test/support/load-transcript.ts) at a size a unit pool runs,
// and over every recorded transcript under test/fixtures/transcripts/. Counted, not timed: bytes, rows and events.
// MAWS_INDEX_FIGURES=1 prints them (names and sizes only, B-17); without it the suite checks what they must satisfy.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { loadTranscriptLines } from '../../../test/support/load-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { parseLine } from './chain-follower';
import { Follow } from './follow';
import { FormCodec, encode } from './index-form';
import type { IndexReport } from './transcript-index';

const PRINT = process.env.MAWS_INDEX_FIGURES === '1';
const SESSION = 'bdb23713-2f6c-40f3-8b18-b41a667a64e3' as SessionId;
const GENERATED_BYTES = 8 * 1024 * 1024;

interface Figures {
  name: string;
  bytes: number;
  report: IndexReport;
  formBytes: number;
  sliceBytes: number;
  mappedIds: number;
  literalByKind: Map<string, number>;
}

async function figures(name: string, bytes: Buffer, sessionId: SessionId): Promise<Figures> {
  const follow = new Follow({ appSessionId: 'app-figures' as AppSessionId, sessionId, agent: null, reader: new MemoryFileReader(bytes), emit: () => true, quiet: true, index: { measureSlices: true } });
  await follow.started;
  const index = follow.transcriptIndex!;
  const report = follow.indexReport()!;
  const stats = index.formStats();
  // Where the kept bytes come from, by event kind: each event encoded again against its row's line, alone
  const lines = new Map<string, Buffer>();
  for (const line of bytes.toString('utf8').split('\n')) {
    const record = parseLine(Buffer.from(line));
    if (typeof record?.uuid === 'string' && !lines.has(record.uuid)) lines.set(record.uuid, Buffer.from(line));
  }
  const codec = new FormCodec();
  const literalByKind = new Map<string, number>();
  follow.log.forEach((event, p) => {
    const source = index.sourceOf(p);
    const line = source === null ? undefined : lines.get(source);
    const kept = encode(codec, event, line === undefined ? null : parseLine(line)).stats.literal;
    literalByKind.set(event.kind, (literalByKind.get(event.kind) ?? 0) + kept);
  });
  expect(report.occurrences).toBe(follow.log.length);
  follow.stop();
  return { name, bytes: bytes.length, report, formBytes: stats.formBytes, sliceBytes: stats.sliceBytes, mappedIds: stats.mappedIds, literalByKind };
}

const total = (report: IndexReport): number => Object.values(report.bytes).reduce((sum, term) => sum + term, 0);
const per = (bytes: number, count: number): string => (count === 0 ? '-' : (bytes / count).toFixed(1));
const pct = (part: number, whole: number): string => (whole === 0 ? '-' : `${((100 * part) / whole).toFixed(1)}%`);

function print(rows: Figures[]): void {
  const lines = ['name | file B | R | E | r B/row | e B/event | literal B/event | dictionaries B | resolver B | index B | index/file | literal share | slices of literal | mapped ids'];
  for (const f of rows) {
    const { report } = f;
    lines.push([
      f.name, f.bytes, report.rows, report.occurrences, per(report.bytes.rows, report.rows), per(report.bytes.occurrences, report.occurrences),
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
  process.stdout.write(`${lines.join('\n')}\n`);
}

describe('the index\'s counted figures (U-1, U-4)', () => {
  it('over the scene\'s generator and every recorded transcript, the index is a small part of the file', async () => {
    const generated = loadTranscriptLines({ sessionId: SESSION, cwd: '/work/load', bytes: GENERATED_BYTES });
    const rows: Figures[] = [await figures(`generator (${GENERATED_BYTES >> 20} MiB)`, Buffer.from(`${generated.lines.join('\n')}\n`), SESSION)];
    for (const name of readdirSync(TRANSCRIPT_FIXTURE_DIR).filter((file) => file.endsWith('.jsonl')).sort()) {
      const bytes = readFileSync(join(TRANSCRIPT_FIXTURE_DIR, name));
      const session = /"sessionId":"([^"]+)"/.exec(bytes.toString('utf8'))?.[1] ?? SESSION;
      rows.push(await figures(name, bytes, session as SessionId));
    }
    if (PRINT) print(rows);
    const [scene] = rows;
    // The form leaves the payload to the line, so what it keeps is a small share of the index; and the index, rows held
    // as the resolver holds them today (Design §8: the larger term), stays under half the file, the log being about its
    // size or more (K-15)
    expect(scene!.report.bytes.literal).toBeLessThan(total(scene!.report) / 10);
    expect(total(scene!.report)).toBeLessThan(scene!.bytes / 2);
  }, 60_000);
});
