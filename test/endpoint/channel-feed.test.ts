// The project channel's to-human entries across machines at the endpoint (P5 O8 M7b,
// docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M7b, Interfaces §O). Lane A's entries are sminos's sub-less
// RL10 host messages, handed to the spine's journal beside notify and before the durable host mark (rl10/link.ts), and a
// resend records nothing new. A remote member reads a project's entries through `channel.history` (an `each-session` row,
// admitted at `list`) only for the sessions they may `view`, ranked lane by lane: a lane A entry by its engine session
// through sminos's member record, a lane B entry by its app session's placement in the spine's record.
//
// A real journal (the spine's `startChannel` over a real index in a temporary directory) behind a real endpoint, a fake
// sminos on its RL10 socket, and devices on real channels.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, ProjectId, SessionId } from '@shared/graph/ids';
import { gradeOf } from '@shared/ipc/grades';
import { sheetSrc, type HostEntry, type NewHostEntry } from '@shared/ipc/schema/channel';
import type { OrgKey } from '@shared/machine/org-key';
import type { SheetModel, SheetSummary } from '@shared/sheet/model';
import { ChannelCursors } from '../../src/endpoint/channel-cursors';
import { OFFERS } from '../../src/endpoint/offers';
import type { SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import { EndpointState } from '../../src/endpoint/state/store';
import { startChannel, type ProjectChannel } from '../../src/services/channel/register';
import { Index } from '../../src/services/index/index';
import type { SheetListener } from '../../src/services/sheet/service';
import { summary, tempDir } from '../support/index-fixture';
import { fakeServices } from './fake-services';
import { evs, laneAMember, makeOrg, of, openRemote, plane, PROJECT, Records, sminos, snapshot, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote, type StartOptions } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
const disposals: Array<() => void> = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  await stopAll(started);
  for (const dispose of disposals.splice(0)) dispose();
});
afterAll(() => stopAll(started));

/** The spine's project channel over a real index, as `mawsd` hands it to the endpoint: its journal, `channel.history`, `channel.changed`. */
function journal(f: Fixture): ProjectChannel & { index: Index } {
  const dir = tempDir('channel-feed-');
  const index = new Index(join(dir.path, 'index.sqlite'));
  const channel = startChannel({
    index,
    onEvent: (() => () => {}) as never,
    onEmitted: (() => () => {}) as never,
    register: ((name: string, handler: (input: unknown) => unknown) => f.spine.handle(name, (input) => handler(input))) as never,
    emit: ((name: string, payload: unknown) => (f.host.emitMachine(name, payload), true)) as never,
    log: () => {},
  });
  f.services.channel = channel;
  disposals.push(() => {
    channel.stop();
    index.close();
    dir.dispose();
  });
  return Object.assign(channel, { index });
}

// A day before the run: the journal keeps nothing older than CHANNEL_BOUNDS.maxAgeMs by the real clock, so a fixed date
// would age every entry out of these cases a month after it was written.
const AT = Date.now() - 24 * 60 * 60_000;
const at = (minute: number) => new Date(AT + minute * 60_000).toISOString();

/** A sminos host event of session `session`, as RL10 carries it (body `{id, event}`). */
function host(session: string, seq: number, event: Record<string, unknown>, project = PROJECT): Record<string, unknown> {
  const writer = `mini/${session}`;
  const message = plane('host', { id: { writer, seq }, event: { ts: at(seq), writer, seq, from: 'main', ...event } }, { session });
  return { ...message, message: { ...(message.message as Record<string, unknown>), project } };
}

/** A lane B entry, as the spine's lane B source records one. */
function laneB(appSessionId: string, minute: number, text: string): NewHostEntry {
  return { project: PROJECT, appSessionId: appSessionId as never, engineSessionId: `eng-${appSessionId}` as never, lane: 'B', kind: 'message', text, at: at(minute), src: `${PROJECT}/lane-b/${appSessionId}/call/t${minute}` };
}

/** A lane B session in the spine's record, the machine's owners', shared with B at `share` (null: listed, below `view`). */
function shared(f: Fixture, appSessionId: string, share: 'view' | null): void {
  if (!f.spine.records.has(appSessionId)) f.spine.set(appSessionId, `eng-${appSessionId}`, { appId: appSessionId });
  f.records.set({ lane: 'B', session: `eng-${appSessionId}`, owners: ['@machine'], ...(share === null ? {} : { shares: [{ member: org.B, grade: share }] }) }, appSessionId);
}

/** Lane A's second session, `la-2`, listed unless shared with B at `share`. */
const second = (share: 'view' | null) => laneAMember({ session: 'la-2', alias: 'second', title: 'second', launch: 'L2', ...(share === null ? {} : { shares: [{ member: org.B, grade: share }] }) });
/** Lane A's sessions: `la-1` listed (B holds `list`, below `view`), `la-2` shared with B at `view`. */
const laneAMembers = () => [laneAMember(), second('view')];

