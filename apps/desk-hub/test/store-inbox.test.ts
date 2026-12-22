// The inbox (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M3; acceptance 5, and the press's part of 2 and
// 10): a member sends a file and a press that brings it; the hub records the press and nudges the machine; the machine
// is handed it, fetches the file and answers; the member reads the fate, or cancels while it waits. The hub never
// judges a press: it records one proven and present, and moves it between three states by its own clock and the
// machine's word, each move one step of the machine's Store.
import { STORE_PATHS, storePressLinesPath, type PressAnswer, type PressLine } from 'org-protocol';
import { pressTranscripts } from 'org-protocol/vectors';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAY_MS, SILENCE_MS } from '../src/objects/store-times';
import { ORG, startLocalHub, type LocalHub } from './support/local';
import { TestOrg } from './support/rl1';
import { BUCKET_FAULT_HEADER } from './support/send-fault';
import { sha, StoreMachine, wholeRecord } from './support/store-machine';
import { SITE, StoreMember, type Feed, type Way } from './support/store-member';

let hub: LocalHub;
let org: TestOrg;
let owner: StoreMember;
let other: StoreMember;
const machines: StoreMachine[] = [];
const feeds: Feed[] = [];
let named = 0;
const HOUR_MS = 3_600_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function machine(): Promise<StoreMachine> {
  const m = await StoreMachine.listed(org, `inbox-${++named}`);
  machines.push(m);
  await m.ready();
  return m;
}

const iso = (ms: number) => new Date(ms).toISOString();
const bytesOf = (seed: number, length: number) => Uint8Array.from({ length }, (_, i) => (i * 19 + seed) % 257);
const index = (member: StoreMember, m: StoreMachine, way: Way = 'app') => member.fetch(way, `/api/store/machines/${m.ref}/index`);
/** A press's read that asks for its lines. */
const linesOf = (member: StoreMember, way: Way, m: StoreMachine, key: string) => member.fetch(way, storePressLinesPath(m.ref, key));
const refusalOf = (key: string): PressAnswer => ({ v: 1, key, at: iso(Date.now()), part: 'refusal', refusal: 'not-theirs' });
const receiptOf = (key: string, receipt: Record<string, unknown> = { verdict: 'applied' }): PressAnswer => ({ v: 1, key, at: iso(Date.now()), part: 'receipt', receipt });
const verdictOf = (key: string, line: string, verdict: Record<string, unknown>): PressAnswer => ({ v: 1, key, at: iso(Date.now()), part: 'verdict', line, verdict });
/** A page of the machine's presses, as its body reads. */
const handed = async (m: StoreMachine, after: { recorded: string; key: string } | null = null) =>
  (await m.presses(after)).body as unknown as { presses: Array<{ press: { key: string }; recorded: string }>; more: boolean };
/** Presses in the order a machine is handed them: by the store's time of recording, then by key. */
const inOrder = <T extends { press: { key: string }; recorded: string }>(presses: T[]) =>
  [...presses].sort((a, b) => (a.recorded === b.recorded ? (a.press.key < b.press.key ? -1 : 1) : a.recorded < b.recorded ? -1 : 1));
/** The press's view as its member is answered it, with the store's own time of recording. */
const waiting = (key: string) => ({ fate: { key, state: 'waiting' }, kind: 'task', record: 't-1', recorded: expect.any(String) });

beforeAll(async () => {
  hub = await startLocalHub({ store: { sites: [SITE] } });
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  other = await StoreMember.join(org, 'other@example.com');
  for (const member of [owner, other]) await member.signIn();
});
afterAll(async () => {
  for (const feed of feeds) feed.close();
  for (const m of machines) m.close();
  await hub?.close();
});

