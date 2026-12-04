// The teller (the question sheet's C5, M4; docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md §W, F36 to
// F38), on a fake engine host that keeps a table and a Stop's hold as §V's does, a stand-in sheet and index, and the
// tests' clock. Cases named by a row of the document's regression table carry its number. Every id, key, path and
// sentence is invented.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { HostDispatch } from '@shared/host/host-supervisor';
import { ENGINE_QUESTION_SHEET_CAPABILITY } from '@shared/host/socket-protocol';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import { ipcError } from '@shared/ipc/errors';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { AcquireOutcome } from '@shared/sessions/setup';
import type { SheetModel, SheetSummary } from '@shared/sheet/model';
import { PENDING_MESSAGE_REFUSAL } from '../sessions/start-guards';
import { owedOf, startSheetTeller, START_RETRIES_MS, TELL_RETRY_MS, type SheetOwedDeps } from './owed';
import type { SheetListener } from './service';

const S1 = '5eed0000-0000-4000-8000-000000000201';
const S2 = '5eed0000-0000-4000-8000-000000000202';
const A = 'app-sheet-a' as AppSessionId;
const B = 'app-sheet-b' as AppSessionId;
const AT = '2026-11-28T10:00:00.000Z';

type Outcome = { key: string; kind: 'answer' | 'dismiss'; recipient: 'main' | { agentId: string } };
type Queued = { key: string; kind: 'answer' | 'dismiss' | 'retract'; cancelled?: true; target?: string };

function model(session: string, pending: Outcome[], queued: Queued[] = []): SheetModel {
  return {
    v: 1, session, seq: 1, open: [], hidden: [], closed: {},
    pending: pending.map((o, i) => ({ ...o, id: `q${i + 1}`, revision: 1, by: 'maws', at: AT, acceptedAt: AT, taken: false, acrossStop: false, question: {}, ...(o.kind === 'answer' && { picks: ['Yes'], text: '', images: [], places: [] }) })),
    sent: queued.map((q) => ({ state: 'queued', id: 'q9', ...q })),
  } as unknown as SheetModel;
}
const summary = (session: string, appSessionId: AppSessionId | null): SheetSummary => ({ session, appSessionId, title: null, live: false, seq: 1, open: 0, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false });

function record(appId: AppSessionId, over: { holder?: SessionRecord['holder']; archived?: boolean; launched?: boolean } = {}): SessionRecord {
  return {
    appId, engineSessionId: appId === A ? S1 : S2, directory: '/tmp/maws-teller-work', archived: over.archived ?? false,
    holder: over.holder ?? { kind: 'none' },
    gateway: { routed: over.launched === false ? null : false, baseUrl: null, autoModeServer: 'unknown' },
  } as unknown as SessionRecord;
}

// The tests' clock: every retry of the teller is one of its timers
function fakeClock() {
  let now = 0;
  let next = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    after(ms: number, run: () => void) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return () => void timers.delete(id);
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers].sort(([, a], [, b]) => a.at - b.at)) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.run();
      }
    },
    armed: () => [...timers.values()].map((timer) => timer.at - now),
  };
}

