// Who else holds a session right now (C4 execution document, Interfaces "Holder rule"; charter residue *Holder
// detection*; SPEC 35.27.1, pass-2 item 10). Interactive `claude`, `claude --bg` and MAWS's own `-p` processes write
// `sessions/<pid>.json` at startup and unlink it at exit (W7 probe, pass3/w7-collision: MAWS's reads `kind:
// 'interactive'`, `entrypoint: 'sdk-ts'`). A record is live when it names a session, its pid is alive, and its
// `procStart`, when present, equals `ps -o lstart=` rendered exactly as the engine renders it (`LC_ALL=C TZ=UTC`, never
// the host's zone), or on Linux, where the engine writes digits (seen on 2.1.358), the start ticks in `/proc/<pid>/stat`. A live record is MAWS's own when its entrypoint is `sdk-ts` and its pid is one of the process
// table's (charter §4.3 as amended 2026-10-01); every other live record is a foreign holder. Own records are never
// holders, but they count as live processes (`liveCount`) and they make a foreign holder of the same session a
// contest. `jobs/<short>/state.json` adds the job's facts, never liveness.
// The `sessions/` watch is the fast path to a new or changed record; the poll is the floor under it. While a holder is
// known the poll re-reads the registry outright, since a killed process leaves its record behind and only liveness ends
// it. While none is known it lists `sessions/` and stats each record, and re-reads only when that differs from what the
// last read listed or that read failed: a record whose event FSEvents delayed or dropped (an overloaded fseventsd loses some outright) is
// found within one period, for a readdir and a stat per record rather than a read of each and a `ps`.
// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §2): a record parked by ← ("for agents") is
// never the holder of its own session; for at most PARK_RESOLVE_MS after it is first read parked it puts custody (the
// holder `background_job` with its job's id and no pid) on the successor its job's state names, or on its own session
// while nothing names one; a live worker's record holds the successor, and the pair is told (`continued`) once held. A
// `/background` exit, which parks nothing, is read as such a park when the exiting session's transcript ends with its
// `continued-in` row and the job's state names the successor.
// Read-only: registry and job files are read, never written or removed.
import { execFile } from 'node:child_process';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint'; // what X6 launches with; the transcript's records carry it too
import type { SessionId } from '@shared/graph/ids';
import type { ForeignHolder } from '@shared/graph/session';
import type { HeldState } from '@shared/triage/facts';
import { JobStateSchema, LiveSessionRecordSchema, type Holder, type JobState, type LiveSessionRecord } from '@shared/wire/store';
import { NotInStore, readEndingContinuation, storeTranscript } from './continuation';
import type { StorePaths } from './paths';
import { isMissing, noteReadable, noteUnreadable, readJsonWithRetry } from './sidecars';
import { SESSION_ID } from './watcher';
import { heldState } from './held-state';

export type HolderSink = (sessionId: SessionId, holder: Holder, registry: LiveSessionRecord | null, job: JobState | null) => void;
// W7: a session MAWS runs that a foreign process holds too (`by`, with its record's `startedAt`), or no longer
// (`null`); called on every change.
export type ContestSink = (sessionId: SessionId, by: ForeignHolder | null, startedAt: number | null) => void;

export interface HolderDeps {
  ps?: string; // the ps binary; tests point it somewhere that cannot spawn
  proc?: string; // Linux's process table (/proc); tests point it at one of their own
  pollMs?: number; // the poll's period (POLL_MS)
  // W7: the pids of MAWS's own live engine processes (the engine host's process table); absent, none
  ownPids?: () => ReadonlySet<number>;
  contests?: ContestSink;
  // Board 940 (§2): a session continues in its successor, a background job's: told when the pair is first held (after
  // the successor's holder, before the old session's `none`), and for every held pair at the first read after a start
  continued?: (sessionId: SessionId, successor: SessionId, jobId: string | null) => void;
  // The successor a session's transcript ends with (`readEndingContinuation`), or null: the `/background` rule's read;
  // absent, the transcript is found and opened as the exact reads find and open it (`storeTranscript`), a transcript the
  // store does not hold answering null. A rejection is a failed read, which the rule tries again (`Departing`).
  endsWith?: (sessionId: SessionId) => Promise<SessionId | null>;
  held?: (sessionId: SessionId, held: HeldState) => void; // how a held session stands: at its holder's start and at each change after
  now?: () => number; // the bound's clock (Date.now); tests move it
}


type Writer = Record<string, unknown>;

export function isOwnWriter(record: Writer, ownPids: ReadonlySet<number>): boolean {
  return record.entrypoint === OWN_ENTRYPOINT && typeof record.pid === 'number' && ownPids.has(record.pid);
}

