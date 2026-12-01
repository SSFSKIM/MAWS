// The phone's SheetHost (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q6,
// V7, V23; M5's Proves): the digest of each of M1's three vectors is M1's literal, so the page and the machine side
// agree; a Send's entry, its act and its bound with it, exists before the act's bytes leave; a Send held to be sent again
// leaves with the bound it was first sent with, the question rewritten since; each row of §Q6's outcome table, every
// message the reason alone; the query's loop ends at its bound; a reload's Send is settled by its query; a body is the
// sealed call's, and anything else is gone; and an endpoint that did not list the phone's sheet is asked nothing.
import type { Action, ChannelMessage, DeviceIdentity, WebAuthnAssertion } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { questionDigest } from '@shared/sheet/bind';
import type { SheetLine, SheetModel, SheetQuestion } from '@shared/sheet/model';
import { BIND_VECTORS } from '../../../../test/support/sheet-bind-vectors';
import { startSend } from '../../../../src/renderer/src/sheet/memory';
import { FakeChannel } from '../../test/channel';
import { MemoryStorage } from '../../test/storage';
import type { Assert } from './cards-passkey';
import { CardsPasskeyError } from './cards-passkey';
import { deskSheetHost, newDeskKey, SHEET_CARDS, type DeskSheetDeps } from './sheet-host';
import { knownSent, markSend, readSend, updateMemory, type SheetScope } from './sheet-memory';

const SESSION = '5eed0000-0000-4000-8000-0000000000c6';
const scope: SheetScope = { member: 'm1', device: 'dev-1', machine: 'ref-1', session: SESSION };
const AT = '2026-11-30T10:00:00.000Z';
const identity = { org: 'org-1', member: 'm1', device: 'dev-1', clientClass: 'web-cards' } as unknown as DeviceIdentity;
const q1: SheetQuestion = { ...BIND_VECTORS[0]!.question };
const modelOf = (open: SheetQuestion[]): SheetModel => ({ v: 1, session: SESSION, seq: 1, open, hidden: [], sent: [], pending: [], closed: {} });
const answer = (key: string, revision = 1): SheetLine => ({ v: 1, key, kind: 'answer', id: 'q1', revision, picks: ['Yes'], by: 'desk' });
const TIMING = { ackMs: 60, doneMs: 150, queryMs: 400, queryEveryMs: 20, bodyMs: 100 };

type Answer = (message: ChannelMessage, channel: FakeChannel) => void;

/** A channel whose endpoint listed the phone's sheet (or not), answering what the page sends with `answer`. */
function channelOf(respond: Answer = () => {}, capabilities = [SHEET_CARDS]): FakeChannel {
  const channel = new FakeChannel('ref-1');
  Object.assign(channel, { peer: { ...channel.peer, capabilities } });
  channel.respond = (message) => respond(message, channel);
  return channel;
}

/** The host over `channel`, with the part holding `model`, a passkey that counts its gestures, and its own storage. */
function hostOf(channel: FakeChannel | null, model: SheetModel | null = modelOf([q1]), extra: Partial<DeskSheetDeps> = {}) {
  const storage = new MemoryStorage();
  const gestures: Uint8Array[] = [];
  const assert: Assert = async (challenge) => (gestures.push(challenge), { credentialId: 'c', authenticatorData: 'a', clientDataJSON: 'd', signature: 's' } as WebAuthnAssertion);
  let current = channel;
  const host = deskSheetHost({
    identity,
    machine: 'ref-1',
    channel: () => current,
    assert,
    scope: (session) => ({ ...scope, session }),
    held: () => ({ model, tooLarge: { questions: new Set(), outcomes: new Set() }, cut: 'c'.repeat(32) }),
    storage,
    timing: TIMING,
    ...extra,
  });
  return { host, storage, gestures, setChannel: (next: FakeChannel | null) => (current = next) };
}

const acted = (channel: FakeChannel) => channel.of('act').map((m) => m.action as Action);
const ack = (channel: FakeChannel, opId: string, fields: Record<string, unknown> = { state: 'accepted' }) => channel.deliver({ t: 'ack', opId, ...fields });
const done = (channel: FakeChannel, opId: string, outcome: unknown) => channel.deliver({ t: 'done', opId, outcome });
const applied = (key: string) => ({ key, state: 'applied', verdict: 'applied', kind: 'answer', at: AT, id: 'q1' });