describe('a press', () => {
  it('signed by a certified key, and one by a native device’s key, is recorded waiting, handed in order, and answered in the door’s words', async () => {
    const m = await machine();
    const from = m.rl1.frames.length;
    const asked = m.asks.length;
    const certified = await owner.press('browser', m.ref);
    const native = await owner.press('mac', m.ref);
    const first = await owner.send('browser', certified);
    expect(first).toMatchObject({ status: 201, body: waiting(certified.key) });
    // The machine is nudged for its presses, once, and asked for no list.
    expect(await m.rl1.next((f) => (f.t as string) === 'store-ask', 'the nudge', from)).toMatchObject({ link: m.link, lists: false, presses: true });
    await sleep(300);
    expect(m.asks.length - asked).toBe(1);
    const second = await owner.send('app', native);
    expect(second).toMatchObject({ status: 201, body: waiting(native.key) });
    for (const [way, press] of [['browser', certified], ['app', native]] as const) {
      expect((await owner.fate(way, m.ref, press.key)).body.fate, way).toEqual({ key: press.key, state: 'waiting' });
    }
    const recorded = inOrder([
      { press: certified, recorded: first.body.recorded as string },
      { press: native, recorded: second.body.recorded as string },
    ]);
    expect(await m.presses()).toEqual({ status: 200, body: { v: 1, presses: recorded, more: false } });
    expect((await owner.fate('app', m.ref, native.key)).body.fate).toEqual({ key: native.key, state: 'handed' });
    expect((await owner.fate('browser', m.ref, certified.key)).body.fate).toEqual({ key: certified.key, state: 'handed' });
    const answered = await m.answers([receiptOf(certified.key, { verdict: 'applied', revision: 4 }), { v: 1, key: native.key, at: iso(Date.now()), part: 'refusal', refusal: 'not-theirs', detail: 'standing' }]);
    expect(answered).toEqual({ status: 200, body: { v: 1, confirmed: [{ key: certified.key, part: 'receipt' }, { key: native.key, part: 'refusal' }], gone: [] } });
    expect((await owner.fate('browser', m.ref, certified.key)).body.fate).toEqual({ key: certified.key, state: 'answered', at: expect.any(String), receipt: { verdict: 'applied', revision: 4 }, verdicts: {} });
    expect((await owner.fate('app', m.ref, native.key)).body.fate).toEqual({ key: native.key, state: 'answered', at: expect.any(String), refusal: 'not-theirs', detail: 'standing' });
    expect((await index(owner, m)).body.presses).toEqual(recorded.map(({ press, recorded: at }) => ({ key: press.key, kind: 'task', record: 't-1', recorded: at, state: 'answered', parts: 1 })));
    expect((await m.presses()).body).toEqual({ v: 1, presses: [], more: false });
  });

  it('read by its presser with its lines asked for carries them while it waits or is handed, and none once answered; another member reads nothing of it', async () => {
    const m = await machine();
    const press = await owner.press('browser', m.ref);
    const { lines } = press;
    // The take answers the shape of before: a reader of before refuses a view with lines.
    const sent = await owner.send('browser', press);
    expect(sent).toMatchObject({ status: 201, body: waiting(press.key) });
    expect(sent.body).not.toHaveProperty('lines');
    const view = (state: string) => ({ fate: { key: press.key, state }, kind: 'task', record: 't-1', recorded: sent.body.recorded });
    const unread = { status: 404, body: { error: 'not-found' } };
    const read = async (state: string) => {
      for (const way of ['browser', 'app'] as const) {
        expect(await owner.fate(way, m.ref, press.key), way).toMatchObject({ status: 200 });
        expect((await owner.fate(way, m.ref, press.key)).body, `${way}, not asked`).toEqual(view(state));
        expect((await linesOf(owner, way, m, press.key)).body, `${way}, asked`).toEqual({ ...view(state), lines });
        expect(await linesOf(other, way, m, press.key), way).toMatchObject(unread);
      }
    };
    await read('waiting');
    expect((await handed(m)).presses.map((p) => p.press.key)).toEqual([press.key]);
    await read('handed');
    await m.answers([receiptOf(press.key)]);
    expect((await linesOf(owner, 'browser', m, press.key)).body).toEqual({
      fate: { key: press.key, state: 'answered', at: expect.any(String), receipt: { verdict: 'applied' }, verdicts: {} },
      kind: 'task',
      record: 't-1',
      recorded: sent.body.recorded,
    });
    // A press cancelled while it waits, and one refused by the machine once handed, carry none either.
    const cancelled = await owner.press('mac', m.ref);
    await owner.send('app', cancelled);
    const ended = await owner.cancel('app', m.ref, cancelled.key);
    expect(ended).toMatchObject({ status: 200, body: { fate: { end: 'cancelled' } } });
    expect(ended.body).not.toHaveProperty('lines');
    expect((await linesOf(owner, 'app', m, cancelled.key)).body).toMatchObject({ fate: { end: 'cancelled' } });
    expect((await linesOf(owner, 'app', m, cancelled.key)).body).not.toHaveProperty('lines');
    const refused = await owner.press('mac', m.ref);
    await owner.send('app', refused);
    await m.presses();
    await m.answers([refusalOf(refused.key)]);
    expect((await linesOf(owner, 'app', m, refused.key)).body).toMatchObject({ fate: { state: 'answered', refusal: 'not-theirs' } });
    expect((await linesOf(owner, 'app', m, refused.key)).body).not.toHaveProperty('lines');
  });

  it('is cancelled while it waits and never handed; a handed or answered one is not, and a cancel and a delivery sent together have one winner', async () => {
    const m = await machine();
    const kept = await owner.press('mac', m.ref);
    await owner.send('app', kept);
    expect(await owner.cancel('app', m.ref, kept.key)).toMatchObject({ status: 200, body: { fate: { key: kept.key, state: 'answered', at: expect.any(String), end: 'cancelled' } } });
    expect((await m.presses()).body.presses).toEqual([]);
    expect(await owner.cancel('browser', m.ref, kept.key)).toMatchObject({ status: 409, body: { error: 'answered' } });
    const given = await owner.press('mac', m.ref);
    await owner.send('app', given);
    expect((await handed(m)).presses.map((p) => p.press.key)).toEqual([given.key]);
    expect(await owner.cancel('app', m.ref, given.key)).toMatchObject({ status: 409, body: { error: 'handed' } });
    await m.answers([receiptOf(given.key)]);
    for (const first of ['cancel', 'presses'] as const) {
      const raced = await owner.press('mac', m.ref);
      await owner.send('app', raced);
      const cancel = () => owner.cancel('app', m.ref, raced.key);
      const hand = () => m.presses();
      const [cancelled, page] = first === 'cancel' ? await Promise.all([cancel(), hand()]) : await Promise.all([hand(), cancel()]).then(([p, c]) => [c, p] as const);
      const wasGiven = (page.body.presses as Array<{ press: { key: string } }>).some((p) => p.press.key === raced.key);
      if (wasGiven) expect(cancelled, first).toMatchObject({ status: 409, body: { error: 'handed' } });
      else expect(cancelled, first).toMatchObject({ status: 200, body: { fate: { end: 'cancelled' } } });
      expect((await owner.fate('app', m.ref, raced.key)).body.fate.state, first).toBe(wasGiven ? 'handed' : 'answered');
      if (wasGiven) await m.answers([receiptOf(raced.key)]);
    }
  });

  it('sent again is answered as the first time, ten minutes later too; another press under its key is refused', async () => {
    const m = await machine();
    const press = await owner.press('mac', m.ref);
    const first = await owner.send('app', press);
    expect(first.status).toBe(201);
    expect(await owner.send('app', press)).toMatchObject({ status: 200, body: first.body });
    expect(await owner.send('app', await owner.press('mac', m.ref, { key: press.key, record: 't-2' }))).toMatchObject({ status: 409, body: { error: 'key-used' } });
    expect(await other.send('app', await other.press('mac', m.ref, { key: press.key }))).toMatchObject({ status: 409, body: { error: 'key-used' } });
    await hub.storePressClock(10 * 60_000);
    try {
      await hub.storeClock(m.ref, 10 * 60_000);
      // Ten minutes on, the same press would not pass as arriving, and is answered as it first was.
      expect(await owner.send('app', await owner.press('mac', m.ref))).toMatchObject({ status: 422, body: { error: 'press-refused', refusal: 'too-old' } });
      expect(await owner.send('app', press)).toMatchObject({ status: 200, body: first.body });
    } finally {
      await hub.storePressClock(-10 * 60_000);
    }
  });

  it('is refused, and nothing recorded, when signed two minutes ago, under a certificate that ended, naming another member, or bringing a file its member did not send', async () => {
    const m = await machine();
    const now = Date.now();
    const theirs = bytesOf(1, 500);
    expect((await other.upload('app', m.ref, theirs)).status).toBe(200);
    const ended = await owner.certify(owner.certificate({ from: iso(now - 2 * DAY_MS), until: iso(now - DAY_MS) }));
    const refused = [
      { way: 'app' as const, press: await owner.press('mac', m.ref, { signed: iso(now - 120_000) }), answer: { status: 422, body: { error: 'press-refused', refusal: 'too-old' } } },
      { way: 'browser' as const, press: await owner.press('browser', m.ref, {}, ended), answer: { status: 422, body: { error: 'press-refused', refusal: 'not-proven', detail: 'expired' } } },
      { way: 'app' as const, press: await owner.press('mac', m.ref, { member: other.id }), answer: { status: 403, body: { error: 'not-yours' } } },
      { way: 'browser' as const, press: await owner.press('browser', m.ref, { device: owner.mac.device.id }), answer: { status: 403, body: { error: 'not-yours' } } },
      { way: 'app' as const, press: await owner.press('mac', m.ref, { bytes: [sha(bytesOf(2, 10))] }), answer: { status: 409, body: { error: 'unknown-bytes' } } },
      { way: 'app' as const, press: await owner.press('mac', m.ref, { bytes: [sha(theirs)] }), answer: { status: 409, body: { error: 'unknown-bytes' } } },
      { way: 'app' as const, press: { ...(await owner.press('mac', m.ref)), extra: true }, answer: { status: 400, body: { error: 'bad-shape' } } },
    ];
    for (const { way, press, answer } of refused) {
      expect(await owner.send(way, press), JSON.stringify(answer)).toMatchObject(answer);
      expect((await owner.fate('app', m.ref, press.key)).status).toBe(404);
    }
    expect((await index(owner, m)).body.presses).toEqual([]);
    expect((await m.presses()).body.presses).toEqual([]);
  });

  it('answered for a press never handed closes nothing; a verdict for it is gone', async () => {
    const m = await machine();
    const press = await owner.press('mac', m.ref);
    await owner.send('app', press);
    expect((await m.answers([receiptOf(press.key)])).body).toEqual({ v: 1, confirmed: [], gone: [] });
    expect((await m.answers([verdictOf(press.key, press.lines[0].key, { verdict: 'applied' })])).body).toEqual({ v: 1, confirmed: [], gone: [{ key: press.key, part: 'verdict', line: press.lines[0].key }] });
    expect((await owner.fate('app', m.ref, press.key)).body.fate).toEqual({ key: press.key, state: 'waiting' });
    expect((await m.answers([receiptOf('00000000-never-pressed')])).body).toEqual({ v: 1, confirmed: [], gone: [{ key: '00000000-never-pressed', part: 'receipt' }] });
  });

  it('whose row went leaves its key spent for good: no other press is taken under it, and a late part for it is gone, through the machine’s silence and its return', async () => {
    const m = await machine();
    const press = await owner.press('mac', m.ref);
    await owner.send('app', press);
    await m.presses();
    expect((await m.answers([refusalOf(press.key)])).body.confirmed).toEqual([{ key: press.key, part: 'refusal' }]);
    // Seven days after the refusal the row goes, at the next entry.
    await hub.storeClock(m.ref, 7 * DAY_MS + 1000);
    expect((await owner.fate('app', m.ref, press.key)).status).toBe(404);
    const reused = async () => {
      expect(await owner.send('app', await owner.press('mac', m.ref, { key: press.key }))).toMatchObject({ status: 409, body: { error: 'key-used' } });
      expect(await other.send('app', await other.press('mac', m.ref, { key: press.key }))).toMatchObject({ status: 409, body: { error: 'key-used' } });
    };
    await reused();
    expect((await m.answers([receiptOf(press.key)])).body).toEqual({ v: 1, confirmed: [], gone: [{ key: press.key, part: 'receipt' }] });
    // A hundred days on, the machine silent past its bound meanwhile: the key is spent still, and a part the machine
    // sends when it comes back is gone, as is a part for the key after that.
    await hub.storeClock(m.ref, 100 * DAY_MS);
    await reused();
    expect((await m.answers([receiptOf(press.key)])).body).toEqual({ v: 1, confirmed: [], gone: [{ key: press.key, part: 'receipt' }] });
    await reused();
    expect((await owner.fate('app', m.ref, press.key)).status).toBe(404);
  });

  it('still waiting thirty days after it was signed reads expired and is not handed, the alarm not yet run', async () => {
    const m = await machine();
    const press = await owner.press('mac', m.ref);
    await owner.send('app', press);
    // The machine is heard from halfway, so what ends the press is its own thirty days and not the machine's silence.
    await hub.storeClock(m.ref, 15 * DAY_MS);
    await m.sync('task', []);
    await hub.storeClock(m.ref, 15 * DAY_MS + 1000);
    expect((await owner.fate('app', m.ref, press.key)).body.fate).toEqual({ key: press.key, state: 'answered', at: iso(Date.parse(press.signed) + 30 * DAY_MS), end: 'expired' });
    expect((await linesOf(owner, 'app', m, press.key)).body).not.toHaveProperty('lines');
    expect((await m.presses()).body.presses).toEqual([]);
    expect((await m.answers([receiptOf(press.key)])).body.gone).toEqual([{ key: press.key, part: 'receipt' }]);
  });

  it('recorded before a restart is handed after it', async () => {
    const m = await machine();
    const press = await owner.press('mac', m.ref);
    const sent = await owner.send('app', press);
    await hub.restart();
    await m.rl1.connect();
    expect(await m.ready()).toMatchObject({ lists: true, presses: true });
    expect((await m.presses()).body).toEqual({ v: 1, presses: [{ press, recorded: sent.body.recorded }], more: false });
  });
});