// Pinned engine transcripts carry entrypoint but no PID (pass3/w7-collision-disk). Only unambiguous live registry
// evidence can attribute those records. Another SDK client makes a PID-less SDK write foreign conservatively.
export function ownsTranscriptRecord(record: Writer, sessionId: SessionId, live: readonly LiveSessionRecord[], ownPids: ReadonlySet<number>): boolean {
  if (record.pid !== undefined) return isOwnWriter(record, ownPids);
  if (record.entrypoint !== OWN_ENTRYPOINT) return false;
  const writers = live.filter((writer) => writer.sessionId === sessionId && writer.entrypoint === record.entrypoint);
  return writers.length > 0 && writers.every((writer) => isOwnWriter(writer, ownPids));
}

// The poll's period, holder or none. Idle, a tick costs a readdir of `sessions/` and a stat per record (a few dozen
// files at most), well under a millisecond of I/O, so the bound on finding a first holder whose event was lost can be
// the held poll's own: 2 s, at the wakeup rate that poll already has.
export const POLL_MS = 2_000;
export const JOB_STATE_MAX_BYTES = 8 * 1024 * 1024; // the engine's own cap; a larger state.json is treated as absent
const NONE: Holder = { kind: 'none' };
// Board 940 (§2): how long after a park is first read custody may bridge the worker's start, checked at the poll.
export const PARK_RESOLVE_MS = 10_000;
const REGISTRY_FILE = /^(\d+)\.json$/;
const UNLISTABLE = 'unlistable:';

interface Held {
  holder: Holder;
  registry: LiveSessionRecord | null; // null for custody on a successor, which no record of its own names
  job: JobState | null;
  via?: LiveSessionRecord; // custody's: the record that gives it (the parked one, or the one whose exit handed off)
}

// Board 940 (§2): a move under way. A parked record's (by pid), or a `/background` exit's (by the session that exited,
// its successor read from the transcript). `at`: when it was first read; `worked`: a worker's record was live for it, so
// from then on only a live worker holds the successor.
interface Park {
  sessionId: SessionId;
  jobId: string;
  at: number;
  worked: boolean;
  record: LiveSessionRecord;
  successor?: SessionId; // a `/background` exit's
}

// Board 940 (§2; the review of M1): a record that went whose session's transcript ends with its `continued-in` row naming
// a successor, but whose job's state could not be read as it is now. Its session is in custody on the successor's job
// (§2's row "nothing names Y yet, within the bound"), so every guard refuses it, and the decision is tried at each read:
// the job's state naming the successor makes it the handoff, one that does not, or PARK_RESOLVE_MS after `since`, `none`.
interface Departing {
  record: LiveSessionRecord;
  since: number;
  jobId: string;
}
export class HolderRegistry {
  private readonly ps: string;
  private readonly proc: string;
  private readonly pollMs: number;
  private readonly ownPids: () => ReadonlySet<number>;
  private readonly contestSink: ContestSink;
  private readonly contested = new Map<SessionId, ForeignHolder>(); // W7: sessions with an own record and a foreign holder
  private readonly records = new Map<number, LiveSessionRecord>();
  private readonly jobs = new Map<string, JobState>();
  private readonly held = new Map<SessionId, Held>();
  private readonly continuedSink: NonNullable<HolderDeps['continued']>;
  private readonly endsWith: NonNullable<HolderDeps['endsWith']>;
  private readonly heldSink: NonNullable<HolderDeps['held']>;
  private readonly now: () => number;
  private parked = new Map<number, Park>(); // board 940: live parked records, by pid
  private handoffs = new Map<SessionId, Park>(); // board 940: `/background` exits, by the session that exited
  private departing = new Map<SessionId, Departing>(); // board 940: exits whose decision a failed read has put off
  private pairs = new Map<string, { sessionId: SessionId; successor: SessionId }>(); // board 940: the pairs held at the last recompute, by pairKey
  private readonly unknownKinds = new Set<string>(); // logged once each
  private live: LiveSessionRecord[] = []; // every live record as last checked, one per pid, MAWS's own included
  private foreign: LiveSessionRecord[] = []; // the live records that are not MAWS's own: what fs.holders filters (W7)
  private chain: Promise<unknown> = Promise.resolve();
  private queuedRefresh: Promise<Error | null> | null = null;
  private listed: string | null = null; // `sessions/` as the last registry read listed it (listing())
  private poll: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(
    private readonly paths: StorePaths,
    private readonly sink: HolderSink,
    deps: HolderDeps = {},
  ) {
    this.ps = deps.ps ?? '/bin/ps';
    this.proc = deps.proc ?? '/proc';
    this.pollMs = deps.pollMs ?? POLL_MS;
    this.ownPids = deps.ownPids ?? (() => new Set());
    this.contestSink = deps.contests ?? (() => {});
    this.continuedSink = deps.continued ?? (() => {});
    this.now = deps.now ?? Date.now;
    this.heldSink = deps.held ?? (() => {});
    this.endsWith =
      deps.endsWith ??
      (async (sessionId) => {
        try {
          const path = await storeTranscript(paths, sessionId);
          return path === null ? null : await readEndingContinuation(path);
        } catch (error) {
          if (error instanceof NotInStore || isMissing(error)) return null;
          throw error;
        }
      });
  }