async function call(r: Remote, name: string, input: unknown, ms?: number): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`, 0, ms);
}

/** Another project of the machine's. Every case's org head lists no project, as no production head does (channel-view.ts' reach). */
const OTHER = 'proj-other';
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The `channel` feed of `project` opened (its `subbed`, or its `ended`). */
async function channelFeed(r: Remote, sub: string, project: string, credit = 4 * 1024 * 1024, ms?: number): Promise<Msg> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub, feed: 'channel', project, cursor: null, credit });
  return waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), `the answer to channel feed ${sub}`, from, ms);
}
/** The texts of the entries each `changed` frame of the feed carried, in order. */
const changed = (r: Remote, sub: string) => evs(r, sub).map((e) => (e.body as { entry: HostEntry }).entry.text);
/** Waits until the journal holds `n` entries of `project`. */
const journaled = (channel: ReturnType<typeof journal>, n: number, project = PROJECT) => until(() => channel.index.channel.history({ project, limit: 200 }, Date.now()).entries.length >= n, `${n} entries of ${project}`);

const texts = (answer: Msg) => ((answer.output as { entries: HostEntry[] }).entries ?? []).map((entry) => entry.text);

/**
 * The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F25, §Z): the spine's journal
 * with both lanes feeding it, as `mawsd` composes them. Lane B reads a session of the index in `PROJECT`'s checkout from
 * its live event batches and the sheet's record (a stand-in for the sheet's service); lane A is the endpoint's, sminos's
 * host messages on its RL10 socket. `handed` counts lane A's entries as the endpoint hands them, kept or refused.
 */
function bothLanes(f: Fixture, engine: SessionId) {
  const dir = tempDir('channel-lanes-');
  const index = new Index(join(dir.path, 'index.sqlite'));
  const batches = new Set<(payload: unknown) => void>();
  // What the service answers for each address: a record stored under another session, which this one keeps (the question
  // sheet's C8, a moved conversation), is answered for both, as `resolve` and `read` resolve an address to its record
  const models = new Map<string, SheetModel>();
  const hold = (model: SheetModel) => {
    models.set(engine, model);
    models.set(model.session, model);
  };
  const sheetListeners = new Set<SheetListener>();
  const lines: string[] = [];
  const channel = startChannel({
    index,
    sheet: {
      resolve: (session) => {
        const model = models.get(session);
        return model === undefined ? null : { storage: model.session };
      },
      read: async (session) => models.get(session) ?? null,
      onChange: (listener) => (sheetListeners.add(listener), () => void sheetListeners.delete(listener)),
    },
    onEvent: ((name: string, listener: (payload: unknown) => void) => {
      if (name === 'session.eventBatch') batches.add(listener);
      return () => void batches.delete(listener);
    }) as never,
    onEmitted: (() => () => {}) as never,
    register: (() => {}) as never,
    emit: (() => true) as never,
    log: (line) => void lines.push(line),
  });
  const handed: NewHostEntry[] = [];
  f.services.channel = { record: (entry) => (handed.push(entry), channel.record(entry)) };
  disposals.push(() => {
    channel.stop();
    index.close();
    dir.dispose();
  });
  const directory = join(dir.path, 'checkout');
  mkdirSync(directory);
  const record = index.sessions.upsertFromSummary(summary({ directory, sessionId: engine })).record;
  index.projects.setOrg(record.projectId as ProjectId, { key: `smns:${PROJECT}` as OrgKey, name: 'm8', source: 'smns', smnsId: PROJECT });
  const appSessionId = record.appId as AppSessionId;
  return {
    index, handed, lines, appSessionId,
    batch: (events: SessionEvent[]) => batches.forEach((listener) => listener({ appSessionId, events })),
    // announced under the record's storage session, with its keeper's app session, as the service announces it
    sheetChanged: (model: SheetModel) => {
      hold(model);
      const summarised = { session: model.session, appSessionId, title: null, live: null, seq: model.seq, open: 0, queued: 0, pending: model.pending.length, hidden: 0, oldestAskedAt: null, unreadable: false, ...(model.keeper === undefined ? {} : { keeper: model.keeper }) } as SheetSummary;
      sheetListeners.forEach((listener) => listener(summarised, model.session, null));
    },
    holder: (holder: { kind: 'self' } | { kind: 'terminal'; pid: number }) => index.sessions.applyEngineStatus(appSessionId, { holder }).holder.kind,
    // the session's checkout now joins another org project (its sminos id moved)
    move: (project: string) => index.projects.setOrg(record.projectId as ProjectId, { key: `smns:${project}` as OrgKey, name: 'moved', source: 'smns', smnsId: project }),
    // the record as it stands, no change announced (a read finds it)
    keep: (model: SheetModel) => void hold(model),
    entries: (project = PROJECT) => index.channel.history({ project, limit: 50 }, Date.now()).entries,
  };
}

let laneBSeq = 0;
const laneBEvent = (engine: SessionId, minute: number, body: Record<string, unknown>) =>
  ({ id: `ev-${++laneBSeq}`, sessionId: engine, at: at(minute), seq: laneBSeq, agentId: null, parentToolUseId: null, ...body }) as unknown as SessionEvent;
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('lane A’s host messages, handed to the journal', () => {
  it('journals each of sminos’s host kinds as it arrives, beside notify, with its project, its session and its src', async () => {
    const f = await startEndpoint(org, started);
    const s = await sminos(f);
    s.send(host('la-1', 1, { kind: 'message', to: 'host', text: 'the build is green', src: 'u#0' }));
    s.send(host('la-1', 2, { kind: 'question', to: 'host', text: ['Which?', 'And why?'], choices: ['A', 'B'], src: 'toolu_q' }));
    s.send(host('la-1', 3, { kind: 'answered', text: 'A', src: 'toolu_q' }));
    s.send(host('la-1', 4, { kind: 'lifecycle', text: 'not a host kind' }));
    await until(() => f.services.recorded.length >= 3, 'three entries');
    const src = (seq: number) => `${PROJECT}/mini%2Fla-1/${seq}`;
    expect(f.services.recorded).toEqual([
      { project: PROJECT, appSessionId: null, engineSessionId: 'la-1', lane: 'A', kind: 'message', text: 'the build is green', at: at(1), src: src(1) },
      { project: PROJECT, appSessionId: null, engineSessionId: 'la-1', lane: 'A', kind: 'question', text: 'Which?\n\nAnd why?', choices: ['A', 'B'], at: at(2), src: src(2) },
      { project: PROJECT, appSessionId: null, engineSessionId: 'la-1', lane: 'A', kind: 'answered', text: 'A', at: at(3), src: src(3) },
    ]);
  });

  it('journals a sheet question and its outcome under the sheet’s src for their kind; a message, and every other src, keep the host event’s', async () => {
    const f = await startEndpoint(org, started);
    const s = await sminos(f);
    const engine = '44444444-4444-4444-8444-444444444444';
    s.send(host('la-1', 1, { kind: 'question', to: 'host', text: ['Which backend?'], choices: ['Postgres', 'SQLite'], src: `sheet:${engine}:q1` }));
    s.send(host('la-1', 2, { kind: 'answered', text: '"Which backend?" → SQLite.', src: `sheet:${engine}:q1` }));
    s.send(host('la-1', 3, { kind: 'answered', text: 'dismissed', closed: 'dismissed', src: `sheet:${engine}:q2/x` }));
    s.send(host('la-1', 4, { kind: 'message', to: 'host', text: 'not a sheet’s', src: `sheet:${engine}:q3` }));
    s.send(host('la-1', 5, { kind: 'question', to: 'host', text: ['No session?'], src: 'sheet::q4' }));
    s.send(host('la-1', 6, { kind: 'question', to: 'host', text: ['An ask'], src: 'toolu_q' }));
    await until(() => f.services.recorded.length >= 6, 'six entries');
    expect(f.services.recorded.map((entry) => [entry.kind, entry.engineSessionId, entry.src])).toEqual([
      ['question', 'la-1', sheetSrc(PROJECT, engine, 'q1', 'question')],
      ['answered', 'la-1', sheetSrc(PROJECT, engine, 'q1', 'answered')],
      ['answered', 'la-1', sheetSrc(PROJECT, engine, 'q2/x', 'answered')], // its id encoded: `q2%2Fx`, no identity of another's
      ['message', 'la-1', `${PROJECT}/mini%2Fla-1/4`],
      ['question', 'la-1', `${PROJECT}/mini%2Fla-1/5`],
      ['question', 'la-1', `${PROJECT}/mini%2Fla-1/6`],
    ]);
    expect(sheetSrc(PROJECT, engine, 'q2/x', 'answered')).toBe(`${PROJECT}/sheet/${engine}/q2%2Fx/answered`);
    // the question sheet's C7: a closing's kind, as sminos names it, is handed as the outcome's structure; an answer's is not
    expect(f.services.recorded.map((entry) => entry.outcome)).toEqual([undefined, undefined, { how: 'dismissed' }, undefined, undefined, undefined]);
  });

  it('journals a message the durable host mark already holds, and the journal keeps a resend once', async () => {
    // The hub was told of la-1's first five host events before a restart (the mark moved): sminos's resend of the last 50
    // notifies nothing, and is journaled all the same.
    const services = fakeServices();
    EndpointState.open(services.machine.stateDir).setHosts({ [PROJECT]: { 'mini/la-1': 5 } });
    const f = await startEndpoint(org, started, { services });
    const channel = journal(f);
    const s = await sminos(f);
    const entries = () => channel.index.channel.history({ project: PROJECT, limit: 10 }, Date.now()).entries.map((e) => [e.text, e.src]);
    const done = host('la-1', 1, { kind: 'message', to: 'host', text: 'done', src: 'u#0' });
    s.send(done);
    s.send(done);
    s.send(host('la-1', 6, { kind: 'message', to: 'host', text: 'next', src: 'u#1' }));
    await until(() => entries().length === 2, 'the two entries');
    s.send(done);
    s.send(host('la-1', 7, { kind: 'message', to: 'host', text: 'last', src: 'u#2' }));
    await until(() => entries().length === 3, 'the last entry');
    expect(entries()).toEqual([
      ['last', `${PROJECT}/mini%2Fla-1/7`],
      ['next', `${PROJECT}/mini%2Fla-1/6`],
      ['done', `${PROJECT}/mini%2Fla-1/1`],
    ]);
  });
});

// The question sheet's C5 (F25, §Z; clause A.m): one sheet question and its outcome, told by both lanes, is two entries
// in the journal, whichever lane tells each first and whoever holds the session at either arrival; the entry kept is the
// first. Today's `ask`, told by both lanes too, is measured beside it, unchanged.
describe('a sheet question and its outcome, told by both lanes', () => {
  const ENGINE = '33333333-3333-4333-8333-333333333333' as SessionId;
  const QUESTION = 'Which backend should the board use?';
  const MOVED = 'proj-moved';
  // the record once the person answered q1
  const ANSWERED = {
    v: 1, session: ENGINE, seq: 4, open: [], hidden: [], sent: [],
    pending: [{ key: 'k1', id: 'q1', revision: 1, by: 'maws', at: at(3), acceptedAt: at(3), recipient: 'main', taken: false, acrossStop: false, question: { multiSelect: false, askedAt: at(1), asker: 'main', question: QUESTION, options: ['Postgres', 'SQLite'] }, kind: 'answer', images: [], picks: ['SQLite'], text: '', places: [2] }],
    closed: { q1: { at: at(3), revision: 1, asker: 'main', how: 'answered', receipt: 'SQLite', places: [2] } },
  } as unknown as SheetModel;
  type Lanes = ReturnType<typeof bothLanes>;
  type Step = (lanes: Lanes, s: Awaited<ReturnType<typeof sminos>>) => Promise<void> | void;
  let seq = 0;
  /** Lane A's host message, waited for until the endpoint has handed it to the journal (kept or refused). */
  const fromSminos = (lanes: Lanes, s: Awaited<ReturnType<typeof sminos>>, event: Record<string, unknown>, project = PROJECT) => {
    const handed = lanes.handed.length;
    s.send(host(ENGINE, ++seq, event, project));
    return until(() => lanes.handed.length > handed, 'lane A’s entry handed to the journal').then(() => {});
  };
  const steps: Record<string, Step> = {
    // the live call and its result, which lane B reads; then one read of the record
    'B question': async (lanes) => {
      lanes.batch([
        laneBEvent(ENGINE, 1, { kind: 'tool.use', toolUseId: 'toolu_sheet', toolName: 'mcp__sminos__AskUserQuestion', input: { ask: [{ question: QUESTION, header: 'Backend', options: [{ label: 'Postgres', description: 'a' }, { label: 'SQLite', description: 'b' }], multiSelect: false }] }, apiMessageId: 'api-1', messageUuid: 'mu-1' }),
        laneBEvent(ENGINE, 1, { kind: 'tool.result', toolUseId: 'toolu_sheet', content: [{ type: 'text', text: 'Added q1.' }], isError: false, structured: null, spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid: 'res-1' }),
      ]);
      await settled();
    },
    // the person answered: the record's change
    'B outcome': async (lanes) => {
      lanes.sheetChanged(ANSWERED);
      await settled();
    },
    // what sminos's projection writes to the project log, as its daemon's uplink brings it
    'A question': (lanes, s) => fromSminos(lanes, s, { kind: 'question', to: 'host', text: [QUESTION], choices: ['Postgres', 'SQLite'], src: `sheet:${ENGINE}:q1`, ts: at(1) }),
    'A outcome': (lanes, s) => fromSminos(lanes, s, { kind: 'answered', text: `"${QUESTION}" → SQLite.`, src: `sheet:${ENGINE}:q1`, ts: at(3) }),
    // the same, as sminos would name another project for them (its projection placed the question after a move)
    'A question, naming the new project': (lanes, s) => fromSminos(lanes, s, { kind: 'question', to: 'host', text: [QUESTION], choices: ['Postgres', 'SQLite'], src: `sheet:${ENGINE}:q1`, ts: at(1) }, MOVED),
    'A outcome, naming the new project': (lanes, s) => fromSminos(lanes, s, { kind: 'answered', text: `"${QUESTION}" → SQLite.`, src: `sheet:${ENGINE}:q1`, ts: at(3) }, MOVED),
    'the session moves to another project': (lanes) => void lanes.move(MOVED),
    'the record closes q1, with no change announced': (lanes) => lanes.keep(ANSWERED),
    'a terminal holds it': (lanes) => void expect(lanes.holder({ kind: 'terminal', pid: 4242 })).toBe('terminal'),
    'MAWS holds it': (lanes) => void expect(lanes.holder({ kind: 'self' })).toBe('self'),
  };
  const orders: { name: string; steps: string[]; kept: [question: 'A' | 'B', outcome: 'A' | 'B'] }[] = [
    { name: 'lane B first', steps: ['B question', 'B outcome', 'A question', 'A outcome'], kept: ['B', 'B'] },
    { name: 'lane A first', steps: ['A question', 'A outcome', 'B question', 'B outcome'], kept: ['A', 'A'] },
    { name: 'lane B’s question first, a terminal taking the session before lane A’s arrive, lane A’s outcome first', steps: ['MAWS holds it', 'B question', 'a terminal holds it', 'A question', 'A outcome', 'B outcome'], kept: ['B', 'A'] },
    { name: 'lane A’s question first while a terminal holds it, MAWS taking it before lane B’s arrive, lane B’s outcome first', steps: ['a terminal holds it', 'A question', 'MAWS holds it', 'B question', 'B outcome', 'A outcome'], kept: ['A', 'B'] },
  ];
  // Review finding 4: a question and its outcome stay on the project the question was first recorded under, across a
  // move of the session's checkout to another project, whichever lane tells each.
  const moves: { name: string; steps: string[]; kept: [question: 'A' | 'B', outcome: 'A' | 'B'] }[] = [
    { name: 'a move between the question and its outcome', steps: ['B question', 'the session moves to another project', 'B outcome', 'A question', 'A outcome'], kept: ['B', 'B'] },
    { name: 'a move between the two lanes’ questions, lane A’s first', steps: ['A question', 'the session moves to another project', 'B question', 'B outcome', 'A outcome'], kept: ['A', 'B'] },
    { name: 'a move between the two lanes’ questions, lane B’s first, sminos naming the new project', steps: ['B question', 'the session moves to another project', 'A question, naming the new project', 'A outcome, naming the new project', 'B outcome'], kept: ['B', 'A'] },
  ];
  for (const order of moves) {
    it(`is two entries on the question’s own project, ${order.name}`, async () => {
      const f = await startEndpoint(org, started);
      const lanes = bothLanes(f, ENGINE);
      const s = await sminos(f);
      for (const step of order.steps) await steps[step]!(lanes, s);
      expect(lanes.entries().map(({ kind, lane, src }) => [kind, lane, src])).toEqual([
        ['answered', order.kept[1], sheetSrc(PROJECT, ENGINE, 'q1', 'answered')],
        ['question', order.kept[0], sheetSrc(PROJECT, ENGINE, 'q1', 'question')],
      ]);
      expect(lanes.entries(MOVED)).toEqual([]);
      expect(lanes.lines).toEqual([]);
    });
  }

  // Review finding 5: the outcome is looked for right after a question's entry is recorded by either lane, so one already
  // in the record when lane A's question arrives is recorded with no later change of the record and no outcome of lane A's.
  it('records the outcome the record already shows once lane A records the question, once', async () => {
    const f = await startEndpoint(org, started);
    const lanes = bothLanes(f, ENGINE);
    const s = await sminos(f);
    for (const step of ['the record closes q1, with no change announced', 'A question']) await steps[step]!(lanes, s);
    await until(() => lanes.entries().length === 2, 'the outcome lane B read from the record');
    await steps['A question']!(lanes, s); // sminos's resend
    await settled();
    expect(lanes.entries().map(({ kind, lane, text, src }) => [kind, lane, text, src])).toEqual([
      ['answered', 'B', 'SQLite', sheetSrc(PROJECT, ENGINE, 'q1', 'answered')],
      ['question', 'A', QUESTION, sheetSrc(PROJECT, ENGINE, 'q1', 'question')],
    ]);
    expect(lanes.lines).toEqual([]);
  });

  for (const order of orders) {
    it(`is two entries, ${order.name}`, async () => {
      const f = await startEndpoint(org, started);
      const lanes = bothLanes(f, ENGINE);
      const s = await sminos(f);
      for (const step of order.steps) await steps[step]!(lanes, s);
      expect(lanes.entries().map(({ kind, lane, src }) => [kind, lane, src])).toEqual([
        ['answered', order.kept[1], sheetSrc(PROJECT, ENGINE, 'q1', 'answered')],
        ['question', order.kept[0], sheetSrc(PROJECT, ENGINE, 'q1', 'question')],
      ]);
      expect(lanes.handed).toHaveLength(2); // lane A's two were handed, kept or refused
      expect(lanes.lines).toEqual([]);
    });
  }

  // After a move (the question sheet's C8): the session MAWS runs (`ENGINE`, K) keeps the record of the session it
  // continued, stored under that session (`STORED`, S). sminos keys the record's questions by S (`sheet:<S>:<id>`, from
  // K's writer); lane B reads K's call and keys it by the record the sheet's service resolves K to, so each half is one
  // entry, under S, in every order of arrival.
  const STORED = '66666666-6666-4666-8666-666666666666' as SessionId;
  const movedOf = (model: SheetModel) => ({ ...model, session: STORED, keeper: ENGINE, keeperGen: 1 }) as SheetModel;
  const movedSteps: Record<string, Step> = {
    ...steps,
    // K adopted S's record at its start, before it asked: the service holds it
    'K keeps S’s record': (lanes) => lanes.keep(movedOf({ ...ANSWERED, seq: 2, pending: [], closed: {} })),
    'B outcome': async (lanes) => {
      lanes.sheetChanged(movedOf(ANSWERED));
      await settled();
    },
    'A question': (lanes, s) => fromSminos(lanes, s, { kind: 'question', to: 'host', text: [QUESTION], choices: ['Postgres', 'SQLite'], src: `sheet:${STORED}:q1`, ts: at(1) }),
    'A outcome': (lanes, s) => fromSminos(lanes, s, { kind: 'answered', text: `"${QUESTION}" → SQLite.`, src: `sheet:${STORED}:q1`, ts: at(3) }),
  };
  for (const order of orders) {
    it(`is two entries under the record’s storage session after a move, ${order.name}`, async () => {
      const f = await startEndpoint(org, started);
      const lanes = bothLanes(f, ENGINE);
      const s = await sminos(f);
      for (const step of ['K keeps S’s record', ...order.steps]) await movedSteps[step]!(lanes, s);
      expect(lanes.entries().map(({ kind, lane, src }) => [kind, lane, src])).toEqual([
        ['answered', order.kept[1], sheetSrc(PROJECT, STORED, 'q1', 'answered')],
        ['question', order.kept[0], sheetSrc(PROJECT, STORED, 'q1', 'question')],
      ]);
      expect(lanes.handed).toHaveLength(2);
      expect(lanes.lines).toEqual([]);
    });
  }

  // The question sheet's C7 (one wording): an outcome reads the same whichever lane tells it first, in MAWS's words, made at
  // the journal's boundary from its structure: lane B's from the record it reads; lane A's from the closing sminos's event
  // names, or, for an answer, from the record sminos projected it from (here as the person left it, sminos's line beside).
  describe('one wording', () => {
    const OPTIONS = ['Postgres', 'SQLite'];
    const asked = { multiSelect: false, askedAt: at(1), asker: 'main', question: QUESTION, options: OPTIONS };
    const base = { key: 'k1', id: 'q1', revision: 1, by: 'maws', at: at(3), acceptedAt: at(3), recipient: 'main', taken: false, acrossStop: false, question: asked };
    const answer = (picks: string[], text: string) => ({ ...base, kind: 'answer', images: [], picks, text, places: picks.map((pick) => OPTIONS.indexOf(pick) + 1) });
    const closedAs = (how: string, more: Record<string, unknown> = {}) => ({ at: at(3), revision: 1, asker: 'main', how, ...more });
    const recordOf = (pending: unknown[], closed: unknown) => ({ v: 1, session: ENGINE, seq: 4, open: [], hidden: [], sent: [], pending, closed: { q1: closed } }) as unknown as SheetModel;
    const said = (body: string) => `"${QUESTION}" → ${body}`; // sminos's line for an answer (sminos_sheet_step.py, `said`)
    const outcomes: { name: string; record: SheetModel; laneA: Record<string, unknown>; words: string }[] = [
      { name: 'answered by its labels', record: recordOf([answer(['SQLite'], '')], closedAs('answered', { receipt: 'SQLite', places: [2] })), laneA: { text: said('SQLite.') }, words: 'SQLite' },
      { name: 'answered by the person’s text', record: recordOf([answer([], 'A flat file, for now.')], closedAs('answered', { receipt: 'A flat file, for now.', places: [] })), laneA: { text: said('their text: "A flat file, for now."') }, words: 'A flat file, for now.' },
      { name: 'answered by both', record: recordOf([answer(['SQLite'], 'until the board outgrows it')], closedAs('answered', { receipt: 'SQLite', places: [2] })), laneA: { text: said('SQLite. Their text: "until the board outgrows it"') }, words: 'SQLite; until the board outgrows it' },
      // delivered since: the record keeps the closed question's receipt alone, which either lane then reads
      { name: 'answered by both and delivered', record: recordOf([], closedAs('answered', { receipt: 'SQLite', places: [2], deliveredAt: at(4) })), laneA: { text: said('SQLite. Their text: "until the board outgrows it"') }, words: 'SQLite' },
      { name: 'dismissed', record: recordOf([{ ...base, kind: 'dismiss' }], closedAs('dismissed')), laneA: { text: 'dismissed', closed: 'dismissed' }, words: 'Dismissed' },
      { name: 'withdrawn', record: recordOf([], closedAs('withdrawn')), laneA: { text: 'withdrawn', closed: 'withdrawn' }, words: 'Withdrawn' },
      { name: 'withdrawn, the conversation moved', record: recordOf([], closedAs('withdrawn', { reason: 'moved' })), laneA: { text: 'withdrawn', closed: 'withdrawn' }, words: 'Withdrawn' },
    ];
    const told = (outcome: (typeof outcomes)[number]): Record<string, Step> => ({
      ...steps,
      'B outcome': async (lanes) => {
        lanes.sheetChanged(outcome.record);
        await settled();
      },
      // sminos projects an outcome once its record holds it: the record as the person left it, no change announced
      'the person answers': (lanes) => lanes.keep(outcome.record),
      'A outcome': (lanes, s) => fromSminos(lanes, s, { kind: 'answered', ...outcome.laneA, src: `sheet:${ENGINE}:q1`, ts: at(3) }),
    });
    const wordings: { name: string; steps: string[]; kept: 'A' | 'B' }[] = [
      { name: 'lane B first', steps: ['B question', 'B outcome', 'A question', 'A outcome'], kept: 'B' },
      { name: 'lane A first', steps: ['A question', 'the person answers', 'A outcome', 'B question', 'B outcome'], kept: 'A' },
    ];
    for (const outcome of outcomes) {
      for (const order of wordings) {
        it(`reads "${outcome.words}", ${outcome.name}, ${order.name}`, async () => {
          const f = await startEndpoint(org, started);
          const lanes = bothLanes(f, ENGINE);
          const s = await sminos(f);
          const of = told(outcome);
          for (const step of order.steps) await of[step]!(lanes, s);
          await settled();
          expect(lanes.entries().map(({ kind, lane, text, src }) => [kind, lane, text, src])).toEqual([
            ['answered', order.kept, outcome.words, sheetSrc(PROJECT, ENGINE, 'q1', 'answered')],
            ['question', order.kept, QUESTION, sheetSrc(PROJECT, ENGINE, 'q1', 'question')],
          ]);
          expect(lanes.lines).toEqual([]);
        });
      }
    }

    // sminos's removal closes a question still open once its record is gone: lane A alone tells it
    it('reads "Removed with its sheet" for a question removed with its sheet, which lane A alone tells', async () => {
      const f = await startEndpoint(org, started);
      const lanes = bothLanes(f, ENGINE);
      const s = await sminos(f);
      await steps['A question']!(lanes, s);
      await fromSminos(lanes, s, { kind: 'answered', text: 'removed with its sheet', closed: 'removed', src: `sheet:${ENGINE}:q1`, ts: at(3) });
      await settled();
      expect(lanes.entries().map(({ kind, lane, text }) => [kind, lane, text])).toEqual([['answered', 'A', 'Removed with its sheet'], ['question', 'A', QUESTION]]);
    });

    // The residue: an answer no read here can find in its record (removed before it was read) has no structure in MAWS,
    // and lane B, which reads the same record, cannot tell it either
    it('keeps sminos’s line for an answer whose record shows it to no read', async () => {
      const f = await startEndpoint(org, started);
      const lanes = bothLanes(f, ENGINE);
      const s = await sminos(f);
      await steps['A question']!(lanes, s);
      await fromSminos(lanes, s, { kind: 'answered', text: said('SQLite.'), src: `sheet:${ENGINE}:q1`, ts: at(3) });
      await settled();
      expect(lanes.entries().map(({ kind, lane, text }) => [kind, lane, text])).toEqual([['answered', 'A', said('SQLite.')], ['question', 'A', QUESTION]]);
      expect(lanes.lines).toEqual([]);
    });

    // The medium review: the read resolves an address, and may answer another record that names the session (one it
    // keeps); only the record stored under the event's own session words its outcome
    it('keeps sminos’s line where the read answers another record than the one the event names', async () => {
      const f = await startEndpoint(org, started);
      const lanes = bothLanes(f, ENGINE);
      const s = await sminos(f);
      await steps['A question']!(lanes, s);
      const other = outcomes[0]!.record;
      lanes.keep({ ...other, session: '5eed0000-0000-4000-8000-0000000000ff' } as SheetModel);
      await fromSminos(lanes, s, { kind: 'answered', text: said('SQLite.'), src: `sheet:${ENGINE}:q1`, ts: at(3) });
      await settled();
      expect(lanes.entries().map(({ kind, lane, text }) => [kind, lane, text])).toEqual([['answered', 'A', said('SQLite.')], ['question', 'A', QUESTION]]);
    });
  });

  // The control: a MAWS ask of one question, which lane B keys by the ask (`…/lane-b/<app>/ask/<askId>/<question>`) and
  // sminos by its own src (the ask's id), recorded by the endpoint under its host event's `<project>/<writer>/<seq>`.
  // Measured, not changed by this child: whatever count it shows in each order.
  const askSteps: Record<string, Step> = {
    'B question': (lanes) => lanes.batch([laneBEvent(ENGINE, 1, { kind: 'maws.ask.opened', askId: 'toolu_ask', toolUseId: 'toolu_ask', requestId: 'req-1', blocking: false, title: 'Before I build', context: null, questions: [{ id: 'q1', question: QUESTION, modality: 'choice', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] })]),
    'B outcome': (lanes) => lanes.batch([laneBEvent(ENGINE, 3, { kind: 'maws.ask.answered', askId: 'toolu_ask', toolUseId: 'toolu_ask', answers: [{ id: 'q1', question: QUESTION, status: 'answered', value: ['SQLite'] }], delivery: 'steer' })]),
    'A question': (lanes, s) => fromSminos(lanes, s, { kind: 'question', to: 'host', text: [QUESTION], choices: ['Postgres', 'SQLite'], src: 'toolu_ask', ts: at(1) }),
    'A outcome': (lanes, s) => fromSminos(lanes, s, { kind: 'answered', text: 'SQLite', src: 'toolu_ask', ts: at(3) }),
  };
  for (const order of [{ name: 'lane B first', steps: ['B question', 'B outcome', 'A question', 'A outcome'] }, { name: 'lane A first', steps: ['A question', 'A outcome', 'B question', 'B outcome'] }]) {
    it(`the control: today’s ask, ${order.name}, is four entries, each lane’s question and answer`, async () => {
      const f = await startEndpoint(org, started);
      const lanes = bothLanes(f, ENGINE);
      const s = await sminos(f);
      for (const step of order.steps) await askSteps[step]!(lanes, s);
      expect(lanes.entries().map(({ kind, lane }) => `${lane} ${kind}`).sort()).toEqual(['A answered', 'A question', 'B answered', 'B question']);
    });
  }
});

describe('channel.history, view-filtered lane by lane', () => {
  it('is offered as a machine call under the `each-session` rule, admitted at `list` and cut at `view`', () => {
    expect(OFFERS.commands['channel.history']).toEqual({ kind: 'call', executor: 'machine', target: 'each-session', grade: 'list' });
    expect(gradeOf('channel.history')).toBe('view');
  });

  it('answers a member the entries of the sessions they view, a lane A one by sminos’s record and a lane B one by the spine’s, and the machine’s owner every one', async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    const s = await sminos(f, laneAMembers());
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    s.send(host('la-1', 1, { kind: 'message', to: 'host', text: 'A listed' }));
    s.send(host('la-2', 2, { kind: 'question', to: 'host', text: ['A shared?'], choices: ['yes'] }));
    await until(() => channel.index.channel.history({ project: PROJECT, limit: 10 }, Date.now()).entries.length === 2, 'lane A’s entries');
    channel.record(laneB('app-1', 3, 'B shared'));
    channel.record(laneB('app-2', 4, 'B listed'));
    channel.record(laneB('app-9', 5, 'B unrecorded'));
    const [a, b] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)];

    expect(texts(await call(b, 'channel.history', { project: PROJECT }))).toEqual(['B shared', 'A shared?']);
    expect(texts(await call(a, 'channel.history', { project: PROJECT }))).toEqual(['B listed', 'B shared', 'A shared?', 'A listed']);
    expect(await call(b, 'channel.history', { project: PROJECT })).toMatchObject({ ok: true, output: { more: false } });

    // A share withdrawn on each lane: the next answer leaves its entries out.
    s.send({ t: 'member', ...second(null) });
    shared(f, 'app-1', null);
    await until(() => f.endpoint.rl10.members.get('la-2')?.shares === undefined, 'la-2’s share withdrawn');
    expect(texts(await call(b, 'channel.history', { project: PROJECT }))).toEqual([]);

    // The registry's schema, though the row carries its own grade.
    expect(await call(b, 'channel.history', { project: PROJECT, limit: 201 })).toMatchObject({ ok: false, error: { code: 'malformed' } });
    expect(await call(b, 'channel.history', { project: PROJECT, extra: 1 })).toMatchObject({ ok: false, error: { code: 'malformed' } });
  });

  it('fills a page with the entries the member views, past a full page of others’, and pages on from its last', async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    channel.record(laneB('app-1', 1, 'mine 1'));
    channel.record(laneB('app-1', 2, 'mine 2'));
    channel.record(laneB('app-1', 3, 'mine 3'));
    for (let i = 0; i < 250; i++) channel.record({ ...laneB('app-2', 10 + i, `other ${i}`) });
    const b = await openRemote(f, org.b1, org.B);

    const first = await call(b, 'channel.history', { project: PROJECT, limit: 2 });
    expect(first).toMatchObject({ ok: true, output: { more: true } });
    expect(texts(first)).toEqual(['mine 3', 'mine 2']);
    const last = (first.output as { entries: HostEntry[] }).entries[1].id;
    const second = await call(b, 'channel.history', { project: PROJECT, limit: 2, before: last });
    expect(second).toMatchObject({ ok: true, output: { more: false } });
    expect(texts(second)).toEqual(['mine 1']);
  });
  it('answers each project’s own entries though the org’s head lists no project, and an id the machine holds nothing of as an empty page', async () => {
    const f = await startEndpoint(org, started);
    expect(f.chain[f.chain.length - 1].state.projects).toEqual([]); // production's shape: no head lists a project
    const channel = journal(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    channel.record(laneB('app-1', 1, 'B shared'));
    channel.record(laneB('app-2', 2, 'B listed'));
    channel.record({ ...laneB('app-1', 3, 'B elsewhere'), project: OTHER, src: `${OTHER}/lane-b/app-1/call/t3` });
    const b = await openRemote(f, org.b1, org.B);
    expect(texts(await call(b, 'channel.history', { project: PROJECT }))).toEqual(['B shared']);
    expect(texts(await call(b, 'channel.history', { project: OTHER }))).toEqual(['B elsewhere']);
    expect(await call(b, 'channel.history', { project: 'proj-unknown' })).toMatchObject({ ok: true, output: { entries: [], more: false } });
  });

  it('names each entry by an opaque cursor, the feed’s as history’s, and pages nothing from one it didn’t give the member, one placement read whatever it is', async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    channel.record(laneB('app-2', 1, 'hidden'));
    channel.record(laneB('app-1', 2, 'mine 1'));
    channel.record(laneB('app-1', 3, 'mine 2'));
    const [a, b] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)];

    const first = await call(b, 'channel.history', { project: PROJECT, limit: 1 });
    expect(first).toMatchObject({ ok: true, output: { more: true } });
    const [mine] = (first.output as { entries: HostEntry[] }).entries;
    expect(mine.text).toBe('mine 2');
    expect(mine.id).not.toMatch(/^[0-9]+$/);
    await channelFeed(b, 'ch', PROJECT);
    expect(((await snapshot(b, 'ch')).body.entries as HostEntry[]).map((e) => [e.text, e.id])[0]).toEqual(['mine 2', mine.id]);

    const hidden = (await call(a, 'channel.history', { project: PROJECT })).output as { entries: HostEntry[] };
    const theirs = hidden.entries.find((e) => e.text === 'hidden')!.id;
    const placements = () => f.host.calls.filter((c) => c.name === 'session.get').length;
    // A cursor of this member's with one character changed. The FIRST one: every bit of it is read, where the last
    // character of an unpadded base64url string of this length carries two bits the decoder drops, so a changed tail
    // could decode to the very bytes of `mine.id` (about one run in a thousand) and page as the real cursor does.
    const forged = `${mine.id.startsWith('A') ? 'B' : 'A'}${mine.id.slice(1)}`;
    for (const before of [theirs, '1', '3', forged]) {
      const from = placements();
      expect(await call(b, 'channel.history', { project: PROJECT, before }), before).toMatchObject({ ok: true, output: { entries: [], more: false } });
      expect(placements() - from, before).toBe(1);
    }
    const second = await call(b, 'channel.history', { project: PROJECT, before: mine.id });
    expect(second).toMatchObject({ ok: true, output: { more: false } });
    expect(texts(second)).toEqual(['mine 1']);
  });
  it('holds a member to a placement heard while the call reads, before it read the session: a record placing no engine for a moment hides its entries', async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    shared(f, 'app-1', 'view');
    channel.record(laneB('app-1', 1, 'B shared'));
    const b = await openRemote(f, org.b1, org.B);
    const page = f.spine.handlers.get('channel.history')!;
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    f.spine.handle('channel.history', async (input, context) => (await gate, page(input, context)));
    const answer = call(b, 'channel.history', { project: PROJECT });
    await until(() => f.host.calls.some((c) => c.name === 'channel.history'), 'the first page asked');
    f.host.emitMachine('session.changed', { record: { appId: 'app-1', engineSessionId: null }, revision: 2 });
    f.host.emitMachine('session.changed', { record: { appId: 'app-1', engineSessionId: 'eng-app-1' }, revision: 3 });
    go();
    expect(await answer).toMatchObject({ ok: true, output: { entries: [], more: false } });
  });

  it('pages exactly past the most the journal holds of others’ largest entries, within the device’s call deadline, as the feed’s snapshot does', { timeout: 120_000 }, async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    channel.record(laneB('app-1', 1, 'mine'));
    const big = 'x'.repeat(64 * 1024);
    for (let i = 0; i < 1_999; i++) channel.record({ ...laneB('app-2', 2 + i, big), src: `${PROJECT}/lane-b/app-2/big/${i}` });
    expect(channel.index.channel.history({ project: PROJECT, limit: 200 }, Date.now()).more).toBe(true);
    const b = await openRemote(f, org.b1, org.B);

    // the bound is the device's call deadline, so each wait below runs to it, not to the harness's 3 s default
    const DEADLINE_MS = 10_000; // the device's CALL_TIMEOUT_MS
    let from = Date.now();
    const answer = await call(b, 'channel.history', { project: PROJECT }, DEADLINE_MS);
    const historyMs = Date.now() - from;
    expect(answer).toMatchObject({ ok: true, output: { more: false } });
    expect(texts(answer)).toEqual(['mine']);

    from = Date.now();
    await channelFeed(b, 'ch', PROJECT, undefined, DEADLINE_MS);
    const snap = await snapshot(b, 'ch', 0, DEADLINE_MS);
    const snapshotMs = Date.now() - from;
    expect(snap.body).toMatchObject({ more: false });
    expect((snap.body.entries as HostEntry[]).map((e) => e.text)).toEqual(['mine']);
    if (process.env.CHANNEL_SCAN_TIMING === '1') process.stdout.write(`channel scan: history ${historyMs} ms, snapshot ${snapshotMs} ms\n`);
    expect(historyMs).toBeLessThan(DEADLINE_MS);
    expect(snapshotMs).toBeLessThan(DEADLINE_MS);
  });
});

describe('the channel feed: a project’s entries, live', () => {
  it('opens as a snapshot of the project’s newest entries the member views, then carries each of its new entries they view, and no other project’s', async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    const s = await sminos(f, laneAMembers());
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    channel.record(laneB('app-1', 1, 'before B'));
    channel.record(laneB('app-2', 2, 'before hidden'));
    s.send(host('la-2', 3, { kind: 'message', to: 'host', text: 'before A' }));
    await journaled(channel, 3);
    const [b, idle] = [await openRemote(f, org.b1, org.B), await openRemote(f, org.a1, org.A)];

    expect(await channelFeed(b, 'ch', PROJECT)).toMatchObject({ t: 'subbed', mode: 'snapshot', seq: 0 });
    const snap = await snapshot(b, 'ch');
    expect(snap.body).toMatchObject({ more: false });
    expect((snap.body.entries as HostEntry[]).map((e) => e.text)).toEqual(['before A', 'before B']);

    s.send(host('la-1', 10, { kind: 'message', to: 'host', text: 'A listed' }));
    s.send(host('la-2', 11, { kind: 'question', to: 'host', text: ['A shared?'], choices: ['yes', 'no'] }));
    s.send(host('la-2', 12, { kind: 'message', to: 'host', text: 'A elsewhere' }, OTHER));
    await journaled(channel, 5);
    await journaled(channel, 1, OTHER);
    channel.record(laneB('app-2', 13, 'B listed'));
    channel.record(laneB('app-1', 14, 'B shared'));
    channel.record({ ...laneB('app-1', 15, 'B elsewhere'), project: OTHER, src: `${OTHER}/lane-b/app-1/call/t15` });
    await until(() => changed(b, 'ch').length >= 2, 'the two changes');
    await settle();
    expect(changed(b, 'ch')).toEqual(['A shared?', 'B shared']);
    expect(evs(b, 'ch').map((e) => e.seq)).toEqual([1, 2]);
    expect((evs(b, 'ch')[0].body as { entry: HostEntry }).entry).toMatchObject({ lane: 'A', kind: 'question', choices: ['yes', 'no'], engineSessionId: 'la-2', appSessionId: null, project: PROJECT });
    // An older device, or one that holds no feed, hears nothing pushed: it reads `channel.history`.
    expect(idle.inbox.filter((m) => (m as Msg).t === 'ev' || (m as Msg).t === 'snap')).toEqual([]);
  });

  it('takes back an entry queued while the device read nothing once its share goes, on either lane, and goes on', async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    const s = await sminos(f, laneAMembers());
    shared(f, 'app-1', 'view');
    const b = await openRemote(f, org.b1, org.B);
    await channelFeed(b, 'ch', PROJECT, 1);
    await snapshot(b, 'ch'); // the snapshot spends the credit: what follows is queued, not taken
    s.send(host('la-2', 1, { kind: 'message', to: 'host', text: 'queued A' }));
    await journaled(channel, 1);
    await settle();
    expect(changed(b, 'ch')).toEqual([]);
    s.send({ t: 'member', ...second(null) }); // la-2's share goes before the device takes its entry
    await until(() => f.endpoint.rl10.members.get('la-2')?.shares === undefined, 'la-2’s share withdrawn');
    await settle();
    channel.record(laneB('app-1', 2, 'B kept'));
    await b.channel.send({ t: 'credit', sub: 'ch', bytes: 1024 * 1024 });
    await until(() => changed(b, 'ch').length >= 1, 'the next change');
    await settle();
    expect(changed(b, 'ch')).toEqual(['B kept']);

    // Lane B's share goes: its next entry stops, and the feed lives on.
    shared(f, 'app-1', null);
    channel.record(laneB('app-1', 3, 'B after'));
    s.send({ t: 'member', ...second('view') });
    await until(() => f.endpoint.rl10.members.get('la-2')?.shares !== undefined, 'la-2 shared again');
    s.send(host('la-2', 4, { kind: 'message', to: 'host', text: 'A again' }));
    await until(() => changed(b, 'ch').length >= 2, 'lane A’s entry');
    await settle();
    expect(changed(b, 'ch')).toEqual(['B kept', 'A again']);
    expect(of(b, 'ch').filter((m) => m.t === 'ended')).toEqual([]);
  });

  it('is admitted for a project the org’s head doesn’t list, and for an id the machine holds nothing of yet, whose first entry it carries once it comes', async () => {
    const f = await startEndpoint(org, started);
    expect(f.chain[f.chain.length - 1].state.projects).toEqual([]); // production's shape: no head lists a project
    const channel = journal(f);
    shared(f, 'app-1', 'view');
    shared(f, 'app-2', null);
    channel.record(laneB('app-1', 1, 'B shared'));
    const b = await openRemote(f, org.b1, org.B);
    expect(await channelFeed(b, 'ch', PROJECT)).toMatchObject({ t: 'subbed' });
    expect(((await snapshot(b, 'ch')).body.entries as HostEntry[]).map((e) => e.text)).toEqual(['B shared']);
    expect(await channelFeed(b, 'new', 'proj-new')).toMatchObject({ t: 'subbed' });
    expect((await snapshot(b, 'new')).body).toEqual({ entries: [], more: false });
    // The machine's first entries of that project, after the feed opened (a session's first question there): what the
    // member views goes, the rest is cut as in any project.
    channel.record({ ...laneB('app-2', 2, 'hidden here'), project: 'proj-new', src: 'proj-new/lane-b/app-2/call/t2' });
    channel.record({ ...laneB('app-1', 2, 'first here'), project: 'proj-new', src: 'proj-new/lane-b/app-1/call/t2' });
    await until(() => changed(b, 'new').length >= 1, 'the new project’s first entry');
    await settle();
    expect(changed(b, 'new')).toEqual(['first here']);
    expect(changed(b, 'ch')).toEqual([]);
    expect([...of(b, 'ch'), ...of(b, 'new')].filter((m) => m.t === 'ended')).toEqual([]);
  });

  it('is offered behind `rl2.channel`, refused to a web-cards device, and a sub that names no project closes the channel `malformed`', async () => {
    const { ENDPOINT_CAPABILITIES } = await import('../../src/endpoint/capabilities');
    expect(ENDPOINT_CAPABILITIES).toContain('rl2.channel');
    expect(OFFERS.feeds).toContain('channel');
    const f = await startEndpoint(org, started);
    journal(f);
    const c = await openRemote(f, org.c1, org.C, { passkey: org.passkey });
    expect(await channelFeed(c, 'ch', PROJECT)).toMatchObject({ t: 'ended', reason: 'class' });
    const b = await openRemote(f, org.b1, org.B);
    let closed: string | null = null;
    b.channel.onClose((reason) => void (closed = reason));
    await b.channel.send({ t: 'sub', sub: 'bare', feed: 'channel', cursor: null, credit: 1024 });
    await until(() => closed, 'the channel’s close');
    expect(closed).toBe('malformed');
  });
  it('takes back a queued lane B entry once its session’s record is removed, and the next entry takes its seq', async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    const s = await sminos(f, laneAMembers());
    shared(f, 'app-1', 'view');
    const b = await openRemote(f, org.b1, org.B);
    await channelFeed(b, 'ch', PROJECT, 1);
    await snapshot(b, 'ch'); // the snapshot spends the credit: what follows is queued, not taken
    channel.record(laneB('app-1', 1, 'queued B'));
    await settle();
    f.spine.records.delete('app-1');
    f.host.emitMachine('session.removed', { appSessionId: 'app-1', revision: 2 });
    await settle();
    s.send(host('la-2', 2, { kind: 'message', to: 'host', text: 'next A' }));
    await journaled(channel, 2);
    await b.channel.send({ t: 'credit', sub: 'ch', bytes: 1024 * 1024 });
    await until(() => changed(b, 'ch').length >= 1, 'the next change');
    await settle();
    expect(changed(b, 'ch')).toEqual(['next A']);
    expect(evs(b, 'ch').map((e) => e.seq)).toEqual([1]);
  });

  it('ranks a new lane B entry by its session’s record as it stands, not a placement it read before the record moved', async () => {
    const f = await startEndpoint(org, started);
    const channel = journal(f);
    const s = await sminos(f, laneAMembers());
    shared(f, 'app-1', 'view');
    const b = await openRemote(f, org.b1, org.B);
    await channelFeed(b, 'ch', PROJECT);
    await snapshot(b, 'ch');
    channel.record(laneB('app-1', 1, 'B first'));
    await until(() => changed(b, 'ch').length >= 1, 'the first change');
    f.spine.set('app-1', 'eng-private', { appId: 'app-1' }); // moved to a private engine; its `session.changed` not yet heard
    channel.record(laneB('app-1', 2, 'after the move'));
    s.send(host('la-2', 3, { kind: 'message', to: 'host', text: 'next A' }));
    await until(() => changed(b, 'ch').length >= 2, 'the next change');
    await settle();
    expect(changed(b, 'ch')).toEqual(['B first', 'next A']);
  });
});

/**
 * Records whose lane B record of a session in `withheld` is read as members.ts reads one whose hand-off mark is not durable
 * yet: none under an app session, the member's under none (`peek`).
 */
class Withholding extends Records {
  readonly withheld = new Set<string>();
  peek(target: SessionTarget): SessionRecord | null {
    return target.lane === 'B' && target.appSessionId !== '' && this.withheld.has(target.session) ? null : this.record(target);
  }
}

// The question sheet's C7 (a pair's visibility; the ledger's rule, docs/doperpowers/ledgers/2026-12-04-question-sheet-c7.md):
// what a member who does not hold a sheet question's session is shown of it and its outcome is decided by the pair, its
// session S (the src's) and the spine's binding of S (the record's keeper K, the app session X the index joins K to), on
// every identity a lane's rule applies to, not by the lane of the row the journal kept. Each case tells four pairs, the
// journal keeping lane A's or lane B's row of each half in every combination, and reads them by history, by the feed's
// snapshot, then live on the feed.
describe('a sheet pair, to a member who does not hold its session', () => {
  const S = '55555555-5555-4555-8555-555555555555';
  const K = '66666666-6666-4666-8666-666666666666';
  const X = 'app-sheet';
  type Lane = 'A' | 'B';
  const ORDERS: Array<[question: Lane, outcome: Lane]> = [['A', 'A'], ['B', 'B'], ['A', 'B'], ['B', 'A']];
  type Writers = { question: string; answered: string };
  let minute = 100;

  /** Pair `id` told by both lanes, the journal keeping `order`'s lane of each half; lane A's rows name `writers`' sessions. */
  function tell(channel: ProjectChannel, id: string, order: [Lane, Lane], writers: Writers = { question: S, answered: S }): void {
    for (const [kind, first] of [['question', order[0]], ['answered', order[1]]] as const) {
      const said = { project: PROJECT, kind, text: `${id} ${kind}`, at: at(++minute), src: sheetSrc(PROJECT, S, id, kind) };
      const a: NewHostEntry = { ...said, appSessionId: null, engineSessionId: writers[kind] as SessionId, lane: 'A' };
      const b: NewHostEntry = { ...said, appSessionId: X as AppSessionId, engineSessionId: S as SessionId, lane: 'B' };
      for (const entry of first === 'A' ? [a, b] : [b, a]) channel.record(entry);
    }
  }
  const isPair = (text: string) => / (question|answered)$/.test(text);
  const pairs = (from: number) => ORDERS.flatMap((_, n) => [`q${from + n} question`, `q${from + n} answered`]).sort();
  const SHOWN = { history: pairs(1), snapshot: pairs(1), live: pairs(5) };
  const HIDDEN = { history: [], snapshot: [], live: [] };

  /** The spine's binding of S (`sheet.session`): the record's keeper where it moved, and the app session the index joins it to. */
  function bind(f: Fixture, binding: { keeper?: string; app: string | null }): { asked: () => number } {
    let asked = 0;
    f.spine.handle('sheet.session', () => {
      asked++;
      return { placement: binding.app === null ? null : { appSessionId: binding.app }, ...(binding.keeper === undefined ? {} : { keeper: binding.keeper }) };
    });
    return { asked: () => asked };
  }
  /** A terminal session as sminos states it (a lane A member), shared with B at `view` where `viewed`. */
  const terminal = (session: string, viewed: boolean) => laneAMember({ session, alias: `t-${session.slice(0, 4)}`, title: session.slice(0, 4), launch: `L-${session.slice(0, 4)}`, ...(viewed ? { shares: [{ member: org.B, grade: 'view' }] } : {}) });
  /** X's record in the spine, placed on `engine`, and its lane B record, shared with B at `view` where `viewed`. */
  function maws(f: Fixture, engine: string, viewed: boolean): void {
    f.spine.set(X, engine, { appId: X });
    f.records.set({ lane: 'B', session: engine, owners: ['@machine'], ...(viewed ? { shares: [{ member: org.B, grade: 'view' }] } : {}) }, X);
  }
  async function start(options: StartOptions = {}) {
    const f = await startEndpoint(org, started, options);
    const channel = journal(f);
    shared(f, 'app-1', 'view');
    return { f, channel, b: await openRemote(f, org.b1, org.B) };
  }
  /** The four orders' pairs as each reader is given them: by history and the feed's snapshot, then four more pairs live. */
  async function given(channel: ProjectChannel, readers: Remote[], writers?: Writers) {
    ORDERS.forEach((order, n) => tell(channel, `q${n + 1}`, order, writers));
    const seen: Array<{ history: string[]; snapshot: string[]; live: string[] }> = [];
    for (const reader of readers) {
      const history = texts(await call(reader, 'channel.history', { project: PROJECT })).filter(isPair).sort();
      await channelFeed(reader, 'ch', PROJECT);
      const snap = ((await snapshot(reader, 'ch')).body.entries as HostEntry[]).map((entry) => entry.text).filter(isPair).sort();
      seen.push({ history, snapshot: snap, live: [] });
    }
    ORDERS.forEach((order, n) => tell(channel, `q${n + 5}`, order, writers));
    channel.record(laneB('app-1', ++minute, 'after the pairs'));
    for (const [n, reader] of readers.entries()) {
      await until(() => changed(reader, 'ch').includes('after the pairs'), 'the entry after the live pairs');
      seen[n]!.live = changed(reader, 'ch').filter(isPair).sort();
    }
    return seen;
  }

  for (const viewed of [true, false]) {
    const what = viewed ? 'shown to a member who views' : 'hidden from a member only listed on';
    it(`of a MAWS-run session: ${what} its app session, whichever lane’s rows were kept`, async () => {
      const { f, channel, b } = await start();
      maws(f, S, viewed);
      bind(f, { app: X });
      expect(await given(channel, [b])).toEqual([viewed ? SHOWN : HIDDEN]);
    });

    it(`of a terminal session the index joins to an app session: ${what} its lane A record, whichever lane’s rows were kept`, async () => {
      const { f, channel, b } = await start();
      await sminos(f, [terminal(S, viewed)]);
      f.spine.set(X, S, { appId: X }); // X's record places S, a lane A member: no lane B record ranks it
      bind(f, { app: X });
      expect(await given(channel, [b])).toEqual([viewed ? SHOWN : HIDDEN]);
    });
  }

  const views: Array<[name: string, views: string[], shown: boolean]> = [['its storage session alone', ['S'], false], ['its keeper alone', ['K'], false], ['both', ['S', 'K'], true]];
  for (const [name, viewing, shown] of views) {
    it(`of a record moved from one terminal session to another, lane A members both: ${shown ? 'shown' : 'hidden'} to a member who views ${name}, whichever lane’s rows were kept`, async () => {
      const { f, channel, b } = await start();
      await sminos(f, [terminal(S, viewing.includes('S')), terminal(K, viewing.includes('K'))]);
      f.spine.set(X, K, { appId: X }); // X's record places K, a lane A member: no lane B record ranks it
      bind(f, { keeper: K, app: X });
      expect(await given(channel, [b], { question: S, answered: K })).toEqual([shown ? SHOWN : HIDDEN]);
    });

    const named = name.replace('its keeper', 'its app session');
    it(`of a record moved from a terminal session into MAWS, lane A on the one and lane B on the other: ${shown ? 'shown' : 'hidden'} to a member who views ${named}, whichever lane’s rows were kept`, async () => {
      const { f, channel, b } = await start();
      await sminos(f, [terminal(S, viewing.includes('S'))]);
      maws(f, K, viewing.includes('K'));
      bind(f, { keeper: K, app: X });
      expect(await given(channel, [b], { question: S, answered: K })).toEqual([shown ? SHOWN : HIDDEN]);
    });
  }

  it('of a session no lane holds a record of: shown to nobody, the machine’s owner neither', async () => {
    const { f, channel, b } = await start();
    f.spine.set(X, S, { appId: X });
    bind(f, { app: X });
    const a = await openRemote(f, org.a1, org.A);
    expect(await given(channel, [b, a])).toEqual([HIDDEN, HIDDEN]);
  });

  it('of a record whose lane B record is withheld for its hand-off mark: lane B applies and fails, so hidden though the member views both records', async () => {
    const records = new Withholding();
    const { f, channel, b } = await start({ records });
    await sminos(f, [terminal(S, true)]);
    maws(f, K, true);
    records.withheld.add(K);
    bind(f, { keeper: K, app: X });
    expect(await given(channel, [b], { question: S, answered: K })).toEqual([HIDDEN]);
  });

  it('of a session whose binding the spine can’t give: never shown, history answering `unavailable` and the feed ending `unavailable`', async () => {
    const { f, channel, b } = await start();
    maws(f, S, true);
    f.spine.handle('sheet.session', () => {
      throw new Error('The index is unavailable: no session is placed.');
    });
    ORDERS.forEach((order, n) => tell(channel, `q${n + 1}`, order));
    expect(await call(b, 'channel.history', { project: PROJECT })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(await channelFeed(b, 'ch', PROJECT)).toMatchObject({ t: 'ended', reason: 'unavailable' });
    expect(of(b, 'ch').filter((m) => m.t === 'snap' || m.t === 'ev')).toEqual([]);
  });

  it('holds a lane A row of a MAWS-run session’s pair until its app session is placed, then sends it', async () => {
    const { f, channel, b } = await start();
    maws(f, S, true);
    bind(f, { app: X });
    await channelFeed(b, 'ch', PROJECT);
    await snapshot(b, 'ch');
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    let asked = false;
    f.spine.handle('session.get', async (input) => {
      const app = (input as { appSessionId: string }).appSessionId;
      if (app === X) {
        asked = true;
        await gate;
      }
      return f.spine.records.get(app) ?? null;
    });
    tell(channel, 'q1', ['A', 'A']);
    await until(() => asked, 'the app session’s placement asked');
    await settle();
    expect(changed(b, 'ch')).toEqual([]);
    go();
    await until(() => changed(b, 'ch').length >= 2, 'the pair once placed');
    expect(changed(b, 'ch')).toEqual(['q1 question', 'q1 answered']);
  });

  it('pages on from a lane A row of a MAWS-run session’s pair; a cursor of three fields is ranked as before; a forged one costs one placement read and no binding', async () => {
    const { f, channel, b } = await start();
    maws(f, S, true);
    const binding = bind(f, { app: X });
    channel.record(laneB('app-1', ++minute, 'older'));
    tell(channel, 'q1', ['A', 'A']);
    const first = await call(b, 'channel.history', { project: PROJECT, limit: 1 });
    expect(first).toMatchObject({ ok: true, output: { more: true } });
    expect(texts(first)).toEqual(['q1 answered']);
    const [answered] = (first.output as { entries: HostEntry[] }).entries;
    const second = await call(b, 'channel.history', { project: PROJECT, limit: 1, before: answered!.id });
    expect(texts(second)).toEqual(['q1 question']);
    const third = await call(b, 'channel.history', { project: PROJECT, limit: 1, before: (second.output as { entries: HostEntry[] }).entries[0]!.id });
    expect(texts(third)).toEqual(['older']);
    // the same row's cursor as sealed before a sheet entry's carried its pair: ranked by its own lane, nobody's here
    const row = channel.index.channel.history({ project: PROJECT, limit: 10 }, Date.now()).entries.find((entry) => entry.text === 'q1 answered')!;
    const old = new ChannelCursors(() => join(f.services.machine.stateDir, 'channel')).seal({ ...row, src: `${PROJECT}/mini/${row.id}` });
    expect(await call(b, 'channel.history', { project: PROJECT, before: old })).toMatchObject({ ok: true, output: { entries: [], more: false } });
    const placements = () => f.host.calls.filter((c) => c.name === 'session.get').length;
    const [reads, asked] = [placements(), binding.asked()];
    const forged = `${answered!.id.startsWith('A') ? 'B' : 'A'}${answered!.id.slice(1)}`;
    expect(await call(b, 'channel.history', { project: PROJECT, before: forged })).toMatchObject({ ok: true, output: { entries: [], more: false } });
    expect([placements() - reads, binding.asked() - asked]).toEqual([1, 0]);
  });

  it('reads again when a share of the pair’s app session lands while the read is out, and shows the pair', async () => {
    const { f, channel, b } = await start();
    maws(f, S, false);
    bind(f, { app: X });
    shared(f, 'app-2', null);
    for (let i = 0; i < 250; i++) channel.record(laneB('app-2', ++minute, `hidden ${i}`));
    ORDERS.forEach((order, n) => tell(channel, `q${n + 1}`, order));
    const page = f.spine.handlers.get('channel.history')!;
    let pages = 0;
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    f.spine.handle('channel.history', async (input, context) => {
      if (++pages === 2) await gate;
      return page(input, context);
    });
    const answer = call(b, 'channel.history', { project: PROJECT });
    await until(() => pages >= 2, 'the second page asked');
    maws(f, S, true); // the share lands
    go();
    expect(texts(await answer).filter(isPair).sort()).toEqual(pairs(1));
  });

  // The high review's finding 1, as the fresh read's rule settles it (the third high review): a live row's verdict is read
  // afresh after anything moves, so a placement private and back while its binding is looked up shows it once viewable,
  // as a history read begun then would
  it('judges a live row afresh once its app session’s placement went private and back while its pair’s binding was looked up: it goes, viewable', async () => {
    const { f, channel, b } = await start();
    maws(f, S, true);
    await channelFeed(b, 'ch', PROJECT);
    await snapshot(b, 'ch');
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    let asked = false;
    f.spine.handle('sheet.session', async () => {
      asked = true;
      await gate;
      return { placement: { appSessionId: X } };
    });
    tell(channel, 'q1', ['B', 'B']);
    await until(() => asked, 'the pair’s binding asked');
    // X goes to an engine session B may not view, and back, before the binding is answered and X's record read
    f.spine.set(X, 'eng-private', { appId: X });
    f.host.emitMachine('session.changed', { record: { appId: X, engineSessionId: 'eng-private' }, revision: 2 });
    f.spine.set(X, S, { appId: X });
    f.host.emitMachine('session.changed', { record: { appId: X, engineSessionId: S }, revision: 3 });
    go();
    channel.record(laneB('app-1', ++minute, 'after the pair'));
    await until(() => changed(b, 'ch').includes('after the pair'), 'the entry after the pair');
    expect(changed(b, 'ch')).toEqual(['q1 question', 'q1 answered', 'after the pair']);
  });

  // The high review's finding 2: the record's keeper is announced (`sheet.changed`), and a binding that named another is
  // looked up again before anything ranked by it goes
  it('takes back a queued row once its pair’s record is kept by a session the member may not view, its app session naming S as before', async () => {
    const { f, channel, b } = await start();
    await sminos(f, [terminal(K, false)]);
    maws(f, S, true);
    const record: { keeper?: string } = {};
    f.spine.handle('sheet.session', () => ({ placement: { appSessionId: X }, ...record }));
    await channelFeed(b, 'ch', PROJECT, 1);
    await snapshot(b, 'ch'); // the snapshot spends the credit: what follows is queued, not taken
    tell(channel, 'q1', ['B', 'B']);
    await settle();
    record.keeper = K; // the sheet moves to the terminal session K; X's record still names S
    f.host.emitMachine('sheet.changed', { session: S, summary: { session: S, appSessionId: X, title: null, live: null, seq: 2, open: 0, queued: 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false, keeper: K } });
    await settle();
    channel.record(laneB('app-1', ++minute, 'after the move'));
    await b.channel.send({ t: 'credit', sub: 'ch', bytes: 1024 * 1024 });
    await until(() => changed(b, 'ch').includes('after the move'), 'the entry after the move');
    expect(changed(b, 'ch')).toEqual(['after the move']);
  });

  // The high review's finding 5: a sheet cursor's pair is checked again when the page goes, as what the page kept is
  it('checks a sheet cursor’s pair again when the page goes: a placement heard while the journal is read pages nothing', async () => {
    const { f, channel, b } = await start();
    maws(f, S, true);
    bind(f, { app: X });
    channel.record(laneB('app-1', ++minute, 'older'));
    tell(channel, 'q1', ['A', 'A']);
    const first = await call(b, 'channel.history', { project: PROJECT, limit: 1 });
    expect(texts(first)).toEqual(['q1 answered']);
    const [answered] = (first.output as { entries: HostEntry[] }).entries;
    const page = f.spine.handlers.get('channel.history')!;
    let asked = false;
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    f.spine.handle('channel.history', async (input, context) => {
      if (!asked) {
        asked = true;
        await gate;
      }
      return page(input, context);
    });
    const answer = call(b, 'channel.history', { project: PROJECT, limit: 1, before: answered!.id });
    await until(() => asked, 'the journal read past the cursor');
    f.spine.set(X, 'eng-private', { appId: X });
    f.host.emitMachine('session.changed', { record: { appId: X, engineSessionId: 'eng-private' }, revision: 2 });
    go();
    expect(await answer).toMatchObject({ ok: true, output: { entries: [], more: false } });
  });

  it('answers a late copy of a half, inserted after the prune took the kept row, as it answered the row it replaces', async () => {
    const { f, channel, b } = await start();
    maws(f, S, true);
    bind(f, { app: X });
    const question = { project: PROJECT, kind: 'question' as const, text: 'q1 question', at: at(++minute), src: sheetSrc(PROJECT, S, 'q1', 'question') };
    channel.record({ ...question, appSessionId: null, engineSessionId: S as SessionId, lane: 'A' });
    channel.record({ ...question, kind: 'answered', text: 'q1 answered', at: at(++minute), src: sheetSrc(PROJECT, S, 'q1', 'answered'), appSessionId: null, engineSessionId: S as SessionId, lane: 'A' });
    const before = texts(await call(b, 'channel.history', { project: PROJECT })).filter(isPair).sort();
    // the age or capacity prune took the kept question; lane B's copy of it comes late, as a new row
    (channel.index.channel as unknown as { db: { run(sql: string, ...args: unknown[]): number } }).db.run('DELETE FROM channel_entries WHERE src = ?', question.src);
    channel.record({ ...question, appSessionId: X as AppSessionId, engineSessionId: S as SessionId, lane: 'B' });
    expect(channel.index.channel.history({ project: PROJECT, limit: 10 }, Date.now()).entries.find((entry) => entry.text === 'q1 question')?.lane).toBe('B');
    const after = texts(await call(b, 'channel.history', { project: PROJECT })).filter(isPair).sort();
    expect(before).toEqual(['q1 answered', 'q1 question']);
    expect(after).toEqual(before);
  });
});
