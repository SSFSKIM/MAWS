// RW10 X8 (docs/protocol/whose-session.md): what a device is told of the sessions the machine's index keeps, each piece
// judged on the session it came from. The `attention` feed and `session.search`, asked with `terminal: true` and not,
// over a real sealed channel; terminal sessions as sminos reports them on RL10. Who gets what at every grade, a session
// closed to a member meanwhile, one engine session id two processes hold in turn, and a session that goes to the
// background with a request open.
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { SESSION_SEARCH_LIMIT } from '@shared/ipc/schema/session';
import { Index } from '../../src/services/index/index';
import { registerIndexHandlers } from '../../src/services/index/register';
import type { Access, Share } from '../../src/endpoint/sources';
import { whose } from '../../src/endpoint/whose-session';
import type { Placement } from '../../src/endpoint/targets';
import { summary, tempDir } from '../support/index-fixture';
import { evs, laneAMember, makeOrg, of, openRemote, sleep, sminos, snapshot, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

/** The engine session a terminal holds, and the app session the index keeps its record under. */
const E = '5eed0000-0000-4000-8000-0000000000e1';
const P = 'app-term';
/** What it is called once it has moved to the background. */
const NEXT = '5eed0000-0000-4000-8000-0000000000e2';
/** A session MAWS runs, and its app session. */
const RUN = '5eed0000-0000-4000-8000-0000000000d1';
const APP = 'app-run';
const AT = '2026-12-30T10:00:00.000Z';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
let answering: NodeJS.Timeout | undefined;
afterEach(() => (clearInterval(answering), stopAll(started)));
afterAll(() => stopAll(started));

type Item = Record<string, unknown>;
type Policy = { access?: Access; shares?: Share[] };
const NOBODY: Policy = { access: 'private', shares: [] };
const base = (id: string, group: string, session: string | null, kind: string): Item => ({
  id, appSessionId: group, sessionId: session, kind, request: { requestId: id, toolUseId: `tu-${id}`, taskId: null, agentId: null }, summary: `${kind} ${id}`, createdAt: AT, state: 'pending', stateChangedAt: AT, expiresAt: null,
});
/** What a terminal's bridge asks, as the machine lists it: under the index's app session. */
const asked = (name: string, kind = 'permission', session = E): Item => base(`lane-a:${session}:${name}`, P, session, kind);
/** The same as a device that asked for it is sent it. */
const listed = (item: Item, address: string): Item => ({ ...item, appSessionId: address });

/** `says`: what this machine's sminos states of a session it has dropped, by its id (nothing said of one: no answer); absent, it states none. */
async function machine(terminals: Record<string, Policy & { launch?: string }> = { [E]: {} }, says?: Record<string, object>) {
  const f = await startEndpoint(org, started, { subscriptions: { recheckRetryMs: [50] }, sheetBindings: { ready: () => true, of: () => null } });
  const groups = new Map<string, { items: Item[]; launches: Record<string, string> }>();
  const all = () => [...groups.values()];
  f.spine.handle('attention.list', () => all().flatMap((g) => g.items));
  f.spine.handle('attention.snapshot', () => ({ items: all().flatMap((g) => g.items), silent: [], launches: Object.assign({}, ...all().map((g) => g.launches)) as Record<string, string> }));
  f.spine.set(P, E, { appId: P });
  f.spine.set(APP, RUN, { appId: APP });
  const frame = (session: string, { launch = 'L1', ...policy }: Policy & { launch?: string }) => laneAMember({ session, launch, policyRev: 1, ...policy });
  const s = await sminos(f, Object.entries(terminals).map(([session, policy]) => frame(session, policy)), says === undefined ? [] : ['ownership']);
  const asks: string[] = [];
  let read = 0;
  if (says !== undefined) {
    answering = setInterval(() => {
      for (; read < s.received.length; read += 1) {
        const { t, id, session } = s.received[read] as { t: string; id: string; session: string };
        if (t !== 'ownership?') continue;
        asks.push(session);
        if (says[session] !== undefined) s.send({ t: 'ownership', id, session, standing: 'ended', reason: 'replaced', named: [], machines: [], ...says[session] });
      }
    }, 2);
  }
  return {
    asks,
    unlink: () => s.close(),
    f,
    /** The group's items now, each raised under `launch`; told, where `tell`. */
    set(group: string, items: Item[], launch: string | null = 'L1', tell = true): void {
      const launches = launch === null ? {} : Object.fromEntries(items.map((item) => [item.id as string, launch]));
      if (items.length === 0) groups.delete(group);
      else groups.set(group, { items, launches });
      if (tell) f.host.emitMachine('attention.changed', { appSessionId: group, items, silent: [], ...(launch !== null && { launches }) });
    },
    member: (session: string, policy: Policy & { launch?: string }) => s.send({ t: 'member', ...frame(session, policy) }),
    left: (session: string) => s.send({ t: 'member', session, gone: true }),
    run: (policy: Policy, session = RUN, app = APP) => f.records.set({ lane: 'B', session, owners: ['@machine'], ...policy }, app),
    /** sminos holds no record of it any more. */
    dropped(session: string): void {
      f.records.map.delete(session);
      f.records.set({ lane: 'B', session: 'another', owners: ['@machine'], ...NOBODY });
    },
    /** The index's record of the group names another engine session, as a move does. */
    names(group: string, session: string, more: Record<string, unknown> = {}): void {
      f.host.emitMachine('session.changed', { record: f.spine.set(group, session, { appId: group, ...more }), cause: 'facts', revision: 2 });
    },
  };
}
const to = (member: string, grade: Share['grade']): Policy => ({ access: 'private', shares: [{ member, grade }] });

async function feed(r: Remote, how: { terminal?: true; credit?: number; sub?: string } = { terminal: true }): Promise<Msg & { body: Record<string, unknown> }> {
  const [from, sub] = [r.inbox.length, how.sub ?? 'att'];
  await r.channel.send({ t: 'sub', sub, feed: 'attention', cursor: null, credit: how.credit ?? 4 * 1024 * 1024, ...(how.terminal && { terminal: true }) });
  expect(await waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), 'the feed’s answer', from)).toMatchObject({ t: 'subbed' });
  return (await snapshot(r, sub, from)) as never;
}
const bodies = (r: Remote) => evs(r, 'att').map((e) => e.body);
async function searched(r: Remote, input: Record<string, unknown>): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name: 'session.search', input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, 'the search’s answer');
}
async function search(r: Remote, input: Record<string, unknown>): Promise<unknown[]> {
  const result = await searched(r, input);
  expect(result).toMatchObject({ ok: true });
  return (result.output as { hits: unknown[] }).hits;
}
const settle = () => sleep(60);

