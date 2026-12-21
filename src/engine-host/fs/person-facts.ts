// What a transcript says between its session and the person (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md,
// "The facts it needs"): when the person last prompted it, when it last addressed them, and whether an error stands.
// Read for every session on this machine, open in a tab or not, and always from the file, the one record a terminal's,
// a background job's and MAWS's own session alike leave, so one conversation has one answer.
//
// Who said what is the backfill's own reading of each row (`recordToEvents`), the events the transcript is drawn from:
// a teammate's report without an origin, a steer written as an attachment and the bridge's rows are told apart there and
// nowhere else. What the file says and no event does is added here: an SDK session writes no `turn_duration`, so its
// turn ends at the answer that asks for no tool.
//
// Everything before the person's newest prompt is settled by it, so a reading starts from the tail and goes back only
// until it holds one, and then follows the file as it grows. What it cannot settle it says so (`unsure`).
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import type { SessionEvent } from '@shared/graph/events';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import { isMessageTool, messageCallText } from '@shared/owner/message-call';
import { PERSON_FACTS_VERSION, PersonFactsSchema, type PersonFacts } from '@shared/triage/facts';
import { TranscriptRecordSchema, type TranscriptRecord } from '@shared/wire/transcript';
import { createBackfillContext, isNoResponseMarker, recordToEvents, type BackfillContext } from './backfill';

type FileHandle = Awaited<ReturnType<typeof open>>;
type Moment = { uuid: MessageUuid; at: string };
interface Standing { promptAt: string | null; promptUuid: string | null; error: Moment | null; turn: 'person' | 'other' | 'unseen'; failedInTurn: boolean; calls: ReadonlySet<string> }

// A session quiet this long is placed by its age whatever its facts say, so only one written to since is read further
// back than its tail (the spec's three days, and one more for a clock or a zone).
export const DEEP_READ_AGE_MS = 4 * 86_400_000;
// How far back a reading looks for the person's newest prompt. A session that wrote more than this without a word of
// theirs is unsure of what lies before.
export const FACTS_WINDOWS: readonly number[] = [1024 * 1024, 8 * 1024 * 1024, 64 * 1024 * 1024];
const CHUNK = 1024 * 1024;
const KEPT = 64; // the folds kept to follow a growing file from where they stand
const DEEP_AT_ONCE = 2;

const MARK = /<(?:need-input|essential)>/;
// The API reasons after which the turn goes on: a tool's result, or the engine's own continuation of a paused one.
const GOES_ON: ReadonlySet<unknown> = new Set(['tool_use', 'pause_turn', null, undefined]);

/** The facts of one conversation, folded over its rows in the file's order. */
export class FactFold {
  private readonly ctx: BackfillContext;
  private promptAt: string | null = null;
  private promptUuid: string | null = null;
  private presentAt: string | null = null;
  private addressed: Moment | null = null;
  private error: Moment | null = null;
  // Whose the open turn is, and whether an answer of its own ended it: the next answer without a new opener is still its.
  private turn: 'person' | 'other' | 'unseen' = 'unseen';
  private failedInTurn = false;
  private calls: ReadonlySet<string> = new Set(); // the messages to the person whose result is not in
  private before: Standing | null = null; // as it stood when the last turn opened, which a local command gives back
  private from: string | null = null; // the first row's time
  private unseenEnd: string | null = null; // when a turn ended whose opening no row read here holds
  private readonly whole: boolean; // the reading began at the file's start

  constructor(sessionId: SessionId, whole: boolean) {
    this.ctx = createBackfillContext({ sessionId, agent: null });
    this.whole = whole;
  }

  /** Whether nothing further up the file could change the facts. */
  get settled(): boolean {
    return this.whole || this.promptAt !== null;
  }

  /** The newest prompt's own row, which says whether the first one was the only one. */
  get newestPrompt(): string | null {
    return this.promptUuid;
  }

