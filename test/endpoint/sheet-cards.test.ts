// The sheet part of a `cards` subscription (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// M2; §Q4, V11 to V13): a phone that listed `rl2.sheet-cards`, holding the `cards` view of a session its member owns, is
// sent that session's sheet whole, at the start and at each change, for a terminal session and for a MAWS-run session,
// running or stopped; each page goes only while the member owns the session as it is taken. Over a sealed channel against
// the real sheet service (test/endpoint/sheet-world.ts), and, for the two transitions a channel cannot reach (a plane's
// clear, ranks read under an older head), on a stand-in subscription.
import type { EndpointMessage } from 'org-protocol';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { SheetCardsBody } from '@shared/sheet/cards';
import type { SessionRanks } from '../../src/endpoint/authorize';
import type { RemoteChannel } from '../../src/endpoint/channels';
import { Interest } from '../../src/endpoint/interest';
import { SheetCards } from '../../src/endpoint/sheet-cards';
import type { SessionRecord } from '../../src/endpoint/sources';
import { Subscriptions, type Plane, type SessionSubscription } from '../../src/endpoint/subscriptions';
import { asked, rewriteState, seedRecord } from '../support/sheet-records';
import type { SheetDevice } from '../support/sheet-device';
import { sheetWorld, stopSheetWorlds, type SheetWorld } from './sheet-world';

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
const ids = (device: SheetDevice, sub: string) => device.part(sub).whole?.items.map((item) => (item.part === 'open' ? item.question.id : item.part)) ?? null;

// The two kinds and their states: a terminal session (sminos's lane A record, no bridge here), a MAWS-run session the
// engine host runs, and one it holds no row for (stopped).
type Kind = { kind: string; lane: 'A' | 'B'; place(w: SheetWorld, id: string, fields: Omit<SessionRecord, 'lane' | 'session'>): void; sub(id: string): { lane: 'A' | 'B'; id: string } };
const app = (id: string) => `app-${id.slice(-6)}`;
const KINDS: Kind[] = [
  { kind: 'terminal', lane: 'A', place: (w, id, fields) => w.records.set({ lane: 'A', session: id, ...fields }), sub: (id) => ({ lane: 'A', id }) },
  {
    kind: 'running MAWS-run',
    lane: 'B',
    place: (w, id, fields) => {
      w.index.bind(id, app(id));
      w.engine.set(app(id), { launchId: 'launch-1', engineSessionId: id });
      w.records.set({ lane: 'B', session: id, ...fields });
    },
    sub: (id) => ({ lane: 'B', id: app(id) }),
  },
  {
    kind: 'stopped MAWS-run',
    lane: 'B',
    place: (w, id, fields) => {
      w.index.bind(id, app(id));
      w.records.set({ lane: 'B', session: id, ...fields });
    },
    sub: (id) => ({ lane: 'B', id: app(id) }),
  },
];

