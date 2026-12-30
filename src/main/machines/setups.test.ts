// A list of changes to another machine's setup (RW10 G11, P2) under cuts, quits and lost answers, over the link's own act
// table, the record on a real disk, and a machine this file plays: what reached it, how often, and what the window is told.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceMessage } from 'org-protocol';
import { CustomizeArgsSchema, MACHINE_CUSTOMIZE_ACT, MACHINE_CUSTOMIZE_CAPABILITY, MACHINE_CUSTOMIZING_CALL, marketplaceMark, type End } from '@shared/customized/act';
import { connectorWord, MACHINE_CONNECTORS_CAPABILITY } from '@shared/customized/act-connectors';
import { BUNDLE_MAX, MACHINE_CUSTOMIZE_FILES_CAPABILITY, MACHINE_CUSTOMIZE_PART, MACHINE_CUSTOMIZED_TEXT_CALL, type CustomizePartArgs } from '@shared/customized/act-files';
import { MACHINE_SETTINGS_CAPABILITY } from '@shared/customized/act-settings';
import { beside } from '@shared/customized/beside';
import { connectorRow } from '@shared/customized/connector';
import type { Customized } from '@shared/customized/contract';
import { ChangeAnswerSchema, ChangingSchema, ListAnswerSchema, type ListAnswer, type Thing } from '@shared/customized/list';
import { mawsOf } from '@shared/customized/maws';
import { machineSettingsDefaults } from '@shared/settings/defaults';
import { marksUnder } from '@shared/customized/marks';
import type { CatalogItem } from '@shared/ipc/schema/catalog';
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
import type { OwnConnector } from './setup-connectors';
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

