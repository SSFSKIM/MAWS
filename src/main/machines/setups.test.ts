// A list of changes to another machine's setup (RW10 G11, P2) under cuts, quits and lost answers, over the link's own act
// table, the record on a real disk, and a machine this file plays: what reached it, how often, and what the window is told.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceMessage } from 'org-protocol';
import { CustomizeArgsSchema, MACHINE_CUSTOMIZE_ACT, MACHINE_CUSTOMIZE_CAPABILITY, MACHINE_CUSTOMIZING_CALL, type End } from '@shared/customized/act';
import { BUNDLE_MAX, MACHINE_CUSTOMIZE_FILES_CAPABILITY, MACHINE_CUSTOMIZE_PART, MACHINE_CUSTOMIZED_TEXT_CALL, type CustomizePartArgs } from '@shared/customized/act-files';
import { beside } from '@shared/customized/beside';
import type { Customized } from '@shared/customized/contract';
import { ChangeAnswerSchema, ChangingSchema, ListAnswerSchema, type ListAnswer, type Thing } from '@shared/customized/list';
import type { PluginOption } from '@shared/ipc/schema/customization';
import type { Marketplace } from '@shared/ipc/schema/marketplaces';
import type { MachineRef } from '@shared/machine/ref';
import { IncomingParts } from '@shared/transfer/incoming';
import { lookingAt, textOf } from '../../engine-host/customization/files';
import { lookAt } from '../../engine-host/customization/look';
import { FakeLink, MINI } from '../../../test/lane-b/fake-link';
import type { Bound } from '../keep/binding';
import type { SignedIn } from '../org/session';
import type { HeldLook } from './customized';
import { ActTable, type ActHandle, type ActRequest } from './remote/acts';
import type { CallResult } from './remote/link';
import { timingOf } from './remote/timing';
import { createSetupFiles } from './setup-files';
import { createMachineSetups, MACHINE_SETUPS_FILE, type Given, type MachineSetups } from './setups';