describe('the bound', () => {
  it('is M1’s digest for each of its three vectors: the page and the machine side agree', async () => {
    for (const vector of BIND_VECTORS) expect(await questionDigest(vector.question), vector.name).toBe(vector.digest);
  });

  it('names each answer and dismissal by the question the part holds, and a retraction by nothing', async () => {
    const channel = channelOf((m, c) => m.t === 'act' && (ack(c, (m.action as Action).opId), done(c, (m.action as Action).opId, { state: 'done', result: { ok: true, results: [] } })));
    const { host } = hostOf(channel);
    await host.send(SESSION, [answer('desk-key1'), { v: 1, key: 'desk-key2', kind: 'retract', target: 'cli-00000001', by: 'desk' }]);
    const [action] = acted(channel);
    expect(action!.action).toBe('sheet.put');
    expect(action!.args).toEqual({ session: SESSION, lines: [answer('desk-key1'), { v: 1, key: 'desk-key2', kind: 'retract', target: 'cli-00000001', by: 'desk' }], bound: [{ key: 'desk-key1', id: 'q1', revision: 1, digest: BIND_VECTORS[0]!.digest }] });
    expect(action!.context).toBeUndefined();
    expect(action!.requestDigest).toBeUndefined();
    expect(action!.webauthn).toBeDefined();
  });

  it('refuses a line whose question the part does not hold whole, before anything leaves', async () => {
    const channel = channelOf();
    const { host, gestures } = hostOf(channel, modelOf([]));
    expect(await host.send(SESSION, [answer('desk-key1')])).toEqual({ ok: false, why: 'refused', message: 'This card is not shown whole on this phone.' });
    const stub = hostOf(channel, modelOf([q1]), { held: () => ({ model: modelOf([q1]), tooLarge: { questions: new Set(['q1']), outcomes: new Set() }, cut: null }) });
    expect((await stub.host.send(SESSION, [answer('desk-key1')])).ok).toBe(false);
    expect(channel.sent).toEqual([]);
    expect(gestures).toEqual([]);
  });
});

describe('a Send kept before it leaves', () => {
  it('is in storage, with the act’s operation and its bound, when the act’s bytes leave', async () => {
    let seen: ReturnType<typeof readSend> = null;
    let opId = '';
    const holder: { storage: MemoryStorage | null } = { storage: null };
    const channel = channelOf((m, c) => {
      if (m.t !== 'act') return;
      opId = (m.action as Action).opId;
      seen = readSend(scope, holder.storage);
      ack(c, opId);
      done(c, opId, { state: 'done', result: { ok: true, results: [applied('desk-key1')] } });
    });
    const { host, storage } = hostOf(channel);
    holder.storage = storage;
    updateMemory(scope, (m) => startSend(m, [answer('desk-key1')], 1, 'w-1', { drafts: m.drafts }), { storage });
    await host.send(SESSION, [answer('desk-key1')]);
    expect(seen).toMatchObject({ attempt: 'w-1', opId, bound: [{ key: 'desk-key1', id: 'q1', revision: 1, digest: BIND_VECTORS[0]!.digest }] });
  });

  it('held to be sent again (the door was busy), leaves again with the bound it was first sent with though the question was rewritten', async () => {
    const channel = channelOf((m, c) => {
      if (m.t !== 'act') return;
      const opId = (m.action as Action).opId;
      ack(c, opId);
      done(c, opId, { state: 'done', result: { ok: false, why: 'busy', message: 'The sheet is being written. Try again.' } });
    });
    const first = hostOf(channel);
    updateMemory(scope, (m) => startSend(m, [answer('desk-key1')], 1, 'w-1', { drafts: m.drafts }), { storage: first.storage });
    expect(await first.host.send(SESSION, [answer('desk-key1')])).toEqual({ ok: false, why: 'busy', message: 'The sheet is being written. Try again.' });
    expect(readSend(scope, first.storage)?.bound).not.toBeNull();
    // the page reloaded (a new host over the same storage), the question rewritten since
    const rewritten = { ...q1, question: 'Ship it today?', revision: 2 };
    const again = deskSheetHost({ identity, machine: 'ref-1', channel: () => channel, assert: async () => ({}) as WebAuthnAssertion, scope: (s) => ({ ...scope, session: s }), held: () => ({ model: modelOf([rewritten]), tooLarge: { questions: new Set(), outcomes: new Set() }, cut: null }), storage: first.storage, timing: TIMING });
    await again.send(SESSION, [answer('desk-key1')]);
    const [one, two] = acted(channel);
    expect(two!.args.bound).toEqual(one!.args.bound);
    expect(two!.opId).not.toBe(one!.opId);
  });
});

