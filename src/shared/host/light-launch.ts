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
import type { LaunchTally, OpeningAnswer, OpeningShort } from '@shared/ipc/schema/session';
import { LaunchThings, type Indexed } from './launch-things';
import { beforePlace, liveEventIdOf } from '@shared/graph/event-id';
import { answerOf, FIRST_ANSWER_BYTES, WITNESS_BYTES, SMALLEST_EVENT_BYTES, marked, marksApart, smallestOf, spelled, isLeftOut, isLight, isUndrawn, LARGE_HEAD, lightOf, type OpeningEvent } from '@shared/graph/light-event';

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
export interface FirstOpening extends Opening {
  kind: 'whole' | 'after' | 'first';
  from?: LaunchPlace;
  after?: LaunchPlace;
  short?: OpeningShort;
  olderMessage?: true;
  olderMessageKnown?: boolean;
}

export interface LaunchPage {
  events: OpeningEvent[];
  from: LaunchPlace;
  beginning: boolean;
  short: OpeningShort;
  lightThrough: number | null;
  olderMessage?: true;
}

interface Held extends Indexed {
  small?: string | null; // only for an oversized light form; null: even its ids don't fit
  skip?: number; // number of consecutive discarded deltas back through this one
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
  private readonly things = new LaunchThings();
  private order = 0;
  private base?: Pick<OpeningAnswer, 'from' | 'short' | 'olderMessage' | 'olderMessageKnown'>;

  /** Main's copy starts no earlier than the host's contiguous part; the events
   * before that are witnesses even if the whole copy would fit in an answer. */
  static of(answer: OpeningAnswer): LightLaunch {
    const opening = spelled(answer);
    const { events, light, from, short, olderMessage, olderMessageKnown } = opening;
    const copy = new LightLaunch();
    copy.base = { from, short, olderMessage, olderMessageKnown };
    copy.push(marked(events, light), opening.lightThrough);
    copy.last = opening.lastSeq;
    if (opening.lastIdx !== undefined) copy.lastId = opening.lastIdx === -1 ? null : ('copy:launch:' + opening.lastSeq + ':' + opening.lastIdx) as EventId;
    return copy;
  }

  get from(): LaunchPlace | null {
    return this.base?.from ?? null;
  }

