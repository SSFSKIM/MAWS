// The app's one client of the hosted store against a stand-in hub (docs/doperpowers/plans/2026-12-22-hosted-store-h8-
// app.md, sections 1, 2, 4 and 5): whose life it has, what it asks for, what it tells the windows, and what becomes of
// each act and of the file it is kept in, across a restart too. That the real hub takes its proofs and its presses, and a
// real daemon applies them, is test/endpoint/store-app.local.test.ts's.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decodeStoreRequest, generateSigningKey, recordDigest, STORE_REQUEST_HEADER, type PressFate, type PressLine, type SigningKey, type StoreIndex, type StorePressSummary, type StoreRead } from '../../../apps/org-protocol/src/index.ts';
import type { StoreChange } from '@shared/store-client/window';
import { orgFiles } from '../org/files';
import type { WebSocketLike } from '../org/registry-feed';
import { heldOrgSession, type SignedIn } from '../org/session';
import { STORE_ACTS_FILE } from './acts-file';
import { CLOCK_OFF, createStore, MISS_COUNTS_MS, NOT_CONNECTED, REFUSAL_SHOWN_MS, SIGNED_OUT, type Store, type StoreActInput, type StoreDeps } from './store';

const LOCAL = 'm-00000000000local';
const STUDIO = 'm-0000000000studio';
const HUB = 'https://hub.test';
const AT = '2026-12-22T09:00:00.000Z';

let userData: string;
let key: SigningKey;
const open: Store[] = [];

beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), 'maws-store-'));
  key = await generateSigningKey(false);
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((store) => store.close()));
  rmSync(userData, { recursive: true, force: true });
});

async function until<T>(read: () => T | null | undefined | false, what: string, ms = 5_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const beat = () => new Promise((resolve) => setTimeout(resolve, 60));

const signedIn = (more: Partial<SignedIn['identity']> = {}, hub: SignedIn['hub'] = { url: HUB, headers: async () => ({ 'x-user': 'owner' }) }): SignedIn =>
  ({ identity: { org: 'org-1', member: '0a1b2c3d4e5f60718293a4b5c6d7e8f9', device: 'mac-1', clientClass: 'native-mac', channelKey: key, build: 't', capabilities: [], ...more }, view: {}, stepUp: {}, hub }) as unknown as SignedIn;

/** A record of an open task as `studio` sends it, `fields` over what the client reads of one. */
function taskRead(id: string, fields: Record<string, unknown> = {}): StoreRead {
  const task = { id, title: `Title of ${id}`, state: 'open', revision: 1, body: 'What to do', ...fields };
  const envelope: StoreRead['envelope'] = { v: 1, kind: 'task', id, whose: { of: 'machine' }, lapses: null, bytes: [{ sha256: 'a'.repeat(64), size: 3, type: 'image/png' }] };
  const body = { v: 1, task, wakesMaws: true };
  return { envelope, body, digest: recordDigest(envelope, body) };
}

/** The hub: a machine list, one other Mac's index and records, and the presses it took, each answered as the test says. */
function standInHub() {
  const hub = {
    asked: [] as string[],
    proofs: [] as Array<{ method: string; path: string; body: string | null }>,
    /** What each request is answered instead, by its method and path; null for the hub's own answer. */
    instead: (() => null) as (what: string) => Response | Error | null,
    /** What the next requests are answered, once it is there. */
    late: null as Promise<Response> | null,
    /** What the answer to a request, taken already, waits for. */
    holding: (() => null) as (what: string) => Promise<void> | null,
    machines: [
      { ref: LOCAL, name: 'this', store: true },
      { ref: STUDIO, name: 'studio', store: true },
    ],
    records: new Map([['t1', taskRead('t1')]]),
    on: true,
    presses: new Map<string, { fate: PressFate; record: string; parts: number; lines?: PressLine[] }>(),
    /** Run as a press arrives, before it is taken. */
    arriving: () => {},
    sockets: [] as Array<{ hint(frame: unknown): void; close(code: number): void; ended: boolean }>,
    refuseFeed: false,
  };
  const answer = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'x-desk-build': 't', 'content-type': 'application/json' } });
  const view = (press: string) => {
    const held = hub.presses.get(press)!;
    return { fate: held.fate, kind: 'task', record: held.record, recorded: AT, ...(held.fate.state !== 'answered' && held.lines !== undefined && { lines: held.lines }) };
  };
  const index = (): StoreIndex => ({
    v: 1,
    machine: STUDIO,
    heard: AT,
    silent: false,
    kinds: [
      { kind: 'message', form: 'whole', records: [{ id: 'm1', digest: 'b'.repeat(64) }], listed: AT, status: { on: true, readOnly: false, set: 1 }, private: 0 },
      { kind: 'task', form: 'whole', records: [...hub.records].map(([id, r]) => ({ id, digest: r.digest })), listed: AT, status: { on: hub.on, readOnly: false, set: 11 }, private: 0 },
    ],
    presses: [...hub.presses].map(([press, p]): StorePressSummary => ({ key: press, kind: 'task', record: p.record, recorded: AT, state: p.fate.state, parts: p.parts })),
  });
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const { pathname, search } = new URL(String(url));
    const path = `${pathname}${search}`;
    const what = `${init?.method ?? 'GET'} ${pathname.replace('/api/store/', '').replace('machines/', '')}`;
    hub.asked.push(what);
    hub.proofs.push(decodeStoreRequest((init!.headers as Record<string, string>)[STORE_REQUEST_HEADER]!) as (typeof hub.proofs)[number]);
    if (hub.late !== null) return hub.late;
    const other = hub.instead(what);
    if (other instanceof Error) throw other;
    if (other !== null) return other;
    if (path === '/api/store/machines') return answer({ v: 1, machines: hub.machines });
    const rest = path.replace(`/api/store/machines/${STUDIO}/`, '');
    if (rest === 'index') return answer(index());
    if (rest === 'records') {
      const { ids } = JSON.parse(new TextDecoder().decode(init!.body as Uint8Array)) as { ids: string[] };
      return answer({ v: 1, records: ids.flatMap((id) => hub.records.get(id) ?? []), rest: [] });
    }
    if (rest === 'presses') {
      const { press } = JSON.parse(new TextDecoder().decode(init!.body as Uint8Array)) as { press: { key: string; record: string } };
      hub.arriving();
      hub.presses.set(press.key, { fate: { key: press.key, state: 'waiting' }, record: press.record, parts: 0 });
      const taken = answer(view(press.key), 201);
      await hub.holding(what);
      return taken;
    }
    if (rest.startsWith('bytes/')) return new Response(new Uint8Array([1, 2, 3]), { status: 206, headers: { 'x-desk-build': 't' } });
    const [, press, cancel] = /^presses\/([^/?]+)(\/cancel)?/.exec(rest) ?? [];
    if (press === undefined || !hub.presses.has(press)) return answer({ error: 'not-found' }, 404);
    if (cancel !== undefined && hub.presses.get(press)!.fate.state !== 'waiting') return answer({ error: hub.presses.get(press)!.fate.state }, 409);
    if (cancel !== undefined) hub.presses.set(press, { ...hub.presses.get(press)!, fate: { key: press, state: 'answered', at: AT, end: 'cancelled' }, parts: 1 });
    return answer(view(press));
  }) as typeof globalThis.fetch;
  const socket = (): WebSocketLike => {
    const on: Record<string, (...args: never[]) => void> = {};
    const call = (event: string, ...args: unknown[]) => (on[event] as ((...a: unknown[]) => void) | undefined)?.(...args);
    const made = { hint: (frame: unknown) => call('message', JSON.stringify(frame)), close: (code: number) => call('close', code, ''), ended: false };
    hub.sockets.push(made);
    setTimeout(() => (hub.refuseFeed ? call('refused', 401, {}) : call('open')), 0);
    return { on: (event: string, listener: (...args: never[]) => void) => void (on[event] = listener), ping: () => call('pong'), terminate: () => void (made.ended = true) } as unknown as WebSocketLike;
  };
  /** The Mac's answer to the one press the hub holds of `record`: the door's verdict. */
  const verdict = (record: string, fields: Record<string, unknown>, line: Record<string, unknown>) => {
    const [press] = [...hub.presses].find(([, p]) => p.record === record)!;
    hub.presses.set(press, { record, parts: 1, fate: { key: press, state: 'answered', at: AT, receipt: { v: 1, key: line.key, act: line.act, task: record, revision: 2, ...fields }, verdicts: {} } });
    hub.sockets.at(-1)!.hint({ t: 'press', machine: STUDIO, key: press });
  };
  return { hub, fetch, socket, verdict };
}

