// RW10 G3 (docs/protocol/session-summaries.md): the `summaries` feed, what each session a member views says of itself, over
// a real sealed channel. Who is told what at every grade and of nothing else, a session closed to them with a frame on its
// way, one that moves to another engine session, whose reading goes, that nothing told is lost or told twice, and what it
// costs at rest and at work.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SessionRecord } from '@shared/graph/session';
import type { SessionDigest } from '@shared/ipc/schema/session';
import { readSummaries, type SummaryRow } from '@shared/sessions/summary';
import type { Access, Share } from '../../src/endpoint/sources';
import { digest as digestOf, record as recordOf } from '../support/builders';
import { evs, laneAMember, makeOrg, openRemote, sleep, sminos, snapshot, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

/** A terminal's engine session, and the app session the index keeps its record under; the same of one MAWS runs. */
const [E, P] = ['5eed0000-0000-4000-8000-0000000000e1', 'app-term'];
const [RUN, APP] = ['5eed0000-0000-4000-8000-0000000000d1', 'app-run'];
const NEXT = '5eed0000-0000-4000-8000-0000000000e2';
const T0 = '2026-12-30T10:00:00.000Z';
const at = (seconds: number) => new Date(Date.parse(T0) + seconds * 1000).toISOString();
const PACE = { now: 20, steps: 200 };

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

type Policy = { access?: Access; shares?: Share[] };
const NOBODY: Policy = { access: 'private', shares: [] };
const VIEWED: Policy = { access: 'org-view' };
const to = (member: string, grade: Share['grade']): Policy => ({ access: 'private', shares: [{ member, grade }] });

type Reading = { unread: boolean; seen: string | null };
async function machine({ term = VIEWED, run = VIEWED, paceMs = PACE }: { term?: Policy; run?: Policy; paceMs?: { now: number; steps: number } } = {}) {
  const f = await startEndpoint(org, started, { sheetBindings: { ready: () => true, of: () => null }, subscriptions: { summariesPaceMs: paceMs } });
  const records = new Map<string, SessionRecord>();
  const digests = new Map<string, SessionDigest>();
  const readings = new Map<string, Reading>(); // `member app`
  const asks: Array<{ engines?: string[]; sessions?: string[] }> = [];
  let revision = 1;
  const read = (app: string, reader: string): SessionRecord => {
    const mine = reader === 'owner' ? undefined : (readings.get(`${reader} ${app}`) ?? { unread: false, seen: null });
    const held = records.get(app)!;
    return mine === undefined ? held : { ...held, unread: mine.unread, lastSeen: { messageUuid: null, at: mine.seen } };
  };
  f.spine.handle('session.summaries', (input, context) => {
    const asked = input as { engines?: string[]; sessions?: string[] };
    asks.push(asked);
    const apps = [...records.values()].filter((r) => asked.engines?.includes(r.engineSessionId as string) || asked.sessions?.includes(r.appId)).map((r) => r.appId);
    return { sessions: apps.map((app) => ({ record: read(app, context.reader ?? 'owner'), digest: digests.get(app) ?? null })) };
  });
  const m = {
    f, records, digests, readings, asks,
    record(app: string, engine: string, over: Partial<SessionRecord> = {}): SessionRecord {
      const next = recordOf(app, { ...records.get(app), engineSessionId: engine as never, updatedAt: T0, ...over });
      records.set(app, next);
      return next;
    },
    changed(app: string, over: Partial<SessionRecord> = {}): void {
      const held = records.get(app)!;
      const record = m.record(app, (over.engineSessionId ?? held.engineSessionId) as string, over);
      f.host.emitMachine('session.changed', { record, cause: 'facts', revision: (revision += 1) });
    },
    digest(app: string, over: Partial<SessionDigest>, tell = true): void {
      const next = digestOf(app, { ...digests.get(app), ...over, revision: (digests.get(app)?.revision ?? 0) + 1 });
      digests.set(app, next);
      if (tell) f.host.emitMachine('session.digest', next);
    },
  };
  m.record(P, E, { holder: { kind: 'terminal' } as never });
  m.record(APP, RUN, { holder: { kind: 'self' } as never });
  m.digest(P, { phase: 'foreign', lastAssistantLine: 'the terminal’s last words' }, false);
  m.digest(APP, { phase: 'working', activity: 'Editing a.ts', lastAssistantLine: 'its last words', turnStartedAt: at(0), childAgents: { active: 2, done: 1 } }, false);
  const frame = (session: string, policy: Policy, lane = 'A') => laneAMember({ session, lane, policyRev: 1, ...policy });
  const s = await sminos(f, [frame(E, term), frame(RUN, run, 'B')]);
  const policy = (session: string, now: Policy) => f.records.set({ lane: 'B', session, owners: ['@machine'], ...now } as never, APP);
  policy(RUN, run);
  return { ...m, s, run: policy, term: (now: Policy, session = E) => s.send({ t: 'member', ...frame(session, now) }), left: (session: string) => s.send({ t: 'member', session, gone: true }) };
}

async function open(r: Remote, credit = 4 * 1024 * 1024): Promise<Msg> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub: 'sum', feed: 'summaries', cursor: null, credit });
  return waitFor(r, (m) => m.sub === 'sum' && (m.t === 'subbed' || m.t === 'ended'), 'the feed’s answer', from);
}
async function feed(r: Remote): Promise<SummaryRow[]> {
  expect(await open(r)).toMatchObject({ t: 'subbed', mode: 'snapshot' });
  return readSummaries((await snapshot(r, 'sum')).body)!.sessions;
}
const frames = (r: Remote) => evs(r, 'sum').map((e) => readSummaries(e.body)!);
/** What the device holds: the snapshot and each frame laid over it. */
function held(first: readonly SummaryRow[], r: Remote): Map<string, SummaryRow> {
  const rows = new Map(first.map((row) => [row.session, row]));
  for (const { sessions, gone } of frames(r)) {
    for (const session of gone ?? []) rows.delete(session);
    for (const row of sessions) rows.set(row.session, { ...rows.get(row.session), ...row });
  }
  return rows;
}
const settle = () => sleep(80);
const names = (rows: readonly SummaryRow[]) => rows.map((row) => row.session).sort();

