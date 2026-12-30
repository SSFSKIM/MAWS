// What a machine says of itself (X12; docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md), over the real gate
// and channel: who is told what, who may have it looked, that a right taken takes what waits to be sent, and that nothing
// of a session shows in it.
import { keyId, signRecord, SIGNING_DOMAINS, type Grant } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MachineSaysFeeds } from '../../src/endpoint/machine-says';
import type { MachineSays, PartSays } from '../../src/shared/machine/says';
import type { MachineParts, MayLook, PartsNow } from '../../src/mawsd/machine-parts';
import { fakeServices } from './fake-services';
import { iso } from './org-fixtures';
import { evs, laneAMember, makeOrg, openRemote, ORG, sleep, sminos, snapshot, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote, type StartOptions } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

const LOOKED = '2026-12-30T10:00:00.000Z';
class Parts implements MachineParts {
  looks = 0;
  gate: Promise<void> | null = null;
  onLook: () => void = () => {};
  facts: PartsNow = { platform: 'linux', maws: { version: '1.24.0', built: '2026-12-29T00:00:00.000Z' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'unknown' }, sminos: { installed: null, running: null, version: null } };
  readonly #listeners = new Set<() => void>();
  now(): PartsNow {
    return this.facts;
  }
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
  set(facts: Partial<PartsNow>): void {
    this.facts = { ...this.facts, ...facts };
    for (const listener of this.#listeners) listener();
  }
  /** Whoever asks after the first finds one running. */
  before: Promise<void> | null = null;
  async check(may: MayLook): Promise<PartsNow> {
    await this.before;
    if ((await may())?.() !== true) return this.facts;
    this.looks += 1;
    this.onLook();
    await this.gate;
    this.set({ claude: { is: 'signed-out', version: '2.1.358', settings: 'standard', looked: LOOKED } });
    return this.facts;
  }
  async sminosHere(): Promise<void> {}
}

async function machine(options: StartOptions = {}): Promise<{ f: Fixture; parts: Parts }> {
  const services = options.services ?? fakeServices();
  const parts = new Parts();
  services.parts = parts;
  return { f: await startEndpoint(org, started, { ...options, services }), parts };
}
let version = 0;
async function grant(f: Fixture, member: string, rights: Grant['rights']): Promise<void> {
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member, rights, version: ++version, issued: iso(Date.now()) };
  const { code } = await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)));
  expect(code).toBe(0);
}
async function ask(r: Remote, name = 'machine.check'): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input: null });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}
const check = async (r: Remote): Promise<MachineSays> => {
  const answer = await ask(r);
  expect(answer.error).toBeUndefined();
  return (answer.output as { says: MachineSays }).says;
};
async function feed(r: Remote, credit = 1024 * 1024): Promise<Msg> {
  await r.channel.send({ t: 'sub', sub: 'm', feed: 'machine', cursor: null, credit });
  return waitFor(r, (m) => m.sub === 'm' && (m.t === 'subbed' || m.t === 'ended'), 'the answer to the feed');
}
const told = (r: Remote): MachineSays[] => evs(r, 'm').map((e) => e.body as MachineSays);
const last = async (r: Remote, count: number): Promise<MachineSays> => {
  await until(() => told(r).length >= count, `statement ${count}`);
  return told(r).at(-1)!;
};
const NOTHING = { chat: false, terminal: false, folder: false, manage: false };