describe('a terminal session, to a device that asks for them', () => {
  it('tells a list-only reader nothing of a private index job or a failure, on an older device too', async () => {
    const dir = tempDir('whose-index-');
    const index = new Index(join(dir.path, 'index.db'));
    try {
      const m = await machine({ [E]: to(org.B, 'list') });
      registerIndexHandlers(index, m.f.spine.bus as never);
      const s = summary({ sessionId: E as SessionId, customTitle: 'needle' });
      const { appId } = index.sessions.upsertFromSummary(s).record;
      const b = await openRemote(m.f, org.b1, org.B);
      const empty = async () => {
        for (const input of [{ query: 'needle', terminal: true, places: true }, { query: 'needle' }]) {
          expect(await searched(b, input)).toMatchObject({ ok: true, output: { hits: [], indexing: false, incomplete: false } });
        }
      };
      await empty();
      index.sessionSearch.fail(appId, s.sessionId, s.size, s.mtimeMs);
      await empty();
    } finally {
      index.close();
      dir.dispose();
    }
  });

  it('rechecks whose indexing it reports even when there were no hits', async () => {
    const m = await machine({ [E]: to(org.B, 'view') });
    const b = await openRemote(m.f, org.b1, org.B);
    let release!: () => void;
    const running = new Promise<void>((resolve) => { release = resolve; });
    let began!: () => void;
    const reading = new Promise<void>((resolve) => { began = resolve; });
    m.f.spine.handle('session.search', async (input) => {
      const indexing = (input as { within: { session: string }[] }).within.some((p) => p.session === E);
      began();
      await running;
      return { hits: [], indexing, incomplete: false };
    });
    const pending = searched(b, { query: 'needle', terminal: true, places: true });
    await reading;
    m.member(E, to(org.B, 'list'));
    await until(() => m.f.endpoint.rl10.members.get(E)?.shares?.[0]?.grade === 'list', 'list alone');
    release();
    expect(await pending).toMatchObject({ output: { hits: [], indexing: false, incomplete: false } });
  });

  it('sends a place only with its own conversation’s words, to a reader who still views it on that launch', async () => {
    const m = await machine({ [E]: to(org.B, 'view') });
    const b = await openRemote(m.f, org.b1, org.B);
    const place = { conversation: E, message: 'where', words: 'needle' };
    const input = { query: 'needle', terminal: true, places: true };
    const answer = { hits: [{ appSessionId: P, snippet: 'a needle', sessionId: E, place }], indexing: false, incomplete: false };
    m.f.spine.handle('session.search', () => answer);
    expect(await search(b, input)).toEqual([{ appSessionId: E, lane: 'A', snippet: 'a needle', place }]);
    expect(await search(b, { query: 'needle', terminal: true })).toEqual([{ appSessionId: E, lane: 'A', snippet: 'a needle' }]);
    let release!: () => void;
    const running = new Promise<void>((resolve) => { release = resolve; });
    let asked!: () => void;
    const reading = new Promise<void>((resolve) => { asked = resolve; });
    m.f.spine.handle('session.search', async () => { asked(); await running; return answer; });
    const pending = search(b, input);
    await reading;
    m.member(E, { ...to(org.B, 'view'), launch: 'L2' });
    await until(() => m.f.endpoint.rl10.members.get(E)?.launch === 'L2', 'another launch holds it');
    release();
    expect(await pending).toEqual([]);
    expect(await search(b, input)).toHaveLength(1);
    m.member(E, { access: 'listed', launch: 'L2' });
    await until(() => m.f.endpoint.rl10.members.get(E)?.access === 'listed', 'list alone');
    expect(await search(b, input)).toEqual([]);
  });

  it('its requests come under the id it is listed by, with the launch that raised them, and leave as they are settled', async () => {
    const m = await machine();
    m.set(P, [asked('r1'), asked('r2', 'plan')], 'L1', false);
    const a = await openRemote(m.f, org.a1, org.A);
    const [one, two, three] = [asked('r1'), asked('r2', 'plan'), asked('r3', 'question')].map((item) => listed(item, E));
    expect((await feed(a)).body).toEqual({ items: [one, two], silent: [], terminal: true, launches: { [one.id as string]: 'L1', [two.id as string]: 'L1' }, groups: { [one.id as string]: P, [two.id as string]: P } });
    m.set(P, [asked('r2', 'plan'), asked('r3', 'question')]);
    m.set(P, []);
    await until(() => evs(a, 'att').at(-1)?.body !== undefined && JSON.stringify(bodies(a).at(-1)) === JSON.stringify({ appSessionId: P, items: [], silent: [], launches: {} }), 'the settled list');
    for (const body of bodies(a).slice(0, -1)) expect(body).toEqual({ appSessionId: P, items: [two, three], silent: [], launches: { [two.id as string]: 'L1', [three.id as string]: 'L1' } });
  });

  it('a failed turn of its conversation too, which no launch raised', async () => {
    const m = await machine();
    const failed = base(`${P}:error:t1`, P, E, 'error');
    m.set(P, [failed], null, false);
    const a = await openRemote(m.f, org.a1, org.A);
    expect((await feed(a)).body).toMatchObject({ items: [listed(failed, E)], launches: {} });
  });

  it('its sheet’s question and its blocking task’s mark come under that id as well', async () => {
    const m = await machine();
    const question = base(`sheet:${E}:q1`, P, E, 'async_input');
    const mark = base('board:t1', P, E, 'async_input');
    m.set(P, [question, mark], null, false);
    const a = await openRemote(m.f, org.a1, org.A, { capabilities: ['rl2.sheet'] });
    expect((await feed(a)).body).toEqual({ items: [listed(question, E), listed(mark, E)], silent: [], terminal: true, launches: {}, groups: { [question.id as string]: P, [mark.id as string]: P } });
    const older = await openRemote(m.f, org.a1, org.A, { capabilities: ['rl2.sheet'] });
    expect((await feed(older, {})).body, 'as before, to one that doesn’t ask').toEqual({ items: [question, mark], silent: [] });
  });

  it('is told of to whoever views it, and to nobody below: at every grade, in the feed and in a search', async () => {
    const m = await machine({ [E]: NOBODY });
    m.set(P, [asked('r1')], 'L1', false);
    m.f.spine.handle('session.search', () => ({ hits: [{ appSessionId: P, snippet: 'its words', sessionId: E }], indexing: false, incomplete: false }));
    const b = await openRemote(m.f, org.b1, org.B);
    expect((await feed(b)).body).toMatchObject({ items: [] });
    const hit = { appSessionId: E, snippet: 'its words', lane: 'A' };
    const table: Array<[string, Policy, boolean]> = [
      ['org-view', { access: 'org-view' }, true], ['nothing', NOBODY, false], ['org-converse', { access: 'org-converse' }, true], ['listed', { access: 'listed' }, false],
      ['view', to(org.B, 'view'), true], ['list', to(org.B, 'list'), false], ['converse', to(org.B, 'converse'), true], ['another’s share', to(org.C, 'approve'), false], ['approve', to(org.B, 'approve'), true],
    ];
    for (const [name, policy, sees] of table) {
      const from = evs(b, 'att').length;
      m.member(E, policy);
      await until(() => evs(b, 'att').length > from, `the feed at ${name}`);
      expect([name, (bodies(b).at(-1) as { items: Item[] }).items]).toEqual([name, sees ? [listed(asked('r1'), E)] : []]);
      expect([name, await search(b, { query: 'words', terminal: true })]).toEqual([name, sees ? [hit] : []]);
      expect([name, await search(b, { query: 'words' })], 'to a device that doesn’t ask').toEqual([name, []]);
    }
    // whose it is, though they hold no share of it
    const a = await openRemote(m.f, org.a1, org.A);
    expect(await search(a, { query: 'words', terminal: true })).toEqual([hit]);
  });

  it('says nothing to a member who may only list it: no frame at any change, and the same answers as for no session', async () => {
    const m = await machine({ [E]: to(org.B, 'list') });
    m.f.spine.handle('session.search', () => ({ hits: [{ appSessionId: P, snippet: 'its words', sessionId: E }], indexing: false, incomplete: false }));
    const b = await openRemote(m.f, org.b1, org.B);
    expect((await feed(b)).body).toEqual({ items: [], silent: [], terminal: true, launches: {}, groups: {} });
    m.set(P, [asked('r1')]);
    m.set(P, [asked('r2')]);
    m.set(P, []);
    await settle();
    expect(of(b, 'att').filter((x) => x.t === 'ev' || x.t === 'ended')).toEqual([]);
    expect(await search(b, { query: 'words', terminal: true })).toEqual([]);
  });

  it('is taken back, unread, when it is closed to the member while it waits to be sent', async () => {
    const m = await machine({ [E]: to(org.B, 'view') });
    const b = await openRemote(m.f, org.b1, org.B);
    await feed(b, { terminal: true, credit: 1 }); // the snapshot spent it: the next output is queued
    m.set(P, [asked('r1')]);
    await settle();
    m.member(E, NOBODY);
    await until(() => m.f.endpoint.rl10.members.get(E)?.access === 'private', 'the record closed');
    await settle();
    await b.channel.send({ t: 'credit', sub: 'att', bytes: 1024 * 1024 });
    await settle();
    expect(bodies(b)).toEqual([]);
  });
});

