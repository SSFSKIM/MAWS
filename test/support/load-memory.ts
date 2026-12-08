// The load diagnostics' memory section (MAWS #1048; e2e/support/load-diag.ts): whether `mawsd` and the engine host give
// physical memory back. At each point, for each role at once: the process's regions from `footprint`; the probe's memory
// reading (src/shared/perf/load-probe.ts: V8's own statistics around its last-resort collection), asked for under an id
// of its own and waited for as the artifact that carries that id; the regions again as soon as it appears, and once
// more REGION_LATE_MS after that. A step that fails is kept as failed, with a code; nothing throws.
//
// The role's process is the newest of its probe line files written in the last LIVE_WITHIN_MS whose process started in
// a second before its last line's: `ps` reads a start to the whole second, so a start in the line's own second may be a
// process begun after the line, under a pid the role's process left; a probe writes a line every second, so a new
// process is taken at its next. The start reads and the line files are the machine sampler's
// (../../src/shared/perf/footprint.ts). The start is on each region reading, and is read again once footprint has
// answered: a reading whose process ended or changed under it is refused.
//
// `footprint -f bytes --swapped -p <pid>` prints a section per process: a header `<name> [<pid>]: … Footprint: <n> B …`,
// a column line (Dirty, Swapped, Clean, Reclaimable, Regions, Category; Swapped is the part of Dirty compressed or
// swapped out), a row per category, a TOTAL row, and under "Auxiliary data" the kernel's `phys_footprint` and its peak
// (`man footprint`). A run that failed (an exit, a timeout, a signal, a full buffer) is refused whatever it printed,
// and so is a table without its TOTAL row or its phys_footprint, which is one cut short.
//
// What the section records leaves the machine (DL-12), so it holds numbers and codes alone, never a string a tool
// printed: footprint's rows summed into fixed buckets (bucketOf: VM tag 255, V8's pages under Chromium's allocator; tag
// 253, PartitionAlloc's; the other app-specific tags; malloc; the segments of mapped binaries; the rest), and the
// probe's reply as its known numeric fields (projectReply). footprint's text and stderr, the probe's reply and the idle
// collector's log lines go whole to the `raw` sink alone, which the diagnostic writes where nothing uploads it; a sink
// that fails is said in the record and stops nothing.
import { execFile, type ExecFileException } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { machineCandidates, parseStarts, PS_TOOL, startArgs } from '../../src/shared/perf/footprint';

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
const wholeSecond = (ms: number) => Math.floor(ms / 1_000) * 1_000;
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// ---- footprint's table -----------------------------------------------------------------------------------------------

export const BUCKETS = ['v8', 'partitionAlloc', 'otherAppTags', 'malloc', 'images', 'other'] as const;
export type Bucket = (typeof BUCKETS)[number];
const COLUMNS = ['dirty', 'swapped', 'clean', 'reclaimable', 'regions'] as const;
type Column = (typeof COLUMNS)[number];
export type Sizes = Record<Column, number | null>; // null: a column footprint did not print
export type BucketSizes = Sizes & { rows: number }; // `rows`: footprint's rows summed into it