describe('the press’s transcripts', () => {
  it('play against the hub: an answer not confirmed, and a press handed twice', async () => {
    for (const name of ['an answer not confirmed', 'a press handed twice']) {
      const m = await machine();
      const press = await owner.press('mac', m.ref);
      const sent = await owner.send('app', press);
      const transcript = pressTranscripts({ press, recorded: sent.body.recorded }, { verdict: 'applied' }).find((t) => t.name === name)!;
      for (const [at, step] of transcript.steps.entries()) {
        // "A week and more later": the hub lets a press a receipt answered go thirty-seven days after its signing.
        if (name === 'an answer not confirmed' && at === transcript.steps.length - 1) await hub.storeClock(m.ref, 37 * DAY_MS + 60_000);
        const path = STORE_PATHS[step.call as 'presses' | 'answers'];
        const answered = await m.send(path, step.body);
        expect(answered, `${name}: ${step.note}`).toEqual({ status: step.status, body: step.answer });
      }
    }
  });
});

describe('an answer and its verdicts', () => {
  it('keeps its first part, takes a line’s verdict ten days on, and lets the press go thirty-seven days from its signing', async () => {
    const m = await machine();
    const lines: PressLine[] = [{ key: 'line-one-0001', act: 'answer', text: 'the words of the first line' }, { key: 'line-two-0002', act: 'answer', text: 'the second' }];
    const press = await owner.press('mac', m.ref, { lines });
    await owner.send('app', press);
    await m.presses();
    expect((await m.answers([receiptOf(press.key, { appended: 2 })])).body.confirmed).toEqual([{ key: press.key, part: 'receipt' }]);
    // The same part again is confirmed, and the first kept; another is gone, and so is a refusal now.
    expect((await m.answers([receiptOf(press.key, { appended: 2 })])).body.confirmed).toEqual([{ key: press.key, part: 'receipt' }]);
    expect((await m.answers([receiptOf(press.key, { appended: 1 }), { v: 1, key: press.key, at: iso(Date.now()), part: 'refusal', refusal: 'read-only' }])).body).toEqual({
      v: 1,
      confirmed: [],
      gone: [{ key: press.key, part: 'receipt' }, { key: press.key, part: 'refusal' }],
    });
    // The row keeps the press's line keys and its answer, and nothing of its lines.
    const row = (await hub.storeView(m.ref)).presses.find((p) => p.key === press.key)!;
    expect(row).toMatchObject({ state: 'answered', press: null, lines: ['line-one-0001', 'line-two-0002'] });
    expect(JSON.stringify(row)).not.toContain('the words of the first line');
    await hub.storeClock(m.ref, 10 * DAY_MS);
    expect((await m.answers([verdictOf(press.key, 'line-one-0001', { verdict: 'accepted' }), verdictOf(press.key, 'line-none-0003', { verdict: 'applied' })])).body).toEqual({
      v: 1,
      confirmed: [{ key: press.key, part: 'verdict', line: 'line-one-0001' }],
      gone: [{ key: press.key, part: 'verdict', line: 'line-none-0003' }],
    });
    expect((await m.answers([verdictOf(press.key, 'line-one-0001', { verdict: 'accepted' })])).body.confirmed).toHaveLength(1);
    expect((await m.answers([verdictOf(press.key, 'line-one-0001', { verdict: 'stale' })])).body.gone).toHaveLength(1);
    expect((await owner.fate('app', m.ref, press.key)).body.fate).toMatchObject({ receipt: { appended: 2 }, verdicts: { 'line-one-0001': { verdict: 'accepted' } } });
    expect((await index(owner, m)).body.presses).toEqual([expect.objectContaining({ key: press.key, state: 'answered', parts: 2 })]);
    await hub.storeClock(m.ref, 28 * DAY_MS);
    expect((await m.answers([verdictOf(press.key, 'line-two-0002', { verdict: 'applied' })])).body.gone).toEqual([{ key: press.key, part: 'verdict', line: 'line-two-0002' }]);
    expect((await owner.fate('app', m.ref, press.key)).status).toBe(404);
  });
});

