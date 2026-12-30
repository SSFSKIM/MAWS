// Discovery's head/tail summary of a transcript (C4 execution document, M1; SPEC 35.14.2): what the engine's own
// session picker learns from the first and last 64 KiB without parsing the whole file. Which window each fact comes
// from follows the engine's table; the windows are split into lines and parsed as records (the partial line at a
// window's cut edge is dropped), rather than scanned for byte needles, because 64 KiB parses in well under a
// millisecond and a parsed record cannot be fooled by a value inside a torn line.
import { basename } from 'node:path';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint'; // MAWS #1047
import { asTyped } from '@shared/engine/grant';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import { marksOf } from '@shared/owner/marks'; // MAWS #1047
import { isMadeUpFinalAnswer, isMessageTool, messageCallText } from '@shared/owner/message-call'; // P4-R7
import { relayedOfRow } from '@shared/owner/relayed';
import { messageLine, previewLine } from '@shared/owner/preview';
import { isRingDropRecord } from '@shared/maws/sheet-ring'; // the question sheet's C5 (F39)
import { branchName } from '@shared/sessions/branch';
import { flatPersonsWords, personsWords } from '@shared/engine/persons-message'; // ticket 704
import { isPluginPromptLine, pluginPrompt } from '@shared/engine/plugin-prompt';
import { TRANSCRIPT_MARKS_MAX, type TranscriptAttention, type TranscriptSummary } from '@shared/wire/store';
import { isNoContent, TranscriptRecordSchema, type TranscriptRecord } from '@shared/wire/transcript';
import { isNoResponseMarker, opensTurn, startsTurn } from './backfill'; // MAWS #1047
import { SESSION_ID } from './watcher';

export const HEAD_TAIL_BYTES = 64 * 1024;
const TEXT_CAP = 200;
const SESSION_KINDS = ['bg', 'daemon', 'daemon-worker'] as const;

const firstPromptOf = (head: TranscriptRecord[], tail: TranscriptRecord[]) =>
  nullable(asTyped, firstUserText(head) ?? firstLastPrompt([...head, ...tail]));

/** The same bounded windows as discovery, on this transcript alone, without consulting another session’s listing. */
export async function firstPromptIn(reader: { read(offset: number, length: number): Promise<Buffer> }, size: number): Promise<string | null> {
  const head = await reader.read(0, Math.min(HEAD_TAIL_BYTES, size));
  const records = parseWindow(head.toString('utf8'), { dropLast: size > head.length });
  const first = firstPromptOf(records, []);
  if (first !== null || size <= HEAD_TAIL_BYTES) return first;
  const tail = await reader.read(size - HEAD_TAIL_BYTES - 1, HEAD_TAIL_BYTES + 1);
  return nullable(asTyped, firstLastPrompt(parseWindow(tail.toString('utf8', 1), { dropFirst: tail[0] !== 0x0a })));
}