// The app-specific tags, 240 to 255 (VM_MEMORY_APPLICATION_SPECIFIC_1 to _16): as the system's symbolication names them
// (`App-Specific Tag <n>`, tag 239 + n) or as a header does (`…APPLICATION_SPECIFIC_<n>`), or by number (`Memory Tag <n>`)
const APP_SPECIFIC = /app(?:lication)?[-_ ]?specific(?:[-_ ]tag)?[-_ ]?(\d+)\b/i;
const TAG_NUMBER = /\btag[ _#=]*(\d+)\b/i;

/** The bucket a printed category's row is summed into (see the header). */
export function bucketOf(printed: string): Bucket {
  const category = printed.trim();
  const app = APP_SPECIFIC.exec(category);
  const tag = app !== null ? (Number(app[1]) >= 1 && Number(app[1]) <= 16 ? 239 + Number(app[1]) : null) : Number(TAG_NUMBER.exec(category)?.[1] ?? NaN);
  if (tag !== null && tag >= 240 && tag <= 255) return tag === 255 ? 'v8' : tag === 253 ? 'partitionAlloc' : 'otherAppTags';
  if (/^MALLOC(?:_|\b)/i.test(category)) return 'malloc';
  if (/^__[A-Za-z]/.test(category)) return 'images';
  return 'other';
}

export type ParseFailure = 'no-section' | 'no-columns' | 'no-rows' | 'no-total' | 'no-phys-footprint' | 'parse-threw';
export interface Regions {
  footprint: number; // the section header's, in bytes
  buckets: Record<Bucket, BucketSizes>;
  total: Sizes; // the TOTAL row's
  physFootprint: number; // the kernel's ledger, in bytes
  physFootprintPeak: number | null;
  unparsed: number; // lines of the section that fit no row
  rowsAgree: boolean; // the rows' dirty bytes sum to the TOTAL row's
}

const HEADER = /^(.*) \[(\d+)\]:.*\bFootprint: (\d+) B/;
const RULE = /^\s*[-=]+(\s+[-=]+)*\s*$/;
const AUXILIARY = /^\s*([a-z_]+):\s*(\d+) B\s*$/;

// A table row: one number for each printed column before Category (a byte count may carry its ` B`; Regions may be
// blank), the rest of the line its category as printed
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

// A row's cells as the fixed sizes: a column footprint printed, its number (0 for a blank cell); one it did not, null
const sizesOf = (columns: readonly string[], cells: Record<string, number | null> = {}): Sizes => Object.fromEntries(COLUMNS.map((c) => [c, columns.includes(c) ? (cells[c] ?? 0) : null])) as Sizes;

/** `pid`'s section of footprint's text, parsed into the fixed buckets (see the header), or why it could not be. */
export function parseRegions(text: string, pid: number): Regions | { failed: ParseFailure } {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => Number(HEADER.exec(line)?.[2]) === pid);
  if (start === -1) return { failed: 'no-section' };
  const next = lines.findIndex((line, i) => i > start && HEADER.test(line));
  const section = lines.slice(start + 1, next === -1 ? lines.length : next);
  const head = section.findIndex((line) => /\bDirty\b/.test(line) && /\bCategory\s*$/.test(line));
  const columns = head === -1 ? [] : section[head]!.trim().split(/\s+/).slice(0, -1).map((name) => name.replace(/[()]/g, '').toLowerCase());
  if (!columns.includes('dirty')) return { failed: 'no-columns' };
  const buckets = Object.fromEntries(BUCKETS.map((b) => [b, { ...sizesOf(columns), rows: 0 }])) as Record<Bucket, BucketSizes>;
  const auxiliary: Record<string, number> = {};
  let rows = 0;
  let unparsed = 0;
  let rowsDirty = 0;
  let total: Sizes | null = null;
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
    else if (row.printed === 'TOTAL') total = sizesOf(columns, row.cells);
    else {
      rows += 1;
      const sizes = sizesOf(columns, row.cells);
      rowsDirty += sizes.dirty ?? 0;
      const into = buckets[bucketOf(row.printed)];
      into.rows += 1;
      for (const column of COLUMNS) if (sizes[column] !== null) into[column] = (into[column] ?? 0) + sizes[column]!;
    }
  }
  if (rows === 0) return { failed: 'no-rows' };
  if (total === null) return { failed: 'no-total' };
  if (auxiliary.phys_footprint === undefined) return { failed: 'no-phys-footprint' };
  return { footprint: Number(HEADER.exec(lines[start]!)![3]), buckets, total, physFootprint: auxiliary.phys_footprint, physFootprintPeak: auxiliary.phys_footprint_peak ?? null, unparsed, rowsAgree: rowsDirty === total.dirty };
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
  const newest = candidates
    .filter((c) => starts.has(c.pid) && starts.get(c.pid)! < wholeSecond(c.at)) // a second before its line's
    .sort((a, b) => b.at - a.at)[0];
  return newest === undefined ? { failed: 'unverified' } : { pid: newest.pid, start: starts.get(newest.pid)! };
}

// ---- a region reading ------------------------------------------------------------------------------------------------