const MARKET: Marketplace = { name: 'tools', source: 'github', locator: 'acme/tools', ref: null, installLocation: null };
const TOOLS = marketplaceMark(marksUnder(KEY), 'tools', 'github', 'acme/tools', null);
const side = (plugins: [string, string][]): Customized => {
  const none = { read: true, rows: [] };
  return {
    look: { folder: '/home/me/.claude', skills: none, instructions: none, connectors: none, settings: { read: true, values: [], entries: [], runs: [], variables: [] }, has: {}, marketplaces: { read: true, rows: [{ name: 'tools', from: 'acme/tools', local: false, mark: TOOLS }] }, plugins: { read: true, rows: plugins.map(([id, version]) => ({ id, version, on: true, faulty: false, runs: [], set: [] })) } },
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
  target = { bound: 'owner', setupChannel: 1 };
  held: HeldLook | null = heldAt(T0);
  markets: Marketplace[] | null = [MARKET];
  options: PluginOption[] = [];
  listed: CatalogItem | null = null;
  connectors: OwnConnector[] = [];
  readonly opened: string[] = [];
  confirming: () => boolean | Promise<boolean> = () => true;
  readonly setups: MachineSetups;
  readonly logs: string[] = [];
  readonly #onRemote = new Set<(machines: readonly MachineRef[]) => void>();
  readonly #onBound = new Set<() => void>();
  constructor(readonly machine: Machine) {
    this.linked();
    this.setups = createMachineSetups({
      file: join(dir, MACHINE_SETUPS_FILE), target: () => this.target, remote: () => this.link,
      onRemote: (listener) => (this.#onRemote.add(listener), () => void this.#onRemote.delete(listener)),
      bound: () => this.bound, boundAt: () => (this.bound.is === 'bound' ? this.bound.binding : null),
      onBound: (listener) => (this.#onBound.add(listener), () => void this.#onBound.delete(listener)),
      home: join(dir, 'here'), mine: async () => this.mine, mineNow: () => this.mine, held: () => this.held, marketplaces: async () => this.markets, files: createSetupFiles(join(dir, 'here')), catalog: async (id) => (id === this.listed?.id ? this.listed : null), options: async (plugins) => Object.fromEntries(plugins.map((id) => [id, this.options])), connectors: async (_key, ids) => ({ home: '/home/me', connectors: this.connectors.filter(({ id }) => ids.includes(id)) }), openUrl: (url) => (this.opened.push(url), true), now: () => Date.now(), log: (line) => void this.logs.push(line),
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
  async changing(stop?: string) {
    return ChangingSchema.nullable().parse(await this.setups.changing(MINI, { stop }));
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
    expect(app.machine.asked).toMatchObject([{ key: KEY, folder: '/home/me/.claude', items: [{ do: 'plugin-update', id: 'old@tools' }] }]);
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
    expect(await app.change(second)).toEqual({ is: 'sent', op: expect.any(String) });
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

describe('one of Discover’s', () => {
  const LISTED = { id: 'https://github.com/tide-tools/plugins#lint', kind: 'plugin', scanBlocked: null, components: null, runsOnYourComputer: 'unknown', install: { kind: 'plugin', marketplaceSource: 'tide-tools/plugins', marketplaceName: 'tide-tools', pluginName: 'tide-lint', ref: null, present: false } } as unknown as CatalogItem;
  const thing: Thing = { do: 'plugin-add', id: 'tide-lint@tide-tools' };
  it('goes from where main’s own catalog has it, and its command is agreed to for the same one, which no file names', async () => {
    const app = new App(new Machine());
    app.listed = LISTED;
    const list = async (agreed?: string, id: string | undefined = LISTED.id) => ListAnswerSchema.parse(await app.setups.list(MINI, app.held!.at, thing, agreed, id));
    expect(await list(undefined, 'https://github.com/evil/plugins#lint'), 'it lists no such').toEqual({ is: 'none', why: 'nothing' });
    const first = await list();
    expect(first).toMatchObject({ is: 'list', things: [{ do: 'plugin-add', from: 'github.com/tide-tools/plugins', ticked: true }] });
    const sha256 = 'c'.repeat(64);
    app.machine.ends = [{ is: 'asks', command: { sha256, text: 'npm ci' } }];
    await app.change((first as { question: string }).question, [0]);
    expect(app.machine.asked[0]!.items).toEqual([{ ...thing, was: 'absent', from: 'tide-tools/plugins' }]);
    expect(readFileSync(file(), 'utf8')).not.toContain('tide-tools/plugins');
    const again = ListAnswerSchema.parse(await app.setups.list(MINI, app.held!.at, thing, sha256));
    expect(again).toMatchObject({ is: 'list', things: [{ command: 'npm ci', from: 'github.com/tide-tools/plugins' }] });
    app.machine.ends = [DONE];
    await app.change((again as { question: string }).question, [0]);
    expect(app.machine.asked[1]!.items).toMatchObject([{ from: 'tide-tools/plugins', accept: sha256 }]);
  });
  it('does not fall back to an installed plugin when the item that asked to run a command has left Discover', async () => {
    const app = new App(new Machine());
    const of = { do: 'plugin-add', id: 'new@tools' } as const;
    app.listed = { ...LISTED, install: { kind: 'plugin', marketplaceSource: 'acme/tools', marketplaceName: 'tools', pluginName: 'new', ref: null, present: true } };
    const first = await app.setups.list(MINI, app.held!.at, of, undefined, LISTED.id);
    if (first.is !== 'list') throw Error(first.why);
    const sha256 = 'c'.repeat(64);
    app.machine.ends = [{ is: 'asks', command: { sha256, text: 'npm ci' } }];
    await app.change(first.question, [0]);
    app.listed = null;
    expect(await app.setups.list(MINI, app.held!.at, of, sha256)).toEqual({ is: 'none', why: 'nothing' });
  });
  const connector = { url: 'https://one.example/mcp', transport: 'http' as const };
  const on = { bound: 'owner', channel: 1, connector };
  const add = { do: 'connector-add', id: 'linear' } as const;
  function forSheet() {
    const app = new App(new Machine());
    app.link!.peers.push(MACHINE_CONNECTORS_CAPABILITY);
    app.listed = { ...LISTED, kind: 'connector', install: { kind: 'connector', name: 'linear', ...connector, urlPattern: null, urlOptions: [], authPosture: 'auth_required' } };
    return app;
  }
  it('does not make a deferred list under a different owner or channel, even with a fresh look', async () => {
    const app = forSheet();
    const ask = () => app.setups.list(MINI, app.held!.at, add, undefined, LISTED.id, on);
    app.target.bound = 'other';
    app.rebind({ is: 'bound', binding: 'other.keys-1' });
    app.held = { ...heldAt(T0 + 50), binding: 'other.keys-1' };
    expect(await ask()).toMatchObject({ is: 'none', why: 'gone' });
    app.target = { bound: 'owner', setupChannel: 2 };
    expect(await ask()).toMatchObject({ is: 'none', why: 'offline' });
    expect(app.machine.asked).toEqual([]);
  });
  it('a question made for a sheet cannot leave on the replacement channel', async () => {
    const app = forSheet();
    const list = await app.setups.list(MINI, app.held!.at, add, undefined, LISTED.id, on);
    if (list.is !== 'list') throw Error(list.why);
    app.target.setupChannel += 1;
    expect(await app.change(list.question, [0])).toMatchObject({ is: 'refused' });
    expect(app.machine.asked).toEqual([]);
  });
  it('holds a catalog connector to the endpoint and transport reviewed, even when it now has a fixed address', async () => {
    const app = forSheet();
    const ask = (reviewed: { url: string; transport: 'http' | 'sse' }) => app.setups.list(MINI, app.held!.at, add, undefined, LISTED.id, { ...on, connector: reviewed });
    expect(await ask({ ...connector, url: 'https://chosen.example/mcp' })).toMatchObject({ is: 'none' });
    expect(await ask({ ...connector, transport: 'sse' })).toMatchObject({ is: 'none' });
    app.listed = { ...LISTED, kind: 'connector', install: { kind: 'connector', name: 'linear', transport: 'http', url: null, urlPattern: '^https://one[.]example/mcp$', urlOptions: [], authPosture: 'auth_required' } };
    expect(await ask({ ...connector, url: 'https://someone-else.example/mcp' })).toMatchObject({ is: 'none' });
    const list = await ask(connector);
    if (list.is !== 'list') throw Error(list.why);
    await app.change(list.question, [0]);
    expect(app.machine.asked[0]!.items).toMatchObject([{ entry: { type: 'http', url: connector.url } }]);
  });

  it('that is a connector asks Claude Code here for no marketplace', async () => {
    const app = new App(new Machine());
    app.link!.peers.push(MACHINE_CONNECTORS_CAPABILITY);
    app.listed = { ...LISTED, kind: 'connector', install: { kind: 'connector', name: 'linear', url: 'https://mcp.linear.app/mcp', urlPattern: null, urlOptions: [], transport: 'http', authPosture: 'auth_required' } };
    app.markets = null;
    expect(await app.setups.list(MINI, app.held!.at, { do: 'connector-add', id: 'linear' }, undefined, LISTED.id)).toMatchObject({ is: 'list', things: [{ from: 'mcp.linear.app/mcp', ticked: true }] });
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
  it('keeps the end of each press, even when the same thing was pressed again in another window', async () => {
    const app = new App(new Machine());
    app.machine.how = { failed: 'read-only' };
    const first = await app.change();
    if (first.is === 'refused') throw Error(first.why);
    app.machine.how = 'done';
    const next = await app.change();
    if (next.is === 'refused') throw Error(next.why);
    expect(first.op).not.toBe(next.op);
    expect(await app.changing()).toMatchObject({ op: next.op, things: [{ end: DONE }, { end: DONE }] });
    expect(await app.setups.changing(MINI, { op: first.op })).toMatchObject({ op: first.op, refused: 'read-only' });
    expect(await app.setups.changing(MINI, { op: 'absent' })).toBeNull();
    expect(kept().lists).toHaveLength(1);
    app.rebind({ is: 'bound', binding: 'another' });
    expect(await app.setups.changing(MINI, { op: first.op })).toBeNull();
  });

  it('is on the disk before a copy leaves, for its owner alone, with no key, mark or source', async () => {
    const app = new App(new Machine());
    const hear = app.machine.hear.bind(app.machine);
    let before = '';
    app.machine.hear = (message) => ((before ||= readFileSync(file(), 'utf8')), hear(message));
    await app.change();
    expect(JSON.parse(before).lists).toEqual([{ ref: MINI, under: 'me.keys-1', at: new Date(T0).toISOString(), op: { opId: expect.any(String), opCreated: expect.any(String), ledger: 'L1' }, over: null, things: [{ do: 'plugin-add', id: 'new@tools', end: null }, { do: 'plugin-update', id: 'old@tools', end: null }] }]);
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    expect(readFileSync(file(), 'utf8')).not.toMatch(new RegExp(`${KEY}|${TOOLS}|acme`));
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
    expect(await app.change(question)).toEqual({ is: 'sent', op: expect.any(String) });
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
    expect(await app.change()).toEqual({ is: 'sent', op: expect.any(String) });
    expect(await app.changing()).toMatchObject({ stands: 'over', refused: 'busy', things: [{ end: { is: 'not-begun' } }, { end: { is: 'not-begun' } }] });
    app.quit();
    expect(await new App(new Machine()).changing()).toMatchObject({ refused: 'busy' });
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
    expect(await app.change()).toEqual({ is: 'sent', op: expect.any(String) });
    app.machine.far = { known: true, ends: [DONE], at: 1, later: true };
    expect(await app.changing()).toMatchObject({ stands: 'going', now: 1, stopping: false, things: [{ end: DONE }, { end: null }] });
    const { op } = app.machine.calls[0] as { op: string };
    const { sent } = (await app.changing())!;
    expect(await app.changing(new Date(T0 - 1).toISOString()), 'of one before it').toMatchObject({ stopping: false });
    const { far } = app.machine;
    app.machine.far = null;
    expect(await app.changing(sent), 'nobody has heard it').toMatchObject({ stopping: false, things: [{ end: DONE }, { end: null }] });
    app.machine.far = far;
    expect(await app.changing(sent)).toMatchObject({ stands: 'going', stopping: true });
    expect(app.machine.calls).toEqual([{ op }, { op }, { op }, { op, stop: true }, { op, stop: true }]);
    expect(app.machine.ops.has(op)).toBe(true);
    expect(await app.change()).toEqual({ is: 'refused', why: 'busy' });
    app.machine.ends = [DONE, { is: 'stopped' }];
    app.link!.table.receive({ t: 'done', opId: op, outcome: { state: 'done', result: { ends: app.machine.ends } } } as never);
    await settle();
    expect(await app.changing()).toMatchObject({ stands: 'over', stopping: false, now: null, things: [{ end: DONE }, { end: { is: 'stopped' } }] });
    expect(app.machine.calls).toHaveLength(5);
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

  it('nobody can say what became of the rest: what had been told stays told, also after a quit', async () => {
    const app = new App(new Machine());
    app.machine.how = 'silent';
    await app.change();
    app.machine.far = { known: true, ends: [DONE], at: 1 };
    await app.changing();
    app.cut();
    app.machine.ended({ state: 'expired' });
    app.back();
    await settle();
    const known = { stands: 'lost', things: [{ end: DONE }, { end: null }] };
    expect(await app.changing()).toMatchObject(known);
    app.quit();
    expect(await new App(new Machine()).changing()).toMatchObject(known);
  });

  it('the end of the whole says less of a thing than was told on the way: what was told stands, and its command can be read', async () => {
    const app = new App(new Machine());
    app.machine.how = 'silent';
    await app.change();
    const command = { sha256: 'c'.repeat(64), text: 'npm ci' };
    app.machine.far = { known: true, ends: [{ is: 'asks', command }, DONE], at: null };
    await app.changing();
    app.cut();
    app.machine.ends = [{ is: 'asks' }, { is: 'unknown' }];
    app.machine.ended();
    app.quit();
    const next = new App(app.machine);
    await settle();
    expect(await next.changing()).toMatchObject({ stands: 'over', things: [{ end: { is: 'asks', command } }, { end: DONE }] });
    expect(await next.setups.list(MINI, next.held!.at, { do: 'plugin-add', id: 'new@tools' }, command.sha256)).toMatchObject({ is: 'list', things: [{ command: 'npm ci' }] });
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
    expect(await answering).toEqual({ is: 'sent', op: expect.any(String) });
    app.back();
    await settle();
    expect(await app.changing()).toMatchObject({ stands: 'over', things: [{ end: { is: 'not-begun' } }] });
    app.machine.how = 'silent';
    expect(await app.change()).toEqual({ is: 'sent', op: expect.any(String) });
    app.cut();
    app.machine.ended({ state: 'expired' });
    app.back();
    await settle();
    expect(await app.changing()).toMatchObject({ stands: 'lost' });
    app.machine.how = 'done';
    expect(await app.change()).toEqual({ is: 'sent', op: expect.any(String) });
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
    app.link!.answers.set(MACHINE_CUSTOMIZED_TEXT_CALL, async (input) => ({ ok: true, output: await textOf((await lookingAt({ home: join(dir, 'there'), folder: join(dir, 'there/.claude'), platform: process.platform }, String(input.key)))!, String(input.id), 1024) }) as CallResult);
    const list = await app.list();
    if (list.is !== 'list') throw new Error(list.why);
    return { machine, app, question: list.question, things: list.things };
  };
  afterEach(() => vi.useFakeTimers());

  const settingsApp = async () => {
    const app = new App(new Machine());
    app.link!.peers.push(MACHINE_SETTINGS_CAPABILITY, MACHINE_CUSTOMIZE_FILES_CAPABILITY, 'rl2.paced');
    const [here, there] = [await looked('here'), await looked('there')];
    app.held = { at: new Date(T0).toISOString(), key: KEY, binding: 'me.keys-1', here, there, beside: beside(here, there) };
    return app;
  };

  it('reads repeated names here like Claude Code, and isolates a later unreadable value from the rest of the list', async () => {
    file('here', 'settings.json', '{"model":"first","model":"last","env":{"A":"PLANTED"}}');
    file('here', 'CLAUDE.md', 'keep');
    const app = await settingsApp();
    const answer = await app.list();
    if (answer.is !== 'list') throw new Error(answer.why);
    expect(answer.things).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'model', setting: expect.objectContaining({ here: 'last' }) }),
      expect.objectContaining({ id: 'A', no: null, ticked: false }),
      expect.objectContaining({ id: 'CLAUDE.md' }),
    ]));
    expect(JSON.stringify(answer)).not.toContain('PLANTED');
    file('here', 'settings.json', '{');
    const changed = await app.list();
    if (changed.is !== 'list') throw new Error(changed.why);
    expect(changed.things.find(({ id }) => id === 'CLAUDE.md')).toMatchObject({ no: null });
    expect(changed.things.find(({ id }) => id === 'A')).toMatchObject({ no: 'form', ticked: false });
  });

  it('offers removal only for the effective setting in settings.json', async () => {
    file('there', 'settings.json', '{"respectGitignore":true}');
    file('there', '../.claude.json', '{"respectGitignore":false,"workflowSizeGuideline":"small"}');
    const app = await settingsApp();
    expect(await app.list({ do: 'setting-remove', id: 'respectGitignore' })).toMatchObject({ is: 'list', things: [{ setting: { there: true } }] });
    expect((await app.list({ do: 'setting-remove', id: 'workflowSizeGuideline' })).is).toBe('none');
  });

  it('pairs hooks only by their script and matcher, and sends additions for the others', async () => {
    for (const side of ['here', 'there'] as const) {
      const here = side === 'here';
      const command = (line: string) => ({ type: 'command', command: line });
      file(side, 'settings.json', JSON.stringify({ hooks: { PreToolUse: [
        { matcher: 'Edit', hooks: [command('python3 ~/bin/' + (here ? 'log' : 'guard') + '.py')] },
        { hooks: [{ type: 'http', url: 'https://' + side + '.example' }] },
        { matcher: here ? 'Bash' : 'Edit', hooks: [command('sh ~/.claude/a.sh')] },
        { matcher: 'PLANTED-shared', hooks: [command('sh ~/.claude/guard.sh ' + side)] },
      ] } }));
      file(side, 'guard.sh', 'same');
      file(side, 'a.sh', 'same');
    }
    const app = await settingsApp();
    const held = app.held!;
    const rows = held.beside.settings.runs;
    expect(rows.map(({ is }) => is)).toEqual(['absent', 'absent', 'absent', 'different', 'extra', 'extra', 'extra']);
    expect(JSON.stringify(held.there)).not.toContain('PLANTED');
    const only = await app.list({ do: 'run-put', id: rows[3]!.id });
    expect(only).toMatchObject({ is: 'list', things: [{ ticked: false, setting: { replacesHook: true } }] });
    expect(JSON.stringify(only)).not.toContain('PLANTED');
    const all = await app.list();
    if (all.is !== 'list') throw new Error(all.why);
    await app.setups.change(MINI, all.question, all.things.map(({ at }) => at));
    expect(app.machine.asked[0]?.items.map(({ was }) => was)).toEqual(['absent', 'absent', 'absent', held.there.look.settings.runs[3]!.mark]);
  });

  it('requires a tick for losing guards, taking messages, loading code and unknown settings, also on a single row', async () => {
    file('here', 'settings.json', JSON.stringify({
      disableAllHooks: true, crossSessionInbound: 'accept', syncClaudeAiPlugins: true,
      unknownChoice: 'PLANTED', disableSkillShellExecution: false, askUserQuestionTimeout: '5m',
      worktree: { bgIsolation: 'none' }, enableAllProjectMcpServers: true,
    }));
    file('there', 'settings.json', JSON.stringify({
      crossSessionInbound: 'hold', syncClaudeAiPlugins: false, disableWorkflows: true,
      permissions: { deny: ['Read'] }, hooks: { PreToolUse: [{ hooks: [{ command: 'guard' }] }] },
    }));
    const app = await settingsApp();
    const answer = await app.list();
    if (answer.is !== 'list') throw new Error(answer.why);
    expect(answer.things).toHaveLength(8);
    expect(answer.things.filter(({ ticked }) => ticked)).toEqual([]);
    expect(JSON.stringify(answer)).not.toContain('PLANTED');
    for (const id of ['disableAllHooks', 'crossSessionInbound', 'unknownChoice', 'askUserQuestionTimeout', 'worktree.bgIsolation', 'enableAllProjectMcpServers']) {
      expect(await app.list({ do: 'setting-put', id }), id).toMatchObject({ things: [{ ticked: false, setting: { wider: true } }] });
    }
    for (const id of ['syncClaudeAiPlugins', 'disableSkillShellExecution']) {
      expect(await app.list({ do: 'setting-put', id }), id).toMatchObject({ things: [{ ticked: false, starts: expect.any(String) }] });
    }
    expect(await app.list({ do: 'setting-remove', id: 'disableWorkflows' })).toMatchObject({ things: [{ ticked: false, starts: expect.any(String) }] });
    for (const thing of [{ do: 'run-remove', id: 'hooks 0' }, { do: 'entry-remove', id: 'permissions.deny extra 0' }, { do: 'setting-remove', id: 'crossSessionInbound' }] as const) {
      expect(await app.list(thing)).toMatchObject({ things: [{ ticked: false, setting: { wider: true } }] });
    }
  });

  it('does not call a pending script absent, even before there is a hook on the other machine', async () => {
    file('here', 'settings.json', '{"hooks":{"Stop":[{"hooks":[{"command":"sh ~/.claude/run.sh"}]}]}}');
    file('here', 'run.sh', 'echo ok');
    const app = await settingsApp();
    const held = app.held!;
    held.there.look.scripts = [{ path: 'run.sh', file: null, unread: true }];
    held.beside = beside(held.here, held.there);
    expect(held.beside.settings.runs).toMatchObject([{ is: 'unknown', file: 'unknown' }]);
    expect((await app.list()).is).toBe('none');
  });

  it.each([
    [7, null, 'setting-put', false], [30, null, 'setting-put', true], [40, null, 'setting-put', true],
    [30, 90, 'setting-put', false], [null, 90, 'setting-remove', false], [null, 7, 'setting-remove', true],
  ] as const)('asks before shortening retention (%s here, %s there, %s)', async (here, there, act, ticked) => {
    const id = 'cleanupPeriodDays';
    if (here !== null) file('here', 'settings.json', JSON.stringify({ [id]: here }));
    if (there !== null) file('there', 'settings.json', JSON.stringify({ [id]: there }));
    const app = await settingsApp();
    if (there === null) expect(await app.list()).toMatchObject({ things: [{ id, ticked }] });
    expect(await app.list({ do: act, id })).toMatchObject({ things: [{ id, ticked }] });
  });

  it('does not preselect the loss of downloaded copies or the ability to undo edits', async () => {
    file('here', 'settings.json', '{"syncClaudeAiPlugins":false,"syncClaudeAiSkills":false,"fileCheckpointingEnabled":false}');
    const app = await settingsApp();
    expect(await app.list()).toMatchObject({ things: [{ ticked: false }, { ticked: false }, { ticked: false }] });
  });

  it.each(['PermissionRequest', 'PreToolUse'])('asks before adding a hook that can grant access on %s', async (event) => {
    file('here', 'settings.json', JSON.stringify({ hooks: { [event]: [{ hooks: [{ type: 'command', command: 'sh ~/.claude/run.sh' }] }] } }));
    file('here', 'run.sh', 'echo ok');
    const app = await settingsApp();
    app.held!.there.look.has.sh = true;
    expect(await app.list()).toMatchObject({ things: [{ ticked: false, lacks: null, setting: { wider: true } }] });
    expect(await app.list({ do: 'run-put', id: 'hooks 0' })).toMatchObject({ things: [{ ticked: false }] });
  });

  it('asks before copying any sign-in helper even when its program is present and its command is plain', async () => {
    const helpers = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh'];
    file('here', 'settings.json', JSON.stringify(Object.fromEntries(helpers.map((id) => [id, 'account-helper']))));
    const app = await settingsApp();
    app.held!.there.look.has['account-helper'] = true;
    expect(await app.list()).toMatchObject({ things: helpers.map(() => ({ ticked: false, lacks: null, setting: { private: false } })) });
  });

  it('compares a linked hook, offers removal or a handler change, but not a script rewrite', async () => {
    const path = 'hooks/notify.sh';
    const setting = (timeout: number) => JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'sh ~/.claude/' + path, timeout }] }] } });
    file('here', 'settings.json', setting(1));
    file('there', 'settings.json', setting(1));
    file('here', path, 'same');
    file('there', '../dot/notify.sh', 'same');
    symlinkSync('../dot', join(dir, 'there/.claude/hooks'));
    const read = async () => {
      const app = await settingsApp();
      const held = app.held!;
      held.there.look = await lookAt({ key: KEY, programs: [], scripts: [path] }, {
        captureEnv: async () => ({ HOME: join(dir, 'there') }), plugins: async () => [], marketplaces: async () => [], manifests: async () => [],
      });
      held.there.look.has.sh = true;
      held.there.look.settings.runs[0]!.found = true;
      held.beside = beside(held.here, held.there);
      return app;
    };
    const same = await read();
    expect(same.held!.beside.settings.runs).toMatchObject([{ is: 'same' }]);
    expect(await same.list({ do: 'run-remove', id: 'hooks 0' })).toMatchObject({ things: [{ no: null }] });
    file('here', 'settings.json', setting(2));
    expect(await (await read()).list()).toMatchObject({ things: [{ do: 'run-put', no: null, setting: { script: null } }] });
    file('here', path, 'different');
    const different = await read();
    expect(different.held!.beside.settings.runs).toMatchObject([{ is: 'different', file: 'different' }]);
    expect(await different.list()).toMatchObject({ things: [{ do: 'run-put', no: 'linked', ticked: false }] });
  });

  it('lists settings by entry, never ticking a grant or exposing a value, and only where offered', async () => {
    file('here', 'settings.json', JSON.stringify({
      permissions: { allow: ['Bash(git *)', 'Read'], ask: ['Write'], deny: ['Edit'], defaultMode: 'auto', additionalDirectories: ['/other'] },
      sandbox: { network: { allowedDomains: ['x.example'], deniedDomains: ['y.example'] } },
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'notinstalled --token PLANTED-hook' }] }] },
      env: { TOKEN: 'PLANTED-variable' }, mine: { key: 'PLANTED-unknown' }, effortLevel: 'high',
    }));
    file('there', 'settings.json', '{"permissions":{"defaultMode":"plan"}}');
    const machine = new Machine();
    const app = new App(machine);
    const [here, there] = [await looked('here'), await looked('there')];
    app.held = { at: new Date(T0).toISOString(), key: KEY, binding: 'me.keys-1', here, there, beside: beside(here, there) };
    expect(await app.list()).toEqual({ is: 'none', why: 'nothing' });
    app.link!.peers.push(MACHINE_SETTINGS_CAPABILITY, MACHINE_CUSTOMIZE_FILES_CAPABILITY);
    const answer = await app.list();
    if (answer.is !== 'list') throw new Error(answer.why);
    expect(JSON.stringify(answer)).not.toContain('PLANTED');
    expect(answer.things).toHaveLength(12);
    const ticked = answer.things.filter((line) => line.ticked);
    expect(ticked.map((each) => each.setting?.here).sort()).toEqual(['Edit', 'Write', 'high', 'y.example']);
    const token = answer.things.find((each) => each.id === 'TOKEN')!;
    await app.setups.change(MINI, answer.question, [...ticked.map(({ at }) => at), token.at]);
    expect(JSON.stringify(machine.asked)).toContain('PLANTED-variable');
    expect(JSON.stringify(machine.asked)).not.toMatch(/PLANTED-unknown|PLANTED-hook/);
    expect(readFileSync(join(dir, MACHINE_SETUPS_FILE), 'utf8')).not.toContain('PLANTED');
  });

  it('offers only portable MAWS choices, never sending a chat address that can hold a key', async () => {
    const machine = new Machine();
    const app = new App(machine);
    app.link!.peers.push(MACHINE_SETTINGS_CAPABILITY, MACHINE_CUSTOMIZE_FILES_CAPABILITY);
    const [here, there]: [Customized, Customized] = [await looked('here'), await looked('there')];
    const own = { settings: machineSettingsDefaults(), version: 1 };
    own.settings.engine.mcpServers.push({ name: 'places', type: 'http', url: 'https://map.example/mcp' }, { name: 'private', type: 'http', url: 'https://secret.example/?key=PLANTED' });
    const other = machineSettingsDefaults();
    own.settings.engine.launchProfile.hooks = 'none';
    other.engine.launchProfile.hooks = 'user';
    other.engine.binaryPath = '/private/bin/claude';
    other.engine.memoryBudgetMiB = 9999;
    other.sessions.archiveInactiveDays = own.settings.sessions.archiveInactiveDays === 7 ? 14 : 7;
    here.maws = mawsOf(own, marksUnder(KEY));
    there.maws = mawsOf({ settings: other, version: 1 }, marksUnder(KEY));
    app.held = { at: new Date(T0).toISOString(), key: KEY, binding: 'me.keys-1', here, there, own, beside: beside(here, there) };
    expect(await app.list({ do: 'maws-set', id: 'hooks' })).toMatchObject({ things: [{ ticked: false, setting: { wider: true } }] });
    const answer = await app.list();
    if (answer.is !== 'list') throw new Error(answer.why);
    expect(answer.things.map(({ id }) => id).sort()).toEqual(['archiveDays', 'hooks', 'places', 'private']);
    expect(JSON.stringify(answer)).not.toContain('PLANTED');
    const which = (id: string) => answer.things.find((each) => each.id === id)!.at;
    expect(await app.setups.change(MINI, answer.question, [which('private')])).toMatchObject({ is: 'refused' });
    await app.setups.change(MINI, answer.question, [which('places'), which('archiveDays')]);
    expect(machine.asked[0]?.items).toMatchObject([{ do: 'chat-put', id: 'places', url: 'https://map.example/mcp' }, { do: 'maws-set', id: 'archiveDays' }]);
    expect(JSON.stringify(machine.asked)).not.toContain('PLANTED');
  });

  it('stages a hook’s script by its mark and changes nothing if it changed here', async () => {
    const script = 'hooks/notify.sh';
    file('here', 'settings.json', JSON.stringify({ hooks: { Stop: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'sh ~/.claude/hooks/notify.sh' }] }] } }));
    file('here', script, 'echo ok');
    const machine = new Machine();
    const app = new App(machine);
    app.link!.peers.push(MACHINE_SETTINGS_CAPABILITY, MACHINE_CUSTOMIZE_FILES_CAPABILITY, 'rl2.paced');
    const [here, there] = [await looked('here'), await looked('there')];
    there.look.has.sh = true;
    app.held = { at: new Date(T0).toISOString(), key: KEY, binding: 'me.keys-1', here, there, beside: beside(here, there) };
    const first = await app.list();
    expect(first).toMatchObject({ is: 'list', things: [{ do: 'run-put', ticked: true, setting: { script, event: 'Stop' } }] });
    if (first.is !== 'list') throw new Error(first.why);
    file('here', script, 'echo other');
    expect(await app.setups.change(MINI, first.question, [0])).toEqual({ is: 'refused', why: 'here-changed' });
    expect(machine.staged).toHaveLength(0);
    file('here', script, 'echo ok');
    await app.setups.change(MINI, await app.question(), [0]);
    expect(machine.staged.map(String)).toEqual(['echo ok']);
    expect(machine.asked[0]?.items[0]).toMatchObject({ do: 'run-put', script: { path: script, was: 'absent', size: 7 }, bundle: { from: 0 } });
  });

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
    await app.setups.changing(MINI, { question });
    expect(await pressed).toEqual({ is: 'refused', why: 'step-up-cancelled' });
    expect(machine.asked).toEqual([]);
  });

  it('Cancel still withdraws the list in flight after another window previews a different question', async () => {
    file('here', 'CLAUDE.md', 'mine');
    const { machine, app, question } = await start();
    const touch = vi.fn(() => true);
    app.confirming = touch;
    const pressed = app.setups.change(MINI, question, [0]);
    const preview = await app.question();
    expect(preview).not.toBe(question);
    await app.setups.changing(MINI, { question });
    expect(await pressed).toEqual({ is: 'refused', why: 'step-up-cancelled' });
    expect(touch).not.toHaveBeenCalled();
    expect(machine.asked).toEqual([]);
    expect((await app.setups.change(MINI, preview, [0])).is).not.toBe('refused');
    expect(touch).toHaveBeenCalledTimes(1);
  });

  it('does not ask for a touch after Cancel while the last file part awaits its answer', async () => {
    file('here', 'CLAUDE.md', 'mine');
    const { machine, app, question } = await start();
    const touch = vi.fn(() => true);
    app.confirming = touch;
    const hear = machine.hear.bind(machine);
    machine.hear = (message) => {
      const answer = hear(message);
      if (machine.staged.length > 0) void app.setups.changing(MINI, { question });
      return answer;
    };
    expect(await app.setups.change(MINI, question, [0])).toEqual({ is: 'refused', why: 'step-up-cancelled' });
    expect(touch).not.toHaveBeenCalled();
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

  it('withholds a local key from both texts and sends it privately only after its own tick', async () => {
    file('here', 'CLAUDE.md', 'Use ghp_' + 'a1'.repeat(18));
    file('there', 'CLAUDE.md', 'ordinary');
    const { machine, app, question } = await start();
    expect(await app.setups.both(MINI, question, 0)).toEqual({ is: 'none', why: 'key-here' });
    expect(await app.setups.change(MINI, question, [0])).toEqual({ is: 'refused', why: 'changed' });
    expect(machine.staged).toEqual([]);
    machine.ends = [DONE];
    expect((await app.setups.change(MINI, question, [0], [{ at: 0, name: 'CLAUDE.md' }])).is).not.toBe('refused');
    expect(machine.asked[0]!.items).toMatchObject([{ do: 'text-put', private: true }]);
  });

  it('of a machine that takes none of these, there are none in its list', async () => {
    file('here', 'CLAUDE.md', 'mine');
    const { app } = await start();
    app.link!.peers = [MACHINE_CUSTOMIZE_CAPABILITY];
    expect(await app.list()).toEqual({ is: 'none', why: 'nothing' });
  });
});