  ownsTranscriptRecord(sessionId: SessionId, record: Writer): boolean {
    return ownsTranscriptRecord(record, sessionId, this.live, this.ownPids());
  }

  async start(): Promise<void> {
    await this.serial(() => this.readAllJobs());
    await this.refresh();
    if (this.stopped) return;
    this.poll = setInterval(() => void this.tick(), this.pollMs);
    this.poll.unref();
  }

  // Re-reads every registry record, re-checks liveness and emits each holder that changed. Runs on every `sessions/`
  // change and on the poll; requests that arrive while one is queued share it, and one that arrives while a refresh
  // runs queues the next, so a change seen mid-read is always read again.
  // A failure is logged and the last known holders stay (the poll and the watcher carry on); `liveNow` refuses instead.
  refresh(): Promise<void> {
    return this.refreshed().then(() => undefined);
  }

  // The refresh as above, resolving with the error that stopped it, or null.
  private refreshed(): Promise<Error | null> {
    if (this.queuedRefresh) return this.queuedRefresh;
    const run = this.serial(async () => {
      this.queuedRefresh = null;
      // Listed before the read, so a change made during it differs at the next tick, and kept only once the read
      // succeeds, so the next idle tick retries a read that failed; a directory that cannot be listed at all is retried
      // when that changes, not on every tick.
      const listed = await this.listing();
      this.listed = listed.startsWith(UNLISTABLE) ? listed : null;
      const unreadable = await this.readRegistry();
      if (unreadable === null) this.listed = listed;
      await this.recompute(); // the poll's view carries on from the records it could read and the ones it kept
      // A record the filesystem refused is not an answer about that process: an on-demand query must not pass it off.
      return unreadable === null ? null : Object.assign(new Error(`registry record unreadable: ${unreadable}`), { code: unreadable });
    });
    this.queuedRefresh = run;
    return run;
  }

  // A `jobs/<short>/state.json` change (or a rescan of `jobs/` with `jobId` null).
  jobChanged(jobId: string | null): Promise<void> {
    return this.serial(async () => {
      if (jobId === null) await this.readAllJobs();
      else await this.readJob(jobId);
      await this.recompute();
    }).then(() => undefined);
  }

  stop(): void {
    this.stopped = true;
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
  }

  holderOf(sessionId: SessionId): Holder {
    return this.held.get(sessionId)?.holder ?? NONE;
  }

  // W7: the foreign holder of a session MAWS's own process also holds, or null.
  contestedBy(sessionId: SessionId): ForeignHolder | null {
    return this.contested.get(sessionId) ?? null;
  }

  // How many live processes hold this session, as last checked (one per pid, not the badge's newest-wins projection):
  // the chain follower's terminal-rewind rule reads a terminal rewind only while at most one process holds it.
  liveCount(sessionId: SessionId): number {
    return this.live.filter((record) => record.sessionId === sessionId).length;
  }

  // Board 940 (§4): whether a process runs `sessionId` itself now: a live record of it (MAWS's own included) or a holder
  // (custody on it included). A held pair from it is not its own running: that is its successor's (`successorsOf`).
  runs(sessionId: SessionId): boolean {
    return this.liveCount(sessionId) > 0 || this.held.has(sessionId);
  }

  // Board 940 (§4): the successors of `sessionId`'s pairs the registry holds (one per move still held, so more than one
  // when it moved again while an earlier successor still runs).
  successorsOf(sessionId: SessionId): SessionId[] {
    return [...this.pairs.values()].filter((pair) => pair.sessionId === sessionId).map((pair) => pair.successor);
  }

  // Every session with a live foreign holder.
  holders(): { sessionId: SessionId; holder: Holder; held: HeldState }[] {
    return [...this.held].map(([sessionId, { holder, registry, job }]) => ({ sessionId, holder, held: heldState(registry, job) }));
  }

