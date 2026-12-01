// The phone's SheetHost (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q6,
// V7, V23; M5's Proves): the digest of each of M1's three vectors is M1's literal, so the page and the machine side
// agree; a Send's entry, its act and its bound with it, exists before the act's bytes leave; a Send held to be sent again
// leaves with the bound it was first sent with, the question rewritten since; each row of §Q6's outcome table, every
// message the reason alone; the query's loop ends at its bound; a reload's Send is settled by its query; a body is the
// sealed call's, and anything else is gone; and an endpoint that did not list the phone's sheet is asked nothing. A Send
// is bound to the questions its press saw, not to a question rewritten before its call is made; one whose hold is gone,
// or whose pairing was forgotten while it was in flight, sends nothing and writes nothing; and only a captured
// reference's body is asked for, in one shape.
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
import { forgetSheets, knownSent, markSend, readSend, revokeSheets, updateMemory, type SheetScope } from './sheet-memory';
import { SheetPresses } from './sheet-presses';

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

/**
 * The host over `channel`, with a passkey that counts its gestures and its own storage; `send` presses `lines` on the
 * sheet drawn as `model` (the Send held in the memory, what the press saw captured) and makes the call, as the page does.
 */
function hostOf(channel: FakeChannel | null, model: SheetModel | null = modelOf([q1]), extra: Partial<DeskSheetDeps> & { at?: SheetScope; tooLarge?: Set<string>; storage?: MemoryStorage } = {}) {
  const { at = scope, tooLarge = new Set<string>(), storage = new MemoryStorage(), ...deps } = extra;
  const gestures: Uint8Array[] = [];
  const assert: Assert = async (challenge) => (gestures.push(challenge), { credentialId: 'c', authenticatorData: 'a', clientDataJSON: 'd', signature: 's' } as WebAuthnAssertion);
  const presses = new SheetPresses();
  let current = channel;
  const host = deskSheetHost({
    identity,
    machine: 'ref-1',
    channel: () => current,
    assert,
    scope: (session) => ({ ...at, session }),
    shown: (_session, lines) => presses.take(lines),
    storage,
    timing: TIMING,
    ...deps,
  });
  let attempts = 0;
  const press = (lines: SheetLine[], shown: SheetModel | null = model) => {
    const attempt = `w-${(attempts += 1)}`;
    updateMemory(at, (m) => startSend(m, lines, attempts, attempt, { drafts: m.drafts, over: m.sending?.attempt ?? null }), { storage });
    presses.press(lines, { model: shown, tooLarge: { questions: tooLarge, outcomes: new Set() } });
  };
  const send = (lines: SheetLine[], shown?: SheetModel | null) => {
    press(lines, shown);
    return host.send(SESSION, lines);
  };
  return { host, storage, gestures, presses, press, send, setChannel: (next: FakeChannel | null) => (current = next) };
}

