// The machines a state of the org dropped (RW11 H3, docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md,
// "Removal"), in the Registry's own storage, beside the chain and the attempts.
//
// A state that lists a ref no more is its machine's removal, whatever app signed it. The transaction that stores the state
// writes the departure down (`leave`); from that step the credential is no machine's (`caller` is asked before the
// machines' rows are), and the row, the credential's fence, its connection and its project's place on the grid follow at
// once and are tried again until they are done (`due`), since the machine's object has to answer first.
//
// The leaving credential reads the chain up to the state that dropped it, so that the machine learns of it and ends the
// rights others had there. It keeps its Access token for that, 30 days or until the machine says that it has it (`told`),
// or until its ref is listed again, under an enrollment that reads the chain itself.
import type { MachineRecord } from '../protocol/identity';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS departures (
  enrollment TEXT PRIMARY KEY, ref TEXT NOT NULL, name TEXT NOT NULL, client_id TEXT UNIQUE, token_name TEXT NOT NULL,
  version INTEGER NOT NULL, at TEXT NOT NULL, due INTEGER);
`;

/** How long a removed machine has to learn of it. */
export const DEPARTURE_LIFE_MS = 30 * 86_400_000;
/** How long a removal its machine's object did not answer waits. */
const RETRY_MS = 60_000;
/** A removed machine as the Worker's departure routes take it: the enrollment it had, and the state that dropped it. */
export type DepartedCaller = { enrollment: string; version: number };
export type Departing = { name: string; enrollment: string };

export class Departures {
  constructor(private readonly storage: DurableObjectStorage) {
    storage.sql.exec(SCHEMA);
  }

  private get sql() {
    return this.storage.sql;
  }

  /** In the transaction that stored the state `version`, which lists `ref` no more. */
  leave(machine: MachineRecord, ref: string, version: number, now: number): void {
    this.sql.exec(
      'INSERT OR IGNORE INTO departures (enrollment, ref, name, client_id, token_name, version, at, due) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      machine.enrollment,
      ref,
      machine.name,
      machine.client_id,
      machine.token_name,
      version,
      new Date(now).toISOString(),
      now,
    );
  }

  caller(client: string): DepartedCaller | null {
    return this.sql.exec<DepartedCaller>('SELECT enrollment, version FROM departures WHERE client_id = ?', client).toArray()[0] ?? null;
  }

  /** The removals whose machine still has its row, each put off before it is tried. */
  due(now: number): Departing[] {
    const due = this.sql.exec<Departing>('SELECT name, enrollment FROM departures WHERE due <= ?', now).toArray();
    for (const { enrollment } of due) this.sql.exec('UPDATE departures SET due = ? WHERE enrollment = ?', now + RETRY_MS, enrollment);
    return due;
  }
  /** Whether its row is still to go. */
  leaving(enrollment: string): boolean {
    return this.sql.exec('SELECT 1 FROM departures WHERE enrollment = ? AND due IS NOT NULL', enrollment).toArray().length > 0;
  }
  /** Its row went: whether its token stays, for the machine to learn of it. */
  gone(enrollment: string): boolean {
    return this.sql.exec('UPDATE departures SET due = NULL WHERE enrollment = ?', enrollment).rowsWritten > 0;
  }

  /** Nobody asks with its credential any more; the names of the tokens that go. */
  told(of: { enrollment: string } | { ref: string }): string[] {
    const [column, value] = 'ref' in of ? ['ref', of.ref] : ['enrollment', of.enrollment];
    const tokens = this.sql.exec<{ token_name: string }>(`SELECT token_name FROM departures WHERE ${column} = ? AND due IS NULL`, value).toArray();
    this.sql.exec(`DELETE FROM departures WHERE ${column} = ? AND due IS NULL`, value);
    return tokens.map((t) => t.token_name);
  }
  /** Those nobody asked for in 30 days. */
  sweep(now: number): string[] {
    const over = this.sql.exec<{ enrollment: string }>('SELECT enrollment FROM departures WHERE due IS NULL AND at <= ?', new Date(now - DEPARTURE_LIFE_MS).toISOString()).toArray();
    return over.flatMap((d) => this.told(d));
  }
  dues(now: number): number[] {
    const { due, at } = this.sql.exec<{ due: number | null; at: string | null }>('SELECT MIN(due) AS due, MIN(CASE WHEN due IS NULL THEN at END) AS at FROM departures').one();
    return [...(due === null ? [] : [Math.max(due, now)]), ...(at === null ? [] : [Date.parse(at) + DEPARTURE_LIFE_MS])];
  }
}