export function summarize(
  head: Buffer,
  tail: Buffer,
  stat: { size: number; mtimeMs: number; birthtimeMs: number }, // E3: `birthtimeMs` is APFS's birth time (0 where the filesystem has none)
  path: string,
  slug: string,
  sidecarTitle: string | null = null, // `custom-title.json`'s `customTitle`, which discovery reads beside the transcript (M2)
  {
    launchCwd = null, // the first record's folder when it lies past the head window (discovery's scan past it)
    launchRoot = null, // board 940: the root row's uuid when it lies past the head window (the same scan)
    tailStartsLine = false, // board 940's review: the tail window begins exactly at a line's start (the byte before it is a newline)
  }: { launchCwd?: string | null; launchRoot?: MessageUuid | null; tailStartsLine?: boolean } = {},
): TranscriptSummary {
  const headText = head.toString('utf8');
  const tailText = tail.toString('utf8');
  const tailCut = stat.size > tail.length && !tailStartsLine; // the tail window begins inside a line, whose part says nothing
  const headRecords = parseWindow(headText, { dropLast: stat.size > head.length });
  const tailRecords = parseWindow(tailText, { dropFirst: tailCut });
  const tailReversed = [...tailRecords].reverse();
  const headReversed = [...headRecords].reverse();

  const firstUuid = headRecords.find(isUuidRecord) ?? tailRecords.find(isUuidRecord) ?? null;
  // E3 (A-16): the conversation's root, which a `--fork-session` copy repeats under its own session id. A parsed head
  // record only: a cut fragment carries no `parentUuid` to tell a root by.
  const root = headRecords.find(isRootRecord) ?? null;
  // the question sheet's C5 (F39): the engine's warning for a ring the tool dropped is no activity of the session's
  const isActivity = (r: TranscriptRecord) => isUuidRecord(r) && !isRingDropRecord(r);
  const lastUuid = tailReversed.find(isActivity) ?? headReversed.find(isActivity) ?? null;
  const leaf = tailReversed.find((r) => isUuidRecord(r) && r.type !== 'progress') ?? headReversed.find((r) => isUuidRecord(r) && r.type !== 'progress') ?? null;
  const lastAssistant = lastAssistantLine(tailReversed) ?? lastAssistantLine(headReversed);

  // SPEC 35.14.3: the tail record, else the sidecar, else the head record.
  const customTitle = lastString(tailReversed, 'custom-title', 'customTitle') ?? sidecarTitle ?? lastString(headReversed, 'custom-title', 'customTitle');
  const firstWithParent = headRecords.find((r) => 'parentUuid' in r) ?? tailRecords.find((r) => 'parentUuid' in r);
  const sessionKind = SESSION_KINDS.find((kind) => kind === firstWithParent?.sessionKind) ?? null;
  const sessionId = basename(path, '.jsonl') as SessionId;
  // Board 940 (§1): the tail window's last `continued-in` row, read where the window holds it, never inferred from it
  const continuation = continuationInWindow(tail, stat.size - tail.length, sessionId, tailCut);

  return {
    sessionId,
    transcriptPath: path,
    slug,
    // The folder the session was launched in: the head's first, else the one discovery found past the head (a transcript
    // whose head is all bookkeeping: file-history snapshots of tens of KiB each). Never a later row's: a shell `cd` does
    // not refile the session (newestCwd follows it). Unknown (null) when neither names one, which the index keeps.
    directory: firstString(headRecords, 'cwd') ?? launchCwd,
    relocatedCwd: lastString(tailReversed, 'relocated', 'relocatedCwd'),
    newestCwd: newestCwd(tailReversed), // UX wave U8c-2 (§A): the tail only; a head's newest folder in a long file is old
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    firstRecordAt: stringField(firstUuid, 'timestamp'),
    lastRecordAt: stringField(lastUuid, 'timestamp'),
    customTitle: customTitle === '' ? null : customTitle, // an empty custom title is the engine's "clear" (SPEC 35.5.1)
    aiTitle: lastString(tailReversed, 'ai-title', 'aiTitle') ?? lastString(headReversed, 'ai-title', 'aiTitle'),
    // The conversation's first prompt (charter §19, the title rule): the engine's `last-prompt` follows the latest one,
    // a relay's steer included, so it stands in only when the first prompt's record is cut by the head window, and
    // then its earliest copy the windows hold (debt wave 4). Ticket 704: the person's words of each, never MAWS's
    // answer envelope's: a copy with none left is passed over.
    // UX wave U1c (the review round's R3): as typed, so a search for a word the title shows finds it
    firstPrompt: firstPromptOf(headRecords, tailRecords),
    lastAssistantText: lastAssistant,
    // W9 (H2): the latest the windows hold; HEAD (a non-repository or a detached checkout) or empty is no branch
    gitBranch: branchName(firstString(tailReversed, 'gitBranch') ?? firstString(headReversed, 'gitBranch')),
    engineVersion: firstString(tailReversed, 'version') ?? firstString(headReversed, 'version'), // W13: the latest version that wrote the file
    entrypoint: firstString(headRecords, 'entrypoint') ?? firstString(tailReversed, 'entrypoint'),
    sessionKind,
    hasMessages: headText.includes('"parentUuid":') || tailText.includes('"parentUuid":'),
    leafUuid: (leaf?.uuid as MessageUuid | undefined) ?? null,
    rootUuid: (root?.uuid as MessageUuid | undefined) ?? launchRoot, // E3; board 940: past the head when the head holds none
    birthtimeMs: stat.birthtimeMs, // E3
    ...(continuation && { continuedIn: continuation.successor, continuedAt: continuation.at, continuedThenWrote: continuation.thenWrote }),
    ...withAttention(attentionOf(tailReversed)), // MAWS #1047
  };
}