type Rig = ReturnType<typeof standInHub> & { store: Store; session: ReturnType<typeof heldOrgSession>; changes: StoreChange[]; says: { kinds: readonly string[] | null; unread: { since: string | null } | null; tell(): void }; clock: { ahead: number }; standing: { is: 'in' | 'out' | 'unknown' } };

/** The client over `hub`, as one start of the app makes it. */
function start(over = standInHub(), options: { session?: SignedIn | null; says?: readonly string[] | null; more?: Partial<StoreDeps> } = {}): Rig {
  const session = heldOrgSession(options.session === undefined ? signedIn() : options.session);
  const changes: StoreChange[] = [];
  const clock = { ahead: 0 };
  const standing: Rig['standing'] = { is: 'in' };
  const linked = new Set<() => void>();
  const says: Rig['says'] = { kinds: options.says ?? null, unread: null, tell: () => linked.forEach((listener) => listener()) };
  const store = createStore({
    session,
    standing: () => standing.is,
    loaded: Promise.resolve(),
    local: LOCAL,
    files: orgFiles({ userData, log: () => {} }),
    links: { linked: () => (says.kinds === null ? [] : [STUDIO]), kinds: () => says.kinds, unread: () => says.unread, onChanged: (listener) => (linked.add(listener), () => void linked.delete(listener)) },
    emit: (change) => void changes.push(change),
    fetch: over.fetch,
    socket: over.socket,
    now: () => Date.now() + clock.ahead,
    wait: async (ms) => void (clock.ahead += ms),
    log: () => {},
    ...options.more,
  });
  open.push(store);
  return { ...over, store, session, changes, says, clock, standing };
}

const ready = (rig: Rig) => until(() => rig.store.held().machines[0]?.kinds[0]?.loading === false && rig.store.held(), 'the Mac’s tasks read');
const file = () => {
  try {
    return JSON.parse(readFileSync(join(userData, 'org', STORE_ACTS_FILE), 'utf8')) as { acts: Array<Record<string, unknown>>; kinds: Record<string, string[]> };
  } catch {
    return null;
  }
};
const onDisk = () => {
  try {
    return readdirSync(join(userData, 'org')).map((name) => readFileSync(join(userData, 'org', name), 'utf8')).join('\n');
  } catch {
    return '';
  }
};
const line = (text = 'the note') => ({ v: 1, key: crypto.randomUUID(), act: 'done', task: 't1', revision: 1, text, wake: null });
const act = (of: ReturnType<typeof line>): StoreActInput => ({ machine: STUDIO, kind: 'task', record: 't1', bound: null, lines: [of], bytes: [] });
const stale = { verdict: 'stale', state: 'open' };
const applied = { verdict: 'applied', state: 'done', outcome: 't1.1', told: 'now' };

/** Presses a Done on t1 with a note, and answers the line. */
async function done(rig: Rig) {
  const pressed = line();
  expect(await rig.store.press(act(pressed))).toMatchObject({ sent: 'recorded' });
  return pressed;
}

/** The one press of t1 as a window that asks now is given it. */
const shown = (rig: Rig) => rig.store.held().machines[0]!.kinds[0]!.presses[0]!;

describe('what it reads', () => {
  it('is every other Mac’s tasks: this Mac’s index is never asked for, nor another kind’s records', async () => {
    const rig = start();
    const held = await ready(rig);
    expect(held.machines).toMatchObject([{ ref: STUDIO, name: 'studio', indexed: true, kinds: [{ kind: 'task', loading: false, status: { on: true }, presses: [] }] }]);
    expect(held.machines[0]!.kinds).toHaveLength(1);
    expect(held.records).toEqual([{ machine: STUDIO, kind: 'task', records: [taskRead('t1')] }]);
    expect(held.connection).toEqual({ state: 'up' });
    rig.hub.sockets[0]!.hint({ t: 'store', machine: LOCAL, kinds: ['task'] });
    rig.hub.sockets[0]!.hint({ t: 'store', machine: STUDIO, kinds: ['message'] });
    await beat();
    expect(rig.hub.asked).toEqual(['GET machines', `GET ${STUDIO}/index`, `POST ${STUDIO}/records`]);
  });

  it('is asked with a proof of each request, made for it alone', async () => {
    const rig = start();
    await ready(rig);
    expect(rig.hub.proofs.map(({ method, path }) => `${method} ${path}`)).toEqual(['GET /api/store/machines', `GET /api/store/machines/${STUDIO}/index`, `POST /api/store/machines/${STUDIO}/records`]);
    expect(rig.hub.proofs.map((p) => p.body === null)).toEqual([true, true, false]);
    expect(new Set(rig.hub.proofs.map((p) => JSON.stringify(p))).size).toBe(3);
  });

  it('reaches a window as the whole, then as what moved under rising numbers; a re-read of nothing new sends nothing and reads no record', async () => {
    const rig = start(standInHub(), { more: { reReadMs: 40 } });
    const { n } = await ready(rig);
    await until(() => rig.hub.asked.filter((a) => a === 'GET machines').length > 3, 'some re-reads');
    expect(rig.changes.filter((c) => c.n > n)).toEqual([]);
    expect(rig.hub.asked.filter((a) => a.endsWith('/records'))).toHaveLength(1);
    // No hint: the re-read finds it.
    rig.hub.records.set('t1', taskRead('t1', { title: 'Moved' }));
    rig.hub.records.set('t2', taskRead('t2'));
    const change = await until(() => rig.changes.find((c) => c.records !== undefined && c.n > n), 'the change');
    expect(change).toEqual({ n: n + 1, records: [{ machine: STUDIO, kind: 'task', put: [taskRead('t1', { title: 'Moved' }), taskRead('t2')], drop: [] }] });
    rig.hub.records.delete('t2');
    expect(await until(() => rig.changes.find((c) => c.records?.[0]?.drop.length), 'the drop')).toMatchObject({ records: [{ put: [], drop: ['t2'] }] });
    expect(rig.changes.map((c) => c.n)).toEqual(rig.changes.map((_, i) => rig.changes[0]!.n + i));
  });

  it('is told to no window before one asked', async () => {
    const rig = start();
    await until(() => rig.hub.asked.length === 3, 'the reads');
    await beat();
    expect(rig.changes).toEqual([]);
  });

  it('starts though the feed cannot be opened', async () => {
    const over = standInHub();
    over.hub.refuseFeed = true;
    await ready(start(over));
  });

  it('gives a file a record names in pages, and nothing of one no record names', async () => {
    const rig = start();
    await ready(rig);
    const at = { machine: STUDIO, kind: 'task', record: 't1', offset: 0 };
    expect(await rig.store.file({ ...at, sha256: 'a'.repeat(64) })).toEqual({ ok: true, type: 'image/png', bytes: 3, content: new Uint8Array([1, 2, 3]) });
    expect(await rig.store.file({ ...at, sha256: 'c'.repeat(64) })).toEqual({ ok: false, why: 'gone' });
    expect(await rig.store.file({ ...at, sha256: 'a'.repeat(64), offset: 3 })).toEqual({ ok: false, why: 'gone' });
  });
});