export type RegionFailure = IdentityFailure | 'no-reader' | 'tool-unstartable' | 'tool-exit' | 'tool-timeout' | 'tool-signal' | 'output-too-large' | 'no-output' | 'process-changed' | ParseFailure;

/** A region reading: the process read, its start and when; footprint's table in buckets, or the code of why there is none. */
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

/**
 * footprint's regions of the role's process, in buckets; footprint's text and stderr, whole, to `raw` alone (which must
 * not throw: memoryPoint's guards it). Never throws.
 */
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

// The known numeric fields of a probe reading (process.memoryUsage() and V8's statistics), and V8's spaces by name
const MEMORY_USAGE = ['rss', 'heapTotal', 'heapUsed', 'external', 'arrayBuffers'];
const HEAP = ['total_heap_size', 'total_heap_size_executable', 'total_physical_size', 'total_available_size', 'used_heap_size', 'heap_size_limit', 'malloced_memory', 'peak_malloced_memory', 'does_zap_garbage', 'number_of_native_contexts', 'number_of_detached_contexts', 'total_global_handles_size', 'used_global_handles_size', 'external_memory'];
const SPACE = ['space_size', 'space_used_size', 'space_available_size', 'physical_space_size'];
const SPACE_NAMES = new Set(['read_only_space', 'new_space', 'old_space', 'code_space', 'shared_space', 'trusted_space', 'shared_trusted_space', 'new_large_object_space', 'large_object_space', 'code_large_object_space', 'shared_large_object_space', 'trusted_large_object_space', 'shared_trusted_large_object_space']);
const CODE = ['code_and_metadata_size', 'bytecode_and_metadata_size', 'external_script_source_size', 'cpu_profiler_metadata_size'];

export interface ReplyReading {
  at: number | null;
  memoryUsage: Record<string, number>;
  heap: Record<string, number>;
  spaces: ({ space_name: string } & Record<string, number | string>)[]; // space_name one of V8's, or `other`
  code: Record<string, number>;
}
export interface Reply {
  proc: number | null; // the probe's process start, ms since the epoch
  before: ReplyReading | null;
  collect: { ms: number } | { failed: 'collect-failed' };
  after: ReplyReading | null;
  late: ReplyReading | null;
}

const objectOf = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const numbersOf = (value: unknown, keys: readonly string[]): Record<string, number> => {
  const from = objectOf(value) ?? {};
  return Object.fromEntries(keys.flatMap((key) => (finite(from[key]) === null ? [] : [[key, from[key] as number]])));
};
const spaceOf = (value: unknown): ReplyReading['spaces'] => {
  const from = objectOf(value);
  if (from === null) return [];
  const name = typeof from.space_name === 'string' && SPACE_NAMES.has(from.space_name) ? from.space_name : 'other';
  return [{ space_name: name, ...numbersOf(from, SPACE) }];
};
const readingOf = (value: unknown): ReplyReading | null => {
  const from = objectOf(value);
  if (from === null) return null;
  return { at: finite(from.at), memoryUsage: numbersOf(from.memoryUsage, MEMORY_USAGE), heap: numbersOf(from.heap, HEAP), spaces: Array.isArray(from.spaces) ? from.spaces.flatMap(spaceOf) : [], code: numbersOf(from.code, CODE) };
};

/** A probe reply as the record keeps it: its known numbers alone, a collection that failed as a code (see the header). */
export function projectReply(reply: unknown): Reply {
  const from = objectOf(reply) ?? {};
  const ms = finite(objectOf(from.collect)?.ms);
  return { proc: finite(from.proc), before: readingOf(from.before), collect: ms === null ? { failed: 'collect-failed' } : { ms }, after: readingOf(from.after), late: readingOf(from.late) };
}

export type RequestFailure = 'request-unwritable' | 'not-claimed' | 'claimed-no-reply' | 'reply-unreadable' | 'reply-mismatch' | 'probe-dir-unreadable';