  /** Whether a line may say something here; a line passed over still tells the mapping where the turn stands. */
  wants(line: Buffer): boolean {
    if (line.includes('"type":"assistant"')) {
      if (line.includes('__message"') || line.includes('"isApiErrorMessage":true') || line.includes('<need-input>') || line.includes('<essential>') || !line.includes('"stop_reason":"tool_use"')) return true;
      if (line.includes('"isSidechain":true')) return false;
      this.ctx.inToolLoop = this.ctx.lastAssistantWasApiError = false;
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
  }

  facts(script: boolean): PersonFacts {
    return PersonFactsSchema.parse({
      v: PERSON_FACTS_VERSION, promptAt: this.promptAt, presentAt: this.presentAt, addressed: this.addressed, error: this.error,
      unsure: this.promptAt !== null ? null : (this.unseenEnd ?? (this.whole ? null : (this.from ?? this.ctx.lastAt))), script,
    });
  }

  private event(event: SessionEvent, record: TranscriptRecord): void {
    switch (event.kind) {
      case 'turn.started':
        this.before = { promptAt: this.promptAt, promptUuid: this.promptUuid, error: this.error, turn: this.turn, failedInTurn: this.failedInTurn, calls: this.calls };
        this.calls = new Set();
        this.failedInTurn = false;
        if (startedByPerson(event, record)) this.prompted(event.at, event.userMessageUuid);
        else this.turn = 'other';
        return;
      case 'user.message':
        if (event.origin === 'interrupt-marker') {
          this.turn = 'other'; // whoever stopped it was there; what follows is no answer of the turn's
          this.calls = new Set();
        } else if ((event.origin === 'human' && !event.isSynthetic) || event.arrival?.some((entry) => answersPerson(entry))) {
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
        } else if (event.isError) this.failed(event.id as string, event.at);
        else this.ended(event.id as string, event.at);
        return;
      case 'tool.use':
        if (isMessageTool(event.toolName) && messageCallText(event.input) !== null) this.calls = new Set([...this.calls, event.toolUseId]);
        return;
      case 'tool.result':
        if (!this.calls.has(event.toolUseId)) return;
        this.calls = new Set([...this.calls].filter((call) => call !== event.toolUseId));
        if (!event.isError) this.addressed = { uuid: event.messageUuid ?? (event.id as string as MessageUuid), at: event.at };
        return;
      case 'assistant.block.complete':
        if (event.block.type === 'text' && typeof event.block.text === 'string' && MARK.test(event.block.text)) this.addressed = { uuid: event.messageUuid, at: event.at };
        return;
    }
  }

  private reply(record: TranscriptRecord): void {
    if (typeof record.uuid !== 'string' || typeof record.timestamp !== 'string') return;
    if (record.isApiErrorMessage === true) return this.failed(record.uuid, record.timestamp);
    if (isNoResponseMarker(record)) return;
    this.answered();
    if (!GOES_ON.has((record.message as { stop_reason?: unknown } | undefined)?.stop_reason)) this.ended(record.uuid, record.timestamp);
  }

  private prompted(at: string, uuid: string | null): void {
    this.promptAt = at;
    this.promptUuid = uuid;
    this.error = null;
    this.turn = 'person';
  }

  // The engine wrote an answer of the turn after its error, so the turn did not end there.
  private answered(): void {
    if (this.failedInTurn) this.error = null;
    this.failedInTurn = false;
  }

  private failed(uuid: string, at: string): void {
    if (this.failedInTurn) return; // the error's row, then the turn's own end
    this.failedInTurn = true;
    this.error = { uuid: uuid as MessageUuid, at };
  }

  private ended(uuid: string, at: string): void {
    if (this.failedInTurn) return;
    if (this.turn === 'unseen') this.unseenEnd = at;
    if (this.turn === 'person' && at !== this.addressed?.at) this.addressed = { uuid: uuid as MessageUuid, at };
  }
}

// The mapping gives a turn no origin where the row names none: the person's typed prompt, and a plugin's own row that no
// reader claims. Words the bridge delivered while nothing ran open their turn under their own id, not the wake's.
function startedByPerson(event: Extract<SessionEvent, { kind: 'turn.started' }>, record: TranscriptRecord): boolean {
  if (event.origin === 'human') return true;
  if (event.origin !== null) return false;
  if (event.userMessageUuid !== record.uuid) return true;
  const kind = (record.origin as { kind?: unknown } | null | undefined)?.kind;
  return kind === undefined || kind === 'human';
}

// The person's answer to a question left for later comes back in a turn of the engine's own: it is their word all the same.
function answersPerson(entry: NonNullable<Extract<SessionEvent, { kind: 'user.message' }>['arrival']>[number]): boolean {
  return entry.class === 'answer' ? !entry.dismissed : entry.class === 'sheet';
}

// ---- the reader ------------------------------------------------------------------------------------------------------

export interface FactsSource { path: string; size: number; mtimeMs: number; dev: number; ino: number; entrypoint: string | null; root: string | null }

interface Kept { dev: number; ino: number; fold: FactFold; offset: number; first: string | null }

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
    if (known !== undefined && known.dev === source.dev && known.ino === source.ino && known.offset <= size) {
      known.offset = await foldRange(file, known.fold, known.offset, size);
      this.keep(path, known);
      if (known.fold.settled) return known.fold.facts(isScript(source, known));
    }
    let fold = new FactFold(id, tail.length >= size);
    let offset = foldBuffer(fold, tail, size - tail.length, tail.length < size);
    const deep = this.now() - source.mtimeMs < DEEP_READ_AGE_MS ? this.windows : [];
    if (!fold.settled && deep.length > 0) {
      await this.enter();
      try {
        for (const window of deep) {
          const start = Math.max(0, size - window);
          if (window <= tail.length) continue;
          fold = new FactFold(id, start === 0);
          offset = await foldRange(file, fold, start, size, start > 0);
          if (fold.settled) break;
        }
      } finally {
        this.leave();
      }
    }
    const entry = { dev: source.dev, ino: source.ino, fold, offset, first: scripted(source.entrypoint) ? (firstPrompt(id, head) ?? source.root) : null };
    this.keep(path, entry);
    return fold.facts(isScript(source, entry));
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
const isScript = (source: FactsSource, { fold, first }: Kept): boolean => scripted(source.entrypoint) && fold.settled && (fold.newestPrompt === null || fold.newestPrompt === first);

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

// Each whole line of `buffer`; answers how many of its bytes they took. What follows the last newline is being written.
function eachLine(buffer: Buffer, cutFirst: boolean, take: (line: Buffer) => void): number {
  let from = cutFirst ? buffer.indexOf(0x0a) + 1 : 0;
  if (cutFirst && from === 0) return 0;
  for (let end = buffer.indexOf(0x0a, from); end !== -1; end = buffer.indexOf(0x0a, from)) {
    if (end > from) take(buffer.subarray(from, end));
    from = end + 1;
  }
  return from;
}

function foldBuffer(fold: FactFold, buffer: Buffer, start: number, cutFirst: boolean): number {
  return start + eachLine(buffer, cutFirst, (line) => readLine(fold, line));
}

// Folds the lines of [from, size); answers the offset after the last whole one. `cut`: `from` lies inside a line.
async function foldRange(file: FileHandle, fold: FactFold, from: number, size: number, cut = false): Promise<number> {
  let rest: Buffer = Buffer.alloc(0);
  let position = from;
  let taken = from;
  let cutFirst = cut;
  while (position < size) {
    const chunk = Buffer.allocUnsafe(Math.min(CHUNK, size - position));
    const { bytesRead } = await file.read(chunk, 0, chunk.length, position);
    if (bytesRead === 0) break; // it shrank: the next change reads it afresh
    position += bytesRead;
    const bytes = rest.length === 0 ? chunk.subarray(0, bytesRead) : Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
    const used = eachLine(bytes, cutFirst, (line) => readLine(fold, line));
    if (used > 0) cutFirst = false;
    taken += used;
    rest = Buffer.from(bytes.subarray(used));
  }
  return taken;
}