describe('its life', () => {
  it('is the session’s: nothing is asked signed out, and a new head restarts nothing', async () => {
    const rig = start(standInHub(), { session: null });
    await beat();
    expect(rig.hub.asked).toEqual([]);
    expect(rig.store.held().connection).toEqual({ state: 'off' });
    expect(await rig.store.press(act(line()))).toEqual({ sent: 'no', message: SIGNED_OUT });
    rig.session.set(signedIn());
    await ready(rig);
    rig.session.set(signedIn()); // the same identity, a value made anew
    rig.session.changed();
    await beat();
    expect(rig.hub.asked).toHaveLength(3);
    expect(rig.hub.sockets).toHaveLength(1);
  });

  it('ends at a sign-out: the windows are emptied, the feed closed and the file erased', async () => {
    const rig = start(standInHub(), { says: ['task'] });
    await ready(rig);
    await done(rig);
    expect(file()!.acts).toHaveLength(1);
    rig.standing.is = 'out';
    rig.session.set(null);
    await until(() => file() === null, 'the file erased');
    await until(() => rig.changes.find((c) => c.machines?.length === 0), 'the windows emptied');
    expect(rig.store.held()).toMatchObject({ connection: { state: 'off' }, machines: [], records: [], untold: [] });
    expect(rig.hub.sockets.every((s) => s.ended)).toBe(true);
    const asked = rig.hub.asked.length;
    await beat();
    expect(rig.hub.asked).toHaveLength(asked);
    expect(onDisk()).toBe('');
  });

  it('erases the file at a start that is signed out, or removed, and one that finds another member or device', async () => {
    const first = start();
    await ready(first);
    await done(first);
    await first.store.close();
    expect(file()!.acts).toHaveLength(1);
    // Not yet known: the session is still being read.
    const reading = start(standInHub(), { session: null });
    reading.standing.is = 'unknown';
    await beat();
    // (the rig's `loaded` had resolved with the standing `in`)
    expect(file()!.acts).toHaveLength(1);
    reading.standing.is = 'out';
    reading.session.changed();
    await until(() => file() === null, 'the file erased');
    await reading.store.close();

    const again = start();
    await ready(again);
    await done(again);
    await again.store.close();
    const other = start(standInHub(), { session: signedIn({ device: 'mac-2' }) });
    await ready(other);
    expect(file()).toBeNull();
    expect(other.store.held().untold).toEqual([]);
  });

  it('keeps the acts while only the hub’s sign-in has ended, and settles them once it is back', async () => {
    const rig = start();
    await ready(rig);
    const pressed = await done(rig);
    rig.session.set(signedIn({}, null));
    await until(() => rig.store.held().machines.length === 0, 'the windows emptied');
    expect(file()!.acts).toHaveLength(1);
    rig.verdict('t1', stale, pressed);
    rig.session.set(signedIn());
    const [told] = await until(() => rig.store.held().untold.length > 0 && rig.store.held().untold, 'the refusal told');
    expect(told).toMatchObject({ title: 'Title of t1', name: 'studio', lines: [pressed] });
  });

  it('erases the file where the session hears first that the hub admits the member no more, its hub gone and its identity kept', async () => {
    const rig = start();
    await ready(rig);
    await done(rig);
    rig.standing.is = 'out';
    rig.session.set(signedIn({}, null));
    await until(() => file() === null, 'the file erased');
    expect(rig.store.held()).toMatchObject({ connection: { state: 'off' }, machines: [] });
  });

  it('erases with the file what a write cut short by a kill left beside it, signed out or signed in', async () => {
    const left = () => {
      mkdirSync(join(userData, 'org'), { recursive: true, mode: 0o700 });
      writeFileSync(join(userData, 'org', `.${STORE_ACTS_FILE}-1-cut`), 'the note', { mode: 0o600 });
    };
    left();
    const out = start(standInHub(), { session: null });
    out.standing.is = 'out';
    out.session.changed();
    await until(() => onDisk() === '', 'the leftover erased');
    await out.store.close();
    left();
    await ready(start());
    expect(onDisk()).toBe('');
  });

  it('waits for a file that does not read, and never writes over it', async () => {
    const first = start();
    await ready(first);
    await done(first);
    await first.store.close();
    const files = orgFiles({ userData, log: () => {} });
    let fails = 1;
    const next = start(first, { says: ['task'], more: { files: { ...files, text: async (name) => (fails-- > 0 ? Promise.reject(new Error('EIO')) : files.text(name)) } } });
    await beat();
    expect(next.store.held().connection).toEqual({ state: 'connecting' });
    expect(file()!.acts).toHaveLength(1);
    await ready(next);
    expect(file()!.acts).toHaveLength(1);
  }, 15_000);

  it('once the hub took it out, keeps nothing while the hub’s sign-in is ended, whatever a link says', async () => {
    const rig = start(standInHub(), { says: ['task'] });
    await ready(rig);
    await done(rig);
    rig.hub.sockets[0]!.close(4403);
    await until(() => file() === null, 'the file erased');
    rig.session.set(signedIn({}, null));
    rig.says.kinds = [];
    rig.says.tell();
    await beat();
    expect(onDisk()).toBe('');
  });

  it('erases the file at a removal the hub answers after its sign-in ended, and never the next member’s', async () => {
    for (const next of ['same', 'another'] as const) {
      const rig = start();
      await ready(rig);
      await done(rig);
      let answer!: () => void;
      const slow = new Promise<void>((resolve) => void (answer = resolve));
      rig.hub.late = slow.then(() => new Response(JSON.stringify({ error: 'not-a-member' }), { status: 403, headers: { 'x-desk-build': 't' } }));
      const asked = rig.hub.asked.length;
      rig.hub.sockets[0]!.hint({ t: 'store', machine: STUDIO, kinds: ['task'] });
      await until(() => rig.hub.asked.length > asked, 'the request on its way');
      rig.hub.late = null;
      if (next === 'same') rig.session.set(signedIn({}, null));
      else {
        rig.session.set(signedIn({ device: 'mac-2' }));
        await ready(rig);
        await done(rig);
      }
      answer();
      if (next === 'same') await until(() => file() === null, 'the file erased');
      else {
        await beat();
        expect(file()!.acts).toHaveLength(1);
        expect(rig.store.held().connection).toEqual({ state: 'up' });
      }
      await rig.store.close();
    }
  });

  it('closed before the session has been read, judges it once it has', async () => {
    const first = start();
    await ready(first);
    await done(first);
    await first.store.close();
    for (const out of [false, true]) {
      let read!: () => void;
      const next = start(standInHub(), { session: null, more: { loaded: new Promise<void>((resolve) => void (read = resolve)) } });
      next.standing.is = 'out'; // as a session not read yet says
      next.session.changed();
      const closed = next.store.close();
      await beat();
      expect(file()!.acts).toHaveLength(1);
      next.standing.is = out ? 'out' : 'in';
      read();
      await closed;
      expect(file()?.acts.length ?? 0).toBe(out ? 0 : 1);
    }
    expect(onDisk()).toBe('');
  });

  it('closed in the middle of a sign-out the session has not told of yet, erases the file', async () => {
    const rig = start();
    await ready(rig);
    await done(rig);
    rig.standing.is = 'out';
    await rig.store.close();
    expect(onDisk()).toBe('');
  });

  it('ends when the hub no longer takes this device, by the feed’s close or a refusal, and begins again only once the session changes', async () => {
    for (const refuse of ['feed', 'not-listed', 'not-a-member'] as const) {
      const rig = start();
      await ready(rig);
      await done(rig);
      if (refuse === 'feed') rig.hub.sockets[0]!.close(4403);
      else {
        const refusal = refuse === 'not-listed' ? { error: 'no-session', detail: 'not-listed' } : { error: 'not-a-member' };
        rig.hub.instead = () => new Response(JSON.stringify(refusal), { status: refuse === 'not-listed' ? 401 : 403, headers: { 'x-desk-build': 't' } });
        rig.hub.sockets[0]!.hint({ t: 'store', machine: STUDIO, kinds: ['task'] });
      }
      await until(() => rig.store.held().connection.state === 'off' && rig.store.held().machines.length === 0, `the end (${refuse})`);
      await until(() => file() === null, 'the file erased');
      rig.hub.instead = () => null;
      const asked = rig.hub.asked.length;
      await beat();
      expect(rig.hub.asked).toHaveLength(asked);
      rig.session.changed();
      await ready(rig);
      await rig.store.close();
    }
  });

  it('after a sleep opens the feed anew and reads everything again', async () => {
    let woke!: (notice: { sleptMs: number; source: 'resume' }) => void;
    const rig = start(standInHub(), { more: { wake: { onWake: (listener) => ((woke = listener), () => {}) } } });
    await ready(rig);
    rig.hub.records.set('t2', taskRead('t2'));
    woke({ sleptMs: 60_000, source: 'resume' });
    await until(() => rig.store.held().records[0]!.records.length === 2, 'what came while asleep');
    expect(rig.hub.sockets.map((s) => s.ended)).toEqual([true, false]);
    // Also where the feed cannot be opened again.
    rig.hub.refuseFeed = true;
    rig.hub.records.set('t3', taskRead('t3'));
    woke({ sleptMs: 60_000, source: 'resume' });
    await until(() => rig.store.held().records[0]!.records.length === 3, 'what came while asleep, without the feed');
  });
});

