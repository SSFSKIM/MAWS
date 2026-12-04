// The sheet part of a `cards` subscription (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// M2; §Q4, V11 to V13): a phone that listed `rl2.sheet-cards`, holding the `cards` view of a session its member owns, is
// sent that session's sheet whole, at the start and at each change, for a terminal session and for a MAWS-run session,
// running or stopped; each page goes only while the member owns the session as it is taken. Over a sealed channel against
// the real sheet service (test/endpoint/sheet-world.ts), and, for the two transitions a channel cannot reach (a plane's
// clear, ranks read under an older head), on a stand-in subscription.
import type { EndpointMessage } from 'org-protocol';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';
import { endableClientRef } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { questionDigest } from '@shared/sheet/bind';
import { SHEET_WITHDRAWN, SheetCardsBodySchema, type SheetCardsBody } from '@shared/sheet/cards';
import type { SheetLine, SheetQuestion } from '@shared/sheet/model';
import { SheetViewItemSchema, SheetViewPageSchema, type SheetViewPage, type SheetViewWhole } from '@shared/sheet/view';
import type { SessionRanks } from '../../src/endpoint/authorize';
import type { RemoteChannel } from '../../src/endpoint/channels';
import { Interest } from '../../src/endpoint/interest';
import { SheetCards } from '../../src/endpoint/sheet-cards';
import type { SessionRecord } from '../../src/endpoint/sources';
import { Subscriptions, type Plane, type SessionSubscription } from '../../src/endpoint/subscriptions';
import { asked, revised, rewriteState, seedRecord, type StoredState } from '../support/sheet-records';
import { BIND_VECTORS } from '../support/sheet-bind-vectors';
import type { SheetDevice } from '../support/sheet-device';
import { sheetWorld, stopSheetWorlds, type SheetWorld } from './sheet-world';
import { act, done, evs, HUB, laneAMember, makeOrg, of, openRemote, plane, PROJECT, sminos, snapshots, startEndpoint, stopAll, subscribe, until as eventually, type Fixture, type Org, type Remote } from './sub-harness';

afterEach(() => stopSheetWorlds());

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const AT = '2026-11-23T10:00:00.000Z';
const CARDS = ['rl2.sheet-cards'];
const RETRY = [50, 50, 50, 50, 50];
async function until(check: () => boolean, what: string, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (check()) return;
  throw new Error(`never: ${what}`);
}
const seed = (w: SheetWorld, id: string, fixture = 'references') => seedRecord(w.home, fixture, 'before', id);
/** A-F1: a record as a newer sminos writes it, a closing of a kind this build does not read in it. */
const byNewerSminos = (state: StoredState): StoredState => ({ ...state, closed: { ...state.closed, q9: { how: 'expired', at: AT, revision: 1, asker: 'main' } } });
const ids = (device: SheetDevice, sub: string) => device.part(sub).whole?.items.map((item) => (item.part === 'open' ? item.question.id : item.part)) ?? null;

// The two kinds and their states: a terminal session (sminos's lane A record) whose bridge runs (its member's launch) or
// is stopped (no bridge), a MAWS-run session the engine host runs, and one it holds no row for (stopped).
type Kind = { kind: string; lane: 'A' | 'B'; place(w: SheetWorld, id: string, fields: Omit<SessionRecord, 'lane' | 'session'>): void | Promise<void>; sub(id: string): { lane: 'A' | 'B'; id: string } };
const app = (id: string) => `app-${id.slice(-6)}`;
const TERMINAL_RUNNING: Kind = {
  kind: 'running terminal',
  lane: 'A',
  place: async (w, id, fields) => {
    w.records.set({ lane: 'A', session: id, ...fields });
    await w.sminos([laneAMember({ session: id, launch: 'L1' })]);
  },
  sub: (id) => ({ lane: 'A', id }),
};
const TERMINAL_STOPPED: Kind = {
  kind: 'stopped terminal',
  lane: 'A',
  place: async (w, id, fields) => {
    w.records.set({ lane: 'A', session: id, ...fields });
    const member = laneAMember({ session: id, state: 'stopped' });
    delete member.launch; // no bridge
    await w.sminos([member]);
  },
  sub: (id) => ({ lane: 'A', id }),
};
const MAWS_RUNNING: Kind = {
  kind: 'running MAWS-run',
  lane: 'B',
  place: (w, id, fields) => {
    w.index.bind(id, app(id));
    w.engine.set(app(id), { launchId: 'launch-1', engineSessionId: id });
    w.records.set({ lane: 'B', session: id, ...fields });
  },
  sub: (id) => ({ lane: 'B', id: app(id) }),
};
const MAWS_STOPPED: Kind = {
  kind: 'stopped MAWS-run',
  lane: 'B',
  place: (w, id, fields) => {
    w.index.bind(id, app(id));
    w.records.set({ lane: 'B', session: id, ...fields });
  },
  sub: (id) => ({ lane: 'B', id: app(id) }),
};
const KINDS: Kind[] = [TERMINAL_RUNNING, TERMINAL_STOPPED, MAWS_RUNNING, MAWS_STOPPED];

