// What a press on another machine's page would stop, and the press (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md),
// over the real gate and channel: who is answered, what is cut for them without a trace, the word that binds a press to
// what was shown, and what refuses one.
import { keyId, signRecord, SIGNING_DOMAINS, type Action, type ByteDuplex, type Grant } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LedgerNames } from '../../src/endpoint/ledger-names';
import type { Renewed } from '../../src/shared/host/host-supervisor';
import type { RestartArgs, RestartPart, Stops, StopsInput } from '../../src/shared/machine/restart';
import { MACHINE_CUSTOMIZE_ACT } from '../../src/shared/customized/act';
import { StopsSchema } from '../../src/shared/machine/restart';
import type { MachineParts, PartsNow } from '../../src/mawsd/machine-parts';
import type { HeldTerminal, MachineRenew, PartStands } from '../../src/mawsd/machine-renew';
import { dialDirect } from './carriers';
import { fakeServices } from './fake-services';
import { iso } from './org-fixtures';
import { act, done, laneAMember, makeOrg, openRemote, ORG, sleep, sminos, startEndpoint, stopAll, until, waitFor, type Fixture, type Msg, type Org, type Remote, type StartOptions } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

const WELL: PartStands = { is: 'runs', id: '10@T', otherBuild: false, handsOver: true };
const OLDER: PartStands = { is: 'runs', id: '9@T', otherBuild: true, handsOver: false };
const STOPPED: PartStands = { is: 'stopped', id: 'stop-4' };
const shell = (ptyId: string, held: Partial<HeldTerminal> = {}): HeldTerminal => ({ ptyId, appSessionId: null, chat: null, cwd: `/work/${ptyId}`, ...held });

/** `mawsd`'s half: what it was asked, and how each part stands. */
class Renew implements MachineRenew {
  chatsStand: PartStands = WELL;
  terminalsStand: PartStands = WELL;
  held: HeldTerminal[] | null = [];
  open: string[] = [];
  full: 'no-room' | 'no-write' | null = null;
  under: RestartPart | null = null;
  answers: Renewed = 'taken';
  readonly asked: string[] = [];
  readonly ended: string[] = []; // the process each press named
  listed: () => void | Promise<void> = () => {};
  stands(part: RestartPart): PartStands {
    return part === 'chats' ? this.chatsStand : this.terminalsStand;
  }
  renewing(part: RestartPart): boolean {
    return this.under === part;
  }
  room() {
    this.asked.push('room');
    return this.full;
  }
  pages(): string[] {
    return this.open;
  }
  async terminals() {
    this.asked.push('list');
    await this.listed();
    return this.terminalsStand.is === 'runs' ? this.held : this.terminalsStand.is === 'rests' || this.terminalsStand.is === 'stopped' ? [] : null;
  }
  async chats(): Promise<Renewed> {
    this.asked.push('chats');
    return this.answers;
  }
  async endTerminals(id: string, still: (held: HeldTerminal[]) => Promise<() => boolean>): Promise<Renewed> {
    if (this.terminalsStand.is === 'runs' && !(await still(this.held ?? []))()) return 'changed';
    this.asked.push('terminals');
    this.ended.push(id);
    return this.answers;
  }
}
const FACTS: PartsNow = { platform: 'linux', maws: { version: '1.24.0', built: '2026-12-29T00:00:00.000Z' }, chats: { is: 'ok' }, terminals: { is: 'ok' }, claude: { is: 'ok' }, sminos: { installed: null, running: null, version: null } };
const parts: MachineParts = { now: () => FACTS, onChange: () => () => {}, check: async () => FACTS, sminosHere: async () => {} };

async function machine(options: StartOptions = {}): Promise<{ f: Fixture; renew: Renew }> {
  const services = options.services ?? fakeServices();
  const renew = new Renew();
  services.renew = renew;
  services.parts = parts;
  return { f: await startEndpoint(org, started, { sheetBindings: { ready: () => true, of: () => null }, ...options, services }), renew };
}
let version = 0;
async function grant(f: Fixture, member: string, rights: Grant['rights']): Promise<void> {
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member, rights, version: ++version, issued: iso(Date.now()) };
  const { code } = await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)));
  expect(code).toBe(0);
}
/** Lane B sessions sminos holds, by their app session, each with who may see it. */
async function sessions(f: Fixture, members: Record<string, object>, extra: Array<Record<string, unknown>> = []): Promise<void> {
  const frames = Object.entries(members).map(([app, access]) => {
    f.host.add(app);
    f.records.set({ lane: 'B', session: `eng-${app}`, owners: [org.A], ...access } as never, app);
    return laneAMember({ session: `eng-${app}`, alias: app, lane: 'B', owners: [org.A], ...access });
  });
  await sminos(f, [...frames, ...extra]);
  await until(() => Object.keys(members).every((app) => f.endpoint.rl10.members.appSessionId(`eng-${app}`) === app), 'the sessions joined');
}
const PRIVATE = { access: 'private' };
const SEEN = { access: 'org-view' };