describe('while the hub cannot be used', () => {
  it('what was read stays, the connection says why and since when, and an act is answered at once with no request and nothing kept', async () => {
    const rig = start();
    await ready(rig);
    rig.hub.instead = () => new Error('no route');
    rig.hub.sockets[0]!.hint({ t: 'store', machine: STUDIO, kinds: ['task'] });
    const down = await until(() => ((c) => (c.state === 'down' ? c : null))(rig.store.held().connection), 'the hub down');
    expect(down).toMatchObject({ cause: 'unreachable' });
    expect(Date.parse(down.since!)).toBeGreaterThan(Date.now() - 10_000);
    expect(rig.store.held().records[0]!.records).toHaveLength(1);
    const asked = rig.hub.asked.length;
    expect(await rig.store.press(act(line()))).toEqual({ sent: 'no', message: NOT_CONNECTED });
    expect(rig.hub.asked).toHaveLength(asked);
    expect(file()).toBeNull();
  });

  it('a clock the hub refuses is its own cause, in the state and in an act’s answer', async () => {
    const rig = start();
    await ready(rig);
    const refusal = () => new Response(JSON.stringify({ error: 'no-session', detail: 'expired', message: 'the request’s proof is not taken' }), { status: 401, headers: { 'x-desk-build': 't' } });
    // Refused at the act itself: nothing of it can have arrived.
    rig.hub.instead = (what) => (what.endsWith('/presses') ? refusal() : null);
    const refused = await rig.store.press(act(line()));
    expect(refused).toMatchObject({ sent: 'no', message: CLOCK_OFF });
    expect(rig.store.held().connection).toMatchObject({ state: 'down', cause: 'clock' });
    rig.store.told((refused as { press: string }).press); // the window shows it
    await until(() => (file()?.acts ?? []).length === 0, 'nothing kept');
    expect(await rig.store.press(act(line()))).toEqual({ sent: 'no', message: CLOCK_OFF });
  });

  it('Access’s own refusal says the sign-in ended, and ends nothing by itself', async () => {
    const rig = start();
    await ready(rig);
    rig.hub.instead = () => new Response('<html>', { status: 302 });
    rig.hub.sockets[0]!.hint({ t: 'store', machine: STUDIO, kinds: ['task'] });
    await until(() => ((c) => c.state === 'down' && c.cause === 'refused')(rig.store.held().connection), 'the sign-in ended');
    expect(rig.store.held().machines).toHaveLength(1);
  });
});

