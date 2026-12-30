// Attempts to enroll a machine (RW11 H3, docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "The attempt"),
// in the Registry's own storage as OrgChain keeps the chain, so that ending one and listing its key are two transactions of
// one storage and exclude each other.
//
//   open ──code used──▶ redeemed ──key posted──▶ posted ──a state lists the key──▶ listed
//     └───────────────────────┴───────────────────────┴──▶ ended (a member, the machine itself, or its time)
//
// An attempt is no machine. It has a row here and none in `machines`, holds its name here (`holding`), and its credential
// is known to `caller` alone, which only the Worker's four routes for attempts ask; the Registry's `resolve` finds nothing
// under it, so no other route, socket or store call can take it for a machine. What is in force is not touched before the
// key is listed. The computer is held with the name (`ref`, `holdingRef`): from the redemption where it says its ref, else
// from its key.
//
// `admits` runs in the transaction that accepts a state, before it is stored: a machine entry the head did not hold, with a
// key posted for an ended attempt, refuses the state. `list` runs in the same transaction, after it is stored, and makes the
// attempt whose key is now listed the machine: its row takes the attempt's credential, and the one it replaces is owed its
// fence (`fences`) and its token's deletion (`orphans`), both sent until they are taken. An attempt past its time that the
// sweep has not met yet is ended by `admits` itself, so its time is exact.
//
// A row stays for good once its key was posted: that is what refuses the key. One that never had a key goes a week after its
// end. The posted key itself is `machine_keys`' (org-records.ts), under the attempt's id, as every enrollment's is.
//
// Every attempt's token at Cloudflare has a name of its own (`attemptTokenName`), since the one in force lives beside it.
import { machineNameKey, type OrgState } from 'org-protocol';
import {
  ATTEMPT_LIFE_S,
  ATTEMPT_TOLD_S,
  serviceTokenName,
  type AttemptEnder,
  type AttemptProblem,
  type AttemptState,
  type AttemptView,
  type MemberId,
} from '../protocol/identity';
import type { Refused } from './org-chain';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, created_by TEXT NOT NULL, created TEXT NOT NULL, ttl_s INTEGER NOT NULL,
  name TEXT NOT NULL, name_key TEXT NOT NULL, ref TEXT, replaces INTEGER NOT NULL, state TEXT NOT NULL, ends TEXT,
  client_id TEXT UNIQUE, token_name TEXT, ended TEXT, ended_at TEXT, ended_by TEXT, problem TEXT);