describe('a stopped MAWS-run session’s cards (V13; the first test: `ended unavailable` on master)', () => {
  it('stays open, answered `subbed stopped` with an empty card set, and carries the sheet part', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x901);
    seed(w, S);
    await MAWS_STOPPED.place(w, S, { owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    expect(await phone.cards('c', MAWS_STOPPED.sub(S))).toEqual({ t: 'subbed', epoch: 'stopped', seq: 0 });
    await until(() => phone.part('c').whole !== null, 'the sheet part');
    expect(phone.cardSets('c')).toEqual([{ pendingItems: [] }]);
    expect(phone.part('c').whole).toMatchObject({ session: S, exists: true });
    expect(phone.ended('c')).toBeNull();
    // a launch shows: the stream opens itself, with its own `subbed` and set; the part goes on
    w.engine.set(app(S), { launchId: 'launch-2', engineSessionId: S });
    w.emit('session.status', { appSessionId: app(S), status: { launchId: 'launch-2', engineSessionId: S } }, 'engine-host');
    await until(() => phone.feed('c').some((m) => m.t === 'subbed' && (m as { epoch?: string }).epoch === 'launch-2'), 'the launch’s own subbed');
    await until(() => phone.cardSets('c').length === 2, 'the launch’s own set');
    expect(phone.ended('c')).toBeNull();
    expect(phone.part('c').whole).toMatchObject({ session: S });
  });

  it('lets a launch that shows while the engine host is asked again take the subscription over, whatever that answer says', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x902);
    seed(w, S);
    await MAWS_STOPPED.place(w, S, { owners: [B] });
    // the status read by the subscription's placement, then by its stream, then by the stopped session's probe
    const probe = w.hold('session.status', 3);
    const phone = await w.open(bw, B, CARDS);
    const opening = phone.cards('c', MAWS_STOPPED.sub(S));
    await probe.reached; // its answer made: the host holds no such session
    w.engine.set(app(S), { launchId: 'launch-2', engineSessionId: S });
    w.emit('session.status', { appSessionId: app(S), status: { launchId: 'launch-2', engineSessionId: S } }, 'engine-host');
    expect(await opening).toMatchObject({ t: 'subbed', epoch: 'launch-2' });
    await until(() => phone.cardSets('c').length === 1, 'the launch’s set');
    probe.release();
    await sleep(300);
    expect(phone.feed('c').flatMap((m) => (m.t === 'subbed' ? [(m as unknown as { epoch: string }).epoch] : []))).toEqual(['launch-2']);
    expect(phone.cardSets('c')).toHaveLength(1);
    expect(phone.ended('c')).toBeNull();
  });

  for (const heard of ['that it holds no such session', 'the launch’s status'] as const) {
    it(`gives way to a launch’s opening still reading its cards when the probe hears ${heard}`, async () => {
      const w = await sheetWorld();
      const { B, bw } = w.org;
      const S = session(heard.startsWith('that') ? 0x903 : 0x904);
      seed(w, S);
      await MAWS_STOPPED.place(w, S, { owners: [B] });
      const launch = () => {
        w.engine.set(app(S), { launchId: 'launch-2', engineSessionId: S });
        w.emit('session.status', { appSessionId: app(S), status: { launchId: 'launch-2', engineSessionId: S } }, 'engine-host');
      };
      const phone = await w.open(bw, B, CARDS);
      let probe: ReturnType<SheetWorld['hold']>;
      let opening: ReturnType<SheetDevice['cards']>;
      if (heard.startsWith('that')) {
        // the status read by the subscription's placement, then by its stream, then by the probe: its answer made, held
        probe = w.hold('session.status', 3);
        opening = phone.cards('c', MAWS_STOPPED.sub(S));
        await probe.reached;
      } else {
        // the stream's own status held (no such session), the launch shown, then the probe asks and hears the launch
        const own = w.hold('session.status', 2);
        opening = phone.cards('c', MAWS_STOPPED.sub(S));
        await own.reached;
        probe = w.hold('session.status', 1);
        w.engine.set(app(S), { launchId: 'launch-2', engineSessionId: S });
        own.release();
        await probe.reached;
      }
      const items = w.hold('session.pendingItems', 1); // the launch's opening, reading its cards
      launch();
      await items.reached;
      probe.release();
      await sleep(300);
      expect(phone.feed('c').filter((m) => m.t === 'subbed' || m.t === 'ended')).toEqual([]);
      items.release();
      expect(await opening).toMatchObject({ t: 'subbed', epoch: 'launch-2' });
      await until(() => phone.cardSets('c').length === 1, 'the launch’s set');
      await sleep(200);
      expect(phone.feed('c').flatMap((m) => (m.t === 'subbed' ? [(m as unknown as { epoch: string }).epoch] : []))).toEqual(['launch-2']);
      expect(phone.ended('c')).toBeNull();
    });
  }
});

describe.each(KINDS)('the sheet part of a $kind session’s cards (B1, B7)', (k) => {
  it('is sent whole at the opening with the engine session a put names, again at each change, and not for an announcement that leaves it the same', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x911);
    seed(w, S);
    await k.place(w, S, { owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    expect((await phone.cards('c', k.sub(S))).t).toBe('subbed');
    await until(() => phone.part('c').whole !== null, 'the sheet part');
    expect(phone.part('c').whole).toMatchObject({ session: S, exists: true });
    expect(ids(phone, 'c')).toEqual(['q1', 'q2']);
    expect(phone.cardSets('c')).toHaveLength(1);
    rewriteState(w.home, S, asked('A third?', AT, 'toolu_01Third'));
    await until(() => ids(phone, 'c')?.length === 3, 'the changed sheet');
    // the door's state settles behind the first reads (the service locates it, and announces every sheet when it moves)
    for (let last = -1; last !== phone.parts('c').length; await sleep(400)) last = phone.parts('c').length;
    const parts = phone.parts('c').length;
    w.emit('sheet.changed', { session: S, summary: null }); // an announcement whose read leaves the part the same
    await sleep(300);
    expect(phone.parts('c')).toHaveLength(parts);
    expect(phone.ended('c')).toBeNull();
  });
});