  // The live holders as they are now, for a guard that must not trust an asynchronous projection: a registry read that
  // starts after this call (the poll's liveness rule, unchanged), then every live foreign record (MAWS's own are the
  // process table's to answer, W7), one row per live pid (not the newest-per-session badge: two processes on one
  // session with different directories are two rows), whose session id is listed or whose cwd is one of `directories`,
  // both compared as NFC-normalised realpaths. Both filters null: every live foreign record. A registry that could not
  // be read rejects rather than answering from the previous table.
  async liveNow(filter: { sessionIds: readonly SessionId[] | null; directories: readonly string[] | null }): Promise<{ sessionId: SessionId; holder: Holder; cwd: string | null; entrypoint?: string }[]> {
    const failure = await this.refreshed();
    if (failure) throw new Error(`holder registry unreadable: ${(failure as NodeJS.ErrnoException).code ?? failure.message}`);
    const ids = filter.sessionIds === null ? null : new Set(filter.sessionIds);
    const directories = filter.directories === null ? null : new Set(await Promise.all(filter.directories.map(canonicalDirectory)));
    const answer: { sessionId: SessionId; holder: Holder; cwd: string | null; entrypoint?: string }[] = [];
    const rows: { sessionId: SessionId; holder: Holder; record: LiveSessionRecord; fence?: true }[] = this.foreign.map((record) => ({ sessionId: record.sessionId as SessionId, holder: this.holderFor(record, record.sessionId as SessionId), record }));
    // Board 940 (§2): custody names no process, but holds its session: a row under that session, with the folder and
    // entrypoint of the record that gives it. It answers a read about that record's session too (the parked old one):
    // a guard about X must not read it released while its session moves, before X's file names Y (M2's review)
    for (const [sessionId, { holder, via }] of this.held) if (via !== undefined && isCustody(holder)) rows.push({ sessionId, holder, record: via });
    // Once the worker's record holds the successor, a read about the old session still meets the move while it lasts
    // (PARK_RESOLVE_MS from the park): the index may not have re-pointed the record yet, and a guard about X that read it
    // released would resume X in a second process. That row fences the guard and names no process (custody's form): the
    // worker is stopped only by a guard that asks about the successor itself (the panel's scalpel-2#1)
    const now = this.now();
    for (const park of [...this.parked.values(), ...this.handoffs.values()]) {
      if (now - park.at > PARK_RESOLVE_MS) continue;
      const worker = this.foreign.find((record) => record.jobId === park.jobId && record.sessionId !== park.sessionId);
      if (worker !== undefined) rows.push({ sessionId: worker.sessionId as SessionId, holder: { kind: 'background_job', pid: null, jobId: park.jobId }, record: park.record, fence: true });
    }
    for (const { sessionId, holder, record, fence } of rows) {
      const cwd = record.cwd === undefined ? null : await canonicalDirectory(record.cwd);
      const giver = isCustody(holder) ? (record.sessionId as SessionId) : sessionId;
      const matches = fence === true ? ids?.has(giver) === true : (ids === null && directories === null) || ids?.has(sessionId) || ids?.has(giver) || (cwd !== null && directories?.has(cwd));
      if (matches) answer.push({ sessionId, holder, cwd, ...(record.entrypoint === undefined ? {} : { entrypoint: record.entrypoint }) });
    }
    return answer;
  }

  // One poll period: a full refresh while a holder is known, otherwise one only when `sessions/` changed since the last.
  private async tick(): Promise<void> {
    if (this.held.size > 0 || (await this.listing()) !== this.listed) await this.refresh();
  }

  // `sessions/` as each record's name, inode, size, mtime and ctime: a record added, removed, replaced or rewritten in
  // place changes it (ctime too, which no writer can set back). A record that cannot be statted is its name and errno,
  // beside the others; a directory that cannot be listed is UNLISTABLE and its errno.
  private async listing(): Promise<string> {
    try {
      const names = (await listNames(this.paths.sessions)).filter((name) => REGISTRY_FILE.test(name)).sort();
      const entries = await Promise.all(
        names.map(async (name) => {
          try {
            const { ino, size, mtimeMs, ctimeMs } = await stat(join(this.paths.sessions, name));
            return `${name}:${ino}:${size}:${mtimeMs}:${ctimeMs}`;
          } catch (error) {
            if (isMissing(error)) return null; // unlinked since the readdir
            return `${name}:${(error as NodeJS.ErrnoException).code ?? String(error)}`;
          }
        }),
      );
      return entries.filter((entry) => entry !== null).join('\n');
    } catch (error) {
      return `${UNLISTABLE}${(error as NodeJS.ErrnoException).code ?? String(error)}`;
    }
  }