async function call(r: Remote, name: string, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}
async function stops(r: Remote, of: StopsInput['of'], chats?: string[]): Promise<Stops> {
  const answer = await call(r, 'machine.stops', { of, ...(chats && { chats }) });
  expect(answer.error).toBeUndefined();
  return StopsSchema.strict().parse(answer.output);
}
async function press(f: Fixture, r: Remote, args: RestartArgs, stepUp = true): Promise<unknown> {
  const plain = r.device.action({ machine: f.ref, action: 'machine.restart', args: args as unknown as Action['args'] });
  const action = stepUp ? await r.device.stepUp(plain) : plain;
  const from = r.inbox.length;
  const ack = await act(r, action);
  if (ack !== 'ok') return ack;
  const outcome = (await done(r, action, from)) as { state: string; result?: unknown; error?: { code: string } };
  return outcome.state === 'done' ? outcome.result : outcome.error?.code;
}
async function comes(check: () => Promise<boolean>, what: string): Promise<void> {
  for (const by = Date.now() + 3_000; !(await check()); await sleep(20)) if (Date.now() > by) throw new Error(`timed out waiting for ${what}`);
}
const NOTHING: Stops = { can: 'nothing', stops: [], goesOn: [], known: { stops: true, goesOn: true } };
const TAKEN = { taken: true };

it('another owner’s setup list holds off update and restart, including a restart already shown, until it ends', async () => {
  const { f, renew } = await machine({ owners: [org.A, org.B] });
  renew.chatsStand = STOPPED;
  const a = await openRemote(f, org.a1, org.A);
  const b = await openRemote(f, org.b1, org.B);
  const { start } = await stops(a, 'chats');
  const { dispatch } = f.services;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let began!: () => void;
  const working = new Promise<void>((resolve) => { began = resolve; });
  f.services.dispatch = async (owner, name, input, ...rest) => {
    if (name !== 'customization.apply') return dispatch(owner, name, input, ...rest);
    began();
    await held;
    return { t: 'res', id: '0', ok: true, value: { is: 'done' } };
  };
  const args = { key: 'c'.repeat(64), folder: '/home/me/.claude', items: [{ do: 'plugin-off', id: 'other@market', was: 'd'.repeat(22) }] };
  const action = await b.device.stepUp(b.device.action({ machine: f.ref, action: MACHINE_CUSTOMIZE_ACT, args }));
  const from = b.inbox.length;
  expect(await act(b, action)).toBe('ok');
  await working;
  try {
    for (const of of ['update', 'chats']) expect.soft(await call(a, 'machine.stops', { of })).toMatchObject({ ok: false, error: { code: 'setup-running' } });
    expect(await press(f, a, { part: 'chats', start: start! })).toBe('setup-running');
    expect(renew.asked).not.toContain('chats');
  } finally {
    release();
    await done(b, action, from);
  }
  expect((await stops(a, 'update')).can).toBe('yes');
  expect(await press(f, a, { part: 'chats', start: start! })).toEqual(TAKEN);
});

