// The light form of one launch, kept in the engine host's memory as long as its stream is (docs/doperpowers/specs/
// 2026-12-24-rw5-current-view-design.md, "Cut by weight" and "What the host keeps"): every event of it, in order, with
// its long texts cut (`shared/graph/light-event.ts`), and the newest of those it cut, whole. An opening is made from it
// alone, so none waits for a journal. It is added to as events pass, live or in the fold of an adopted launch's journal.
//
// It leaves out a request to the plugin surface, and of a block of the model's that finished, the pieces between its
// first, which places it in time, and its finished form, which says it whole. A block a turn's edge stands in is
// interrupted and keeps every piece: its reader closed it there, and draws it from its pieces alone.
//
// Each event is held as its JSON. A cut text is a slice, which would keep the whole text it was cut from in memory (a
// launch of 48 MB for a light form of 1 MB); its JSON is a copy.
import type { SessionEvent } from '@shared/graph/events';
import { eventUtf8Bytes } from '@shared/graph/history-window';
import type { EventId, ToolUseId } from '@shared/graph/ids';
import { isLeftOut, isLight, isOwnTool, isUndrawn, LARGE_HEAD, lightOf, type OpeningEvent } from '@shared/graph/light-event';

/** What an opening may carry whole of the newest events that are cut in the light form, by their JSON's UTF-8 bytes. */
export const NEWEST_BYTES = 128 * 1024;

/** Every event of a launch, each whole or light. */
export interface Opening {
  events: OpeningEvent[];
  lastSeq: number; // of the launch's last event, one left out included: where the live events go on from; 0 before the first
  lightThrough: number | null; // the seq of the newest event that is light for its age: the content to ask for ends there; null when none is
}

type Event<K extends SessionEvent['kind']> = Extract<SessionEvent, { kind: K }>;
interface Held {
  id: EventId;
  seq: number | null;
  json: string | null; // null: a piece of a block that has since finished
}

// A turn's edge, or what may be one: a block it stands in is interrupted.
const EDGES: ReadonlySet<SessionEvent['kind']> = new Set(['turn.started', 'turn.ended', 'process.exited', 'boundary.rewind', 'boundary.reset', 'session.reconnect']);
const isEdge = (event: SessionEvent): boolean => EDGES.has(event.kind) || (event.kind === 'user.message' && !event.isSynthetic);

const blockOf = (event: Event<'assistant.block.delta' | 'assistant.block.complete'>, type: string): string => `${event.parentToolUseId}|${event.apiMessageId}|${event.blockIndex}|${type}`;
const cutLength = (light: OpeningEvent): number => (isLight(light) ? light.light.reduce((n, [, length]) => n + length, 0) : 0);

export class LightLaunch {
  private held: Held[] = [];
  private last = 0; // the seq of the last event passed, one it leaves out included
  private dropped = 0; // the pieces among `held`
  private readonly streaming = new Map<string, Held[]>(); // each unfinished block's pieces since the last edge
  private readonly ownCalls = new Set<ToolUseId>(); // the calls of MAWS's own tools
  // The newest events the light form cuts, whole: a call with its result, and enough of them for an opening's newest part
  private newest: { event: SessionEvent; weight: number }[] = [];
  private newestWeight = 0;
  private readonly cutCalls = new Map<ToolUseId, { event: Event<'tool.use'>; length: number }>(); // until their result is no longer among the newest

  constructor(private readonly newestBytes: number = NEWEST_BYTES) {}

  push(events: readonly SessionEvent[]): void {
    for (const event of events) {
      this.last = event.seq ?? this.last;
      if (!isLeftOut(event)) this.add(event);
    }
    this.trim();
  }