  // Runs `step` after every earlier one; resolves with the error that stopped it (logged here), or with the failure the
  // step itself reported (already logged by its reader), or null.
  private serial(step: () => Promise<Error | null | void>): Promise<Error | null> {
    const run = this.chain
      .then(() => (this.stopped ? undefined : step()))
      .then(
        (reported) => reported ?? null,
        (error: unknown) => {
          console.error('[fs] holder refresh failed:', error instanceof Error ? error.message : error);
          return error instanceof Error ? error : new Error(String(error));
        },
      );
    this.chain = run;
    return run;
  }

  // Returns the errno of the first record the filesystem refused to read, or null.
  private async readRegistry(): Promise<string | null> {
    const pids = new Set(
      (await listNames(this.paths.sessions)).flatMap((name) => {
        const pid = REGISTRY_FILE.exec(name)?.[1];
        return pid === undefined ? [] : [Number(pid)];
      }),
    );
    for (const pid of this.records.keys()) if (!pids.has(pid)) this.records.delete(pid);
    let unreadable: string | null = null;
    await Promise.all(
      [...pids].map(async (pid) => {
        const path = join(this.paths.sessions, `${pid}.json`);
        // The engine patches the record by read-modify-write, so a read can land before `sessionId` is back.
        const record = await readJsonWithRetry(
          path,
          (raw) => LiveSessionRecordSchema.parse({ ...(raw as object), pid }),
          (value) => value.sessionId !== undefined || value.spare === true || value.parkedJobId !== undefined,
        );
        // Unparseable or unreadable after every retry: keep the record as last read whole. Absent: unlinked since the
        // listing.
        if (record.status === 'ok') this.records.set(pid, record.value);
        else if (record.status === 'absent') this.records.delete(pid);
        if (record.status === 'unreadable') {
          noteUnreadable(path, record.code);
          unreadable ??= record.code;
        } else {
          noteReadable(path);
        }
      }),
    );
    return unreadable;
  }

  private async readAllJobs(): Promise<void> {
    const names = await listNames(this.paths.jobs);
    for (const jobId of this.jobs.keys()) if (!names.includes(jobId)) this.jobs.delete(jobId);
    await Promise.all(names.map((jobId) => this.readJob(jobId)));
  }