describe('the sheet part, held to the member’s ownership as each page is taken', () => {
  it('sends a sheet of two pages as two snapshots the device joins (B7), and only the latest cut while credit is out', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x921);
    seed(w, S);
    // two open questions of about 300 KiB each: one per page of 512 KiB
    rewriteState(w.home, S, (state) => ({ ...state, questions: state.questions.map((q) => ({ ...q, question: `${q.id} ${'w'.repeat(300 * 1024)}`, references: [] })) }));
    w.records.set({ lane: 'A', session: S, owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    await phone.cards('c', { lane: 'A', id: S }, 1); // the plane's set takes the one byte of credit: the part waits
    await sleep(500);
    expect(phone.parts('c')).toEqual([]);
    rewriteState(w.home, S, asked('A third?', AT, 'toolu_01Third')); // a newer cut while the first waits
    await sleep(500);
    await phone.credit('c', 4 * 1024 * 1024);
    await until(() => phone.part('c').whole?.items.length === 3, 'the newer cut, whole');
    const cuts = new Set(phone.parts('c').map((body) => (body.sheet.state === 'page' ? body.sheet.page.cut : 'state')));
    expect(cuts.size).toBe(1); // nothing of the first cut left
    expect(phone.parts('c').map((body) => (body.sheet.state === 'page' ? [body.sheet.page.page, body.sheet.page.pages] : null))).toEqual([
      [0, 2],
      [1, 2],
    ]);
    expect(phone.part('c').wholes).toBe(1);
  });

  it('transmits no page waiting for credit once its binding moved, ending `behind`; a share removed ends it `removed` and opens again `class`', async () => {
    const w = await sheetWorld();
    const { A, B, bw } = w.org;
    const S = session(0x922);
    seed(w, S);
    await MAWS_RUNNING.place(w, S, { owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    await phone.cards('c', MAWS_RUNNING.sub(S), 1);
    await sleep(500);
    w.index.rows.delete(S); // no event said
    await phone.credit('c', 1024 * 1024);
    await until(() => phone.ended('c') !== null, 'the end');
    expect(phone.ended('c')).toBe('behind');
    expect(phone.parts('c')).toEqual([]);

    await MAWS_RUNNING.place(w, S, { owners: [B] });
    await phone.cards('d', MAWS_RUNNING.sub(S), 1);
    await sleep(500);
    w.records.set({ lane: 'B', session: S, owners: [A] });
    await until(() => phone.ended('d') !== null, 'the end');
    expect(phone.ended('d')).toBe('removed');
    expect(phone.parts('d')).toEqual([]);
    expect(await phone.cards('e', MAWS_RUNNING.sub(S))).toEqual({ t: 'ended', reason: 'class' });
  });

  it('says the bindings not readable once as the part’s state, then sends the pages when they read, asking `sheet.session` at each retry', async () => {
    const w = await sheetWorld({ recheckRetryMs: RETRY });
    const { B, bw } = w.org;
    const S = session(0x923);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    w.index.ready = false;
    await phone.cards('c', { lane: 'A', id: S });
    await until(() => phone.part('c').unavailable, 'the unavailable state');
    const asks = w.asked.filter((a) => a === 'machine sheet.session').length;
    await sleep(300);
    expect(w.asked.filter((a) => a === 'machine sheet.session').length).toBeGreaterThan(asks);
    expect(phone.parts('c')).toEqual([{ sheet: { state: 'unavailable' } }]);
    w.index.ready = true;
    await until(() => phone.part('c').whole !== null, 'the pages');
    expect(phone.part('c').unavailable).toBe(false);
  });

  it('sends nothing, not the state either, while this session’s binding read fails after the readiness held, and the pages once it reads', async () => {
    const w = await sheetWorld({ recheckRetryMs: RETRY });
    const { B, bw } = w.org;
    const S = session(0x924);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    w.index.endpointFails = true;
    await phone.cards('c', { lane: 'A', id: S });
    await sleep(400);
    expect(phone.parts('c')).toEqual([]);
    w.index.endpointFails = false;
    await until(() => phone.part('c').whole !== null, 'the pages');
  });

  it('carries a long answer another surface had accepted as its receipt alone (B6)', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x929);
    seed(w, S);
    const long = { key: 'page-pend0001', id: 'q101', revision: 1, by: 'page', at: AT, acceptedAt: AT, recipient: 'main', taken: false, acrossStop: false, kind: 'answer', images: [], picks: [], text: 'x'.repeat(20_000), question: { askedAt: AT, asker: 'main', header: 'Old', multiSelect: false, options: ['Yes', 'No'], question: 'An earlier question?' } };
    rewriteState(w.home, S, (state) => ({ ...state, pending: [long] }));
    w.records.set({ lane: 'A', session: S, owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    await phone.cards('c', { lane: 'A', id: S });
    await until(() => phone.part('c').whole !== null, 'the part');
    const pending = phone.part('c').whole!.items.find((item) => item.part === 'pending');
    expect(pending?.part === 'pending' && pending.outcome.kind === 'answer' ? pending.outcome.text.length : -1).toBeGreaterThan(0);
    expect(pending?.part === 'pending' && pending.outcome.kind === 'answer' ? pending.outcome.text.length : Infinity).toBeLessThan(1000);
    expect(JSON.stringify(phone.parts('c'))).not.toContain('x'.repeat(1000));
  });

  // The C6 recomposition (A-F1): a record a newer sminos wrote still names its keeper in its state. Its standing is
  // judged on that keeper, and the part says only that it cannot be read, which the page draws as "This sheet was
  // written by a newer sminos." (C6.3's look)
  it('says a sheet a newer sminos wrote is unreadable, and sends nothing else of it', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x925);
    seed(w, S);
    rewriteState(w.home, S, byNewerSminos);
    w.records.set({ lane: 'A', session: S, owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    await phone.cards('c', { lane: 'A', id: S });
    await until(() => phone.part('c').whole !== null, 'the part');
    expect(phone.part('c')).toMatchObject({ unreadable: true, unavailable: false, whole: { session: S, exists: false, items: [] } });
    expect(JSON.stringify(phone.parts('c'))).not.toMatch(/README|Session check|Ship the migration/);
  });

  it('says a moved sheet a newer sminos wrote is unreadable on its keeper’s cards', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const [X, Y] = [session(0x92a), session(0x92b)];
    seed(w, X);
    rewriteState(w.home, X, (state) => byNewerSminos({ ...state, keeper: Y, keeperGen: 1 }));
    w.records.set({ lane: 'A', session: Y, owners: [B] });
    await until(() => w.service.summary(X)?.unreadable === true, 'the service holds the record unreadable');
    const phone = await w.open(bw, B, CARDS);
    expect((await phone.cards('c', { lane: 'A', id: Y })).t).toBe('subbed');
    await until(() => phone.part('c').whole !== null, 'the part');
    expect(phone.part('c')).toMatchObject({ unreadable: true, whole: { session: Y, exists: false, items: [] } });
  });

  // C8 (M4's fix round): a record whose state is not JSON names no keeper, so its session's standing cannot be judged: the
  // part withholds it, as a session whose binding cannot be read, and is worked out again later
  it('withholds a sheet whose state is not JSON: nothing of it is sent', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x92c);
    seed(w, S);
    writeFileSync(join(w.home, 'sheet', S, 'state.json'), '{ not json');
    w.records.set({ lane: 'A', session: S, owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    await phone.cards('c', { lane: 'A', id: S });
    await sleep(500);
    expect(phone.part('c')).toMatchObject({ unreadable: false, whole: null, wholes: 0 });
  });

  it('transmits nothing of a failed read once the binding moved while its state waited, ending `behind` as a read that succeeded does', async () => {
    const transcripts: string[][] = [];
    for (const fails of [true, false]) {
      const w = await sheetWorld({ recheckRetryMs: [60_000] });
      const { B, bw } = w.org;
      const S = session(0x926);
      seed(w, S);
      w.records.set({ lane: 'A', session: S, owners: [B] });
      const phone = await w.open(bw, B, CARDS);
      const read = w.hold('sheet.cards');
      if (fails) w.rejects.add('sheet.cards');
      await phone.cards('c', { lane: 'A', id: S }, 1);
      await read.reached;
      read.release();
      await sleep(300); // the read's answer (or its failure) is queued, behind the plane's set and the spent credit
      w.records.held.delete(`A:${S}`); // the session's record gone, no event said
      await phone.credit('c', 1024 * 1024);
      await until(() => phone.ended('c') !== null, 'the end');
      transcripts.push(phone.feed('c').map((m) => `${m.t}${m.reason === undefined ? '' : ` ${m.reason}`}`));
      await stopSheetWorlds();
    }
    expect(transcripts[0]).toEqual(transcripts[1]);
    expect(transcripts[0]).toEqual(['subbed', 'snap', 'ended behind']);
  });

  it('after a /clear sends nothing of the old engine session once the binding moved, ends `behind`, and opened again carries the new one', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const [OLD, NOW] = [session(0x927), session(0x928)];
    seed(w, OLD);
    seed(w, NOW);
    rewriteState(w.home, NOW, asked('A third?', AT, 'toolu_01Third'));
    await MAWS_RUNNING.place(w, OLD, { owners: [B] });
    w.records.set({ lane: 'B', session: NOW, owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    await phone.cards('c', { lane: 'B', id: app(OLD) });
    await until(() => phone.part('c').whole !== null, 'the old engine session’s part');
    // the app session runs NOW; the old transcript is a record of its own
    w.index.bind(OLD, 'app-discovered');
    w.index.bind(NOW, app(OLD));
    w.engine.set(app(OLD), { launchId: 'launch-2', engineSessionId: NOW });
    w.emit('session.changed', { record: { appId: app(OLD) } });
    await until(() => phone.ended('c') !== null, 'the end');
    expect(phone.ended('c')).toBe('behind');
    await phone.cards('d', { lane: 'B', id: app(OLD) });
    await until(() => phone.part('d').whole !== null, 'the new engine session’s part');
    expect(phone.part('d').whole).toMatchObject({ session: NOW });
    expect(ids(phone, 'd')).toEqual(['q1', 'q2', 'q3']);
  });
});

// The branch review: page 0 of a record that fell back lists the questions it withdrew (`withdrawn`), a field an older
// phone's strict page schema refuses with the whole page. It goes only to a phone that listed `rl2.sheet-withdrawn`.
describe('the questions a fallback withdrew, on a phone’s page', () => {
  // the page as a phone before the field reads it: strict, with no `withdrawn`
  const OLDER_PAGE = SheetViewPageSchema.omit({ withdrawn: true });
  it('go to a phone that listed rl2.sheet-withdrawn, and an older phone reads every page of the same record', async () => {
    // one phone a world, each opened on the same record: an older one, then one that lists the name
    const read: { pages: SheetViewPage[]; whole: SheetViewWhole | null }[] = [];
    for (const capabilities of [CARDS, [...CARDS, SHEET_WITHDRAWN]]) {
      const w = await sheetWorld();
      const { B, bw } = w.org;
      const S = session(0x9a1);
      seedRecord(w.home, 'fallback-asked', 'after', S);
      await TERMINAL_STOPPED.place(w, S, { owners: [B] });
      const phone = await w.open(bw, B, capabilities);
      expect((await phone.cards('c', TERMINAL_STOPPED.sub(S))).t).toBe('subbed');
      await until(() => phone.part('c').whole !== null, 'the sheet part');
      read.push({ pages: phone.parts('c').flatMap((body) => (body.sheet.state === 'page' ? [body.sheet.page] : [])), whole: phone.part('c').whole });
      await stopSheetWorlds();
    }
    const [older, newer] = read;
    expect(older!.pages.length).toBeGreaterThan(0);
    for (const page of older!.pages) expect(OLDER_PAGE.safeParse(page).success, JSON.stringify(page)).toBe(true);
    expect(newer!.whole?.withdrawn).toEqual([{ id: 'q1', revision: 1, at: '2026-11-23T10:00:00.000Z', header: 'Auth method' }]);
  });

  // The C6 recomposition (B-F1): C8 also added `seam` and `notDelivered` to a pending outcome's stub. A phone page built
  // before C8 (C6.3's, which production serves) parses each message strictly and drops one that holds either.
  it('go without the stub fields C8 added to a phone that did not list rl2.sheet-withdrawn, so a page of C6.3’s build takes every message', async () => {
    // C6.3's message schema: its page strict with no `withdrawn`, and its pending stub strict with neither field
    const [pending, hidden, sent, open, openStub, pendingStub] = SheetViewItemSchema.options;
    const C63_ITEM = z.union([pending, hidden, sent, open, openStub, pendingStub.omit({ seam: true, notDelivered: true })]);
    const C63_PAGE = OLDER_PAGE.extend({ items: z.array(C63_ITEM) });
    const C63_BODY = z.strictObject({ sheet: z.discriminatedUnion('state', [z.strictObject({ state: z.literal('page'), page: C63_PAGE, unreadable: z.boolean(), fresh: z.boolean() }), z.strictObject({ state: z.literal('unavailable') })]) });
    // two accepted answers too large for a page (thousands of options), one held at a keeper change, one not delivered
    const options = Array.from({ length: 3000 }, (_, i) => `${i} ${'o'.repeat(190)}`);
    const large = (key: string, id: string, more: Record<string, unknown>) => ({
      key, id, kind: 'answer', revision: 1, by: 'page', at: AT, acceptedAt: AT, recipient: 'main', taken: false, acrossStop: false, images: [], picks: [], text: 'Yes',
      question: { askedAt: AT, asker: 'main', header: 'Large', multiSelect: false, options, question: 'Which of these?' },
      ...more,
    });
    const stubs: Record<string, unknown>[][] = [];
    for (const capabilities of [CARDS, [...CARDS, SHEET_WITHDRAWN]]) {
      const w = await sheetWorld();
      const { B, bw } = w.org;
      const S = session(0x9a2);
      seed(w, S);
      rewriteState(w.home, S, (state) => ({ ...state, pending: [large('page-0009a201', 'q7', { seam: 1 }), large('page-0009a202', 'q8', { notDelivered: { at: AT } })] }));
      w.records.set({ lane: 'A', session: S, owners: [B] });
      const phone = await w.open(bw, B, capabilities);
      expect((await phone.cards('c', { lane: 'A', id: S })).t).toBe('subbed');
      await until(() => phone.part('c').whole !== null, 'the sheet part');
      if (capabilities === CARDS) for (const body of phone.parts('c')) expect(C63_BODY.safeParse(body).success, JSON.stringify(body).slice(0, 2000)).toBe(true);
      stubs.push(phone.part('c').whole!.items.filter((item) => item.part === 'stub' && item.of === 'pending') as unknown as Record<string, unknown>[]);
      await stopSheetWorlds();
    }
    const [older, newer] = stubs;
    expect(older!.map((stub) => stub.key)).toEqual(['page-0009a201', 'page-0009a202']);
    for (const stub of older!) {
      expect(stub).not.toHaveProperty('seam');
      expect(stub).not.toHaveProperty('notDelivered');
    }
    expect(newer).toMatchObject([{ key: 'page-0009a201', seam: 1 }, { key: 'page-0009a202', notDelivered: { at: AT } }]);
  }, 30_000);
});

describe('a page that did not list `rl2.sheet-cards`, and an endpoint that withholds it (V10, B16)', () => {
  /** A transcript as the device reads it, its epochs as their kind (the cards' are random per subscription). */
  const transcript = (device: SheetDevice, sub: string) => device.feed(sub).map((m) => JSON.stringify({ ...m, ...('epoch' in m ? { epoch: (m as unknown as { epoch: string }).epoch === 'stopped' ? 'stopped' : 'e' } : {}) }));
  it('carries, message for message, what the cards carry with the name withheld; a stopped MAWS-run session’s ends `unavailable`', async () => {
    const seen: string[][] = [];
    for (const env of [{}, { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.sheet-cards' }] as Array<Record<string, string>>) {
      const w = await sheetWorld({ env });
      const { B, bw } = w.org;
      const [S, R] = [session(0x931), session(0x932)];
      seed(w, S);
      seed(w, R);
      w.records.set({ lane: 'A', session: S, owners: [B] });
      await MAWS_STOPPED.place(w, R, { owners: [B] });
      const phone = await w.open(bw, B, 'MAWS_E2E' in env ? CARDS : []);
      await phone.cards('c', { lane: 'A', id: S });
      expect(await phone.cards('r', MAWS_STOPPED.sub(R))).toEqual({ t: 'ended', reason: 'unavailable' });
      await sleep(500);
      expect(phone.parts('c')).toEqual([]);
      seen.push(transcript(phone, 'c'));
      await stopSheetWorlds();
    }
    expect(seen[0]).toEqual(seen[1]);
  });

  it('keeps the plane’s card sets the same beside the part', async () => {
    const sets: unknown[][] = [];
    for (const capabilities of [CARDS, []]) {
      const w = await sheetWorld();
      const { B, bw } = w.org;
      const S = session(0x933);
      seed(w, S);
      await MAWS_RUNNING.place(w, S, { owners: [B] });
      const phone = await w.open(bw, B, capabilities);
      await phone.cards('c', MAWS_RUNNING.sub(S));
      await until(() => phone.cardSets('c').length > 0, 'the card set');
      if (capabilities.length > 0) await until(() => phone.part('c').whole !== null, 'the part');
      sets.push(phone.cardSets('c'));
      await stopSheetWorlds();
    }
    expect(sets[0]).toEqual(sets[1]);
  });
});

// ---- On a stand-in subscription: what no channel reaches -----------------------------------------------------------

type Msg = EndpointMessage & Record<string, unknown>;
/**
 * A cards subscription of a lane A session the member owns, on the real `Subscriptions` with a plane that answers it
 * (at once, or when the case says: `subbedLater`), and a part over a machine of the case's: a cut of `pages` pages, each
 * `filler` bytes more, the member's ownership (`owns`) and the head the ranks were read under (`head`).
 */
function standIn(options: { pages?: number; credit?: number; filler?: number; subbedLater?: boolean } = {}) {
  const sent: Msg[] = [];
  const ch = {
    key: 'direct:1',
    carrier: 'direct',
    id: 'ch-1',
    member: 'm-1',
    device: 'd-1',
    clientClass: 'web-cards',
    capabilities: CARDS,
    client: endableClientRef('d-1/ch-1'),
    closed: false,
    send: (message: EndpointMessage) => (sent.push(message as Msg), true),
    transmit: (message: EndpointMessage) => (sent.push(message as Msg), Promise.resolve(true)),
    close: () => {},
    terminate: () => {},
    onClose: () => () => {},
  } as unknown as RemoteChannel;
  const S = session(0x941);
  // C8 (M4's fix round 2): `fails`, the machine's `sheet.cards` failing; `diskAhead`, the record moved on the disk past
  // the service's read of it, until a verification reads it again
  const state = { head: 1, cut: 'c1', pages: options.pages ?? 1, owns: true, reads: 0, stale: new Set<number>(), fails: false, diskAhead: false, verified: 0 };
  const filler = options.filler === undefined ? {} : { filler: 'f'.repeat(options.filler) };
  const page = (cut: string, n: number) => ({ v: 1, session: S, exists: true, seq: 1, cut: cut.padEnd(32, '0'), page: n, pages: state.pages, items: [], door: { known: false }, ...filler });
  const ok = (value: unknown): HostResponse => ({ t: 'res', id: '0', ok: true, value });
  const record: SessionRecord = { lane: 'A', session: S, owners: ['m-1'] };
  const parts = new SheetCards({
    dispatch: async (_owner, name, input) => {
      // C8 (M4's fix round): a cut is verified against the record as the disk holds it, here as it was read
      if (name === 'sheet.session') {
        if ((input as { verify?: boolean } | null)?.verify !== true) return ok({ placement: null });
        state.verified += 1;
        state.diskAhead = false;
        return ok({ placement: null, verified: { keeper: S, keeperGen: 0 } });
      }
      state.reads += 1;
      if (state.fails) return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'the record could not be read' } };
      const n = (input as { page?: number } | null)?.page ?? 0;
      return ok({ page: page(state.cut, n), unreadable: false, fresh: !state.stale.has(n), keeper: S, keeperGen: 0 }); // C8: the pair it was read under
    },
    ranks: async (): Promise<SessionRanks> => {
      const head = state.head;
      const current = () => state.head === head;
      return { current, holds: () => current(), owns: () => current() && state.owns, ownsMachine: () => false, holdsRight: () => false };
    },
    bindings: { ready: () => true, of: () => null, stale: () => state.diskAhead },
    records: { record: (target) => (target.lane === 'A' && target.session === S ? record : null) },
    sheetCardsListed: () => true,
    log: () => {},
  });
  let opened: SessionSubscription | null = null;
  /** The plane's answer: its `subbed` and its set. */
  const answer = (sub: SessionSubscription) => {
    sub.subbed('snapshot', { epoch: 'cards', seq: 0 });
    sub.snap({ epoch: 'cards', seq: 0 }, { raised: [], launch: null }, 'cards');
  };
  const plane: Plane<SessionSubscription> = {
    open: (sub) => {
      opened = sub;
      if (options.subbedLater !== true) answer(sub);
    },
    close: () => {},
    stop: () => {},
  };
  const subs = new Subscriptions({
    authorize: () => Promise.resolve({ ok: true }) as never,
    planes: { A: plane, B: plane, feeds: { open: () => {}, close: () => {}, stop: () => {} } },
    parts,
    interest: new Interest({ interest: () => null, log: () => {} }),
    records: { record: () => null, onChange: () => () => {} },
    now: () => Date.now(),
    log: () => {},
  });
  subs.receive(ch, { t: 'sub', sub: 'c', session: { lane: 'A', id: S }, view: 'cards', cursor: null, credit: options.credit ?? 1 << 22 }, (c, m) => subs.start(c, m, { target: { lane: 'A', session: S } }));
  const bodies = () => sent.filter((m) => m.t === 'snap').map((m) => JSON.parse(m.body as string) as object);
  const sheets = () => bodies().filter((b): b is SheetCardsBody => 'sheet' in b);
  /** The frames of the part's snapshots, as sent. */
  const partFrames = () => sent.filter((m) => m.t === 'snap' && String(m.epoch).startsWith('sheet:'));
  const changed = () => parts.event('machine', { name: 'sheet.changed', payload: { session: S, summary: null } });
  return { sent, state, parts, sub: () => opened!, answer: () => answer(opened!), changed, partFrames, bodies, sheets, cuts: () => sheets().flatMap((b) => (b.sheet.state === 'page' ? [b.sheet.page.cut.slice(0, 2)] : [])) };
}

describe('the sheet part on a stand-in subscription', () => {
  // C8 (M4's fix round 2): a failed read's `unavailable` carries no content and no provenance: taken on the step's
  // admission alone, it leaves the subscription open for the read that succeeds later
  it('keeps the subscription through a failed first read, and sends the cut once a read succeeds', async () => {
    const s = standIn();
    s.state.fails = true;
    await until(() => s.sheets().some((body) => body.sheet.state === 'unavailable'), 'the failed read said');
    s.state.fails = false;
    s.changed();
    await until(() => s.cuts().length === 1, 'the cut');
    expect(s.sent.filter((m) => m.t === 'ended')).toEqual([]);
  });

  // C8 (M4's fix round 2): a cut queued for credit is taken only while the record has not moved on the disk since it was
  // read; else the stream is held, the record read again, and the cut read then goes in its place
  it('holds a cut queued for credit whose record moved on the disk at its take, and sends the cut read again in its place', async () => {
    const s = standIn({ credit: 1 }); // the plane's own set takes the credit: the part's cut waits
    await until(() => s.state.reads > 0, 'the cut read');
    await sleep(50);
    expect(s.cuts()).toEqual([]);
    s.state.cut = 'c2';
    s.state.diskAhead = true; // what the watch has not yet read
    s.sub().credit(1 << 22);
    await until(() => s.cuts().length > 0, 'a cut');
    await sleep(50);
    expect(s.cuts()).toEqual(['c2']);
    expect(s.state.verified).toBeGreaterThan(0);
    expect(s.sent.filter((m) => m.t === 'ended')).toEqual([]);
  });

  // the branch review: a page the machine drew from a model it did not verify by that read (`sheet.cards`' `fresh`)
  it('says a cut is fresh only where every page of it was read fresh, and sends the same cut again once it is', async () => {
    const s = standIn({ pages: 2 });
    s.state.stale.add(1);
    await until(() => s.cuts().length === 2, 'the first cut, both pages');
    const said = () => s.sheets().map((b) => (b.sheet.state === 'page' ? [b.sheet.page.cut.slice(0, 2), b.sheet.page.page, b.sheet.fresh] : null));
    expect(said()).toEqual([
      ['c1', 0, false],
      ['c1', 1, false],
    ]);
    s.state.stale.clear();
    s.changed();
    await until(() => s.cuts().length === 4, 'the cut again');
    expect(said().slice(2)).toEqual([
      ['c1', 0, true],
      ['c1', 1, true],
    ]);
    s.changed(); // read again, as fresh: nothing new to send
    await sleep(100);
    expect(s.cuts()).toHaveLength(4);
  });

  it('queues its cut again after the plane clears what was queued', async () => {
    const s = standIn();
    await until(() => s.cuts().length === 1, 'the first cut');
    s.sub().hold(); // nothing goes: the plane's next set and the part's wait
    s.sub().snap({ epoch: 'cards', seq: 1 }, { raised: [], launch: null }, 'cards');
    s.sub().clear(); // the plane drops what waits
    s.sub().unhold();
    expect(s.cuts()).toEqual(['c1', 'c1']);
  });

  it('unqueues what waits on a check whose ranks moved, prepares it again, and sends the cut under the new one', async () => {
    const s = standIn();
    await until(() => s.cuts().length === 1, 'the first cut');
    s.sub().hold();
    s.state.cut = 'c2';
    s.changed();
    await sleep(50);
    s.state.head = 2; // a new head: the ranks the check was prepared over are not current
    s.parts.accessChanged();
    await sleep(50);
    s.sub().unhold();
    await until(() => s.cuts().length === 2, 'the cut under the new check');
    expect(s.cuts()).toEqual(['c1', 'c2']);
    expect(s.sent.some((m) => m.t === 'ended')).toBe(false);
  });

  it('reads a stable cut longer than its restart budget whole, each page once', async () => {
    const s = standIn({ pages: 70 });
    await until(() => s.cuts().length === 70, 'the seventy pages');
    expect(s.state.reads).toBe(70);
    expect(s.sent.some((m) => m.t === 'ended')).toBe(false);
  });

  it('holds only its latest publication until the subscription’s `subbed`, and none once that was dropped', async () => {
    const s = standIn({ subbedLater: true });
    await until(() => s.state.reads === 1, 'the first read');
    s.state.cut = 'c2';
    s.changed();
    await until(() => s.state.reads === 2, 'the second read');
    await sleep(50);
    s.answer();
    await sleep(50);
    expect(s.cuts()).toEqual(['c2']);

    // the member's ownership lost before the opening: nothing of the sheet was given, and nothing waits to be
    const t = standIn({ subbedLater: true });
    await until(() => t.state.reads === 1, 'the read');
    await sleep(50);
    t.state.owns = false;
    t.parts.accessChanged();
    t.answer();
    await sleep(50);
    expect(t.cuts()).toEqual([]);
    expect(t.sent.some((m) => m.t === 'ended')).toBe(false);
  });

  it('prepares a moved check again under a hold of the subscription, so a snapshot already begun goes on under the fresh check', async () => {
    // a page of about 600 KiB, sent in frames of 256 KiB: one credit's worth at a time
    const s = standIn({ credit: 1, filler: 600 * 1024 });
    await until(() => s.state.reads === 1, 'the read');
    await sleep(50);
    await until(() => {
      s.sub().credit(64);
      return s.partFrames().length > 0;
    }, 'the part’s first frame');
    expect(s.partFrames().map((m) => m.last)).toEqual([false]);
    s.state.head = 2; // the ranks the check was prepared over are not current: the next judging says `moved`
    s.parts.accessChanged();
    s.sub().credit(4 * 1024 * 1024); // the rest of the snapshot may go now, judged by the check prepared again
    await until(() => s.partFrames().some((m) => m.last === true), 'the snapshot’s last frame');
    expect(s.sent.some((m) => m.t === 'ended')).toBe(false);
  });
});

// ---- Today's cards beside the part (B16), on the subscriptions' harness: a session's pending requests and their answers ----

describe('today’s cards beside the sheet part (B16)', () => {
  let org: Org;
  const started: Fixture[] = [];
  beforeAll(async () => {
    org = await makeOrg();
  });
  afterEach(() => stopAll(started));

  const RUN = session(0x9b1);
  const TERMINAL = session(0x9b2);
  /** A sheet with an open question (the binding's least vector), one page, as the machine's `sheet.cards` answers it. */
  const sheetCut = (id: string) => ({ page: { v: 1, session: id, exists: true, seq: 1, cut: 'b16'.padEnd(32, '0'), page: 0, pages: 1, items: [{ part: 'open', question: BIND_VECTORS[0]!.question }], door: { known: false } }, unreadable: false, keeper: id, keeperGen: 0 });
  const isPart = (body: Record<string, unknown>) => 'sheet' in body;
  const cardSets = (r: Remote, sub: string) => snapshots(r, sub).filter((body) => !isPart(body));
  /** Card sets and events as compared: their clocks and digests aside. */
  const compared = (value: unknown) => JSON.stringify(value, (key, v: unknown) => (key === 'requestDigest' ? 'digest' : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? 'at' : v));
  /** What the plane sent on `sub`: its first and last card sets and its events. */
  const cardsOf = (r: Remote, sub: string) => {
    const sets = cardSets(r, sub);
    return compared([sets[0], sets.at(-1), evs(r, sub).map((e) => e.body)]);
  };

  it('answers a MAWS-run session’s question and permission by `session.answer` and a terminal session’s question by `sminos.answer`, its card sets the same with and without the part', async () => {
    const seen: string[] = [];
    expect(SheetViewPageSchema.safeParse(sheetCut(RUN).page).success).toBe(true);
    for (const capabilities of [['rl2.sheet', 'rl2.sheet-cards'], ['rl2.sheet']]) {
      const index = new Map([[RUN, { appSessionId: 'app-r' }]]);
      const f = await startEndpoint(org, started, { sheetBindings: { ready: () => true, of: (id) => index.get(id) ?? null } });
      f.host.add('app-r', RUN);
      f.spine.set('app-r', RUN, { appId: 'app-r' });
      f.records.set({ lane: 'B', session: RUN, owners: [org.C] }, 'app-r');
      f.host.attach(true);
      f.spine.handle('sheet.session', (input) => {
        const { session, verify } = input as { session?: string; verify?: boolean };
        return { placement: index.get(session ?? '') ?? null, ...(verify === true ? { verified: { keeper: session, keeperGen: 0 } } : {}) }; // C8 (M4's fix round)
      });
      f.spine.handle('sheet.cards', (input) => sheetCut((input as { session: string }).session));
      f.host.request('app-r', 'question', 'rq-q');
      f.host.request('app-r', 'permission', 'rq-p');
      const s = await sminos(f, [laneAMember({ session: TERMINAL, owners: [org.C] })]);
      s.send({ t: 'pending', project: PROJECT, raised: [{ request: 'toolu_t', session: TERMINAL, tool: 'AskUserQuestion', input: { questions: [{ question: 'Which?' }] } }] });
      const phone = await openRemote(f, org.c1, org.C, { passkey: org.passkey, capabilities });
      expect(await subscribe(phone, 'b', { lane: 'B', id: 'app-r' }, { view: 'cards' })).toMatchObject({ t: 'subbed' });
      expect(await subscribe(phone, 'a', { lane: 'A', id: TERMINAL }, { view: 'cards' })).toMatchObject({ t: 'subbed' });
      const part = capabilities.includes('rl2.sheet-cards');
      await eventually(() => ['a', 'b'].every((sub) => snapshots(phone, sub).some(isPart) === part && cardSets(phone, sub).length > 0), 'the card sets, and the part beside them where listed');
      // the part, as the page reads it
      for (const sub of ['a', 'b']) for (const body of snapshots(phone, sub).filter(isPart)) expect(SheetCardsBodySchema.safeParse(body).success).toBe(true);

      // the MAWS-run session's two, answered from their cards as the page answers them
      type Card = { item: { kind: 'question' | 'permission'; request: { requestId: string } }; context: { launchId: string; engineSessionId: string }; requestDigest: unknown };
      const cards = cardSets(phone, 'b').at(-1)!.pendingItems as Card[];
      expect(cards.map((card) => card.item.kind).sort()).toEqual(['permission', 'question']);
      const given = { question: { kind: 'question', answers: { 'Which way?': 'left' } }, permission: { kind: 'permission', decision: 'allow', scope: 'once' } };
      let middle = '';
      for (const [n, card] of cards.entries()) {
        const action = await phone.device.webauthn(
          phone.device.action({ machine: f.ref, action: 'session.answer', session: 'app-r', context: { lane: 'B', ...card.context }, requestDigest: card.requestDigest as never, args: { appSessionId: 'app-r', requestId: card.item.request.requestId, answer: given[card.item.kind] } }),
          HUB,
        );
        const from = phone.inbox.length;
        expect(await act(phone, action)).toBe('ok');
        expect(await done(phone, action, from)).toEqual({ state: 'done', result: { outcome: 'delivered' } });
        // the set between the two answers: the other card alone
        if (n === 0) middle = compared(await eventually(() => cardSets(phone, 'b').find((set) => (set.pendingItems as unknown[]).length === 1), 'the one-card set'));
      }
      expect([...f.host.answered].sort()).toEqual(['app-r rq-p', 'app-r rq-q']);
      await eventually(() => (cardSets(phone, 'b').at(-1)?.pendingItems as unknown[] | undefined)?.length === 0, 'the cards settled');

      // the terminal session's question, through sminos's ledger
      expect(cardSets(phone, 'a').at(-1)).toMatchObject({ launch: 'L1' });
      const terminal = await phone.device.webauthn(
        phone.device.action({ machine: f.ref, action: 'sminos.answer', session: TERMINAL, context: { lane: 'A', session: TERMINAL, launch: 'L1' }, args: { session: TERMINAL, digest: { session: TERMINAL, request: 'toolu_t' }, answers: { 'Which?': 'A' } } }),
        HUB,
      );
      const from = phone.inbox.length;
      const acked = act(phone, terminal);
      await s.next((x) => x.t === 'query' && x.opId === terminal.opId, 'the admission query');
      s.send({ t: 'queried', opId: terminal.opId, state: 'not-received' });
      expect(await acked).toBe('ok');
      await s.next((x) => x.t === 'rpc' && (x.rpc as { opId?: string }).opId === terminal.opId, 'the rpc');
      s.send({ t: 'rpc-result', project: PROJECT, opId: terminal.opId, nonce: terminal.nonce, outcome: { state: 'done', result: {} } });
      expect(await done(phone, terminal, from)).toEqual({ state: 'done', result: {} });
      s.send(plane('settled', { request: 'toolu_t', winner: 'web', outcome: 'answered', by: org.C }, { session: TERMINAL }));
      await eventually(() => evs(phone, 'a').length > 0, 'the settlement');
      await sleep(200);
      expect(of(phone, 'a').concat(of(phone, 'b')).some((m) => m.t === 'ended')).toBe(false);
      seen.push(cardsOf(phone, 'b') + middle + cardsOf(phone, 'a'));
      await stopAll(started);
    }
    expect(seen[0]).toEqual(seen[1]);
  });
});

// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4, N21): a
// terminal session Y that keeps a record stored under X's directory (a moved conversation). The phone holds Y's cards.
describe('the sheet part of a session that keeps a record stored under another (the question sheet’s C8, M4)', () => {
  /** The open question `id` of the part as the page holds it. */
  const shown = (device: SheetDevice, sub: string, id: string): SheetQuestion | null => {
    const item = device.part(sub).whole?.items.find((one) => one.part === 'open' && one.question.id === id);
    return item?.part === 'open' ? item.question : null;
  };

  it('is worked by an announcement that names the storage session, and a put bound to the question as shown lands in that record', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const [X, Y] = [session(0x9c1), session(0x9c2)];
    seed(w, X);
    rewriteState(w.home, X, (state) => ({ ...state, keeper: Y, keeperGen: 1 }));
    w.records.set({ lane: 'A', session: Y, owners: [B] });
    await until(() => w.service.resolve(Y)?.storage === X, 'the record kept by Y');
    const phone = await w.open(bw, B, CARDS);
    expect((await phone.cards('c', { lane: 'A', id: Y })).t).toBe('subbed');
    await until(() => phone.part('c').whole !== null, 'the sheet part');
    expect(ids(phone, 'c')).toEqual(['q1', 'q2']);
    // X's record changes: the service announces X (its summary naming the keeper), and Y's part is sent again
    rewriteState(w.home, X, revised('q1', 'Still the first one?'));
    await until(() => shown(phone, 'c', 'q1')?.question === 'Still the first one?', 'the revised question, on Y’s part');
    expect(phone.ended('c')).toBeNull();

    // the answer, addressed to Y and bound to the question the part shows
    const question = shown(phone, 'c', 'q1')!;
    const key = 'desk-000009c1';
    const lines: SheetLine[] = [{ v: 1, key, kind: 'answer', id: 'q1', revision: question.revision, picks: [question.options[0]!.label], by: 'cli' }];
    const put = await phone.put(Y, lines, [{ key, id: 'q1', revision: question.revision, digest: await questionDigest(question) }]);
    expect(put.ack).toEqual({ state: 'accepted' });
    expect(put.outcome).toMatchObject({ state: 'done', result: { ok: true, results: [{ key, state: 'queued' }] } });
    expect(w.inbox(X).map((line) => [line.key, line.by])).toEqual([[key, 'desk']]);
    expect(w.inbox(Y)).toEqual([]);
  });
});
