// The teller (the question sheet's C5, M4; docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md §W, F36 to
// F38): the spine's part in a ring. It reads what each session's sheet shows owed and tells the engine host the table,
// a level told whole (`engine.sheetOwed`), each time it changes, at each welcome and at its own start; the host decides
// when to ring. For a session with no process that MAWS ran last, it starts the session, with nothing sent: everything
// that needs no host first (the record, the index, the transcript's last writer), then the statement of need, the
// capability, the table and the hold's answer, then the acquisition. It writes nothing to disk and hears no event of a
// session: what a session is doing is the host's to know.
//
// One pass at a time (a trigger during a pass owes one more): the teller's start, a change of a record, a change of the
// index, a welcome or the link leaving ready, and its own retries.
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import { readRecordedRoute } from '@shared/engine/route';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { HostDispatch } from '@shared/host/host-supervisor';
import { ipcError } from '@shared/ipc/errors';
import type { CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import { ENGINE_QUESTION_SHEET_CAPABILITY } from '@shared/host/socket-protocol';
import { SHEET_OWED_MAX } from '@shared/maws/sheet-ring';
import type { AcquireOutcome } from '@shared/sessions/setup';
import type { SheetModel, SheetSummary } from '@shared/sheet/model';
import { PENDING_MESSAGE_REFUSAL } from '../sessions/start-guards';
import { lastEntrypoint } from './last-writer';
import type { SheetService } from './service';

export const TELL_RETRY_MS = { first: 2_000, cap: 60_000 } as const; // a table the host did not take, while the link stays ready
export const START_RETRIES_MS = [5_000, 30_000, 120_000] as const; // a start that may pass; after the third, the next change

export interface SheetTellerClock {
  now(): number;
  after(ms: number, run: () => void): () => void;
}

export interface SheetOwedDeps {
  // `verified` and not `read`: the model as the service last announced it, which reads no file and locates nothing
  sheet: Pick<SheetService, 'list' | 'verified' | 'onChange'>;
  host: {
    welcomed(): { lists(capability: string): boolean } | null; // the engine host's welcome as the link holds it now; null: none. It dispatches nothing
    dispatch: HostDispatch;
    onLink(listener: () => void): () => void; // a welcome, and the link's leaving ready
    want(reason: 'sheet'): Promise<void>; // resolves once a welcome is current, at once when one already is; rejects when none comes
  };
  sessions: {
    record(appSessionId: AppSessionId): SessionRecord | null;
    onChange(listener: (appSessionId: AppSessionId) => void): () => void; // the index's own announcement: a holder, an archive
    transcriptOf(appSessionId: AppSessionId): Promise<string | null>; // the row's `transcript_path`, else where the engine writes it
    acquire(appSessionId: AppSessionId, reason: 'resume', options: { requireEmptyMessage: true }): Promise<AcquireOutcome>;
    // the branch review, finding 5: a message retained for the session was let go with no change to its record (the
    // session service's "Back to editing", a discard): a start refused for it may be tried again
    onMessageCleared?(listener: (appSessionId: AppSessionId) => void): () => void;
  };
  lastWriter?: (transcript: string) => Promise<string | null>; // the tests' seam; defaults to lastEntrypoint
  clock?: SheetTellerClock; // the tests' clock: every retry
  log(line: string): void;
}

export interface SheetTeller {
  stop(): void;
  idle(): Promise<void>; // the tests' wait: no pass running, and none owed
}

type Row = { appSessionId: AppSessionId; main: string[]; rest: string[] };
// A start's state for one session, between passes: backing off (a retry armed, or the three spent and waiting for the
// session's next change), or refused for a message the person left waiting (until the session's next change)
type Backoff = { attempts: number; due: boolean; cancel: (() => void) | null };
type Told = { held: ReadonlySet<AppSessionId>; unknown: ReadonlySet<AppSessionId> }; // the host's reply to a table

const realClock: SheetTellerClock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    return () => clearTimeout(timer);
  },
};