describe('who is answered', () => {
  it('nobody but who may manage: the rest learn nothing, and nothing is looked at for them', async () => {
    const { f, renew } = await machine();
    renew.chatsStand = STOPPED;
    renew.terminalsStand = OLDER;
    await grant(f, org.B, ['spawn', 'shell']);
    const b = await openRemote(f, org.b1, org.B);
    for (const of of ['chats', 'terminals', 'update'] as const) expect(await call(b, 'machine.stops', { of })).toMatchObject({ ok: false, error: { code: 'grade' } });
    expect(await press(f, b, { part: 'chats', start: 'x' })).toBe('grade');
    expect(await call(b, 'machine.check', null)).toMatchObject({ ok: true });
    expect(await call(await openRemote(f, org.c1, org.C), 'machine.stops', { of: 'chats' }), 'a phone’s class').toMatchObject({ ok: false, error: { code: 'class' } });
    expect(renew.asked).toEqual([]);
    expect(await call(await openRemote(f, org.a1, org.A), 'machine.stops', { of: 'everything' })).toMatchObject({ ok: false, error: { code: 'malformed' } });
  });

  it('someone else’s right that moves meanwhile takes nothing from the answer', async () => {
    const { f, renew } = await machine();
    renew.chatsStand = STOPPED;
    let moved = false;
    renew.listed = async () => (moved ? undefined : ((moved = true), grant(f, org.B, ['spawn'])));
    expect(await stops(await openRemote(f, org.a1, org.A), 'chats')).toMatchObject({ can: 'yes' });
    expect(renew.asked.filter((what) => what === 'list')).toHaveLength(2);
  });

  it('a right that goes while the answer is made takes it', async () => {
    const { f, renew } = await machine();
    await grant(f, org.B, ['machine-admin', 'shell']);
    renew.terminalsStand = OLDER;
    renew.listed = () => grant(f, org.B, ['shell']);
    const b = await openRemote(f, org.b1, org.B);
    expect(await call(b, 'machine.stops', { of: 'terminals' })).toMatchObject({ ok: false, error: { code: 'grade' } });
  });

  it.each(['private', 'right'] as const)('an answer waiting for its turn on the channel loses its standing: %s', async (change) => {
    const { f, renew } = await machine();
    await sessions(f, { project: SEEN });
    await grant(f, org.B, ['machine-admin', 'shell']);
    renew.held = Array.from({ length: 1000 }, (_, i) => shell(String(i), { appSessionId: 'project', cwd: '/private/' + 'x'.repeat(200) }));
    const pending: (() => void)[] = [];
    let hold = false;
    const dial = async (): Promise<ByteDuplex> => {
      const io = await dialDirect(`ws://127.0.0.1:${f.port()}`);
      return {
        send: (bytes) => io.send(bytes), close: (reason) => io.close(reason), onClose: (gone) => io.onClose?.(gone),
        onBytes: (read) => io.onBytes((bytes) => (hold ? pending.push(() => read(bytes)) : read(bytes))),
      };
    };
    const b = await openRemote(f, org.b1, org.B, { capabilities: ['rl2.paced'], dial });
    hold = true;
    const first = call(b, 'machine.stops', { of: 'update' });
    await until(() => pending.length >= 2 && renew.asked.includes('list'), 'the first answer fills the window');
    const next = call(b, 'machine.stops', { of: 'update' });
    await until(() => renew.asked.filter((ask) => ask === 'list').length === 2, 'the second list');
    await sleep(50); // handed to the channel, behind the first
    if (change === 'right') await grant(f, org.B, ['shell']);
    else f.records.set({ lane: 'B', session: 'eng-project', owners: [org.A], access: 'private' }, 'project');
    hold = false;
    for (const read of pending) read();
    expect((await first).ok).toBe(true);
    expect((await next).ok).toBe(false);
  });

  it('where nothing may be changed the reason is every other act’s', async () => {
    const { f, renew } = await machine();
    renew.chatsStand = STOPPED;
    const a = await openRemote(f, org.a1, org.A);
    f.endpoint.policy.set({ read_only: true });
    expect(await call(a, 'machine.stops', { of: 'chats' })).toMatchObject({ ok: false, error: { code: 'read-only' } });
    expect(await press(f, a, { part: 'chats', start: 'x' })).toBe('read-only');
  });

  it('a press takes the device’s step-up', async () => {
    const { f, renew } = await machine();
    renew.chatsStand = STOPPED;
    const a = await openRemote(f, org.a1, org.A);
    const { start } = await stops(a, 'chats');
    expect(await press(f, a, { part: 'chats', start: start! }, false)).toBe('step-up');
    expect(await press(f, a, { part: 'chats', start: start! })).toEqual(TAKEN);
  });
});

