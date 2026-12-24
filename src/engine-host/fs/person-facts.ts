// What a transcript says between its session and the person (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md,
// "The facts it needs"): when the person last prompted it, when it last addressed them, and whether an error stands.
// Read for every session on this machine, open in a tab or not, and always from the file, the one record a terminal's,
// a background job's and MAWS's own session alike leave, so one conversation has one answer.
//
// Who said what is the backfill's own reading of each row (`recordToEvents`), the events the transcript is drawn from:
// a teammate's report without an origin, a steer written as an attachment and the bridge's rows are told apart there and
// nowhere else. What the file says and no event does is added here. An SDK session writes no `turn_duration`: its turn
// ends at an answer that asks for no tool, unless the turn goes on from there, as it does when a Stop hook sends it on.
// So such an answer is the turn's last only once a later row says so, and until then it is told as one that may not be
// (`answer`).
//
// Everything before the person's newest prompt is settled by it, so a reading starts from the tail and goes back only
// until it holds one, and then follows the file as it grows. What it cannot settle it says so (`unsure`, `errorUnsure`).
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import { sheetDeliveriesOf } from '@shared/engine/arrival-schema';
import { isPullTell } from '@shared/engine/pull-tell';
import type { SessionEvent } from '@shared/graph/events';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import { marksOf } from '@shared/owner/marks';
import { isMessageTool, messageCallText } from '@shared/owner/message-call';
import { relayedOf } from '@shared/owner/relayed';
import { PERSON_FACTS_VERSION, PersonFactsSchema, WORDS_MAX, type PersonFacts } from '@shared/triage/facts';
import { TranscriptRecordSchema, type TranscriptRecord } from '@shared/wire/transcript';
import { createBackfillContext, isNoResponseMarker, recordToEvents, type BackfillContext } from './backfill';

type FileHandle = Awaited<ReturnType<typeof open>>;
type Moment = { uuid: MessageUuid; at: string };
type Word = { id: string; at: string; told: boolean }; // `told`: a message, which addresses the person where a program prompted too
interface Standing {
  promptAt: string | null; promptUuid: string | null; addressed: Moment | null; told: Moment | null; words: readonly Word[]; error: Moment | null; failure: Moment | null;
  turn: 'person' | 'other' | 'unseen'; answer: Moment | null; stopped: boolean; unseenEnd: string | null; calls: ReadonlySet<string>;
}

// A session quiet this long is placed by its age whatever was said to the person in it, so only one written to since is
// read back to their prompt (the spec's three days, and one more for a clock or a zone). An error that stands outranks
// its age, so an older one is still searched for a failure; and one that a program started is read back at any age.
export const DEEP_READ_AGE_MS = 4 * 86_400_000;
// How far back a reading looks for the person's newest prompt. A session that wrote more than this without a word of
// theirs is unsure of what lies before.
export const FACTS_WINDOWS: readonly number[] = [1024 * 1024, 8 * 1024 * 1024, 64 * 1024 * 1024];
const CHUNK = 1024 * 1024;
const KEPT = 64; // the folds kept to follow a growing file from where they stand
const DEEP_AT_ONCE = 2;
const ROW_REACH = 64 * 1024; // a failure's row begins no further before its mark than this

const FAILURE = '"isApiErrorMessage":true'; // in the row of every failure, and escaped where a text quotes it
const MARK = /<(?:need-input|essential)>/; // a text without either holds no mark: not parsed
// The API reasons after which the turn goes on: a tool's result, or the engine's own continuation of a paused one.
const GOES_ON: ReadonlySet<unknown> = new Set(['tool_use', 'pause_turn', null, undefined]);

