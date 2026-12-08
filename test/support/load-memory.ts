// The load diagnostics' memory section (MAWS #1048; e2e/support/load-diag.ts): whether `mawsd` and the engine host give
// physical memory back. At each point, for each role at once: the process's regions by category from `footprint`; the
// probe's memory reading (src/shared/perf/load-probe.ts: V8's own statistics around its last-resort collection), waited
// for as its artifact; the regions again as soon as the artifact appears, and once more REGION_LATE_MS after that. Each
// step names the pid it read and when, the process the role's newest probe line file names then, so a reading of a
// process that replaced another is told apart. A step that fails is kept as failed, with its reason; nothing throws.
//
// `footprint -f bytes --swapped -p <pid>` prints a section per process: a header `<name> [<pid>]: … Footprint: <n> B …`,
// a column line (Dirty, Swapped, Clean, Reclaimable, Regions, Category; Swapped is the part of Dirty compressed or
// swapped out), a row per category with a TOTAL row, and under "Auxiliary data" the kernel's `phys_footprint` and its
// peak (`man footprint`). The text is kept, with every path in it cut to its base name (DL-12: a mapped file's or a
// binary's path names the machine it ran on), and parsed beside it where its rows fit its own column line; a parse that
// cannot be made says why and leaves the text standing. The idle collector's own lines (src/shared/host/idle-collect.ts)
// from each role's log around the point are kept too, since one of its collections can land between two readings.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const REGION_TOOL = '/usr/bin/footprint';
export const regionArgs = (pid: number): string[] => ['-f', 'bytes', '--swapped', '-p', String(pid)];
export const MEMORY_ROLES = ['mawsd', 'engine-host'] as const;
export const REGION_LATE_MS = 60_000;
export const REQUEST_TIMEOUT_MS = 60_000; // the probe's period, its collection and its 10 s late reading, with room
export const IDLE_LINES_BEFORE_MS = 120_000; // the idle collector's lines kept from this long before a point begins
export const LIVE_WITHIN_MS = 10_000; // a line file written this recently is a running probe's (the diagnostics' period is 1 s)

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** `text` with every path cut to its base name: from a token holding a `/` to the end of its line, `…/<what follows the last />`. */
export function withoutPaths(text: string): string {
  return text.replace(/(^|[ \t])\S*\/[^\n]*/gm, (whole, lead: string) => `${lead}…/${whole.slice(whole.lastIndexOf('/') + 1)}`);
}

export type RegionRow = { category: string } & Record<string, number | string | null>;
export interface Regions {
  pid: number;
  footprint: number; // the section header's, in bytes
  columns: string[]; // the numeric columns as printed, lower case: dirty, swapped, clean, reclaimable, regions
  rows: RegionRow[]; // as printed (by dirty bytes, the tool's default order), the TOTAL row apart
  total: RegionRow | null;
  auxiliary: Record<string, number>; // phys_footprint and phys_footprint_peak, in bytes
  unparsed: string[]; // lines of the section that fit no row
  rowsAgree: boolean | null; // the rows' dirty bytes sum to the TOTAL row's; null without either
}

const HEADER = /^(.*) \[(\d+)\]:.*\bFootprint: (\d+) B/;
const RULE = /^\s*[-=]+(\s+[-=]+)*\s*$/;
const AUXILIARY = /^\s*([A-Za-z_][\w ]*?):\s*(\d+) B\s*$/;

// A table row: one number for each column before Category (a byte count may carry its ` B`; Regions may be blank), the
// rest of the line its category
function rowOf(line: string, columns: readonly string[]): RegionRow | null {
  let rest = line;
  const row: Record<string, number | null> = {};
  for (const column of columns) {
    const cell = /^\s*(\d+)(?: B)?(?=\s)/.exec(rest);
    if (cell === null && column !== 'regions') return null;
    row[column] = cell === null ? null : Number(cell[1]);
    if (cell !== null) rest = rest.slice(cell[0].length);
  }
  const category = rest.trim();
  return category === '' ? null : { ...row, category };
}

