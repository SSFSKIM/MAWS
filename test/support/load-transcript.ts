// A long Claude Code transcript of a given size, in the record shapes the pinned engine writes and resumes
// (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md: M16 resumes 1 MB and 100 MB ones on the pinned engine;
// M1's scene resumes 100 MB and 300 MB ones on the stub). A long session is long because it was compacted, again and
// again: the file holds every compacted stretch, and what the engine sends the model on a resume is only what follows
// the last `compact_boundary` (its summary and the turns after it). So the file's size and the resumed context's size
// are set apart: `bytes` is the file, `tailBytes` the context after the last compaction, and the stretches before it are
// `segmentBytes` each. A turn is a prompt, a Bash call, its result (kept twice, as the engine keeps a tool's result in the
// message and in `toolUseResult`) and a reply ending the turn. Synthetic content only: nothing here comes from a real
// transcript. M1's scene asks by size, session and folder alone: the title and the tail then take the defaults below.
import { closeSync, fstatSync, openSync, readSync, writeSync } from 'node:fs';

export interface LoadTranscriptOptions {
  sessionId: string;
  cwd: string; // the session's folder, as the records name it (the project directory the file sits under is its slug)
  title?: string; // the first prompt, which names the session; default DEFAULT_TITLE
  bytes: number; // the file's size, at least (by at most one turn and a compaction more)
  tailBytes?: number; // the context after the last compaction, at least (by at most one turn more); default an eighth of the file, at most 4 MiB
  segmentBytes?: number; // each compacted stretch before it; default 2 MiB
  version?: string; // the engine version the records carry; default the pinned engine's
}

export interface LoadTranscript {
  bytes: number;
  records: number; // lines written
  tailBytes: number; // the bytes after the last compact_boundary line
  compactions: number;
  turns: number;
}

const START = Date.parse('2026-11-01T00:00:00.000Z');
const STEP_MS = 20_000;
const WORDS = 'the build step reads each module and writes its output beside it then checks the result against the recorded list'.split(' ');
// Synthetic text of about `n` bytes, varied by `seed` so no two results are equal
function filler(seed: number, n: number): string {
  const out: string[] = [];
  let length = 0;
  for (let i = 0; length < n; i++) {
    const word = WORDS[(seed * 7 + i * 3) % WORDS.length]!;
    out.push(word);
    length += word.length + 1;
  }
  return out.join(' ');
}
export const DEFAULT_TITLE = 'Load scene: a long session';
const tailOf = (opts: LoadTranscriptOptions) => opts.tailBytes ?? Math.min(4 * 1024 * 1024, Math.floor(opts.bytes / 8));
const RESULT_BYTES = 2_000;
const SUMMARY_BYTES = 2_000;

