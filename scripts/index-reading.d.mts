// The types of scripts/index-reading.mjs, for test/support/index-reading.test.ts (the transcript index's M1c reading).
import type { IndexBytes, IndexEntry, IndexReportEntry } from '../test/support/load-release';

export function indexBytes(bytes: IndexBytes): number;
export function size(bytes: number): string;
export interface IndexReading {
  Q: number | null; // MiB
  S: number | null; // bytes
  ratio: number | null;
  snapshot: { requestedAt: number; lineAt: number; pid: number } | null;
  indexes: (IndexEntry & { total: number; summed: boolean })[];
  transcriptIndex: { name: string; listed: boolean; objects: number | null; retainedMiB: number | null; belowMiB?: number | null } | null;
  firstReadThrough: { at: number; ms: number; pid: number; beforeStep?: boolean } | null;
  stepReadThrough: { at: number; ms: number; pid: number } | null;
  stepReady: { how: string; cause?: string | null; ms?: number; bytesRead?: number | null; pid?: number } | null; // `how: 'following'` alone when the follow needed neither
  newestWindowReads: { read: string; page: string; ms: number; outcome: string; bytesRead: number | null; from: string | null; waited: boolean | null }[] | null; // null in a file that predates them
  coldRead: { figure: string; cycle: number; readThroughMs: number; clickToLiveMs: number; how: string | null; cause: string | null; bytesRead: number | null; evictedBytes: number | null; quietMs: number | null; invalid: string | null } | null; // null in a file that predates the eviction cycle
  // IX-31's reading as amended (e2e/support/load-scene.ts eventFollowStep, test/support/load-release.ts eventFollowFigures);
  // null in a file that predates it
  eventFollow: { figure: string; count: number; transcriptMiB: number; quietMs: number; writeMs: number; opens: { transcriptBytes: number; clickToBackfillingMs: number; clickToFollowingMs: number; msPerMiB: number; backfill: { ms: number; bytesRead: number | null; pid: number } | null; restarted?: string[] | null; ended?: { how: string; afterCloseMs: number } | null; encodeMs?: number | null }[]; restarted?: number; median: { clickToFollowingMs: number | null; msPerMiB: number | null; backfillMs: number | null } } | null;
  switches: { cycle: number; kind: string; readThroughMs: number; how: string | null; cause: string | null; bytesRead: number | null; waited: boolean | null; invalid: string | null }[];
  kept: { cycle: number; kept: (IndexReportEntry & { dormant: boolean }) | null }[];
  notes: string[];
}
export function indexReading(followRelease: unknown): IndexReading;
export function readingLines(reading: IndexReading): string[];
// The stored index's Acceptance 5 (2026-12-19-stored-index-design.md, M4): the `store` section's readings
export interface StoreReadingEntry {
  name: string;
  refused: string | null; // the first reason its evidence does not hold; then no figures
  figures: Record<string, number | string | null> | null;
  evidence: string[];
}
export interface StoreReading {
  error: string | null;
  readings: StoreReadingEntry[];
  refused: number;
}
export function storeReading(followRelease: unknown): StoreReading | null;
export function storeLines(store: StoreReading | null): string[];