// RW10 G1: `attention.request`, what a card of a session no window has open is drawn from and answered by
describe('one of its requests, read on its own', () => {
  it('goes to who may view the session that asked, while the launch that asked is the one there; anything else reads as no such request', async () => {
    const m = await machine({ [E]: to(org.B, 'view') });
    m.set(P, [asked('r1')], 'L1', false);
    let launch: string | null = 'L1';
    const event = { kind: 'permission.requested', id: 'v1', sessionId: E as string | null };
    const held = () => ({ event, asked: { tool: 'Bash', launch, inputSha256: 'a'.repeat(64) } });
    m.f.spine.handle('attention.request', (input) => ((input as { requestId: string }).requestId === 'r1' ? held() : { event: null }));
    const b = await openRemote(m.f, org.b1, org.B);
    const read = async (r: Remote, requestId = 'r1', app = P) => {
      const id = `r${Math.random()}`;
      await r.channel.send({ t: 'call', id, name: 'attention.request', input: { appSessionId: app, requestId } });
      return (await waitFor(r, (x) => x.t === 'result' && x.id === id, 'the request’s view')) as Msg;
    };
    const none = { ok: true, output: { event: null } };
    expect(await read(b)).toMatchObject({ ok: true, output: held() });
    expect(await read(b, 'r9')).toMatchObject(none);
    for (const other of ['L0', null]) {
      launch = other;
      expect([other, (await read(b)).output]).toEqual([other, { event: null }]);
    }
    launch = 'L1';
    m.names(P, NEXT, { describes: E });
    expect(await read(b), 'its session moved to the background with it open').toMatchObject({ ok: true, output: held() });
    m.member(E, NOBODY);
    await until(() => m.f.endpoint.rl10.members.get(E)?.access === 'private' && m.f.endpoint.rl10.members.get(E)?.shares?.length === 0, 'the record closed');
    expect(await read(b)).toMatchObject(none);
  });
});