describe('an act', () => {
  it('is on the disk before anything of it is sent, and gone from it once applied', async () => {
    const rig = start();
    await ready(rig);
    let kept: ReturnType<typeof file> = null;
    rig.hub.arriving = () => void (kept = file());
    const pressed = await done(rig);
    expect(kept!.acts).toMatchObject([{ machine: STUDIO, name: 'studio', kind: 'task', record: 't1', title: 'Title of t1', lines: [pressed] }]);
    expect(rig.store.held().machines[0]!.kinds[0]!.presses).toMatchObject([{ record: 't1', lines: [pressed], standing: { state: 'waiting' } }]);
    rig.verdict('t1', applied, pressed);
    await until(() => file()!.acts.length === 0, 'the act forgotten');
    expect(rig.store.held().untold).toEqual([]);
  });

  it('refused as it came in is kept until the window that pressed says it showed it, and told to all where none does', async () => {
    const rig = start();
    await ready(rig);
    rig.hub.instead = (what) => (what.endsWith('/presses') ? new Response(JSON.stringify({ error: 'too-many' }), { status: 429, headers: { 'x-desk-build': 't' } }) : null);
    const shown = await rig.store.press(act(line('shown')));
    expect(shown).toMatchObject({ sent: 'no', press: expect.any(String) as string });
    rig.store.told((shown as { press: string }).press);
    await until(() => file()!.acts.length === 0, 'the act forgotten');
    const lost = await rig.store.press(act(line('its window closed')));
    expect(lost.sent).toBe('no');
    expect(file()!.acts).toHaveLength(1);
    expect(rig.store.held().untold).toEqual([]);
    const untold = await until(() => rig.store.held().untold.length > 0 && rig.store.held().untold, 'the refusal told', REFUSAL_SHOWN_MS + 5_000);
    expect(untold).toMatchObject([{ fate: null, lines: [{ text: 'its window closed' }] }]);
  }, 30_000);

  it('refused, and shown by its window only after the hub’s sign-in ended, is not told again', async () => {
    const rig = start();
    await ready(rig);
    rig.hub.instead = (what) => (what.endsWith('/presses') ? new Response(JSON.stringify({ error: 'too-many' }), { status: 429, headers: { 'x-desk-build': 't' } }) : null);
    const refused = (await rig.store.press(act(line()))) as { press: string };
    rig.session.set(signedIn({}, null));
    rig.store.told(refused.press);
    await until(() => file()!.acts.length === 0, 'the act forgotten');
    rig.session.set(signedIn());
    rig.clock.ahead = 0;
    await ready(rig);
    await beat();
    expect(rig.store.held().untold).toEqual([]);
  });

  it('is not sent by a run that ended while it was signed', async () => {
    let release!: () => void;
    let held = false;
    const hub = { url: HUB, headers: () => (held ? new Promise<Record<string, string>>((resolve) => void (release = () => resolve({}))) : Promise.resolve({})) };
    const rig = start(standInHub(), { session: signedIn({}, hub) });
    await ready(rig);
    held = true;
    void rig.store.press(act(line()));
    await until(() => release !== undefined, 'the act being signed');
    rig.standing.is = 'out';
    rig.session.set(null);
    release();
    await until(() => file() === null, 'the file erased');
    await beat();
    expect(rig.hub.asked.filter((a) => a.endsWith('/presses'))).toEqual([]);
    expect(onDisk()).toBe('');
  });

  it('refused by its Mac before the hub’s answer to the sending is here, is told once', async () => {
    const rig = start();
    await ready(rig);
    const pressed = line();
    let answer!: () => void;
    rig.hub.holding = (what) => (what.endsWith('/presses') ? new Promise((resolve) => void (answer = resolve)) : null);
    const sent = rig.store.press(act(pressed));
    await until(() => rig.hub.presses.size === 1, 'the press taken');
    rig.verdict('t1', stale, pressed);
    const [told] = await until(() => rig.store.held().untold.length > 0 && rig.store.held().untold, 'the refusal told');
    rig.store.told(told!.press);
    rig.hub.holding = () => null;
    answer();
    expect((await sent).sent).toBe('recorded');
    rig.hub.sockets[0]!.hint({ t: 'press', machine: STUDIO, key: told!.press });
    await beat();
    expect(rig.store.held().untold).toEqual([]);
    expect(file()!.acts).toEqual([]);
  });

  it('waiting still is not forgotten at a window’s word that it told it', async () => {
    const rig = start();
    await ready(rig);
    const pressed = await done(rig);
    rig.store.told([...rig.hub.presses.keys()][0]!);
    await beat();
    expect(file()!.acts).toHaveLength(1);
    rig.verdict('t1', stale, pressed);
    await until(() => rig.store.held().untold.length === 1, 'the refusal told');
  });

  it('is not sent where it cannot be written down', async () => {
    const files = orgFiles({ userData, log: () => {} });
    const rig = start(standInHub(), { more: { files: { ...files, write: async () => Promise.reject(new Error('disk full')) } } });
    await ready(rig);
    expect(await rig.store.press(act(line()))).toMatchObject({ sent: 'no', message: expect.stringMatching(/nothing was sent/) as string });
    expect(rig.hub.asked.filter((a) => a.endsWith('/presses'))).toEqual([]);
  });

  const presses = (rig: Rig) => rig.store.held().machines[0]!.kinds[0]!.presses;
  const told = (rig: Rig) => until(() => rig.store.held().untold[0], 'the act told');

  describe.each<[string, (rig: Rig, pressed: ReturnType<typeof line>) => unknown, Record<string, unknown>]>([
    ['refused', (rig, pressed) => rig.verdict('t1', stale, pressed), { receipt: { verdict: 'stale' } }],
    ['taken back', (rig) => rig.store.cancel(STUDIO, [...rig.hub.presses.keys()][0]!), { end: 'cancelled' }],
    ['answered in words this build does not read', (rig, pressed) => rig.verdict('t1', { verdict: 'halfway' }, pressed), { receipt: { verdict: 'halfway' } }],
  ])('%s', (_what, end, fate) => {
    it('is given with its words, a window that reloads among those that ask, until one says it gave them; then to none', async () => {
      const rig = start();
      await ready(rig);
      await end(rig, await done(rig));
      const kept = await told(rig);
      expect(kept).toMatchObject({ machine: STUDIO, record: 't1', title: 'Title of t1', lines: [{ text: 'the note' }], fate });
      expect(presses(rig)).toMatchObject([{ standing: { state: 'answered' }, lines: [{ text: 'the note' }] }]);
      expect(rig.store.told(kept.press)).toBe(true);
      expect(rig.store.told(kept.press), 'a second window’s word comes after').toBe(false);
      expect(rig.store.held().untold).toEqual([]);
      expect(presses(rig)).toEqual([]);
      await until(() => rig.changes.at(-1)?.machines?.[0]?.kinds[0]?.presses.length === 0, 'the windows open already told');
    });

    it('stays in the file over a restart until then, and is never told again', async () => {
      const rig = start();
      await ready(rig);
      await end(rig, await done(rig));
      await told(rig);
      await rig.store.close();
      const next = start(rig);
      await ready(next);
      const kept = await told(next);
      expect(kept).toMatchObject({ lines: [{ text: 'the note' }], fate });
      next.store.told(kept.press);
      await until(() => file()!.acts.length === 0, 'the act forgotten');
      await next.store.close();
      const last = start(rig);
      await ready(last);
      await beat();
      expect(last.store.held().untold).toEqual([]);
    });
  });

  it.each([
    ['a Move to Open', { act: 'undefer', deferral: 't1.1' }],
    ['a Done with no note', { act: 'done', revision: 1, text: '', wake: null }],
  ])('%s taken back leaves nothing to tell', async (_what, of) => {
    const rig = start();
    await ready(rig);
    expect(await rig.store.press({ ...act(line()), lines: [{ v: 1, key: crypto.randomUUID(), task: 't1', ...of }] })).toMatchObject({ sent: 'recorded' });
    await rig.store.cancel(STUDIO, [...rig.hub.presses.keys()][0]!);
    await until(() => file()!.acts.length === 0, 'the act forgotten');
    expect(rig.store.held().untold).toEqual([]);
    expect(presses(rig)).toEqual([]);
  });

  it('applied keeps its lines, which its card says until the copy shows it', async () => {
    const rig = start();
    await ready(rig);
    const pressed = await done(rig);
    rig.verdict('t1', applied, pressed);
    await until(() => shown(rig).standing.state === 'answered', 'the verdict');
    expect(shown(rig).lines).toMatchObject([{ text: 'the note' }]);
  });

  it('a Move to Open of a task whose deferral ran out before it arrived is applied: nothing is told', async () => {
    const rig = start();
    await ready(rig);
    const undefer = { v: 1, key: crypto.randomUUID(), act: 'undefer', task: 't1', deferral: 't1.1' };
    expect(await rig.store.press({ ...act(line()), lines: [undefer] })).toMatchObject({ sent: 'recorded' });
    rig.verdict('t1', { verdict: 'open', state: 'open' }, undefer);
    await until(() => file()!.acts.length === 0 && shown(rig).standing.state === 'answered', 'the act forgotten');
    expect(rig.store.held().untold).toEqual([]);
    expect(shown(rig).lines).toMatchObject([{ act: 'undefer' }]);
  });

  describe('its words, taken back, return to the device it was taken back on and to no other', () => {
    const OTHER = '00000000-0000-4000-8000-0000000000e1';
    /** A press of the member's this device's file does not hold: another Mac's, or this one's from before a sign-out. */
    const elsewhere = (rig: Rig, lines: PressLine[] = [line()], state: 'waiting' | 'handed' = 'waiting') => {
      rig.hub.presses.set(OTHER, { record: 't1', parts: 0, lines, fate: { key: OTHER, state } });
      return lines;
    };
    const drawn = (rig: Rig, state: string) => until(() => presses(rig)[0]?.standing.state === state && presses(rig)[0]!.lines !== null, `the press, ${state}`);
    const isCancel = (what: string) => what.endsWith('/cancel');
    const cancelledThere = (rig: Rig, press: string) => {
      rig.hub.presses.set(press, { record: 't1', parts: 1, fate: { key: press, state: 'answered', at: AT, end: 'cancelled' } });
      rig.hub.sockets.at(-1)!.hint({ t: 'press', machine: STUDIO, key: press });
    };

    it('pressed before a sign-out here, and taken back after the sign-in', async () => {
      const rig = start();
      await ready(rig);
      const pressed = await done(rig);
      const [press] = rig.hub.presses.keys();
      rig.hub.presses.get(press!)!.lines = [pressed];
      rig.standing.is = 'out';
      rig.session.set(null);
      await until(() => file() === null, 'the file erased');
      rig.standing.is = 'in';
      rig.session.set(signedIn());
      await ready(rig);
      await drawn(rig, 'waiting');
      await rig.store.cancel(STUDIO, press!);
      expect(await told(rig)).toMatchObject({ press, name: 'studio', record: 't1', title: 'Title of t1', lines: [pressed], at: AT, fate: { end: 'cancelled' } });
      expect(rig.store.told(press!)).toBe(true);
      await until(() => file()!.acts.length === 0, 'the act forgotten');
    });

    it('pressed on another Mac: on this one’s disk before the cancel leaves, and given here', async () => {
      const rig = start();
      const [pressed] = elsewhere(rig);
      await ready(rig);
      await drawn(rig, 'waiting');
      let kept: ReturnType<typeof file> = null;
      rig.hub.instead = (what) => {
        if (isCancel(what)) kept = file();
        return null;
      };
      await rig.store.cancel(STUDIO, OTHER);
      expect(kept!.acts).toMatchObject([{ press: OTHER, lines: [pressed], back: 'added' }]);
      expect(await told(rig)).toMatchObject({ press: OTHER, lines: [pressed] });
      expect(await told(rig)).not.toHaveProperty('back');
    });

    it('pressed here and taken back on another Mac: forgotten here, with nothing told and nothing drawn', async () => {
      const rig = start();
      await ready(rig);
      await done(rig);
      cancelledThere(rig, [...rig.hub.presses.keys()][0]!);
      await until(() => file()!.acts.length === 0, 'the act forgotten');
      await beat();
      expect(rig.store.held().untold).toEqual([]);
      expect(presses(rig)).toEqual([]);
    });

    it('not where the disk does not take them: no cancel is sent', async () => {
      const files = orgFiles({ userData, log: () => {} });
      const rig = start(standInHub(), { more: { files: { ...files, write: async () => Promise.reject(new Error('disk full')) } } });
      elsewhere(rig);
      await ready(rig);
      await drawn(rig, 'waiting');
      await expect(rig.store.cancel(STUDIO, OTHER)).rejects.toThrow(/not taken back/);
      expect(rig.hub.asked.filter(isCancel)).toEqual([]);
    });

    it('not once its Mac has it: one pressed elsewhere leaves the file, and its refusal is not this device’s to tell', async () => {
      const rig = start();
      const [pressed] = elsewhere(rig);
      await ready(rig);
      await drawn(rig, 'waiting');
      rig.hub.presses.get(OTHER)!.fate = { key: OTHER, state: 'handed' };
      await rig.store.cancel(STUDIO, OTHER);
      await until(() => file()!.acts.length === 0, 'the act forgotten');
      rig.verdict('t1', stale, pressed as ReturnType<typeof line>);
      await until(() => presses(rig).every((press) => press.standing.state === 'answered'), 'the verdict read');
      await beat();
      expect(rig.store.held().untold).toEqual([]);
    });

    it('nor of one of this device’s own, which stays kept with no mark and is told when refused', async () => {
      const rig = start();
      await ready(rig);
      const pressed = await done(rig);
      const [press] = rig.hub.presses.keys();
      rig.hub.presses.get(press!)!.fate = { key: press!, state: 'handed' };
      await rig.store.cancel(STUDIO, press!);
      await until(() => file()!.acts[0]?.back === undefined && file(), 'the mark gone');
      expect(file()!.acts).toMatchObject([{ press, lines: [pressed] }]);
      rig.verdict('t1', stale, pressed);
      expect(await told(rig)).toMatchObject({ press, fate: { receipt: { verdict: 'stale' } } });
    });

    it('where the cancel’s answer was lost: asked for, and given once the hub says it had it', async () => {
      const rig = start();
      const [pressed] = elsewhere(rig);
      await ready(rig);
      await drawn(rig, 'waiting');
      rig.hub.instead = (what) => {
        if (!isCancel(what)) return null;
        rig.hub.presses.set(OTHER, { record: 't1', parts: 1, fate: { key: OTHER, state: 'answered', at: AT, end: 'cancelled' } });
        return new Error('cut');
      };
      await expect(rig.store.cancel(STUDIO, OTHER)).rejects.toThrow();
      expect(await told(rig)).toMatchObject({ press: OTHER, lines: [pressed], fate: { end: 'cancelled' } });
    });

    it.each([
      ['had it: they are given at the next start', true],
      ['never had it: the mark goes, and one taken back elsewhere later is not given', false],
    ])('over a restart before the cancel is answered, where the hub %s', async (_what, arrives) => {
      const rig = start();
      const [pressed] = elsewhere(rig);
      await ready(rig);
      await drawn(rig, 'waiting');
      rig.hub.instead = (what) => {
        if (arrives && isCancel(what)) rig.hub.presses.set(OTHER, { record: 't1', parts: 1, fate: { key: OTHER, state: 'answered', at: AT, end: 'cancelled' } });
        return what.includes('/presses/') ? new Error('cut') : null;
      };
      await expect(rig.store.cancel(STUDIO, OTHER)).rejects.toThrow();
      await rig.store.close();
      expect(file()!.acts).toMatchObject([{ press: OTHER, back: 'added' }]);
      rig.hub.instead = () => null;
      const next = start(rig);
      await ready(next);
      if (arrives) return expect(await told(next)).toMatchObject({ press: OTHER, lines: [pressed] });
      await until(() => file()!.acts.length === 0, 'the act forgotten');
      cancelledThere(next, OTHER);
      await until(() => presses(next).length === 0, 'the take-back read');
      expect(next.store.held().untold).toEqual([]);
    });
  });

  it('is not taken for this Mac, for a kind not read, or for a record its copy does not hold', async () => {
    const rig = start();
    await ready(rig);
    const asked = rig.hub.asked.length;
    for (const change of [{ machine: LOCAL }, { kind: 'message' }, { record: 't9' }, { lines: [] }]) expect(await rig.store.press({ ...act(line()), ...change })).toMatchObject({ sent: 'no' });
    expect(rig.hub.asked).toHaveLength(asked);
    expect(file()).toBeNull();
  });

  it('of unknown arrival stays so, is kept, and goes as the same press when sent again', async () => {
    const rig = start();
    await ready(rig);
    const pressed = line();
    rig.hub.instead = (what) => (what.includes('/presses') ? new Error('no route') : null);
    const sent = await rig.store.press(act(pressed));
    expect(sent.sent).toBe('unknown');
    await beat();
    expect(rig.store.held().untold).toEqual([]);
    expect(file()!.acts).toHaveLength(1);
    expect(rig.store.held().machines[0]!.kinds[0]!.presses).toMatchObject([{ standing: { state: 'unknown' }, lines: [pressed] }]);
    rig.hub.instead = () => null;
    rig.store.again(sent.sent === 'unknown' ? sent.press : '');
    await until(() => rig.hub.presses.size === 1, 'the press taken');
    expect([...rig.hub.presses.keys()]).toEqual([sent.sent === 'unknown' ? sent.press : '']);
    rig.verdict('t1', applied, pressed);
    await until(() => file()!.acts.length === 0, 'the act forgotten');
  });
});

