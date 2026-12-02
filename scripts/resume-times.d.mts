// The types of scripts/resume-times.mjs, for e2e/release-cost.spec.ts, which reads its own resumed launches by the
// same rule as the real-profile reading.
export interface Launch {
  resume: boolean;
  sessionId: string | null;
  cwd: string | null;
  readyMs: number | null;
  ended: boolean;
}
export interface Resume {
  readyMs: number | null;
  bucketMiB: number | null;
}
export function sizeBucket(bytes: number | null): number | null;
export function launchOf(rows: readonly unknown[]): Launch | null;
export function readResumes(where: { profile: string; claudeDir: string }): Promise<Resume[]>;
export function report(resumes: readonly Resume[]): string;