/** The facts of one conversation, folded over its rows in the file's order. */
export class FactFold {
  private readonly ctx: BackfillContext;
  private promptAt: string | null = null;
  private promptUuid: string | null = null;
  private presentAt: string | null = null;
  private addressed: Moment | null = null;
  private told: Moment | null = null; // of what addressed them, the newest message: all there is where a program prompted
  private words: readonly Word[] = []; // each thing that addressed them since that prompt
  private error: Moment | null = null; // of a turn that is over: only the person's prompt ends it
  private failure: Moment | null = null; // of the open turn, which goes on if the engine answers after it
  // Whose the open turn is, and whether an answer of its own ended it: the next answer without a new opener is still its.
  private turn: 'person' | 'other' | 'unseen' = 'unseen';
  private answer: Moment | null = null; // the open turn's newest answer that asked for no tool, while the turn may go on from it
  private stopped = false; // the Stop hooks ran after that answer and none sent the turn on
  private calls: ReadonlySet<string> = new Set(); // the messages to the person whose result is not in
  private before: Standing | null = null; // as it stood when the last turn opened, which a local command gives back
  private from: string | null = null; // the first row's time
  private unseenEnd: string | null = null; // when a turn ended whose opening no row read here holds
  private readonly whole: boolean; // the reading began at the file's start
  // Whether what was read says if a turn runs. Until it does, a row cannot be told from its words alone: a terminal's
  // command reads as a prompt without the row above it, and words left for a turn to come as a steer. Such a row opens
  // a turn whose opener is not known, and no prompt.
  private oriented: boolean;

  constructor(sessionId: SessionId, whole: boolean) {
    this.ctx = createBackfillContext({ sessionId, agent: null });
    this.whole = this.oriented = whole;
  }

  /** Whether nothing further up the file could change the facts. */
  get settled(): boolean {
    return this.whole || this.promptAt !== null;
  }

  /** Whether a failure stands at the end of what was read. */
  get failed(): boolean {
    return this.failure !== null || this.error !== null;
  }

  /** The newest prompt's own row, which says whether the first one was the only one. */
  get newestPrompt(): string | null {
    return this.promptUuid;
  }

  /** Whether a line may say something here; a line passed over still tells the mapping where the turn stands. */
  wants(line: Buffer): boolean {
    if (this.ctx.ring !== null || this.ctx.waitingWords.length > 0) return true; // the mapping holds rows until a later one places them
    if (line.includes('"type":"assistant"')) {
      if (line.includes('__message"') || line.includes(FAILURE) || line.includes('<need-input>') || line.includes('<essential>') || !line.includes('"stop_reason":"tool_use"')) return true;
      if (line.includes('"isSidechain":true')) return false;
      this.ctx.inToolLoop = this.ctx.lastAssistantWasApiError = this.ctx.idle = this.ctx.unanswered = false;
      this.ctx.running = this.oriented = true;
      this.answered(); // the turn went on past a failure
      return false;
    }
    if (line.includes('"type":"user"')) {
      if (this.calls.size > 0 || !line.includes('"type":"tool_result"')) return true;
      if (!line.includes('"isSidechain":true')) this.ctx.inToolLoop = true;
      // a result whose text quotes a prompt's shape is still only a result; anything beside it is read whole
      return line.includes('"type":"text"') || line.includes('Request interrupted');
    }
    if (line.includes('"type":"attachment"')) return line.includes('"queued_command"') || line.includes('"hook_additional_context"');
    return line.includes('"type":"system"');
  }

  read(record: TranscriptRecord): void {
    if (record.isSidechain === true) return;
    if (this.from === null && typeof record.timestamp === 'string') this.from = record.timestamp;
    for (const event of recordToEvents(record, this.ctx)) this.event(event, record);
    if (record.type === 'assistant') this.reply(record);
    else if (record.type === 'system' && record.subtype === 'stop_hook_summary') this.stopped = this.answer !== null && !addsContext(record);
    this.oriented ||= this.ctx.running || this.ctx.idle;
  }

  /**
   * `stamp`: the file's own time, which bounds what lies before a reading that met no row with a time.
   * `failuresRead`: what lies before the reading was searched too, and holds no failure.
   */
  facts(script: boolean, stamp: string, failuresRead: boolean): PersonFacts {
    const before = this.settled ? null : (this.from ?? stamp); // no row further up is later than this
    const answer = this.turn === 'person' && !script ? this.answer : null;
    const unseenEnd = this.turn === 'unseen' && this.answer !== null ? this.answer.at : this.unseenEnd;
    const words = [...(script ? this.words.filter(({ told }) => told) : this.words), ...(this.stopped && answer !== null ? [{ id: answer.uuid, at: answer.at }] : [])].slice(-WORDS_MAX);
    return PersonFactsSchema.parse({
      v: PERSON_FACTS_VERSION, promptAt: this.promptAt, presentAt: this.presentAt, error: this.failure ?? this.error,
      addressed: script ? this.told : this.stopped && answer !== null ? answer : this.addressed,
      unsure: this.promptAt !== null ? null : (unseenEnd ?? before), script,
      ...(words.length > 0 && { words: words.map(({ id, at }) => ({ id, at })) }),
      ...(answer !== null && !this.stopped && { answer }),
      ...(before !== null && !this.failed && !failuresRead && { errorUnsure: before }),
    });
  }