describe('what stops and what goes on', () => {
  it('chats and terminals by what the asker may see of each; an ended one, and one nobody can place, is not told', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN, 'app-listed': { access: 'listed' }, 'app-private': PRIVATE });
    await grant(f, org.B, ['machine-admin', 'shell']);
    renew.chatsStand = STOPPED;
    renew.held = [shell('p3', { appSessionId: 'app-private' }), shell('p2', { appSessionId: 'app-listed' }), shell('p1', { appSessionId: 'app-seen' }), shell('p4', { appSessionId: 'app-nowhere' }), shell('p5', { chat: 'mine' }), shell('p6', { chat: 'theirs' })];
    const b = await openRemote(f, org.b1, org.B);
    const answer = await stops(b, 'chats', ['mine']);
    expect(answer, 'and nothing of a quiet moment: it is started at once').toEqual({
      can: 'yes',
      start: expect.any(String),
      stops: [],
      goesOn: [
        { kind: 'session', session: 'app-listed' },
        { kind: 'session', session: 'app-seen' },
        { kind: 'terminal', ptyId: 'p1', session: 'app-seen', cwd: '/work/p1' },
        { kind: 'terminal', ptyId: 'p5', chat: 'mine', cwd: '/work/p5' },
      ],
      known: { stops: true, goesOn: true },
    });
  });

  it('a terminal of a terminal session is told under the id the session is listed by', async () => {
    const { f, renew } = await machine({ sheetBindings: { ready: () => true, of: (session) => (session === 'la-1' ? { appSessionId: 'pane-1' } : null), conversationOf: () => 'la-1' } as StartOptions['sheetBindings'] });
    await sminos(f);
    renew.terminalsStand = OLDER;
    renew.held = [shell('p1', { appSessionId: 'pane-1' })];
    expect((await stops(await openRemote(f, org.a1, org.A), 'terminals')).stops).toEqual([{ kind: 'terminal', ptyId: 'p1', session: 'la-1', cwd: '/work/p1' }]);
  });

  it('while the index that places those isn’t loaded, who sees a terminal session is told that the list may lack some', async () => {
    let ready = false;
    const { f, renew } = await machine({ sheetBindings: { ready: () => ready, of: () => null } });
    await sessions(f, { 'app-seen': SEEN });
    renew.terminalsStand = OLDER;
    renew.held = [shell('p1', { appSessionId: 'app-seen' })];
    const a = await openRemote(f, org.a1, org.A);
    expect((await stops(a, 'terminals')).known).toEqual({ stops: true, goesOn: true });
    await sminos(f);
    await until(() => f.endpoint.rl10.members.get('la-1') !== null, 'the terminal session');
    expect((await stops(a, 'terminals')).known.stops).toBe(false);
    ready = true;
    expect((await stops(a, 'terminals')).known.stops).toBe(true);
  });

  // A `/clear` leaves the older record joined to the app beside its successor's until sminos lets it go
  describe('of an app that two records are joined to', () => {
    const APP = 'app-s';
    const two = async (recorded: string | null) => {
      const { f, renew } = await machine({ sheetBindings: { ready: () => true, of: () => null, conversationOf: (app: string) => (app === APP ? recorded : null) } });
      await sessions(f, { [APP]: SEEN });
      f.host.add(APP, 'eng-2');
      f.records.set({ lane: 'B', session: 'eng-2', owners: [org.C], ...PRIVATE } as never, APP);
      await sminos(f, [laneAMember({ session: `eng-${APP}`, alias: APP, lane: 'B', owners: [org.A], ...SEEN }), laneAMember({ session: 'eng-2', alias: 'two', lane: 'B', owners: [org.C], ...PRIVATE })]);
      await until(() => f.endpoint.rl10.members.appSessionId('eng-2') === APP && f.endpoint.rl10.members.appSessionId(`eng-${APP}`) === APP, 'both joined');
      await grant(f, org.B, ['machine-admin', 'shell']);
      renew.terminalsStand = OLDER;
      renew.held = [shell('p1', { appSessionId: APP })];
      renew.open = [APP];
      const b = await openRemote(f, org.b1, org.B);
      return [(await stops(b, 'terminals')).stops.length, (await stops(b, 'update')).stops.length];
    };

    it.each([
      ['the private one that runs now', 'eng-2', 0],
      ['the one the asker may view', `eng-${APP}`, 1],
      ['one sminos hasn’t said yet', 'eng-3', 0],
      ['none, so that two can’t be told apart', null, 0],
    ] as const)('what runs under it is told by its current one: the index names %s', async (_, recorded, told) => {
      expect(await two(recorded)).toEqual([told, told]);
    });
  });

  it('a terminal session’s older record says nothing of what runs under the one it went on as', async () => {
    const { f, renew } = await machine({ sheetBindings: { ready: () => true, of: (session) => (session === 'la-1' ? { appSessionId: 'pane-1', engineSessionId: 'la-2' } : null), conversationOf: () => 'la-2' } });
    await sminos(f);
    renew.terminalsStand = OLDER;
    renew.held = [shell('p1', { appSessionId: 'pane-1' })];
    expect((await stops(await openRemote(f, org.a1, org.A), 'terminals')).stops).toEqual([]);
  });

  it('without the right to terminals none is told, with no folder of one, and that isn’t called an empty list', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN });
    await grant(f, org.B, ['machine-admin']);
    const b = await openRemote(f, org.b1, org.B);
    renew.held = [shell('p1', { appSessionId: 'app-seen' })];
    renew.chatsStand = STOPPED;
    expect(await stops(b, 'chats')).toMatchObject({ goesOn: [{ kind: 'session' }], known: { stops: true, goesOn: false } });
    renew.terminalsStand = OLDER;
    expect(await stops(b, 'terminals')).toEqual({ ...NOTHING, known: { stops: false, goesOn: true } });
    renew.terminalsStand = WELL;
    expect(await stops(b, 'terminals')).toEqual({ ...NOTHING, known: { stops: false, goesOn: true } });
    expect(renew.asked.filter((what) => what === 'list')).toEqual([]);
  });

  it('an update ends the pages open in the machine’s own browser, of sessions the asker may view, and has no word', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN, 'app-listed': { access: 'listed' }, 'app-private': PRIVATE });
    await grant(f, org.B, ['machine-admin', 'shell']);
    renew.open = ['app-private', 'app-listed', 'app-seen'];
    renew.held = [shell('p1', { appSessionId: 'app-seen' })];
    expect(await stops(await openRemote(f, org.b1, org.B), 'update')).toEqual({
      can: 'yes',
      stops: [{ kind: 'page', session: 'app-seen' }],
      goesOn: [{ kind: 'session', session: 'app-listed' }, { kind: 'session', session: 'app-seen' }, { kind: 'terminal', ptyId: 'p1', session: 'app-seen', cwd: '/work/p1' }],
      known: { stops: true, goesOn: true },
    });
  });

  it('what couldn’t be found out is told as that: sminos that never spoke, a list that didn’t come, a service that refuses this build', async () => {
    const { f, renew } = await machine();
    const a = await openRemote(f, org.a1, org.A);
    renew.chatsStand = STOPPED;
    expect((await stops(a, 'chats')).known).toEqual({ stops: true, goesOn: false });
    expect((await stops(a, 'update')).known).toEqual({ stops: false, goesOn: false });
    await sminos(f);
    expect((await stops(a, 'chats')).known).toEqual({ stops: true, goesOn: true });
    renew.held = null;
    expect((await stops(a, 'chats')).known).toEqual({ stops: true, goesOn: false });
    expect(await stops(a, 'terminals')).toEqual({ ...NOTHING, known: { stops: false, goesOn: true } }); // an older one, for all that is known
    renew.terminalsStand = { is: 'refuses', id: '41@at' };
    expect(await stops(a, 'terminals')).toMatchObject({ can: 'yes', start: expect.any(String), stops: [], known: { stops: false } });
    renew.terminalsStand = STOPPED; // its shells ended with it, so nothing stops
    expect(await stops(a, 'terminals')).toMatchObject({ can: 'yes', stops: [], known: { stops: true } });
  });
});