// A fake engine host that keeps the table it was told and a Stop's hold per session, as §V's SheetOwed does, and the
// link's welcome; `wakesTo` is the welcome a parked host comes up with when `want` asks for it (null: none comes).
function fakeHost() {
  const host = {
    welcome: null as { capabilities: string[] } | null,
    wakesTo: { capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] } as { capabilities: string[] } | null,
    welcomes: 0,
    table: null as { appSessionId: AppSessionId; main: string[]; rest: string[] }[] | null,
    holds: new Map<AppSessionId, Set<string>>(),
    unknown: new Set<AppSessionId>(), // sessions whose Stop's hold the host could not read (the narrow confirmation, item 3)
    refuse: 0, // the next n tellings fail
    calls: [] as string[], // every host call, in order: dispatches by name, and `want`
    linkListeners: new Set<() => void>(),
  };
  const welcomeNow = (welcome: { capabilities: string[] }) => {
    host.welcome = welcome;
    host.welcomes += 1;
    for (const listener of [...host.linkListeners]) listener();
  };
  const dispatch: HostDispatch = async (_owner, name, input) => {
    host.calls.push(name);
    if (host.welcome === null) return { ok: false, error: ipcError('host_unavailable', 'not ready') } as CommandResult<CommandName>;
    if (name !== 'engine.sheetOwed') return { ok: false, error: ipcError('internal', `unexpected ${name}`) } as CommandResult<CommandName>;
    if (host.refuse > 0) {
      host.refuse -= 1;
      return { ok: false, error: ipcError('timeout', 'no answer') } as CommandResult<CommandName>;
    }
    const { sessions } = input as { sessions: { appSessionId: AppSessionId; main: string[]; rest: string[] }[] };
    host.table = sessions;
    const named = sessions.filter(({ main, rest }) => main.length + rest.length > 0);
    const unknown = named.filter(({ appSessionId }) => host.unknown.has(appSessionId)).map((row) => row.appSessionId);
    const held = named.filter(({ appSessionId, main, rest }) => {
      if (host.unknown.has(appSessionId)) return false;
      const hold = host.holds.get(appSessionId) ?? new Set();
      return [...main, ...rest].every((key) => hold.has(key));
    }).map((row) => row.appSessionId);
    return { ok: true, value: { held, unknown } } as CommandResult<CommandName>;
  };
  const deps: SheetOwedDeps['host'] = {
    welcomed: () => (host.welcome === null ? null : { lists: (capability) => host.welcome!.capabilities.includes(capability) }),
    dispatch,
    onLink: (listener) => (host.linkListeners.add(listener), () => void host.linkListeners.delete(listener)),
    want: async () => {
      host.calls.push('want');
      if (host.welcome !== null) return;
      if (host.wakesTo === null) throw new Error('no engine host came');
      welcomeNow(host.wakesTo);
    },
  };
  const leave = () => {
    host.welcome = null;
    for (const listener of [...host.linkListeners]) listener();
  };
  return { host, deps, welcomeNow, leave };
}

function harness() {
  const models = new Map<string, SheetModel | null>();
  const listed = new Map<string, SheetSummary>();
  let sheetListener: SheetListener | null = null;
  const records = new Map<AppSessionId, SessionRecord>();
  const indexListeners = new Set<(appSessionId: AppSessionId) => void>();
  const clearedListeners = new Set<(appSessionId: AppSessionId) => void>();
  const transcripts = new Map<AppSessionId, string>();
  const writers = new Map<string, string | null>();
  const outcomes: (AcquireOutcome | Error)[] = [];
  const acquired: { appSessionId: AppSessionId; reason: string; options: unknown }[] = [];
  const logs: string[] = [];
  const clock = fakeClock();
  const fake = fakeHost();

  const deps: SheetOwedDeps = {
    sheet: {
      list: async () => [...listed.values()],
      verified: (session) => models.get(session) ?? null,
      onChange: (listener) => ((sheetListener = listener), () => void (sheetListener = null)),
    },
    host: fake.deps,
    sessions: {
      record: (appSessionId) => records.get(appSessionId) ?? null,
      onChange: (listener) => (indexListeners.add(listener), () => void indexListeners.delete(listener)),
      onMessageCleared: (listener) => (clearedListeners.add(listener), () => void clearedListeners.delete(listener)),
      transcriptOf: async (appSessionId) => transcripts.get(appSessionId) ?? null,
      acquire: async (appSessionId, reason, options) => {
        fake.host.calls.push('acquire');
        acquired.push({ appSessionId, reason, options });
        const outcome = outcomes.shift() ?? ready(appSessionId);
        if (outcome instanceof Error) throw outcome;
        if (outcome.status === 'ready') {
          records.set(appSessionId, { ...records.get(appSessionId)!, holder: { kind: 'self' } });
          for (const listener of [...indexListeners]) listener(appSessionId);
        }
        return outcome;
      },
    },
    lastWriter: async (transcript) => writers.get(transcript) ?? null,
    clock,
    log: (line) => void logs.push(line),
  };

  return {
    deps, models, listed, records, transcripts, writers, outcomes, acquired, logs, clock, host: fake.host, welcomeNow: fake.welcomeNow, leave: fake.leave,
    // a record of session `session` for app session `appSessionId`, MAWS having run it last
    sheet(session: string, appSessionId: AppSessionId, m: SheetModel | null, over: Parameters<typeof record>[1] & { writer?: string | null } = {}) {
      models.set(session, m);
      listed.set(session, summary(session, appSessionId));
      if (!records.has(appSessionId) || Object.keys(over).length > 0) records.set(appSessionId, record(appSessionId, over));
      transcripts.set(appSessionId, `/tmp/maws-teller-projects/${appSessionId}.jsonl`);
      writers.set(`/tmp/maws-teller-projects/${appSessionId}.jsonl`, over.writer === undefined ? OWN_ENTRYPOINT : over.writer);
    },
    changeRecord(session: string) {
      const s = listed.get(session) ?? null;
      sheetListener?.(s, session, s);
    },
    changeIndex(appSessionId: AppSessionId) {
      for (const listener of [...indexListeners]) listener(appSessionId);
    },
    // the session service's notification that a message retained for the session was let go (the branch review, finding 5)
    messageCleared(appSessionId: AppSessionId) {
      for (const listener of [...clearedListeners]) listener(appSessionId);
    },
  };
}