describe('a page of presses', () => {
  it('is cut where its presses would pass a call’s bytes, and says more remain', async () => {
    const m = await machine();
    const sent: Array<{ press: { key: string }; recorded: string }> = [];
    for (let n = 0; n < 5; n++) {
      const press = await owner.press('mac', m.ref, { lines: [{ key: `big-line-000${n}`, act: 'comment', text: 'x'.repeat(240_000) }] });
      sent.push({ press, recorded: (await owner.send('app', press)).body.recorded });
    }
    const big = inOrder(sent);
    const first = await handed(m);
    expect(first.more).toBe(true);
    expect(first.presses).toHaveLength(4);
    expect(first.presses).toEqual(big.slice(0, 4));
    const last = first.presses.at(-1)!;
    expect(await handed(m, { recorded: last.recorded, key: last.press.key })).toEqual({ v: 1, presses: big.slice(4), more: false });
  });
});

describe('a file a press brings', () => {
  it('is uploaded by either way in, fetched by the machine while its press is open, and by nothing else', async () => {
    const m = await machine();
    const files = { app: bytesOf(3, 70_000), browser: bytesOf(4, 1_000) };
    for (const way of ['app', 'browser'] as const) {
      expect(await owner.upload(way, m.ref, files[way]), way).toMatchObject({ status: 200, body: { v: 1, sha256: sha(files[way]), size: files[way].length } });
    }
    expect(await owner.upload('app', m.ref, files.app, sha(files.browser))).toMatchObject({ status: 422, body: { error: 'hash-mismatch' } });
    // An upload no press brings is the machine's to fetch no more than a member's to read back.
    expect((await m.fetchFile(sha(files.app))).status).toBe(404);
    const press = await owner.press('browser', m.ref, { bytes: [sha(files.app), sha(files.browser)] });
    expect((await owner.send('browser', press)).status).toBe(201);
    for (const way of ['app', 'browser'] as const) expect(await m.fetchFile(sha(files[way])), way).toEqual({ status: 200, bytes: files[way] });
    await m.presses();
    await m.answers([receiptOf(press.key)]);
    expect((await m.fetchFile(sha(files.app))).status).toBe(404);
  });

  it('stays while an open press brings it, past its upload’s day, and leaves a day after the press ends', async () => {
    const m = await machine();
    const file = bytesOf(5, 2_000);
    await owner.upload('app', m.ref, file);
    const press = await owner.press('mac', m.ref, { bytes: [sha(file)] });
    await owner.send('app', press);
    await hub.storeClock(m.ref, 2 * DAY_MS);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/`)).toEqual([`${ORG}/${m.ref}/${sha(file)}`]);
    expect(await m.fetchFile(sha(file))).toEqual({ status: 200, bytes: file });
    expect((await owner.cancel('app', m.ref, press.key)).status).toBe(200);
    await hub.storeClock(m.ref, DAY_MS + 1000);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/`)).toEqual([]);
  });

  it('named by a record that lapses before its press expires, both passed before one alarm, leaves a day after the later', async () => {
    const m = await machine();
    const file = bytesOf(6, 3_000);
    await owner.upload('app', m.ref, file);
    const press = await owner.press('mac', m.ref, { bytes: [sha(file)] });
    await owner.send('app', press);
    const signed = Date.parse(press.signed);
    // The machine is heard from halfway, and lists a record of the file that lapses an hour before the press's thirty days.
    await hub.storeClock(m.ref, 15 * DAY_MS);
    const record = wholeRecord('task', 't-brought', { n: 1 }, { bytes: [{ sha256: sha(file), size: file.length, type: 'image/png' }], lapses: iso(signed + 30 * DAY_MS - HOUR_MS) });
    await m.sync('task', [record], new Map([[sha(file), file]]));
    // One alarm, a minute short of a day past the press's end: the record lapsed then the press expired since the last.
    await hub.storeClock(m.ref, 16 * DAY_MS - 60_000);
    await hub.storeAlarm(m.ref);
    expect((await owner.fate('app', m.ref, press.key)).body.fate).toMatchObject({ state: 'answered', end: 'expired' });
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/`)).toEqual([`${ORG}/${m.ref}/${sha(file)}`]);
    await hub.storeClock(m.ref, 2 * 60_000);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/`)).toEqual([]);
  });

  it('brought by a press that ends is one of at most sixty-four uploads no open press brings, its bytes kept their day', async () => {
    const m = await machine();
    const brought = bytesOf(7, 64);
    await owner.upload('app', m.ref, brought);
    const press = await owner.press('mac', m.ref, { bytes: [sha(brought)] });
    await owner.send('app', press);
    const rest = Array.from({ length: 64 }, (_, n) => bytesOf(300 + n, 32));
    for (let at = 0; at < 64; at += 16) {
      const answers = await Promise.all(rest.slice(at, at + 16).map((bytes) => owner.upload('app', m.ref, bytes)));
      expect(answers.map((a) => a.status)).toEqual(answers.map(() => 200));
    }
    const mine = async () => (await hub.storeView(m.ref)).uploads.filter((u) => u.member === owner.id).map((u) => u.sha256);
    expect(await mine()).toHaveLength(65);
    // The press's end makes its upload one no open press brings: the oldest of the sixty-five is forgotten.
    expect((await owner.cancel('app', m.ref, press.key)).status).toBe(200);
    expect(await mine()).toEqual(rest.map((bytes) => sha(bytes)).sort());
    // Its bytes keep their day from the press's end.
    await hub.storeClock(m.ref, DAY_MS - 60_000);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/${sha(brought)}`)).toEqual([`${ORG}/${m.ref}/${sha(brought)}`]);
    await hub.storeClock(m.ref, 2 * 60_000);
    await hub.storeAlarm(m.ref);
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/${sha(brought)}`)).toEqual([]);
  });

  it('sent again and confirmed after the bound let its upload go is not wanted, and its file keeps its day', async () => {
    const m = await machine();
    const shared = bytesOf(11, 200);
    await owner.upload('app', m.ref, shared);
    const press = await owner.press('mac', m.ref, { bytes: [sha(shared)] });
    await owner.send('app', press);
    // The file sent again while the press brings it takes no place among the sixty-four; its confirmation is held.
    await hub.storeHold(m.ref, 'confirm');
    const again = owner.upload('app', m.ref, shared);
    await hub.storeHeld(m.ref, 'confirm');
    const rest = Array.from({ length: 64 }, (_, n) => bytesOf(400 + n, 32));
    for (let at = 0; at < 64; at += 16) {
      const answers = await Promise.all(rest.slice(at, at + 16).map((bytes) => owner.upload('app', m.ref, bytes)));
      expect(answers.map((a) => a.status)).toEqual(answers.map(() => 200));
    }
    const mine = async () => (await hub.storeView(m.ref)).uploads.filter((u) => u.member === owner.id).map((u) => u.sha256);
    // The press ends at the bound: the oldest upload, the one held at its confirmation, is let go.
    expect((await owner.cancel('app', m.ref, press.key)).status).toBe(200);
    const kept = rest.map((bytes) => sha(bytes)).sort();
    expect(await mine()).toEqual(kept);
    await hub.storeRelease(m.ref, 'confirm');
    expect(await again).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
    expect(await mine()).toEqual(kept);
    // The file is the press's still to keep its day from: its bytes are not deleted by the refusal.
    expect(await hub.bucketKeys(`${ORG}/${m.ref}/${sha(shared)}`)).toEqual([`${ORG}/${m.ref}/${sha(shared)}`]);
  });

  it('is refused too-many past sixty-four uploads of a member that no open press brings', async () => {
    const m = await machine();
    const all = Array.from({ length: 65 }, (_, n) => bytesOf(100 + n, 32));
    for (let at = 0; at < 64; at += 16) {
      const answers = await Promise.all(all.slice(at, at + 16).map((bytes) => owner.upload('app', m.ref, bytes)));
      expect(answers.map((a) => a.status)).toEqual(answers.map(() => 200));
    }
    expect(await owner.upload('app', m.ref, all[64])).toMatchObject({ status: 409, body: { error: 'too-many' } });
    expect((await other.upload('app', m.ref, all[64])).status).toBe(200);
    expect((await owner.send('app', await owner.press('mac', m.ref, { bytes: [sha(all[0])] }))).status).toBe(201);
    expect((await owner.upload('app', m.ref, all[64])).status).toBe(200);
  });
});

