// RW6: this Mac's own sessions under the book: the claims made here, what each answer of a ledger means, a terminal's
// delivery followed to its end, and the file's own rules.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { IntentBook } from './book';
import { intentStore, type KeptIntent } from './store';
import { LedgerNames, localWay, type LocalWayDeps } from './ways';

const APP = 'app-1';
const ID = '00000000-0000-4000-8000-000000000001';
const SENT = { messageUuid: '11111111-1111-4111-8111-111111111111', disposition: 'sent', queueId: 'q' };
const ok = (value: unknown) => ({ ok: true, value }) as CommandResult<CommandName>;
const fail = (code: string, issues?: unknown) => ({ ok: false, error: { code, message: `${code} here`, ...(issues !== undefined && { issues }) } }) as CommandResult<CommandName>;

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-27T14:05:00.000Z') }));
afterEach(() => void vi.useRealTimers());

function lab(answers: Partial<Record<CommandName, (input: Record<string, unknown>) => CommandResult<CommandName> | Promise<CommandResult<CommandName>>>>, options: { context?: null | (() => { launchId: string; engineSessionId: string } | null); conversation?: () => string | null; saved?: () => Promise<void>; pinned?: () => boolean; disk?: KeptIntent[]; claims?: boolean } = {}) {
  const asked: CommandName[] = [];
  const inputs: Record<string, unknown>[] = [];
  let disk = JSON.stringify(options.disk ?? []);
  const terminals = new Set<() => void>();
  const page = endableClientRef('page');
  const deps: LocalWayDeps = {
    invoke: (async (name: CommandName, input: Record<string, unknown>) => {
      if ((name === 'host.opQuery' || name === 'machine.opQuery') && input.tombstoneIfAbsent === false) return ok({ state: 'not-received', ledgerName: 'L1' });
      asked.push(name);
      inputs.push(input);
      return answers[name]?.(input) ?? fail('unknown_command');
    }) as LocalWayDeps['invoke'],
    context: () => (options.context === null ? null : (options.context?.() ?? { launchId: 'L', engineSessionId: 'eng-1' })),
    conversation: options.conversation ?? (() => null),
    onTerminals: (listener) => (terminals.add(listener), () => void terminals.delete(listener)),
    claims: () => options.claims ?? true,
    main: endableClientRef('main'),
    now: () => Date.now(),
  };
  const said = new Map<string, Intent>();
  const book = new IntentBook({
    store: { load: async () => JSON.parse(disk) as KeptIntent[], save: async (now) => (await options.saved?.(), void (disk = JSON.stringify(now()))), waits: () => false },
    way: (to) => localWay(deps, ledgers, to),
    pinned: () => options.pinned?.() ?? false,
    changed: (intent) => void said.set(intent.id, intent),
    gone: (id) => void said.delete(id),
    now: () => Date.now(),
    log: () => {},
  });
  const ledgers = new LedgerNames(deps);
  ledgers.of('engine-host');
  ledgers.of('machine');
  const begin = (draft: string | null = null, conversation: string | null = null) => book.begin({ id: ID, to: APP, pressedAt: Date.now(), conversation, draft, stored: draft !== null, after: false, files: false, text: 'hello', doc: null }, page);
  return {
    book, asked, inputs, page, begin, ledgers,
    kept: () => JSON.parse(disk) as KeptIntent[],
    stands: () => said.get(ID)?.why ?? said.get(ID)?.stands,
    said: () => said.get(ID),
    terminal: () => [...terminals].forEach((listener) => listener()),
    async send(name: 'session.send' | 'laneA.send' = 'session.send', ms = 0) {
      await vi.advanceTimersByTimeAsync(0);
      begin();
      const result = book.send(ID, 1, name, name === 'session.send' ? { appSessionId: APP, content: 'hello' } : { appSessionId: APP, text: 'hello' }, page);
      await vi.advanceTimersByTimeAsync(ms);
      return { result };
    },
  };
}