const withAttention = (attention: TranscriptAttention | null): { attention?: TranscriptAttention } => (attention === null ? {} : { attention });

// MAWS #1047 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §9): what the tail window says needs
// the person (`TranscriptAttentionSchema`), from `records` given newest first; null when it says nothing. Only the rows a
// process other than MAWS's own wrote raise anything: MAWS's own engine delivers its turns live, under other ids. Each
// fact is the backfill's for the same rows (backfill.ts): a failed turn is a `turn_duration` row whose turn's last
// assistant row is the engine's API error, with no turn opened between them (`lastAssistantWasApiError`); any prompt of
// the person's after it, whoever wrote it, ended it; a mark is `finishedTextOf`'s and `marksOf`'s, at its row's time.
// A main-loop row only: an agent's row in an older engine's main file is the agent's.
function attentionOf(records: TranscriptRecord[]): TranscriptAttention | null {
  let promptAt: string | null = null;
  let turnError: TranscriptAttention['turnError'] = null;
  // the newest turn end: looked for, found (its turn's assistant row still to be read), or decided
  let end: 'seeking' | TranscriptRecord | 'decided' = 'seeking';
  const marks: TranscriptAttention['marks'] = []; // newest first until the end
  for (const record of records) {
    if (record.isSidechain === true) continue;
    const foreign = record.entrypoint !== OWN_ENTRYPOINT;
    if (startsTurn(record) && isPersonsRow(record)) {
      if (foreign && promptAt === null && typeof record.timestamp === 'string') promptAt = record.timestamp;
      end = 'decided'; // a prompt after the newest turn end ended its error; between the end and its reply, it ran nothing
      continue;
    }
    if (end === 'seeking' && record.type === 'system' && record.subtype === 'turn_duration') {
      end = foreign ? record : 'decided';
      continue;
    }
    if (typeof end === 'object' && opensTurn(record)) end = 'decided'; // another's turn opened between: none of its reply
    if (record.type !== 'assistant') continue;
    if (typeof end === 'object') {
      const failure = end;
      end = 'decided';
      if (record.isApiErrorMessage === true && foreign && typeof failure.uuid === 'string' && typeof failure.timestamp === 'string') {
        turnError = { uuid: failure.uuid as MessageUuid, at: failure.timestamp, apiError: apiErrorLine(record) };
      }
    }
    if (foreign && marks.length < TRANSCRIPT_MARKS_MAX) marks.push(...rowMarks(record).reverse());
  }
  const kept = marks.slice(0, TRANSCRIPT_MARKS_MAX).reverse();
  return promptAt === null && turnError === null && kept.length === 0 ? null : { promptAt, turnError, marks: kept };
}

// The engine's words in an API error row, as the attention service reads them off its last block (`messageLine`, 200).
function apiErrorLine(record: TranscriptRecord): string | null {
  const content = (record.message as { content?: unknown } | undefined)?.content;
  const last = Array.isArray(content) ? content.filter(isBlock).at(-1) : undefined;
  return last?.type === 'text' && typeof last.text === 'string' ? messageLine(last.text, TEXT_CAP) : null;
}

const MARK_TAG = /<(?:need-input|essential)>/; // a text without either holds no mark: not parsed