describe('two machines beside each other, one with a private session, a terminal and a page in it', () => {
  it.each([
    ['a manager', ['machine-admin']],
    ['a manager with the right to terminals', ['machine-admin', 'shell']],
  ] as const)('answer %s byte for byte the same, whatever stands with the parts', async (_, rights) => {
    const said: string[][] = [];
    for (const busy of [false, true]) {
      const { f, renew } = await machine();
      await sessions(f, busy ? { 'app-seen': SEEN, 'app-private': PRIVATE } : { 'app-seen': SEEN }, busy ? [laneAMember({ session: 'la-private', owners: [org.A], access: 'private' })] : []);
      await grant(f, org.B, [...rights]);
      const b = await openRemote(f, org.b1, org.B);
      const seen = shell('p1', { appSessionId: 'app-seen' });
      const hidden = busy ? [shell('p0', { appSessionId: 'app-private' }), shell('p2', { chat: 'theirs' }), shell('p3', { appSessionId: 'app-new' })] : [];
      renew.open = busy ? ['app-private'] : [];
      const lines: string[] = [];
      const well: PartStands = busy ? WELL : { is: 'rests' }; // it runs for them alone
      const states: Array<[PartStands, PartStands, HeldTerminal[]]> = [
        [well, well, []],
        [STOPPED, STOPPED, []],
        [well, { is: 'refuses', id: '41@at' }, []],
        [well, { is: 'held' }, []],
        [well, busy ? OLDER : well, []],
        [well, OLDER, [seen]],
      ];
      for (const [chats, terminals, held] of states) {
        [renew.chatsStand, renew.terminalsStand, renew.held] = [chats, terminals, [...hidden, ...held]];
        for (const of of ['chats', 'terminals', 'update'] as const) {
          const { start, ...answer } = await stops(b, of, ['mine']);
          lines.push(JSON.stringify([of, answer, start !== undefined]));
          if (of === 'update') continue;
          lines.push(JSON.stringify(await press(f, b, { part: of, start: start ?? 'none' })));
        }
        const { output } = await call(b, 'machine.check', null);
        lines.push(JSON.stringify({ ...(output as object), says: null }));
      }
      said.push(lines);
    }
    expect(said[1]).toEqual(said[0]);
    expect(said[0].some((line) => line.includes('"p1"'))).toBe((rights as readonly string[]).includes('shell'));
  });
});

describe('the word for what was shown', () => {
  it('is the same while the same stands, and another for another process, another fault or another terminal the asker sees; a hidden one makes none', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN, 'app-private': PRIVATE });
    await grant(f, org.B, ['machine-admin', 'shell']);
    const b = await openRemote(f, org.b1, org.B);
    renew.terminalsStand = OLDER;
    const [one, two, hidden] = [shell('p1', { appSessionId: 'app-seen' }), shell('p2', { appSessionId: 'app-seen' }), shell('p3', { appSessionId: 'app-private' })];
    const word = async (held: HeldTerminal[]) => ((renew.held = held), (await stops(b, 'terminals')).start);
    const first = await word([one]);
    expect(first).toEqual(expect.any(String));
    expect(await word([hidden, one])).toBe(first);
    expect(await word([one, two])).not.toBe(first);
    expect(await word([two])).not.toBe(first); // one closed and another opened: as many as before
    renew.terminalsStand = { ...OLDER, id: '11@T' } as PartStands;
    expect(await word([one])).not.toBe(first);
    expect(await stops(b, 'terminals')).not.toHaveProperty('id');

    renew.chatsStand = STOPPED;
    const stop = (await stops(b, 'chats')).start;
    expect((await stops(b, 'chats')).start).toBe(stop);
    renew.chatsStand = { is: 'stopped', id: 'stop-7' };
    expect((await stops(b, 'chats')).start).not.toBe(stop);
  });

  it('is given for nothing that isn’t there to press', async () => {
    const { f, renew } = await machine();
    await sminos(f);
    const a = await openRemote(f, org.a1, org.A);
    for (const stands of [WELL, { is: 'rests' }, { is: 'held' }, { is: 'moves' }] as PartStands[]) {
      [renew.chatsStand, renew.terminalsStand] = [stands, stands];
      expect(await stops(a, 'chats'), stands.is).toEqual(NOTHING);
      expect(await stops(a, 'terminals'), stands.is).toEqual({ ...NOTHING, known: { stops: stands.is === 'runs' || stands.is === 'rests', goesOn: true } });
    }
    renew.chatsStand = { is: 'refuses', id: '1@2' }; // another build's engine host is never ended from here
    expect(await stops(a, 'chats')).toEqual(NOTHING);
    renew.terminalsStand = OLDER;
    renew.held = [shell('p1', { appSessionId: 'app-nowhere' })];
    expect(await stops(a, 'terminals')).toEqual(NOTHING);
  });
});