describe('a message to a session MAWS runs on this Mac', () => {
  // RW9 F6: a start of a next run would else take one that is gone for one that never left, and give its words back
  it('that a chat’s start goes by stays once it has landed and is seen, on the disk too, until the start is over', async () => {
    let pinned = true;
    const l = lab({ 'host.op': () => ok({ state: 'done', result: { ok: true, value: SENT } }) }, { pinned: () => pinned });
    await (await l.send()).result;
    l.book.seen(ID);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(l.stands()).toBe('landed');
    expect(l.kept()).toEqual([expect.objectContaining({ id: ID, stands: 'landed' })]);
    pinned = false;
    l.book.unpinned(ID);
    await vi.advanceTimersByTimeAsync(1_000);
    expect([l.said(), l.kept()]).toEqual([undefined, []]);
  });

  it('goes as an operation its host claims, written down first', async () => {
    let written: KeptIntent[] = [];
    const l = lab({ 'host.op': () => ((written = l.kept()), ok({ state: 'done', result: { ok: true, value: SENT } })) });
    const { result } = await l.send();
    expect(await result).toEqual(ok(SENT));
    expect(l.asked).toEqual(['host.op']);
    expect(written).toMatchObject([{ id: ID, stands: 'out', attempt: { opId: l.inputs[0]!.opId, executor: 'engine-host', ledger: 'L1' } }]);
    expect(l.said()).toMatchObject({ stands: 'landed', messageUuid: SENT.messageUuid });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.kept()).toEqual([]); // no draft to clear
  });

  it('has no engine id yet, or its ledger can’t take it: goes as before, and a lost answer then is never "not sent"', async () => {
    const gone = () => fail('internal', { unknown: 'host-gone' });
    const early = lab({ 'session.send': gone }, { context: null });
    await early.send();
    expect(early.asked).toEqual(['session.send']);
    expect(early.stands()).toBe('MAWS can’t say whether this arrived');
    let written: KeptIntent[] = [];
    const closed = lab({ 'host.op': () => ok({ state: 'refused', reason: 'unavailable' }), 'session.send': () => ((written = closed.kept()), ok(SENT)) });
    await closed.send();
    expect(closed.asked).toEqual(['host.op', 'session.send']);
    expect(written).toMatchObject([{ attempt: { plain: true } }]); // a crash here reads as "can't say", not as the refused claim's "never came"
    expect(closed.stands()).toBe('landed');
  });

  it('is claimed again when the session’s launch had moved on, and never goes without a claim after that', async () => {
    let refusals = 2;
    const l = lab({ 'host.op': () => (refusals-- > 0 ? ok({ state: 'refused', reason: 'context' }) : ok({ state: 'done', result: { ok: true, value: SENT } })) });
    await l.send('session.send', 1_000);
    expect(l.asked).toEqual(['host.op', 'host.op', 'host.op']);
    expect(new Set(l.inputs.map((input) => input.opId)).size).toBe(3);
    expect(l.stands()).toBe('landed');
    const never = lab({ 'host.op': () => ok({ state: 'refused', reason: 'context' }), 'session.send': () => ok(SENT) });
    await never.send('session.send', 10_000);
    expect(never.asked).not.toContain('session.send');
    expect(never.stands()).toBe('Not sent: the session was restarting');
    let now: { launchId: string; engineSessionId: string } | null = { launchId: 'L', engineSessionId: 'eng-1' };
    const cleared = lab({ 'host.op': () => ((now = { launchId: 'M', engineSessionId: 'eng-2' }), ok({ state: 'refused', reason: 'context' })) }, { context: () => now });
    await cleared.send('session.send', 10_000);
    expect(cleared.asked).toEqual(['host.op']);
    expect(cleared.stands()).toBe('Not sent: the conversation was cleared');
  });

  it('doesn’t go when the conversation is cleared, or it is taken back, while it is written down', async () => {
    let conversation = 'eng-1';
    const l = lab({ 'session.send': () => ok(SENT) }, { context: null, conversation: () => conversation, saved: async () => void (conversation = 'eng-2') });
    l.begin(null, 'eng-1');
    void l.book.send(ID, 1, 'session.send', { content: 'hello' }, l.page);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.asked).toEqual([]);
    expect(l.stands()).toBe('Not sent: the conversation was cleared');
  });

  it('can’t be said when its host ran it and could not write down what came of it', async () => {
    const l = lab({ 'host.op': () => ok({ state: 'done', result: { ok: true, value: SENT }, ledger: 'disk full' }) });
    await l.send();
    expect(l.stands()).toBe('MAWS can’t say whether this arrived');
  });

  it.each([
    ['ran', { state: 'done', outcome: { ok: true, value: SENT } }, 'landed'],
    ['never came', { state: 'not-received', ledgerName: 'L1' }, 'Not sent: the session’s host doesn’t answer'],
    ['never came to a ledger begun since', { state: 'not-received', ledgerName: 'L2' }, 'MAWS can’t say whether this arrived'],
    ['was cut short as its host went', { state: 'expired' }, 'MAWS can’t say whether this arrived'],
  ])('whose answer was lost is asked about: it %s', async (_what, answer, end) => {
    const l = lab({ 'host.op': () => fail('timeout'), 'host.opQuery': () => ok(answer) });
    await l.send('session.send', 100);
    expect(l.asked).toEqual(['host.op', 'host.opQuery']);
    expect(l.stands()).toBe(end);
  });

  it('is asked about by the next run of the app', async () => {
    const attempt = { opId: 'A'.repeat(22), opCreated: new Date().toISOString(), executor: 'engine-host' as const, ledger: 'L1', name: 'session.send' };
    const left = { id: ID, kind: 'message' as const, to: APP, machine: null, pressedAt: Date.now(), stands: 'out' as const, conversation: null, named: null, draft: 'v1', doubt: false, hidden: false, after: false, less: false, why: null, messageUuid: null, queueId: null, request: null, appearance: null, lane: null };
    const l = lab({ 'host.opQuery': () => ok({ state: 'done', outcome: { ok: true, value: SENT } }) }, { disk: [{ ...left, attempt }] });
    await l.book.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.said()).toMatchObject({ stands: 'landed', draft: 'v1' });
    expect(l.kept()).toMatchObject([{ stands: 'landed', draft: 'v1' }]); // until the draft's clear is answered
    l.book.words(ID, { draft: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.kept()).toEqual([]);
    const plain = lab({}, { disk: [{ ...left, attempt: { plain: true, name: 'session.send' } }] });
    await plain.book.start();
    expect(plain.stands()).toBe('MAWS can’t say whether this arrived');
  });

  it('is not forgotten because another one’s end was written first as the app started', async () => {
    const one = { kind: 'message' as const, to: APP, machine: null, pressedAt: 1, conversation: null, named: null, draft: null, doubt: false, hidden: false, after: false, less: false, why: 'x', messageUuid: null, queueId: null, request: null, appearance: null, lane: null };
    const l = lab({}, { disk: [{ ...one, id: ID, stands: 'out', attempt: { plain: true, name: 'session.send' } }, { ...one, id: ID.replace(/1$/, '2'), stands: 'unknown', attempt: null }] });
    await l.book.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.kept()).toHaveLength(2);
  });
});