describe('after a restart', () => {
  it('a refusal that came while the app was closed is told once, with its note, though its lines are erased at the hub', async () => {
    const rig = start();
    await ready(rig);
    const pressed = await done(rig);
    await rig.store.close();
    rig.verdict('t1', { verdict: 'closed', state: 'done' }, pressed);
    const next = start(rig);
    const [told] = await until(() => next.store.held().untold.length > 0 && next.store.held().untold, 'the refusal told');
    expect(told).toMatchObject({ lines: [{ text: 'the note' }], fate: { receipt: { verdict: 'closed' } } });
    next.store.told(told!.press);
    await next.store.close();
    expect(file()!.acts).toEqual([]);
  });

  it('a refusal is told though a task’s record will not read', async () => {
    const rig = start();
    await ready(rig);
    const pressed = await done(rig);
    await rig.store.close();
    rig.verdict('t1', stale, pressed);
    rig.hub.instead = (what) => (what.endsWith('/records') ? new Response('{}', { status: 500, headers: { 'x-desk-build': 't' } }) : null);
    const next = start(rig);
    const [told] = await until(() => next.store.held().untold.length > 0 && next.store.held().untold, 'the refusal told');
    expect(told).toMatchObject({ fate: { receipt: { verdict: 'stale' } } });
  });

  it('one the hub knows nothing of is told as not applied, but not before the hub could no longer take it', async () => {
    const rig = start();
    await ready(rig);
    await done(rig);
    await rig.store.close();
    rig.hub.presses.clear(); // as if killed before it was sent
    const next = start(rig);
    await ready(next);
    await beat();
    expect(next.store.held().untold).toEqual([]);
    next.clock.ahead = MISS_COUNTS_MS;
    next.hub.sockets.at(-1)!.hint({ t: 'store', machine: STUDIO, kinds: ['task'] });
    const [told] = await until(() => next.store.held().untold.length > 0 && next.store.held().untold, 'the act told');
    expect(told).toMatchObject({ fate: null, title: 'Title of t1', lines: [{ text: 'the note' }] });
  });

  it('one the hub knows nothing of goes silently where its task is closed, and one applied leaves no entry', async () => {
    const rig = start();
    await ready(rig);
    const pressed = await done(rig);
    await rig.store.close();
    rig.hub.presses.clear();
    rig.hub.records.set('t1', taskRead('t1', { state: 'done' }));
    const next = start(rig, {});
    next.clock.ahead = MISS_COUNTS_MS;
    await until(() => file()!.acts.length === 0, 'the act forgotten');
    expect(next.store.held().untold).toEqual([]);

    rig.hub.records.set('t1', taskRead('t1'));
    next.hub.sockets.at(-1)!.hint({ t: 'store', machine: STUDIO, kinds: ['task'] });
    await until(() => next.store.held().records[0]!.records[0]!.digest === taskRead('t1').digest, 'the task open again');
    const second = await done(next);
    await next.store.close();
    rig.verdict('t1', applied, second);
    const last = start(rig);
    await until(() => file()!.acts.length === 0, 'the act forgotten');
    expect(last.store.held().untold).toEqual([]);
    expect(pressed.key).not.toBe(second.key);
  });
});