// The marks of an assistant row's finished text blocks, anchored as the backfill's `assistant.block.complete` is: the
// row's uuid and the block's index, offset by the row's `apiBlockIndex` when it carries one.
function rowMarks(record: TranscriptRecord): TranscriptAttention['marks'] {
  if (record.isApiErrorMessage === true || isNoResponseMarker(record) || isMadeUpFinalAnswer(record)) return [];
  if (typeof record.uuid !== 'string' || typeof record.timestamp !== 'string') return [];
  const content = (record.message as { content?: unknown } | undefined)?.content;
  const blocks = Array.isArray(content) ? content.filter(isBlock) : [];
  const offset = typeof record.apiBlockIndex === 'number' ? record.apiBlockIndex : 0;
  const messageUuid = record.uuid as MessageUuid;
  const at = record.timestamp;
  return blocks.flatMap((block, i) =>
    block.type === 'text' && typeof block.text === 'string' && MARK_TAG.test(block.text)
      ? marksOf(block.text, { messageUuid, blockIndex: offset + i }).map((mark) => ({ kind: mark.kind, ...mark.anchor, head: mark.head, at }))
      : [],
  );
}

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §1): the session a `continued-in` record names
// as its successor, when it counts: written under the file's own id (`ownId`), naming another session id; else null. A
// row a future engine copies into another file then names nothing.
export function continuedSuccessor(record: Record<string, unknown>, ownId: string): SessionId | null {
  if (record.type !== 'continued-in' || record.sessionId !== ownId) return null;
  const successor = record.continuedInSessionId;
  return typeof successor === 'string' && successor !== ownId && SESSION_ID.test(successor) ? (successor as SessionId) : null;
}

// A transcript line's top-level keys: the whole line parsed, or, for a line that does not parse (torn by a write in
// progress), the depth-1 string fields of its start (`scanRecordStart`); null when neither yields anything. A `uuid`
// inside a tool's input is never the line's.
export function topLevel(line: string): Record<string, unknown> | null {
  const text = line.replace(/^\0+/, '');
  if (text.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return scanRecordStart(text);
  }
}

const CONTINUED_IN = Buffer.from('"continued-in"');
const UUID_KEY = Buffer.from('"uuid"');

// Whether a line (its bytes) is a conversation row: a top-level `uuid`. A line without the key's bytes costs a byte search.
export function isConversationLine(bytes: Buffer): boolean {
  return bytes.includes(UUID_KEY) && typeof topLevel(bytes.toString('utf8'))?.uuid === 'string';
}

// The successor a line names as a counting `continued-in` row of `ownId`'s transcript, or null.
export function continuationLine(bytes: Buffer, ownId: string): SessionId | null {
  if (!bytes.includes(CONTINUED_IN)) return null;
  const record = topLevel(bytes.toString('utf8'));
  return record === null ? null : continuedSuccessor(record, ownId);
}

// Board 940 (§1; M1's decisions): the last counting `continued-in` row of a window that starts at byte `start` of the
// file and ends at its end, with the offset just past its line (the seam) and whether a line with a top-level `uuid`
// follows it in the window. When the row is in the window the window holds every byte after it, so the answer is exact;
// with no such row in it, null, whatever the file holds further up. A window that ends in an incomplete line past the row
// says nothing either (§3, "A negative covers whole lines only"): that line may be a conversation row whose `uuid` is not
// written yet. `dropFirst`: the window begins mid-line, whose part contributes nothing.
export function continuationInWindow(window: Buffer, start: number, ownId: string, dropFirst: boolean): { successor: SessionId; at: number; thenWrote: boolean } | null {
  if (!window.includes(CONTINUED_IN)) return null;
  const torn = window.length > 0 && window[window.length - 1] !== 0x0a; // the last line is not ended yet
  let thenWrote = false;
  // Lines from the last: each is [from, to), `to` being the index of its '\n' or the window's end.
  for (let to = window.length; ; ) {
    const newline = to > 0 ? window.lastIndexOf(0x0a, to - 1) : -1;
    const from = newline + 1;
    if (from === 0 && dropFirst) return null;
    const bytes = window.subarray(from, to);
    const successor = continuationLine(bytes, ownId);
    if (successor !== null) {
      if (torn && to < window.length) return null; // a line being written lies past the row
      return { successor, at: start + to + (to < window.length ? 1 : 0), thenWrote };
    }
    if (!thenWrote && isConversationLine(bytes)) thenWrote = true;
    if (newline === -1) return null;
    to = newline;
  }
}