describe('a message to a terminal on this Mac', () => {
  const KEY = { writer: 'maws/m', seq: 4 };
  const claimed = (value: unknown) => () => ok({ state: 'done', result: { ok: true, value } });

  it('is the terminal’s until its delivery ends, through a move to another session', async () => {
    const at = '2026-12-27T14:05:00Z';
    let fate: unknown = { key: KEY, at, state: 'submitted' };
    const l = lab({ 'machine.op': claimed({ key: KEY, state: 'submitted' }), 'laneA.fate': () => ok(fate) });
    await l.send('laneA.send');
    expect(l.stands()).toBe('taken');
    expect(l.kept()).toMatchObject([{ stands: 'taken', attempt: { key: KEY } }]);
    fate = { key: KEY, at, state: 'submitted', hold: 'panel' };
    l.terminal();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.said()).toMatchObject({ stands: 'taken', hold: 'panel' });
    fate = { key: { ...KEY, seq: 9 }, at, state: 'entered', uuid: 'row-1' };
    l.terminal();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.said()).toMatchObject({ stands: 'landed', messageUuid: 'row-1' });
  });

  it('goes with the conversation it was pressed in, which its driver holds it to', async () => {
    const l = lab({ 'machine.op': claimed({ key: null, state: 'refused', reason: 'the conversation was cleared', code: 'cleared' }) });
    l.begin(null, 'eng-1');
    void l.book.send(ID, 1, 'laneA.send', { text: 'hello' }, l.page);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.inputs[0]!.input).toMatchObject({ conversation: 'eng-1' });
    expect(l.stands()).toBe('Not sent: the conversation was cleared');
  });

  it.each([
    ['under a claim', { 'machine.op': claimed({ key: KEY, state: 'unconfirmed' }) }],
    ['without one, its ledger closed', { 'machine.op': () => ok({ state: 'refused', reason: 'unavailable' }), 'laneA.send': () => ok({ key: KEY, state: 'unconfirmed' }) }],
  ])('whose post went unanswered can’t be said, until the terminal names its end, in a later run too (%s)', async (_what, answers) => {
    const at = '2026-12-27T14:05:00Z';
    let fate: unknown = { key: KEY, at, state: 'unconfirmed' };
    const asks = { ...answers, 'laneA.fate': () => ok(fate) };
    const l = lab(asks);
    await l.send('laneA.send');
    expect(l.said()).toMatchObject({ stands: 'unknown' });
    const next = lab(asks, { disk: l.kept() });
    await next.book.start();
    fate = { key: KEY, at, state: 'entered', uuid: 'row-1' };
    for (const run of [l, next]) {
      run.terminal();
      await vi.advanceTimersByTimeAsync(0);
      expect(run.said()).toMatchObject({ stands: 'landed', messageUuid: 'row-1' });
    }
  });

  it('dismissed while nobody can say is still heard of, until its end or until nobody is left who knows it', async () => {
    for (const end of [{ key: KEY, at: '', state: 'entered', uuid: 'row-1' }, null]) {
      let fate: unknown = { key: KEY, at: '', state: 'unconfirmed' };
      const l = lab({ 'machine.op': claimed({ key: KEY, state: 'unconfirmed' }), 'laneA.fate': () => ok(fate) });
      await l.send('laneA.send');
      expect(await l.book.close(ID, 1, 'dismiss', l.page)).toBe(true);
      expect(l.said()).toMatchObject({ stands: 'unknown', hidden: true });
      fate = end;
      l.terminal();
      await vi.advanceTimersByTimeAsync(0);
      expect(l.said()).toBeUndefined();
      expect(l.kept()).toEqual([]);
    }
  });

  it('has words a quit would lose until it is in the conversation: the terminal may still refuse it', async () => {
    const l = lab({ 'machine.op': claimed({ key: KEY, state: 'submitted' }), 'laneA.fate': () => ok({ key: KEY, at: '', state: 'submitted' }) });
    await l.send('laneA.send');
    expect(l.book.lost().messages).toBe(1);
    l.book.words(ID, { draft: 'v1', stored: true });
    expect(l.book.lost().messages).toBe(0);
  });

  it('can’t be said once the daemon that knew has gone', async () => {
    const l = lab({ 'machine.op': claimed({ key: KEY, state: 'queued' }), 'laneA.fate': () => ok(null) });
    await l.send('laneA.send');
    expect(l.stands()).toBe('MAWS can’t say whether this arrived');
  });

  it('whose files went first can no longer be taken back, and offers what is left when its text doesn’t follow', async () => {
    const l = lab({ 'machine.op': claimed({ key: null, state: 'refused', reason: 'the terminal closed', code: 'no-bridge' }) });
    l.begin();
    expect(await l.book.depart(ID, 1, l.page)).toBe(true);
    expect(l.kept()).toMatchObject([{ stands: 'out', attempt: { plain: true } }]);
    expect(await l.book.cancel(ID, 1)).toBe(false);
    void l.book.send(ID, 1, 'laneA.send', { text: 'hello' }, l.page);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.stands()).toBe('Not sent: the terminal closed');
    l.book.words(ID, { text: 'hello', doc: { only: 'text' }, less: true });
    l.book.end(ID, 1, { is: 'not-sent', why: 'Not sent: the files went, the text didn’t' }, l.page);
    expect(l.said()).toMatchObject({ stands: 'not-sent', why: 'Not sent: the files went, the text didn’t', doc: { only: 'text' } });
  });
});

