// What becomes of an answer to another Mac's question in main's client of the store (docs/doperpowers/plans/2026-12-22-
// hosted-store-h8-app.md, sections 4 and 6), against a stand-in hub that holds one Mac's sheet and one press: when a Send is
// settled, what is told of it and what is kept, across a restart too. The client's life and what it reads are ./store.test.ts's.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateSigningKey, type PressFate, type SigningKey, type StoreRead } from '../../../apps/org-protocol/src/index.ts';
import { questionRead } from '../../../test/support/question-read';
import { orgFiles } from '../org/files';
import type { WebSocketLike } from '../org/registry-feed';
import { heldOrgSession, type SignedIn } from '../org/session';
import { createStore, MISS_COUNTS_MS, NOT_CONNECTED, type Store, type StoreActInput } from './store';

const STUDIO = 'm-0000000000studio';
const S = '5e550000-0000-4000-8000-000000000001';
const AT = '2026-12-22T09:00:00.000Z';
let userData: string;
let key: SigningKey;
const open: Store[] = [];
beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), 'maws-store-questions-'));
  key = await generateSigningKey(false);
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((store) => store.close()));
  rmSync(userData, { recursive: true, force: true });
});

async function until<T>(read: () => T | null | undefined | false, what: string): Promise<T> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`no ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function standInHub() {
  const hub = { read: questionRead(S, { open: ['q1', 'q2'] }) as StoreRead | null, press: null as { key: string; fate: PressFate; lines?: unknown[] } | null, uploads: [] as string[], down: false, loses: false, hint: () => {} };
  const answer = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'x-desk-build': 't', 'content-type': 'application/json' } });
  const view = () => ({ fate: hub.press!.fate, kind: 'question', record: S, recorded: AT, ...(hub.press!.lines !== undefined && hub.press!.fate.state !== 'answered' && { lines: hub.press!.lines }) });
  const fetch = (async (url: string, init?: RequestInit) => {
    if (hub.down) throw new Error('no route to the hub');
    const path = new URL(url).pathname.replace('/api/store/machines', '').replace(`/${STUDIO}/`, '');
    if (path === '') return answer({ v: 1, machines: [{ ref: STUDIO, name: 'studio', store: true }] });
    if (path === 'index') {
      return answer({
        v: 1, machine: STUDIO, heard: AT, silent: false,
        kinds: [{ kind: 'question', form: 'whole', records: hub.read === null ? [] : [{ id: S, digest: hub.read.digest }], listed: AT, status: { on: true, readOnly: false, set: 4 }, private: 0 }],
        presses: hub.press === null ? [] : [{ key: hub.press.key, kind: 'question', record: S, recorded: AT, state: hub.press.fate.state, parts: 'verdicts' in hub.press.fate ? 1 + Object.keys(hub.press.fate.verdicts).length : hub.press.fate.state === 'answered' ? 1 : 0 }],
      });
    }
    if (path === 'records') return answer({ v: 1, records: hub.read === null ? [] : [hub.read], rest: [] });
    if (path === 'presses') {
      const { press } = JSON.parse(new TextDecoder().decode(init!.body as Uint8Array)) as { press: { key: string } };
      if (hub.loses) throw new Error('the request was lost');
      hub.press = { key: press.key, fate: { key: press.key, state: 'waiting' } };
      return answer(view(), 201);
    }
    if (path.startsWith('uploads/')) {
      const sha256 = path.slice('uploads/'.length);
      hub.uploads.push(sha256);
      return answer({ v: 1, sha256, size: (init!.body as Uint8Array).length }, 201);
    }
    if (hub.press === null || !path.startsWith(`presses/${hub.press.key}`)) return answer({ error: 'not-found' }, 404);
    if (path.endsWith('/cancel')) hub.press.fate = { key: hub.press.key, state: 'answered', at: AT, end: 'cancelled' };
    return answer(view());
  }) as typeof globalThis.fetch;
  const socket = (): WebSocketLike => {
    const on: Record<string, (...args: unknown[]) => void> = {};
    hub.hint = () => on.message?.(JSON.stringify({ t: 'press', machine: STUDIO, key: hub.press!.key }));
    setTimeout(() => on.open?.(), 0);
    return { on: (event: string, listener: (...args: unknown[]) => void) => void (on[event] = listener), ping: () => on.pong?.(), terminate: () => {} } as unknown as WebSocketLike;
  };
  return { hub, fetch, socket, answers: (fate: Record<string, unknown>) => {
    hub.press!.fate = { key: hub.press!.key, state: 'answered', at: AT, ...fate } as PressFate;
    hub.hint();
  } };
}

async function start(over = standInHub(), ahead = 0) {
  const signedIn = { identity: { org: 'org-1', member: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', device: 'mac-1', clientClass: 'native-mac', channelKey: key, build: 't', capabilities: [] }, view: {}, stepUp: {}, hub: { url: 'https://hub.test', headers: async () => ({}) } } as unknown as SignedIn;
  const store = createStore({
    session: heldOrgSession(signedIn), standing: () => 'in', loaded: Promise.resolve(), local: 'm-00000000000local',
    files: orgFiles({ userData, log: () => {} }), links: { linked: () => [], kinds: () => null, unread: () => null, onChanged: () => () => {} },
    emit: () => {}, fetch: over.fetch, socket: over.socket, now: () => Date.now() + ahead, wait: async () => {}, log: () => {},
  });
  open.push(store);
  await until(() => store.held().machines[0]?.kinds[0]?.loading === false, 'the sheet read');
  return { ...over, store };
}
const line = (id: string, n = 1) => ({ v: 1, key: `line-${id}-000${n}`, kind: 'answer', id, revision: 1, picks: ['Yes'], text: 'my words', images: [], bound: { id, revision: 1, digest: 'd'.repeat(64) } });
const back = { v: 1, key: 'line-back-0001', kind: 'retract', target: 'line-q1-0001' };
const send = (...lines: Array<Record<string, unknown> & { key: string }>): StoreActInput => ({ machine: STUDIO, kind: 'question', record: S, bound: { keeper: S, keeperGen: 0 }, lines: lines as never, bytes: [] });
const verdict = (id: string, word: string, more: Record<string, unknown> = {}) => ({ [`line-${id}-0001`]: { verdict: word, kind: 'answer', at: AT, id, ...more } });
const appended = (verdicts: Record<string, unknown> = {}) => ({ receipt: { sheet: 'appended', lines: 1 }, verdicts });

describe('a Send to another Mac’s sheet', () => {
  it('stays under way until each of its lines has its verdict; applied, it leaves no entry and nothing to tell', async () => {
    const { store, answers } = await start();
    expect((await store.press(send(line('q1'), line('q2')))).sent).toBe('recorded');
    expect(store.acts()).toMatchObject([{ kind: 'question', record: S, title: 'Header q1', sending: false }]);
    answers(appended());
    answers(appended(verdict('q1', 'applied')));
    await until(() => store.held().machines[0]!.kinds[0]!.presses[0]?.standing.state === 'answered', 'the receipt');
    expect(store.acts()).toHaveLength(1);
    answers(appended({ ...verdict('q1', 'applied'), ...verdict('q2', 'applied') }));
    await until(() => store.acts().length === 0, 'the Send settled');
    expect(store.held().untold).toEqual([]);
  });

  it.each([
    ['a line judged stale', appended(verdict('q1', 'stale', { revision: 1, current: 2 }))],
    ['a conversation that moved', { receipt: { sheet: 'fell-back' }, verdicts: {} }],
    ['a sheet that is gone', { receipt: { sheet: 'none' }, verdicts: {} }],
    ['the Mac’s refusal', { refusal: 'read-only' }],
    ['a receipt this build cannot read', { receipt: { sheet: 'set-adrift' }, verdicts: {} }],
    ['a verdict this build cannot read', appended(verdict('q1', 'put-off'))],
  ])('is told with the owner’s words for %s, also after a restart', async (_, fate) => {
    const first = await start();
    await first.store.press(send(line('q1')));
    await first.store.close();
    first.hub.press!.fate = { key: first.hub.press!.key, state: 'answered', at: AT, ...fate } as unknown as PressFate;
    const { store, hub } = await start(first);
    const [told] = await until(() => store.held().untold.length > 0 && store.held().untold, 'the refusal');
    expect(told).toMatchObject({ press: hub.press!.key, record: S, title: 'Header q1', lines: [{ id: 'q1', text: 'my words' }], fate });
    expect(store.told(told!.press)).toBe(true);
    expect(store.told(told!.press)).toBe(false); // another window's word came first
    expect(store.held().untold).toEqual([]);
    expect(store.acts()).toEqual([]);
  });

  it('is this device’s for every window, with whether it was first tried over the link, also after a restart', async () => {
    const first = await start();
    await first.store.press({ ...send(line('q1')), tried: true });
    const mine = { key: first.hub.press!.key, mine: true, tried: true, lines: [{ id: 'q1', text: 'my words' }] };
    expect(first.store.held().machines[0]!.kinds[0]!.presses).toMatchObject([mine]);
    await first.store.close();
    const { store, answers } = await start(first);
    expect(store.held().machines[0]!.kinds[0]!.presses).toMatchObject([mine]);
    answers(appended(verdict('q1', 'applied')));
    await until(() => store.acts().length === 0, 'the Send settled');
    expect(store.held().machines[0]!.kinds[0]!.presses[0]).not.toHaveProperty('mine');
  });

  it('notes that its lines went over the link after it was made, for a later run', async () => {
    const first = await start();
    await first.store.press(send(line('q1')));
    await first.store.note(first.hub.press!.key, 'tried');
    expect(first.store.acts()).toMatchObject([{ tried: true }]);
    await first.store.close();
    const { store } = await start(first);
    expect(store.held().machines[0]!.kinds[0]!.presses).toMatchObject([{ mine: true, tried: true }]);
  });

  it('that the Mac’s link ended is under way no more, and what the hub says of it later is not told', async () => {
    const first = await start();
    await first.store.press(send(line('q1')));
    await first.store.note(first.hub.press!.key, 'over');
    await first.store.close();
    const { store, answers } = await start(first);
    expect(store.held().machines[0]!.kinds[0]!.presses).toMatchObject([{ over: true, standing: { state: 'waiting' } }]);
    answers(appended(verdict('q1', 'stale', { revision: 1, current: 2 })));
    await until(() => store.acts().length === 0, 'the Send settled');
    expect(store.held().untold).toEqual([]);
  });

  it('taken back on another device goes silently; one made on another device and taken back here gives its words here, and is not this device’s to follow', async () => {
    const { store, hub, answers } = await start();
    await store.press(send(line('q1')));
    answers({ end: 'cancelled' });
    await until(() => store.acts().length === 0, 'the Send forgotten');
    expect(store.held().untold).toEqual([]);

    hub.press = { key: 'press-of-the-phone', fate: { key: 'press-of-the-phone', state: 'waiting' }, lines: [line('q2')] };
    hub.hint();
    await until(() => store.held().machines[0]!.kinds[0]!.presses.some((p) => p.key === 'press-of-the-phone' && p.lines !== null), 'the phone’s Send');
    const cancelling = store.cancel(STUDIO, 'press-of-the-phone');
    expect(store.acts()).toEqual([]);
    expect(store.held().machines[0]!.kinds[0]!.presses.find((p) => p.key === 'press-of-the-phone')).not.toHaveProperty('mine');
    await cancelling;
    expect(await until(() => store.held().untold.length > 0 && store.held().untold, 'the words')).toMatchObject([{ title: 'Header q2', lines: [{ id: 'q2', text: 'my words' }], fate: { end: 'cancelled' } }]);
  });

  it('taken back, gives its words to a window that may not hold them; a take back or a dismissal taken back is forgotten', async () => {
    const { store, hub } = await start();
    await store.press(send(line('q1')));
    await store.cancel(STUDIO, hub.press!.key);
    expect(await until(() => store.held().untold.length > 0 && store.held().untold, 'the words')).toMatchObject([{ lines: [{ text: 'my words' }], fate: { end: 'cancelled' } }]);
    store.told(hub.press!.key);
    for (const wordless of [back, { v: 1, key: 'line-off-0001', kind: 'dismiss', id: 'q1', bound: { id: 'q1', revision: 1, digest: 'd'.repeat(64) } }]) {
      await store.press(send(wordless));
      await store.cancel(STUDIO, hub.press!.key);
      await until(() => store.acts().length === 0, `the ${wordless.kind} forgotten`);
    }
    expect(store.held().untold).toEqual([]);
  });

  it('that never reached the hub is told after a restart where its question still waits, and forgotten where it does not', async () => {
    for (const waits of [true, false]) {
      const over = standInHub();
      const first = await start(over);
      over.hub.loses = true;
      void first.store.press(send(line('q1')));
      await until(() => first.store.acts().length === 1, 'the act kept');
      await first.store.close();
      over.hub.loses = false;
      if (!waits) over.hub.read = questionRead(S, { open: ['q2'] });
      const { store } = await start(over, MISS_COUNTS_MS + 60_000);
      if (waits) {
        const [told] = await until(() => store.held().untold.length > 0 && store.held().untold, 'the miss');
        expect(told).toMatchObject({ fate: null, lines: [{ text: 'my words' }] });
        store.told(told!.press);
      } else {
        await until(() => store.acts().length === 0, 'the act forgotten');
        expect(store.held().untold).toEqual([]);
      }
      await store.close();
    }
  });
});

describe('a picture of an answer', () => {
  it('goes up under its hash, and nothing goes while the hub is out of reach', async () => {
    const { store, hub } = await start();
    const sent = await store.upload(STUDIO, new Uint8Array([1, 2, 3]));
    expect(sent).toEqual({ ok: true, sha256: hub.uploads[0] });
    hub.down = true;
    expect(await store.upload(STUDIO, new Uint8Array([4]))).toMatchObject({ ok: false });
    await until(() => store.connection().state === 'down', 'the hub out of reach');
    expect(await store.upload(STUDIO, new Uint8Array([4]))).toEqual({ ok: false, message: NOT_CONNECTED });
  });
});