describe('a Mac whose link does not list the kind', () => {
  it('shows none of its copy and takes no act: while linked, once offline, and after a restart; one never heard is taken at its copy’s word', async () => {
    const rig = start();
    expect((await ready(rig)).machines[0]!.kinds[0]!.status.on).toBe(true);
    expect(file()).toBeNull();
    rig.says.kinds = []; // the link is up, and the daemon lists no kind
    rig.says.tell();
    const off = (of: Rig) => until(() => ((h) => (h.machines[0]?.kinds[0]?.status.on === false && h.records[0]!.records.length === 0 ? h : null))(of.store.held()), 'the kind off');
    await off(rig);
    expect(await until(() => rig.changes.find((c) => c.records?.[0]?.drop.length), 'the windows told')).toMatchObject({ records: [{ drop: ['t1'] }] });
    expect(await rig.store.press(act(line()))).toMatchObject({ sent: 'no' });
    rig.says.kinds = null; // offline
    rig.says.tell();
    await beat();
    await off(rig);
    await rig.store.close();
    const next = start(rig);
    await until(() => next.store.held().machines[0]?.kinds[0]?.loading === false, 'the copy read');
    await off(next);
    next.says.kinds = ['task'];
    next.says.tell();
    await until(() => next.store.held().records[0]!.records.length === 1, 'its tasks back');
    await until(() => file()!.kinds[STUDIO]!.length === 1, 'its last word kept');
  });
});