const answer = (key: string, recipient: Outcome['recipient'] = 'main'): Outcome => ({ key, kind: 'answer', recipient });
const dismiss = (key: string): Outcome => ({ key, kind: 'dismiss', recipient: 'main' });
const ready = (appSessionId: AppSessionId): AcquireOutcome => ({ status: 'ready', appSessionId, launched: true, joined: false });
const failed = (appSessionId: AppSessionId): AcquireOutcome => ({ status: 'failed', appSessionId, message: 'the session is still stopping', resources: {} as never });

async function settle(teller: { idle(): Promise<void> }) {
  for (let i = 0; i < 5; i += 1) {
    await teller.idle();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('the table', () => {
  it('a pending answer for main is in main; one for a running subagent and one queued are in rest; a queued answer a queued retract cancels and a dismissal are in neither', () => {
    const m = model(S1, [answer('k-main-0001'), answer('k-agent-0001', { agentId: 'agent-1' }), dismiss('k-dismiss-01')], [
      { key: 'k-queued-0001', kind: 'answer' },
      { key: 'k-cancel-0001', kind: 'answer', cancelled: true },
      { key: 'k-retract-001', kind: 'retract', target: 'k-cancel-0001' },
      { key: 'k-qdismiss-01', kind: 'dismiss' },
    ]);
    expect(owedOf(A, m)).toEqual({ appSessionId: A, main: ['k-main-0001'], rest: ['k-agent-0001', 'k-queued-0001'] });
  });

  // The question sheet's C8 (N22): an answer held at a keeper change is in no envelope until its delivery before the
  // change is settled, and one the fallback marked not delivered never is: MAWS rings for neither
  it('an answer held at a keeper change and one marked not delivered are in neither', () => {
    const m = model(S1, [answer('k-main-0001'), answer('k-held-00001'), answer('k-gone-00001', { agentId: 'agent-1' })]);
    const marks = [{}, { seam: 1 }, { notDelivered: { at: AT, successor: S2, sent: true } }];
    const marked = { ...m, pending: m.pending.map((outcome, i) => ({ ...outcome, ...marks[i] })) } as SheetModel;
    expect(owedOf(A, marked)).toEqual({ appSessionId: A, main: ['k-main-0001'], rest: [] });
  });

  it('a terminal’s session and an archived one have no row; a running session’s row is told', async () => {
    const t = harness();
    t.host.welcome = { capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] };
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]), { holder: { kind: 'terminal', pid: 4242 } });
    t.sheet(S2, B, model(S2, [answer('k-main-0002')]), { holder: { kind: 'self' } });
    t.sheet('5eed0000-0000-4000-8000-000000000203', 'app-sheet-c' as AppSessionId, model('5eed0000-0000-4000-8000-000000000203', [answer('k-main-0003')]), { archived: true, holder: { kind: 'self' } });
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.table).toEqual([{ appSessionId: B, main: ['k-main-0002'], rest: [] }]);
    teller.stop();
  });

  it('the same table is not told twice under one welcome, and is told again at the next', async () => {
    const t = harness();
    t.host.welcome = { capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] };
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]), { holder: { kind: 'self' } });
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    t.changeRecord(S1); // nothing moved
    t.changeIndex(A);
    await settle(teller);
    expect(t.host.calls.filter((c) => c === 'engine.sheetOwed')).toHaveLength(1);
    t.welcomeNow({ capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] });
    await settle(teller);
    expect(t.host.calls.filter((c) => c === 'engine.sheetOwed')).toHaveLength(2);
    // a table that changed is told under the same welcome
    t.models.set(S1, model(S1, [answer('k-main-0001'), answer('k-main-0004')]));
    t.changeRecord(S1);
    await settle(teller);
    expect(t.host.table).toEqual([{ appSessionId: A, main: ['k-main-0001', 'k-main-0004'], rest: [] }]);
    teller.stop();
  });

  it('an unreadable record keeps its row', async () => {
    const t = harness();
    t.host.welcome = { capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] };
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]), { holder: { kind: 'self' } });
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    t.models.set(S1, null); // the service could not read it
    t.changeRecord(S1);
    t.welcomeNow({ capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] }); // told again whole
    await settle(teller);
    expect(t.host.table).toEqual([{ appSessionId: A, main: ['k-main-0001'], rest: [] }]);
    teller.stop();
  });

  it('a table not taken is tried again after TELL_RETRY_MS, and told once', async () => {
    const t = harness();
    t.host.welcome = { capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] };
    t.host.refuse = 1;
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]), { holder: { kind: 'self' } });
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.table).toBeNull();
    expect(t.clock.armed()).toEqual([TELL_RETRY_MS.first]);
    t.clock.advance(TELL_RETRY_MS.first);
    await settle(teller);
    expect(t.host.table).toEqual([{ appSessionId: A, main: ['k-main-0001'], rest: [] }]);
    t.clock.advance(TELL_RETRY_MS.cap);
    await settle(teller);
    expect(t.host.calls.filter((c) => c === 'engine.sheetOwed')).toHaveLength(2); // the refused one, and the one taken
    teller.stop();
  });

  it('no host call: with the host not welcomed, no table is dispatched and want is not called for it', async () => {
    const t = harness();
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]), { holder: { kind: 'self' } });
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toEqual([]);
    teller.stop();
  });

  it('a host without the capability is told no table', async () => {
    const t = harness();
    t.host.welcome = { capabilities: [] };
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]), { holder: { kind: 'self' } });
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toEqual([]);
    teller.stop();
  });
});