describe('terminal coverage of attention', () => {
  async function listen() {
    const { f, parts } = await machine();
    f.spine.handle('attention.snapshot', () => ({ items: [], silent: [], launches: {} }));
    const r = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.ready-mark', 'rl2.terminal-coverage'] });
    await r.channel.send({ t: 'sub', sub: 'att', feed: 'attention', terminal: true, cursor: null, credit: 1024 * 1024 });
    expect((await snapshot(r, 'att')).body).toMatchObject({ items: [], terminal: true });
    const marks = () => r.inbox.filter((m) => m.sub === 'att' && (m.t === 'ready' || m.t === 'paused')).map((m) => m.t);
    return { f, r, parts, marks };
  }

  it('waits for membership, loses it with sminos and reports again on the same empty feed', async () => {
    const { f, r, parts, marks } = await listen();
    parts.set({ sminos: { installed: true, running: false, version: null } });
    await check(r);
    expect(marks()).toEqual([]);
    const service = await sminos(f);
    await until(() => marks().length > 0, 'the roster is restated');
    service.close();
    await until(() => marks().includes('paused'), 'coverage withdrawn');
    await sminos(f);
    await until(() => marks().length === 3, 'the next roster');
    expect(marks()).toEqual(['ready', 'paused', 'ready']);
  });

  it('requires a fresh disk check for an installation removed since the last connection', async () => {
    const { f, parts, marks, r } = await listen();
    const service = await sminos(f);
    await until(() => marks().includes('ready'), 'the roster is restated');
    parts.set({ sminos: { installed: false, running: false, version: null, looked: LOOKED } });
    service.close();
    await until(() => marks().includes('paused'), 'coverage withdrawn');
    await check(r);
    expect(marks()).toEqual(['ready', 'paused']);
    parts.sminosHere = async () => { parts.facts.sminos = { installed: false, running: false, version: null, looked: new Date().toISOString() }; };
    f.endpoint.says.sminosGiveUp();
    await until(() => marks().length === 3, 'a fresh look finds no installation');
    expect(marks()).toEqual(['ready', 'paused', 'ready']);
  });

  it('can report after the disk check finds no sminos installation at all', async () => {
    const { r, parts, marks } = await listen();
    parts.set({ sminos: { installed: false, running: false, version: null } });
    await check(r);
    expect(marks()).toEqual(['ready']);
  });
});

describe('who is told what', () => {
  it('a member who may only list hears that they can’t work there, and not that anything was withheld', async () => {
    const { f, parts } = await machine();
    const b = await openRemote(f, org.b1, org.B);
    expect(await feed(b)).toMatchObject({ t: 'subbed' });
    expect(await last(b, 1)).toEqual({ mark: expect.anything(), may: NOTHING });
    parts.set({ chats: { is: 'down', why: 'stopped' } });
    expect(await check(b)).toEqual({ mark: expect.anything(), may: NOTHING });
    await sleep(50);
    expect(told(b)).toHaveLength(1);
    expect(parts.looks).toBe(0);
    expect(await ask(b, 'daemon.status')).toMatchObject({ ok: false, error: { code: 'not-offered' } });
  });

  it('an owner hears each part, what each activity needs, and has it looked at in one exchange', async () => {
    const { f, parts } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    await feed(a);
    expect(await last(a, 1)).toMatchObject({ may: { chat: true, terminal: true, folder: true, manage: true }, facts: { platform: 'linux', parts: { maws: { is: 'ok', version: '1.24.0' }, claude: { is: 'unknown' }, sminos: { is: 'unknown' } }, needs: { chat: ['maws', 'chats', 'claude'] } } });
    const said = await check(a);
    expect(said.facts?.parts.claude).toEqual({ is: 'signed-out', version: '2.1.358', settings: 'standard', looked: LOOKED });
    expect(parts.looks).toBe(1);
    const fed = await last(a, 2); // another of the person's windows hears it too
    expect(fed.facts).toEqual(said.facts);
    expect(fed.mark.start).toBe(said.mark.start);
    expect(fed.mark.at).toBeLessThanOrEqual(said.mark.at); // it was cut with the look, before the answer was
  });

  it.each([
    [['spawn'], { chat: true }, 1],
    [['shell'], { terminal: true }, 0],
    [['machine-admin'], { manage: true }, 0],
  ] as const)('%j alone: every part, and a look only for who may start a chat', async (rights, may, looks) => {
    const { f, parts } = await machine();
    await grant(f, org.B, [...rights]);
    const said = await check(await openRemote(f, org.b1, org.B));
    expect(said.may).toEqual({ ...NOTHING, ...may });
    expect(said.facts?.parts.chats).toEqual({ is: 'ok' });
    expect(parts.looks).toBe(looks);
  });

  it('an administrator of the org’s own machine has every right but folders', async () => {
    const { f } = await machine({ owners: 'org' as never });
    expect((await check(await openRemote(f, org.a1, org.A))).may).toEqual({ chat: true, terminal: true, folder: false, manage: true });
  });

  it('read-only, and an org state too old to act on: nothing may be done, that is why, and nothing is started', async () => {
    const { f, parts } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    await feed(a);
    await last(a, 1);
    f.endpoint.policy.set({ read_only: true });
    expect((await last(a, 2)).may).toEqual({ ...NOTHING, folder: true, closed: 'read-only' });
    expect((await check(a)).may.closed).toBe('read-only');
    expect(parts.looks).toBe(0);
    f.endpoint.policy.set({ read_only: false });
    expect((await last(a, 3)).may.closed).toBeUndefined();
  });

  it('nothing of a private session: a manager’s frames are those of a machine without one', async () => {
    const seen = async (busy: boolean): Promise<string> => {
      const { f, parts } = await machine();
      await grant(f, org.B, ['machine-admin']);
      const b = await openRemote(f, org.b1, org.B);
      await feed(b);
      await last(b, 1);
      if (busy) {
        f.records.set({ lane: 'B', session: 'eng-1', owners: [org.A], access: 'private' } as never, 'app-1');
        f.host.emit('session.eventBatch', { appSessionId: 'app-1', events: [{ kind: 'assistant.block.complete', at: iso(Date.now()), isApiErrorMessage: true, error: 'authentication_failed' }] });
        f.host.emit('session.eventBatch', { appSessionId: 'app-1', events: [{ kind: 'turn.ended', at: iso(Date.now()), isError: false, usage: { outputTokens: 5 } }] });
        await sleep(100);
      }
      parts.set({ terminals: { is: 'down', why: 'stopped' } });
      await last(b, 2);
      await sleep(50);
      return JSON.stringify(told(b).map(({ may, facts }) => [may, facts]));
    };
    expect(await seen(true)).toBe(await seen(false));
  });
});