// UX wave U8c-2 (§A): where the agent is, the folder of the newest main-loop row among `records` (given newest first):
// a sidechain row's is an agent's, and bookkeeping rows carry none. A shell `cd` moves no transcript and writes no
// `relocated` row, so the rows' own `cwd` is the one signal of it (spikes/protocol-probe/findings-uxwave-U8-working-folder.txt).
function newestCwd(records: TranscriptRecord[]): string | null {
  for (const record of records) if (record.isSidechain !== true && typeof record.cwd === 'string') return record.cwd;
  return null;
}

// The folder the head window's first record names (what `summarize` files the session under), or null.
export function headCwd(head: Buffer, size: number): string | null {
  return firstString(parseWindow(head.toString('utf8'), { dropLast: size > head.length }), 'cwd');
}

// Board 940 (M1): the root row's uuid in the head window (a parsed record only, as `summarize` reads it), or null.
export function headRoot(head: Buffer, size: number): MessageUuid | null {
  const root = parseWindow(head.toString('utf8'), { dropLast: size > head.length }).find(isRootRecord);
  return (root?.uuid as MessageUuid | undefined) ?? null;
}

// Board 940 (M1): the uuid of the record whose line begins with `start`, when that record is a root (top-level
// `parentUuid: null` and a top-level `uuid` within the line's start), or null; a nested `parentUuid` is never the record's.
export function lineRoot(start: Buffer): MessageUuid | null {
  if (start.indexOf('"parentUuid":null') === -1) return null;
  const record = scanRecordStart(start.toString('utf8'), true);
  return record !== null && isRootRecord(record) ? (record.uuid as MessageUuid) : null;
}

// The top-level `cwd` of the record whose line begins with `start` (a line's first bytes, cut anywhere), or null: the
// fragment scan below reads depth-1 keys only, so a `cwd` inside a tool input is never the record's. A line without the
// key's bytes costs a byte search.
export function lineCwd(start: Buffer): string | null {
  if (start.indexOf('"cwd":"') === -1) return null;
  const cwd = scanRecordStart(start.toString('utf8'))?.cwd;
  return typeof cwd === 'string' ? cwd : null;
}

// Whole lines in the window parse as records. A line cut by the window's edge that begins at a record's start (the
// head window's last line when the file goes on past it; a torn last line of the tail window) still yields its
// top-level string fields by a bounded, structure-aware scan: it walks the fragment tracking JSON string state and
// nesting depth and captures `"<key>":"…"` pairs at depth 1 only, so a long first prompt does not lose the session's
// directory while a `uuid` or `gitBranch` inside a tool input never masquerades as the record's. A fragment that
// begins mid-record (the tail window's cut-off first line) has no establishable depth and contributes nothing. Of the
// non-string values, `"isSidechain": true` at depth 1 is kept too (U8c-2), so a torn agent's row lends no folder.
const FRAGMENT_KEYS: ReadonlySet<string> = new Set(['type', 'uuid', 'cwd', 'version', 'gitBranch', 'entrypoint', 'timestamp', 'sessionId']);