/** Waits (a bounded while) until `ready` holds. */
async function until(ready: () => boolean): Promise<void> {
  for (let n = 0; n < 200 && !ready(); n += 1) await new Promise((resolve) => setTimeout(resolve, 5));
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
    const { send } = hostOf(channel);
    await send([answer('desk-key1'), { v: 1, key: 'desk-key2', kind: 'retract', target: 'cli-00000001', by: 'desk' }]);
    const [action] = acted(channel);
    expect(action!.action).toBe('sheet.put');
    expect(action!.args).toEqual({ session: SESSION, lines: [answer('desk-key1'), { v: 1, key: 'desk-key2', kind: 'retract', target: 'cli-00000001', by: 'desk' }], bound: [{ key: 'desk-key1', id: 'q1', revision: 1, digest: BIND_VECTORS[0]!.digest }] });
    expect(action!.context).toBeUndefined();
    expect(action!.requestDigest).toBeUndefined();
    expect(action!.webauthn).toBeDefined();
  });

  it('refuses a line whose question the press did not see whole, before anything leaves', async () => {
    const channel = channelOf();
    const { send, gestures } = hostOf(channel, modelOf([]));
    expect(await send([answer('desk-key1')])).toEqual({ ok: false, why: 'refused', message: 'This card is not shown whole on this phone.' });
    const stub = hostOf(channel, modelOf([q1]), { tooLarge: new Set(['q1']) });
    expect(await stub.send([answer('desk-key1')])).toMatchObject({ ok: false, why: 'refused' });
    // no press seen at all (the call made for lines no press of this window built)
    const unseen = hostOf(channel);
    updateMemory(scope, (m) => startSend(m, [answer('desk-key1')], 1, 'w-x', { drafts: m.drafts }), { storage: unseen.storage });
    expect(await unseen.host.send(SESSION, [answer('desk-key1')])).toMatchObject({ ok: false, why: 'refused' });
    expect(channel.sent).toEqual([]);
    expect(gestures).toEqual([]);
  });

  it('is made of the question its press saw: one rewritten before the call is made does not move it (and the machine refuses it)', async () => {
    const channel = channelOf((m, c) => m.t === 'act' && (ack(c, (m.action as Action).opId), done(c, (m.action as Action).opId, { state: 'done', result: { ok: false, why: 'refused', message: 'The sheet changed since this was shown. Nothing was sent.' } })));
    const { host, press } = hostOf(channel);
    // the press drew q1; the part takes a rewrite at the same revision before the components' effect makes the call
    press([answer('desk-key1')], modelOf([q1]));
    const rewritten = { ...q1, question: 'Ship it today, before the freeze?' };
    expect(await questionDigest(rewritten)).not.toBe(BIND_VECTORS[0]!.digest);
    expect(await host.send(SESSION, [answer('desk-key1')])).toEqual({ ok: false, why: 'refused', message: 'The sheet changed since this was shown. Nothing was sent.' });
    expect(acted(channel)[0]!.args.bound).toEqual([{ key: 'desk-key1', id: 'q1', revision: 1, digest: BIND_VECTORS[0]!.digest }]);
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
    const { send, storage } = hostOf(channel);
    holder.storage = storage;
    await send([answer('desk-key1')]);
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
    expect(await first.send([answer('desk-key1')])).toEqual({ ok: false, why: 'busy', message: 'The sheet is being written. Try again.' });
    expect(readSend(scope, first.storage)?.bound).not.toBeNull();
    // the page reloaded (a new host over the same storage), the question rewritten since: Send again is pressed on it
    const rewritten = { ...q1, question: 'Ship it today?', revision: 2 };
    const again = hostOf(channel, modelOf([rewritten]), { storage: first.storage });
    await again.send([answer('desk-key1')]);
    const [one, two] = acted(channel);
    expect(two!.args.bound).toEqual(one!.args.bound);
    expect(two!.opId).not.toBe(one!.opId);
  });
});

describe('a Send whose hold or pairing went while it was in flight', () => {
  it('sends nothing for lines the memory no longer holds', async () => {
    const channel = channelOf();
    const { host, press, storage } = hostOf(channel);
    press([answer('desk-key1')]);
    updateMemory(scope, (m) => ({ ...m, sending: null }), { storage }); // another tab settled it meanwhile
    expect(await host.send(SESSION, [answer('desk-key1')])).toEqual({ ok: false, why: 'refused', message: 'This Send is no longer held on this phone.' });
    expect(channel.sent).toEqual([]);
    expect(readSend(scope, storage)).toBeNull();
  });

  it('Forget while the passkey is asked: nothing leaves and no key is written again', async () => {
    const forgotten: SheetScope = { ...scope, device: 'dev-forgotten-1' };
    const gate: { release?: () => void } = {};
    const channel = channelOf();
    const { send, storage } = hostOf(channel, modelOf([q1]), {
      at: forgotten,
      assert: () => new Promise((resolve) => (gate.release = () => resolve({ credentialId: 'c', authenticatorData: 'a', clientDataJSON: 'd', signature: 's' } as WebAuthnAssertion))),
    });
    const sending = send([answer('desk-key1')]);
    await until(() => gate.release !== undefined);
    revokeSheets(forgotten.member, forgotten.device);
    forgetSheets(storage);
    gate.release!();
    expect(await sending).toEqual({ ok: false, why: 'refused', message: 'This Send is no longer held on this phone.' });
    expect(channel.sent).toEqual([]);
    expect(storage.keys()).toEqual([]);
  });

  it('Forget while its answer is awaited: the door’s word, when it comes, is written nowhere', async () => {
    const forgotten: SheetScope = { ...scope, device: 'dev-forgotten-2' };
    const channel = channelOf();
    const { send, storage } = hostOf(channel, modelOf([q1]), { at: forgotten });
    const sending = send([answer('desk-key1')]);
    await until(() => acted(channel).length > 0);
    const [action] = acted(channel);
    revokeSheets(forgotten.member, forgotten.device);
    forgetSheets(storage);
    ack(channel, action!.opId);
    done(channel, action!.opId, { state: 'done', result: { ok: true, results: [{ key: 'desk-key1', state: 'queued' }] } });
    expect(await sending).toMatchObject({ ok: true });
    expect(storage.keys()).toEqual([]);
    updateMemory(forgotten, (m) => startSend(m, [answer('desk-key2')], 1, 'w-late', { drafts: m.drafts }), { storage });
    expect(storage.keys()).toEqual([]);
  });
});