describe('a right that is taken', () => {
  it('takes the statement that waits to be sent', async () => {
    const { f, parts } = await machine();
    await grant(f, org.B, ['shell']);
    const b = await openRemote(f, org.b1, org.B);
    await feed(b, 1); // one statement goes, and the next waits for credit
    await last(b, 1);
    parts.set({ chats: { is: 'down', why: 'stopped' } });
    await sleep(50);
    expect(told(b)).toHaveLength(1);
    await grant(f, org.B, []);
    await b.channel.send({ t: 'credit', sub: 'm', bytes: 1024 * 1024 });
    expect(await last(b, 2)).toEqual({ mark: expect.anything(), may: NOTHING });
    await sleep(50);
    expect(told(b)).toHaveLength(2);
  });

  it('takes the answer of a check that was out', async () => {
    const { f, parts } = await machine();
    await grant(f, org.B, ['spawn']);
    const b = await openRemote(f, org.b1, org.B);
    let open!: () => void;
    parts.gate = new Promise((resolve) => (open = resolve));
    const looking = new Promise<void>((resolve) => (parts.onLook = resolve));
    const answer = check(b);
    await looking;
    await grant(f, org.B, []);
    open();
    expect(await answer).toEqual({ mark: expect.anything(), may: NOTHING });
  });
});

it('a device that left before its look began has none started for it, though its person may have one', async () => {
  const { f, parts } = await machine();
  const a = await openRemote(f, org.a1, org.A);
  let open!: () => void;
  let asked = false;
  parts.before = new Promise((resolve) => (open = resolve));
  const whole = parts.check.bind(parts);
  parts.check = (may) => {
    asked = true;
    return whole(may);
  };
  await a.channel.send({ t: 'call', id: 'gone', name: 'machine.check', input: null });
  await until(() => asked, 'the look asked for');
  a.channel.close('done');
  await until(() => f.endpoint.channels.size === 0, 'the device gone');
  open();
  await sleep(50);
  expect(parts.looks).toBe(0);
});