  // Reads one job's state into the table and says what this read found: `read` (parsed now), `absent` (no job), or
  // `kept` (unreadable or unparseable now: the table keeps the state last read whole, which a caller that needs the
  // file as it is must not take, board 940's exit rule). A `stat` that fails other than "missing" throws.
  private async readJob(jobId: string): Promise<'read' | 'absent' | 'kept'> {
    const path = join(this.paths.jobs, jobId, 'state.json');
    let size: number;
    try {
      size = (await stat(path)).size;
    } catch (error) {
      // Gone, or an entry under jobs/ that is not a directory (ENOTDIR): either way not a job. Jobs contribute facts,
      // never liveness, so this is not the registry's strict reading.
      if (!isMissing(error) && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error;
      this.jobs.delete(jobId);
      return 'absent';
    }
    if (size > JOB_STATE_MAX_BYTES) {
      this.jobs.delete(jobId);
      return 'absent';
    }
    const job = await readJsonWithRetry(path, (raw) => JobStateSchema.parse(fitJob(raw)));
    if (job.status === 'ok') this.jobs.set(jobId, job.value);
    else if (job.status === 'absent') this.jobs.delete(jobId); // unparseable and unreadable keep the state last read whole
    if (job.status === 'unreadable') noteUnreadable(path, job.code);
    else noteReadable(path);
    return job.status === 'ok' ? 'read' : job.status === 'absent' ? 'absent' : 'kept';
  }

  private async recompute(): Promise<void> {
    // Parked records are read for liveness too (board 940): a parked terminal's process gives custody while it lives.
    const alive = [...this.records.values()].filter((record) => record.sessionId !== undefined && record.spare !== true && isAlive(record.pid));
    const ticks = new Map<number, boolean>(); // whether the process is the one whose ticks the record names
    await Promise.all(alive.map(async ({ pid, procStart }) => {
      if (procStart !== undefined && TICKS.test(procStart)) ticks.set(pid, await startedAtTicks(this.proc, pid, procStart));
    }));
    const checked = alive.filter((record) => record.procStart !== undefined && !ticks.has(record.pid));
    const tokens = checked.length > 0 ? await startTokens(this.ps, checked.map((record) => record.pid)) : new Map<number, string>();
    if (this.stopped) return;
    // A token that differs is a reused pid. When ps cannot run at all, liveness alone decides, as for a record that
    // carries no token (the engine's own probe treats a missing expected token the same way).
    const verified = alive.filter((record) => record.procStart === undefined || (ticks.get(record.pid) ?? (tokens === null || tokens.get(record.pid) === record.procStart)));
    const live = verified.filter((record) => record.parkedJobId === undefined);
    const own = this.ownPids();
    const isOwn = (record: LiveSessionRecord) => isOwnWriter(record, own);
    const foreign = live.filter((record) => !isOwn(record));
    const ownSessions = new Set(live.filter(isOwn).map((record) => record.sessionId as SessionId));

    const bySession = new Map<SessionId, LiveSessionRecord>();
    for (const record of foreign) {
      const sessionId = record.sessionId as SessionId;
      const previous = bySession.get(sessionId);
      if (!previous || (record.startedAt ?? 0) > (previous.startedAt ?? 0)) bySession.set(sessionId, record);
    }

    // Everything this read decides is staged first and published together, so a read that fails or is cut short leaves
    // the last snapshot whole, and a record that went is still among the candidates of the next read.
    const now = this.now();
    const parked = await this.nextParks(verified.filter((record) => record.parkedJobId !== undefined && !isOwn(record)), now);
    const exits = await this.nextExits([...this.foreign, ...[...this.departing.values()].map(({ record }) => record)], verified, bySession, now);
    if (this.stopped) return;
    this.live = live;
    this.foreign = foreign;
    this.parked = parked;
    this.handoffs = exits.handoffs;
    this.departing = exits.departing;

    const next = new Map<SessionId, Held>();
    for (const [sessionId, record] of bySession) next.set(sessionId, { holder: this.holderFor(record, sessionId), registry: record, job: this.jobFor(sessionId)?.state ?? null });
    for (const [sessionId, { record, jobId }] of this.departing) {
      // undecided: custody, which names no process (never the departed pid), with the departed record's folder for liveNow
      if (!next.has(sessionId)) next.set(sessionId, { holder: { kind: 'background_job', pid: null, jobId }, registry: null, job: null, via: record });
    }
    const pairs = new Map<string, { sessionId: SessionId; successor: SessionId; jobId: string }>();
    const parks: [Park, (park: Park) => void][] = [
      ...[...this.parked].map(([pid, park]): [Park, (park: Park) => void] => [park, () => this.parked.delete(pid)]),
      ...[...this.handoffs].map(([sessionId, park]): [Park, (park: Park) => void] => [park, () => this.handoffs.delete(sessionId)]),
    ];
    for (const [park, drop] of parks) {
      const worker = this.foreign.find((record) => record.jobId === park.jobId);
      if (worker !== undefined) {
        // §2's first row: the worker's own record holds the successor
        park.worked = true;
        const successor = worker.sessionId as SessionId;
        if (successor !== park.sessionId) pairs.set(pairKey(park.sessionId, successor), { sessionId: park.sessionId, successor, jobId: park.jobId });
        continue;
      }
      // Custody only bridges the worker's start: once a worker has come and gone, or past the bound, the pointer holds
      // nothing (a `/background` exit's is then forgotten: no record keeps it)
      if (park.worked || now - park.at > PARK_RESOLVE_MS) {
        if (park.successor !== undefined) drop(park);
        continue;
      }
      const custody: Holder = { kind: 'background_job', pid: null, jobId: park.jobId };
      const job = this.jobs.get(park.jobId) ?? null;
      const named = park.successor ?? (job !== null && job.sessionId !== park.sessionId && SESSION_ID.test(job.sessionId) ? (job.sessionId as SessionId) : null);
      if (named !== null) {
        if (!next.has(named)) next.set(named, { holder: custody, registry: null, job, via: park.record });
        pairs.set(pairKey(park.sessionId, named), { sessionId: park.sessionId, successor: named, jobId: park.jobId });
      } else if (!next.has(park.sessionId)) {
        next.set(park.sessionId, { holder: custody, registry: park.record, job, via: park.record });
      }
    }

    // §2's order within one recompute: every holder that is not `none`, then each pair newly held, then every `none`
    const changes: { sessionId: SessionId; held: Held | null }[] = [];
    const states: [SessionId, HeldState][] = [];
    for (const sessionId of new Set([...this.held.keys(), ...next.keys()])) {
      const held = next.get(sessionId) ?? null;
      const before = this.held.get(sessionId);
      if (!sameHolder(before?.holder ?? NONE, held?.holder ?? NONE)) changes.push({ sessionId, held });
      const state = held === null ? null : heldState(held.registry, held.job);
      if (state !== null && (before === undefined || JSON.stringify(state) !== JSON.stringify(heldState(before.registry, before.job)))) states.push([sessionId, state]);
      if (held) this.held.set(sessionId, held);
      else this.held.delete(sessionId);
    }
    for (const { sessionId, held } of changes) if (held) this.sink(sessionId, held.holder, held.registry, held.job);
    for (const [key, { sessionId, successor, jobId }] of pairs) if (!this.pairs.has(key)) this.continuedSink(sessionId, successor, jobId);
    this.pairs = new Map(pairs);
    for (const { sessionId, held } of changes) if (!held) this.sink(sessionId, NONE, null, null);
    for (const [sessionId, state] of states) this.heldSink(sessionId, state);

    // W7: a contest is a session with MAWS's own live record and a foreign holder; each start, change and end is told.
    for (const sessionId of new Set([...this.contested.keys(), ...ownSessions])) {
      const holder = ownSessions.has(sessionId) ? this.holderOf(sessionId) : NONE;
      const by = holder.kind === 'terminal' || holder.kind === 'background_job' ? holder : null;
      const before = this.contested.get(sessionId) ?? null;
      if (by === null) this.contested.delete(sessionId);
      else this.contested.set(sessionId, by);
      if (!sameHolder(before ?? NONE, by ?? NONE)) this.contestSink(sessionId, by, by === null ? null : (this.held.get(sessionId)?.registry?.startedAt ?? null));
    }
  }

  // Board 940 (§2): the parked records as now read, each with when it was first read parked; a park whose job the table
  // lacks reads that job's state itself first, while custody may still come of it (`refresh` reads `sessions/`, not
  // `jobs/`, and the two have separate watch events). A job state that cannot be read leaves that park naming nothing
  // for this read.
  private async nextParks(records: readonly LiveSessionRecord[], now: number): Promise<Map<number, Park>> {
    const parked = new Map<number, Park>();
    for (const record of records) {
      const park = this.parked.get(record.pid);
      const same = park !== undefined && park.sessionId === record.sessionId && park.jobId === record.parkedJobId;
      parked.set(record.pid, same ? { ...park, record } : { sessionId: record.sessionId as SessionId, jobId: record.parkedJobId!, at: now, worked: false, record });
    }
    for (const park of parked.values()) if (!park.worked && now - park.at <= PARK_RESOLVE_MS && !this.jobs.has(park.jobId)) await this.tryReadJob(park.jobId);
    return parked;
  }

  // Board 940 (§2, "`/background` hands off by exiting"): a live foreign record whose process went, leaving its session
  // held by nothing, is read as a park when the session's transcript ends with its `continued-in` row naming a successor
  // and `jobs/<the successor's first eight characters>/state.json`, read now, names that successor. Anything else is an
  // ordinary exit. A read that fails puts the decision off (`Departing`).
  private async nextExits(
    candidates: readonly LiveSessionRecord[],
    verified: readonly LiveSessionRecord[],
    bySession: ReadonlyMap<SessionId, LiveSessionRecord>,
    now: number,
  ): Promise<{ handoffs: Map<SessionId, Park>; departing: Map<SessionId, Departing> }> {
    const handoffs = new Map(this.handoffs);
    const departing = new Map<SessionId, Departing>();
    const stillLive = new Set(verified.map((record) => `${record.pid}:${record.sessionId}`));
    for (const record of candidates) {
      const sessionId = record.sessionId as SessionId;
      if (stillLive.has(`${record.pid}:${sessionId}`) || bySession.has(sessionId) || handoffs.has(sessionId) || departing.has(sessionId)) continue;
      if (verified.some((other) => other.pid === record.pid && other.parkedJobId !== undefined)) continue; // parked in place: ←
      const since = this.departing.get(sessionId)?.since ?? now;
      // The transcript decides at once: unreadable, not the store's, or not ending with the row, an ordinary exit
      let successor: SessionId | null;
      try {
        successor = await this.endsWith(sessionId);
      } catch (error) {
        console.error(`[fs] cannot read how ${sessionId} ended; its exit is an ordinary one:`, error instanceof Error ? error.message : error);
        continue;
      }
      if (successor === null || successor === sessionId) continue;
      // The job's state as it is now, parsed by this read: the rule's precondition is the file, never the table's memory
      const jobId = successor.slice(0, 8);
      let found: 'read' | 'absent' | 'kept';
      try {
        found = await this.readJob(jobId);
      } catch (error) {
        console.error(`[fs] cannot read the job state ${jobId} for ${sessionId}'s exit:`, error instanceof Error ? error.message : error);
        found = 'kept';
      }
      if (found === 'kept') {
        if (now - since <= PARK_RESOLVE_MS) departing.set(sessionId, { record, since, jobId }); // custody, tried again
        continue;
      }
      if (found === 'absent' || this.jobs.get(jobId)?.sessionId !== successor) continue;
      handoffs.set(sessionId, { sessionId, jobId, at: since, worked: false, record, successor });
    }
    return { handoffs, departing };
  }

  // A job state read for a park: a failure is that park's (it names nothing for this read), never the whole read's.
  private async tryReadJob(jobId: string): Promise<void> {
    try {
      await this.readJob(jobId);
    } catch (error) {
      console.error(`[fs] cannot read the job state ${jobId}:`, error instanceof Error ? error.message : error);
    }
  }

  private holderFor(record: LiveSessionRecord, sessionId: SessionId): Holder {
    switch (record.kind) {
      case 'interactive':
      case undefined: // a record too old to say: only an interactive start writes one without a kind
        return { kind: 'terminal', pid: record.pid };
      case 'bg':
        return { kind: 'background_job', pid: record.pid, jobId: record.jobId ?? this.jobFor(sessionId)?.jobId ?? null };
      case 'daemon':
      case 'daemon-worker':
        return { kind: 'background_job', pid: record.pid, jobId: null };
      default:
        // A kind this build does not know, with a live pid, still holds the session: X6's launch refusal must hold for
        // a process MAWS cannot classify. Not a terminal badge, since nothing says it is one.
        if (!this.unknownKinds.has(record.kind)) {
          this.unknownKinds.add(record.kind);
          console.warn(`[fs] registry record ${record.pid} has kind ${JSON.stringify(record.kind)}, unknown to this build; holding as a background job`);
        }
        return { kind: 'background_job', pid: record.pid, jobId: record.jobId ?? null };
    }
  }

  private jobFor(sessionId: SessionId): { jobId: string; state: JobState } | null {
    for (const [jobId, state] of this.jobs) if (state.sessionId === sessionId) return { jobId, state };
    return null;
  }
}

// A job state with its named optional fields that do not have the type MAWS names them with left out: the engine's file is
// loose, and engine 2.1.333 writes `updatedAt` as an ISO string (board 940's M0 fixtures), which would otherwise fail the
// whole job and leave its session id unread.
const JOB_REQUIRED: ReadonlySet<string> = new Set(['state', 'sessionId']);
function fitJob(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const fitted: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const [key, schema] of Object.entries(JobStateSchema.shape)) {
    if (!JOB_REQUIRED.has(key) && key in fitted && !schema.safeParse(fitted[key]).success) delete fitted[key];
  }
  return fitted;
}