describe('a press its window ends', () => {
  it('before anything was handed over: taken back without a word, or said; with the window gone, not sent', async () => {
    const quiet = lab({});
    quiet.begin();
    quiet.book.end(ID, 1, { is: 'back' }, quiet.page);
    expect(quiet.said()).toBeUndefined();
    const loud = lab({});
    loud.begin();
    loud.book.end(ID, 1, { is: 'not-sent', why: 'Not sent: the file is too large' }, loud.page);
    expect(loud.stands()).toBe('Not sent: the file is too large');
    expect(await loud.book.close(ID, 1, 'edit', loud.page)).toBe(true);
    expect(await loud.book.close(ID, 1, 'edit', loud.page)).toBe(false); // Edit won it: a second taker is told
    const gone = lab({});
    gone.begin();
    gone.page.end();
    expect(gone.stands()).toBe('Not sent: the window closed first');
    expect(gone.kept()).toEqual([]);
  });
});

describe('a press', () => {
  it('is handed over once: a second hand-over, and a late run of an earlier press, send nothing', async () => {
    let answer!: (result: CommandResult<CommandName>) => void;
    const l = lab({ 'host.op': () => new Promise((done) => (answer = done)) });
    l.begin();
    const go = (press: number) => l.book.send(ID, press, 'session.send', { content: 'hello' }, l.page);
    void go(1);
    expect(await go(1)).toMatchObject({ ok: false });
    await vi.advanceTimersByTimeAsync(0);
    answer(ok({ state: 'done', result: fail('internal') }));
    await vi.advanceTimersByTimeAsync(0);
    expect(l.said()).toMatchObject({ stands: 'not-sent', press: 1 });
    expect(l.book.again(ID, 1, Date.now(), null, l.page)).toEqual({ won: true, press: 2 });
    expect(await l.book.cancel(ID, 1)).toBe(false); // from another window, whose line still shows the first
    expect(await go(1)).toMatchObject({ ok: false });
    l.book.end(ID, 1, { is: 'back' }, l.page);
    expect(l.said()).toMatchObject({ stands: 'ready' });
    void go(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.asked).toEqual(['host.op', 'host.op']);
  });

  it('that can’t be written down leaves an earlier one of the same words as unsure as it was', async () => {
    let fails = false;
    const l = lab({ 'host.op': () => fail('timeout'), 'host.opQuery': () => ok({ state: 'expired' }) }, { saved: async () => { if (fails) throw new Error('disk full'); } });
    await l.send('session.send', 100);
    fails = true;
    l.book.again(ID, 1, Date.now(), null, l.page);
    void l.book.send(ID, 2, 'session.send', { content: 'hello' }, l.page);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.stands()).toBe('MAWS can’t say whether this arrived');
  });
});