describe('the summaries of a machine’s sessions, to another machine', () => {
  it('a terminal’s goes under the id it is listed by and one MAWS runs under its own, each with what is known of it alone', async () => {
    const m = await machine();
    const rows = new Map((await feed(await openRemote(m.f, org.a1, org.A))).map((row) => [row.session, row]));
    expect([...rows.keys()].sort()).toEqual([E, APP].sort());
    expect(rows.get(APP)).toMatchObject({ turn: { phase: 'working', startedAt: at(0), endedAt: null }, says: { activity: 'Editing a.ts', line: 'its last words' }, agents: { active: 2, background: null }, holder: 'self', reading: { unread: false } });
    expect(rows.get(APP)).not.toHaveProperty('lane');
    // of a terminal with no bridge neither its agents nor its turn is known, and it says so
    expect(rows.get(E)).toMatchObject({ lane: 'A', turn: { phase: 'foreign' }, says: { activity: null, line: 'the terminal’s last words' }, agents: null, context: null, person: null, held: null });
  });

  it('goes to whoever views the session, and nothing at all of one a member may only list', async () => {
    const m = await machine({ term: NOBODY, run: NOBODY });
    const b = await openRemote(m.f, org.b1, org.B);
    const first = await feed(b);
    expect(first).toEqual([]);
    const table: Array<[string, Policy, boolean]> = [
      ['org-view', { access: 'org-view' }, true], ['nothing', NOBODY, false], ['org-converse', { access: 'org-converse' }, true], ['listed', { access: 'listed' }, false],
      ['view', to(org.B, 'view'), true], ['list', to(org.B, 'list'), false], ['converse', to(org.B, 'converse'), true], ['another’s share', to(org.C, 'approve'), false],
    ];
    for (const [name, policy, sees] of table) {
      m.run(RUN, policy);
      m.term(policy);
      await expect.poll(() => [...held(first, b).keys()].sort(), { message: name }).toEqual(sees ? [E, APP].sort() : []);
    }
    const from = frames(b).length;
    m.run(RUN, { access: 'listed' });
    m.changed(APP, { unread: true });
    m.digest(APP, { phase: 'idle', lastTurnEndedAt: at(9) });
    await settle();
    expect(frames(b).slice(from), 'nothing of a session they list, nor that there is something').toEqual([]);
  });

  it('is judged as it goes: a session closed to the member while a frame waits for credit is not in what comes', async () => {
    const m = await machine();
    const b = await openRemote(m.f, org.b1, org.B);
    expect(await open(b, 1)).toMatchObject({ t: 'subbed' }); // the snapshot takes all of it
    await snapshot(b, 'sum');
    m.digest(APP, { phase: 'failed', lastAssistantLine: 'its secret' });
    await settle();
    m.run(RUN, NOBODY);
    m.digest(P, { lastAssistantLine: 'more' });
    m.changed(P, { unread: true });
    await b.channel.send({ t: 'credit', sub: 'sum', bytes: 1024 * 1024 });
    await until(() => frames(b).length > 0, 'the frame');
    await settle();
    expect(JSON.stringify(frames(b))).not.toContain('its secret');
    expect(frames(b).flatMap(({ gone }) => gone ?? [])).toEqual([APP]);
    expect(evs(b, 'sum').map((e) => e.seq)).toEqual(frames(b).map((_, i) => i + 1)); // none is missing to the device
  });

  it('a session told of under one engine session is told under the next only where both may be viewed, until it speaks', async () => {
    const m = await machine({ run: to(org.B, 'view') });
    const b = await openRemote(m.f, org.b1, org.B);
    const first = await feed(b);
    m.s.send({ t: 'member', ...laneAMember({ session: NEXT, lane: 'B', policyRev: 1 }) });
    m.run(NEXT, NOBODY); // where it goes on, B may see nothing
    m.changed(APP, { engineSessionId: NEXT as never });
    m.digest(APP, { lastAssistantLine: 'what it says there' });
    await expect.poll(() => [...held(first, b).keys()]).toEqual([E]);
    expect(JSON.stringify(frames(b))).not.toContain('what it says there');
    m.run(NEXT, to(org.B, 'view'));
    await expect.poll(() => held(first, b).get(APP)?.says).toEqual({ activity: 'Editing a.ts', line: 'what it says there' });
    m.changed(APP, { describes: RUN as never });
    m.run(RUN, NOBODY); // its text is of a session closed to them
    await expect.poll(() => [...held(first, b).keys()]).toEqual([E]);
  });

  it('words go only to who may view the engine session that said them, whichever the record names by then', async () => {
    const m = await machine({ run: to(org.B, 'view') });
    const b = await openRemote(m.f, org.b1, org.B);
    const first = await feed(b);
    m.s.send({ t: 'member', ...laneAMember({ session: NEXT, lane: 'B', policyRev: 1 }) });
    m.run(NEXT, NOBODY);
    m.digest(APP, { lastAssistantLine: 'said by the next one', from: [NEXT] as never }); // before the record names it
    await expect.poll(() => [...held(first, b).keys()]).toEqual([E]);
    m.run(NEXT, to(org.B, 'view'));
    m.changed(APP, { engineSessionId: NEXT as never });
    await expect.poll(() => held(first, b).get(APP)?.says?.line).toBe('said by the next one');
    m.run(RUN, NOBODY); // and the one before is closed to them
    m.digest(APP, { lastAssistantLine: 'said before', from: [RUN] as never });
    m.digest(APP, { phase: 'idle' }); // a digest of the next one, which still has the last one's line
    await expect.poll(() => [...held(first, b).keys()]).toEqual([E]);
    expect(JSON.stringify(frames(b))).not.toContain('said before');
    m.digest(APP, { from: [NEXT] as never }); // the very words, said again there
    await expect.poll(() => held(first, b).get(APP)?.says?.line).toBe('said before');
    m.digest(APP, { from: [RUN] as never });
    await expect.poll(() => [...held(first, b).keys()]).toEqual([E]);
  });

  it('what waits for credit is judged by the engine session it was made of, though its row is of the next one as it leaves', async () => {
    const m = await machine({ run: to(org.B, 'view') });
    const b = await openRemote(m.f, org.b1, org.B);
    expect(await open(b, 1)).toMatchObject({ t: 'subbed' });
    await snapshot(b, 'sum');
    m.digest(APP, { phase: 'failed', lastAssistantLine: 'its secret', from: [RUN] as never });
    await settle();
    m.s.send({ t: 'member', ...laneAMember({ session: NEXT, lane: 'B', policyRev: 1 }) });
    m.run(NEXT, to(org.B, 'view'));
    m.changed(APP, { engineSessionId: NEXT as never });
    m.digest(APP, { phase: 'idle', lastAssistantLine: 'the next one', from: [NEXT] as never });
    m.run(RUN, NOBODY);
    await settle();
    await b.channel.send({ t: 'credit', sub: 'sum', bytes: 1024 * 1024 });
    await until(() => frames(b).length > 0, 'the frame');
    await settle();
    expect(JSON.stringify(frames(b))).not.toContain('its secret');
    expect(JSON.stringify(frames(b))).toContain('the next one');
  });

  it('a read says nothing of a session removed since, nor anything older than was told since', async () => {
    const m = await machine();
    let answer = () => {};
    const held0 = m.records;
    m.f.spine.handle('session.summaries', async () => {
      const sessions = [...held0.values()].map((record) => ({ record: { ...record }, digest: m.digests.get(record.appId) ?? null }));
      await new Promise<void>((resolve) => (answer = resolve));
      return { sessions };
    });
    const a = await openRemote(m.f, org.a1, org.A);
    const asked = open(a);
    await settle();
    m.f.host.emitMachine('session.removed', { appSessionId: P, revision: 9 });
    m.changed(APP, { archived: true });
    m.record('app-other', NEXT);
    m.s.send({ t: 'member', ...laneAMember({ session: NEXT, policyRev: 1 }) });
    await settle();
    answer();
    expect(await asked).toMatchObject({ t: 'subbed' });
    expect(readSummaries((await snapshot(a, 'sum')).body)!.sessions).toEqual([]);
    for (let i = 0; i < 5; i += 1) await settle().then(() => answer());
    expect(frames(a).flatMap(({ sessions }) => sessions.map(({ session }) => session))).not.toContain(APP);
  });

  it('says a terminal’s and an app session’s record that name one engine session once, under the terminal', async () => {
    const m = await machine();
    m.record('app-other', E, { updatedAt: at(5), title: { text: 'later', source: 'user' } as never });
    m.digest('app-other', { phase: 'foreign', lastAssistantLine: 'the later record' }, false);
    const rows = await feed(await openRemote(m.f, org.a1, org.A));
    expect(names(rows)).toEqual([E, APP].sort());
    expect(rows.find((row) => row.session === E)!.says!.line).toBe('the later record');
  });

  it('carries each reader’s own reading: the owners’ as the records have it, another member’s as they read it', async () => {
    const m = await machine();
    m.record(APP, RUN, { unread: true, lastSeen: { messageUuid: null, at: at(1) } });
    m.readings.set(`${org.B} ${APP}`, { unread: false, seen: at(2) });
    const a = await openRemote(m.f, org.a1, org.A);
    const b = await openRemote(m.f, org.b1, org.B);
    const [ofA, ofB] = [await feed(a), await feed(b)];
    expect(ofA.find((row) => row.session === APP)!.reading).toEqual({ unread: true, seenAt: at(1) });
    expect(ofB.find((row) => row.session === APP)!.reading).toEqual({ unread: false, seenAt: at(2) });
    m.readings.set(`${org.B} ${APP}`, { unread: true, seen: at(2) });
    m.changed(APP, { unread: false, lastSeen: { messageUuid: null, at: at(3) } }); // the owner looked
    await expect.poll(() => held(ofB, b).get(APP)!.reading).toEqual({ unread: true, seenAt: at(2) });
    expect(held(ofA, a).get(APP)!.reading).toEqual({ unread: false, seenAt: at(3) });
    expect(frames(b).flatMap(({ sessions }) => sessions.map((row) => row.reading?.seenAt))).not.toContain(at(3));
  });

  it('takes out what the reader read on the Messages page already', async () => {
    const m = await machine();
    const word = (id: string, seconds: number) => ({ id, at: at(seconds) });
    const last = { uuid: '5eed0000-0000-4000-8000-0000000000aa' as never, at: at(4) };
    const person = { v: 10, promptAt: at(0), presentAt: null, addressed: last, answered: last, words: [word('w1', 2), word(last.uuid, 4)], error: null, unsure: null, script: false };
    m.record(APP, RUN, { person, readAhead: [last.uuid] });
    const row = (await feed(await openRemote(m.f, org.a1, org.A))).find(({ session }) => session === APP)!;
    expect(row.person).toMatchObject({ promptAt: at(0), addressed: { at: at(2) }, answered: null });
    expect(row.person).not.toHaveProperty('words');
  });

  it('a session that comes, goes, or is archived comes and goes there', async () => {
    const m = await machine();
    const a = await openRemote(m.f, org.a1, org.A);
    const first = await feed(a);
    m.s.send({ t: 'member', ...laneAMember({ session: NEXT, policyRev: 1 }) }); // sminos has it before the index does
    await settle();
    m.digest('app-next', { phase: 'foreign' }, false);
    m.record('app-next', NEXT);
    m.changed('app-next');
    await expect.poll(() => [...held(first, a).keys()].sort()).toEqual([APP, E, NEXT].sort());
    m.left(NEXT);
    await expect.poll(() => [...held(first, a).keys()].sort()).toEqual([APP, E].sort());
    m.changed(APP, { archived: true });
    await expect.poll(() => [...held(first, a).keys()]).toEqual([E]);
    m.changed(APP, { archived: false });
    m.f.host.emitMachine('session.removed', { appSessionId: P, revision: 9 });
    await expect.poll(() => [...held(first, a).keys()]).toEqual([APP]);
  });

  it('what a person acts on goes at once and the steps of a turn in their own time, a part at a time and none twice', async () => {
    const m = await machine({ paceMs: { now: 20, steps: 400 } });
    const a = await openRemote(m.f, org.a1, org.A);
    const first = await feed(a);
    for (let i = 0; i < 20; i += 1) {
      m.digest(APP, { activity: `step ${i}`, context: { percent: i, totalTokens: i, maxTokens: 100, autoCompactThreshold: null } });
      await sleep(5);
    }
    expect(frames(a), 'no step goes before its time').toEqual([]);
    m.digest(APP, { phase: 'idle', activity: null, lastTurnEndedAt: at(9), lastAssistantLine: 'done' });
    await until(() => frames(a).length > 0, 'the turn’s end');
    expect(frames(a)).toEqual([{ at: expect.any(String), sessions: [{ session: APP, turn: { phase: 'idle', startedAt: at(0), endedAt: at(9) }, says: { activity: null, line: 'done' }, context: 19 }] }]);
    m.digest(APP, { lastAssistantLine: 'and more' });
    await expect.poll(() => held(first, a).get(APP)!.says!.line, { timeout: 2000 }).toBe('and more');
    m.digest(APP, {}); // the same again, its revision alone
    m.changed(APP, {});
    await sleep(500);
    expect(frames(a)).toHaveLength(2);
  });

  it('a feed the machine can’t read for ends, saying so, and one a device of the web has no right to isn’t opened', async () => {
    const m = await machine();
    m.f.spine.handle('session.summaries', () => {
      throw new Error('the index is closed');
    });
    expect(await open(await openRemote(m.f, org.a1, org.A))).toMatchObject({ t: 'ended', reason: 'unavailable' });
    expect(await open(await openRemote(m.f, org.c1, org.C))).toMatchObject({ t: 'ended' });
  });
});