/** The table's row for one session from its model (§W, step 1): `main`, the answers pending for the main conversation;
 * `rest`, the answers pending for any other recipient and the answers queued in the inbox that no queued retract
 * cancels. A dismissal is in neither. C8 (N22): nor is an answer held at a keeper change (no route takes it until its
 * delivery before the change is settled) or one marked not delivered (never delivered), so MAWS rings for neither. */
export function owedOf(appSessionId: AppSessionId, model: SheetModel): Row {
  const main: string[] = [];
  const rest: string[] = [];
  for (const outcome of model.pending) {
    if (outcome.kind !== 'answer' || outcome.seam !== undefined || outcome.notDelivered !== undefined) continue;
    (outcome.recipient === 'main' ? main : rest).push(outcome.key);
  }
  for (const line of model.sent) {
    const sent = line as { key: string; state: string; kind?: unknown; cancelled?: unknown };
    if (sent.state === 'queued' && sent.kind === 'answer' && sent.cancelled !== true) rest.push(sent.key);
  }
  return { appSessionId, main: [...new Set(main)].sort(), rest: [...new Set(rest)].sort() };
}

const canonical = (rows: readonly Row[]): string => JSON.stringify(rows);

export function startSheetTeller(deps: SheetOwedDeps): SheetTeller {
  const clock = deps.clock ?? realClock;
  const lastWriter = deps.lastWriter ?? lastEntrypoint;
  const log = (line: string) => deps.log(`[sheet teller] ${line}`);
  const built = new Map<string, Row>(); // by record (the sheet's session): the row last built from a readable model
  let table: Row[] = [];
  let acknowledged: string | null = null; // the table the host took under the current welcome (compared only)
  let lastTold: Told = { held: new Set(), unknown: new Set() };
  let tellAttempts = 0;
  let tellRetry: (() => void) | null = null;
  const tried = new Set<string>(); // `${appSessionId}\n${key}`: the keys a start was spent for, for the run of the spine
  const backoff = new Map<AppSessionId, Backoff>();
  const waitingMessage = new Set<AppSessionId>(); // refused for a message the person left waiting
  let olderHost = false; // a welcome a wake brought lacked the capability: no wake for the sheet until one lists it
  let stopped = false;
  let running: Promise<void> | null = null;
  let owed = false;
  const idleWaiters: (() => void)[] = [];

  const spentKey = (appSessionId: AppSessionId, key: string) => `${appSessionId}\n${key}`;

  function request(): void {
    if (stopped) return;
    if (running) {
      owed = true;
      return;
    }
    running = (async () => {
      do {
        owed = false;
        try {
          await pass();
        } catch (error) {
          log(`a pass failed: ${messageOf(error)}`);
        }
      } while (owed && !stopped);
    })().finally(() => {
      running = null;
      for (const resolve of idleWaiters.splice(0)) resolve();
    });
  }

  // A change of one session's record or index row: a start it refused for a waiting message, or whose retries ran out,
  // may be tried again (its sequence begins again)
  function changed(appSessionId: AppSessionId | null): void {
    if (appSessionId !== null) {
      waitingMessage.delete(appSessionId);
      const entry = backoff.get(appSessionId);
      if (entry !== undefined && entry.cancel === null && !entry.due) backoff.delete(appSessionId);
    }
    request();
  }

  // 1. The table, from the models the service last announced: the list read, then the rows from the models as they are
  // at that instant (`tableOf`, synchronous, so a start can re-derive a session's row with no wait between it and what
  // it does on it)
  let lastSummaries: SheetSummary[] = [];
  async function buildTable(): Promise<{ rows: Row[]; records: Map<AppSessionId, SessionRecord> }> {
    lastSummaries = await deps.sheet.list();
    return tableOf(lastSummaries);
  }

  // M4 fix wave 2: one session's row now, from the last list and the models as the service holds them at this instant;
  // null when it owes nothing or is not a session with no process
  function rowNow(id: AppSessionId): Row | null {
    const now = tableOf(lastSummaries);
    const row = now.rows.find((candidate) => candidate.appSessionId === id);
    return row === undefined || now.records.get(id)!.holder.kind !== 'none' ? null : row;
  }
  const sameRow = (a: Row, b: Row) => canonical([a]) === canonical([b]);

  function tableOf(summaries: SheetSummary[]): { rows: Row[]; records: Map<AppSessionId, SessionRecord> } {
    const merged = new Map<AppSessionId, { main: Set<string>; rest: Set<string> }>();
    const records = new Map<AppSessionId, SessionRecord>();
    const listed = new Set<string>();
    for (const summary of summaries) {
      listed.add(summary.session);
      if (summary.appSessionId === null) continue;
      const record = deps.sessions.record(summary.appSessionId);
      if (record === null || record.archived || record.holder.kind === 'terminal' || record.holder.kind === 'background_job') {
        built.delete(summary.session);
        continue;
      }
      const model = deps.sheet.verified(summary.session);
      // a record that cannot be read keeps the row this teller last built for it
      const row = model === null ? (built.get(summary.session) ?? null) : owedOf(summary.appSessionId, model);
      if (model !== null && row !== null) built.set(summary.session, row);
      if (row === null || row.appSessionId !== summary.appSessionId || (row.main.length === 0 && row.rest.length === 0)) continue;
      const into = merged.get(row.appSessionId) ?? { main: new Set<string>(), rest: new Set<string>() };
      for (const key of row.main) into.main.add(key);
      for (const key of row.rest) into.rest.add(key);
      merged.set(row.appSessionId, into);
      records.set(row.appSessionId, record);
    }
    for (const session of [...built.keys()]) if (!listed.has(session)) built.delete(session);
    let cut = false;
    let rows = [...merged].map(([appSessionId, { main, rest }]) => {
      if (main.size > SHEET_OWED_MAX || rest.size > SHEET_OWED_MAX) cut = true;
      return { appSessionId, main: [...main].sort().slice(0, SHEET_OWED_MAX), rest: [...rest].sort().slice(0, SHEET_OWED_MAX) };
    });
    rows.sort((a, b) => (a.appSessionId < b.appSessionId ? -1 : a.appSessionId > b.appSessionId ? 1 : 0));
    if (cut) log(`a session owes more than ${SHEET_OWED_MAX} keys in one list; the table carries the first`);
    if (rows.length > SHEET_OWED_MAX) {
      log(`${rows.length} sessions owe answers; the table carries the first ${SHEET_OWED_MAX}`);
      rows = rows.slice(0, SHEET_OWED_MAX);
    }
    return { rows, records };
  }

  // 2. Telling it: to a host that is welcomed and lists the capability, when no table was acknowledged under this
  // welcome or this one differs (or `force`, a start's step d). Answers the reply's `held` and `unknown`, or null when
  // nothing was told or the host did not take it (then tried again after TELL_RETRY_MS while the link stays ready).
  async function tell(force: boolean): Promise<Told | null> {
    const welcome = deps.host.welcomed();
    if (welcome === null || !welcome.lists(ENGINE_QUESTION_SHEET_CAPABILITY)) return null;
    const json = canonical(table);
    if (!force && acknowledged === json) return lastTold;
    let result: CommandResult<CommandName>;
    try {
      result = await deps.host.dispatch('engine-host', 'engine.sheetOwed', { sessions: table });
    } catch (error) {
      result = { ok: false, error: ipcError('internal', messageOf(error)) };
    }
    if (stopped) return null;
    if (result.ok) {
      acknowledged = json;
      tellAttempts = 0;
      tellRetry?.();
      tellRetry = null;
      const reply = result.value as CommandOutput<'engine.sheetOwed'>;
      lastTold = { held: new Set(reply.held), unknown: new Set(reply.unknown ?? []) };
      return lastTold;
    }
    log(`the table was not taken: ${result.error.message}`);
    if (tellRetry === null) {
      const wait = Math.min(TELL_RETRY_MS.first * 2 ** tellAttempts, TELL_RETRY_MS.cap);
      tellAttempts += 1;
      tellRetry = clock.after(wait, () => {
        tellRetry = null;
        request();
      });
    }
    return null;
  }

  async function pass(): Promise<void> {
    if (stopped) return;
    const { rows, records } = await buildTable();
    if (stopped) return;
    table = rows;
    await tell(false);
    // 3. The starts: each session with no process; the others are the host's
    for (const row of rows) {
      if (stopped) return;
      const record = records.get(row.appSessionId)!;
      if (record.holder.kind !== 'none') continue;
      await start(row, record);
    }
  }

  function spend(row: Row): void {
    for (const key of [...row.main, ...row.rest]) tried.add(spentKey(row.appSessionId, key));
    backoff.delete(row.appSessionId);
  }

  // A start that may pass, or whose outcome cannot be told apart: a pass after the next of START_RETRIES_MS; after the
  // third, the session's next change begins the sequence again
  function retryLater(row: Row, why: string): void {
    const entry = backoff.get(row.appSessionId) ?? { attempts: 0, due: false, cancel: null };
    entry.due = false;
    if (entry.attempts >= START_RETRIES_MS.length) {
      log(`${row.appSessionId}: not started (${why}); waiting for the session's next change`);
      backoff.set(row.appSessionId, entry);
      return;
    }
    const wait = START_RETRIES_MS[entry.attempts]!;
    entry.attempts += 1;
    log(`${row.appSessionId}: not started (${why}); tried again in ${wait / 1000} s`);
    entry.cancel = clock.after(wait, () => {
      entry.cancel = null;
      entry.due = true;
      request();
    });
    backoff.set(row.appSessionId, entry);
  }

  // The start, for one session with no process (§W). Nothing of the host is touched before step c.
  async function start(captured: Row, record: SessionRecord): Promise<void> {
    let row = captured;
    const id = row.appSessionId;
    // a. every key spent, or this session's start is waiting (a retry armed, its retries run out, or a message waiting)
    if ([...row.main, ...row.rest].every((key) => tried.has(spentKey(id, key)))) return;
    if (waitingMessage.has(id)) return;
    const entry = backoff.get(id);
    if (entry !== undefined && !entry.due) return;
    // b. MAWS ran it last: it launched it at some time, and the newest record of its transcript that names an entrypoint
    // names MAWS's
    if (readRecordedRoute(record.gateway) === null) return;
    const transcript = await deps.sessions.transcriptOf(id);
    if (transcript === null || (await lastWriter(transcript)) !== OWN_ENTRYPOINT) return;
    if (stopped) return;
    // M4 fix wave 2: what the reads above waited through may have changed what it owes; a known change wakes no host,
    // and a pass from a fresh table takes it up
    const beforeWant = rowNow(id);
    if (beforeWant === null) return;
    if (!sameRow(beforeWant, row)) return request();
    // c. the statement of need, then the capability from the welcome
    if (olderHost) return;
    try {
      await deps.host.want('sheet');
    } catch (error) {
      return retryLater(row, `no engine host came: ${messageOf(error)}`);
    }
    if (stopped) return;
    const welcome = deps.host.welcomed();
    if (welcome === null) return retryLater(row, 'the engine host left before it could be told');
    if (!welcome.lists(ENGINE_QUESTION_SHEET_CAPABILITY)) {
      olderHost = true;
      log(`the engine host does not list ${ENGINE_QUESTION_SHEET_CAPABILITY}; nothing is launched for the sheet, and it is not woken for it again`);
      return;
    }
    // d. the table as it is now, rebuilt after the waits above (M4 fix wave 1: an answer retracted while `want`, the
    // transcript's read or a telling ran owes nothing), and `held` from the reply to that table alone
    const now = await buildTable();
    if (stopped) return;
    table = now.rows;
    const fresh = now.rows.find((candidate) => candidate.appSessionId === id);
    if (fresh === undefined || now.records.get(id)!.holder.kind !== 'none') return; // owes nothing now, or is not ours to start
    row = fresh;
    if ([...row.main, ...row.rest].every((key) => tried.has(spentKey(id, key)))) return;
    const told = await tell(true);
    if (stopped) return;
    if (told === null) return retryLater(row, 'the table could not be told');
    // the branch review's narrow confirmation (item 3): a hold the host could not read may hold none of it; nothing is
    // spent, and the start is tried again on the retry schedule
    if (told.unknown.has(id)) return retryLater(row, "its Stop's hold could not be read");
    if (told.held.has(id)) {
      spend(row);
      log(`${id}: every answer it owes is in a Stop's hold; not started`);
      return;
    }
    // the branch review, finding 6: `want` and the telling can wait a minute, in which a terminal may have resumed the
    // session, written and exited; the last writer is read again after them, before the last synchronous check
    if ((await lastWriter(transcript)) !== OWN_ENTRYPOINT) return;
    if (stopped) return;
    // e. the acquisition, which requires that no message wait. M4 fix wave 2: the row is derived again in the same
    // synchronous stretch as the acquisition; changed since the table whose `held` was read (an answer retracted while
    // the telling ran), nothing is acquired on that reply, and a pass from a fresh table takes it up
    const beforeAcquire = rowNow(id);
    if (beforeAcquire === null) return;
    if (!sameRow(beforeAcquire, row)) return request();
    let outcome: AcquireOutcome;
    try {
      outcome = await deps.sessions.acquire(id, 'resume', { requireEmptyMessage: true });
    } catch (error) {
      return retryLater(row, `the acquisition failed: ${messageOf(error)}`);
    }
    if (stopped) return;
    switch (outcome.status) {
      case 'ready':
        spend(row);
        log(`${id}: started for its sheet`);
        return;
      case 'refused':
        if (outcome.reason === 'busy' && outcome.message === PENDING_MESSAGE_REFUSAL) {
          backoff.delete(id);
          waitingMessage.add(id);
          log(`${id}: a message the person left waits; not started`);
          return;
        }
        return retryLater(row, `refused: ${outcome.message}`);
      case 'needs_trust':
      case 'missing_directory':
      case 'archived':
      case 'invalid':
        spend(row);
        log(`${id}: not started (${outcome.status}), until the person acts`);
        return;
      case 'held':
        spend(row);
        log(`${id}: another process holds it; not started`);
        return;
      case 'relay_unreachable':
        return retryLater(row, 'the relay is unreachable');
      case 'failed':
        return retryLater(row, outcome.message);
    }
  }

  const offs = [
    deps.sheet.onChange((summary, _session, was) => changed(summary?.appSessionId ?? was?.appSessionId ?? null)),
    deps.sessions.onChange((appSessionId) => changed(appSessionId)),
    deps.sessions.onMessageCleared?.((appSessionId) => changed(appSessionId)) ?? (() => {}),
    deps.host.onLink(() => {
      // a new welcome, or the link gone: no table is acknowledged under the next one
      acknowledged = null;
      tellAttempts = 0;
      tellRetry?.();
      tellRetry = null;
      const welcome = deps.host.welcomed();
      if (welcome?.lists(ENGINE_QUESTION_SHEET_CAPABILITY)) olderHost = false;
      request();
    }),
  ];
  request();

  return {
    stop() {
      stopped = true;
      for (const off of offs) off();
      tellRetry?.();
      tellRetry = null;
      for (const entry of backoff.values()) entry.cancel?.();
      backoff.clear();
    },
    idle() {
      if (running === null) return Promise.resolve();
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