/** The probe's memory reading of a role: its request's id and when it was asked for, and the reply that carries the id, as its numbers, with the pid that wrote it. */
export interface RequestStep {
  requestedAt: number;
  id: string;
  at?: number; // when the reply was seen
  pid?: number;
  reading?: Reply;
  failed?: RequestFailure;
}

/**
 * Asks the role's probe for a memory reading under a new id and waits for the artifact that carries it; its text, whole,
 * to `raw` alone (which must not throw). Never throws.
 */
export async function requestMemory(probeDir: string, role: string, { timeoutMs = REQUEST_TIMEOUT_MS, pollMs = 250, raw }: { timeoutMs?: number; pollMs?: number; raw?: (body: string) => void } = {}): Promise<RequestStep> {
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
        let body: unknown;
        try {
          const text = readFileSync(join(probeDir, found), 'utf8');
          raw?.(text);
          body = JSON.parse(text);
        } catch {
          return { requestedAt, id, at, pid, failed: 'reply-unreadable' };
        }
        return objectOf(body)?.request === id ? { requestedAt, id, at, pid, reading: projectReply(body) } : { requestedAt, id, at, pid, failed: 'reply-mismatch' };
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
  after: RegionStep; // (c) as soon as the reply appeared (or the request gave up)
  late: RegionStep; // (d) REGION_LATE_MS after (c)
  idleCollections: IdleCollection[] | { failed: 'log-unreadable' };
}

export interface MemoryPoint {
  point: string;
  launch: string;
  startedAt: number;
  endedAt: number;
  raw: 'written' | 'raw-unwritable' | 'no-sink'; // whether every raw entry of the point reached the sink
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
  raw?: (entry: string) => void; // the tools' text whole, each entry under its label; one that throws is said, not passed on
}

async function memoryOfRole(role: string, o: MemoryPointInput, sink: (entry: string) => void): Promise<Omit<MemoryRole, 'idleCollections'>> {
  const label = (step: string) => `=== ${o.launch} ${o.point} ${role} ${step}`;
  const region = async (step: string): Promise<RegionStep> => {
    let found: RoleProcess | { failed: IdentityFailure };
    try {
      found = await liveProcess(o.probeDir, role, { ps: o.tools?.ps });
    } catch {
      found = { failed: 'no-probe-line' };
    }
    return regionReading(found, o.tools, (header, body) => sink(`${label(step)}: ${header}\n${body}\n`));
  };
  const before = await region('before');
  const request = await requestMemory(o.probeDir, role, { timeoutMs: o.requestTimeoutMs, pollMs: o.pollMs, raw: (body) => sink(`${label('request')}: the reply\n${body}\n`) });
  const after = await region('after');
  await sleep(after.at + (o.lateMs ?? REGION_LATE_MS) - Date.now());
  const late = await region('late');
  return { before, request, after, late };
}

/** One point of the memory section, every role read at once (see the header); never throws. */
export async function memoryPoint(o: MemoryPointInput): Promise<MemoryPoint> {
  const startedAt = Date.now();
  let raw: MemoryPoint['raw'] = o.raw === undefined ? 'no-sink' : 'written';
  const sink = (entry: string) => {
    if (o.raw === undefined) return;
    try {
      o.raw(entry);
    } catch {
      raw = 'raw-unwritable';
    }
  };
  const roles = o.roles ?? MEMORY_ROLES;
  const read = await Promise.all(roles.map((role) => memoryOfRole(role, o, sink)));
  const endedAt = Date.now();
  const from = startedAt - IDLE_LINES_BEFORE_MS;
  const idle = (role: string): MemoryRole['idleCollections'] => {
    try {
      const text = (o.logs[role] ?? []).map((path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')).join('\n');
      sink(`=== ${o.launch} ${o.point} ${role} idle log: ${iso(from)} to ${iso(endedAt)}\n${idleLines(text, from, endedAt).join('\n')}\n`);
      return idleCollections(text, from, endedAt);
    } catch {
      return { failed: 'log-unreadable' };
    }
  };
  const byRole = Object.fromEntries(roles.map((role, i) => [role, { ...read[i]!, idleCollections: idle(role) }]));
  return { point: o.point, launch: o.launch, startedAt, endedAt, raw, roles: byRole };
}