describe('a device that doesn’t ask', () => {
  it('is told of the sessions MAWS runs, as before, and of no terminal session', async () => {
    const m = await machine({ [E]: { access: 'org-converse' } });
    m.run({ access: 'org-view' });
    const own = base('att-r1', APP, RUN, 'permission');
    m.set(P, [asked('r1')], 'L1', false);
    m.set(APP, [own], null, false);
    const b = await openRemote(m.f, org.b1, org.B);
    expect((await feed(b, {})).body).toEqual([own]);
    m.set(P, [asked('r2')]);
    m.set(APP, []);
    await until(() => evs(b, 'att').length > 0, 'the change of its session');
    await settle();
    expect(bodies(b)).toEqual([{ appSessionId: APP, items: [] }]);
  });
});

describe('one engine session id, two sessions in turn', () => {
  it('a request goes to those who may see the launch that raised it, never to those of the one that took the id over', async () => {
    const m = await machine({ [E]: { ...to(org.C, 'view'), launch: 'L1' } });
    m.set(P, [asked('r1')], 'L1', false);
    const b = await openRemote(m.f, org.b1, org.B);
    expect((await feed(b)).body).toMatchObject({ items: [] });
    // the terminal closed and another took the conversation up, shared with B: sminos says so before the machine's own
    // list has dropped what the first one asked
    m.member(E, { ...to(org.B, 'view'), launch: 'L2' });
    await until(() => m.f.endpoint.rl10.members.get(E)?.launch === 'L2', 'the second launch');
    await settle();
    expect(bodies(b)).toEqual([]);
    m.set(P, [asked('r1')], 'L2'); // the second asks, under the same request id
    await until(() => evs(b, 'att').length > 0, 'the second launch’s request');
    expect(bodies(b)).toEqual([{ appSessionId: P, items: [listed(asked('r1'), E)], silent: [], launches: { [asked('r1').id as string]: 'L2' } }]);
  });

  it('what MAWS’s own process asked is no request of the terminal that holds the id now, nor the other way round', async () => {
    const m = await machine({ [RUN]: { access: 'org-view' } });
    m.set(APP, [base('att-r1', APP, RUN, 'permission'), base(`${APP}:interrupted:x`, APP, RUN, 'interrupted')], null, false);
    m.set(P, [asked('r1')], 'L1', false);
    m.run({ access: 'org-view' }, E, P); // the terminal's id, run by MAWS now
    const b = await openRemote(m.f, org.b1, org.B);
    expect((await feed(b)).body).toMatchObject({ items: [] });
  });

  it('is one session: found under two records of the index, its hit comes once', async () => {
    const m = await machine();
    m.f.spine.handle('session.search', () => ({ hits: [{ appSessionId: P, snippet: 'one', sessionId: E }, { appSessionId: 'app-twin', snippet: 'two', sessionId: E }], indexing: false, incomplete: false }));
    m.f.spine.set('app-twin', NEXT, { appId: 'app-twin', describes: E });
    const a = await openRemote(m.f, org.a1, org.A);
    expect(await search(a, { query: 'o', terminal: true })).toEqual([{ appSessionId: E, snippet: 'one', lane: 'A' }]);
  });
});

