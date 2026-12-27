// The light form of one launch, kept in the engine host's memory as long as its stream is (docs/doperpowers/specs/
// 2026-12-24-rw5-current-view-design.md, "Cut by weight" and "What the host keeps"): every event of it, in order, with
// its long texts cut (`shared/graph/light-event.ts`), and the newest of those it cut, whole. An opening is made from it
// alone, so none waits for a journal. It is added to as events pass, live or in the fold of an adopted launch's journal.
// Main keeps one too of a launch on another machine that is open here, made of what that machine's opening told and of
// the events since (src/main/lane-b/remote-session.ts): what was light there stays light here.
//
// It leaves out a request to the plugin surface, and of a block of the model's that finished, the pieces between its
// first, which places it in time, and its finished form, which says it whole. A block a turn's edge stands in is
// interrupted and keeps every piece: its reader closed it there, and draws it from its pieces alone.
//
// Each event is held as its JSON, light or whole. A cut text is a slice, which would keep the whole text it was cut from
// in memory (a launch of 48 MB for a light form of 1 MB); its JSON is a copy. So what is kept is the light form, up to
// twice an opening's newest part, and the cut calls still without a result, up to `WAITING_CALLS` newest parts of them.
import type { SessionEvent } from '@shared/graph/events';
import type { EventId, ToolUseId } from '@shared/graph/ids';
import { liveEventIdOf } from '@shared/graph/event-id';
import { answerOf, isLeftOut, isLight, isUndrawn, LARGE_HEAD, lightOf, type OpeningEvent } from '@shared/graph/light-event';

/** What an opening may carry whole of the newest events that are cut in the light form, by their JSON's UTF-8 bytes. */
export const NEWEST_BYTES = 128 * 1024;

const WAITING_CALLS = 8;

/** An event's place in its launch: its row, and its place among the row's events (-1: before the first). */
export interface LaunchPlace {
  seq: number;
  idx: number;
}

/** Every event of a launch, or every one after a place in it, each whole or light. */
export interface Opening extends OpeningPlaces {
  events: OpeningEvent[];
}
/** The same as one text, its events' JSON as it is held: made and passed on without reading them (`OpeningSchema`'s `text`). */
export interface OpeningText extends OpeningPlaces {
  text: string;
}
interface OpeningPlaces {
  lastSeq: number; // of the launch's last event, one left out included: where the live events go on from; 0 before the first
  lastIdx: number; // that event's place in its row; -1 before the first
  bytes: number; // the events' JSON
  lightThrough: number | null; // the seq of the newest event that is light for its age: the content to ask for ends there; null when none is
}

type Event<K extends SessionEvent['kind']> = Extract<SessionEvent, { kind: K }>;
interface Held {
  id: EventId;
  seq: number | null;
  json: string | null; // null: a piece of a block that has since finished
  cut: boolean; // light for its age: its content is to be asked for
  bytes: number; // whole, as JSON, where the light form cuts it; else 0
  head?: true; // cut for its size, also where it is the newest, and no call or result, which stands as a head until it is opened
}

// An event of the newest part, as an opening carries it there: whole, or with the larger head where whole it has no room
interface Newest {
  id: EventId;
  json: string;
  bytes: number;
  call: Newest | null; // of a result: its call, where the light form cuts that too
}

// A turn's edge, or what may be one: a block it stands in is interrupted.
const EDGES: ReadonlySet<SessionEvent['kind']> = new Set(['turn.started', 'turn.ended', 'process.exited', 'boundary.rewind', 'boundary.reset', 'session.reconnect']);
const isEdge = (event: SessionEvent): boolean => EDGES.has(event.kind) || (event.kind === 'user.message' && !event.isSynthetic);

const blockOf = (event: Event<'assistant.block.delta' | 'assistant.block.complete'>, type: string): string => `${event.parentToolUseId}|${event.apiMessageId}|${event.blockIndex}|${type}`;

export class LightLaunch {
  private held: Held[] = [];
  private last = 0; // the seq of the last event passed, one it leaves out included
  private lastId: EventId | null = null;
  private dropped = 0; // the pieces among `held`
  private readonly streaming = new Map<string, Held[]>(); // each unfinished block's pieces since the last edge
  private readonly answers = new Map<ToolUseId, string>(); // the calls whose result has a rule of its own, by their tool
  private newest: Newest[] = []; // the newest events the light form cuts: enough of them for an opening's newest part
  private newestBytesHeld = 0;
  private readonly waiting = new Map<ToolUseId, Newest | null>(); // the cut calls with no result yet, oldest first; null: one no longer kept
  private waitingBytes = 0;

  constructor(private readonly newestBytes: number = NEWEST_BYTES) {}