describe('the press', () => {
  const chats = async (options: { stands?: PartStands } = {}) => {
    const { f, renew } = await machine();
    renew.chatsStand = options.stands ?? STOPPED;
    const a = await openRemote(f, org.a1, org.A);
    return { f, renew, a, start: (await stops(a, 'chats')).start! };
  };

  it('starts a part that stopped, once: what was shown is not there a second time', async () => {
    const { f, renew, a, start } = await chats();
    expect(await press(f, a, { part: 'chats', start: 'another' })).toBe('changed');
    expect(await press(f, a, { part: 'chats', start })).toEqual(TAKEN);
    renew.chatsStand = WELL;
    expect(await press(f, a, { part: 'chats', start })).toBe('changed');
    renew.chatsStand = { is: 'stopped', id: 'stop-9' };
    expect(await press(f, a, { part: 'chats', start })).toBe('changed');
    expect(renew.asked.filter((what) => what === 'chats')).toHaveLength(1);
  });

  it('is refused while one is out on that part, and only on that one', async () => {
    const { f, renew, a, start } = await chats();
    renew.under = 'chats';
    expect(await press(f, a, { part: 'chats', start })).toBe('busy');
    renew.terminalsStand = { is: 'refuses', id: '41@at' };
    expect(await press(f, a, { part: 'terminals', start: (await stops(a, 'terminals')).start! })).toEqual(TAKEN);
    expect(renew.ended).toEqual(['41@at']); // the one that was seen, and no other in its place
    renew.under = null;
    renew.answers = 'busy';
    expect(await press(f, a, { part: 'chats', start })).toBe('busy');
  });

  it('says that a press is out while it hasn’t happened, and no more once it was given up; of a part with no fault it says nothing', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN, 'app-private': PRIVATE });
    await grant(f, org.B, ['machine-admin', 'shell']);
    const b = await openRemote(f, org.b1, org.B);
    renew.chatsStand = STOPPED;
    expect(await stops(b, 'chats')).not.toHaveProperty('asked');
    renew.under = 'chats';
    expect(await stops(b, 'chats')).toMatchObject({ can: 'yes', asked: true });
    renew.full = 'no-room';
    expect(await stops(b, 'chats')).toMatchObject({ can: 'no-room', asked: true });
    renew.under = null;
    expect(await stops(b, 'chats')).not.toHaveProperty('asked');
    renew.under = 'chats';
    renew.chatsStand = WELL;
    expect(await stops(b, 'chats')).toEqual(NOTHING);
    renew.under = 'terminals';
    renew.terminalsStand = OLDER;
    renew.held = [shell('p1', { appSessionId: 'app-private' })];
    expect(await stops(b, 'terminals')).toEqual(NOTHING);
    renew.held = [shell('p2', { appSessionId: 'app-seen' })];
    expect(await stops(b, 'terminals')).toMatchObject({ can: 'yes', asked: true });
    expect(await stops(b, 'update')).not.toHaveProperty('asked');
  });

  it.each(['no-room', 'no-write'] as const)('without room nothing is started: %s, looked at again as the press comes', async (why) => {
    const { f, renew, a, start } = await chats();
    renew.full = why;
    expect(await press(f, a, { part: 'chats', start })).toBe(why);
    const said = await stops(a, 'chats');
    expect(said).toMatchObject({ can: why });
    expect(said.start).toBeUndefined();
    expect(renew.asked).not.toContain('chats');
  });

  it('ends an older service with the terminals that were shown; one more that the asker sees refuses it, a hidden one doesn’t', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN, 'app-private': PRIVATE });
    await grant(f, org.B, ['machine-admin', 'shell']);
    const b = await openRemote(f, org.b1, org.B);
    renew.terminalsStand = OLDER;
    renew.held = [shell('p1', { appSessionId: 'app-seen' }), shell('p2', { chat: 'mine' })];
    const chats = ['mine'];
    const { start, stops: shown } = await stops(b, 'terminals', chats);
    expect(shown).toHaveLength(2);
    expect(await press(f, b, { part: 'terminals', start: start! }), 'the chat’s was shown, and isn’t named').toBe('changed');
    renew.held = [...renew.held, shell('p3', { appSessionId: 'app-seen' })];
    expect(await press(f, b, { part: 'terminals', start: start!, chats })).toBe('changed');
    renew.held = [...renew.held.slice(0, 2), shell('p4', { appSessionId: 'app-private' })];
    expect(await press(f, b, { part: 'terminals', start: start!, chats })).toEqual(TAKEN);
    expect(renew.asked.filter((what) => what === 'terminals')).toHaveLength(1);
  });

  it('holds nobody up for a word nobody was given: compared before a terminal service is asked to stand still', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN, 'app-private': PRIVATE });
    await grant(f, org.B, ['machine-admin', 'shell']);
    const b = await openRemote(f, org.b1, org.B);
    renew.terminalsStand = OLDER;
    renew.held = [shell('p1', { appSessionId: 'app-seen' })];
    const { start } = await stops(b, 'terminals');
    let still = 0;
    const whole = renew.endTerminals.bind(renew);
    renew.endTerminals = (id, agrees) => ((still += 1), whole(id, agrees));
    expect(await press(f, b, { part: 'terminals', start: 'made up' })).toBe('changed');
    const [shown, hidden] = [renew.held, [shell('p2', { appSessionId: 'app-private' })]];
    renew.held = hidden;
    expect(await press(f, b, { part: 'terminals', start: start! })).toBe('changed');
    renew.held = null;
    expect(await press(f, b, { part: 'terminals', start: start! })).toBe('changed');
    renew.held = shown;
    renew.asked.length = 0;
    await grant(f, org.B, ['machine-admin']);
    expect(await press(f, b, { part: 'terminals', start: start! })).toBe('changed');
    expect(renew.asked, 'without the right to terminals none is asked for').toEqual([]);
    expect(still).toBe(0);

    // nor does one that is being compared refuse another's press
    await grant(f, org.B, ['machine-admin', 'shell']);
    let go!: () => void;
    const out = new Promise<void>((resolve) => (go = resolve));
    renew.listed = () => ((renew.listed = () => {}), out);
    const made = press(f, b, { part: 'terminals', start: 'made up' });
    await until(() => renew.asked.includes('list'), 'the comparison');
    const a = await openRemote(f, org.a1, org.A);
    expect(await press(f, a, { part: 'terminals', start: (await stops(a, 'terminals')).start! })).toEqual(TAKEN);
    go();
    expect(await made).toBe('changed');
    expect(still).toBe(1);
  });

  it('a right that goes between the question and the exit starts nothing', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN });
    await grant(f, org.B, ['machine-admin', 'shell']);
    const b = await openRemote(f, org.b1, org.B);
    renew.terminalsStand = OLDER;
    renew.held = [shell('p1', { appSessionId: 'app-seen' })];
    const { start } = await stops(b, 'terminals');
    const whole = renew.endTerminals.bind(renew);
    renew.endTerminals = (id, still) =>
      whole(id, async (held) => {
        const agrees = await still(held);
        await grant(f, org.B, ['shell']); // after all it reads, and before the step of the exit
        return agrees;
      });
    expect(await press(f, b, { part: 'terminals', start: start! })).toBe('changed');
    expect(renew.asked).not.toContain('terminals');
    expect(await press(f, b, { part: 'terminals', start: start! })).toBe('grade');
  });
});