describe('what came back (§Q6’s outcome table)', () => {
  it('the passkey cancelled: refused, nothing left', async () => {
    const channel = channelOf();
    const { host } = hostOf(channel, modelOf([q1]), { assert: () => Promise.reject(new CardsPasskeyError('cancelled', 'cancelled')) });
    expect(await host.send(SESSION, [answer('desk-key1')])).toEqual({ ok: false, why: 'refused', message: 'The passkey was not confirmed.' });
    expect(channel.sent).toEqual([]);
  });

  for (const [reason, message] of [
    ['class', 'This phone may not answer this session.'],
    ['step-up', 'This Mac did not accept the passkey’s approval.'],
    ['read-only', 'This Mac is read-only.'],
    ['state-too-old', 'This phone’s copy of the org is too old for this Mac.'],
    ['malformed', 'This Mac could not read it.'],
    ['removed', 'This session is no longer yours.'],
  ] as const) {
    it(`\`ack refused\` ${reason}: refused, the reason alone`, async () => {
      const channel = channelOf((m, c) => m.t === 'act' && ack(c, (m.action as Action).opId, { state: 'refused', reason }));
      expect(await hostOf(channel).host.send(SESSION, [answer('desk-key1')])).toEqual({ ok: false, why: 'refused', message });
    });
  }

  it('`ack refused` unavailable: failed, held to be sent again', async () => {
    const channel = channelOf((m, c) => m.t === 'act' && ack(c, (m.action as Action).opId, { state: 'refused', reason: 'unavailable' }));
    expect(await hostOf(channel).host.send(SESSION, [answer('desk-key1')])).toEqual({ ok: false, why: 'failed', message: 'This Mac cannot take it now.' });
  });

  it('`done` with the door’s result: that result, an `ok`’s verdicts stored by key', async () => {
    for (const result of [
      { ok: true, results: [applied('desk-key1')] },
      { ok: false, why: 'refused', message: 'The sheet changed since this was shown. Nothing was sent.' },
      { ok: false, why: 'no-sheet', message: 'No sheet.' },
      { ok: false, why: 'busy', message: 'The sheet is being written. Try again.' },
    ]) {
      const channel = channelOf((m, c) => m.t === 'act' && (ack(c, (m.action as Action).opId), done(c, (m.action as Action).opId, { state: 'done', result })));
      const { host, storage } = hostOf(channel);
      expect(await host.send(SESSION, [answer('desk-key1')])).toEqual(result);
      if (result.ok) expect(knownSent(scope, storage)).toEqual([{ ...applied('desk-key1'), state: 'accepted' }]);
    }
  });

  it('`done` unknown, no `ack`, no `done`, or the channel closed: the query says, and needs no gesture', async () => {
    const queried = (m: ChannelMessage, c: FakeChannel) => m.t === 'query' && c.deliver({ t: 'queried', opId: m.opId, state: 'done', outcome: { state: 'done', result: { ok: true, results: [applied('desk-key1')] } } });
    const cases: Array<[string, Answer]> = [
      ['done unknown', (m, c) => (m.t === 'act' ? (ack(c, (m.action as Action).opId), done(c, (m.action as Action).opId, { state: 'unknown', reason: 'internal' })) : queried(m, c))],
      ['no ack', (m, c) => m.t !== 'act' && queried(m, c)],
      ['no done', (m, c) => (m.t === 'act' ? ack(c, (m.action as Action).opId) : queried(m, c))],
    ];
    for (const [name, respond] of cases) {
      const channel = channelOf(respond);
      const { host, gestures } = hostOf(channel);
      expect(await host.send(SESSION, [answer('desk-key1')]), name).toEqual({ ok: true, results: [applied('desk-key1')] });
      expect(gestures, name).toHaveLength(1);
      const [query] = channel.of('query');
      expect(query, name).toEqual({ t: 'query', opId: acted(channel)[0]!.opId, opCreated: acted(channel)[0]!.opCreated, executor: 'machine' });
    }
    // the channel closes under the act: the query goes on the channel that opens again
    const second = channelOf(queried);
    const swap: { to: (next: FakeChannel | null) => void } = { to: () => {} };
    const first = channelOf((m, c) => {
      if (m.t !== 'act') return;
      c.close('dropped');
      swap.to(null);
      setTimeout(() => swap.to(second), 50);
    });
    const { host, setChannel } = hostOf(first);
    swap.to = setChannel;
    expect(await host.send(SESSION, [answer('desk-key1')])).toEqual({ ok: true, results: [applied('desk-key1')] });
    expect(second.of('query')).not.toHaveLength(0);
  });

  it('the query: refused, not received, expired, in progress then done, and its bound passed', async () => {
    const queriedAs = (fields: Record<string, unknown>[]): Answer => {
      let n = 0;
      return (m, c) => {
        if (m.t !== 'query') return;
        const next = fields[Math.min(n, fields.length - 1)]!;
        n += 1;
        c.deliver({ t: 'queried', opId: m.opId, ...next });
      };
    };
    const send = async (respond: Answer) => hostOf(channelOf(respond), modelOf([q1]), { timing: { ...TIMING, ackMs: 10 } }).host.send(SESSION, [answer('desk-key1')]);
    expect(await send(queriedAs([{ state: 'refused', reason: 'class' }]))).toEqual({ ok: false, why: 'refused', message: 'This phone may not answer this session.' });
    expect(await send(queriedAs([{ state: 'not-received' }]))).toEqual({ ok: false, why: 'failed', message: 'This Mac has not said what became of it.' });
    expect(await send(queriedAs([{ state: 'expired' }]))).toEqual({ ok: false, why: 'failed', message: 'This Mac did not take it in time.' });
    expect(await send(queriedAs([{ state: 'in-progress' }, { state: 'unavailable' }, { state: 'done', outcome: { state: 'done', result: { ok: true, results: [] } } }]))).toEqual({ ok: true, results: [] });
    const started = Date.now();
    expect(await send(queriedAs([{ state: 'in-progress' }]))).toEqual({ ok: false, why: 'failed', message: 'This Mac has not said what became of it.' });
    expect(Date.now() - started).toBeLessThan(TIMING.queryMs + 500);
  });

  it('a reload’s Send in the air is settled by its act’s query', async () => {
    const channel = channelOf((m, c) => m.t === 'query' && c.deliver({ t: 'queried', opId: m.opId, state: 'done', outcome: { state: 'done', result: { ok: true, results: [applied('desk-key1')] } } }));
    const { host, storage, gestures } = hostOf(channel);
    updateMemory(scope, (m) => startSend(m, [answer('desk-key1')], 1, 'w-gone', { drafts: m.drafts }), { storage });
    expect(await host.settleStored(SESSION)).toEqual({ ok: false, why: 'failed', message: 'This Mac has not said what became of it.' }); // no act was stored: nothing to ask
    expect(channel.of('query')).toEqual([]);
    // an act stored, as `send` stores it before it leaves
    markSend(scope, [answer('desk-key1')], { opId: 'op-reload', opCreated: AT, bound: [] }, { storage });
    expect(await host.settleStored(SESSION)).toEqual({ ok: true, results: [applied('desk-key1')] });
    expect(channel.of('query')[0]).toMatchObject({ opId: 'op-reload', opCreated: AT, executor: 'machine' });
    expect(gestures).toEqual([]);
  });
});