describe('a stopped MAWS-run session’s cards (V13; the first test: `ended unavailable` on master)', () => {
  it('stays open, answered `subbed stopped` with an empty card set, and carries the sheet part', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x901);
    seed(w, S);
    KINDS[2]!.place(w, S, { owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    expect(await phone.cards('c', KINDS[2]!.sub(S))).toEqual({ t: 'subbed', epoch: 'stopped', seq: 0 });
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
});

describe.each(KINDS)('the sheet part of a $kind session’s cards (B1, B7)', (k) => {
  it('is sent whole at the opening with the engine session a put names, again at each change, and not for an announcement that leaves it the same', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x911);
    seed(w, S);
    k.place(w, S, { owners: [B] });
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
    KINDS[1]!.place(w, S, { owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    await phone.cards('c', KINDS[1]!.sub(S), 1);
    await sleep(500);
    w.index.rows.delete(S); // no event said
    await phone.credit('c', 1024 * 1024);
    await until(() => phone.ended('c') !== null, 'the end');
    expect(phone.ended('c')).toBe('behind');
    expect(phone.parts('c')).toEqual([]);

    KINDS[1]!.place(w, S, { owners: [B] });
    await phone.cards('d', KINDS[1]!.sub(S), 1);
    await sleep(500);
    w.records.set({ lane: 'B', session: S, owners: [A] });
    await until(() => phone.ended('d') !== null, 'the end');
    expect(phone.ended('d')).toBe('removed');
    expect(phone.parts('d')).toEqual([]);
    expect(await phone.cards('e', KINDS[1]!.sub(S))).toEqual({ t: 'ended', reason: 'class' });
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

  it('says an unreadable sheet', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x925);
    seed(w, S);
    writeFileSync(join(w.home, 'sheet', S, 'state.json'), '{ not json');
    w.records.set({ lane: 'A', session: S, owners: [B] });
    const phone = await w.open(bw, B, CARDS);
    await phone.cards('c', { lane: 'A', id: S });
    await until(() => phone.part('c').whole !== null, 'the part');
    expect(phone.part('c')).toMatchObject({ unreadable: true, whole: { exists: false } });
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
    KINDS[1]!.place(w, OLD, { owners: [B] });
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
      KINDS[2]!.place(w, R, { owners: [B] });
      const phone = await w.open(bw, B, 'MAWS_E2E' in env ? CARDS : []);
      await phone.cards('c', { lane: 'A', id: S });
      expect(await phone.cards('r', KINDS[2]!.sub(R))).toEqual({ t: 'ended', reason: 'unavailable' });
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
      KINDS[1]!.place(w, S, { owners: [B] });
      const phone = await w.open(bw, B, capabilities);
      await phone.cards('c', KINDS[1]!.sub(S));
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
function standIn() {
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
  const state = { head: 1, cut: 'c1' };
  const page = (cut: string) => ({ v: 1, session: S, exists: true, seq: 1, cut: cut.padEnd(32, '0'), page: 0, pages: 1, items: [], door: { known: false } });
  const ok = (value: unknown): HostResponse => ({ t: 'res', id: '0', ok: true, value });
  const record: SessionRecord = { lane: 'A', session: S, owners: ['m-1'] };
  const parts = new SheetCards({
    dispatch: async (_owner, name) => (name === 'sheet.session' ? ok({ placement: null }) : ok({ page: page(state.cut), unreadable: false })),
    ranks: async (): Promise<SessionRanks> => {
      const head = state.head;
      const current = () => state.head === head;
      return { current, holds: () => current(), owns: () => current(), ownsMachine: () => false, holdsRight: () => false };
    },
    bindings: { ready: () => true, of: () => null },
    records: { record: (target) => (target.lane === 'A' && target.session === S ? record : null) },
    sheetCardsListed: () => true,
    log: () => {},
  });
  let opened: SessionSubscription | null = null;
  const plane: Plane<SessionSubscription> = {
    open: (sub) => {
      opened = sub;
      sub.subbed('snapshot', { epoch: 'cards', seq: 0 });
      sub.snap({ epoch: 'cards', seq: 0 }, { raised: [], launch: null }, 'cards');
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
  subs.receive(ch, { t: 'sub', sub: 'c', session: { lane: 'A', id: S }, view: 'cards', cursor: null, credit: 1 << 22 }, (c, m) => subs.start(c, m, { target: { lane: 'A', session: S } }));
  const bodies = () => sent.filter((m) => m.t === 'snap').map((m) => JSON.parse(m.body as string) as object);
  const sheets = () => bodies().filter((b): b is SheetCardsBody => 'sheet' in b);
  return { sent, state, parts, sub: () => opened!, bodies, cuts: () => sheets().flatMap((b) => (b.sheet.state === 'page' ? [b.sheet.page.cut.slice(0, 2)] : [])) };
}

describe('the sheet part on a stand-in subscription', () => {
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
    s.parts.event('machine', { name: 'sheet.changed', payload: { session: s.sub().target!.session, summary: null } });
    await sleep(50);
    s.state.head = 2; // a new head: the ranks the check was prepared over are not current
    s.parts.accessChanged();
    await sleep(50);
    s.sub().unhold();
    await until(() => s.cuts().length === 2, 'the cut under the new check');
    expect(s.cuts()).toEqual(['c1', 'c2']);
    expect(s.sent.some((m) => m.t === 'ended')).toBe(false);
  });
});