describe('what one member can queue', () => {
  it('is 256 open presses on a machine', async () => {
    const m = await machine();
    let first = '';
    for (let at = 0; at < 256; at += 16) {
      // Each batch is signed as it is sent: an arriving press is held to the present.
      const presses = await Promise.all(Array.from({ length: 16 }, () => owner.press('mac', m.ref)));
      first ||= presses[0].key;
      const answers = await Promise.all(presses.map((press) => owner.send('app', press)));
      expect(answers.map((a) => a.status)).toEqual(answers.map(() => 201));
    }
    expect(await owner.send('app', await owner.press('mac', m.ref))).toMatchObject({ status: 409, body: { error: 'too-many' } });
    expect((await other.send('app', await other.press('mac', m.ref))).status).toBe(201);
    await owner.cancel('app', m.ref, first);
    expect((await owner.send('app', await owner.press('mac', m.ref))).status).toBe(201);
  });

  it('is 1,024 rows: past them the oldest ended one goes, its member is told, and its key stays spent', async () => {
    const m = await machine();
    const feed = await owner.feed('browser');
    if (typeof feed === 'number') throw new Error(`the feed was refused ${feed}`);
    feeds.push(feed);
    const oldest = await owner.press('mac', m.ref);
    await owner.send('app', oldest);
    await owner.cancel('app', m.ref, oldest.key);
    await sleep(5);
    for (let left = 1023; left > 0; left -= 32) {
      const presses = await Promise.all(Array.from({ length: Math.min(32, left) }, () => owner.press('mac', m.ref)));
      const ended = await Promise.all(presses.map(async (press) => [(await owner.send('app', press)).status, (await owner.cancel('app', m.ref, press.key)).status]));
      expect(ended).toEqual(ended.map(() => [201, 200]));
    }
    const rows = async () => (await hub.storeView(m.ref)).presses.filter((p) => p.member === owner.id).map((p) => p.key);
    expect(await rows()).toHaveLength(1024);
    const from = feed.frames.length;
    expect((await owner.send('app', await owner.press('mac', m.ref))).status).toBe(201);
    await feed.next((f) => f.t === 'press' && f.machine === m.ref && f.key === oldest.key, 'the gone row’s press frame', from);
    const kept = await rows();
    expect(kept).toHaveLength(1024);
    expect(kept).not.toContain(oldest.key);
    expect(await owner.send('app', await owner.press('mac', m.ref, { key: oldest.key }))).toMatchObject({ status: 409, body: { error: 'key-used' } });
    expect((await m.answers([receiptOf(oldest.key)])).body.gone).toEqual([{ key: oldest.key, part: 'receipt' }]);
  }, 180_000);
});

