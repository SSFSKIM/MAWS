// Where a conversation stands (RW6, contract X4; docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "What a
// machine states about a session"): `{name, mark}`, which a device compares with what it was told before, and with
// nothing else. `name`, this branch of the conversation; `mark`, the last row that reached it, whoever wrote it, null
// while a turn runs or anything waits to enter. Two equal points, neither with a null, say nothing was added between them.
//
// Read from the engine's transcript by whoever is asked: the engine host for a session it holds (conversation-point.ts),
// the machine's services for one it doesn't (services/sessions/point.ts). Both start from the file the engine host keeps
// beside the session's state, and what follows of it is the same whoever reads, so a point outlives the process that
// said it. What moves it:
// - a row that reaches the conversation moves the mark (`reaches`). Those left out are the engine's own notes of a turn
//   and the context it restates; a kind the list doesn't know counts, so a new one costs a question and hides nothing;
// - a rewind (`last-prompt` with `rewound`) and a move to another session (`continued-in`) make the name new, the move
//   until a row is added after it; so does a transcript that is no longer the file read before, or was rewritten where
//   it was read;
// - after each of these there is no mark until a row follows: the last one is the other branch's too, so a view that
//   shows it may not have seen the change.
// sminos reads a terminal's by the same rules (`sminos_point.py`); the two are never compared with each other.
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { open, readFile, type FileHandle } from 'node:fs/promises';
import * as z from 'zod';
import type { ConversationPoint } from './conversation';

export { ConversationPointSchema, UNSAID, type ConversationPoint } from './conversation';

/** The mark of a conversation nothing has reached. */
const EMPTY = 'empty';

/** What was read of a transcript: how far, and what stands there. */
export type PointRead = {
  /** The engine session whose transcript it is. */
  session: string;
  name: string;
  /** The file read (`dev:ino`), or '' where there was none. */
  file: string;
  /** Where the next read begins: past the last whole line. */
  offset: number;
  /** What stands right before `offset` (`tailOf`). */
  tail: string;
  /** The last row that reached the conversation, or ''. */
  last: string;
  /** The conversation went back, or the file became another, and no row followed yet. */
  cut: boolean;
  /** The session a move with no row after it names, or ''. */
  moved: string;
};

/**
 * What the engine host keeps of a session's point, `<userData>/engine-host/state/<appSessionId>.point.json`. `open` from
 * before anything could enter the conversation until all of it was seen in the transcript: a host that finds it so, with
 * the launch gone, cannot show that nothing was lost. `began`, that something entered under this file, so a transcript
 * that isn't there is missing rather than not begun.
 */
export const PointFileSchema = z.object({
  version: z.literal(1),
  launch: z.string(),
  open: z.boolean(),
  // A closed file survives a host handover or shutdown without an exit. Only an observed fault or Stop takes rest back.
  left: z.enum(['rest', 'stopped', 'fault']).optional(),
  began: z.boolean(),
  read: z.object({ session: z.string(), name: z.string(), file: z.string(), offset: z.number().int().nonnegative(), tail: z.string(), last: z.string(), cut: z.boolean(), moved: z.string() }),
});
export type PointFile = z.infer<typeof PointFileSchema>;

const digest = (...parts: string[]): string => createHash('sha256').update(parts.join('\n')).digest('base64url').slice(0, 32);

/** The first read of a session's transcript that nothing was kept of: the same name whoever begins. */
export const beginPoint = (session: string): PointRead => ({ session, name: digest('begin', session), file: '', offset: 0, tail: '', last: '', cut: false, moved: '' });