describe('Dismiss', () => {
  it('hides a message at once, and keeps its draft from being shown or sent until that draft is gone', async () => {
    const l = lab({ 'host.op': () => fail('timeout'), 'host.opQuery': () => ok({ state: 'expired' }) });
    await vi.advanceTimersByTimeAsync(0);
    l.begin('v1');
    void l.book.send(ID, 1, 'session.send', { content: 'hello' }, l.page);
    await vi.advanceTimersByTimeAsync(100);
    expect(await l.book.close(ID, 1, 'dismiss', l.page)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.said()).toMatchObject({ hidden: true, draft: 'v1' });
    const next = lab({}, { disk: l.kept() });
    await next.book.start();
    next.book.words(ID, { of: 'v0', draft: null }); // said of another version
    expect(next.said()).toMatchObject({ hidden: true, draft: 'v1' });
    next.book.words(ID, { of: 'v1', draft: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(next.said()).toBeUndefined();
    expect(next.kept()).toEqual([]);
  });
});

describe('the file', () => {
  beforeEach(() => void vi.useRealTimers());
  const dir = () => mkdtempSync(join(tmpdir(), 'maws-intents-'));
  const one: KeptIntent = { id: ID, kind: 'message', to: APP, machine: null, pressedAt: 1, stands: 'unknown', conversation: null, named: null, draft: null, doubt: false, hidden: false, after: false, less: false, why: 'x', messageUuid: null, queueId: null, request: null, appearance: null, lane: null, attempt: null };

  it('says a write is done only once what was asked for is in it', async () => {
    const root = dir();
    const path = join(root, 'intents', 'intents.json');
    const store = intentStore(path, () => {});
    let now: KeptIntent[] = [];
    void store.save(() => now, false);
    now = [one];
    await store.save(() => now, true);
    expect((JSON.parse(readFileSync(path, 'utf8')) as { intents: unknown }).intents).toEqual([one]);
    expect(await intentStore(path, () => {}).load()).toEqual([one]);
    rmSync(root, { recursive: true });
  });

  it('tells a version that knows no waiting message what may have left, and nothing of one that waits', async () => {
    const root = dir();
    const path = join(root, 'intents.json');
    const wait = { until: 9, lane: 'B' as const, mark: 'm', binding: 'b', point: { name: 'n', mark: 'r' }, back: false };
    const waits: KeptIntent = { ...one, id: '00000000-0000-4000-8000-000000000008', stands: 'waits', wait };
    const out: KeptIntent = { ...one, id: '00000000-0000-4000-8000-000000000009', stands: 'out', wait };
    await intentStore(path, () => {}).save(() => [one, waits, out], true);
    const { wait: _wait, ...plain } = out;
    void _wait;
    expect((JSON.parse(readFileSync(path, 'utf8')) as { intents: unknown }).intents).toEqual([one, plain]);
    const next = intentStore(path, () => {});
    expect(await next.load()).toEqual([one, out, waits]);
    expect([one, out, waits].map(({ id }) => next.waits(id))).toEqual([false, true, true]);
    await next.save(() => [one, out, { ...waits, stands: 'not-sent' }], true);
    expect([out, waits].map(({ id }) => next.waits(id))).toEqual([true, false]);
    expect((JSON.parse(readFileSync(path, 'utf8')) as { intents: unknown }).intents).toEqual([one, plain]);
    rmSync(root, { recursive: true });
  });

  it('carries how far it was told of the org’s machines, from the next write on', async () => {
    const root = dir();
    const path = join(root, 'intents.json');
    const mark = { version: 4, hash: 'h', certified: {} };
    const store = intentStore(path, () => {});
    await store.load();
    store.mark = mark;
    await store.save(() => [one], true);
    const next = intentStore(path, () => {});
    expect([await next.load(), next.mark]).toEqual([[one], mark]);
    rmSync(root, { recursive: true });
  });

  it('is set aside when it doesn’t read, and one record that doesn’t is let go alone', async () => {
    const root = dir();
    const path = join(root, 'intents.json');
    writeFileSync(path, JSON.stringify({ version: 1, intents: [{ id: 'old' }, one] }));
    const whole = intentStore(path, () => {});
    expect([await whole.load(), whole.partial]).toEqual([[one], false]);
    writeFileSync(path, JSON.stringify({ version: 1, intents: [one], waiting: [{ id: 'a wait of another shape' }] }));
    const other = intentStore(path, () => {});
    expect([await other.load(), other.partial], 'whose words are still in the store').toEqual([[one], true]);
    writeFileSync(path, '{"version":1,"int');
    const none = intentStore(path, () => {});
    expect([await none.load(), none.partial]).toEqual([[], true]);
    expect(readFileSync(`${path}.unread`, 'utf8')).toContain('"int');
    const after = intentStore(path, () => {}); // that run ended before it wrote another
    expect([await after.load(), after.partial]).toEqual([[], true]);
    rmSync(root, { recursive: true });
  });
});
