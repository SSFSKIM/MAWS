// test/support/heap-summary.ts (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1's owners diagnostic;
// DL-12): a heap snapshot reduced to its owners by retained size, labelled only from vetted names, so a string the heap
// held never becomes a label; and the snapshot itself deleted once read.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { heapSummary } from './heap-summary';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'heap-summary-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('heapSummary', () => {
  test('owners by retained size from a real snapshot; a class the build declares is named, a held string is not; the snapshot is gone after', { timeout: 60_000 }, async () => {
    const bundle = join(dir, 'bundle.js');
    writeFileSync(bundle, 'class TranscriptHoard {}\n');
    const snapshot = join(dir, 'probe.heapsnapshot');
    const script = `class TranscriptHoard { constructor() { this.rows = Array.from({ length: 20000 }, (_, i) => 'Kestrelwood secret row ' + i); } }
class Unvetted { constructor() { this.blob = new Array(5000).fill(0).map((_, i) => ({ i })); } }
globalThis.kept = [new TranscriptHoard(), new Unvetted()];
require('node:v8').writeHeapSnapshot(${JSON.stringify(snapshot)});`;
    execFileSync(process.execPath, ['-e', script]);
    const summary = await heapSummary(snapshot, { bundles: [bundle], top: 40 });
    expect(existsSync(snapshot)).toBe(false);
    expect(summary.totalKiB).toBeGreaterThan(0);
    const names = summary.owners.map((o) => o.name);
    expect(names).toContain('TranscriptHoard');
    expect(names).not.toContain('Unvetted');
    expect(JSON.stringify(summary)).not.toMatch(/Kestrelwood|secret row/);
  });
});