/** `pid`'s section of footprint's text, parsed (see the header), or why it could not be. */
export function parseRegions(text: string, pid: number): Regions | { failed: string } {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => Number(HEADER.exec(line)?.[2]) === pid);
  if (start === -1) return { failed: `no section for pid ${pid}` };
  const next = lines.findIndex((line, i) => i > start && HEADER.test(line));
  const section = lines.slice(start + 1, next === -1 ? lines.length : next);
  const head = section.findIndex((line) => /\bDirty\b/.test(line) && /\bCategory\s*$/.test(line));
  if (head === -1) return { failed: 'no column line (Dirty … Category)' };
  const names = section[head]!.trim().split(/\s+/).map((name) => name.replace(/[()]/g, '').toLowerCase());
  const columns = names.slice(0, -1);
  const rows: RegionRow[] = [];
  const auxiliary: Record<string, number> = {};
  const unparsed: string[] = [];
  let total: RegionRow | null = null;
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
    if (row === null) unparsed.push(line);
    else if (row.category === 'TOTAL') total = row;
    else rows.push(row);
  }
  if (rows.length === 0) return { failed: `no row fits the columns ${columns.join(', ')}` };
  const dirty = (row: RegionRow) => row.dirty;
  const rowsAgree = total === null || typeof dirty(total) !== 'number' ? null : rows.reduce((sum, row) => sum + (typeof dirty(row) === 'number' ? (dirty(row) as number) : 0), 0) === dirty(total);
  return { pid, footprint: Number(HEADER.exec(lines[start]!)![3]), columns, rows, total, auxiliary, unparsed, rowsAgree };
}

/** A region reading: the pid read and when, then footprint's text (paths cut) parsed beside it, or why there is none. */
export interface RegionStep {
  at: number;
  pid: number | null;
  ms?: number; // the tool's run
  exit?: number | null;
  text?: string;
  stderr?: string;
  parsed?: Regions | { failed: string };
  failed?: string;
}

/** footprint's regions of `pid`; never throws. */
export function regionReading(pid: number | null, tool: string = REGION_TOOL): Promise<RegionStep> {
  const at = Date.now();
  if (pid === null) return Promise.resolve({ at, pid, failed: 'no live process of the role in the probe directory' });
  if (!existsSync(tool)) return Promise.resolve({ at, pid, failed: 'no footprint reader on this machine' });
  return new Promise((resolve) => {
    execFile(tool, regionArgs(pid), { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1_048_576 }, (error, stdout, stderr) => {
      const ms = Date.now() - at;
      const exit = error === null ? 0 : typeof error.code === 'number' ? error.code : null;
      const text = withoutPaths(stdout ?? '');
      const err = withoutPaths(stderr ?? '');
      // what it printed is read whatever its exit: a non-zero one only says it found none of the pids
      if (text.trim() === '') return resolve({ at, pid, ms, exit, stderr: err, failed: error === null ? 'footprint printed nothing' : withoutPaths(reason(error)) });
      let parsed: Regions | { failed: string };
      try {
        parsed = parseRegions(text, pid);
      } catch (thrown) {
        parsed = { failed: `the parser threw: ${reason(thrown)}` };
      }
      resolve({ at, pid, ms, exit, text, stderr: err, parsed });
    });
  });
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * The role's process now: the pid of its most recently written line file (`<role>-<pid>.jsonl`) whose process is alive,
 * among those written within LIVE_WITHIN_MS (an older file's pid may be another program's by now).
 */
export function livePid(probeDir: string, role: string, alive: (pid: number) => boolean = isAlive, now = Date.now()): number | null {
  const pattern = new RegExp(`^${role}-(\\d+)\\.jsonl$`);
  const files = readdirSync(probeDir).flatMap((name) => {
    const match = pattern.exec(name);
    return match === null ? [] : [{ pid: Number(match[1]), written: statSync(join(probeDir, name)).mtimeMs }];
  });
  return files.filter((file) => now - file.written <= LIVE_WITHIN_MS).sort((a, b) => b.written - a.written).find((file) => alive(file.pid))?.pid ?? null;
}

/** The probe's memory reading of a role: when it was asked for, and its artifact whole with the pid that wrote it. */
export interface RequestStep {
  requestedAt: number;
  at?: number; // when the artifact was seen
  pid?: number;
  file?: string;
  artifact?: unknown;
  failed?: string;
}

/** Asks the role's probe for a memory reading and waits for the artifact it publishes; never throws. */
export async function requestMemory(probeDir: string, role: string, { timeoutMs = REQUEST_TIMEOUT_MS, pollMs = 250 } = {}): Promise<RequestStep> {
  const pattern = new RegExp(`^${role}-(\\d+)-\\d+\\.memory\\.json$`);
  const requestedAt = Date.now();
  const request = join(probeDir, `memory-request-${role}`);
  try {
    const before = new Set(readdirSync(probeDir).filter((name) => pattern.test(name)));
    writeFileSync(request, '');
    for (;;) {
      const found = readdirSync(probeDir).find((name) => pattern.test(name) && !before.has(name));
      if (found !== undefined) {
        const at = Date.now();
        const pid = Number(pattern.exec(found)![1]);
        try {
          return { requestedAt, at, pid, file: found, artifact: JSON.parse(readFileSync(join(probeDir, found), 'utf8')) };
        } catch (error) {
          return { requestedAt, at, pid, file: found, failed: `the artifact did not parse: ${reason(error)}` };
        }
      }
      if (Date.now() - requestedAt > timeoutMs) {
        const claimed = !existsSync(request);
        rmSync(request, { force: true }); // unclaimed, it is taken back, so no later step finds it served
        return { requestedAt, failed: `${claimed ? 'claimed, but no artifact' : 'not claimed'} within ${timeoutMs / 1_000} s` };
      }
      await sleep(pollMs);
    }
  } catch (error) {
    return { requestedAt, failed: withoutPaths(reason(error)) };
  }
}

// A log line of the idle collector (`<ISO time> [prefix] idle: collected …` or `… idle: the collection failed: …`)
const IDLE_LINE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) (?:\[[^\]]+\] )*(idle: (?:collected|the collection failed)\b.*)$/;

