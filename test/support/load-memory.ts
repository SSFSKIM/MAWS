// The load diagnostics' memory section (MAWS #1048; e2e/support/load-diag.ts): whether `mawsd` and the engine host give
// physical memory back. At each point, for each role at once: the process's regions by category from `footprint`; the
// probe's memory reading (src/shared/perf/load-probe.ts: V8's own statistics around its last-resort collection), asked
// for under an id of its own and waited for as the artifact that carries that id; the regions again as soon as it
// appears, and once more REGION_LATE_MS after that. A step that fails is kept as failed, with a code; nothing throws.
//
// The role's process is the newest of its probe line files written in the last LIVE_WITHIN_MS whose process started no
// later than its last line (the machine sampler's check, ../../src/shared/perf/footprint.ts), so a pid another program
// took since is never read as the role. Its start, as `ps` reads it, is on each region reading, and is read again once
// footprint has answered: a reading whose process ended or changed under it is refused.
//
// `footprint -f bytes --swapped -p <pid>` prints a section per process: a header `<name> [<pid>]: … Footprint: <n> B …`,
// a column line (Dirty, Swapped, Clean, Reclaimable, Regions, Category; Swapped is the part of Dirty compressed or
// swapped out), a row per category, a TOTAL row, and under "Auxiliary data" the kernel's `phys_footprint` and its peak
// (`man footprint`). A run that failed (an exit, a timeout, a signal, a full buffer) is refused whatever it printed,
// and so is a table without its TOTAL row or its phys_footprint, which is one cut short.
//
// What the section records leaves the machine (DL-12): numbers, footprint's own fixed category names (a row's path or
// binary name dropped, rows of one category summed), and failure codes. footprint's text and stderr, whole, and the idle
// collector's log lines go to the `raw` sink alone, which the diagnostic writes where nothing uploads it.
import { execFile, type ExecFileException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { machineCandidates, parseStarts, PS_TOOL, startArgs, verifiedProcesses } from '../../src/shared/perf/footprint';

export const REGION_TOOL = '/usr/bin/footprint';
export const regionArgs = (pid: number): string[] => ['-f', 'bytes', '--swapped', '-p', String(pid)];
export const MEMORY_ROLES = ['mawsd', 'engine-host'] as const;
export const REGION_LATE_MS = 60_000;
export const REQUEST_TIMEOUT_MS = 60_000; // the probe's period, its collection and its 10 s late reading, with room
export const IDLE_LINES_BEFORE_MS = 120_000; // the idle collector's lines kept from this long before a point begins
export const LIVE_WITHIN_MS = 10_000; // a line file written this recently is a running probe's (the diagnostics' period is 1 s)
const TOOL_TIMEOUT_MS = 60_000;
const TOOL_MAX_BYTES = 64 * 1_048_576;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const iso = (ms: number | null) => (ms === null ? 'none' : new Date(ms).toISOString());

// ---- footprint's table -----------------------------------------------------------------------------------------------

export type ParseFailure = 'no-section' | 'no-columns' | 'no-rows' | 'no-total' | 'no-phys-footprint' | 'parse-threw';
export type RegionRow = { category: string; rows: number } & Record<string, number | string | null>;
export interface Regions {
  footprint: number; // the section header's, in bytes
  columns: string[]; // the numeric columns as printed, lower case: dirty, swapped, clean, reclaimable, regions
  categories: RegionRow[]; // by fixed category, in the order first printed (by dirty bytes), `rows` the rows summed
  total: Record<string, number | null>;
  auxiliary: Record<string, number>; // phys_footprint and phys_footprint_peak, in bytes
  unparsed: number; // lines of the section that fit no row
  rowsAgree: boolean; // the rows' dirty bytes sum to the TOTAL row's
}

/**
 * A printed category as footprint's fixed name alone: a path and what follows it dropped, a binary's segment without its
 * binary, a mapped file without its name; `other` for anything past that.
 */
export function fixedCategory(printed: string): string {
  const head = printed.replace(/(^|\s)\S*\/.*$/, '').trim();
  const segment = /^(__[A-Z0-9_]+)(\s|$)/.exec(head);
  if (segment !== null) return segment[1]!;
  if (/^mapped file(\s|$)/.test(head)) return 'mapped file';
  return /^[A-Za-z0-9 _()".,:+-]{1,80}$/.test(head) ? head : 'other';
}

const HEADER = /^(.*) \[(\d+)\]:.*\bFootprint: (\d+) B/;
const RULE = /^\s*[-=]+(\s+[-=]+)*\s*$/;
const AUXILIARY = /^\s*([a-z_]+):\s*(\d+) B\s*$/;

// A table row: one number for each column before Category (a byte count may carry its ` B`; Regions may be blank), the
// rest of the line its category as printed
function rowOf(line: string, columns: readonly string[]): { printed: string; cells: Record<string, number | null> } | null {
  let rest = line;
  const cells: Record<string, number | null> = {};
  for (const column of columns) {
    const cell = /^\s*(\d+)(?: B)?(?=\s)/.exec(rest);
    if (cell === null && column !== 'regions') return null;
    cells[column] = cell === null ? null : Number(cell[1]);
    if (cell !== null) rest = rest.slice(cell[0].length);
  }
  const printed = rest.trim();
  return printed === '' ? null : { printed, cells };
}

/** `pid`'s section of footprint's text, parsed (see the header), or why it could not be. */
export function parseRegions(text: string, pid: number): Regions | { failed: ParseFailure } {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => Number(HEADER.exec(line)?.[2]) === pid);
  if (start === -1) return { failed: 'no-section' };
  const next = lines.findIndex((line, i) => i > start && HEADER.test(line));
  const section = lines.slice(start + 1, next === -1 ? lines.length : next);
  const head = section.findIndex((line) => /\bDirty\b/.test(line) && /\bCategory\s*$/.test(line));
  const names = head === -1 ? [] : section[head]!.trim().split(/\s+/).map((name) => name.replace(/[()]/g, '').toLowerCase());
  const columns = names.slice(0, -1);
  if (!columns.includes('dirty') || !columns.every((name) => /^[a-z]+$/.test(name))) return { failed: 'no-columns' };
  const byCategory = new Map<string, RegionRow>();
  const auxiliary: Record<string, number> = {};
  let unparsed = 0;
  let rowsDirty = 0;
  let total: Record<string, number | null> | null = null;
  let inAuxiliary = false;
  for (const line of section.slice(head + 1)) {
    if (line.trim() === '' || RULE.test(line)) continue;
    if (/^\s*Auxiliary data:\s*$/.test(line)) {
      inAuxiliary = true;
      continue;
    }
    const aux = inAuxiliary ? AUXILIARY.exec(line) : null;
    if (aux !== null) {
      auxiliary[aux[1]!] = Number(aux[2]);
      continue;
    }
    const row = inAuxiliary ? null : rowOf(line, columns);
    if (row === null) unparsed += 1;
    else if (row.printed === 'TOTAL') total = row.cells;
    else {
      rowsDirty += row.cells.dirty ?? 0;
      const category = fixedCategory(row.printed);
      const kept = byCategory.get(category) ?? ({ category, rows: 0, ...Object.fromEntries(columns.map((c) => [c, null])) } as RegionRow);
      kept.rows += 1;
      for (const column of columns) if (row.cells[column] !== null) kept[column] = ((kept[column] as number | null) ?? 0) + row.cells[column]!;
      byCategory.set(category, kept);
    }
  }
  if (byCategory.size === 0) return { failed: 'no-rows' };
  if (total === null) return { failed: 'no-total' };
  if (auxiliary.phys_footprint === undefined) return { failed: 'no-phys-footprint' };
  return { footprint: Number(HEADER.exec(lines[start]!)![3]), columns, categories: [...byCategory.values()], total, auxiliary, unparsed, rowsAgree: rowsDirty === total.dirty };
}

// ---- the role's process ----------------------------------------------------------------------------------------------

export interface RoleProcess {
  pid: number;
  start: number; // its start as `ps` reads it, ms since the epoch (whole seconds)
}
export type IdentityFailure = 'no-probe-line' | 'unverified';

/** Each pid's start as `ps -o pid=,lstart=` prints it (the machine sampler's read); a pid it did not print is absent. */
export function processStarts(pids: readonly number[], ps: string = PS_TOOL): Promise<Map<number, number>> {
  return new Promise((resolve) => {
    execFile(ps, startArgs([...new Set(pids)]), { encoding: 'utf8', timeout: 10_000, env: { LC_ALL: 'C', TZ: 'UTC' } }, (_error, text) => resolve(parseStarts(text ?? '')));
  });
}

/** The role's process now (see the header), with its start; or why there is none. */
export async function liveProcess(probeDir: string, role: string, { ps = PS_TOOL, now = Date.now() }: { ps?: string; now?: number } = {}): Promise<RoleProcess | { failed: IdentityFailure }> {
  const candidates = machineCandidates(probeDir).filter((c) => c.parent === null && c.role === role && now - c.at <= LIVE_WITHIN_MS);
  if (candidates.length === 0) return { failed: 'no-probe-line' };
  const starts = await processStarts(candidates.map((c) => c.pid), ps);
  const verified = new Set(verifiedProcesses(candidates, starts).map((p) => p.pid));
  const newest = candidates.filter((c) => verified.has(c.pid)).sort((a, b) => b.at - a.at)[0];
  return newest === undefined ? { failed: 'unverified' } : { pid: newest.pid, start: starts.get(newest.pid)! };
}

// ---- a region reading ------------------------------------------------------------------------------------------------

export type RegionFailure = IdentityFailure | 'no-reader' | 'tool-unstartable' | 'tool-exit' | 'tool-timeout' | 'tool-signal' | 'output-too-large' | 'no-output' | 'process-changed' | ParseFailure;

/** A region reading: the process read, its start and when; footprint's table parsed, or the code of why there is none. */
export interface RegionStep {
  at: number;
  pid: number | null;
  start: number | null;
  ms?: number; // the tool's run
  exit?: number | null;
  signal?: string | null;
  regions?: Regions;
  failed?: RegionFailure;
}

export interface RegionTools {
  footprint?: string; // REGION_TOOL
  ps?: string; // PS_TOOL
  timeoutMs?: number;
  maxBytes?: number;
}

// What a run of the tool that went wrong is, by how it ended
function toolFailure(error: ExecFileException | null): RegionFailure | null {
  if (error === null) return null;
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'output-too-large';
  if (error.killed) return 'tool-timeout'; // the run's own timeout ended it
  if (error.signal) return 'tool-signal';
  return typeof error.code === 'number' ? 'tool-exit' : 'tool-unstartable';
}

/** footprint's regions of the role's process; footprint's text and stderr, whole, to `raw` alone. Never throws. */
export async function regionReading(found: RoleProcess | { failed: IdentityFailure }, tools: RegionTools = {}, raw?: (header: string, body: string) => void): Promise<RegionStep> {
  const at = Date.now();
  if ('failed' in found) return { at, pid: null, start: null, failed: found.failed };
  const { pid, start } = found;
  const tool = tools.footprint ?? REGION_TOOL;
  if (!existsSync(tool)) return { at, pid, start, failed: 'no-reader' };
  const run = await new Promise<{ error: ExecFileException | null; stdout: string; stderr: string }>((resolve) => {
    execFile(tool, regionArgs(pid), { encoding: 'utf8', timeout: tools.timeoutMs ?? TOOL_TIMEOUT_MS, maxBuffer: tools.maxBytes ?? TOOL_MAX_BYTES }, (error, stdout, stderr) => resolve({ error, stdout: stdout ?? '', stderr: stderr ?? '' }));
  });
  const ms = Date.now() - at;
  const exit = run.error === null ? 0 : typeof run.error.code === 'number' ? run.error.code : null;
  const signal = run.error?.signal ?? null;
  const done = { at, pid, start, ms, exit, signal };
  const failed = toolFailure(run.error);
  raw?.(`pid ${pid}, start ${iso(start)}, at ${iso(at)}, ${ms} ms, exit ${exit ?? 'none'}, signal ${signal ?? 'none'}${failed === null ? '' : `, ${failed}`}`, `${run.stdout}\n--- stderr\n${run.stderr}`);
  if (failed !== null) return { ...done, failed };
  // the process under the pid still the one that was verified, through the whole reading
  if ((await processStarts([pid], tools.ps)).get(pid) !== start) return { ...done, failed: 'process-changed' };
  if (run.stdout.trim() === '') return { ...done, failed: 'no-output' };
  let parsed: Regions | { failed: ParseFailure };
  try {
    parsed = parseRegions(run.stdout, pid);
  } catch {
    parsed = { failed: 'parse-threw' };
  }
  return 'failed' in parsed ? { ...done, failed: parsed.failed } : { ...done, regions: parsed };
}

// ---- the probe's memory reading --------------------------------------------------------------------------------------

export type RequestFailure = 'request-unwritable' | 'not-claimed' | 'claimed-no-reply' | 'reply-unreadable' | 'reply-mismatch' | 'probe-dir-unreadable';

/** The probe's memory reading of a role: its request's id and when it was asked for, and the artifact that carries the id, whole, with the pid that wrote it. */
export interface RequestStep {
  requestedAt: number;
  id: string;
  at?: number; // when the artifact was seen
  pid?: number;
  artifact?: unknown;
  failed?: RequestFailure;
}

/** Asks the role's probe for a memory reading under a new id and waits for the artifact that carries it; never throws. */
export async function requestMemory(probeDir: string, role: string, { timeoutMs = REQUEST_TIMEOUT_MS, pollMs = 250 }: { timeoutMs?: number; pollMs?: number } = {}): Promise<RequestStep> {
  const id = randomUUID();
  const reply = new RegExp(`^${role}-(\\d+)-\\d+\\.${id}\\.memory\\.json$`);
  const request = join(probeDir, `memory-request-${role}`);
  const requestedAt = Date.now();
  try {
    writeFileSync(`${request}.next`, id); // whole when the probe meets it: it reads the id before it claims
    renameSync(`${request}.next`, request);
  } catch {
    return { requestedAt, id, failed: 'request-unwritable' };
  }
  try {
    for (;;) {
      const found = readdirSync(probeDir).find((name) => reply.test(name));
      if (found !== undefined) {
        const at = Date.now();
        const pid = Number(reply.exec(found)![1]);
        let artifact: unknown;
        try {
          artifact = JSON.parse(readFileSync(join(probeDir, found), 'utf8'));
        } catch {
          return { requestedAt, id, at, pid, failed: 'reply-unreadable' };
        }
        return (artifact as { request?: unknown } | null)?.request === id ? { requestedAt, id, at, pid, artifact } : { requestedAt, id, at, pid, failed: 'reply-mismatch' };
      }
      if (Date.now() - requestedAt > timeoutMs) {
        const claimed = !existsSync(request);
        rmSync(request, { force: true }); // unclaimed, it is taken back; a reply to it later carries its own id
        return { requestedAt, id, failed: claimed ? 'claimed-no-reply' : 'not-claimed' };
      }
      await sleep(pollMs);
    }
  } catch {
    return { requestedAt, id, failed: 'probe-dir-unreadable' };
  }
}

// ---- the idle collector's lines --------------------------------------------------------------------------------------

export type IdleCollection = { at: number; kind: 'collected'; entry: 'idle' | 'quiet'; ms: number; heapMiB: [number, number]; usedMiB: [number, number] } | { at: number; kind: 'failed' | 'other' };

// A log line of the idle collector (src/shared/host/idle-collect.ts), `<ISO time> [prefix] idle: …`
const IDLE_LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) (?:\[[^\]]+\] )*idle: (.*)$/;
const COLLECTED = /^collected in (\d+) ms, heap ([\d.]+) to ([\d.]+) MiB \(used ([\d.]+) to ([\d.]+)\)(, after \d+ s with no activity)?/;