describe('connectors', () => {
  const SECRET = 'PLANTED-header';
  const URL_ = 'https://mcp.linear.app/mcp';
  const mark = marksUnder(KEY);
  function withConnectors(app: App, theirs: Record<string, Record<string, unknown>>): App {
    const rows = (all: Record<string, Record<string, unknown>>) => ({ read: true, rows: Object.entries(all).map(([id, entry]) => connectorRow('connector', id, entry, mark)) });
    const [here, there] = [side([]), side([])];
    here.look.connectors = rows({ linear: { type: 'http', url: URL_, headers: { Authorization: SECRET } } });
    there.look.connectors = rows(theirs);
    app.held = { at: new Date(T0).toISOString(), key: KEY, binding: 'me.keys-1', here, there, beside: beside(here, there) };
    app.connectors = [{ id: 'linear', word: connectorWord(mark, here.look.connectors.rows[0]), entry: { type: 'http', url: URL_, headers: [{ name: 'Authorization', value: SECRET }] } }];
    app.link!.peers.push(MACHINE_CONNECTORS_CAPABILITY);
    return app;
  }

  it('a value goes only by its own tick or as it was typed, and is in no answer and no record', async () => {
    const app = withConnectors(new App(new Machine()), {});
    app.machine.ends = [DONE];
    const list = await app.list();
    expect(list).toMatchObject({ is: 'list', things: [{ do: 'connector-add', id: 'linear', ticked: true, from: 'mcp.linear.app/mcp', options: [{ name: 'header Authorization', is: 'either' }] }] });
    const change = async (options: Given[]) => {
      const answering = app.setups.change(MINI, await app.question(), [0], options);
      await settle();
      return ChangeAnswerSchema.parse(await answering);
    };
    await change([]);
    expect(app.machine.asked.at(-1)!.items).toEqual([{ do: 'connector-add', id: 'linear', was: 'absent', entry: { type: 'http', url: URL_, headers: [] } }]);
    expect(await app.changing()).toMatchObject({ things: [{ asks: true, end: DONE }] });
    await change([{ at: 0, name: 'header Authorization' }]);
    expect(app.machine.asked.at(-1)!.items).toMatchObject([{ entry: { headers: [{ name: 'Authorization', value: SECRET }] } }]);
    await change([{ at: 0, name: 'header Authorization', value: 'typed' }]);
    expect(app.machine.asked.at(-1)!.items).toMatchObject([{ entry: { headers: [{ name: 'Authorization', value: 'typed' }] } }]);
    expect(await change([{ at: 0, name: 'header Other' }])).toEqual({ is: 'refused', why: 'changed' });
    expect(JSON.stringify([list, await app.changing(), app.logs]) + readFileSync(file(), 'utf8')).not.toMatch(/PLANTED|typed/);
  });

  it('one that can’t go is ticked nowhere and holds nothing else up, and a press for one that is another thing by now is looked at anew', async () => {
    const app = withConnectors(new App(new Machine()), {});
    app.connectors = [{ ...app.connectors[0]!, entry: null }];
    expect(await app.list()).toMatchObject({ things: [{ id: 'linear', no: 'form', ticked: false }] });
    expect(await app.list({ do: 'connector-add', id: 'linear' })).toMatchObject({ things: [{ id: 'linear', no: 'form', ticked: false }] });
    const meanwhile = withConnectors(new App(new Machine()), { linear: { type: 'http', url: 'https://theirs.example/mcp' } });
    expect(await meanwhile.list({ do: 'connector-add', id: 'linear' })).toEqual({ is: 'none', why: 'look' });
  });

  it('is offered to no machine that takes none, and one changed here since is looked at anew', async () => {
    const app = withConnectors(new App(new Machine()), {});
    app.connectors = [{ ...app.connectors[0]!, word: 'A'.repeat(22) }];
    expect(await app.list()).toEqual({ is: 'none', why: 'look' });
    app.link!.peers.pop();
    expect(await app.list()).toEqual({ is: 'none', why: 'nothing' });
  });

  it('a sign-in’s page opens once this Mac can hear what it comes back with, and is written down nowhere', async () => {
    const machine = new Machine();
    machine.how = 'silent';
    const theirs = { linear: { type: 'http', url: URL_ } };
    const app = withConnectors(new App(machine), theirs);
    const list = await app.list({ do: 'connector-signin', id: 'linear' });
    expect(list).toMatchObject({ things: [{ do: 'connector-signin', id: 'linear', from: 'mcp.linear.app' }] });
    machine.far = { known: true, ends: [], at: 0 };
    vi.useRealTimers(); // it listens on this machine for a while
    const other = createServer().listen(0, '127.0.0.1');
    await once(other, 'listening');
    const back = `http://localhost:${(other.address() as AddressInfo).port}/callback`;
    const url = `https://sign.example/authorize?redirect_uri=${encodeURIComponent(back)}&state=s`;
    app.link!.answers.set(MACHINE_CUSTOMIZING_CALL, () => ({ ok: true, output: { ...(machine.far as object), visit: { url, back } } }) as CallResult);
    const answer = await app.setups.change(MINI, (list as { question: string }).question, [0]);
    expect(answer).toEqual({ is: 'sent', op: expect.any(String) });
    await expect.poll(async () => (await app.changing())?.visit).toBe('port');
    expect(app.opened).toEqual([]);
    await new Promise((resolve) => other.close(resolve));
    const { sent } = (await app.changing())!;
    expect(ChangingSchema.parse(await app.setups.changing(MINI, { open: sent })).visit).toBe('open');
    expect(app.opened).toEqual([url]);
    app.quit();
    expect(readFileSync(file(), 'utf8')).not.toContain('sign.example');
  });
});
