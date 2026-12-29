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
/** How a reply that never reached its session ended (./undelivered.ts): given up on, its session gone first, waited too long, or refused here. */
export type UndeliveredEnd = 'failed' | 'ended' | 'expired' | 'refused';
/** `ref`: sminos's id of one sent from here. `undelivered`: it never reached its session, and `seen`: the person was shown so. */
export interface ReplyFate { ref: string | null; undelivered: UndeliveredEnd | null; toldAt: number | null; seen: boolean }
type ReplyRow = Omit<KeptReply, 'readTo'> & { read_to: number; told_at: number | null; seen: number | null } & Omit<ReplyFate, 'seen' | 'toldAt'>;
const replyOf = ({ read_to, told_at, seen, ...row }: ReplyRow): KeptReply & ReplyFate => ({ ...row, readTo: read_to, toldAt: told_at, seen: seen === 1 });

const KEPT_MS = 31 * 24 * 60 * 60_000; // a day past the journal's messages

export class ReplyStore {
  private kept: (KeptReply & ReplyFate)[] | null = null; // as the table holds them, oldest first
  private moved = 0;

  constructor(private readonly db: Db) {}

  /** Moves with every change here. */
  get revision(): number {
    return this.moved;
  }

  all(): readonly (KeptReply & ReplyFate)[] {
    return (this.kept ??= this.db.all<ReplyRow>('SELECT r.*, f.ref, f.undelivered, f.told_at, f.seen FROM message_replies r LEFT JOIN message_reply_fates f ON f.key = r.key ORDER BY r.at, r.rowid').map(replyOf));
  }

  add({ readTo, ...reply }: KeptReply): void {
    this.db.run('DELETE FROM message_replies WHERE at < ?', reply.at - KEPT_MS);
    this.db.run('DELETE FROM message_reply_fates WHERE key NOT IN (SELECT key FROM message_replies)');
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

  /** sminos's id of a reply sent from here, by which it says later that the reply never arrived. */
  refer(key: string, ref: string): void {
    this.db.run('INSERT OR REPLACE INTO message_reply_fates (key, ref, undelivered, seen) VALUES (?, ?, NULL, 0)', key, ref);
    this.changed();
  }

  /** It never reached its session. */
  fail(key: string, undelivered: UndeliveredEnd, at: number): void {
    this.db.run('INSERT INTO message_reply_fates (key, undelivered, told_at, seen) VALUES (?, ?, ?, 0) ON CONFLICT (key) DO UPDATE SET undelivered = excluded.undelivered, told_at = excluded.told_at', key, undelivered, at);
    this.changed();
  }

  /** The person was shown that these never arrived. */
  saw(keys: readonly string[]): void {
    for (const key of keys) this.db.run('UPDATE message_reply_fates SET seen = 1 WHERE key = ?', key);
    if (keys.length > 0) this.changed();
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