  private event(event: SessionEvent, record: TranscriptRecord): void {
    switch (event.kind) {
      case 'turn.started':
        this.before = { promptAt: this.promptAt, promptUuid: this.promptUuid, addressed: this.addressed, told: this.told, words: this.words, error: this.error, failure: this.failure, turn: this.turn, answer: this.answer, stopped: this.stopped, unseenEnd: this.unseenEnd, calls: this.calls };
        this.calls = new Set();
        this.answerStands();
        this.failureStands();
        if (startedByPerson(event, record)) this.prompted(event.at, event.userMessageUuid);
        else this.turn = this.oriented ? 'other' : 'unseen';
        return;
      case 'user.message':
        if (event.origin === 'interrupt-marker') {
          this.turn = 'other'; // whoever stopped it was there; what follows is no answer of the turn's, nor was the last its end
          this.wentOn();
          this.calls = new Set();
        } else if ((event.origin === 'human' && !event.isSynthetic && !toldByMaws(record)) || event.arrival?.some((entry) => answersPerson(entry))) {
          // a prompt, or a steer, whose answer is the end of the turn it joined
          this.prompted(event.at, event.messageUuid);
        }
        return;
      case 'turn.ended':
        if (event.numTurns === 0) {
          // A turn that ran nothing addresses nobody. A prompt a hook stopped is still the person's word; a local command
          // says that they were there and asked the agent nothing, so what ran before it, or still runs, stands.
          if (event.resultText !== null || this.before === null) return;
          Object.assign(this, this.before);
          this.presentAt = event.at;
        } else if (this.failure !== null) this.failureStands();
        else if (this.answer !== null) this.answerStands(); // at the answer's own time: its end says nothing more to them
        else if (!event.isError) this.ended({ uuid: event.id as string as MessageUuid, at: event.at });
        return;
      case 'hook.finished':
        this.wentOn(); // a hook's feedback, which the agent answers in the same turn
        return;
      case 'tool.use':
        if (isMessageTool(event.toolName) && messageCallText(event.input) !== null) this.calls = new Set([...this.calls, event.toolUseId]);
        return;
      case 'tool.result':
        if (!this.calls.has(event.toolUseId)) return;
        this.calls = new Set([...this.calls].filter((call) => call !== event.toolUseId));
        if (!event.isError) this.tell({ uuid: event.messageUuid ?? (event.id as string as MessageUuid), at: event.at }, event.toolUseId);
        return;
      case 'subagent.message': {
        const relayed = relayedOf(event);
        if (relayed?.direction === 'from_child') this.tell({ uuid: record.uuid as MessageUuid, at: event.at }, record.uuid as string);
        else if (relayed !== null) this.presentAt = event.at; // the person answered a subagent: they were there, and asked the session nothing
        return;
      }
      case 'assistant.block.complete':
        if (event.block.type === 'text' && typeof event.block.text === 'string' && MARK.test(event.block.text) && marksOf(event.block.text, event).length > 0) {
          this.tell({ uuid: event.messageUuid, at: event.at }, event.messageUuid);
        }
        return;
    }
  }

  private reply(record: TranscriptRecord): void {
    if (typeof record.uuid !== 'string' || typeof record.timestamp !== 'string') return;
    if (record.isApiErrorMessage === true) {
      this.wentOn();
      this.failure ??= { uuid: record.uuid as MessageUuid, at: record.timestamp };
      return;
    }
    if (isNoResponseMarker(record)) return;
    this.answered();
    if (!GOES_ON.has((record.message as { stop_reason?: unknown } | undefined)?.stop_reason)) this.answer = { uuid: record.uuid as MessageUuid, at: record.timestamp };
  }

  // What was said to them before their prompt is settled by it, as a failure is, and it tells more than a command did.
  private prompted(at: string, uuid: string | null): void {
    if (!this.oriented) {
      this.turn = 'unseen';
      return;
    }
    this.promptAt = at;
    this.promptUuid = uuid;
    this.presentAt = null;
    this.addressed = this.told = this.error = this.failure = null;
    this.words = [];
    this.wentOn();
    this.turn = 'person';
  }

  // The engine wrote an answer of the turn after its error, so the turn did not end there. An earlier turn's stands.
  private answered(): void {
    this.failure = null;
    this.wentOn();
  }