describe('chats’ part that can’t write', () => {
  const closedLedger = (f: Fixture) => {
    const state = { closed: true as boolean | null }; // null: it doesn't answer
    const whole = f.host.dispatch.bind(f.host);
    f.host.dispatch = async (owner, name, ...rest) => {
      if (name !== 'host.opQuery') return whole(owner, name, ...rest);
      if (state.closed === null) return { t: 'res', id: '0', ok: false, error: { code: 'timeout', message: '' } };
      return { t: 'res', id: '0', ok: true, value: { state: 'not-received', ledgerName: 'LedgerName0000000000', ...(state.closed && { ledger: 'write-failed' }) } };
    };
    return state;
  };
  const why = async (r: Remote) => ((await call(r, 'machine.check', null)).output as { says: { facts: { parts: { chats: { why?: string } } } } }).says.facts.parts.chats.why;

  it('is handed over; its fault stands until the new one has said that it can write, and nothing is pressed for what isn’t known yet', async () => {
    const { f, renew } = await machine();
    const ledger = closedLedger(f);
    const a = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.ledger-names'] });
    await comes(async () => (await why(a)) === 'record', 'the fault');
    const { start, can } = await stops(a, 'chats');
    expect(can).toBe('yes');
    expect(await press(f, a, { part: 'chats', start: start! })).toEqual(TAKEN);

    ledger.closed = null;
    f.host.upstream(false);
    renew.chatsStand = { ...WELL, id: '12@T' } as PartStands;
    f.host.upstream(true);
    await sleep(50);
    expect(await why(a)).toBe('record');
    expect(await stops(a, 'chats')).toMatchObject({ can: 'nothing' }); // of the new one nothing is known
    ledger.closed = true;
    f.host.upstream(false);
    f.host.upstream(true);
    await comes(async () => (await stops(a, 'chats')).can === 'yes', 'the new one’s own fault');
    expect((await stops(a, 'chats')).start).not.toBe(start);
    ledger.closed = false;
    f.host.upstream(false);
    renew.chatsStand = { ...WELL, id: '13@T' } as PartStands;
    f.host.upstream(true);
    await comes(async () => (await why(a)) === undefined, 'its word that it can');
    expect(await stops(a, 'chats')).toMatchObject({ can: 'nothing' });
  });

  it('is asked again where it didn’t answer, with no device here that reads its ledger’s name', async () => {
    const { f, renew } = await machine({ subscriptions: { recheckRetryMs: [20] } });
    const ledger = closedLedger(f);
    const named = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.ledger-names'] });
    await comes(async () => (await why(named)) === 'record', 'the fault');
    named.channel.close('done');
    await until(() => f.endpoint.channels.size === 0, 'the device gone');
    ledger.closed = null;
    f.host.upstream(false);
    renew.chatsStand = { ...WELL, id: '12@T' } as PartStands;
    f.host.upstream(true);
    await sleep(50);
    ledger.closed = false;
    const a = await openRemote(f, org.a1, org.A);
    await comes(async () => (await why(a)) === undefined, 'its word');
  });

  it('stands until the ledger itself answers, in another process: a refusal from before it, or the same process, ends nothing', async () => {
    const { f, renew } = await machine();
    await sessions(f, { 'app-seen': SEEN });
    const ledger = closedLedger(f);
    const a = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.ledger-names'] });
    await comes(async () => (await why(a)) === 'record', 'the fault');
    const s = f.host.sessions.get('app-seen')!;
    const sent = async (action: string, args: object) => {
      const made = a.device.action({ machine: f.ref, action, session: 'app-seen', context: { lane: 'B', launchId: s.launchId, engineSessionId: s.engineSessionId! }, args: { appSessionId: 'app-seen', ...args } as Action['args'] });
      const from = a.inbox.length;
      expect(await act(a, made)).toBe('ok');
      return ((await done(a, made, from)) as { state: string }).state;
    };
    const asked = () => f.host.calls.filter(({ name }) => name === 'host.op').length;
    expect(await sent('session.send', { content: 'hi' })).toBe('done');
    expect(await why(a), 'the process that said it can’t').toBe('record');
    ledger.closed = null;
    f.host.upstream(false);
    renew.chatsStand = { ...WELL, id: '12@T' } as PartStands;
    f.host.upstream(true);
    expect(await sent('session.interrupt', { cancelEngineQueued: false })).toBe('refused'); // this host has no such command
    expect(asked()).toBe(2);
    expect(await why(a), 'a refusal from before the ledger').toBe('record');
    expect(await sent('session.send', { content: 'hi' })).toBe('done');
    expect(await why(a)).toBeUndefined();
  });

  it('is asked as it is linked though no device ever asked for a name, and one nobody doubts is left alone', () => {
    const asked: string[] = [];
    let doubted = false;
    const names = new LedgerNames({ dispatch: async (_, name) => (asked.push(name), { t: 'res', id: '0', ok: true, value: {} }), dir: () => '/nowhere', engineLinked: () => true, engineHostDoubted: () => doubted, log: () => {} });
    names.relinked();
    expect(asked).toEqual([]);
    doubted = true;
    names.relinked();
    expect(asked).toEqual(['host.opQuery']);
  });

  it('says that it can’t be restarted from here where it can’t hand over; a rest doesn’t show, and it is woken', async () => {
    const { f, renew } = await machine();
    closedLedger(f);
    renew.chatsStand = { ...WELL, handsOver: false } as PartStands;
    const a = await openRemote(f, org.a1, org.A, { capabilities: ['rl2.ledger-names'] });
    await comes(async () => (await why(a)) === 'record', 'the fault');
    const said = await stops(a, 'chats');
    expect(said).toMatchObject({ can: 'older' });
    expect(said.start).toBeUndefined();
    renew.chatsStand = WELL;
    const { start } = await stops(a, 'chats');
    renew.chatsStand = { is: 'rests' };
    expect((await stops(a, 'chats')), 'nobody learns that it rests').toMatchObject({ start, quiet: true });
    expect(await press(f, a, { part: 'chats', start: start! })).toEqual(TAKEN);
  });
});

it('machine.check says nothing of terminals, which only machine.stops tells: one opened before a chat too, to who holds it', async () => {
  const { f, renew } = await machine();
  renew.terminalsStand = OLDER;
  renew.held = [shell('p1', { chat: 'mine' })];
  const a = await openRemote(f, org.a1, org.A);
  expect(Object.keys((await call(a, 'machine.check', null)).output as object)).toEqual(['says']);
  expect(renew.asked).not.toContain('list');
  expect(await stops(a, 'terminals', ['mine'])).toMatchObject({ can: 'yes', stops: [{ kind: 'terminal', ptyId: 'p1', chat: 'mine' }] });
  expect(await stops(a, 'terminals')).toMatchObject({ can: 'nothing', stops: [] });
});