const isCustody = (holder: Holder): boolean => holder.kind === 'background_job' && holder.pid === null;
const pairKey = (sessionId: SessionId, successor: SessionId) => `${sessionId}\0${successor}`;

function sameHolder(a: Holder, b: Holder): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// `kill(pid, 0)`: delivered means alive, EPERM means alive under another user; anything else means gone.
function isAlive(pid: number): boolean {
  if (!(pid > 0)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const TICKS = /^\d+$/;
// The 22nd field of `<proc>/<pid>/stat`, counted after the name, which may hold spaces and parentheses. One that cannot be
// read leaves it to liveness, asked again since the process may have ended meanwhile.
async function startedAtTicks(proc: string, pid: number, ticks: string): Promise<boolean> {
  try {
    const fields = await readFile(join(proc, String(pid), 'stat'), 'utf8');
    return fields.slice(fields.lastIndexOf(')') + 2).split(' ')[19] === ticks;
  } catch {
    return isAlive(pid);
  }
}

// One batched `ps -o pid=,lstart= -p a,b,c` under the engine's own environment (`LC_ALL=C TZ=UTC`, nothing inherited).
// Dead pids are simply absent from the output, so the exit code is not consulted; null when ps could not run.
function startTokens(ps: string, pids: number[]): Promise<Map<number, string> | null> {
  return new Promise((resolve) => {
    execFile(ps, ['-o', 'pid=,lstart=', '-p', pids.join(',')], { env: { LC_ALL: 'C', TZ: 'UTC' }, timeout: 5_000 }, (error, stdout) => {
      if (error && (typeof (error as NodeJS.ErrnoException).code === 'string' || error.killed)) {
        console.error(`[fs] ${ps} failed; holders fall back to liveness alone:`, error.message);
        resolve(null);
        return;
      }
      const tokens = new Map<number, string>();
      for (const line of stdout.split('\n')) {
        const match = /^\s*(\d+)\s+(.*)$/.exec(line);
        if (match) tokens.set(Number(match[1]), match[2].trim()); // macOS pads the token with trailing spaces
      }
      resolve(tokens);
    });
  });
}

// A directory as the engine keys it: realpath, NFC-normalised; a path that no longer resolves compares as written.
async function canonicalDirectory(path: string): Promise<string> {
  try {
    return (await realpath(path)).normalize('NFC');
  } catch {
    return path.normalize('NFC');
  }
}

async function listNames(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}
