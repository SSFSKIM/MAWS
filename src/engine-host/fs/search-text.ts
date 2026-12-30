import { createHash, randomUUID } from 'node:crypto';
import { open, type FileHandle } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { isMadeUpFinalAnswer } from '@shared/owner/message-call';
import { relayedOfRow } from '@shared/owner/relayed';
import { envelopeSlices, MAX_ENVELOPE_CHECKS, pastedBodies, takeEnvelopesOut } from '@shared/engine/arrival'; // ticket 704: the envelope's reader, run from its source
import { answerOutsideTranscript } from '@shared/engine/persons-message';
import { pluginPrompt } from '@shared/engine/plugin-prompt';
import { answeredBlock, ASK_STEER_OPENING, askSteerOpening } from '@shared/maws/ask';
import { NO_CONTENT } from '@shared/wire/transcript';
import { parseBash } from './backfill';
import type { SearchCheckpoint, SearchSpan } from '@shared/ipc/schema/fs';

// At worst JSON escaping costs six bytes per UTF-16 code unit: a page is < 1 MiB,
// well below the shared detached transport's 64 MiB line cap.
const PAGE_CHARS = 128 * 1024;
const PAGE_WAIT_MS = 1000; // answer progress well before the supervisor's 10 s command timeout
// A resume is trusted when the file still has the inode it had, is at least as long as the offset, and both its first and
// its last FINGERPRINT_BYTES before the offset digest to what they did: a rewritten or replaced file fails one of them,
// and checking costs two small reads however large the transcript is.
const FINGERPRINT_BYTES = 4096;
interface Page { spans: SearchSpan[]; text: string; done: boolean; offset?: number; started?: boolean; head?: string }
interface Read { id: string; path: string; size: number; mtimeMs: number; from: number; ino: string; lastProgressAt: number; pending: Promise<Page> | null; resolve?: (page: Page) => void; reject?: (error: Error) => void }

// Digest of a file's first and last FINGERPRINT_BYTES before `offset`. It is
// stringified into the worker, so it takes what it needs (createHash) as an argument and uses nothing else outside it.
async function fingerprint(createHash: (algorithm: string) => { update(data: Uint8Array): unknown; digest(encoding: 'hex'): string },
  file: { read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number }> }, offset: number, span: number): Promise<string> {
  const hash = createHash('sha1');
  const spans = offset <= span ? [[0, offset]] : [[0, span], [offset - span, offset]];
  for (const [from, to] of spans) {
    const buffer = Buffer.alloc(to - from);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, from);
    hash.update(buffer.subarray(0, bytesRead));
  }
  return hash.digest('hex');
}