/**
 * The idle collector's lines in a log's text from `from` to `to`, as numbers: a collection's, a failure, or another line
 * of its (a diagnosis), by kind alone.
 */
export function idleCollections(text: string, from: number, to: number): IdleCollection[] {
  return text.split('\n').flatMap((line): IdleCollection[] => {
    const match = IDLE_LINE.exec(line);
    const at = match === null ? NaN : Date.parse(match[1]!);
    if (match === null || !(at >= from && at <= to)) return [];
    const c = COLLECTED.exec(match[2]!);
    if (c !== null) return [{ at, kind: 'collected', entry: c[6] === undefined ? 'idle' : 'quiet', ms: Number(c[1]), heapMiB: [Number(c[2]), Number(c[3])], usedMiB: [Number(c[4]), Number(c[5])] }];
    return [{ at, kind: match[2]!.startsWith('the collection failed') ? 'failed' : 'other' }];
  });
}

// The lines `idleCollections` reads, as the log has them, for the raw sink
const idleLines = (text: string, from: number, to: number): string[] =>
  text.split('\n').filter((line) => {
    const at = Date.parse(IDLE_LINE.exec(line)?.[1] ?? '');
    return at >= from && at <= to;
  });

// ---- a point ---------------------------------------------------------------------------------------------------------