it('says, while the hub is down, what other Macs last said they send, and nothing where none sends', async () => {
  const over = standInHub();
  over.hub.instead = () => new Error('no route');
  const rig = start(over, { says: [] });
  await until(() => file()?.kinds[STUDIO]?.length === 0 && rig.store.held().connection.state === 'down', 'the hub down');
  expect(rig.store.held().connection).not.toHaveProperty('kinds');
  rig.says.kinds = ['task'];
  rig.says.tell();
  await until(() => rig.changes.some((c) => c.connection?.state === 'down' && c.connection.kinds?.includes('task')), 'the windows told');
  rig.says.kinds = null; // its link down too: its last word stands
  rig.says.tell();
  expect(rig.store.held().connection).toMatchObject({ state: 'down', cause: 'unreachable', kinds: ['task'] });
});

it('forgets the last word of a Mac the hub’s list names no more, unless a link to it stands', async () => {
  const over = standInHub();
  const rig = start(over, { says: ['task'] });
  await ready(rig);
  await until(() => file()?.kinds[STUDIO]?.length === 1, 'its word kept');
  over.hub.machines = over.hub.machines.filter((m) => m.ref !== STUDIO);
  const reread = async () => {
    const { length } = rig.hub.asked;
    rig.hub.sockets.at(-1)!.close(1006); // the feed opened again reads the list again
    await until(() => rig.hub.asked.slice(length).includes('GET machines'), 'the list read again');
    await beat();
  };
  await reread();
  expect(rig.store.held().machines).toEqual([]);
  expect(file()!.kinds, 'linked: the list may be behind').toEqual({ [STUDIO]: ['task'] });
  rig.says.kinds = null;
  rig.says.tell();
  await reread();
  await until(() => Object.keys(file()!.kinds).length === 0, 'its word forgotten');
  over.hub.instead = () => new Error('no route');
  await rig.store.close();
  const next = start(over);
  await until(() => next.store.held().connection.state === 'down', 'the hub down');
  expect(next.store.held().connection).not.toHaveProperty('kinds');
});

it('keeps what a link said while the hub was down', async () => {
  const over = standInHub();
  over.hub.instead = () => new Error('no route');
  const rig = start(over, { says: [] });
  await until(() => file()?.kinds[STUDIO]?.length === 0, 'the link’s word kept');
  rig.says.kinds = null;
  rig.says.tell();
  rig.hub.instead = () => null;
  await until(() => rig.store.held().machines[0]?.kinds[0]?.loading === false, 'the copy read', 10_000);
  expect(rig.store.held()).toMatchObject({ machines: [{ kinds: [{ status: { on: false } }] }], records: [{ records: [] }] });
}, 15_000);

it('keeps what a link said while no client ran: the hub’s sign-in ended, and the file not read yet', async () => {
  const over = standInHub();
  const rig = start(over, { says: ['task'] });
  await ready(rig);
  await until(() => file()?.kinds[STUDIO]?.length === 1, 'the link’s word kept');
  rig.session.set(signedIn({}, null));
  rig.says.kinds = [];
  rig.says.tell();
  rig.says.kinds = null;
  rig.says.tell();
  await until(() => file()!.kinds[STUDIO]!.length === 0, 'its newer word kept');
  await rig.store.close();

  // The disk says it sends tasks, and a link says otherwise before the file has read.
  const again = start(over, { says: ['task'] });
  await until(() => file()!.kinds[STUDIO]!.length === 1, 'its word kept');
  await again.store.close();
  const files = orgFiles({ userData, log: () => {} });
  let fails = 1;
  const next = start(over, { says: ['task'], more: { files: { ...files, text: async (name) => (fails-- > 0 ? Promise.reject(new Error('EIO')) : files.text(name)) } } });
  await beat();
  next.says.kinds = [];
  next.says.tell();
  next.says.kinds = null;
  next.says.tell();
  await ready(next);
  expect(next.store.held()).toMatchObject({ machines: [{ kinds: [{ status: { on: false } }] }], records: [{ records: [] }] });
  await next.store.close();
  expect(file()!.kinds[STUDIO]).toEqual([]);
}, 15_000);

it('closed while its file is being read, still keeps what a link said meanwhile', async () => {
  const over = standInHub();
  const first = start(over, { says: ['task'] });
  await until(() => file()?.kinds[STUDIO]?.length === 1, 'the link’s word kept');
  await first.store.close();
  const files = orgFiles({ userData, log: () => {} });
  let read!: () => void;
  const next = start(over, { more: { files: { ...files, text: (name) => new Promise((resolve) => void (read = () => resolve(files.text(name)))) } } });
  await until(() => read !== undefined, 'the file being read');
  next.says.kinds = [];
  next.says.tell();
  const closed = next.store.close();
  read();
  await closed;
  expect(file()!.kinds[STUDIO]).toEqual([]);
});

it('writes no record of another Mac to the disk', async () => {
  const over = standInHub();
  over.hub.records.set('t1', taskRead('t1', { body: 'WORDS-OF-THE-AGENT' }));
  over.hub.records.set('t2', taskRead('t2', { title: 'TITLE-NOT-PRESSED' }));
  const rig = start(over, { says: ['task'] });
  expect(JSON.stringify(await ready(rig))).toContain('WORDS-OF-THE-AGENT');
  await done(rig);
  const written = onDisk();
  expect(written).toContain('Title of t1');
  expect(written).not.toMatch(/WORDS-OF-THE-AGENT|TITLE-NOT-PRESSED/);
});

describe('a Mac whose tasks cannot be read there', () => {
  it('is said so of its tasks alone, to a window that asks and to those that hold it, and no more once they can', async () => {
    const rig = start(standInHub(), { says: ['task'] });
    await ready(rig);
    const unread = () => rig.store.held().machines[0]!.kinds.map((kind) => [kind.kind, kind.unread]);
    expect(unread()).toEqual([['task', undefined]]);
    rig.says.unread = { since: AT };
    rig.says.tell();
    expect(unread()).toEqual([['task', { since: AT }]]);
    expect(rig.changes.at(-1)!.machines?.[0]!.kinds[0]!.unread).toEqual({ since: AT });
    rig.says.unread = null;
    rig.says.tell();
    expect(unread()).toEqual([['task', undefined]]);
  });
});