describe('sminos', () => {
  const part = async (r: Remote, count: number): Promise<PartSays | undefined> => (await last(r, count)).facts?.parts.sminos;

  it.each([
    [false, false, { is: 'missing', looked: LOOKED }],
    [true, false, { is: 'down', why: 'not-running', looked: LOOKED }],
    [true, true, { is: 'unknown' }], // a service starting up gets time to connect
    [null, null, { is: 'unknown' }], // the look couldn't tell
  ] as const)('a first look during startup: installed %s, running %s', async (installed, running, expected) => {
    const { f, parts } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    await feed(a);
    expect(await part(a, 1)).toEqual({ is: 'unknown' });
    parts.onLook = () => { parts.facts.sminos = { installed, running, version: null, looked: LOOKED }; };
    expect((await check(a)).facts?.parts.sminos).toEqual(expected);
    expect(await part(a, 2)).toEqual(expected);
  });

  it('is not known until it had its time to come, and then as the disk and its service show it', async () => {
    const { f, parts } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    await feed(a);
    expect(await part(a, 1)).toEqual({ is: 'unknown' });
    f.endpoint.says.sminosGiveUp();
    await until(() => told(a).length === 2, 'the end of its grace');
    expect(await part(a, 2)).toEqual({ is: 'down', why: 'not-connected' });
    parts.set({ sminos: { installed: false, running: false, version: null, looked: LOOKED } });
    expect(await part(a, 3)).toEqual({ is: 'missing', looked: LOOKED });
    parts.set({ sminos: { installed: true, running: false, version: '2.151.0', looked: LOOKED } });
    expect(await part(a, 4)).toEqual({ is: 'down', why: 'not-running', version: '2.151.0', looked: LOOKED });
    parts.set({ sminos: { installed: true, running: true, version: '2.151.0', looked: LOOKED } });
    expect(await part(a, 5)).toEqual({ is: 'down', why: 'not-connected', version: '2.151.0' });
  });

  it('a connection nobody saw still makes the earlier missing installation old news', async () => {
    const { f, parts } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    parts.set({ sminos: { installed: false, running: false, version: null, looked: LOOKED } });
    expect((await check(a)).facts?.parts.sminos?.is).toBe('missing');
    const s = await sminos(f, [laneAMember()], []);
    s.close();
    await until(() => !f.endpoint.rl10.connected, 'sminos gone');
    await feed(a);
    expect(await part(a, 1)).toEqual({ is: 'unknown' });
  });

  it('names its version and what it can do; gone and back as it was is told to nobody, back with less at once', async () => {
    const { f, parts } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    parts.set({ sminos: { installed: false, running: false, version: null, looked: LOOKED } });
    await check(a);
    let s = await sminos(f, [laneAMember()], ['record', 'locations']);
    await feed(a);
    const before = await part(a, 1);
    expect(before).toEqual({ is: 'ok', version: 'test', can: ['record', 'locations'] });
    s.close();
    await until(() => !f.endpoint.rl10.connected, 'sminos gone');
    expect((await check(a)).facts?.parts.sminos).toEqual(before); // the look still says missing
    s = await sminos(f, [laneAMember()], ['record', 'locations']);
    await sleep(50);
    expect(told(a)).toHaveLength(1);
    s.close();
    await until(() => !f.endpoint.rl10.connected, 'sminos gone');
    await sminos(f, [laneAMember()], []);
    expect(await part(a, 2)).toEqual({ is: 'ok', version: 'test', can: [] });
  });
});

it('says nothing while nothing changes, though its parts tell it again and again', async () => {
  const { f, parts } = await machine();
  const a = await openRemote(f, org.a1, org.A);
  await feed(a);
  await last(a, 1);
  for (let i = 0; i < 20; i += 1) parts.set({});
  f.records.set({ lane: 'B', session: 'eng-9', owners: [org.A] }, 'app-9');
  await sleep(100);
  expect(told(a)).toHaveLength(1);
});