  tally(launchId: string): LaunchTally {
    return this.things.tally(launchId);
  }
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
    const json = JSON.stringify(light);
    const held: Held = { order: this.order++, id: event.id, seq: event.seq, json, cut, bytes: whole?.bytes ?? 0 };
    if (Buffer.byteLength(json) + 48 > SMALLEST_EVENT_BYTES) {
      const small = smallestOf(light);
      held.small = small === null ? null : JSON.stringify(small);
    }
    this.held.push(held);
    if (event.kind === 'assistant.block.delta' && event.apiMessageId !== null) {
      const pieces = this.streaming.get(blockOf(event, event.blockType));
      this.things.add(event, held, pieces?.[0]);
      if (pieces === undefined) this.streaming.set(blockOf(event, event.blockType), [held]);
      else pieces.push(held);
    } else this.things.add(event, held);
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
    let last: Held | undefined;
    for (const piece of this.streaming.get(block)?.slice(1) ?? []) {
      piece.json = null;
      piece.small = undefined;
      piece.skip = last && last.order === piece.order - 1 ? last.skip! + 1 : 1;
      last = piece;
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

  /** Bounded, with no walk to the start. A resume that would leave a gap is a replacement. */
  first(after: LaunchPlace | null = null): FirstOpening {
    const { seq: lastSeq, idx: lastIdx } = this.place;
    const end = { lastSeq, lastIdx };
    const newest = this.newestPart();
    if (after && compare(after, this.place) <= 0 && (!this.from || compare(after, this.from) >= 0)) {
      const since = this.range(this.held.length, FIRST_ANSWER_BYTES, newest, after);
      if (since.complete && !since.omitted) return { ...this.tell(since.part, newest), ...end, kind: 'after', after };
    }
    const { part, complete, omitted } = this.range(this.held.length, FIRST_ANSWER_BYTES - WITNESS_BYTES, newest);
    const whole = complete && !this.from;
    const first = part[0];
    const carry = whole || !first ? { events: [], short: {} } : this.things.witnesses(part, true, WITNESS_BYTES - 32, cost);
    const short = { ...carry.short, ...this.base?.short, ...(omitted && { omitted }) };
    const olderMessage = this.base?.olderMessage || (first && this.things.messageBefore(first));
    return {
      ...this.tell(part, newest, carry.events), ...end, kind: whole ? 'whole' : 'first',
      ...(!whole && { from: first ? placeOf(first) : this.from! }),
      ...(!whole || omitted ? { short } : {}),
      olderMessageKnown: !!olderMessage || this.base?.olderMessageKnown === true, ...(olderMessage && { olderMessage: true as const }),
    };
  }

  /** The contiguous part stops before this exact place, even inside a journal row.
   * The stream upgrades light events in this part from its ring or journal: it ends where `content` bytes of those are
   * in it, so that a page is drawn without another read. One text over that by itself doesn't end it, and stays light. */
  earlier(before: LaunchPlace, maxBytes: number, content = Infinity): LaunchPage | null {
    // A place is a boundary in the journal, not a promise that we still
    // carry that event: an unfinished block may since have compacted.
    if (compare(before, this.place) > 0) return null;
    const low = this.position(before);
    const budget = Math.min(maxBytes, FIRST_ANSWER_BYTES);
    const witnesses = Math.min(WITNESS_BYTES, Math.floor(budget / 3));
    const limit = Math.max(SMALLEST_EVENT_BYTES, witnesses);
    const { part, complete, omitted } = this.range(low, budget - witnesses, new Map(), undefined, limit, content);
    const carry = complete ? { events: [], short: {} } : this.things.witnesses(part, false, witnesses - 32, (p) => cost(p, limit));
    const { events, lightThrough } = this.tell(part, new Map(), carry.events, limit);
    const first = part[0];
    return {
      events, lightThrough, from: first ? placeOf(first) : { seq: 0, idx: -1 }, beginning: complete,
      short: { ...carry.short, ...(omitted && { omitted }) },
      ...(first && this.things.messageBefore(first) && { olderMessage: true as const }),
    };
  }

  private position(before: LaunchPlace): number {
    let low = 0;
    for (let high = this.held.length; low < high; ) {
      const mid = (low + high) >> 1;
      if (beforePlace(this.held[mid]!, before)) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  /** What a page is to have whole, within `room`; `large`: the texts over it by themselves, drawn as the heads they have. */
  pageContent(before: LaunchPlace, from: LaunchPlace, room: number): { after: number; through: number; ids: Set<EventId>; large: Set<EventId> } | null {
    const [ids, large, most] = [new Set<EventId>(), new Set<EventId>(), room];
    let after = 0;
    for (let i = this.position(before) - 1; i >= 0; ) {
      const p = this.held[i]!;
      i -= p.skip ?? 1;
      if (beforePlace(p, from)) break;
      const bytes = contentBytes(p);
      if (bytes === 0) continue;
      if (bytes > most) {
        large.add(p.id);
        continue;
      }
      if (bytes > room) break;
      ids.add(p.id);
      room -= bytes;
      after = Math.max(0, p.seq! - 1);
    }
    return ids.size + large.size > 0 ? { after, through: before.seq, ids, large } : null;
  }

  private range(end: number, budget: number, newest: Map<EventId, string>, after?: LaunchPlace, limit = WITNESS_BYTES, content = Infinity): { part: Held[]; complete: boolean; omitted: number } {
    const part: Held[] = [];
    let room = budget - 32; // the two arrays, keys and brackets
    let start = 0;
    let omitted = 0;
    let texts = 0;
    for (let i = end - 1; i >= 0; ) {
      const p = this.held[i]!;
      i -= p.skip ?? 1;
      if (!p.json) continue;
      if ((after && compare(placeOf(p), after) <= 0) || (this.from && beforePlace(p, this.from))) break;
      const json = newest.get(p.id);
      const bytes = json ? Buffer.byteLength(json) + 32 : cost(p, limit);
      const text = contentBytes(p);
      if (bytes > room || (text <= content && texts + text > content)) {
        if (!after && start > 0) part.length = start;
        return { part: part.reverse(), complete: false, omitted: part.filter((p) => !small(p, limit)).length };
      }
      if (!json && !small(p, limit)) ++omitted;
      part.push(p);
      if (text <= content) texts += text;
      room -= bytes;
      if (p.start) start = part.length;
    }
    return { part: part.reverse(), complete: true, omitted };
  }

  private tell(part: Held[], newest: Map<EventId, string>, witnesses: Held[] = [], limit = WITNESS_BYTES): Omit<Opening, 'lastSeq' | 'lastIdx'> {
    const events: OpeningEvent[] = [];
    let lightThrough: number | null = null;
    for (const [i, p] of [...witnesses, ...part].entries()) {
      const recent = i >= witnesses.length ? newest.get(p.id) : undefined;
      const json = recent ?? small(p, limit);
      if (!json) continue;
      const event = JSON.parse(json) as OpeningEvent;
      // A large head in the newest part is drawn now, not awaiting a content read.
      if (recent === undefined && isLight(event) && !isUndrawn(event)) lightThrough = event.seq;
      events.push(event);
    }
    return { events, lightThrough, bytes: Buffer.byteLength(JSON.stringify(marksApart(events))) };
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

/** What a read of its content carries of an event that isn't whole in a page; 0 of one that is. */
const contentBytes = (p: Held): number => (!p.json || (!p.cut && p.small === undefined) ? 0 : p.bytes || Buffer.byteLength(p.json) + 1);

const indexOf = (id: EventId): number => liveEventIdOf(id)?.n ?? 0;

function newestOf(event: OpeningEvent): Newest {
  const json = JSON.stringify(event);
  return { id: event.id, json, bytes: Buffer.byteLength(json) + 1, call: null };
}

const compare = (a: LaunchPlace, b: LaunchPlace) => a.seq - b.seq || a.idx - b.idx;
const placeOf = (p: Held): LaunchPlace => ({ seq: p.seq ?? 0, idx: indexOf(p.id) });
// Keep RW5's normal light form when it fits. In particular, the smallest
// form of a snapshot can leave out its whole list of tasks.
function small(p: Held, limit: number): string | null {
  if (p.small === undefined) return p.json;
  return p.json && p.json.length <= limit && Buffer.byteLength(p.json) <= limit ? p.json : p.small;
}
// One comma and, on a cut event, the extra bytes of a mark carried apart (at most
// four decimal places for the event's index within this budget).
const cost = (p: Held, limit = WITNESS_BYTES): number => {
  const json = small(p, limit);
  return json ? Buffer.byteLength(json) + (p.cut || p.small || json.includes('"light":') ? 24 : 1) : 1;
};