describe('a body, and an endpoint without the phone’s sheet', () => {
  it('fetches a body by the sealed call, and draws anything else as gone', async () => {
    const answers: unknown[] = [
      { ok: true, output: { kind: 'text', text: 'export const expiry = 3600;\n' } },
      { ok: true, output: { kind: 'too-large' } },
      { ok: true, output: { kind: 'html', html: '<b>' } },
      { ok: false, error: { code: 'class' } },
    ];
    const channel = channelOf((m, c) => m.t === 'call' && c.deliver({ t: 'result', id: m.id, ...(answers.shift() as object) }));
    const { host } = hostOf(channel);
    const of = { ref: 'a'.repeat(64) };
    expect(await host.body(SESSION, of)).toEqual({ kind: 'text', text: 'export const expiry = 3600;\n' });
    expect(await host.body(SESSION, of)).toEqual({ kind: 'too-large' });
    expect(await host.body(SESSION, of)).toEqual({ kind: 'gone' });
    expect(await host.body(SESSION, of)).toEqual({ kind: 'gone' });
    expect(channel.of('call')[0]).toMatchObject({ t: 'call', name: 'sheet.body', input: { session: SESSION, of } });
  });

  it('asks an endpoint that did not list `rl2.sheet-cards` nothing: no call, no act, no query', async () => {
    const channel = channelOf(() => {}, []);
    const { host, gestures } = hostOf(channel);
    expect(await host.body(SESSION, { ref: 'a'.repeat(64) })).toEqual({ kind: 'gone' });
    expect((await host.send(SESSION, [answer('desk-key1')])).ok).toBe(false);
    expect(await host.settleStored(SESSION)).toMatchObject({ ok: false });
    expect(channel.sent).toEqual([]);
    expect(gestures).toEqual([]);
  });

  it('is `desk`, keys its lines `desk-` and 26 base32 characters, offers no paste and no file, and opens a link with no opener', () => {
    const opened: string[][] = [];
    const { host } = hostOf(null, null, { open: (url, target, features) => opened.push([url, target, features]) });
    expect(host.by).toBe('desk');
    expect(newDeskKey()).toMatch(/^desk-[a-z2-7]{26}$/);
    expect(host.newKey()).not.toBe(host.newKey());
    expect(host.saveImage).toBeUndefined();
    expect(host.openFile).toBeUndefined();
    host.openLink('https://example.com/a');
    expect(opened).toEqual([['https://example.com/a', '_blank', 'noopener,noreferrer']]);
  });
});
