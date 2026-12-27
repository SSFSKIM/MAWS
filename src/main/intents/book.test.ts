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

function lab(answers: Partial<Record<CommandName, (input: Record<string, unknown>) => CommandResult<CommandName> | Promise<CommandResult<CommandName>>>>, options: { context?: null; disk?: KeptIntent[]; claims?: boolean } = {}) {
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
    context: () => (options.context === null ? null : { launchId: 'L', engineSessionId: 'eng-1' }),
    conversation: () => null,
    onTerminals: (listener) => (terminals.add(listener), () => void terminals.delete(listener)),
    claims: () => options.claims ?? true,
    main: endableClientRef('main'),
    now: () => Date.now(),
  };
  const said = new Map<string, Intent>();
  const book = new IntentBook({
    store: { load: async () => JSON.parse(disk) as KeptIntent[], save: async (now) => void (disk = JSON.stringify(now())) },
    way: (to) => localWay(deps, ledgers, to),
    changed: (intent) => void said.set(intent.id, intent),
    gone: (id) => void said.delete(id),
    now: () => Date.now(),
    log: () => {},
  });
  const ledgers = new LedgerNames(deps);
  ledgers.of('engine-host');
  ledgers.of('machine');
  const begin = () => book.begin({ id: ID, to: APP, pressedAt: Date.now(), conversation: null, draft: null, stored: false, text: 'hello', doc: null }, page);
  return {
    book, asked, inputs, page, begin,
    kept: () => JSON.parse(disk) as KeptIntent[],
    stands: () => said.get(ID)?.why ?? said.get(ID)?.stands,
    said: () => said.get(ID),
    terminal: () => [...terminals].forEach((listener) => listener()),
    async send(name: 'session.send' | 'laneA.send' = 'session.send', ms = 0) {
      await vi.advanceTimersByTimeAsync(0);
      begin();
      const result = book.send(ID, name, name === 'session.send' ? { appSessionId: APP, content: 'hello' } : { appSessionId: APP, text: 'hello' }, page);
      await vi.advanceTimersByTimeAsync(ms);
      return { result };
    },
  };
}

describe('a message to a session MAWS runs on this Mac', () => {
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

  it('is claimed again when the session’s launch had moved on, at most three times', async () => {
    let refusals = 2;
    const l = lab({ 'host.op': () => (refusals-- > 0 ? ok({ state: 'refused', reason: 'context' }) : ok({ state: 'done', result: { ok: true, value: SENT } })) });
    await l.send('session.send', 500);
    expect(l.asked).toEqual(['host.op', 'host.op', 'host.op']);
    expect(new Set(l.inputs.map((input) => input.opId)).size).toBe(3);
    expect(l.stands()).toBe('landed');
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
    const left = { id: ID, kind: 'message' as const, to: APP, machine: null, pressedAt: Date.now(), stands: 'out' as const, conversation: null, named: null, draft: 'v1', doubt: false, why: null, messageUuid: null, queueId: null, request: null };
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

  it('can’t be said once the daemon that knew has gone', async () => {
    const l = lab({ 'machine.op': claimed({ key: KEY, state: 'queued' }), 'laneA.fate': () => ok(null) });
    await l.send('laneA.send');
    expect(l.stands()).toBe('MAWS can’t say whether this arrived');
  });

  it('whose files went first can no longer be taken back, and offers what is left when its text doesn’t follow', async () => {
    const l = lab({ 'machine.op': claimed({ key: null, state: 'refused', reason: 'the terminal closed', code: 'no-bridge' }) });
    l.begin();
    expect(await l.book.depart(ID)).toBe(true);
    expect(l.kept()).toMatchObject([{ stands: 'out', attempt: { plain: true } }]);
    expect(l.book.cancel(ID)).toBe(false);
    void l.book.send(ID, 'laneA.send', { text: 'hello' }, l.page);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.stands()).toBe('Not sent: the terminal closed');
    l.book.end(ID, { why: 'Not sent: the files went, the text didn’t', text: 'hello', doc: { only: 'text' } });
    expect(l.said()).toMatchObject({ stands: 'not-sent', why: 'Not sent: the files went, the text didn’t', doc: { only: 'text' } });
  });
});

describe('a press its window ends', () => {
  it('before anything was handed over: taken back without a word, or said; with the window gone, not sent', async () => {
    const quiet = lab({});
    quiet.begin();
    quiet.book.end(ID, { why: null });
    expect(quiet.said()).toBeUndefined();
    const loud = lab({});
    loud.begin();
    loud.book.end(ID, { why: 'Not sent: the file is too large' });
    expect(loud.stands()).toBe('Not sent: the file is too large');
    expect(loud.book.close(ID)).toBe(true);
    expect(loud.book.close(ID)).toBe(false); // Edit won it: a second taker is told
    const gone = lab({});
    gone.begin();
    gone.page.end();
    expect(gone.stands()).toBe('Not sent: the window closed first');
    expect(gone.kept()).toEqual([]);
  });
});

describe('the file', () => {
  beforeEach(() => void vi.useRealTimers());
  const dir = () => mkdtempSync(join(tmpdir(), 'maws-intents-'));
  const one: KeptIntent = { id: ID, kind: 'message', to: APP, machine: null, pressedAt: 1, stands: 'unknown', conversation: null, named: null, draft: null, doubt: false, why: 'x', messageUuid: null, queueId: null, request: null, attempt: null };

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

  it('is set aside when it doesn’t read, and one record that doesn’t is let go alone', async () => {
    const root = dir();
    const path = join(root, 'intents.json');
    writeFileSync(path, JSON.stringify({ version: 1, intents: [{ id: 'old' }, one] }));
    expect(await intentStore(path, () => {}).load()).toEqual([one]);
    writeFileSync(path, '{"version":1,"int');
    expect(await intentStore(path, () => {}).load()).toEqual([]);
    expect(readFileSync(`${path}.unread`, 'utf8')).toContain('"int');
    rmSync(root, { recursive: true });
  });
});