/** The idle collector's lines in a log's text, with their times, from `from` to `to`. */
export function idleCollections(text: string, from: number, to: number): { at: number; line: string }[] {
  return text.split('\n').flatMap((line) => {
    const match = IDLE_LINE.exec(line);
    const at = match === null ? NaN : Date.parse(match[1]!);
    return match !== null && at >= from && at <= to ? [{ at, line: match[2]! }] : [];
  });
}

const readLogs = (paths: readonly string[]): string => paths.map((path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')).join('\n');

export interface MemoryRole {
  before: RegionStep; // (a)
  request: RequestStep; // (b)
  after: RegionStep; // (c) as soon as the artifact appeared (or the request gave up)
  late: RegionStep; // (d) REGION_LATE_MS after (c)
  idleCollections: { at: number; line: string }[] | { failed: string };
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
  tool?: string; // REGION_TOOL
  lateMs?: number; // REGION_LATE_MS
  requestTimeoutMs?: number; // REQUEST_TIMEOUT_MS
  pollMs?: number;
}

async function region(probeDir: string, role: string, tool: string | undefined): Promise<RegionStep> {
  let pid: number | null;
  try {
    pid = livePid(probeDir, role);
  } catch (error) {
    return { at: Date.now(), pid: null, failed: withoutPaths(reason(error)) };
  }
  return regionReading(pid, tool);
}

async function memoryOfRole(role: string, o: MemoryPointInput): Promise<Omit<MemoryRole, 'idleCollections'>> {
  const before = await region(o.probeDir, role, o.tool);
  const request = await requestMemory(o.probeDir, role, { timeoutMs: o.requestTimeoutMs, pollMs: o.pollMs });
  const after = await region(o.probeDir, role, o.tool);
  await sleep(after.at + (o.lateMs ?? REGION_LATE_MS) - Date.now());
  const late = await region(o.probeDir, role, o.tool);
  return { before, request, after, late };
}

/** One point of the memory section, every role read at once (see the header); never throws. */
export async function memoryPoint(o: MemoryPointInput): Promise<MemoryPoint> {
  const startedAt = Date.now();
  const roles = o.roles ?? MEMORY_ROLES;
  const read = await Promise.all(roles.map((role) => memoryOfRole(role, o)));
  const endedAt = Date.now();
  const idle = (role: string): MemoryRole['idleCollections'] => {
    try {
      return idleCollections(readLogs(o.logs[role] ?? []), startedAt - IDLE_LINES_BEFORE_MS, endedAt);
    } catch (error) {
      return { failed: withoutPaths(reason(error)) };
    }
  };
  return { point: o.point, launch: o.launch, startedAt, endedAt, roles: Object.fromEntries(roles.map((role, i) => [role, { ...read[i]!, idleCollections: idle(role) }])) };
}
