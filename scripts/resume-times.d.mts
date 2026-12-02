// The types of scripts/resume-times.mjs, for e2e/release-cost.spec.ts, which reads its own resumed launches by the
// same rule as the real-profile reading.
export interface Launch {
  resume: boolean;
  sessionId: string | null;
  cwd: string | null;
  initializeMs: number | null; // spawn to the initialize row: a lower bound on launch to ready, which the journal does not record
  ended: boolean;
  failed: boolean; // an init_failed row followed the initialize row: the start failed before ready
}
export interface Resume {
  initializeMs: number | null;
  ended: boolean;
  failed: boolean;
  bucketMiB: number | null;
}
export interface ResumeReading {
  resumes: Resume[];
  skipped: number;
}
export interface CacheReading {
  fiveMinute: number;
  oneHour: number;
  replies: number;
  read: number;
  skipped: number;
  rootUnreadable: boolean;
  days: number;
  files: number;
}
export const CACHE_DAYS: number;
export const CACHE_FILES: number;
export function sizeBucket(bytes: number | null): number | null;
export function launchOf(rows: readonly unknown[]): Launch | null;
export function readResumes(where: { profile: string; claudeDir: string }): Promise<ResumeReading>;
export function report(reading: ResumeReading): string;
export function readCacheLifetimes(where: { claudeDir: string; days?: number; files?: number; now?: number }): Promise<CacheReading>;
export function cacheReport(reading: CacheReading): string;