describe('what came back (§Q6’s outcome table)', () => {
  it('the passkey cancelled: refused, nothing left', async () => {
    const channel = channelOf();
    const { send } = hostOf(channel, modelOf([q1]), { assert: () => Promise.reject(new CardsPasskeyError('cancelled', 'cancelled')) });
    expect(await send([answer('desk-key1')])).toEqual({ ok: false, why: 'refused', message: 'The passkey was not confirmed.' });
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
      expect(await hostOf(channel).send([answer('desk-key1')])).toEqual({ ok: false, why: 'refused', message });
    });
  }

  it('`ack refused` unavailable: failed, held to be sent again', async () => {
    const channel = channelOf((m, c) => m.t === 'act' && ack(c, (m.action as Action).opId, { state: 'refused', reason: 'unavailable' }));
    expect(await hostOf(channel).send([answer('desk-key1')])).toEqual({ ok: false, why: 'failed', message: 'This Mac cannot take it now.' });
  });

  it('`done` with the door’s result: that result, an `ok`’s verdicts stored by key', async () => {
    for (const result of [
      { ok: true, results: [applied('desk-key1')] },
      { ok: false, why: 'refused', message: 'The sheet changed since this was shown. Nothing was sent.' },
      { ok: false, why: 'no-sheet', message: 'No sheet.' },
      { ok: false, why: 'busy', message: 'The sheet is being written. Try again.' },
    ]) {
      const channel = channelOf((m, c) => m.t === 'act' && (ack(c, (m.action as Action).opId), done(c, (m.action as Action).opId, { state: 'done', result })));
      const { send, storage } = hostOf(channel);
      expect(await send([answer('desk-key1')])).toEqual(result);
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
      const { send, gestures } = hostOf(channel);
      expect(await send([answer('desk-key1')]), name).toEqual({ ok: true, results: [applied('desk-key1')] });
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
    const { send, setChannel } = hostOf(first);
    swap.to = setChannel;
    expect(await send([answer('desk-key1')])).toEqual({ ok: true, results: [applied('desk-key1')] });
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
    const send = async (respond: Answer) => hostOf(channelOf(respond), modelOf([q1]), { timing: { ...TIMING, ackMs: 10 } }).send([answer('desk-key1')]);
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
    for (const call of channel.of('call')) expect(call).toEqual({ t: 'call', id: expect.any(String), name: 'sheet.body', input: { session: SESSION, of } });
    // an upload's preview or a long answer's text file is no captured reference: gone, and nothing asked
    expect(await host.body(SESSION, { upload: 'uploads/shot.png' })).toEqual({ kind: 'gone' });
    expect(await host.body(SESSION, { text: 'b'.repeat(64) })).toEqual({ kind: 'gone' });
    expect(channel.of('call')).toHaveLength(4);
  });

  it('asks an endpoint that did not list `rl2.sheet-cards` nothing: no call, no act, no query', async () => {
    const channel = channelOf(() => {}, []);
    const { host, send, gestures } = hostOf(channel);
    expect(await host.body(SESSION, { ref: 'a'.repeat(64) })).toEqual({ kind: 'gone' });
    expect((await send([answer('desk-key1')])).ok).toBe(false);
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
