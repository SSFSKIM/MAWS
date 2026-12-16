// The shadow check (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9 and B-15): a follow under it
// keeps its log beside its index, answers every read both ways and compares the two as JSON text, serving the log's; and
// what it sends, its batches and states, both ways too: the log's sent, the index's compared with them in order (Stage
// 2). `throw`: a difference throws (unit tests); `count`: it is counted and logged by kind and position only (B-17), as
// in a test launch.
import { isDeepStrictEqual } from 'node:util';
import { EVENT_KINDS, type SessionEvent } from '@shared/graph/events';
import { count } from '@shared/perf/counters';
import { errorClass } from './error-class';
import type { HistoryPage, HistoryRequest } from './history-answer';

export type ShadowMode = 'throw' | 'count';

/** One read's shadow comparison (§10's `reads[].shadow`; the panel's gap-sweep#5). */
export type ShadowOutcome = 'match' | 'mismatch' | 'skip';

/** The shadow check found the index's answer other than the log's: what was read and where they part, never text (B-17). */
export class IndexShadowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndexShadowError';
  }
}

export type Outcome<T> = { value: T } | { refused: unknown };

export function outcomeOf<T>(run: () => T): Outcome<T> {
  try {
    return { value: run() };
  } catch (error) {
    return { refused: error };
  }
}

/** A message a follow sends (`session.eventBatch` or `fs.followState`), as the shadow compares it. */
export interface Sent {
  name: 'session.eventBatch' | 'fs.followState';
  payload: unknown;
}

export class Shadow {
  // Stage 2: what the log's sends were, as JSON text, that the index's have not reached yet (the index's lag the log's by
  // its first window's read, never lead them)
  private readonly sent: Array<{ name: Sent['name']; text: string | null; payload: unknown }> = [];
  private sends = 0; // the index's sends compared so far: a difference's position, never its text
  private abandoned = false;

  constructor(private readonly mode: ShadowMode) {}

  // The two answers compared as JSON text, a refusal by its whole text (here only: it is never said)
  judge(what: string, expected: Outcome<unknown>, indexed: Outcome<unknown>): ShadowOutcome {
    count('fs.index.shadowChecks');
    if (textOf(expected) === textOf(indexed)) return 'match';
    this.differs(`${what} ${whereApart(expected, indexed)}`);
    return 'mismatch';
  }

  // A read whose index could not answer because a reload runs: counted apart and not compared (IX-17)
  notReady(): ShadowOutcome {
    count('fs.index.shadowNotReady');
    return 'skip';
  }

  // A shadow read of a follow whose index was let go: counted as checked and as differing
  lost(what: string): ShadowOutcome {
    count('fs.index.shadowChecks');
    this.differs(`${what}: the index was let go`);
    return 'mismatch';
  }

  // The index was let go: every answer after differs (`lost`), and so does the letting go; it sends nothing more, so the
  // log's sends are no longer kept for it (the panel's scalpel-2#4)
  dropped(): void {
    count('fs.index.shadowDiff');
    this.sendsAbandoned();
  }

  /** One send of the log's, kept for the index's to be compared with. */
  logSent(sent: Sent): void {
    if (this.abandoned) return;
    this.sent.push({ name: sent.name, text: jsonOf(sent.payload), payload: sent.payload });
  }

  /** One send of the index's, compared with the log's at the same place in their order (B-13, acceptance 8). */
  indexSent(sent: Sent): void {
    if (this.abandoned) return;
    const n = (this.sends += 1);
    const expected = this.sent.shift();
    count('fs.index.shadowChecks');
    if (expected === undefined) {
      this.differs(`send ${n}: the index sent a ${labelOf(sent.name)} the log did not`);
      return;
    }
    if (expected.name !== sent.name) this.differs(`send ${n}: a ${labelOf(sent.name)} where the log sent a ${labelOf(expected.name)}`);
    else if (!sameSend(expected, sent.payload)) this.differs(`send ${n}: the ${labelOf(sent.name)} differs`);
  }

  /** The follow stopped while its index's first window was placed: its sends are not compared from here. */
  sendsAbandoned(): void {
    this.abandoned = true;
    this.sent.length = 0;
  }

  private differs(detail: string): void {
    count('fs.index.shadowDiff');
    const line = `[fs] transcript index shadow: ${detail}`; // fixed labels only (B-17)
    if (this.mode === 'throw') throw new IndexShadowError(line);
    console.error(line);
  }
}

// A send's text, or null when it has none (a value JSON cannot hold, such as a BigInt, which no wire would carry either)
const jsonOf = (payload: unknown): string | null => {
  try {
    return JSON.stringify(payload);
  } catch {
    return null;
  }
};

// Two sends alike: by their JSON text, or, when either has none, by their structure (two payloads with no text are never
// taken for alike because of it)
const sameSend = (expected: { text: string | null; payload: unknown }, payload: unknown): boolean => {
  const text = jsonOf(payload);
  return expected.text !== null && text !== null ? expected.text === text : isDeepStrictEqual(expected.payload, payload);
};

const labelOf = (name: Sent['name']): string => (name === 'session.eventBatch' ? 'batch' : 'state');

const textOf = (outcome: Outcome<unknown>): string => ('value' in outcome ? JSON.stringify(outcome.value) ?? 'undefined' : `refused: ${outcome.refused instanceof Error ? outcome.refused.message : String(outcome.refused)}`);

// What a read is, as the shadow's line names it: a fixed label, never its cursor, which may carry an id made from a
// transcript's row or anything its caller sent (B-17; the confirming review's R8)
export function readKind(request: HistoryRequest): string {
  if (request.agentId) return 'agent slice';
  const before = request.before ?? null;
  if (before === null && request.limit != null) return 'first events';
  const bounded = request.maxBytes != null ? 'bounded ' : '';
  if (before === null) return `${bounded}newest window`;
  return `${bounded}page before a cursor${request.seek ? ', with a seek' : ''}`;
}

const KINDS: ReadonlySet<string> = new Set(EVENT_KINDS);
const PAGE_FIELDS: ReadonlySet<string> = new Set(['events', 'complete', 'earlier', 'cronHistory', 'omitted', 'sought', 'provisional']);
const kindOf = (event: SessionEvent | undefined): string => (event === undefined ? 'none' : KINDS.has(event.kind) ? event.kind : 'an unknown kind');

// Where two answers part, by fixed labels only (B-17): a refusal by its error's class from a fixed list, the first event
// whose text differs by its position and kind (never its id, which a row's uuid makes), a field of the page by its name,
// and two seams by nothing but that they differ
function whereApart(expected: Outcome<unknown>, indexed: Outcome<unknown>): string {
  if ('refused' in indexed) return `(the index refused: ${errorClass(indexed.refused)})`;
  if ('refused' in expected) return '(the log refused, the index answered)';
  const a = expected.value;
  const b = indexed.value;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return '(the two answers differ)';
  const left = a as unknown as HistoryPage;
  const right = b as unknown as HistoryPage;
  for (const key of ['events', 'cronHistory'] as const) {
    const x = left[key] ?? [];
    const y = right[key] ?? [];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (JSON.stringify(x[i]) !== JSON.stringify(y[i])) return `(${key} ${i}: ${kindOf(x[i])} against ${kindOf(y[i])})`;
    }
  }
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if (JSON.stringify((left as unknown as Record<string, unknown>)[key]) !== JSON.stringify((right as unknown as Record<string, unknown>)[key])) return `(in ${PAGE_FIELDS.has(key) ? key : 'another field'})`;
  return '(in key order)';
}
