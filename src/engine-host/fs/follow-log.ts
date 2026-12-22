// A follow's log (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Terms): every event it delivered, in
// order, and the answers cut from it. After Stage 2 no follow holds one in production but two: a follow under the shadow
// switch (B-15), whose log is what its index's every answer and send is compared with (Design §9), and the follow IX-18
// makes for a session whose index threw twice, which answers from its log. The reference the differential suite drives,
// a follow that holds a log and no index (B-14's oracle), is test support's (`oracleFollow`), built on this.
import type { SessionEvent } from '@shared/graph/events';
import { eventBytes, eventUtf8Bytes, historyWindowStart, ofMessage, type PlacementList, type WindowBudget } from '@shared/graph/history-window';
import type { EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { messageOf, pageOf, pastLost, pastLostAnswer, placeAnswer, placeSeam, type HistoryPage, type HistoryRequest, type HistoryView } from './history-answer';

/** What the log's answers read of an index: which occurrences a reload lost, and their kept sizes (B-6, B-9). */
export interface LostRule {
  lostAt(p: number): boolean;
  sizesAt(p: number): { json: number; utf8: number } | undefined;
}

export class FollowLog {
  private readonly delivered: SessionEvent[] = [];
  private readonly positions = new Map<EventId, number>(); // each delivered event's index (a cursor's place)
  private readonly sizes: number[] = []; // each delivered event's bytes, measured when a window first reads it
  private readonly utf8Sizes: number[] = []; // P5 O7 M4: each one's UTF-8 bytes and comma, when a bounded read first reads it

  constructor(
    private readonly budget: WindowBudget,
    private readonly sessionId: SessionId,
  ) {}

  get events(): readonly SessionEvent[] {
    return this.delivered;
  }

  get length(): number {
    return this.delivered.length;
  }

  push(events: readonly SessionEvent[]): void {
    for (const event of events) {
      this.positions.set(event.id, this.delivered.length);
      this.delivered.push(event);
    }
  }

  clear(): void {
    this.delivered.length = 0;
    this.positions.clear();
    this.sizes.length = 0;
    this.utf8Sizes.length = 0;
  }

  /** The newest window's start over the first `end` events (K-16). */
  windowStart(end = this.delivered.length): number {
    return historyWindowStart(this.delivered, end, this.sizeOf, this.budget);
  }

  /**
   * The answer from the log as it stood at `cut` events (`complete`, the follow's state then); with `lost`, under the rule
   * for an index's lost occurrences (B-9: cut over all of them with the index's kept sizes for the lost, which are then
   * left out, and a page before a cursor that would keep none of its events is the window before it, `pastLost`), the
   * answer an index's is compared with.
   */
  answer(request: HistoryRequest, cut: number, complete: boolean, lost: LostRule | null): HistoryPage {
    const view = this.view(cut, lost);
    const context = { budget: this.budget, sessionId: this.sessionId, complete };
    let placed = placeAnswer(view, request, context);
    let passedSought = false;
    if (lost !== null) {
      for (let next = pastLost(request, placed, (p) => lost.lostAt(p)); next !== null; next = pastLost(next.request, placed, (p) => lost.lostAt(p))) {
        passedSought ||= placed.sought?.at === 'page';
        placed = placeAnswer(view, next.request, context, next.at);
      }
    }
    placed = pastLostAnswer(placed, passedSought);
    const take = (positions: number[]) => (lost === null ? positions : positions.filter((p) => !lost.lostAt(p))).map((p) => this.delivered[p]!);
    return pageOf(placed, take(placed.shown), take(placed.crons));
  }

  /** The seam over the first `cut` events (history-answer.ts `placeSeam`). */
  seam(journal: readonly MessageUuid[], cut: number): EventId | null {
    return placeSeam(this.view(cut, null), journal);
  }

  // The log as a placement view of its first `cut` events
  private view(cut: number, lost: LostRule | null): HistoryView {
    const delivered = this.delivered;
    const events: PlacementList = cut === delivered.length ? delivered : { length: cut, at: (i) => (i >= 0 && i < cut ? delivered[i] : undefined) };
    const firstWhere = (match: (event: SessionEvent) => boolean): number => {
      for (let i = 0; i < cut; i++) if (match(delivered[i]!)) return i;
      return -1;
    };
    const size = (i: number, utf8: boolean): number => {
      if (lost !== null && lost.lostAt(i)) {
        const kept = lost.sizesAt(i);
        return kept === undefined ? 0 : utf8 ? kept.utf8 : kept.json; // B-6
      }
      return utf8 ? this.utf8SizeOf(i) : this.sizeOf(i);
    };
    return {
      events,
      position: (id) => {
        const at = this.positions.get(id);
        if (at === undefined || at < cut) return at;
        for (let i = cut - 1; i >= 0; i--) if (delivered[i]!.id === id) return i; // delivered again since the cut
        return undefined;
      },
      firstMessage: (uuid) => firstWhere((event) => ofMessage(event, uuid)),
      firstOfAny: (uuids) => firstWhere((event) => {
        const uuid = messageOf(event);
        return uuid !== null && uuids.has(uuid);
      }),
      sizeOf: (i) => size(i, false),
      utf8SizeOf: (i) => size(i, true),
    };
  }

  private sizeOf = (index: number): number => (this.sizes[index] ??= eventBytes(this.delivered[index]!));
  private utf8SizeOf = (index: number): number => (this.utf8Sizes[index] ??= eventUtf8Bytes(this.delivered[index]!));
}