export interface MemoryRole {
  before: RegionStep; // (a)
  request: RequestStep; // (b)
  after: RegionStep; // (c) as soon as the artifact appeared (or the request gave up)
  late: RegionStep; // (d) REGION_LATE_MS after (c)
  idleCollections: IdleCollection[] | { failed: 'log-unreadable' };
}

export interface MemoryPoint {
  point: string;
  launch: string;
  startedAt: number;
  endedAt: number;
  roles: Record<string, MemoryRole>;
}

export interface MemoryPointInput {
  point: string; // what the point follows
  launch: string; // the scene's launch, whose processes it reads
  probeDir: string;
  logs: Record<string, readonly string[]>; // each role's log files (the rotated one first), for the idle collector's lines
  roles?: readonly string[]; // MEMORY_ROLES
  tools?: RegionTools;
  lateMs?: number; // REGION_LATE_MS
  requestTimeoutMs?: number; // REQUEST_TIMEOUT_MS
  pollMs?: number;
  raw?: (entry: string) => void; // footprint's text and the idle collector's lines, whole, each entry under its label
}

async function memoryOfRole(role: string, o: MemoryPointInput): Promise<Omit<MemoryRole, 'idleCollections'>> {
  const region = async (step: string): Promise<RegionStep> => {
    let found: RoleProcess | { failed: IdentityFailure };
    try {
      found = await liveProcess(o.probeDir, role, { ps: o.tools?.ps });
    } catch {
      found = { failed: 'no-probe-line' };
    }
    return regionReading(found, o.tools, o.raw && ((header, body) => o.raw!(`=== ${o.launch} ${o.point} ${role} ${step}: ${header}\n${body}\n`)));
  };
  const before = await region('before');
  const request = await requestMemory(o.probeDir, role, { timeoutMs: o.requestTimeoutMs, pollMs: o.pollMs });
  const after = await region('after');
  await sleep(after.at + (o.lateMs ?? REGION_LATE_MS) - Date.now());
  const late = await region('late');
  return { before, request, after, late };
}

/** One point of the memory section, every role read at once (see the header); never throws. */
export async function memoryPoint(o: MemoryPointInput): Promise<MemoryPoint> {
  const startedAt = Date.now();
  const roles = o.roles ?? MEMORY_ROLES;
  const read = await Promise.all(roles.map((role) => memoryOfRole(role, o)));
  const endedAt = Date.now();
  const from = startedAt - IDLE_LINES_BEFORE_MS;
  const idle = (role: string): MemoryRole['idleCollections'] => {
    try {
      const text = (o.logs[role] ?? []).map((path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')).join('\n');
      o.raw?.(`=== ${o.launch} ${o.point} ${role} idle log: ${iso(from)} to ${iso(endedAt)}\n${idleLines(text, from, endedAt).join('\n')}\n`);
      return idleCollections(text, from, endedAt);
    } catch {
      return { failed: 'log-unreadable' };
    }
  };
  return { point: o.point, launch: o.launch, startedAt, endedAt, roles: Object.fromEntries(roles.map((role, i) => [role, { ...read[i]!, idleCollections: idle(role) }])) };
}