// `roots`: a depth-1 `"parentUuid": null` is kept too (board 940's scan past the head, `lineRoot`); off for the windows'
// fragments, whose parent the summary does not read.
function scanRecordStart(fragment: string, roots = false): TranscriptRecord | null {
  const text = fragment.replace(/^\0+/, '');
  if (!text.startsWith('{')) return null;
  const fields: Record<string, string> = {};
  let sidechain = false;
  let rootless = false; // a depth-1 `parentUuid: null`
  let depth = 0;
  let key: string | null = null; // a depth-1 key whose value is next
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const end = closingQuote(text, i);
      if (end === -1) break; // the cut fell inside a string: nothing further is trustworthy
      const raw = text.slice(i + 1, end);
      i = end + 1;
      if (depth !== 1) continue;
      if (key === null) {
        let j = i;
        while (j < text.length && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r' || text[j] === '\n')) j++;
        if (text[j] === ':') {
          key = raw;
          i = j + 1;
        }
      } else {
        if (FRAGMENT_KEYS.has(key)) {
          try {
            fields[key] = JSON.parse(`"${raw}"`) as string;
          } catch {
            // an invalid escape: leave the field unset
          }
        }
        key = null;
      }
      continue;
    }
    if (c === '{' || c === '[') {
      depth += 1;
      key = null; // a nested value: its keys are not the record's
    } else if (c === '}' || c === ']') {
      depth -= 1;
    } else if (c === ',' && depth === 1) {
      key = null; // a non-string value ended
    } else if (key === 'isSidechain' && depth === 1 && text.startsWith('true', i)) {
      sidechain = true;
    } else if (roots && key === 'parentUuid' && depth === 1 && text.startsWith('null', i)) {
      rootless = true;
    }
    i += 1;
  }
  if (Object.keys(fields).length === 0) return null;
  return { ...fields, type: fields.type ?? 'fragment', ...(sidechain && { isSidechain: true }), ...(rootless && { parentUuid: null }) };
}

// The index of the quote closing the string that opens at `start`, honouring backslash escapes; -1 when unterminated.
function closingQuote(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === '"') return i;
  }
  return -1;
}

function parseWindow(text: string, edges: { dropFirst?: boolean; dropLast?: boolean }): TranscriptRecord[] {
  const lines = text.split('\n');
  if (edges.dropFirst) lines.shift(); // begins mid-record: contributes nothing
  // The window ends on a complete line followed by '\n' (an empty last element), inside a line cut by the window's
  // end, or on a torn last line of the file; the last two begin at a record start.
  let trailing: string | null = null;
  if (edges.dropLast) trailing = lines.pop() ?? null;
  else if (lines.at(-1) === '') lines.pop();
  else trailing = lines.pop() ?? null;
  const records: TranscriptRecord[] = [];
  for (const raw of lines) {
    const record = parseRecord(raw);
    if (record !== null) records.push(record);
  }
  if (trailing !== null) {
    const record = parseRecord(trailing) ?? scanRecordStart(trailing);
    if (record !== null) records.push(record);
  }
  return records;
}