describe('a machine that goes', () => {
  it('silent thirty days ends its open presses machine-gone, and the index says it is silent', async () => {
    const m = await machine();
    const press = await owner.press('mac', m.ref);
    await owner.send('app', press);
    const heard = (await hub.storeView(m.ref)).heard!;
    await hub.storeClock(m.ref, SILENCE_MS + 1000);
    expect((await owner.fate('app', m.ref, press.key)).body.fate).toEqual({ key: press.key, state: 'answered', at: iso(heard + SILENCE_MS), end: 'machine-gone' });
    expect((await linesOf(owner, 'app', m, press.key)).body).not.toHaveProperty('lines');
    expect((await index(owner, m)).body).toMatchObject({ silent: true, presses: [{ key: press.key, state: 'answered' }] });
    expect((await m.presses()).body.presses).toEqual([]);
  });

  it('silent thirty days takes no upload, no press bringing a file sent before, and says it is silent once a press ends at once', async () => {
    const m = await machine();
    const mine = bytesOf(8, 100);
    const theirs = bytesOf(9, 100);
    await owner.upload('app', m.ref, mine);
    await other.upload('app', m.ref, theirs);
    const empty = await machine();
    for (const silent of [m, empty]) await hub.storeClock(silent.ref, SILENCE_MS + 1000);
    // A machine that held nothing when it fell silent: a press is ended at once, and the index says why.
    const press = await owner.press('mac', empty.ref);
    expect(await owner.send('app', press)).toMatchObject({ status: 201, body: { fate: { key: press.key, state: 'answered', end: 'machine-gone' } } });
    expect((await index(owner, empty)).body).toMatchObject({ silent: true, presses: [{ key: press.key, state: 'answered' }] });
    // The uploads are forgotten with the silence: a press bringing one is refused as any bringing a file not held.
    for (const bytes of [mine, theirs]) {
      expect(await owner.send('app', await owner.press('mac', m.ref, { bytes: [sha(bytes)] }))).toMatchObject({ status: 409, body: { error: 'unknown-bytes' } });
    }
    // An upload is refused before the bucket is reached: a write set to fail is never made.
    expect(await owner.upload('app', m.ref, bytesOf(10, 100), undefined, { [BUCKET_FAULT_HEADER]: 'put' })).toMatchObject({ status: 409, body: { error: 'not-wanted' } });
  });
});