  // The turn did not end at its last answer: that one is no word to the person. A message they were sent stays one.
  private wentOn(): void {
    this.answer = null;
    this.stopped = false;
  }

  private answerStands(): void {
    if (this.answer !== null) this.ended(this.answer);
    this.wentOn();
  }

  // The turn is over, or gave way to another: nothing of its own can follow its error.
  private failureStands(): void {
    this.error = this.failure ?? this.error;
    this.failure = null;
  }

  private ended(end: Moment): void {
    if (this.turn === 'unseen') this.unseenEnd = end.at;
    if (this.turn !== 'person' || end.at === this.addressed?.at) return;
    this.addressed = end;
    this.words = [...this.words, { id: end.uuid, at: end.at, told: false }].slice(-WORDS_MAX);
  }

  private tell(moment: Moment, id: string): void {
    this.told = this.addressed = moment;
    this.words = [...this.words, { id, at: moment.at, told: true }].slice(-WORDS_MAX);
  }
}

// The mapping gives a turn no origin where the row names none: the person's typed prompt, and a plugin's own row that no
// reader claims. Words the bridge delivered while nothing ran open their turn under their own id, not the wake's.
function startedByPerson(event: Extract<SessionEvent, { kind: 'turn.started' }>, record: TranscriptRecord): boolean {
  if (toldByMaws(record)) return false;
  if (event.origin === 'human') return true;
  if (event.origin !== null) return false;
  if (event.userMessageUuid !== record.uuid) return true;
  const kind = (record.origin as { kind?: unknown } | null | undefined)?.kind;
  return kind === undefined || kind === 'human';
}

// MAWS's own word of a pull request (src/shared/engine/pull-tell.ts) goes in as a prompt does, and nobody was there.
function toldByMaws(record: TranscriptRecord): boolean {
  const { message, attachment } = record as { message?: { content?: unknown }; attachment?: { prompt?: unknown } };
  const content = message?.content ?? attachment?.prompt;
  const text = Array.isArray(content) && content.length === 1 ? (content[0] as { text?: unknown }).text : content;
  return typeof text === 'string' && isPullTell(text);
}

// Stop hooks that gave the agent words of theirs: it goes on to answer them, so their end is not the turn's.
const addsContext = ({ hookAdditionalContext: words }: TranscriptRecord): boolean => Array.isArray(words) && words.length > 0;

// The person's answer to a question left for later comes back in a turn of the engine's own: it is their word all the
// same. Questions they only dismissed were not answered, and a sheet may bring back nothing but such ones.
function answersPerson(entry: NonNullable<Extract<SessionEvent, { kind: 'user.message' }>['arrival']>[number]): boolean {
  if (entry.class === 'answer') return !entry.dismissed;
  return sheetDeliveriesOf([entry]).some(({ answered }) => answered.length > 0);
}

// ---- the reader ------------------------------------------------------------------------------------------------------

export interface FactsSource { path: string; size: number; mtimeMs: number; dev: number; ino: number; entrypoint: string | null; root: string | null }

// `first`: the first prompt's row, once the file's head holds one; `headRead`, how much of the head was searched for it.
// `from` and `offset` bound the whole lines the fold read, and `mark` is the bytes just before `offset`: a file that no
// longer holds them there was written anew, not added to.
interface Kept { dev: number; ino: number; fold: FactFold; from: number; offset: number; mark: Buffer; first: string | null; headRead: number }