  private add(event: SessionEvent): void {
    if (event.kind === 'tool.use' && isOwnTool(event.toolName)) this.ownCalls.add(event.toolUseId);
    if (isEdge(event)) this.streaming.clear();
    const light = lightOf(event, { ofOwnCall: this.ofOwnCall(event) });
    const held: Held = { id: event.id, seq: event.seq, json: JSON.stringify(light) };
    this.held.push(held);
    if (event.kind === 'assistant.block.delta' && event.apiMessageId !== null) {
      const pieces = this.streaming.get(blockOf(event, event.blockType));
      if (pieces === undefined) this.streaming.set(blockOf(event, event.blockType), [held]);
      else pieces.push(held);
    }
    if (event.kind === 'assistant.block.complete') this.finish(blockOf(event, event.block.type));
    const own = cutLength(light);
    if (event.kind === 'tool.use' && own > 0) this.cutCalls.set(event.toolUseId, { event, length: own });
    const length = own + (event.kind === 'tool.result' ? (this.cutCalls.get(event.toolUseId)?.length ?? 0) : 0);
    if (length === 0 || isUndrawn(event)) return;
    const weight = length > this.newestBytes ? LARGE_HEAD : length; // past it, an opening carries its larger head
    this.newest.push({ event, weight });
    this.newestWeight += weight;
  }

  private ofOwnCall(event: SessionEvent): boolean {
    return (event.kind === 'tool.result' || event.kind === 'permission.resolved') && this.ownCalls.has(event.toolUseId);
  }

  private finish(block: string): void {
    for (const piece of this.streaming.get(block)?.slice(1) ?? []) {
      piece.json = null;
      this.dropped += 1;
    }
    this.streaming.delete(block);
  }

  // Twice the newest part by characters: a text's bytes are up to three times its characters, and an event found too large
  // by them takes its larger head's room alone.
  private trim(): void {
    let gone = 0;
    while (gone < this.newest.length && this.newestWeight - this.newest[gone]!.weight >= 2 * this.newestBytes) {
      const { event, weight } = this.newest[gone]!;
      if (event.kind === 'tool.result') this.cutCalls.delete(event.toolUseId);
      this.newestWeight -= weight;
      gone += 1;
    }
    if (gone > 0) this.newest.splice(0, gone);
    if (this.dropped > 1000 && this.dropped > this.held.length / 2) {
      this.held = this.held.filter((held) => held.json !== null);
      this.dropped = 0;
    }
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
   * call with its result. One that alone passes that has a larger head there, and does not end the newest part.
   */
  opening(): Opening {
    const whole = this.newestPart();
    let lightThrough: number | null = null;
    const events = this.held.flatMap((held): OpeningEvent[] => {
      if (held.json === null) return [];
      const event = whole.get(held.id) ?? (JSON.parse(held.json) as OpeningEvent);
      if (isLight(event) && !whole.has(held.id) && !isUndrawn(event)) lightThrough = held.seq;
      return [event];
    });
    return { events, lastSeq: this.last, lightThrough };
  }

  private newestPart(): Map<EventId, OpeningEvent> {
    const part = new Map<EventId, OpeningEvent>();
    let left = this.newestBytes;
    for (const { event } of this.newest.toReversed()) {
      if (part.has(event.id)) continue; // a call its result took along
      const call = event.kind === 'tool.result' ? this.cutCalls.get(event.toolUseId)?.event : undefined;
      let taken: OpeningEvent[] = call === undefined || part.has(call.id) ? [event] : [call, event];
      if (bytesOf(taken) > this.newestBytes) taken = taken.map((each) => lightOf(each, { ofOwnCall: this.ofOwnCall(each), head: LARGE_HEAD }));
      const bytes = bytesOf(taken);
      if (bytes > this.newestBytes) continue; // many texts, each within the larger head: it stays as light as an old one
      if (bytes > left) break;
      left -= bytes;
      for (const each of taken) part.set(each.id, each);
    }
    return part;
  }
}

const bytesOf = (events: readonly OpeningEvent[]): number => events.reduce((n, event) => n + eventUtf8Bytes(event), 0);