  /** Events in their order: as they passed, or as an opening carried them, light for their age up to its `lightThrough`. */
  push(events: readonly OpeningEvent[], lightThrough: number | null = null): void {
    for (const event of events) {
      this.last = event.seq ?? this.last;
      this.lastId = event.id;
      if (!isLeftOut(event)) this.add(event, isLight(event) && (event.seq ?? 0) <= (lightThrough ?? 0));
    }
    this.trim();
  }

  private add(event: OpeningEvent, old: boolean): void {
    if (event.kind === 'tool.use' && answerOf(event.toolName) !== null) this.answers.set(event.toolUseId, event.toolName);
    if (isEdge(event)) this.streaming.clear();
    const calledBy = event.kind === 'tool.result' || event.kind === 'permission.resolved' ? (this.answers.get(event.toolUseId) ?? null) : null;
    const light = isLight(event) ? event : lightOf(event, { calledBy });
    const cut = isLight(light) && !isUndrawn(event);
    const whole = isLight(light) && !old ? newestOf(event) : null; // an undrawn one's size too: `recent` counts what a read carries
    const held: Held = { id: event.id, seq: event.seq, json: JSON.stringify(light), cut, bytes: whole?.bytes ?? 0 };
    this.held.push(held);
    if (event.kind === 'assistant.block.delta' && event.apiMessageId !== null) {
      const pieces = this.streaming.get(blockOf(event, event.blockType));
      if (pieces === undefined) this.streaming.set(blockOf(event, event.blockType), [held]);
      else pieces.push(held);
    }
    // an aborted one is what an interrupt had of it
    if (event.kind === 'assistant.block.complete' && !event.aborted) this.finish(blockOf(event, event.block.type));
    if (event.kind === 'process.exited') this.dropWaiting(0); // none of them is answered now
    if (old && event.kind === 'tool.use') this.waiting.set(event.toolUseId, null);
    if (!old && !isUndrawn(event)) this.addNewest(event, whole, calledBy, held);
  }

  // `whole`: of one that the light form cuts
  private addNewest(event: OpeningEvent, whole: Newest | null, calledBy: string | null, held: Held): void {
    const call = event.kind === 'tool.result' ? this.settled(event.toolUseId) : null;
    if (call === undefined || (whole === null && call === null)) return; // a result whose call is no longer kept stays light, as its call
    const larger = (of: OpeningEvent) => newestOf(isLight(of) ? of : lightOf(of, { calledBy, head: LARGE_HEAD }));
    let entry = whole ?? newestOf(event);
    if (entry.bytes > this.newestBytes || (call !== null && entry.bytes + call.bytes > this.newestBytes)) {
      entry = larger(event);
      if (event.kind !== 'tool.use' && event.kind !== 'tool.result' && !(event.kind === 'assistant.block.complete' && event.block.type === 'tool_use')) held.head = true;
      if (call !== null) this.resize(call, larger(JSON.parse(call.json) as OpeningEvent));
    }
    if (entry.bytes + (call?.bytes ?? 0) > this.newestBytes) return; // many texts, each within the larger head: it stays as light as an old one
    this.newest.push({ ...entry, call });
    this.newestBytesHeld += entry.bytes;
    if (event.kind !== 'tool.use') return;
    this.waiting.set(event.toolUseId, this.newest.at(-1)!);
    this.waitingBytes += entry.bytes;
    this.dropWaiting(WAITING_CALLS * this.newestBytes);
  }

  // The cut call a result answers: null when the light form did not cut it, undefined when it did and it is no longer kept
  private settled(toolUseId: ToolUseId): Newest | null | undefined {
    const call = this.waiting.get(toolUseId);
    if (call === undefined) return null;
    this.waiting.delete(toolUseId);
    if (call === null) return undefined;
    this.waitingBytes -= call.bytes;
    return call;
  }

  private dropWaiting(until: number): void {
    for (const [toolUseId, call] of this.waiting) {
      if (this.waitingBytes <= until) return;
      if (call === null) continue;
      this.waiting.set(toolUseId, null);
      this.waitingBytes -= call.bytes;
    }
  }

  private resize(entry: Newest, to: Newest): void {
    if (this.newest.includes(entry)) this.newestBytesHeld += to.bytes - entry.bytes;
    entry.json = to.json;
    entry.bytes = to.bytes;
  }

  private finish(block: string): void {
    for (const piece of this.streaming.get(block)?.slice(1) ?? []) {
      piece.json = null;
      this.dropped += 1;
    }
    this.streaming.delete(block);
  }

  // An event goes once those after it fill an opening's newest part.
  private trim(): void {
    let gone = 0;
    while (gone < this.newest.length && this.newestBytesHeld - this.newest[gone]!.bytes >= this.newestBytes) {
      this.newestBytesHeld -= this.newest[gone]!.bytes;
      gone += 1;
    }
    if (gone > 0) this.newest.splice(0, gone);
    if (this.dropped > 1000 && this.dropped > this.held.length / 2) {
      this.held = this.held.filter((held) => held.json !== null);
      this.dropped = 0;
    }
  }