const QUIET_SYSTEM: ReadonlySet<unknown> = new Set([
  'turn_duration', 'stop_hook_summary', 'away_summary', 'api_error', 'api_metrics', 'informational', 'scheduled_task_fire', 'model_fallback', 'permission_retry',
]);
const QUIET_ATTACHMENTS: ReadonlySet<unknown> = new Set([
  'output_style', 'output_style_instructions', 'deferred_tools_record', 'deferred_tools_delta', 'environment', 'prompt_snapshot', 'date', 'date_change', 'model',
  'skill_listing', 'mcp_instructions_delta', 'instructions', 'tool_offer_record', 'session_context', 'agent_listing_delta', 'remote_session_change', 'auto_mode',
  'auto_mode_rules', 'auto_mode_exit', 'secondary_reminder_sent', 'task_reminder', 'silent_turn_reminder', 'critical_system_reminder', 'thinking_stripped',
  'workflow_size_guideline_change', 'advisor_tool', 'command_permissions', 'hook_success', 'hook_cancelled',
]);

type Row = Record<string, unknown>;
const parsed = (line: Buffer): Row | null => {
  try {
    const row = JSON.parse(line.toString('utf8')) as unknown;
    return typeof row === 'object' && row !== null && !Array.isArray(row) ? (row as Row) : null;
  } catch {
    return null;
  }
};

/** Whether a transcript record is a row that reached the conversation (a record with no uuid is no row of it). */
export function reaches(row: Row): boolean {
  if (typeof row.uuid !== 'string' || row.isSidechain === true || row.type === 'progress') return false;
  if (row.type === 'system') return !QUIET_SYSTEM.has(row.subtype);
  if (row.type !== 'attachment') return true;
  const attachment = (row.attachment ?? {}) as Row;
  return !QUIET_ATTACHMENTS.has(attachment.type) && attachment.hookEvent !== 'SessionStart';
}

const NEWLINE = 0x0a;
const SEAMS = [Buffer.from('"last-prompt"'), Buffer.from('"continued-in"')];

/** The whole line around `at` in `lines`, and where it begins. */
function lineAt(lines: Buffer, at: number): { from: number; line: Buffer } {
  const from = at === 0 ? 0 : lines.lastIndexOf(NEWLINE, at - 1) + 1;
  const to = lines.indexOf(NEWLINE, at);
  return { from, line: lines.subarray(from, to === -1 ? lines.length : to) };
}

/** `read` once the whole lines of `lines` follow it. Only the rewinds, the moves and the last row that counts are parsed. */
function follow(read: PointRead, lines: Buffer): PointRead {
  let last: { from: number; uuid: string } | null = null;
  for (let to = lines.length - 1; to > 0 && last === null; ) {
    const { from, line } = lineAt(lines, to - 1);
    const row = parsed(line);
    if (row !== null && reaches(row)) last = { from, uuid: row.uuid as string };
    to = from - 1;
  }
  const seams = new Map<number, Row>();
  for (const key of SEAMS) {
    for (let at = lines.indexOf(key); at !== -1; at = lines.indexOf(key, at + key.length)) {
      const { from, line } = lineAt(lines, at);
      const row = seams.has(from) ? null : parsed(line);
      if (row !== null && row.uuid === undefined) seams.set(from, row);
    }
  }
  let { name } = read;
  let moved = last === null ? read.moved : '';
  let cut = last === null && read.cut;
  for (const [from, row] of [...seams].sort(([a], [b]) => a - b)) {
    if (row.type === 'last-prompt' && row.rewound === true) {
      name = digest(name, 'rewind', String(row.leafUuid), String(row.cutUuid));
      cut ||= from > (last?.from ?? -1);
    } else if (row.type === 'continued-in' && typeof row.continuedInSessionId === 'string' && from > (last?.from ?? -1)) moved = row.continuedInSessionId;
  }
  return { ...read, name, last: last?.uuid ?? read.last, cut, moved, offset: read.offset + lines.length };
}

const CHUNK = 1 << 20;
const TAIL = 4096;

const before = async (handle: FileHandle, offset: number, length: number): Promise<Buffer> => {
  const bytes = Buffer.alloc(Math.min(offset, length));
  const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset - bytes.length);
  return bytes.subarray(0, bytesRead);
};
/** What stands right before the cursor: other bytes there, and what was read is no longer what the file holds. */
const tailOf = (bytes: Buffer): string => (bytes.length === 0 ? '' : createHash('sha256').update(bytes).digest('base64url'));

