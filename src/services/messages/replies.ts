// The person's replies to messages, as they were sent from where those are listed (docs/doperpowers/specs/
// 2026-12-24-messages-page-design.md, "Replying"): what stands under a message as answered, what makes one press one
// message: its key, kept before anything is sent.
import type { Db } from '../index/db';

export interface KeptReply {
  key: string;
  message: string; // the call or the origin the message is marked read by, or its name (./inbox.ts) where it was not here as the reply was kept
  session: string; // the engine session it was sent to
  text: string;
  at: number;
  state: 'sending' | 'sent' | 'held' | 'unsure';
  why: string | null;
  readTo: number; // when the person was last known to have had the session itself in front of them; 0 for never
}
type ReplyRow = Omit<KeptReply, 'readTo'> & { read_to: number };
const replyOf = ({ read_to, ...row }: ReplyRow): KeptReply => ({ ...row, readTo: read_to });

const KEPT_MS = 31 * 24 * 60 * 60_000; // a day past the journal's messages

export class ReplyStore {
  private kept: KeptReply[] | null = null; // as the table holds them, oldest first
  private moved = 0;

  constructor(private readonly db: Db) {}

  /** Moves with every change here. */
  get revision(): number {
    return this.moved;
  }

  all(): readonly KeptReply[] {
    return (this.kept ??= this.db.all<ReplyRow>('SELECT * FROM message_replies ORDER BY at, rowid').map(replyOf));
  }

  add({ readTo, ...reply }: KeptReply): void {
    this.db.run('DELETE FROM message_replies WHERE at < ?', reply.at - KEPT_MS);
    this.db.insert('message_replies', { ...reply, read_to: readTo });
    this.changed();
  }

  has(key: string): boolean {
    return this.all().some((reply) => reply.key === key);
  }

  settle(key: string, { state, why }: Pick<KeptReply, 'state' | 'why'>): void {
    this.db.run('UPDATE message_replies SET state = ?, why = ? WHERE key = ?', state, why, key);
    this.changed();
  }

  /** Nothing was sent. */
  drop(key: string): void {
    this.db.run('DELETE FROM message_replies WHERE key = ?', key);
    this.changed();
  }

  private changed(): void {
    this.kept = null;
    this.moved += 1;
  }
}