  /** About what it weighs in memory, in bytes: its texts. */
  get weight(): number {
    const waiting = [...this.waiting.values()].filter((call) => call !== null && !this.newest.includes(call)) as Newest[];
    return [...this.held, ...this.newest, ...waiting].reduce((sum, { json }) => sum + (json?.length ?? 0) * 2, 0);
  }

  /** Where the launch stands: its last event's place, one it leaves out included. */
  get place(): LaunchPlace {
    return { seq: this.last, idx: this.lastId === null ? -1 : indexOf(this.lastId) };
  }

  /** Whether the light form has a place for the event: not a plugin's request, nor a piece of a finished block. */
  holds(event: SessionEvent): boolean {
    if (event.seq === null) return false;
    let low = 0;
    for (let high = this.held.length; low < high; ) {
      const middle = (low + high) >> 1;
      if ((this.held[middle]!.seq ?? 0) < event.seq) low = middle + 1;
      else high = middle;
    }
    for (; this.held[low]?.seq === event.seq; low += 1) if (this.held[low]!.id === event.id) return this.held[low]!.json !== null;
    return false;
  }

  /**
   * The launch's events as an opening carries them: light, then whole from the newest on, up to its bytes of them, a
   * call with its result. One that alone passes that has a larger head there, and does not end the newest part. After a
   * place in the launch (`after`), those since, by the same rule: a reader that holds the rest takes them as live ones.
   */
  opening(after: LaunchPlace | null = null): Opening {
    const { events, ...places } = this.told(after);
    return { ...places, events: events.map((json) => JSON.parse(json) as OpeningEvent) };
  }

  /** All of it, as one text. */
  text(): OpeningText {
    const { events, ...places } = this.told(null);
    return { ...places, text: `[${events.join(',')}]` };
  }

  /**
   * The rows whose content a reader of the opening wants first: the newest of what it has light for its age, or can't
   * draw as the head it has (a message), as much as `maxBytes` of whole events hold. Null where there is none, or the
   * newest alone passes that; a message that does is left out.
   */
  recent(maxBytes: number): { after: number; through: number } | null {
    const newest = this.newestPart();
    const through = this.held.findLast(({ id, json, cut, head, bytes }) => json !== null && cut && (head ? bytes <= maxBytes : !newest.has(id)))?.seq ?? null; // `lightThrough`, or after it
    if (through === null) return null;
    let after: number | null = null;
    let bytes = 0;
    for (let n = this.held.findLastIndex(({ seq }) => seq === through); n >= 0; ) {
      const { seq } = this.held[n]!;
      for (; n >= 0 && this.held[n]!.seq === seq; n -= 1) { // a row is read whole
        const { json, bytes: whole } = this.held[n]!;
        if (json !== null) bytes += whole > 0 ? whole : Buffer.byteLength(json) + 1;
      }
      if (seq === null || bytes > maxBytes) break;
      after = seq - 1;
    }
    return after === null ? null : { after, through };
  }

  private told(after: LaunchPlace | null): OpeningPlaces & { events: string[] } {
    const newest = this.newestPart();
    const isAfter = ({ seq, id }: Held) => after === null || (seq ?? 0) > after.seq || (seq === after.seq && indexOf(id) > after.idx);
    let lightThrough: number | null = null;
    let bytes = 1; // the list's bracket, and a comma or the last one after each event
    const events: string[] = [];
    for (const held of this.held) {
      if (held.json === null || !isAfter(held)) continue;
      const whole = newest.get(held.id);
      if (whole === undefined && held.cut) lightThrough = held.seq;
      events.push(whole ?? held.json);
      bytes += Buffer.byteLength(events.at(-1)!) + 1;
    }
    const { seq: lastSeq, idx: lastIdx } = this.place;
    return { events, lastSeq, lastIdx, bytes, lightThrough };
  }

  private newestPart(): Map<EventId, string> {
    const part = new Map<EventId, string>();
    let left = this.newestBytes;
    for (const entry of this.newest.toReversed()) {
      const taken = [entry, ...(entry.call === null ? [] : [entry.call])].filter(({ id }) => !part.has(id)); // a call its result took along
      left -= taken.reduce((n, { bytes }) => n + bytes, 0);
      if (left < 0) break;
      for (const { id, json } of taken) part.set(id, json);
    }
    return part;
  }
}

const indexOf = (id: EventId): number => liveEventIdOf(id)?.n ?? 0;

function newestOf(event: OpeningEvent): Newest {
  const json = JSON.stringify(event);
  return { id: event.id, json, bytes: Buffer.byteLength(json) + 1, call: null };
}
