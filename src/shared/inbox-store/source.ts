// What the endpoint's `inbox` kind asks of mawsd (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md): the Messages
// service across the spine. mawsd's seam (src/mawsd/inbox-seam.ts) makes one. No call throws; where the service cannot be
// had `read` answers null and the two acts false. The types live here because the endpoint imports nothing of the
// services library.
import type { StoreRecord } from 'org-protocol';

/** A reply the words door took: `message`, the name of what it answers; `text`, as the session reads it, quote and all. */
export interface DoorReply { key: string; message: string; session: string; text: string; state: 'sent' | 'held'; why: string | null }

export interface InboxSource {
  /** What the page shows, by a mark that moves when a read would differ. Loads no spine. */
  mark(): string;
  /** Tells that the mark moved. Loads no spine. Answers its stop. */
  watch(changed: () => void): () => void;
  /** The records as they are now, and the mark they are of. `replyWords` false: the owner's replies without their words. */
  read(asked: { replyWords: boolean }): Promise<{ mark: string; records: StoreRecord[] } | null>;
  /** Marks the messages of these names read. */
  saw(names: readonly string[]): Promise<boolean>;
  /** Keeps the reply under its message, once a key, and marks that message read. */
  replied(reply: DoorReply): Promise<boolean>;
}
