// Types for load-profile.mjs, the load scene's stream planner (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md,
// M1), and for the counts file the stub engine writes in load mode (test/support/latency-engine-stub.mjs).
/** The profile file's path under test/fixtures (TEST_FIXTURE_DIR). */
export const PROFILE_FIXTURE: string;
export const BURST_FENCE_LAST_LINE: string;

export interface RealisticProfile {
  about?: string;
  rowsPerSecond: number[]; // the cycle of stream rows per active second
  round: { rows: number; thinkingDeltas: number; textDeltas: number; inputJsonDeltas: number };
  deltaChars: number;
  toolResultBytes: number;
  toolFileBytes: number;
  imageEvery: number; // one tool result in this many carries the image, counted per stub process
  imageBase64Bytes: number;
}
export interface BurstProfile {
  about?: string;
  deltasPerSecond: number;
  deltaChars: number;
  leadChars: number;
  fenceLanguage: string;
  fenceLines: number;
  fenceLineChars: number;
}
export interface Profiles {
  version: 1;
  about?: string;
  realistic: RealisticProfile;
  burst: BurstProfile;
}

export interface PlanStep {
  at: number; // ms from the directive's start
  kind: string; // as kindOf keys the frame
  state?: 'queued' | 'started' | 'completed';
  index?: number;
  block?: 'thinking' | 'text' | 'tool_use';
  text?: string;
  input?: Record<string, unknown>;
  tokens?: number;
  delta?: number;
  stopReason?: 'tool_use' | 'end_turn';
  echo?: boolean;
  toolResult?: { round: number; text: string; file: string };
}
export interface Plan {
  steps: PlanStep[];
  closingFrom: number; // steps from here are the closing, written at endMs
  endMs: number;
}

export interface LoadDirective {
  profile: string;
  seconds: number;
  startedAt: number; // ms since epoch
  endedAt: number | null; // null while under way
  playedSeconds: number; // the plan time of the last step written
  append: boolean; // false for `:noappend`: nothing written to disk
}
// The stub's counts file, `<counts dir>/<sessionId>-<pid>.json`, rewritten on each new request token, at each result and at exit
export interface LoadCounts {
  sessionId: string;
  pid: number;
  at: number;
  frames: Record<string, number>; // directive frames only, by kindOf
  directives: LoadDirective[];
  prompts: { asked: number; answered: number };
  transcript: string; // the transcript file's path
  transcriptBytes: number; // its size after the stub's last append
  transcriptAppended: number; // what this process appended
  toolWrites: number;
  images: number;
  plainTurns: number; // other prompts, answered as outside load mode
  launch: string; // the process's own id, as its starts-file line has it
  ack: string | null; // the last request token (`<counts>/request`) it answered
  exited: boolean; // written at the process's exit
}

export function readProfiles(path: string): Profiles;
export function parseDirective(text: string): { profile: string; seconds: number; append: boolean } | null;
export function toolFileOf(sessionId: string): string;
export function carriesImage(k: number, every: number): boolean;
export function kindOf(frame: unknown): string;
export function planDirective(profiles: Profiles, name: string, seconds: number, options?: { sessionId?: string }): Plan;
export function expectedFrames(profiles: Profiles, name: string, seconds: number, options?: { complete?: boolean }): Record<string, number>;
// A counts file's directives, or anything carrying their four fields
export function framesOfDirectives<D extends Pick<LoadDirective, 'profile' | 'seconds' | 'endedAt' | 'playedSeconds'>>(profiles: Profiles, directives: readonly D[]): Record<string, number>;