function* records(opts: LoadTranscriptOptions, done: (line: string, place: 'head' | 'boundary' | 'tail') => void): Generator<string> {
  const version = opts.version ?? '2.1.309';
  const segmentBytes = opts.segmentBytes ?? 2 * 1024 * 1024;
  const tailBytes = tailOf(opts);
  if (tailBytes >= opts.bytes) throw new Error(`the tail (${tailBytes} bytes) must be smaller than the whole (${opts.bytes})`);
  let n = 0;
  const uuid = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`;
  const base = (at: number) => ({ isSidechain: false, userType: 'external', cwd: opts.cwd, sessionId: opts.sessionId, version, timestamp: new Date(START + at * STEP_MS).toISOString() });
  let at = 0;
  let parent: string | null = null;
  let turn = 0;
  const line = (record: Record<string, unknown>) => JSON.stringify(record);

  // One turn after `parent`: the prompt, the call, its result, the reply
  const turnLines = (prompt: string): string[] => {
    turn += 1;
    const user = uuid();
    const call = uuid();
    const result = uuid();
    const reply = uuid();
    const tool = `toolu_load${turn.toString().padStart(14, '0')}`;
    const output = filler(turn, RESULT_BYTES);
    const usage = { input_tokens: 4, output_tokens: 120, cache_creation_input_tokens: 600, cache_read_input_tokens: 24_000 };
    const lines = [
      line({ parentUuid: parent, ...base(at++), type: 'user', message: { role: 'user', content: prompt }, uuid: user }),
      line({ parentUuid: user, ...base(at++), type: 'assistant', message: { id: `msg_load_${turn}_1`, type: 'message', role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'tool_use', id: tool, name: 'Bash', input: { command: `printf 'step ${turn}'`, description: `Run step ${turn}` } }], stop_reason: 'tool_use', stop_sequence: null, usage }, requestId: `req_load_${turn}_1`, uuid: call }),
      line({ parentUuid: call, ...base(at++), type: 'user', message: { role: 'user', content: [{ tool_use_id: tool, type: 'tool_result', content: output, is_error: false }] }, toolUseResult: { stdout: output, stderr: '', interrupted: false, isImage: false }, uuid: result }),
      line({ parentUuid: result, ...base(at++), type: 'assistant', message: { id: `msg_load_${turn}_2`, type: 'message', role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: `Step ${turn} is done. ${filler(turn + 1, 400)}` }], stop_reason: 'end_turn', stop_sequence: null, usage }, requestId: `req_load_${turn}_2`, uuid: reply }),
    ];
    parent = reply;
    return lines;
  };
  // A compaction: the boundary, which starts the chain again, and the summary the engine resumes from
  const compaction = (): [string, string] => {
    const boundary = uuid();
    const summary = uuid();
    const lines: [string, string] = [
      line({ parentUuid: null, logicalParentUuid: parent, ...base(at++), type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', isMeta: false, level: 'info', compactMetadata: { trigger: 'auto', preTokens: 150_000 }, uuid: boundary }),
      line({ parentUuid: boundary, ...base(at++), type: 'user', message: { role: 'user', content: `This session is being continued from a previous conversation that ran out of context. The conversation is summarized below:\n${filler(turn, SUMMARY_BYTES)}` }, isVisibleInTranscriptOnly: true, isCompactSummary: true, uuid: summary }),
    ];
    parent = summary;
    return lines;
  };

  const size = (l: string) => Buffer.byteLength(l) + 1;
  let head = 0;
  let segment = 0;
  let first = true;
  while (head < opts.bytes - tailBytes) {
    if (segment >= segmentBytes) {
      const [boundary, summary] = compaction();
      for (const l of [boundary, summary]) {
        head += size(l);
        segment = 0;
        done(l, 'head');
        yield l;
      }
    }
    for (const l of turnLines(first ? (opts.title ?? DEFAULT_TITLE) : `Step ${turn + 1}: run the next part of the build and report what changed.`)) {
      head += size(l);
      segment += size(l);
      done(l, 'head');
      yield l;
    }
    first = false;
  }
  const [boundary, summary] = compaction();
  done(boundary, 'boundary');
  yield boundary;
  let tail = size(summary);
  done(summary, 'tail');
  yield summary;
  while (tail < tailBytes) {
    for (const l of turnLines(`Step ${turn + 1}: run the next part of the build and report what changed.`)) {
      tail += size(l);
      done(l, 'tail');
      yield l;
    }
  }
}

/** The transcript's lines, in memory (small sizes; a file is written by `writeLoadTranscript`). */
export function loadTranscriptLines(opts: LoadTranscriptOptions): LoadTranscript & { lines: string[] } {
  const tally = { bytes: 0, tailBytes: 0, compactions: 0 };
  const count = counter(tally);
  const lines = [...records(opts, count)];
  return { lines, ...tally, records: lines.length, turns: turnsOf(lines) };
}

/** The transcript written to `file` (created or replaced), in batches, so a 100 MB one is never held whole. */
export function writeLoadTranscript(file: string, opts: LoadTranscriptOptions): LoadTranscript {
  const tally = { bytes: 0, tailBytes: 0, compactions: 0 };
  const count = counter(tally);
  let turns = 0;
  let lines = 0;
  const fd = openSync(file, 'w', 0o600);
  try {
    let batch: string[] = [];
    let batchBytes = 0;
    for (const l of records(opts, count)) {
      if (l.includes('"stop_reason":"end_turn"')) turns += 1;
      lines += 1;
      batch.push(l);
      batchBytes += l.length;
      if (batchBytes >= 1 << 20) {
        writeSync(fd, `${batch.join('\n')}\n`);
        batch = [];
        batchBytes = 0;
      }
    }
    if (batch.length > 0) writeSync(fd, `${batch.join('\n')}\n`);
  } finally {
    closeSync(fd);
  }
  return { ...tally, records: lines, turns };
}

function counter(tally: { bytes: number; tailBytes: number; compactions: number }) {
  return (line: string, place: 'head' | 'boundary' | 'tail') => {
    const size = Buffer.byteLength(line) + 1;
    tally.bytes += size;
    if (place === 'tail') tally.tailBytes += size;
    if (line.includes('"subtype":"compact_boundary"')) tally.compactions += 1;
  };
}

const turnsOf = (lines: string[]) => lines.filter((l) => l.includes('"stop_reason":"end_turn"')).length;

// The stored index's M4 (docs/doperpowers/specs/2026-12-19-stored-index-design.md, Acceptance 5): turns appended to a written
// transcript, so a checked load's suffix can be held to their size exactly. Their uuids carry a prefix no generated
// transcript uses, numbered on from the file's last appended one, so no append repeats a uuid the file holds.
const APPENDED = '5e1f0000-0000-4000-8000-';
const LAST_LINE_MAX = 1 << 20;

export interface AppendedTurns {
  bytes: number; // exactly what was appended
  sizeBefore: number;
  sizeAfter: number;
  records: number;
}

/**
 * Whole turns (a prompt, a Bash call, its result, the reply) appended to `file` in one write, at least `bytes` of them and
 * by at most one turn more, chained onto its last record and carrying its session, folder and version. Throws for a size
 * that is not positive, and for a file that does not end on a complete record, since a turn chained onto a partial
 * line would be no append the engine writes.
 */
export function appendLoadTurns(file: string, bytes: number): AppendedTurns {
  if (!(bytes > 0)) throw new Error(`an append needs a positive size (${bytes})`);
  const fd = openSync(file, 'r+');
  try {
    const sizeBefore = fstatSync(fd).size;
    const span = Math.min(sizeBefore, LAST_LINE_MAX);
    const end = Buffer.alloc(span);
    readSync(fd, end, 0, span, sizeBefore - span);
    const text = end.toString('utf8');
    if (!text.endsWith('\n')) throw new Error('the transcript does not end on a complete record');
    const lastLine = text.slice(0, -1).split('\n').at(-1)!;
    let last: { uuid?: unknown; sessionId?: unknown; cwd?: unknown; version?: unknown; timestamp?: unknown };
    try {
      last = JSON.parse(lastLine) as typeof last;
    } catch {
      throw new Error('the transcript does not end on a complete record');
    }
    if (typeof last.uuid !== 'string' || typeof last.sessionId !== 'string' || typeof last.cwd !== 'string') throw new Error('the transcript does not end on a complete record with a uuid');
    let n = last.uuid.startsWith(APPENDED) ? Number.parseInt(last.uuid.slice(APPENDED.length), 16) : 0;
    const uuid = () => `${APPENDED}${(++n).toString(16).padStart(12, '0')}`;
    const at0 = typeof last.timestamp === 'string' && Number.isFinite(Date.parse(last.timestamp)) ? Date.parse(last.timestamp) : START;
    let step = 0;
    const base = () => ({ isSidechain: false, userType: 'external', cwd: last.cwd, sessionId: last.sessionId, version: typeof last.version === 'string' ? last.version : '2.1.309', timestamp: new Date(at0 + ++step * STEP_MS).toISOString() });
    let parent = last.uuid;
    const lines: string[] = [];
    let appended = 0;
    while (appended < bytes) {
      const turn = n + 1;
      const [user, call, result, reply] = [uuid(), uuid(), uuid(), uuid()];
      const tool = `toolu_append${turn.toString().padStart(12, '0')}`;
      const output = filler(turn, RESULT_BYTES);
      const usage = { input_tokens: 4, output_tokens: 120, cache_creation_input_tokens: 600, cache_read_input_tokens: 24_000 };
      for (const record of [
        { parentUuid: parent, ...base(), type: 'user', message: { role: 'user', content: `Appended step ${turn}: run the next part of the build and report what changed.` }, uuid: user },
        { parentUuid: user, ...base(), type: 'assistant', message: { id: `msg_append_${turn}_1`, type: 'message', role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'tool_use', id: tool, name: 'Bash', input: { command: `printf 'appended ${turn}'`, description: `Run appended step ${turn}` } }], stop_reason: 'tool_use', stop_sequence: null, usage }, requestId: `req_append_${turn}_1`, uuid: call },
        { parentUuid: call, ...base(), type: 'user', message: { role: 'user', content: [{ tool_use_id: tool, type: 'tool_result', content: output, is_error: false }] }, toolUseResult: { stdout: output, stderr: '', interrupted: false, isImage: false }, uuid: result },
        { parentUuid: result, ...base(), type: 'assistant', message: { id: `msg_append_${turn}_2`, type: 'message', role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: `Appended step ${turn} is done. ${filler(turn + 1, 400)}` }], stop_reason: 'end_turn', stop_sequence: null, usage }, requestId: `req_append_${turn}_2`, uuid: reply },
      ]) {
        const l = JSON.stringify(record);
        lines.push(l);
        appended += Buffer.byteLength(l) + 1;
      }
      parent = reply;
    }
    const out = Buffer.from(`${lines.join('\n')}\n`);
    for (let written = 0; written < out.length; ) written += writeSync(fd, out, written, out.length - written, sizeBefore + written);
    return { bytes: out.length, sizeBefore, sizeAfter: sizeBefore + out.length, records: lines.length };
  } finally {
    closeSync(fd);
  }
}