/**
 * `read` brought up to `path`'s last whole line; `saw`, whether a line past it names `row`. Null when there is no file to
 * read, though one was read before; `read` as it is when none was. A host taking over a journal can also look back
 * from `searchBefore` for an inherited row, one chunk per read; pass the remaining offset back on the next try.
 */
export async function advancePoint(path: string, read: PointRead, row: string | null = null, searchBefore = 0): Promise<{ read: PointRead; saw: boolean; searchBefore: number } | null> {
  let handle: FileHandle;
  try {
    handle = await open(path, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && read.file === '') return { read, saw: false, searchBefore: 0 };
    return null;
  }
  try {
    const { dev, ino, size } = await handle.stat();
    const file = `${dev}:${ino}`;
    let next: PointRead = { ...read, file };
    // another file, one cut back, or one written over: what stood is not shown to be in it
    let tail = await before(handle, read.offset, TAIL);
    const replaced = read.file !== '' && (read.file !== file || size < read.offset || tailOf(tail) !== read.tail);
    if (replaced) {
      next = { ...next, name: digest(read.name, 'replaced', file, read.tail), offset: 0, last: '', cut: false, moved: '' };
      tail = Buffer.alloc(0);
    }
    let saw = false;
    let rest = Buffer.alloc(0);
    for (let at = next.offset; ; ) {
      const chunk = Buffer.allocUnsafe(CHUNK);
      const { bytesRead } = await handle.read(chunk, 0, CHUNK, at);
      if (bytesRead === 0) break;
      at += bytesRead;
      const held = Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
      const whole = held.lastIndexOf(NEWLINE) + 1;
      if (whole > 0) {
        const lines = held.subarray(0, whole);
        next = follow(next, lines);
        tail = Buffer.from((lines.length < TAIL ? Buffer.concat([tail, lines]) : lines).subarray(-TAIL)); // of the bytes that were read, not of what stands there now
        saw ||= row !== null && lines.includes(`"uuid":"${row}"`);
      }
      rest = held.subarray(whole);
    }
    let remaining = 0;
    if (row !== null && !saw && !replaced && searchBefore > 0) {
      const needle = Buffer.from(`"uuid":"${row}"`);
      const bytes = await before(handle, searchBefore, CHUNK);
      if (bytes.length !== Math.min(searchBefore, CHUNK)) return null;
      saw = bytes.includes(needle);
      // Overlap the boundary so a split uuid is still found.
      if (!saw && searchBefore > CHUNK && needle.length <= CHUNK) remaining = searchBefore - CHUNK + needle.length - 1;
    }
    return { read: { ...next, cut: next.cut || replaced, tail: tailOf(tail) }, saw, searchBefore: remaining };
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => {});
  }
}

// A last look, without yielding, before a launch or write. A partial line is not a read to the end.
export function stillAtEnd(path: string, read: PointRead): boolean {
  try {
    const stat = statSync(path, { throwIfNoEntry: false });
    return stat === undefined ? read.file === '' : read.file === `${stat.dev}:${stat.ino}` && read.offset === stat.size;
  } catch {
    return false;
  }
}

/** The point `read` stands for, at rest or not. */
export function pointOf(read: PointRead, rest: boolean): ConversationPoint {
  return { name: read.moved === '' ? read.name : digest(read.name, 'moved', read.moved), mark: rest && !read.cut && read.moved === '' ? read.last || EMPTY : null };
}

export const pointFileName = (appSessionId: string): string => `${appSessionId}.point.json`;

/** The kept file; null when there is none; `unread` when it can't be read, which shows nothing. */
export async function readPointFile(path: string): Promise<PointFile | 'unread' | null> {
  try {
    const file = PointFileSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
    return file.success ? file.data : 'unread';
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unread';
  }
}