const T0 = Date.parse('2026-12-30T10:00:00.000Z');
const KEY = 'a'.repeat(64);
const DONE: End = { is: 'done' };
let dir: string;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  dir = mkdtempSync(join(tmpdir(), 'maws-setups-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});
const settle = () => vi.advanceTimersByTimeAsync(20);

const side = (plugins: [string, string][]): Customized => {
  const none = { read: true, rows: [] };
  return {
    look: { folder: '/home/me/.claude', skills: none, instructions: none, connectors: none, settings: { read: true, values: [], entries: [], runs: [], variables: [] }, has: {}, marketplaces: { read: true, rows: [{ name: 'tools', from: 'acme/tools', local: false, mark: 'm'.repeat(22) }] }, plugins: { read: true, rows: plugins.map(([id, version]) => ({ id, version, on: true, faulty: false, runs: [], set: [] })) } },
    maws: { read: true, rows: [], connectors: [] },
  };
};
const heldAt = (at: number, theirs: [string, string][] = [['old@tools', '1.0.0']]): HeldLook => {
  const [here, there] = [side([['new@tools', '1.0.0'], ['old@tools', '2.0.0']]), side(theirs)];
  return { at: new Date(at).toISOString(), key: KEY, binding: 'me.keys-1', here, there, beside: beside(here, there) };
};

/** The machine: its endpoint's ledger, and what each list comes to. */
class Machine {
  how: 'done' | 'silent' | { failed: string } | { refused: string } = 'done';
  ends: End[] = [DONE, DONE];
  far: unknown = { known: false, ends: [], at: null };
  readonly asked: ReturnType<typeof CustomizeArgsSchema.parse>[] = [];
  readonly calls: unknown[] = [];
  readonly incoming = new IncomingParts(BUNDLE_MAX);
  readonly staged: Buffer[] = [];
  parts = 0;
  cutAt = 0;
  cut = (): void => {};
  readonly ops = new Map<string, Record<string, unknown>>();
  hear(message: DeviceMessage): Record<string, unknown>[] {
    if (message.t === 'act') {
      const { opId, args, action } = message.action;
      if (action === MACHINE_CUSTOMIZE_PART) {
        expect(message.action.stepUp).toBeUndefined();
        this.parts += 1;
        const { part } = args as CustomizePartArgs;
        if (this.parts === this.cutAt) return this.cut(), [];
        const answer = this.incoming.accept({ member: 'm1', device: 'd1' }, {}, part);
        if (Buffer.isBuffer(answer)) this.staged.push(answer);
        const outcome = { state: 'done', result: Buffer.isBuffer(answer) ? { status: 'staged' } : answer };
        this.ops.set(opId, { state: 'done', outcome });
        return [{ t: 'ack', opId, state: 'accepted' }, { t: 'done', opId, outcome }];
      }
      expect([action, message.action.stepUp]).toEqual([MACHINE_CUSTOMIZE_ACT, expect.any(String)]);
      if (this.ops.has(opId)) throw new Error('a second copy of a list reached the machine');
      this.asked.push(CustomizeArgsSchema.parse(args));
      if (this.how === 'silent') return this.ops.set(opId, { state: 'in-progress' }), [{ t: 'ack', opId, state: 'accepted' }];
      if (typeof this.how === 'object' && 'refused' in this.how) return this.asked.pop(), [{ t: 'ack', opId, state: 'refused', reason: this.how.refused }];
      const outcome = this.how === 'done' ? { state: 'done', result: { ends: this.ends } } : { state: 'failed', error: { code: this.how.failed } };
      this.ops.set(opId, { state: 'done', outcome });
      return [{ t: 'ack', opId, state: 'accepted' }, { t: 'done', opId, outcome }];
    }
    if (message.t !== 'query') return [];
    expect(message.executor).toBe('endpoint');
    return [{ t: 'queried', opId: message.opId, ...(this.ops.get(message.opId) ?? { state: 'not-received', ledger: 'L1' }) }];
  }
  /** What was at work there comes to its end. */
  ended(outcome: Record<string, unknown> = { state: 'done', outcome: { state: 'done', result: { ends: this.ends } } }): void {
    for (const [opId, op] of this.ops) if (op.state === 'in-progress') this.ops.set(opId, outcome);
  }
}
class TableLink extends FakeLink {
  table!: ActTable;
  override act = (request: ActRequest): ActHandle => this.table.act(request, this.ended());
  override requery = (op: Parameters<ActTable['requery']>[0]): ActHandle => this.table.requery(op, this.ended());
}
class App {
  link: TableLink | null = null;
  loses: 'nothing' | 'going' | 'coming' = 'nothing';
  bound: Bound = { is: 'bound', binding: 'me.keys-1' };
  mine = true;
  held: HeldLook | null = heldAt(T0);
  markets: Marketplace[] | null = [];
  options: PluginOption[] = [];
  confirming: () => boolean | Promise<boolean> = () => true;
  readonly setups: MachineSetups;
  readonly logs: string[] = [];
  readonly #onRemote = new Set<(machines: readonly MachineRef[]) => void>();
  readonly #onBound = new Set<() => void>();
  constructor(readonly machine: Machine) {
    this.linked();
    this.setups = createMachineSetups({
      file: join(dir, MACHINE_SETUPS_FILE), remote: () => this.link,
      onRemote: (listener) => (this.#onRemote.add(listener), () => void this.#onRemote.delete(listener)),
      bound: () => this.bound, boundAt: () => (this.bound.is === 'bound' ? this.bound.binding : null),
      onBound: (listener) => (this.#onBound.add(listener), () => void this.#onBound.delete(listener)),
      mine: async () => this.mine, mineNow: () => this.mine, held: () => this.held, marketplaces: async () => this.markets, files: createSetupFiles(join(dir, 'here')), options: async (plugins) => Object.fromEntries(plugins.map((id) => [id, this.options])), now: () => Date.now(), log: (line) => void this.logs.push(line),
    });
    for (const listener of [...this.#onRemote]) listener([MINI]);
  }
  linked(): void {
    const link = (this.link = new TableLink());
    link.peers = [MACHINE_CUSTOMIZE_CAPABILITY, 'rl2.ledger-names'];
    link.answers.set(MACHINE_CUSTOMIZING_CALL, (input) => (this.machine.calls.push(input), { ok: true, output: this.machine.far }) as CallResult);
    const channel = () => link.peerCapabilities() !== null;
    const sign = async (request: Record<string, unknown>) => ((await this.confirming()) ? { ok: true, action: { v: 1, org: 'org-1', device: 'd1', nonce: 'A'.repeat(22), created: new Date().toISOString(), ...request, stepUp: 'B'.repeat(86) } } : { ok: false, reason: 'cancelled' });
    link.table = new ActTable({
      machine: MINI, signedIn: () => ({ identity: { org: 'org-1', member: 'm1', device: 'd1' }, stepUp: { sign } }) as unknown as SignedIn,
      send: (message) => {
        if (!channel()) return false;
        if (this.loses === 'going') return true;
        for (const answer of this.machine.hear(message)) if (this.loses === 'nothing') setTimeout(() => channel() && link.table.receive(answer as never), 5);
        return true;
      },
      current: channel, peerCapabilities: () => link.peerCapabilities(), timing: timingOf(), now: () => Date.now(), log: () => {},
    });
    link.table.told({ endpoint: 'L1' });
    for (const listener of [...this.#onRemote]) listener([MINI]);
  }
  cut(): void {
    this.link!.lose();
    this.link!.table.onLost();
  }
  back(): void {
    this.loses = 'nothing';
    this.link!.relink([...this.link!.peers]);
    this.link!.table.told({ endpoint: 'L1' });
    this.link!.table.onCurrent();
  }
  rebind(bound: Bound): void {
    this.bound = bound;
    for (const listener of [...this.#onBound]) listener();
  }
  async list(of?: Thing, look = this.held?.at ?? ''): Promise<ListAnswer> {
    return ListAnswerSchema.parse(await this.setups.list(MINI, look, of));
  }
  async question(): Promise<string> {
    const list = await this.list();
    if (list.is !== 'list') throw new Error(list.why);
    return list.question;
  }
  async change(question?: string, ticked = [0, 1]) {
    const answering = this.setups.change(MINI, question ?? (await this.question()), ticked);
    await settle();
    return ChangeAnswerSchema.parse(await answering);
  }
  async changing(stop = false) {
    return ChangingSchema.nullable().parse(await this.setups.changing(MINI, stop));
  }
  quit(): void {
    this.setups.stop();
    this.link!.set('down');
  }
}
const file = () => join(dir, MACHINE_SETUPS_FILE);
const kept = (): { lists: Record<string, unknown>[] } => JSON.parse(readFileSync(file(), 'utf8'));

describe('the list', () => {
  it('is made from the look that is shown, and only its ticked lines go, under that look’s key', async () => {
    const app = new App(new Machine());
    const list = await app.list();
    expect(list).toMatchObject({ is: 'list', things: [{ at: 0, do: 'plugin-add', id: 'new@tools', ticked: true }, { at: 1, do: 'plugin-update', id: 'old@tools', ticked: true, versions: { here: '2.0.0', there: '1.0.0' } }] });
    expect(JSON.stringify(list)).not.toContain(KEY);
    app.machine.ends = [DONE];
    await app.change((list as { question: string }).question, [1]);
    expect(app.machine.asked).toMatchObject([{ key: KEY, items: [{ do: 'plugin-update', id: 'old@tools' }] }]);
  });

  it('is none of a look that isn’t the one shown any more, nor where nothing can be asked', async () => {
    const app = new App(new Machine());
    const why = async (...args: Parameters<App['list']>) => { const list = await app.list(...args); return list.is === 'none' ? list.why : list.is; };
    expect(await why(undefined, 'an earlier one')).toBe('look');
    app.held = { ...heldAt(T0), binding: 'you.keys-1' };
    expect(await why()).toBe('look');
    app.held = null;
    expect(await why()).toBe('look');
    app.held = heldAt(T0, [['new@tools', '1.0.0'], ['old@tools', '2.0.0']]);
    expect(await why()).toBe('nothing');
    app.markets = null;
    expect(await why()).toBe('here');
    app.mine = false;
    expect(await why()).toBe('gone');
    app.link!.peers = [];
    expect(await why()).toBe('not-offered');
    app.cut();
    expect(await why()).toBe('offline');
  });

  it('is answered once by its own name, and never with a line it hasn’t', async () => {
    const app = new App(new Machine());
    const first = await app.question();
    const second = await app.question();
    expect(await app.change(first)).toEqual({ is: 'refused', why: 'changed' });
    expect(await app.change(second, [7])).toEqual({ is: 'refused', why: 'changed' });
    expect(await app.change(second)).toEqual({ is: 'sent' });
    expect(await app.change(second)).toEqual({ is: 'refused', why: 'changed' });
    expect(app.machine.asked).toHaveLength(1);
  });
});

describe('an option', () => {
  it('goes along where it is plain, by its own tick or typed where not, and is in no record and no answer', async () => {
    const app = new App(new Machine());
    Object.assign(app.held!.here.look.plugins.rows[0]!, { options: true });
    app.options = [{ name: 'region', title: 'Region', secret: false, several: false, required: false, set: true, value: 'eu' }, { name: 'hook', title: 'Hook', secret: false, several: false, required: false, set: true, value: 'https://h.test/?k=PLANTED' }, { name: 'key', title: 'Key', secret: true, several: false, required: true, set: true, value: null }];
    const list = await app.list();
    expect(JSON.stringify(list)).not.toContain('PLANTED');
    const question = (list as { question: string }).question;
    const press = async (options: Given[]) => { const answering = app.setups.change(MINI, question, [0], options); await settle(); return answering; };
    for (const bad of [{ at: 0, name: 'nobody', value: 'x' }, { at: 0, name: 'key' }, { at: 0, name: 'hook', value: 'another' }, { at: 0, name: 'region', value: 'us' }]) expect(await press([bad])).toEqual({ is: 'refused', why: 'changed' });
    expect(app.machine.asked).toEqual([]);
    app.machine.ends = [DONE];
    await press([{ at: 0, name: 'hook' }]);
    expect(app.machine.asked[0]!.items[0]).toMatchObject({ values: { region: 'eu', hook: 'https://h.test/?k=PLANTED' } });
    expect((await app.changing())!.things).toEqual([{ do: 'plugin-add', id: 'new@tools', asks: true, end: DONE }]);
    expect(readFileSync(file(), 'utf8')).not.toMatch(/PLANTED|"eu"/);
    const again = (await app.list({ do: 'plugin-add', id: 'new@tools' })) as { question: string };
    const answering = app.setups.change(MINI, again.question, [0], [{ at: 0, name: 'key', value: 'PLANTED-typed' }, { at: 0, name: 'hook' }]);
    await settle();
    await answering;
    expect(app.machine.asked[1]!.items[0]).toMatchObject({ values: { key: 'PLANTED-typed' } });
    expect((await app.changing())!.things).toEqual([{ do: 'plugin-add', id: 'new@tools', end: DONE }]);
    expect(`${readFileSync(file(), 'utf8')}${app.logs.join()}`).not.toContain('PLANTED');
  });
});

describe('whose it is', () => {
  const OTHERS: [string, (app: App) => void][] = [['another person', (app) => app.rebind({ is: 'bound', binding: 'you.keys-1' })], ['other keys', (app) => app.rebind({ is: 'bound', binding: 'me.keys-2' })], ['nobody', (app) => app.rebind({ is: 'none' })], ['no owner of it any more', (app) => (app.mine = false)]];
  it.each(OTHERS)('%s by the press, or while it is confirmed: nothing is sent and nothing is left written', async (_, become) => {
    const app = new App(new Machine());
    const question = await app.question();
    become(app);
    expect(await app.change(question)).toMatchObject({ is: 'refused', why: expect.stringMatching(/^(gone|rebound)$/) });
    const other = new App(new Machine());
    other.confirming = () => (become(other), true);
    expect(await other.change()).toEqual({ is: 'refused', why: 'rebound' });
    expect([app.machine.asked, other.machine.asked, existsSync(file())]).toEqual([[], [], false]);
  });
  it.each(OTHERS)('%s after it: nothing is told of what went', async (_, become) => {
    const app = new App(new Machine());
    await app.change();
    expect(await app.changing()).toMatchObject({ stands: 'over' });
    become(app);
    expect(await app.changing()).toBeNull();
  });
});

describe('the record', () => {
  it('is on the disk before a copy leaves, for its owner alone, with no key, mark or source', async () => {
    const app = new App(new Machine());
    const hear = app.machine.hear.bind(app.machine);
    let before = '';
    app.machine.hear = (message) => ((before ||= readFileSync(file(), 'utf8')), hear(message));
    await app.change();
    expect(JSON.parse(before).lists).toEqual([{ ref: MINI, under: 'me.keys-1', at: new Date(T0).toISOString(), op: { opId: expect.any(String), opCreated: expect.any(String), ledger: 'L1' }, over: null, things: [{ do: 'plugin-add', id: 'new@tools', end: null }, { do: 'plugin-update', id: 'old@tools', end: null }] }]);
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    expect(readFileSync(file(), 'utf8')).not.toMatch(new RegExp(`${KEY}|mmmm|acme`));
  });
  it('that can’t be written: nothing is sent', async () => {
    const app = new App(new Machine());
    rmSync(dir, { recursive: true });
    expect(await app.change()).toEqual({ is: 'refused', why: 'unrecorded' });
    expect([app.machine.asked, await app.changing()]).toEqual([[], null]);
  });
  it('a person who doesn’t confirm sends nothing, and the list stands', async () => {
    const app = new App(new Machine());
    const question = await app.question();
    app.confirming = () => false;
    expect(await app.change(question)).toEqual({ is: 'refused', why: 'step-up-cancelled' });
    app.confirming = () => true;
    expect(await app.change(question)).toEqual({ is: 'sent' });
    expect(app.machine.asked).toHaveLength(1);
  });
  it('a channel that ends while the person confirms: nothing goes, then or on the next', async () => {
    const app = new App(new Machine());
    app.confirming = () => (app.cut(), true);
    expect(await app.change()).toEqual({ is: 'refused', why: 'offline' });
    app.back();
    await settle();
    expect([app.machine.asked, await app.changing()]).toEqual([[], null]);
  });
  it('refused whole there before it was taken: nothing is under way', async () => {
    const app = new App(new Machine());
    app.machine.how = { refused: 'read-only' };
    expect(await app.change()).toEqual({ is: 'refused', why: 'read-only' });
    expect([await app.changing(), kept().lists]).toEqual([null, []]);
  });
  it('taken, and refused whole after it: nothing was begun, and that is told', async () => {
    const app = new App(new Machine());
    app.machine.how = { failed: 'busy' };
    expect(await app.change()).toEqual({ is: 'sent' });
    expect(await app.changing()).toMatchObject({ stands: 'over', things: [{ end: { is: 'not-begun' } }, { end: { is: 'not-begun' } }] });
  });
  it('a failure that doesn’t say so is told as one nobody knows', async () => {
    const app = new App(new Machine());
    app.machine.how = { failed: 'internal' };
    await app.change();
    expect(await app.changing()).toMatchObject({ stands: 'lost', things: [{ end: null }, { end: null }] });
  });
});

describe('while it goes', () => {
  it('says how far it is, passes the stop on, and tells each end once the machine has them', async () => {
    const app = new App(new Machine());
    app.machine.how = 'silent';
    expect(await app.change()).toEqual({ is: 'sent' });
    app.machine.far = { known: true, ends: [DONE], at: 1, later: true };
    expect(await app.changing()).toMatchObject({ stands: 'going', now: 1, stopping: false, things: [{ end: DONE }, { end: null }] });
    expect(await app.changing(true)).toMatchObject({ stands: 'going', stopping: true });
    const { op } = app.machine.calls[0] as { op: string };
    expect(app.machine.calls).toEqual([{ op }, { op, stop: true }]);
    expect(app.machine.ops.has(op)).toBe(true);
    expect(await app.change()).toEqual({ is: 'refused', why: 'busy' });
    app.machine.ends = [DONE, { is: 'stopped' }];
    app.link!.table.receive({ t: 'done', opId: op, outcome: { state: 'done', result: { ends: app.machine.ends } } } as never);
    await settle();
    expect(await app.changing()).toMatchObject({ stands: 'over', stopping: false, now: null, things: [{ end: DONE }, { end: { is: 'stopped' } }] });
    expect(app.machine.calls).toHaveLength(2);
  });

  it('a cut in the middle: it is asked about on the next channel, and nothing goes a second time', async () => {
    const app = new App(new Machine());
    app.machine.how = 'silent';
    await app.change();
    app.cut();
    expect(await app.changing()).toMatchObject({ stands: 'going' });
    app.machine.ended();
    app.back();
    await settle();
    expect([(await app.changing())?.stands, app.machine.asked.length]).toEqual(['over', 1]);
  });

  it('a quit in the middle: the next start asks what became of it', async () => {
    const machine = new Machine();
    machine.how = 'silent';
    const app = new App(machine);
    await app.change();
    app.quit();
    machine.ended();
    const next = new App(machine);
    await settle();
    expect(await next.changing()).toMatchObject({ stands: 'over', things: [{ id: 'new@tools', end: DONE }, { id: 'old@tools', end: DONE }] });
    next.quit();
    const third = new App(new Machine());
    await settle();
    expect(await third.changing()).toMatchObject({ stands: 'over' });
    expect(machine.asked).toHaveLength(1);
  });

  it('one that never came, or that the machine can say nothing of: told as that, and the next may go', async () => {
    const app = new App(new Machine());
    app.loses = 'going';
    const answering = app.setups.change(MINI, await app.question(), [0]);
    await settle();
    app.cut();
    expect(await answering).toEqual({ is: 'sent' });
    app.back();
    await settle();
    expect(await app.changing()).toMatchObject({ stands: 'over', things: [{ end: { is: 'not-begun' } }] });
    app.machine.how = 'silent';
    expect(await app.change()).toEqual({ is: 'sent' });
    app.cut();
    app.machine.ended({ state: 'expired' });
    app.back();
    await settle();
    expect(await app.changing()).toMatchObject({ stands: 'lost' });
    app.machine.how = 'done';
    expect(await app.change()).toEqual({ is: 'sent' });
  });

  it('names the plugins that came along by the look after it, and forgets it all after a day', async () => {
    const app = new App(new Machine());
    await app.change();
    expect((await app.changing())!.also).toEqual([]);
    vi.setSystemTime(T0 + 5_000);
    app.held = heldAt(T0 + 5_000, [['old@tools', '2.0.0'], ['new@tools', '1.0.0'], ['needed@tools', '1.0.0']]);
    expect((await app.changing())!.also).toEqual(['needed@tools']);
    vi.setSystemTime(T0 + 25 * 3600_000);
    expect([await app.changing(), kept().lists]).toEqual([null, []]);
  });

  it('a machine that departs takes its record along', async () => {
    const app = new App(new Machine());
    await app.change();
    app.bound = { is: 'none' };
    app.setups.departures.tell(new Map([[MINI, 'removed']]) as never, null as never);
    expect(kept().lists).toEqual([]);
  });
});

describe('skills and instructions', () => {
  beforeEach(() => void vi.useRealTimers());
  const file = (side: 'here' | 'there', path: string, says: string | Buffer) => {
    const to = join(dir, side, '.claude', path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, says);
  };
  const looked = async (side: 'here' | 'there') => {
    mkdirSync(join(dir, side, '.claude'), { recursive: true });
    return { look: await lookAt({ key: KEY, programs: [] }, { captureEnv: async () => ({ HOME: join(dir, side) }), plugins: async () => [], marketplaces: async () => [], manifests: async () => [] }), maws: { read: true, rows: [], connectors: [] } };
  };
  const start = async () => {
    const machine = new Machine();
    const app = new App(machine);
    app.link!.peers = [...app.link!.peers, MACHINE_CUSTOMIZE_FILES_CAPABILITY, 'rl2.paced'];
    const [here, there] = [await looked('here'), await looked('there')];
    app.held = { at: new Date(T0).toISOString(), key: KEY, binding: 'me.keys-1', here, there, beside: beside(here, there) };
    app.link!.answers.set(MACHINE_CUSTOMIZED_TEXT_CALL, async ({ key, id }: { key: string; id: string }) => ({ ok: true, output: await textOf((await lookingAt({ home: join(dir, 'there'), folder: join(dir, 'there/.claude'), platform: process.platform }, key))!, id, 1024) }) as CallResult);
    const list = await app.list();
    if (list.is !== 'list') throw new Error(list.why);
    return { machine, app, question: list.question, things: list.things };
  };
  afterEach(() => vi.useFakeTimers());

  it('go before the list and before the touch, and only what is ticked of what may be a key', async () => {
    file('here', 'skills/labels/SKILL.md', '# Labels\n');
    file('here', 'skills/labels/.env', 'PLANTED');
    file('here', 'agents/reviewer.md', 'You review.');
    const { machine, app, question, things } = await start();
    expect(things.map(({ do: act, id }) => `${act} ${id}`)).toEqual(['skill-put labels', 'text-put agents/reviewer.md']);
    app.confirming = () => (expect(machine.staged.map(String)).toEqual(['# Labels\nYou review.']), true);
    expect(await app.setups.change(MINI, question, [0, 1])).toMatchObject({ is: expect.stringMatching(/over|sent/) });
    expect(machine.asked[0]!.items).toMatchObject([{ do: 'skill-put', files: [{ path: 'SKILL.md', size: 9 }], bundle: { from: 0 } }, { do: 'text-put', size: 11, bundle: { from: 9 } }]);
    await expect.poll(async () => (await app.changing())?.stands).toBe('over');
    expect((await app.changing())!.things).toEqual([{ do: 'skill-put', id: 'labels', without: ['.env'], end: DONE }, { do: 'text-put', id: 'agents/reviewer.md', end: DONE }]);
    expect(`${readFileSync(join(dir, MACHINE_SETUPS_FILE), 'utf8')}${app.logs.join('\n')}`).not.toMatch(/PLANTED|# Labels|You review/);
  });

  it('one that changed here since isn’t sent, and that is told among the others’ ends, also after a quit', async () => {
    file('here', 'skills/labels/SKILL.md', '# Labels\n');
    file('here', 'agents/reviewer.md', 'You review.');
    const { machine, app, question } = await start();
    file('here', 'skills/labels/SKILL.md', '# Changed\n');
    machine.ends = [{ is: 'done', kept: 'trash' }];
    await app.setups.change(MINI, question, [0, 1]);
    expect(machine.asked[0]!.items.map(({ id }) => id)).toEqual(['agents/reviewer.md']);
    const ends = [{ do: 'skill-put', id: 'labels', here: true, end: { is: 'refused', why: 'here' } }, { do: 'text-put', id: 'agents/reviewer.md', end: { is: 'done', kept: 'trash' } }];
    await expect.poll(async () => (await app.changing())?.things).toEqual(ends);
    app.quit();
    expect((await new App(machine).changing())!.things).toEqual(ends);
  });

  it('all of which changed here: nothing is sent, and nobody is asked to confirm', async () => {
    file('here', 'CLAUDE.md', 'mine');
    const { machine, app, question } = await start();
    file('here', 'CLAUDE.md', 'changed');
    app.confirming = () => { throw new Error('nothing to confirm'); };
    expect(await app.setups.change(MINI, question, [0])).toEqual({ is: 'refused', why: 'here-changed' });
    expect([machine.parts, machine.asked, existsSync(join(dir, MACHINE_SETUPS_FILE))]).toEqual([0, [], false]);
  });

  it('a cut in the middle of the parts that lasts: nothing is asked for, and the list can be pressed again', async () => {
    file('here', 'skills/big/SKILL.md', '# Big\n');
    file('here', 'skills/big/data.bin', Buffer.alloc(5 * 1024 * 1024, 'x'));
    const { machine, app, question } = await start();
    machine.cutAt = 2;
    machine.cut = () => app.cut();
    app.confirming = () => { throw new Error('nothing to confirm'); };
    expect(await app.setups.change(MINI, question, [0])).toEqual({ is: 'refused', why: 'files' });
    expect([machine.parts, machine.asked, existsSync(join(dir, MACHINE_SETUPS_FILE))]).toEqual([2, [], false]);
    app.back();
    app.confirming = () => true;
    machine.ends = [DONE];
    expect((await app.setups.change(MINI, question, [0])).is).not.toBe('refused');
    expect([machine.staged.map(({ length }) => length), machine.asked.length]).toEqual([[5 * 1024 * 1024 + 6], 1]);
  }, 20_000);

  it('taken back while they are on their way: no touch is asked for and no list goes', async () => {
    file('here', 'CLAUDE.md', 'mine');
    const { machine, app, question } = await start();
    app.confirming = () => { throw new Error('nothing to confirm'); };
    const pressed = app.setups.change(MINI, question, [0]);
    await app.setups.changing(MINI, false, question);
    expect(await pressed).toEqual({ is: 'refused', why: 'step-up-cancelled' });
    expect(machine.asked).toEqual([]);
  });

  it('a text takes another one’s place only once both were asked for, and what holds a key there isn’t shown', async () => {
    file('here', 'CLAUDE.md', 'Be brief.\n');
    file('there', 'CLAUDE.md', 'Be thorough.\n');
    const { machine, app, question, things } = await start();
    expect(things[0]).toMatchObject({ group: 'otherwise', ticked: false, file: { both: true } });
    expect(await app.setups.change(MINI, question, [0])).toEqual({ is: 'refused', why: 'changed' });
    expect(await app.setups.both(MINI, 'another', 0)).toEqual({ is: 'none', why: 'look' });
    expect(await app.setups.both(MINI, question, 0)).toEqual({ is: 'both', here: 'Be brief.\n', there: 'Be thorough.\n' });
    file('there', 'CLAUDE.md', 'Since.\n');
    expect(await app.setups.both(MINI, question, 0)).toEqual({ is: 'none', why: 'look' });
    machine.ends = [DONE];
    expect((await app.setups.change(MINI, question, [0])).is).not.toBe('refused');
    file('there', 'CLAUDE.md', `Use ghp_${'a1'.repeat(18)}`);
    const keyed = await start();
    expect(await keyed.app.setups.both(MINI, keyed.question, 0)).toEqual({ is: 'none', why: 'key' });
    keyed.app.mine = false;
    expect(await keyed.app.setups.both(MINI, keyed.question, 0)).toEqual({ is: 'none', why: 'gone' });
  });

  it('of a machine that takes none of these, there are none in its list', async () => {
    file('here', 'CLAUDE.md', 'mine');
    const { app } = await start();
    app.link!.peers = [MACHINE_CUSTOMIZE_CAPABILITY];
    expect(await app.list()).toEqual({ is: 'none', why: 'nothing' });
  });
});