describe('what it costs', () => {
  const COUNT = 50;
  it(`of ${COUNT} sessions: nothing at rest, and at work as many frames as its pace allows, whatever streams`, async () => {
    const m = await machine({ paceMs: { now: 50, steps: 1000 } });
    const apps = Array.from({ length: COUNT }, (_, i) => `app-${i}`);
    for (const [i, app] of apps.entries()) {
      const session = `5eed0000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const word = { uuid: session as never, at: at(i) };
      m.record(app, session, { branch: 'feature/some-branch-name', person: { v: 10, promptAt: at(i), presentAt: null, addressed: word, answered: word, words: [{ id: session, at: at(i) }], error: null, unsure: null, script: false } });
      m.digest(app, { phase: 'idle', lastAssistantLine: 'A line as long as such a line commonly is, which says what was done in the turn and what is left.', turnStartedAt: at(i), lastTurnEndedAt: at(i + 1), context: { percent: 41, totalTokens: 1, maxTokens: 2, autoCompactThreshold: null } }, false);
      m.s.send({ t: 'member', ...laneAMember({ session, policyRev: 1 }) });
    }
    await until(() => m.f.endpoint.rl10.members.sessions().length === COUNT + 2, 'the members');
    const a = await openRemote(m.f, org.a1, org.A);
    const first = await feed(a);
    expect(first).toHaveLength(COUNT + 2);
    const opening = JSON.stringify(first).length;
    const reads = m.asks.length;
    await sleep(1200);
    expect(frames(a), 'at rest').toEqual([]);
    expect(m.asks.length).toBe(reads);
    // each of them streams ten times a second for two seconds, as a digest does
    const begun = Date.now();
    for (let i = 0; i < 20; i += 1) {
      for (const app of apps) m.digest(app, { activity: `Editing src/some/file-${i}.ts` });
      await sleep(100);
    }
    const steps = frames(a);
    const bytes = evs(a, 'sum').reduce((sum, e) => sum + JSON.stringify(e).length, 0);
    console.log(`summaries of ${COUNT + 2}: opening ${opening} B (${Math.round(opening / (COUNT + 2))} a row); ${steps.length} frames, ${bytes} B in ${Date.now() - begun} ms of ${COUNT} streaming`);
    expect(steps.length).toBeLessThanOrEqual(3);
    expect(opening / (COUNT + 2)).toBeLessThan(1200);
    expect(m.asks.length, 'none of it is read again').toBe(reads);
  });
});