describe('the start', () => {
  it('A12: a session a terminal ran last makes no host call; one MAWS ran last goes want, the capability, the table, the acquisition, in that order', async () => {
    const t = harness();
    t.host.wakesTo = { capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] }; // parked: `want` wakes it
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]), { writer: 'cli' });
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toEqual([]);
    expect(t.host.welcomes).toBe(0);
    t.sheet(S2, B, model(S2, [answer('k-main-0002')]));
    t.changeRecord(S2);
    await settle(teller);
    expect(t.host.calls.slice(0, 3)).toEqual(['want', 'engine.sheetOwed', 'acquire']);
    expect(t.acquired).toEqual([{ appSessionId: B, reason: 'resume', options: { requireEmptyMessage: true } }]);
    expect(t.host.table).toContainEqual({ appSessionId: B, main: ['k-main-0002'], rest: [] });
    teller.stop();
  });

  it('no host call for a record merely read, a session a terminal ran last, one with no transcript, one never launched by MAWS and an archived one', async () => {
    const t = harness();
    const C = 'app-sheet-c' as AppSessionId;
    const D = 'app-sheet-d' as AppSessionId;
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]), { writer: 'cli' });
    t.sheet(S2, B, model(S2, [answer('k-main-0002')]));
    t.transcripts.delete(B);
    t.sheet('5eed0000-0000-4000-8000-000000000203', C, model('5eed0000-0000-4000-8000-000000000203', [answer('k-main-0003')]), { archived: true });
    t.sheet('5eed0000-0000-4000-8000-000000000204', D, model('5eed0000-0000-4000-8000-000000000204', [answer('k-main-0004')]), { launched: false });
    t.sheet('5eed0000-0000-4000-8000-000000000205', 'app-sheet-e' as AppSessionId, model('5eed0000-0000-4000-8000-000000000205', [])); // read, nothing owed
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toEqual([]);
    expect(t.acquired).toEqual([]);
    teller.stop();
  });

  it('a queued answer a queued retract cancels, and a queued dismissal alone, start nothing', async () => {
    const t = harness();
    t.sheet(S1, A, model(S1, [], [{ key: 'k-cancel-0001', kind: 'answer', cancelled: true }, { key: 'k-retract-001', kind: 'retract', target: 'k-cancel-0001' }]));
    t.sheet(S2, B, model(S2, [dismiss('k-dismiss-01')], [{ key: 'k-qdismiss-01', kind: 'dismiss' }]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toEqual([]);
    teller.stop();
  });

  it('A.d: the only answer is retracted while `want` waits: the table told is the one after the retract, and nothing is acquired (fix wave 1, finding 5)', async () => {
    const t = harness();
    t.sheet(S1, A, model(S1, [], [{ key: 'k-queued-0001', kind: 'answer' }]));
    let wake!: () => void;
    const woken = new Promise<void>((resolve) => (wake = resolve));
    const want = t.deps.host.want;
    t.deps.host.want = async (reason) => {
      await woken;
      return want(reason);
    };
    const teller = startSheetTeller(t.deps);
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    t.models.set(S1, model(S1, [], [{ key: 'k-queued-0001', kind: 'answer', cancelled: true }, { key: 'k-retract-001', kind: 'retract', target: 'k-queued-0001' }]));
    t.changeRecord(S1);
    wake();
    await settle(teller);
    expect(t.acquired).toEqual([]);
    expect(t.host.table).toEqual([]);
    teller.stop();
  });

  it('A.d: the only answer is retracted while the forced telling of step d is in flight: nothing is acquired (fix wave 2)', async () => {
    const t = harness();
    t.welcomeNow({ capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] });
    t.sheet(S1, A, model(S1, [], [{ key: 'k-queued-0001', kind: 'answer' }]));
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const dispatch = t.deps.host.dispatch;
    let tellings = 0;
    t.deps.host.dispatch = async (owner, name, input) => {
      tellings += 1;
      if (tellings === 2) await answered; // the start's forced telling: a host still loading holds from disk
      return dispatch(owner, name, input);
    };
    const teller = startSheetTeller(t.deps);
    for (let i = 0; i < 20 && tellings < 2; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(tellings).toBe(2);
    t.models.set(S1, model(S1, [], [{ key: 'k-queued-0001', kind: 'answer', cancelled: true }, { key: 'k-retract-001', kind: 'retract', target: 'k-queued-0001' }]));
    t.changeRecord(S1);
    answer();
    await settle(teller);
    expect(t.acquired).toEqual([]);
    expect(t.host.table).toEqual([]);
    teller.stop();
  });

  it('A.d: the only answer is retracted while the transcript is read: no `want`, no host call for the start (fix wave 2)', async () => {
    const t = harness();
    t.sheet(S1, A, model(S1, [], [{ key: 'k-queued-0001', kind: 'answer' }]));
    let read!: () => void;
    const readDone = new Promise<void>((resolve) => (read = resolve));
    let reading = false;
    const lastWriter = t.deps.lastWriter!;
    t.deps.lastWriter = async (transcript) => {
      reading = true;
      await readDone;
      return lastWriter(transcript);
    };
    const teller = startSheetTeller(t.deps);
    for (let i = 0; i < 20 && !reading; i += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(reading).toBe(true);
    t.models.set(S1, model(S1, [], [{ key: 'k-queued-0001', kind: 'answer', cancelled: true }, { key: 'k-retract-001', kind: 'retract', target: 'k-queued-0001' }]));
    t.changeRecord(S1);
    read();
    await settle(teller);
    expect(t.host.calls).toEqual([]);
    expect(t.acquired).toEqual([]);
    teller.stop();
  });

  // The branch review, finding 6: `want` and the forced telling can wait, in which a terminal may resume the session,
  // write and exit; the last writer is read again after them, so no start follows a terminal's turn
  it('a terminal writes the transcript while `want` waits: nothing is acquired', async () => {
    const t = harness();
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const want = t.deps.host.want;
    t.deps.host.want = async (reason) => {
      t.writers.set(`/tmp/maws-teller-projects/${A}.jsonl`, 'cli');
      return want(reason);
    };
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toContain('want');
    expect(t.acquired).toEqual([]);
    teller.stop();
  });

  it('a terminal writes the transcript while the forced telling of step d is in flight: nothing is acquired', async () => {
    const t = harness();
    t.welcomeNow({ capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] });
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const dispatch = t.deps.host.dispatch;
    let tellings = 0;
    t.deps.host.dispatch = async (owner, name, input) => {
      tellings += 1;
      if (tellings === 2) t.writers.set(`/tmp/maws-teller-projects/${A}.jsonl`, 'cli'); // the start's forced telling
      return dispatch(owner, name, input);
    };
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(tellings).toBeGreaterThanOrEqual(2);
    expect(t.acquired).toEqual([]);
    teller.stop();
  });

  it('A6: a pending answer whose recipient is a subagent, in a session with no process: started', async () => {
    const t = harness();
    t.sheet(S1, A, model(S1, [answer('k-agent-0001', { agentId: 'agent-1' })]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.table).toEqual([{ appSessionId: A, main: [], rest: ['k-agent-0001'] }]);
    expect(t.acquired.map((a) => a.appSessionId)).toEqual([A]);
    teller.stop();
  });

  it('A1: a message the person left waiting: refused, nothing spent and nothing sent; tried again only at the session’s next change', async () => {
    const t = harness();
    t.outcomes.push({ status: 'refused', appSessionId: A, reason: 'busy', message: PENDING_MESSAGE_REFUSAL });
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.acquired).toEqual([{ appSessionId: A, reason: 'resume', options: { requireEmptyMessage: true } }]);
    expect(t.clock.armed()).toEqual([]); // no retry
    t.sheet(S2, B, model(S2, [answer('k-main-0002')]), { holder: { kind: 'self' } }); // another session moves
    t.changeRecord(S2);
    await settle(teller);
    expect(t.acquired).toHaveLength(1);
    t.messageCleared(A); // the person took the message back to editing or discarded it: the session service says so
    await settle(teller);
    expect(t.acquired).toHaveLength(2); // not spent: the same keys start it now
    teller.stop();
  });

  // The narrow confirmation, item 3: a hold the host could not read may or may not hold the keys; the start spends
  // nothing and is tried again on the retry schedule, and starts once the hold reads as not holding them
  it('a Stop’s hold the host could not read: not started and nothing spent; tried again, it starts once the hold is read', async () => {
    const t = harness();
    t.host.unknown.add(A);
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.acquired).toEqual([]);
    expect(t.clock.armed()).toEqual([START_RETRIES_MS[0]]); // may pass: the retry schedule
    t.host.unknown.delete(A); // the file reads again: nothing held
    t.clock.advance(START_RETRIES_MS[0]);
    await settle(teller);
    expect(t.acquired.map((a) => a.appSessionId)).toEqual([A]);
    teller.stop();
  });

  it('A7: failed while still stopping, then recovery: not spent, a pass after 5 s; relay_unreachable, then recovery', async () => {
    const t = harness();
    t.outcomes.push(failed(A), { status: 'relay_unreachable', appSessionId: A, health: {} as never }, ready(A));
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.acquired).toHaveLength(1);
    expect(t.clock.armed()).toEqual([START_RETRIES_MS[0]]);
    t.changeRecord(S1); // a pass meanwhile does not jump the wait
    await settle(teller);
    expect(t.acquired).toHaveLength(1);
    t.clock.advance(START_RETRIES_MS[0]);
    await settle(teller);
    expect(t.acquired).toHaveLength(2);
    expect(t.clock.armed()).toEqual([START_RETRIES_MS[1]]);
    t.clock.advance(START_RETRIES_MS[1]);
    await settle(teller);
    expect(t.acquired).toHaveLength(3);
    expect(t.records.get(A)!.holder.kind).toBe('self'); // started
    t.clock.advance(START_RETRIES_MS[2]);
    await settle(teller);
    expect(t.acquired).toHaveLength(3);
    teller.stop();
  });

  it('after the third retry the session waits for its next change, which begins the sequence again', async () => {
    const t = harness();
    t.outcomes.push(failed(A), failed(A), failed(A), new Error('the transport closed'), ready(A));
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    for (const wait of START_RETRIES_MS) {
      t.clock.advance(wait);
      await settle(teller);
    }
    expect(t.acquired).toHaveLength(4);
    expect(t.clock.armed()).toEqual([]);
    t.changeRecord(S1);
    await settle(teller);
    expect(t.acquired).toHaveLength(5);
    teller.stop();
  });

  it('the outcomes that are final until the person acts spend the keys; a new answer beside them starts again', async () => {
    for (const outcome of [
      { status: 'needs_trust', appSessionId: A, trust: {} as never },
      { status: 'missing_directory', appSessionId: A, directory: '/tmp/maws-teller-gone' },
      { status: 'archived', appSessionId: A },
      { status: 'invalid', appSessionId: A, field: 'model', message: 'no such model' },
      { status: 'held', appSessionId: A, holder: { kind: 'terminal', pid: 4242 }, attach: {} as never },
    ] as AcquireOutcome[]) {
      const t = harness();
      t.outcomes.push(outcome, ready(A));
      t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
      const teller = startSheetTeller(t.deps);
      await settle(teller);
      t.changeRecord(S1);
      t.clock.advance(START_RETRIES_MS[2]);
      await settle(teller);
      expect(t.acquired, outcome.status).toHaveLength(1);
      t.models.set(S1, model(S1, [answer('k-main-0001'), answer('k-main-0005')]));
      t.changeRecord(S1);
      await settle(teller);
      expect(t.acquired, outcome.status).toHaveLength(2);
      teller.stop();
    }
  });

  it('a refusal for another reason, a thrown acquisition and a telling that failed in step d may pass: tried again', async () => {
    const t = harness();
    t.outcomes.push({ status: 'refused', appSessionId: A, reason: 'unknown_session', message: 'not known yet' }, new Error('the host went'), ready(A));
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    t.clock.advance(START_RETRIES_MS[0]);
    await settle(teller);
    expect(t.acquired).toHaveLength(2);
    t.host.refuse = 1; // the next telling, step d's, fails
    t.clock.advance(START_RETRIES_MS[1]);
    await settle(teller);
    expect(t.acquired).toHaveLength(2);
    t.clock.advance(START_RETRIES_MS[2]);
    await settle(teller);
    expect(t.acquired).toHaveLength(3);
    teller.stop();
  });

  it('B1b: a session the host answers held for is not started and its keys are spent; a new answer beside them starts it', async () => {
    const t = harness();
    t.host.holds.set(A, new Set(['k-main-0001', 'k-agent-0001']));
    t.sheet(S1, A, model(S1, [answer('k-main-0001'), answer('k-agent-0001', { agentId: 'agent-1' })]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toEqual(['want', 'engine.sheetOwed']);
    expect(t.acquired).toEqual([]);
    t.changeRecord(S1);
    t.changeIndex(A);
    await settle(teller);
    expect(t.host.calls.filter((c) => c === 'want')).toHaveLength(1); // spent: nothing more for those keys
    t.models.set(S1, model(S1, [answer('k-main-0001'), answer('k-agent-0001', { agentId: 'agent-1' }), answer('k-main-0006')]));
    t.changeRecord(S1);
    await settle(teller);
    expect(t.acquired.map((a) => a.appSessionId)).toEqual([A]);
    teller.stop();
  });

  it('a parked host of a build without the capability is woken once, nothing is launched, and a second answer does not wake it again', async () => {
    const t = harness();
    t.host.wakesTo = { capabilities: [] };
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toEqual(['want']);
    t.leave(); // it parks again
    t.models.set(S1, model(S1, [answer('k-main-0001'), answer('k-main-0007')]));
    t.changeRecord(S1);
    await settle(teller);
    expect(t.host.calls).toEqual(['want']);
    expect(t.host.welcomes).toBe(1);
    expect(t.acquired).toEqual([]);
    teller.stop();
  });

  it('B5: the welcome already there: want resolves at once and the start goes on to step d with no second welcome', async () => {
    const t = harness();
    t.host.welcome = { capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] }; // a host running for another session
    t.sheet(S2, B, model(S2, [answer('k-main-0002')]), { holder: { kind: 'self' } });
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    const welcomes = t.host.welcomes;
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    t.changeRecord(S1);
    await settle(teller);
    expect(t.host.welcomes).toBe(welcomes);
    expect(t.host.calls).toEqual(['engine.sheetOwed', 'engine.sheetOwed', 'want', 'engine.sheetOwed', 'acquire']);
    teller.stop();
  });

  it('no engine host comes: the start may pass and is tried again', async () => {
    const t = harness();
    t.host.wakesTo = null;
    t.sheet(S1, A, model(S1, [answer('k-main-0001')]));
    const teller = startSheetTeller(t.deps);
    await settle(teller);
    expect(t.host.calls).toEqual(['want']);
    expect(t.clock.armed()).toEqual([START_RETRIES_MS[0]]);
    t.host.wakesTo = { capabilities: [ENGINE_QUESTION_SHEET_CAPABILITY] };
    t.clock.advance(START_RETRIES_MS[0]);
    await settle(teller);
    expect(t.acquired.map((a) => a.appSessionId)).toEqual([A]);
    teller.stop();
  });
});