// One reusable worker per fs service, with backpressure (one page outstanding).
// A single enormous JSONL record may take time to parse; doing that in the worker
// lets the host still answer progress pages and serve its other commands on time.
// A pass reads lines from byte `from` to the size it was started with and ends at the byte after the last line it
// consumed: a complete line, or a last line that has no newline yet but already parses (a torn one is left for the next
// pass, which starts at it). Lines are split on \n alone; a transcript's JSON never holds a raw line break.
const WORKER = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const { createHash } = require('node:crypto');
const PAGE_CHARS = ${PAGE_CHARS};
const FINGERPRINT_BYTES = ${FINGERPRINT_BYTES};
const isMadeUpFinalAnswer = ${isMadeUpFinalAnswer}; // the to-human plugin's answer after a final message, which said nothing
const relayedOfRow = ${relayedOfRow}; // a subagent's message to the person, or their reply, which the main transcript keeps
const fingerprint = ${fingerprint};
// Ticket 704 (ruling A): MAWS's answer envelopes inside a person's text, read as the window reads them, each function
// from its own source (each uses its arguments alone), the block checked by the envelope's own checks.
const ASK_STEER_OPENING = ${JSON.stringify(ASK_STEER_OPENING)}; // the opening's one constant (UX wave U6e), which askSteerOpening's source names
const askSteerOpening = ${askSteerOpening};
const pastedBodies = ${pastedBodies}; // the one definition of a pasted segment's lines, rule R's
const MAX_ENVELOPE_CHECKS = ${MAX_ENVELOPE_CHECKS};
const answeredBlock = ${answeredBlock};
const envelopeSlices = ${envelopeSlices};
const takeEnvelopesOut = ${takeEnvelopesOut}; // the reader's one loop, read again until a reading takes nothing out (16 at most)
const answerOutsideTranscript = ${answerOutsideTranscript};
const pluginPrompt = ${pluginPrompt}; // a plugin's own prompt: searched by its words, not the engine's framing of them
const parseBash = ${parseBash}; // the backfill's own test of a shell row, which the split never reads
// A person's text with each answer envelope read as an answer reads outside the transcript, on a line of its own after
// the person's words; read again until a reading takes nothing out, by the reader's own loop, as the split does (an
// envelope's lines can stand around another's). White space left beside an envelope is no words of the person's. Null
// when nothing is left.
function searchableText(text) {
  const { own, envelopes } = takeEnvelopesOut(text, (part) => envelopeSlices(part, askSteerOpening, pastedBodies, answeredBlock, MAX_ENVELOPE_CHECKS));
  const answers = envelopes.map((envelope) => answerOutsideTranscript(envelope.text));
  if (answers.length === 0) return text;
  const parts = [own.trim() === '' ? '' : own, ...answers].filter((part) => part !== '');
  return parts.length === 0 ? null : parts.join('\n');
}
// The text blocks a line holds, or null when it is not JSON. A person's row (a user row with no origin, or the person's,
// that is no shell row: the row's form of the split's gate, the shell test the backfill's own) has its envelopes read
// out; a text left empty yields nothing. Board ticket 715: an origin of a kind no reader names is none, as the backfill
// lowers it (its message's origin is the person's or none), so the split reads that row as a person's.
const KNOWN_ORIGINS = ['human', 'peer', 'plugin', 'task-notification', 'coordinator'];
function blocksOf(line) {
  let row;
  try { row = JSON.parse(line.toString('utf8')); } catch { return null; }
  const message = typeof row?.uuid === 'string' && row.uuid.length > 0 && row.uuid.length <= 128 && /^[\w:-]+$/.test(row.uuid) ? row.uuid : null;
  const block = (text, i) => ({ text, message, index: message && row.type === 'assistant' && i !== undefined ? (Number.isSafeInteger(row.apiBlockIndex) && row.apiBlockIndex >= 0 ? row.apiBlockIndex : 0) + i : undefined });
  const relayed = relayedOfRow(row);
  if (relayed !== null) return [block(relayed.text)];
  if (row && ['user', 'assistant'].includes(row.type) && row.isMeta !== true && !isMadeUpFinalAnswer(row)) {
    const plugins = pluginPrompt(row);
    if (plugins !== null) return [block(plugins.text)];
    const content = row.message?.content;
    // Backfill suppresses the engine's empty prompt and its synthetic no-response marker. Neither is a place.
    const single = typeof content === 'string' ? content : Array.isArray(content) && content.length === 1 && content[0]?.type === 'text' ? content[0].text : null;
    if ((row.type === 'user' && single === ${JSON.stringify(NO_CONTENT)}) ||
        (row.type === 'assistant' && row.isApiErrorMessage !== true && row.message?.model === '<synthetic>' && single === 'No response requested.')) {
      // When locating a pre-upgrade snippet, keep its original occurrence, but with no place to land.
      return workerData.legacy ? [{ text: single, message: null }] : [];
    }
    const texts = typeof content === 'string' ? [block(content)] : Array.isArray(content)
      ? content.flatMap((b, i) => b && b.type === 'text' && typeof b.text === 'string' ? [block(b.text, i)] : []) : [];
    const kind = row.origin != null && typeof row.origin === 'object' ? row.origin.kind : undefined;
    const persons = row.type === 'user' && (kind === 'human' || !KNOWN_ORIGINS.includes(kind)) && !(typeof content === 'string' && parseBash(content) !== null);
    return persons ? texts.map((b) => ({ ...b, text: searchableText(b.text) })).filter((b) => b.text !== null) : texts;
  }
  return [];
}
async function* extract(file, size, from, started, expectHead) {
  let page = '', spans = [], first = !started, scanned = 0, consumed = from, readBytes = 0;
  async function* emit(blocks) {
    for (const { text: block, message, index } of blocks) {
      const text = (first ? '' : '\n') + block;
      first = false;
      let offset = 0;
      while (offset < text.length) {
        let count = Math.min(PAGE_CHARS - page.length, text.length - offset);
        const end = offset + count;
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) count -= 1;
        spans.push(index === undefined ? [page.length, message] : [page.length, message, index]);
        page += text.slice(offset, offset + count);
        offset += count;
        if (page.length >= PAGE_CHARS - 1 || spans.length >= 1024) { yield { text: page, spans }; page = ''; spans = []; scanned = 0; }
      }
    }
  }
  // Destroying the stream closes the file, so the fingerprint is read before it.
  const finish = async () => {
    // A resumed pass keeps the text before from: if that prefix changed while this pass ran, the text is not the file's.
    if (expectHead && await fingerprint(createHash, file, from, FINGERPRINT_BYTES) !== expectHead) throw new Error('Transcript rewritten while indexing');
    const head = await fingerprint(createHash, file, consumed, FINGERPRINT_BYTES);
    return { text: page, spans, offset: consumed, started: !first, head };
  };
  if (size <= from) return await finish();
  const input = file.createReadStream({ autoClose: false, start: from, end: size - 1 });
  let carry = [], carryLength = 0;
  try {
    for await (const chunk of input) {
      readBytes += chunk.length;
      if (readBytes >= 4 * 1024 * 1024) { parentPort.postMessage({ id, progress: true }); readBytes = 0; }
      let at = 0;
      for (let end = chunk.indexOf(10, at); end !== -1; end = chunk.indexOf(10, at)) {
        carry.push(chunk.subarray(at, end));
        const length = carryLength + end - at;
        at = end + 1;
        const line = carry.length === 1 ? carry[0] : Buffer.concat(carry);
        carry = []; carryLength = 0;
        consumed += length + 1;
        scanned += length + 1;
        const blocks = blocksOf(line);
        if (blocks) yield* emit(blocks);
        // Tool-only input also yields progress without scanning the file again.
        if (scanned >= 4 * 1024 * 1024) { yield { text: page, spans }; page = ''; spans = []; scanned = 0; }
      }
      if (at < chunk.length) { carry.push(chunk.subarray(at)); carryLength += chunk.length - at; }
    }
    if (carryLength > 0) {
      const blocks = blocksOf(Buffer.concat(carry));
      if (blocks) { consumed += carryLength; yield* emit(blocks); }
    }
    return await finish();
  } finally { input.destroy(); }
}
let reader, file, id;
let work = Promise.resolve();
parentPort.on('message', (message) => {
  work = work.then(async () => {
    if (message.type === 'start') {
      if (reader) await reader.return();
      if (file) await file.close();
      file = message.file;
      id = message.id;
      reader = extract(file, message.size, message.from, message.started, message.expectHead);
    } else if (message.id === id) {
      const result = await reader.next();
      if (result.done) { await file.close(); file = null; reader = null; }
      parentPort.postMessage({ id, ...result.value, done: result.done });
    }
  }).catch(async (error) => {
    if (file) await file.close().catch(() => {});
    file = null; reader = null;
    parentPort.postMessage({ id: message.id, error: String(error.message ?? error) });
  });
});
`;

export class SearchTextReader {
  constructor(private readonly extraction?: 'legacy') {}
  private worker: Worker | null = null;
  private active: Read | null = null;
  private stopped = false;

  // A first call (no cursor) starts a pass: from byte 0, or from `resume.offset` when the file still agrees with it, and
  // the answer's `from` says which. The last page carries the `checkpoint` the next pass can resume from.
  async read(path: string, cursor?: string, resume?: SearchCheckpoint): Promise<{ spans: SearchSpan[]; text: string; cursor: string | null; size: number; mtimeMs: number; from: number; checkpoint?: SearchCheckpoint }> {
    if (this.stopped) throw new Error('Conversation reader stopped');
    if (cursor && (this.active?.id !== cursor || this.active.path !== path)) throw new Error('Conversation read expired; restart indexing');
    if (!cursor) {
      const file = await open(path, 'r');
      try {
        const info = await file.stat();
        const ino = String(info.ino);
        const from = resume && ino === resume.ino && info.size >= resume.offset && await this.agrees(file, resume) ? resume.offset : 0;
        if (this.stopped) throw new Error('Conversation reader stopped');
        const worker = this.ensureWorker();
        this.active?.reject?.(new Error('Conversation read superseded'));
        this.active = { id: randomUUID(), path, size: info.size, mtimeMs: info.mtimeMs, from, ino, lastProgressAt: Date.now(), pending: null };
        worker.postMessage({ type: 'start', id: this.active.id, size: info.size, from, started: from > 0 && resume!.started, expectHead: from > 0 ? resume!.head : null, file }, [file]);
      } catch (error) { await file.close(); throw error; }
    }
    const active = this.active!;
    if (!active.pending) {
      active.lastProgressAt = Date.now();
      active.pending = new Promise<Page>((resolve, reject) => { active.resolve = resolve; active.reject = reject; });
      this.worker!.postMessage({ type: 'next', id: active.id });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const page = await Promise.race([active.pending, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PAGE_WAIT_MS); })]);
      if (this.active !== active) throw new Error('Conversation read superseded');
      if (!page && Date.now() - active.lastProgressAt >= 8000) {
        this.reset();
        throw new Error('Conversation extraction stalled');
      }
      if (page) {
        active.pending = null;
        if (page.done) this.active = null;
      }
      const checkpoint = page?.done ? { offset: page.offset!, ino: active.ino, head: page.head!, started: page.started! } : undefined;
      return { spans: page?.spans ?? [], text: page?.text ?? '', cursor: page?.done ? null : active.id, size: active.size, mtimeMs: active.mtimeMs, from: active.from, ...(checkpoint ? { checkpoint } : {}) };
    } finally { clearTimeout(timer); }
  }

  private async agrees(file: FileHandle, resume: SearchCheckpoint): Promise<boolean> {
    return await fingerprint(createHash, file, resume.offset, FINGERPRINT_BYTES) === resume.head;
  }

  stop(): void {
    this.stopped = true;
    this.reset();
  }

  private reset(): void {
    this.active?.reject?.(new Error('Conversation reader stopped'));
    this.active = null;
    void this.worker?.terminate();
    this.worker = null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(WORKER, { eval: true, workerData: { legacy: this.extraction === 'legacy' } });
    worker.on('message', (page: Page & { id: string; error?: string; progress?: boolean }) => {
      if (this.active?.id !== page.id) return;
      this.active.lastProgressAt = Date.now();
      if (page.error) this.active.reject?.(new Error(page.error));
      else if (!page.progress) this.active.resolve?.(page);
    });
    worker.on('error', (error) => { if (this.worker === worker) { this.active?.reject?.(error); this.worker = null; } });
    worker.on('exit', () => {
      if (this.worker === worker) { this.active?.reject?.(new Error('Conversation worker exited')); this.worker = null; }
    });
    worker.unref();
    this.worker = worker;
    return worker;
  }
}