describe('a session that moves to the background with a request open', () => {
  it('the request stays with the terminal that asked, whoever may see the session it became', async () => {
    const m = await machine({ [E]: to(org.B, 'view'), [NEXT]: to(org.C, 'view') });
    m.set(P, [asked('r1')], 'L1', false);
    const b = await openRemote(m.f, org.b1, org.B);
    expect((await feed(b)).body).toMatchObject({ items: [listed(asked('r1'), E)] });
    m.names(P, NEXT, { describes: E });
    await settle();
    expect(bodies(b), 'still theirs, and still the terminal’s').toEqual([]);
    m.left(E); // sminos drops the terminal: nobody can be shown to see what it asked
    await until(() => evs(b, 'att').length === 1, 'the request withdrawn');
    expect(bodies(b)).toEqual([{ appSessionId: P, items: [], silent: [], launches: {} }]);
  });

  it('the one that follows asks under its own name, beside what is still open at the first, and each goes to its own', async () => {
    const m = await machine({ [E]: { access: 'org-view' }, [NEXT]: NOBODY });
    m.names(P, NEXT, { describes: E });
    m.set(P, [asked('r1'), asked('r9', 'permission', NEXT)], 'L1', false);
    const [a, b] = [await openRemote(m.f, org.a1, org.A), await openRemote(m.f, org.b1, org.B)];
    expect((await feed(a)).body).toMatchObject({ items: [listed(asked('r1'), E), listed(asked('r9', 'permission', NEXT), NEXT)] });
    expect((await feed(b)).body).toMatchObject({ items: [listed(asked('r1'), E)] });
  });

  it('words of the conversation before, found under the record that has moved on, are the earlier session’s', async () => {
    const dir = tempDir('whose-session-');
    const index = new Index(join(dir.path, 'index.db'));
    try {
      const m = await machine({ [E]: to(org.B, 'view'), [NEXT]: to(org.C, 'view') });
      registerIndexHandlers(index, m.f.spine.bus as never);
      m.f.spine.handle('session.get', (input) => index.sessions.get((input as { appSessionId: string }).appSessionId as never));
      const { record } = index.sessions.upsertFromSummary(summary({ sessionId: E as SessionId, customTitle: 'Plans', transcriptPath: join(dir.path, `${E}.jsonl`) }));
      index.sessionSearch.replace(record.appId, E as SessionId, 100, 1000, 'the needle was said before it moved');
      const b = await openRemote(m.f, org.b1, org.B);
      const found = [{ appSessionId: E, snippet: expect.stringContaining('needle') as string, lane: 'A' }];
      expect(await search(b, { query: 'needle', terminal: true })).toEqual(found);
      index.sessions.continueSession(E as SessionId, NEXT as SessionId, 'registry');
      expect(index.sessions.get(record.appId)).toMatchObject({ engineSessionId: NEXT, describes: E });
      expect(await search(b, { query: 'needle', terminal: true })).toEqual(found);
      // shared with B is now the one that follows alone, whose words these are not
      m.member(E, NOBODY);
      m.member(NEXT, to(org.B, 'view'));
      await until(() => m.f.endpoint.rl10.members.get(NEXT)?.shares?.[0]?.member === org.B, 'the shares changed');
      expect(await search(b, { query: 'needle', terminal: true })).toEqual([]);
      expect(await search(b, { query: 'Plans', terminal: true }), 'nor the title it gave').toEqual([]);
      index.sessions.upsertFromSummary(summary({ sessionId: NEXT as SessionId, customTitle: 'Plans', transcriptPath: join(dir.path, `${NEXT}.jsonl`) }));
      expect(index.sessions.get(record.appId)?.describes).toBeUndefined();
      expect(await search(b, { query: 'Plans', terminal: true })).toEqual([{ appSessionId: NEXT, snippet: null, lane: 'A' }]);
    } finally {
      index.close();
      dir.dispose();
    }
  });

  it('what a member may not see takes no place among the hits, and no answer says that there is more', async () => {
    const dir = tempDir('whose-session-');
    const index = new Index(join(dir.path, 'index.db'));
    try {
      const m = await machine({ [E]: to(org.B, 'view'), [NEXT]: NOBODY });
      registerIndexHandlers(index, m.f.spine.bus as never);
      const theirs = index.sessions.upsertFromSummary(summary({ sessionId: E as SessionId, customTitle: 'theirs' })).record.appId;
      index.sessionSearch.replace(theirs, E as SessionId, 100, 1000, 'a needle');
      // more of the owner's own than one answer holds, all newer: under one engine session sminos shows B none of
      for (let i = 0; i < SESSION_SEARCH_LIMIT + 5; i += 1) {
        const session = `5eed0000-0000-4000-8000-${String(i).padStart(12, '0')}` as SessionId;
        const { appId } = index.sessions.upsertFromSummary(summary({ sessionId: session, customTitle: `needle ${i}` })).record;
        index.sessionSearch.replace(appId, session, 100, 1000, 'a needle');
      }
      const b = await openRemote(m.f, org.b1, org.B);
      expect(await searched(b, { query: 'needle', terminal: true })).toMatchObject({ ok: true, output: { hits: [{ appSessionId: E, lane: 'A' }], incomplete: index.sessionSearch.incomplete() } });
      expect(await searched(b, { query: 'needle', terminal: true, within: [{ app: theirs, session: null }] }), 'whose words are searched is the machine’s to say').toMatchObject({ ok: false, error: { code: 'malformed' } });
    } finally {
      index.close();
      dir.dispose();
    }
  });

  /** A session MAWS runs that was cleared: what waits, and what was said, is of the engine session it had. */
  async function cleared(says?: Record<string, object>, from = 'eng-before') {
    const m = await machine(undefined, says);
    const before = base(`${APP}:error:t0`, APP, from, 'error');
    const [prompt, group] = [base('att-7', APP, from, 'question'), [] as Item[]];
    group.push(before, prompt);
    m.set(APP, group, null, false);
    m.f.spine.handle('session.search', () => ({ hits: [{ appSessionId: APP, snippet: 'said before', sessionId: from }], indexing: false, incomplete: false }));
    return { m, group, hits: [{ appSessionId: APP, snippet: 'said before' }] };
  }

  it('of a session MAWS runs, nothing is lost to its owner once sminos has dropped the engine session it had, asking or not', async () => {
    for (const terminal of [undefined, true] as const) {
      const { m, group, hits } = await cleared();
      m.run(NOBODY);
      const a = await openRemote(m.f, org.a1, org.A);
      const { body } = await feed(a, { terminal });
      expect(terminal ? body.items : body).toEqual(group);
      expect(await search(a, { query: 'said', ...(terminal && { terminal }) })).toEqual(hits);
      const b = await openRemote(m.f, org.b1, org.B);
      expect((await feed(b, { terminal })).body).toEqual(terminal ? { items: [], silent: [], terminal: true, launches: {}, groups: {} } : []);
    }
  });

  it('and while sminos has a record of that one, a device that asks is sent what its member may view of it', async () => {
    const { m, group, hits } = await cleared();
    m.run({ access: 'org-view' });
    m.run(NOBODY, 'eng-before');
    const b = await openRemote(m.f, org.b1, org.B);
    expect((await feed(b)).body.items).toEqual([]);
    expect(await search(b, { query: 'said', terminal: true })).toEqual([]);
    const older = await openRemote(m.f, org.b1, org.B);
    expect((await feed(older, {})).body, 'one that doesn’t ask, as before').toEqual(group);
    m.run({ access: 'org-view' }, 'eng-before');
    await until(() => evs(b, 'att').length === 1, 'the items, once they are theirs');
    expect(bodies(b)).toEqual([{ appSessionId: APP, items: group, silent: [], launches: {} }]);
    expect(await search(b, { query: 'said', terminal: true })).toEqual(hits);
  });

  /** The engine session it had, by an id sminos can be asked of, and what sminos can say of it once dropped. */
  const BEFORE = '5eed0000-0000-4000-8000-0000000000b0';
  const nobody = { record: 'final', lane: 'B', owners: ['@machine'] };
  const call = async (r: Remote, name: string, input: unknown) => {
    const id = `${name}-${r.inbox.length}`;
    await r.channel.send({ t: 'call', id, name, input });
    return (await waitFor(r, (m) => m.t === 'result' && m.id === id, name)).output as Record<string, unknown>;
  };

  describe('where sminos can say whose the dropped one was', () => {
    const cases: Array<[string, () => object, boolean, boolean]> = [
      ['names the machine alone, which has one owner', () => nobody, true, false],
      ['is none, of a session that never was a member', () => ({ standing: 'never', reason: undefined, record: 'none' }), true, false],
      ['names somebody else, who wins over the machine’s owner', () => ({ ...nobody, owners: [org.B] }), false, true],
      ['rests on no evidence', () => ({ ...nobody, record: 'provisional' }), false, false],
      ['names nobody, but the session was asked for by somebody else', () => ({ ...nobody, named: [org.B] }), false, false],
      ['is of a session that runs', () => ({ ...nobody, standing: 'running', reason: undefined }), false, false],
    ];
    it.each(cases)('a record that %s', async (_what, said, owners, others) => {
      const { m, group, hits } = await cleared({ [BEFORE]: said() }, BEFORE);
      m.run({ access: 'org-view' });
      for (const [device, member, theirs] of [[org.a1, org.A, owners], [org.b1, org.B, others]] as const) {
        const r = await openRemote(m.f, device, member);
        for (const terminal of [undefined, true] as const) {
          const { body } = await feed(r, { terminal, sub: `asked-${terminal}` });
          expect(terminal ? body.items : body, `the feed, asked: ${terminal}`).toEqual(theirs ? group : []);
          expect(await search(r, { query: 'said', ...(terminal && { terminal }) })).toEqual(theirs ? hits : []);
          expect(await call(r, 'attention.list', null)).toEqual(theirs ? group : []);
        }
      }
    });

    it('is not asked of one the member could be sent nothing of, nor twice in a while for a feed', async () => {
      const { m, group } = await cleared({ [BEFORE]: nobody }, BEFORE);
      m.run(NOBODY);
      const b = await openRemote(m.f, org.b1, org.B);
      await feed(b);
      expect(m.asks).toEqual([]);
      const a = await openRemote(m.f, org.a1, org.A);
      await feed(a);
      m.set(APP, [group[0]!], null);
      await until(() => evs(a, 'att').length === 1, 'the change');
      expect(m.asks).toEqual([BEFORE]);
    });

    it('sends nothing of it where there is no answer, and what else waits all the same; then all, once there is one', async () => {
      const says: Record<string, object> = {};
      const { m, group } = await cleared(says, BEFORE);
      m.run(NOBODY);
      const now = base('att-9', APP, RUN, 'question');
      m.set(APP, [...group, now], null, false);
      const a = await openRemote(m.f, org.a1, org.A);
      expect((await feed(a)).body.items).toEqual([now]);
      says[BEFORE] = nobody;
      await until(() => evs(a, 'att').length === 1, 'the rest');
      expect(bodies(a)).toEqual([{ appSessionId: APP, items: [...group, now], silent: [], launches: {} }]);
    });

    it('is asked again where the answer was that it isn’t known yet, with nothing else to say so', async () => {
      const says: Record<string, object> = { [BEFORE]: { ...nobody, standing: 'unknown', reason: undefined } };
      const { m, group } = await cleared(says, BEFORE);
      m.run(NOBODY);
      const a = await openRemote(m.f, org.a1, org.A);
      expect((await feed(a)).body.items).toEqual([]);
      says[BEFORE] = nobody;
      await until(() => evs(a, 'att').length === 1, 'the items');
      expect(bodies(a)[0]).toMatchObject({ items: group });
    });

    it('and nothing of it goes while the link to sminos is down, which is no older sminos', async () => {
      const { m } = await cleared({ [BEFORE]: { ...nobody, owners: [org.A] } }, BEFORE);
      m.run({ access: 'org-view' });
      const b = await openRemote(m.f, org.b1, org.B);
      m.unlink();
      await until(() => !m.f.endpoint.rl10.members.linked(), 'the link’s end');
      expect((await feed(b, {})).body).toEqual([]);
      expect(await search(b, { query: 'said' })).toEqual([]);
    });

    it('what waits to be sent on a statement goes only while that stands', async () => {
      const { m, group } = await cleared({ [BEFORE]: nobody }, BEFORE);
      m.run(NOBODY);
      m.set(APP, [], null);
      const a = await openRemote(m.f, org.a1, org.A);
      await feed(a, { terminal: true, credit: 1 });
      m.set(APP, group, null);
      await until(() => m.asks.length === 1, 'the ask');
      await settle();
      m.unlink();
      await until(() => !m.f.endpoint.rl10.members.linked(), 'the link’s end');
      await a.channel.send({ t: 'credit', sub: 'att', bytes: 1 << 20 });
      await settle();
      expect(bodies(a).flatMap((body) => (body as { items: unknown[] }).items)).toEqual([]);
    });

    it('a search that doesn’t ask for terminals looks only through what is the caller’s too', async () => {
      const { m } = await cleared({ [BEFORE]: { ...nobody, owners: [org.B] } }, BEFORE);
      m.names(APP, RUN, { describes: BEFORE });
      m.run(NOBODY);
      let within: unknown;
      m.f.spine.handle('session.search', (input) => ((within = (input as { within?: unknown }).within), { hits: [], indexing: false, incomplete: false }));
      const a = await openRemote(m.f, org.a1, org.A);
      await search(a, { query: 'said' });
      expect(within).toEqual([{ app: APP, session: null }, { app: APP, session: RUN }]);
    });

    it.each([undefined, true] as const)('nor tells that one of it is still being indexed, once it is another’s (asked for terminals: %s)', async (terminal) => {
      const says: Record<string, object> = { [BEFORE]: nobody };
      const { m } = await cleared(says, BEFORE);
      m.names(APP, RUN, { describes: BEFORE });
      m.run(NOBODY);
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      const looked: boolean[] = [];
      m.f.spine.handle('session.search', async (input) => {
        const indexing = (input as { within: { session: string | null }[] }).within.some(({ session }) => session === BEFORE);
        looked.push(indexing);
        if (looked.length === 1) await held;
        return { hits: [], indexing, incomplete: false };
      });
      const a = await openRemote(m.f, org.a1, org.A);
      const pending = searched(a, { query: 'said', ...(terminal && { terminal }) });
      await until(() => looked.length === 1, 'the first look');
      says[BEFORE] = { ...nobody, owners: [org.B] };
      m.run({ ...NOBODY, owners: [org.B] } as never, BEFORE);
      m.dropped(BEFORE);
      await settle();
      release();
      expect(await pending).toMatchObject({ ok: true, output: { hits: [], indexing: false, incomplete: false } });
      expect(looked).toEqual([true, false]);
    });

    it('a request a terminal left on a record that MAWS runs now is told to no device that doesn’t ask', async () => {
      const { m } = await cleared({ [BEFORE]: nobody }, BEFORE);
      m.run(NOBODY);
      m.set(APP, [{ ...asked('old', 'permission', BEFORE), appSessionId: APP }], 'L1', false);
      const a = await openRemote(m.f, org.a1, org.A);
      expect((await feed(a, {})).body).toEqual([]);
      expect(await call(a, 'attention.list', null)).toEqual([]);
    });

    it('is asked again once it was somebody’s in between, and what was sent is taken back where it is another’s now', async () => {
      const says: Record<string, object> = { [BEFORE]: nobody };
      const { m, group } = await cleared(says, BEFORE);
      m.run(NOBODY);
      const a = await openRemote(m.f, org.a1, org.A);
      expect((await feed(a)).body.items).toEqual(group);
      m.run({ ...NOBODY, owners: [org.B] } as never, BEFORE);
      await until(() => evs(a, 'att').length === 1, 'the items leave with it');
      says[BEFORE] = { ...nobody, owners: [org.B] };
      m.dropped(BEFORE);
      await until(() => m.asks.length === 2, 'the second ask');
      await settle();
      expect(bodies(a)).toEqual([{ appSessionId: APP, items: [], silent: [], launches: {} }]);
    });
  });

  describe('its record, which still has the title and the facts of the conversation before', () => {
    const TITLE = { text: 'What was before', source: 'generated' };
    const facts = { appId: APP, title: TITLE, person: { v: 1 }, pullRequests: [{ number: 1 }], branch: 'main', describes: BEFORE };
    const blank = { title: { text: '', source: 'none' }, branch: 'main' };
    async function recorded(says?: Record<string, object>) {
      const { m } = await cleared(says, BEFORE);
      m.names(APP, RUN, facts);
      m.run({ access: 'org-view' });
      return { m, a: await openRemote(m.f, org.a1, org.A), b: await openRemote(m.f, org.b1, org.B) };
    }
    const without = (output: Record<string, unknown>) => {
      expect(output).toMatchObject(blank);
      expect(Object.keys(output)).not.toEqual(expect.arrayContaining(['person']));
      expect(Object.keys(output)).not.toEqual(expect.arrayContaining(['pullRequests']));
    };

    it('goes without them to who may not view that one, while sminos has it and once it was dropped', async () => {
      const { m, a, b } = await recorded({ [BEFORE]: nobody });
      m.run(NOBODY, BEFORE);
      without(await call(b, 'session.get', { appSessionId: APP }));
      expect(await call(a, 'session.get', { appSessionId: APP })).toMatchObject(facts);
      m.dropped(BEFORE);
      without(await call(b, 'session.get', { appSessionId: APP }));
      expect(await call(a, 'session.get', { appSessionId: APP })).toMatchObject(facts);
    });

    it('goes to nobody whose right to the session itself was taken while sminos was asked', async () => {
      const says: Record<string, object> = {};
      const { m, b } = await recorded(says);
      const answer = call(b, 'session.get', { appSessionId: APP });
      await until(() => m.asks.length === 1, 'the ask');
      m.run(NOBODY);
      expect(await answer).toBeUndefined();
    });

    it('goes as it always did where sminos can’t say whose a dropped one was', async () => {
      const { b } = await recorded();
      expect(await call(b, 'session.get', { appSessionId: APP })).toMatchObject(facts);
    });

    it('a terminal session’s too, and one told of a change', async () => {
      const m = await machine({ [E]: { access: 'org-view' } }, { [BEFORE]: nobody });
      m.names(P, E, { ...facts, appId: P });
      m.f.spine.handle('session.terminalRecord', () => m.f.spine.records.get(P));
      const [a, b] = [await openRemote(m.f, org.a1, org.A), await openRemote(m.f, org.b1, org.B)];
      without(await call(b, 'session.terminalRecord', { session: E }));
      expect(await call(a, 'session.terminalRecord', { session: E })).toMatchObject({ title: TITLE });
      m.run({ access: 'org-view' });
      for (const r of [a, b]) await r.channel.send({ t: 'sub', sub: 'co', feed: 'checkout', session: { lane: 'B', id: APP }, cursor: null, credit: 1 << 20 });
      for (const r of [a, b]) await waitFor(r, (x) => x.sub === 'co' && x.t === 'subbed', 'the checkout feed');
      m.names(APP, RUN, facts);
      const told = async (r: Remote) => ((await waitFor(r, (x) => x.sub === 'co' && x.t === 'ev' && (x.body as { name: string }).name === 'session.changed', 'the record')).body as { payload: { record: Record<string, unknown> } }).payload.record;
      without(await told(b));
      expect(await told(a)).toMatchObject({ title: TITLE });
    });
  });
});