it('the org’s state growing too old to act on is told when it does, by one timer that runs only while someone listens', async () => {
  vi.useFakeTimers();
  try {
    const until = Date.now() + 60_000;
    const says = new MachineSaysFeeds({
      parts: () => null, rights: async () => ({ rights: ['spawn'], owner: false }), stamp: () => [], sminos: () => ({ version: null, can: [] }), chatsClosed: () => false,
      closed: () => (Date.now() > until ? 'org-old' : null), turnsAt: () => until, now: () => Date.now(), log: () => {},
    });
    const heard: MachineSays[] = [];
    const sub = { channel: { member: 'm' }, ended: false, subbed: () => {}, hold: () => {}, unhold: () => {}, ev: (_at: unknown, body: MachineSays) => void heard.push(body) } as never;
    expect(vi.getTimerCount()).toBe(0);
    says.open(sub);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(heard.map(({ may }) => may.closed)).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(heard.map(({ may }) => [may.chat, may.closed])).toEqual([[true, undefined], [false, 'org-old']]);
    says.close(sub);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('a session’s record that changed holds nothing and is cut for nobody; a head or a grant that moved is', async () => {
  let ground: unknown = {};
  let cuts = 0;
  let holds = 0;
  const says = new MachineSaysFeeds({
    parts: () => null, rights: async () => ((cuts += 1), { rights: ['machine-admin'], owner: false }), stamp: () => [ground], sminos: () => ({ version: null, can: [] }), chatsClosed: () => false,
    closed: () => null, turnsAt: () => null, now: () => 1_000, log: () => {},
  });
  const heard: MachineSays[] = [];
  says.open({ channel: { member: 'm' }, ended: false, subbed: () => {}, hold: () => (holds += 1), unhold: () => {}, ev: (_at: unknown, body: MachineSays) => void heard.push(body) } as never);
  await sleep(5);
  const before = [cuts, holds];
  for (let i = 0; i < 50; i += 1) says.recordOrHeadMoved();
  await sleep(5);
  expect([cuts, holds]).toEqual(before);
  ground = {};
  says.recordOrHeadMoved();
  await sleep(5);
  expect([cuts, holds]).toEqual([before[0]! + 1, before[1]! + 1]);
  expect(heard.map(({ mark }) => mark.at), 'its mark tells when, and never how often').toEqual([1_000]);
});

it('each statement is later than the one before it, with the clock standing still and stepped back; a large step begins anew', async () => {
  let now = 5_000_000;
  const says = new MachineSaysFeeds({
    parts: () => null, rights: async () => ({ rights: ['shell'], owner: false }), stamp: () => [], sminos: () => ({ version: null, can: [] }), chatsClosed: () => false,
    closed: () => null, turnsAt: () => null, now: () => now, log: () => {},
  });
  const mark = async () => {
    const answer = await (await says.check({ member: 'm', closed: false }))();
    return (answer as { output: { says: MachineSays } }).output.says.mark;
  };
  const marks = [await mark(), await mark()];
  now -= 400;
  marks.push(await mark());
  now += 60_000;
  marks.push(await mark());
  expect(marks.map(({ at }) => at)).toEqual([...marks.map(({ at }) => at)].sort((a, b) => a - b));
  expect(new Set(marks.map(({ at }) => at)).size).toBe(4);
  expect([new Set(marks.map(({ start }) => start)).size, marks[3]!.at]).toEqual([1, now]);
  now -= 3_600_000;
  const anew = await mark();
  expect(anew.at).toBe(now);
  expect(anew.start).not.toBe(marks[0]!.start);
});

it('a closed ledger of the engine host is known from its name’s own question, and not first from a session’s act', async () => {
  const { f } = await machine();
  const whole = f.host.dispatch.bind(f.host);
  f.host.dispatch = async (owner, name, ...rest) => (name === 'host.opQuery' ? { t: 'res', id: '0', ok: true, value: { state: 'not-received', ledgerName: 'LedgerName0000000000', ledger: 'full' } } : whole(owner, name, ...rest));
  const a = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.ledger-names'] });
  await feed(a);
  await until(() => told(a).at(-1)?.facts?.parts.chats?.why === 'record', 'the closed ledger told');
});