/** Reads each transcript's facts, and follows the ones that grow from where the last reading ended. */
export class PersonFactsReader {
  private readonly kept = new Map<string, Kept>();
  private running = 0;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly now: () => number = Date.now, private readonly windows: readonly number[] = FACTS_WINDOWS) {}

  // `head` and `tail` are the summary's windows of the same open file.
  async read(file: FileHandle, source: FactsSource, head: Buffer, tail: Buffer): Promise<PersonFacts> {
    const { path, size } = source;
    const id = sessionIdOf(path);
    const known = this.kept.get(path);
    if (known !== undefined && known.dev === source.dev && known.ino === source.ino && known.offset <= size && (await holds(file, known, tail, size))) {
      known.offset = (await foldRange(file, known.fold, known.offset, size)).to;
      known.mark = markOf(known.offset, tail, size) ?? NO_MARK;
      this.keep(path, known);
      if (known.fold.settled) return factsOf(source, known, head, false);
    }
    const start = size - tail.length;
    const fold = new FactFold(id, start === 0);
    const read = eachLine(tail, start > 0, (line) => readLine(fold, line));
    const entry: Kept = { dev: source.dev, ino: source.ino, fold, from: start + read.from, offset: start + read.to, mark: NO_MARK, first: null, headRead: 0 };
    let failuresRead = false;
    if (!entry.fold.settled && head.length >= start && this.windows.some((window) => window >= size)) {
      // the summary's two windows hold the whole file between them
      const whole = new FactFold(id, true);
      entry.offset = eachLine(Buffer.concat([head.subarray(0, start), tail]), false, (line) => readLine(whole, line)).to;
      entry.fold = whole;
      entry.from = 0;
    }
    if (!entry.fold.settled) {
      await this.enter();
      try {
        // Whose a session is does not go stale: a program's is left out of the person's lists at any age, and only its
        // newest prompt says that nobody took it up. Reading back to that takes what a search for a failure would.
        if (this.now() - source.mtimeMs < DEEP_READ_AGE_MS || scripted(source.entrypoint)) await this.toPrompt(file, id, size, tail.length, entry);
        else failuresRead = await this.toFailure(file, id, size, tail.length, entry);
      } finally {
        this.leave();
      }
    }
    entry.mark = markOf(entry.offset, tail, size) ?? NO_MARK;
    this.keep(path, entry);
    return factsOf(source, entry, head, failuresRead);
  }

  // Reads further back until the person's prompt, or the bound.
  private async toPrompt(file: FileHandle, id: SessionId, size: number, read: number, entry: Kept): Promise<void> {
    for (const window of this.windows) {
      if (window <= read) continue;
      await foldFrom(file, id, size, Math.max(0, size - window), entry);
      if (entry.fold.settled) return;
    }
  }

  // Searches further back for a failure's row and reads from there, until a failure stands or the person's prompt
  // settles it. Answers whether everything up to the file's start was searched. Each reading takes at least twice the one
  // before, so a file full of failures that were got over costs no more than two readings of the bound.
  private async toFailure(file: FileHandle, id: SessionId, size: number, read: number, entry: Kept): Promise<boolean> {
    const floor = Math.max(0, size - Math.max(read, ...this.windows));
    let start = size - read;
    while (!entry.fold.failed && !entry.fold.settled) {
      const row = await lastOffsetOf(file, FAILURE, floor, entry.from);
      if (row === null) return floor === 0;
      if (start === floor) return false; // the row the bound cuts
      start = Math.max(floor, Math.min(row - ROW_REACH, size - 2 * (size - start)));
      await foldFrom(file, id, size, start, entry);
    }
    return false;
  }

  forget(path: string): void {
    this.kept.delete(path);
  }

  private keep(path: string, entry: Kept): void {
    this.kept.delete(path);
    this.kept.set(path, entry);
    if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value as string);
  }

  // A burst of long transcripts at a first start is read a few at a time: each holds a chunk, and the host has turns to serve.
  private async enter(): Promise<void> {
    if (this.running >= DEEP_AT_ONCE) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.running += 1;
  }

  private leave(): void {
    this.running -= 1;
    this.queue.shift()?.();
  }
}

// A session a program started through the SDK (`claude -p`, another app), which nobody took up by typing after its first
// prompt. MAWS's own entry point is the TypeScript SDK's, so another program that uses that one reads as MAWS's.
const scripted = (entrypoint: string | null): boolean => entrypoint !== null && entrypoint.startsWith('sdk') && entrypoint !== OWN_ENTRYPOINT;

function factsOf(source: FactsSource, entry: Kept, head: Buffer, failuresRead: boolean): PersonFacts {
  return entry.fold.facts(isScript(source, entry, head), new Date(source.mtimeMs).toISOString(), failuresRead);
}

function isScript(source: FactsSource, entry: Kept, head: Buffer): boolean {
  if (!scripted(source.entrypoint) || !entry.fold.settled) return false;
  if (entry.first === null && head.length > entry.headRead) {
    entry.first = firstPrompt(sessionIdOf(source.path), head);
    entry.headRead = head.length;
  }
  return entry.fold.newestPrompt === null || entry.fold.newestPrompt === (entry.first ?? source.root);
}