describe('a record that moves while it is read', () => {
  const at = (session: string): Placement => ({ target: { lane: 'B', session, appSessionId: APP } });
  const holding = (...sessions: string[]) => ({
    terminal: (session: string) => (session === E ? { launch: 'L1' } : null),
    recorded: () => true,
    holds: (placement: unknown) => sessions.includes((placement as { target: { session: string } }).target.session),
  });

  it('goes to who holds every session it was seen to be', () => {
    const seen = [at('eng-before'), at(RUN)];
    expect(whose(holding(RUN), seen, { session: RUN }, 'view')).toBeNull();
    expect(whose(holding('eng-before', RUN), seen, { session: RUN }, 'view')).toEqual({ lane: 'B', address: APP });
  });

  it('is no terminal’s where nobody can say which conversation it is of', () => {
    expect(whose(holding(RUN, E), [at(RUN), at(E)], { session: null }, 'view')).toBeNull();
    expect(whose(holding(RUN, E), [at(E)], { session: null }, 'view')).toBeNull();
    expect(whose(holding(RUN, E), [at(RUN)], { session: null }, 'view')).toEqual({ lane: 'B', address: APP });
  });

  it('nor is a request whose launch nobody named', () => {
    const unnamed = { ...holding(E), terminal: () => ({ launch: null }) };
    expect(whose(unnamed, [at(E)], { session: E, by: { launch: null } }, 'view')).toBeNull();
    expect(whose(holding(E), [at(E)], { session: E, by: { launch: 'L1' } }, 'view')).toEqual({ lane: 'A', address: E });
  });

  it('and what a session left goes to nobody by its record’s absence while sminos is saying whose it is', async () => {
    const m = await machine();
    const members = m.f.endpoint.rl10.members;
    const heard: Array<[boolean, boolean]> = [];
    members.onChange((target) => target.session === E && void heard.push([members.peek({ lane: 'A', session: E }) !== null || members.peek({ lane: 'B', session: E, appSessionId: '' }) !== null, members.knows(E)]));
    expect(members.knows(E)).toBe(true);
    m.member(E, { ...NOBODY, lane: 'B' } as never);
    await until(() => members.get(E)?.lane === 'B', 'the change of lane');
    expect(heard.length).toBeGreaterThan(1);
    expect(heard[0], 'as it leaves the one').toEqual([false, false]);
    expect(heard.slice(1).every(([recorded]) => recorded)).toBe(true);
  });
});