function parseRecord(raw: string): TranscriptRecord | null {
  const line = raw.replace(/^\0+/, '');
  if (line.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  const result = TranscriptRecordSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

const isUuidRecord = (record: TranscriptRecord): boolean => typeof record.uuid === 'string';
const isRootRecord = (record: TranscriptRecord): boolean => isUuidRecord(record) && record.parentUuid === null;

function stringField(record: TranscriptRecord | null, field: string): string | null {
  const value = record?.[field];
  return typeof value === 'string' ? value : null;
}

function firstString(records: TranscriptRecord[], field: string): string | null {
  for (const record of records) {
    const value = record[field];
    if (typeof value === 'string') return value;
  }
  return null;
}

// The earliest `last-prompt` whose one-line text holds words of the person's (ticket 704): what stands before an answer
// envelope's opening sentence, the rest of the line being the envelope cut near 200 characters (`flatPersonsWords`). A
// plugin's prompt is nobody's words.
function firstLastPrompt(records: TranscriptRecord[]): string | null {
  for (const record of records) {
    if (record.type !== 'last-prompt' || typeof record.lastPrompt !== 'string' || isNoContent(record.lastPrompt) || isPluginPromptLine(record.lastPrompt)) continue;
    const words = flatPersonsWords(record.lastPrompt);
    if (words !== null) return words;
  }
  return null;
}

// The field of the first record of that type in `records`' order: given newest first, the last such record in the
// window.
function lastString(records: TranscriptRecord[], type: string, field: string): string | null {
  for (const record of records) {
    if (record.type !== type) continue;
    const value = record[field];
    if (typeof value === 'string') return value;
  }
  return null;
}

const nullable = (f: (text: string) => string, text: string | null): string | null => (text === null ? null : f(text));

// The engine's head-scanning first-prompt extractor, reduced: skip tool results and meta records, cap at 200 characters.
// Ticket 704: a person's row (no origin, or the person's: the row's form of the split's gate) titles with its words,
// MAWS's answer envelopes read out (`personsWords`); a text of answers alone holds none, and the next text is read. A
// prompt a plugin submitted as itself is not the person's, and titles nothing.
function firstUserText(records: TranscriptRecord[]): string | null {
  for (const record of records) {
    if (record.type !== 'user' || record.isMeta === true || pluginPrompt(record) !== null) continue;
    const content = (record.message as { content?: unknown } | undefined)?.content;
    if (isNoContent(content)) continue; // P5 O9: the engine's word for a message with none titles nothing
    const words = isPersonsRow(record) ? personsWords : (text: string) => text;
    if (typeof content === 'string') {
      // A bash-mode prompt stores its command in tags; it titles as the terminal shows it, `! <command>` (debt wave 4)
      const bash = /^<bash-input>([\s\S]*?)<\/bash-input>/.exec(content);
      if (bash) return `! ${bash[1]}`.slice(0, TEXT_CAP);
      const text = content.length > 0 ? words(content) : null;
      if (text !== null) return text.slice(0, TEXT_CAP);
      continue;
    }
    if (Array.isArray(content)) {
      // W11 (I1): an empty text block (beside an image, say) is no prompt; the record's first block with words is
      for (const block of content) {
        if (!isBlock(block) || block.type !== 'text' || typeof block.text !== 'string' || block.text.trim() === '') continue;
        const text = words(block.text);
        if (text !== null) return text.slice(0, TEXT_CAP);
      }
    }
  }
  return null;
}

const isPersonsRow = (record: TranscriptRecord): boolean => {
  const origin = record.origin as { kind?: unknown } | null | undefined;
  return origin === null || origin === undefined || typeof origin !== 'object' || origin.kind === 'human';
};

function assistantText(record: TranscriptRecord): string | null {
  if (record.type !== 'assistant') return null;
  const content = (record.message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return null;
  const text = content.find((block): block is { type: 'text'; text: string } => isBlock(block) && block.type === 'text' && typeof block.text === 'string');
  return text ? previewLine(text.text, TEXT_CAP) : null; // E11 F2b: the owner-aware preview, chosen before the cap
}

// The newest assistant line among `records` (given newest first): an assistant text's preview, or (P4-R7) an accepted
// message tool call's message (`@shared/owner/message-call`), whichever is later. A call's result is written after
// it, so walking newest first meets the result before the call; a call whose result the window does not hold is not
// taken. The to-human plugin's made-up answer after a final message said nothing, so the line is older than it.
function lastAssistantLine(records: TranscriptRecord[]): string | null {
  const refused = new Map<string, boolean>(); // tool-use id → whether its result is an error
  for (const record of records) {
    if (isMadeUpFinalAnswer(record)) continue;
    const relayed = relayedOfRow(record);
    const told = relayed?.direction === 'from_child' ? messageLine(relayed.text, TEXT_CAP) : null;
    if (told !== null) return told;
    const content = (record.message as { content?: unknown } | undefined)?.content;
    const blocks = (Array.isArray(content) ? content.filter(isBlock) : []) as CallBlock[];
    if (record.type === 'user') {
      for (const block of blocks) if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') refused.set(block.tool_use_id, block.is_error === true);
      continue;
    }
    const call = record.type === 'assistant' ? blocks.findLast((block) => block.type === 'tool_use' && isMessageTool(block.name)) : undefined;
    const message = call !== undefined && typeof call.id === 'string' && refused.get(call.id) === false ? messageCallText(call.input) : null;
    const line = (message === null ? null : messageLine(message, TEXT_CAP)) ?? assistantText(record);
    if (line !== null) return line;
  }
  return null;
}
type CallBlock = { type: string; id?: unknown; name?: unknown; input?: unknown; tool_use_id?: unknown; is_error?: unknown };

const isBlock = (value: unknown): value is { type: string; text?: unknown } =>
  typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string';
