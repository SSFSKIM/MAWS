// X9: positions into the occurrence table, never another log. Asked only by a window. Ordinary
// appends visit the new occurrences; a cut rebuilds the projection, including any rejoined rows.
// A reconciled index is deliberately not eligible (Follow.forPlaces): it may have lost whole rows,
// and even with no loss the order after a rewrite need not be delivery order.
import { randomUUID } from 'node:crypto';
import type { MessageUuid } from '@shared/graph/ids';
import { titleFromPrompt } from '@shared/sessions/prompt-title';
import type { FileReader } from './chain-follower';
import { firstPromptIn } from './summarize';
import type { Follow } from './follow';

export type PlaceSource = NonNullable<Follow['forPlaces']>;

export class HistoryBranch {
  readonly mark = randomUUID();
  readonly positions: number[] = [];
  readonly messages = new Map<MessageUuid, number>();
  readonly replaced = new Set<MessageUuid>();
  readonly results = new Map<string, number>();
  readonly turns = new Set<number>();
  private readonly prompts = new Map<MessageUuid, MessageUuid | null>();
  private readonly cuts: number;
  private count = 0;
  lastMessageAt: string | null = null;
  private untitled?: string | null;

  async title(reader: FileReader): Promise<string | null> {
    const { transcriptTitle, foldedFile } = this.source.follower;
    if (transcriptTitle || !foldedFile) return transcriptTitle;
    if (this.untitled === undefined) this.untitled = titleFromPrompt(await firstPromptIn(reader, foldedFile.size));
    return this.untitled;
  }

  constructor(private readonly source: PlaceSource) {
    const { follower, index } = source;
    this.cuts = follower.cuts;

    // A retraction written by the engine or a supersession hides earlier messages only while
    // the replacing event itself stands. Branch retractions (no source) are the follower's own
    // account of a cut, not permanent bans on a UUID: a branch may flip back.
    const before = follower.compactedBefore(index);
    const retained = (uuid: MessageUuid, p: number) => before.has(uuid) ? p < before.get(uuid)! : follower.retains(uuid);
    const latest = new Map<MessageUuid, number>();
    let previous: MessageUuid | null = null;
    for (let p = index.occurrences - 1; p >= 0; p--) {
      const uuid = index.sourceOf(p);
      const fields = index.fields(p);
      if (uuid === null || retained(uuid, p)) {
        if (uuid !== null) {
          if (previous !== uuid && latest.has(uuid)) continue;
          latest.set(uuid, p);
          if (this.replaced.has(uuid)) continue;
          for (const id of fields.retractedMessageUuids) this.replaced.add(id);
        }
        for (const id of fields.supersedes) this.replaced.add(id);
      }
      previous = uuid;
    }
    let beside = true;
    for (let p = 0; p < index.occurrences; p++) {
      const fields = index.fields(p);
      const uuid = index.sourceOf(p);
      if (uuid !== null) beside = (latest.get(uuid) ?? Infinity) <= p && p < (before.get(uuid) ?? Infinity) && !this.replaced.has(uuid);
      if (uuid === null && fields.supersedes.length) beside = true; // the replacement survives even if the event before it didn't
      if (fields.kind === 'boundary.rewind') {
        const rewind = index.decode(p, null);
        if (rewind.kind === 'boundary.rewind' && rewind.precedingAssistantUuid !== null) {
          const anchor = rewind.precedingAssistantUuid;
          beside = retained(anchor, p) && (latest.get(anchor) ?? p) <= p;
        }
      }
      if (uuid === null && fields.kind === 'boundary.retraction') continue;
      if (beside || fields.kind === 'session.started') this.add(p, fields);
    }
    this.count = index.occurrences;
  }

  /** False if a new reading is needed. Never mutate a list under a reader on a cut. */
  extend(): boolean {
    const { follower, index } = this.source;
    if (follower.cuts !== this.cuts) return false;
    for (let p = this.count; p < index.occurrences; p++) {
      const fields = index.fields(p);
      if (fields.retractedMessageUuids.length || fields.supersedes.length || fields.kind === 'boundary.rewind') return false;
      this.add(p, fields);
      this.count++;
    }
    return true;
  }

  // A queued message is named by its carrier's engine id, not the id of
  // the attachment. A standalone relay or notice has only its source row.
  messageAt(p: number, fields = this.source.index.fields(p)): MessageUuid | null {
    if (fields.kind === 'turn.started') return fields.userMessageUuid;
    if (fields.kind !== 'subagent.message' && fields.kind !== 'notice.posted') return fields.messageUuid;
    const { index } = this.source;
    const row = index.sourceOf(p);
    if (row && fields.kind === 'subagent.message' && p > 0 && index.sourceOf(p - 1) === row) {
      const carrier = index.fields(p - 1);
      if (carrier.kind === 'user.message') return carrier.messageUuid;
    }
    return row;
  }

  private add(p: number, fields: ReturnType<PlaceSource['index']['fields']>): void {
    const at = this.positions.length;
    const message = this.messageAt(p, fields);
    if (message !== null) {
      if (this.replaced.has(message)) return;
      if (fields.kind === 'user.message') {
        // The engine can join an answer envelope and the person's own words under one UUID.
        // Preserve every part of the chosen row, not a second carrier of the same message.
        const row = this.source.index.sourceOf(p);
        if (this.prompts.has(message) && this.prompts.get(message) !== row) return;
        this.prompts.set(message, row);
      }
      if (!this.messages.has(message)) this.messages.set(message, at);
    }
    // Not the last record or last event: a duration, a progress row or an
    // inherited timestamp is not the time a message was written.
    if (fields.kind === 'user.message' || fields.kind === 'assistant.block.complete' || fields.kind === 'tool.result' || fields.kind === 'subagent.message') {
      const row = this.source.index.sourceOf(p);
      if (row) this.lastMessageAt = this.source.follower.timestampOf(row) ?? this.lastMessageAt;
    }
    if (fields.kind === 'turn.started') this.turns.add(at);
    if (fields.kind === 'tool.result' && fields.toolUseId !== null) this.results.set(fields.toolUseId, p);
    this.positions.push(p);
  }
}