function firstPrompt(id: SessionId, head: Buffer): string | null {
  const fold = new FactFold(id, true);
  let first: string | null = null;
  eachLine(head, false, (line) => {
    if (first !== null) return;
    readLine(fold, line);
    first = fold.newestPrompt;
  });
  return first;
}

const NO_MARK = Buffer.alloc(0);
const MARK_BYTES = 256;

// The bytes that end at `offset`, copied out of the file's tail; null where the tail does not reach them.
function markOf(offset: number, tail: Buffer, size: number): Buffer | null {
  const end = offset - (size - tail.length);
  return end <= 0 ? null : Buffer.from(tail.subarray(Math.max(0, end - MARK_BYTES), end));
}

// Whether the file still holds, just before where its reading stands, what stood there.
async function holds(file: FileHandle, { offset, mark }: Kept, tail: Buffer, size: number): Promise<boolean> {
  if (mark.length === 0) return true;
  const from = offset - mark.length;
  const inTail = from - (size - tail.length);
  if (inTail >= 0) return mark.equals(tail.subarray(inTail, inTail + mark.length));
  const bytes = Buffer.alloc(mark.length);
  const { bytesRead } = await file.read(bytes, 0, mark.length, from);
  return bytesRead === mark.length && mark.equals(bytes);
}

const sessionIdOf = (path: string): SessionId => basename(path, '.jsonl') as SessionId;

function readLine(fold: FactFold, line: Buffer): void {
  if (!fold.wants(line)) return;
  try {
    const parsed = TranscriptRecordSchema.safeParse(JSON.parse(line.toString('utf8').replace(/^\0+/, '')));
    if (parsed.success) fold.read(parsed.data);
  } catch {
    // a line that is not a record says nothing, as for every reader of the file
  }
}

// Each whole line of `buffer`; answers where the first of them begins and the last ends. What follows the last newline is
// being written.
function eachLine(buffer: Buffer, cutFirst: boolean, take: (line: Buffer) => void): { from: number; to: number } {
  const first = cutFirst ? buffer.indexOf(0x0a) + 1 : 0;
  if (cutFirst && first === 0) return { from: buffer.length, to: 0 };
  let from = first;
  for (let end = buffer.indexOf(0x0a, from); end !== -1; end = buffer.indexOf(0x0a, from)) {
    if (end > from) take(buffer.subarray(from, end));
    from = end + 1;
  }
  return { from: first, to: from };
}

// A fresh fold of the lines after `start`, which may lie inside a line.
async function foldFrom(file: FileHandle, id: SessionId, size: number, start: number, entry: Kept): Promise<void> {
  entry.fold = new FactFold(id, start === 0);
  const read = await foldRange(file, entry.fold, start, size, start > 0);
  entry.from = read.from;
  entry.offset = read.to;
}

// Folds the lines of [start, size); answers where the first whole one begins and the last ends. `cut`: `start` lies
// inside a line.
async function foldRange(file: FileHandle, fold: FactFold, start: number, size: number, cut = false): Promise<{ from: number; to: number }> {
  let rest: Buffer = Buffer.alloc(0);
  let position = start;
  let from = cut ? size : start;
  let to = start;
  let cutFirst = cut;
  while (position < size) {
    const chunk = Buffer.allocUnsafe(Math.min(CHUNK, size - position));
    const { bytesRead } = await file.read(chunk, 0, chunk.length, position);
    if (bytesRead === 0) break; // it shrank: the next change reads it afresh
    position += bytesRead;
    const bytes = rest.length === 0 ? chunk.subarray(0, bytesRead) : Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
    const used = eachLine(bytes, cutFirst, (line) => readLine(fold, line));
    if (cutFirst && used.to > 0) {
      from = to + used.from;
      cutFirst = false;
    }
    to += used.to;
    rest = Buffer.from(bytes.subarray(used.to));
  }
  return { from, to };
}

// Where `text` stands last in [start, end) of the file, or null.
async function lastOffsetOf(file: FileHandle, text: string, start: number, end: number): Promise<number | null> {
  const buffer = Buffer.allocUnsafe(Math.max(0, Math.min(CHUNK, end - start)));
  for (let to = end; to - start >= text.length;) {
    const at = Math.max(start, to - buffer.length);
    const { bytesRead } = await file.read(buffer, 0, to - at, at);
    const found = buffer.subarray(0, bytesRead).lastIndexOf(text);
    if (found !== -1) return at + found;
    if (at === start) return null;
    to = at + text.length - 1; // one that lies across the edge
  }
  return null;
}
