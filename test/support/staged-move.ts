// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, M5): the engine's move of a terminal session to
// its background host (← in the terminal), staged on a scratch store with no engine running, for `e2e:lane-a`. The real
// engine's part is M0's (spikes/protocol-probe/fixtures/uxwave/bg-move/, held to it by bg-move.test.mjs); each step here
// writes what an idle ← wrote there, in the order M0 first saw it: the job's state naming the successor and the terminal's
// registry record parked on that job, then the old transcript's `continued-in` row, then the worker's registry record;
// and, at the successor's first turn, its transcript: the bookkeeping it opens with, then the old session's whole chain
// copied, then its own rows (the spec's "What the engine does"). test/support/staged-move.test.ts holds the stage to the
// recorded `plain` set through the real parser.
import type { JobState, LiveSessionRecord } from '@shared/wire/store';
import type { StoreFixture } from './store-fixture';

type Row = Record<string, unknown>;

export interface StagedMove {
  x: string; // the old session
  y: string; // its successor
  job: string; // the background job's short id: the successor's first eight characters
  cwd: string;
}

export const stagedMove = (x: string, y: string, cwd: string): StagedMove => ({ x, y, job: y.slice(0, 8), cwd });

// The old transcript's last word at the move (its own `timestamp`; no `uuid`: it is no conversation row).
export const continuedInRow = (move: StagedMove, at: string): Row => ({ type: 'continued-in', timestamp: at, sessionId: move.x, continuedInSessionId: move.y });

// The successor's transcript as the worker writes it: its bookkeeping, then every row of the old session's chain (a row
// with a `uuid`) with its `uuid`, `parentUuid` and `timestamp` unchanged and in order, `sessionId` the successor's and
// `sessionKind: 'bg'` added, each assistant row naming the old session as `requestSessionId`; then `after`, the
// successor's own rows. Rows of the old transcript with no `uuid` (its bookkeeping, `continued-in`) are not copied.
export function successorRows(move: StagedMove, old: readonly Row[], after: readonly Row[] = [], at = '2026-12-01T10:00:00.000Z'): Row[] {
  const head: Row[] = [
    { type: 'mode', mode: 'normal', sessionId: move.y },
    { type: 'permission-mode', permissionMode: 'default', sessionId: move.y },
    { type: 'file-history-snapshot', messageId: `snapshot-${move.job}`, snapshot: { trackedFileBackups: {}, timestamp: at }, isSnapshotUpdate: false },
    { type: 'queue-operation', operation: 'enqueue', timestamp: at, sessionId: move.y },
  ];
  const copied = old
    .filter((row) => typeof row.uuid === 'string')
    .map((row): Row => ({ ...row, sessionId: move.y, sessionKind: 'bg', ...(row.type === 'assistant' && { requestSessionId: move.x }) }));
  return [...head, ...copied, ...after];
}

// The job's state, as the background host writes it the moment it takes the session (M0's `plain` set, trimmed to what
// the registry reads).
export const jobStateOf = (move: StagedMove): Partial<JobState> => ({ state: 'working', template: 'bg', sessionId: move.y, cwd: move.cwd, cliVersion: '2.1.333' });

// ← parks the terminal: the job's state, then its registry record rewritten in place, keeping its session and its process,
// with the job's id (M0 saw the two in one poll, the job's never after the record).
export async function park(store: StoreFixture, move: StagedMove, terminal: { pid: number; record: Partial<LiveSessionRecord> }): Promise<void> {
  await store.addJob(move.job, jobStateOf(move));
  await store.addRegistryRecord(terminal.pid, { ...terminal.record, parkedJobId: move.job });
}

// The old transcript's `continued-in` row, appended (0.34 to 0.61 s after ← in M0's runs).
export async function seam(store: StoreFixture, move: StagedMove, at: string): Promise<void> {
  await store.appendLines(store.transcriptPath(move.x), [JSON.stringify(continuedInRow(move, at))]);
}

// The worker's registry record (0.73 to 2.05 s after ←): a live process holding the successor for the job.
export async function registerWorker(store: StoreFixture, move: StagedMove, worker: { pid: number; procStart?: string }): Promise<void> {
  await store.addRegistryRecord(worker.pid, { pid: worker.pid, sessionId: move.y, cwd: move.cwd, kind: 'bg', jobId: move.job, entrypoint: 'cli', status: 'idle', ...(worker.procStart !== undefined && { procStart: worker.procStart }) });
}

// The successor's transcript, at its first turn.
export async function writeSuccessor(store: StoreFixture, move: StagedMove, rows: readonly Row[]): Promise<string> {
  return store.addTranscript(move.cwd, move.y, rows.map((row) => JSON.stringify(row)));
}
