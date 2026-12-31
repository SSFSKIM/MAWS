// What the endpoint's `inbox` kind asks of mawsd (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md): the Messages
// service across the spine. mawsd's seam (src/mawsd/inbox-seam.ts) makes one. No call throws; where the service cannot be
// had `read` and `saw` answer null and `replied` false. The types live here because the endpoint imports nothing of the
// services library.
import type { StoreRecord } from 'org-protocol';
import type { FileTold } from './file';

/** A reply the words door took: `message`, the name of what it answers; `text`, as sent (with a quote on older pages). */
export interface DoorReply { key: string; message: string; session: string; text: string; state: 'sent' | 'held'; why: string | null }

/** A file a message links, as it was found: read a page at a time, null once it is gone, another, or shorter. */
export interface MessageLinkedFile { name: string; bytes: number; changedAt: string; read(offset: number, length: number): Promise<Uint8Array | null> }
/** `lapses`: when the message itself is no longer shown, past which nothing of it stays at the hub. */
export type MessageLinkedFound = { ok: true; file: MessageLinkedFile; lapses: number } | { ok: false; why: FileTold };

export interface InboxSource {
  /** What the page shows, by a mark that moves when a read would differ. Loads no spine. */
  mark(): string;
  /** Tells that the mark moved. Loads no spine. Answers its stop. */
  watch(changed: () => void): () => void;
  /** The records as they are now, and the mark they are of. `owner`: the machine's one owner, null where it has more, as nothing says who wrote a reply: its words go only where it was made while that owner was the only one. */
  read(asked: { owner: string | null }): Promise<{ mark: string; records: StoreRecord[] } | null>;
  /** Marks the messages of these names read, as the person saw them `by` that time, where `holds` still says so in the step that writes; answers those it could mark. */
  saw(names: readonly string[], holds: () => boolean, by: number): Promise<string[] | null>;
  /** Keeps the reply under its message, once a key, and marks that message read. */
  replied(reply: DoorReply): Promise<boolean>;
  /** The file the message of this name links by `path`, where the page still shows that message, its own words link it so, and `holds` still says so in the step that looks; null where that could not be asked. */
  file(message: string, path: string, holds: () => boolean): Promise<MessageLinkedFound | null>;
}