CREATE TABLE IF NOT EXISTS fences (client_id TEXT PRIMARY KEY, machine TEXT NOT NULL, due INTEGER NOT NULL);
`;

export type AttemptRow = {
  id: string;
  created_by: MemberId;
  created: string;
  ttl_s: number;
  name: string;
  name_key: string;
  /** The computer it holds, once the hub heard which. */
  ref: string | null;
  replaces: number;
  state: AttemptState;
  ends: string | null;
  client_id: string | null;
  token_name: string | null;
  ended: AttemptEnder | null;
  ended_at: string | null;
  /** The member who ended it, where one did by name. */
  ended_by: MemberId | null;
  problem: string | null;
};
/** The attempt a credential belongs to, as the Worker's attempt routes take it. */
export type AttemptCaller = { id: string; name: string; client: string };
/** What the Registry does for a listed attempt in the same transaction: the row and the project are its tables. */
export type Listed = { attempt: AttemptRow; ref: string; pub: string };
export type Fence = { client_id: string; machine: string };

const COLUMNS = 'id, created_by, created, ttl_s, name, name_key, ref, replaces, state, ends, client_id, token_name, ended, ended_at, ended_by, problem';
const LIVE = "('open', 'redeemed', 'posted')";
/** How long a fence its object did not take waits. */
const FENCE_RETRY_MS = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** The service token's name for an attempt: the machine's, and the attempt's own part of it. */
export const attemptTokenName = (org: string, machine: string, id: string) => `${serviceTokenName(org, machine)}~${id.slice(0, 12)}`;

export class Attempts {
  constructor(private readonly storage: DurableObjectStorage) {
    storage.sql.exec(SCHEMA);
  }

  private get sql() {
    return this.storage.sql;
  }

  byId(id: string): AttemptRow | null {
    return this.sql.exec<AttemptRow>(`SELECT ${COLUMNS} FROM attempts WHERE id = ?`, id).toArray()[0] ?? null;
  }
  byToken(hash: string): AttemptRow | null {
    return this.sql.exec<AttemptRow>(`SELECT ${COLUMNS} FROM attempts WHERE token_hash = ?`, hash).toArray()[0] ?? null;
  }
  /** The attempt that holds `name`: its code used, neither listed nor ended. An unused code holds nothing. */
  holding(name: string): AttemptRow | null {
    return this.sql.exec<AttemptRow>(`SELECT ${COLUMNS} FROM attempts WHERE name_key = ? AND state IN ('redeemed', 'posted')`, machineNameKey(name)).toArray()[0] ?? null;
  }
  /** The attempt that holds the machine `ref`, by the same rule. */
  holdingRef(ref: string): AttemptRow | null {
    return this.sql.exec<AttemptRow>(`SELECT ${COLUMNS} FROM attempts WHERE ref = ? AND state IN ('redeemed', 'posted')`, ref).toArray()[0] ?? null;
  }
  caller(client: string): AttemptCaller | null {
    const row = this.sql.exec<{ id: string; name: string }>("SELECT id, name FROM attempts WHERE client_id = ? AND state != 'listed'", client).toArray()[0];
    return row === undefined ? null : { ...row, client };
  }
  /** Every attempt neither listed nor ended, oldest first. */
  live(): AttemptRow[] {
    return this.sql.exec<AttemptRow>(`SELECT ${COLUMNS} FROM attempts WHERE state IN ${LIVE} ORDER BY created, id`).toArray();
  }

  open(row: Pick<AttemptRow, 'id' | 'created_by' | 'created' | 'ttl_s' | 'name'> & { hash: string; replaces: boolean; ends: string }): void {
    this.sql.exec(
      "INSERT INTO attempts (id, token_hash, created_by, created, ttl_s, name, name_key, replaces, state, ends) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)",
      row.id,
      row.hash,
      row.created_by,
      row.created,
      row.ttl_s,
      row.name,
      machineNameKey(row.name),
      row.replaces ? 1 : 0,
      row.ends,
    );
  }

  /** Its code used, or used again before its key came: a credential made before stops here at once. `ref`, where the machine said it. */
  redeemed(row: AttemptRow, tokenName: string, ref: string | null, now: number): void {
    this.sql.exec("UPDATE attempts SET state = 'redeemed', client_id = NULL, token_name = ?, ref = ?, ends = ?, problem = NULL WHERE id = ?", tokenName, ref, iso(now + row.ttl_s * 1000), row.id);
  }
  /** The credential made for it, if it still waits for one; false when it ended meanwhile. */
  minted(id: string, client: string): boolean {
    return this.sql.exec("UPDATE attempts SET client_id = ? WHERE id = ? AND state = 'redeemed'", client, id).rowsWritten > 0;
  }
  posted(id: string, ref: string, now: number): void {
    this.sql.exec("UPDATE attempts SET state = 'posted', ref = ?, ends = ?, problem = NULL WHERE id = ? AND state = 'redeemed'", ref, iso(now + ATTEMPT_LIFE_S * 1000), id);
  }
  /** What its machine was refused for good, kept for the sheet of whoever made it. */
  trouble(id: string, problem: AttemptProblem): void {
    this.sql.exec(`UPDATE attempts SET problem = ? WHERE id = ? AND state IN ${LIVE}`, JSON.stringify(problem), id);
  }

  /** Ends it, in the caller's transaction or a step of its own; the state it is in afterwards. */
  end(id: string, by: AttemptEnder, now: number, member: MemberId | null = null): 'ended' | 'listed' {
    const ended = this.sql.exec(`UPDATE attempts SET state = 'ended', ended = ?, ended_at = ?, ended_by = ? WHERE id = ? AND state IN ${LIVE}`, by, iso(now), member, id).rowsWritten > 0;
    return ended || this.byId(id)?.state !== 'listed' ? 'ended' : 'listed';
  }
  /** An enrollment made before attempts, ended: its row here refuses its key from now on. */
  endOlder(row: { id: string; hash: string; created_by: string; created: string; name: string }, now: number): void {
    this.sql.exec(
      "INSERT INTO attempts (id, token_hash, created_by, created, ttl_s, name, name_key, replaces, state, ends, ended, ended_at) VALUES (?, ?, ?, ?, 0, ?, ?, 0, 'ended', NULL, 'member', ?)",
      row.id,
      row.hash,
      row.created_by,
      row.created,
      row.name,
      machineNameKey(row.name),
      iso(now),
    );
  }
  /** Ends what replaces the machine `name`, whose row goes. */
  endReplacing(name: string, now: number): void {
    this.sql.exec(`UPDATE attempts SET state = 'ended', ended = 'member', ended_at = ? WHERE name_key = ? AND replaces = 1 AND state IN ${LIVE}`, iso(now), machineNameKey(name));
  }

  /** The names of the tokens no one asks with any more: `id`'s, once its machine heard the end; the row keeps no credential. */
  release(id: string): string | null {
    const row = this.byId(id);
    if (row === null || row.state !== 'ended' || row.token_name === null) return null;
    this.sql.exec('UPDATE attempts SET client_id = NULL, token_name = NULL WHERE id = ?', id);
    return row.token_name;
  }

  /** What time does: ends what is past its own, and answers the token names a week past their end. `busy` waits. */
  sweep(now: number, busy: (id: string) => boolean): string[] {
    const at = iso(now);
    for (const { id } of this.sql.exec<{ id: string }>(`SELECT id FROM attempts WHERE state IN ${LIVE} AND ends <= ?`, at).toArray()) if (!busy(id)) this.end(id, 'time', now);
    const told = iso(now - ATTEMPT_TOLD_S * 1000);
    const names = this.sql
      .exec<{ id: string }>("SELECT id FROM attempts WHERE state = 'ended' AND token_name IS NOT NULL AND ended_at <= ?", told)
      .toArray()
      .flatMap(({ id }) => this.release(id) ?? []);
    this.sql.exec("DELETE FROM attempts WHERE state = 'ended' AND token_name IS NULL AND ended_at <= ? AND id NOT IN (SELECT enrollment FROM machine_keys)", told);
    return names;
  }
  /** When the sweep has something to do next, each a time of its own. */
  dues(now: number): number[] {
    const ends = this.sql.exec<{ at: string | null }>(`SELECT MIN(ends) AS at FROM attempts WHERE state IN ${LIVE}`).one().at;
    const told = this.sql.exec<{ at: string | null }>("SELECT MIN(ended_at) AS at FROM attempts WHERE state = 'ended' AND token_name IS NOT NULL").one().at;
    const fence = this.sql.exec<{ due: number | null }>('SELECT MIN(due) AS due FROM fences').one().due;
    return [...(ends === null ? [] : [Date.parse(ends)]), ...(told === null ? [] : [Date.parse(told) + ATTEMPT_TOLD_S * 1000]), ...(fence === null ? [] : [Math.max(fence, now)])];
  }

  // ---- The state's transaction (`OrgChain.commit`) -------------------------------------------------------------

  private byKey(pub: string): AttemptRow | null {
    return this.sql.exec<AttemptRow>(`SELECT ${COLUMNS.split(', ').map((c) => `a.${c}`).join(', ')} FROM attempts a JOIN machine_keys k ON k.enrollment = a.id WHERE k.pub = ?`, pub).toArray()[0] ?? null;
  }

  /** Whether `next` may be stored: it newly lists no ended attempt's key. */
  admits(before: OrgState | undefined, next: OrgState, now: number): Refused | null {
    const held = new Set((before?.machines ?? []).map((m) => m.pub));
    for (const machine of next.machines) {
      if (held.has(machine.pub)) continue;
      const attempt = this.byKey(machine.pub);
      if (attempt === null) continue;
      if (attempt.state === 'posted' && attempt.ends !== null && Date.parse(attempt.ends) <= now) this.end(attempt.id, 'time', now);
      if (this.byId(attempt.id)?.state === 'ended') {
        return { ok: false, status: 409, error: 'attempt-ended', message: `the enrollment of ${attempt.name} that this state lists has ended: enroll it again` };
      }
    }
    return null;
  }

  /** The attempts whose key `next`, just stored, lists for its ref: each `listed` from here. */
  list(next: OrgState): Listed[] {
    const listed: Listed[] = [];
    for (const { ref, pub } of next.machines) {
      const attempt = this.byKey(pub);
      if (attempt?.state !== 'posted') continue;
      this.sql.exec("UPDATE attempts SET state = 'listed' WHERE id = ?", attempt.id);
      listed.push({ attempt, ref, pub });
    }
    return listed;
  }

  // ---- The replaced credentials' fences ------------------------------------------------------------------------

  oweFence(fence: Fence, now: number): void {
    this.sql.exec('INSERT OR IGNORE INTO fences (client_id, machine, due) VALUES (?, ?, ?)', fence.client_id, fence.machine, now);
  }
  /** The fences due, each put off before it is sent: one whose answer is lost is sent again. */
  dueFences(now: number): Fence[] {
    const due = this.sql.exec<Fence>('SELECT client_id, machine FROM fences WHERE due <= ?', now).toArray();
    for (const { client_id } of due) this.sql.exec('UPDATE fences SET due = ? WHERE client_id = ?', now + FENCE_RETRY_MS, client_id);
    return due;
  }
  fenced(client: string): void {
    this.sql.exec('DELETE FROM fences WHERE client_id = ?', client);
  }
}

/** An attempt as a member reads it; `key` as its machine posted it, its MAC for whoever made the attempt. */
export function attemptView(row: AttemptRow, key: { ref: string; pub: string; mac: string } | null, reader: MemberId): AttemptView {
  return {
    id: row.id,
    name: row.name,
    replaces: row.replaces === 1,
    by: row.created_by,
    created: row.created,
    ends: row.ends,
    state: row.state,
    ...(row.ended === null ? {} : { ended: row.ended }),
    ...(row.ended_by === null ? {} : { ender: row.ended_by }),
    ...(row.problem === null ? {} : { problem: JSON.parse(row.problem) as AttemptProblem }),
    ...(row.ref === null ? {} : { ref: row.ref }),
    ...(key === null ? {} : { key: { ref: key.ref, pub: key.pub, ...(row.created_by === reader ? { mac: key.mac } : {}) } }),
  };
}
