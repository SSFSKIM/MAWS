// The person's replies to messages, as they were sent from where those are listed (docs/doperpowers/specs/
// 2026-12-24-messages-page-design.md, "Replying"): what stands under a message as answered, what makes one press one
// message (its key, kept before anything is sent), and which of a session's prompts were such replies.
import type { Db } from '../index/db';

export interface KeptReply {
  key: string;
  message: string; // the call or the origin the message is marked read by
  session: string; // the engine session it was sent to
  text: string;
  at: number;
  state: 'sending' | 'sent' | 'held' | 'unsure';
  why: string | null;
  sentId: string | null; // sminos's id of it, which the session's transcript names; null until sminos has it
  metBefore: number; // when the person had last spoken to the session, but for such replies; 0 for never
}
type ReplyRow = Omit<KeptReply, 'sentId' | 'metBefore'> & { sent_id: string | null; met_before: number };
const replyOf = ({ sent_id, met_before, ...row }: ReplyRow): KeptReply => ({ ...row, sentId: sent_id, metBefore: met_before });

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

  add({ sentId, metBefore, ...reply }: KeptReply): void {
    this.db.run('DELETE FROM message_replies WHERE at < ?', reply.at - KEPT_MS);
    this.db.insert('message_replies', { ...reply, sent_id: sentId, met_before: metBefore });
    this.changed();
  }

  settle(key: string, { state, why, sentId }: Pick<KeptReply, 'state' | 'why' | 'sentId'>): void {
    this.db.run('UPDATE message_replies SET state = ?, why = ?, sent_id = ? WHERE key = ?', state, why, sentId, key);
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
