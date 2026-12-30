// Another machine's setup from elsewhere than its own page (RW10 G11, P6): what a thing's page says of the person's other
// machines, "On" in the sheet that adds one, what came of the press for each, and Discover for a machine.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MACHINE_CUSTOMIZE_CAPABILITY } from '@shared/customized/act';
import { MACHINE_CONNECTORS_CAPABILITY } from '@shared/customized/act-connectors';
import { MACHINE_CUSTOMIZE_FILES_CAPABILITY } from '@shared/customized/act-files';
import { beside, type Beside } from '@shared/customized/beside';
import { MACHINE_CUSTOMIZED_CAPABILITY } from '@shared/customized/contract';
import type { ChangeAnswer, Changing, ListAnswer, Listed } from '@shared/customized/list';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { CatalogItem } from '@shared/ipc/schema/catalog';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { MACHINE_SAYS_CAPABILITY, NEEDS } from '@shared/machine/says';
import { twoSetups } from '../../../../../test/support/customized';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { ConnectorSheet } from '../../customize/connectors/ConnectorSheet';
import { connectorAddOf } from '../../customize/connectors/present';
import { item } from '../../customize/discover/test-items';
import { leavePage } from '../../projects/open';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { resetShellStores } from '../../test-support/shell-stores';
import { ManageProvider } from '../../widgets/plugins/manage';
import { AddPage } from './AddPage';
import { listOf } from './ChangeSheet';
import { useOn } from './on';
import { ON, whereOf } from './on-words';
import { OnMachines, useOwnMachines } from './OnMachines';
import { freshLook, lookAt, useLooks } from './looks';
import { SentSheet } from './Sent';
import { closeSending, useSending } from './sending';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const AT = new Date(NOW).toISOString();
const MINI = 'MiniMachineRef00000000' as MachineRef;
const ALL = [MACHINE_SAYS_CAPABILITY, MACHINE_CUSTOMIZED_CAPABILITY, MACHINE_CUSTOMIZE_CAPABILITY, MACHINE_CUSTOMIZE_FILES_CAPABILITY, MACHINE_CONNECTORS_CAPABILITY];
const machine = (name: string, ref: MachineRef, more: Partial<MachineState> = {}): MachineState => ({
  ref, name, bound: 'owner', setupChannel: 1, local: false, state: 'up', since: AT, generation: 1, owner: true, mine: true, rights: ['spawn', 'shell', 'machine-admin'], capabilities: ALL, build: '1.4.2+b',
  said: { heard: { at: AT, live: true, may: { chat: true, terminal: true, folder: true, manage: true }, facts: { platform: 'darwin', needs: NEEDS, parts: { maws: { is: 'ok', version: '1.4.2' }, chats: { is: 'ok' }, claude: { is: 'ok', looked: AT } } } } }, ...more,
});
const studio = (more: Partial<MachineState> = {}) => machine('studio', OTHER_MACHINE, more);
const mini = (more: Partial<MachineState> = {}) => machine('mini', MINI, more);
const AWAY: Partial<MachineState> = { state: 'down', capabilities: undefined, rights: undefined, build: undefined };
const roster = (...machines: MachineState[]) => act(() => useMachines.getState().applyRoster(machines));
const drawn = (): Beside => { const { here, there } = twoSetups(NOW); return beside(here, there); };
const line = (over: Partial<Listed> = {}): Listed => ({ do: 'plugin-add', id: 'map-review@cartographers', at: 0, group: 'asked', ticked: true, from: 'github.com/cartographers/maps', runs: ['hooks', 'servers'], needs: [], options: [], starts: null, lacks: null, versions: null, on: false, command: null, no: null, ...over });

let fake: ReturnType<typeof fakeClient>;
let read: () => unknown;
let list: (input: { machine: MachineRef }) => ListAnswer | Promise<ListAnswer>;
let change: (input: { machine: MachineRef; question: string }) => ChangeAnswer | Promise<ChangeAnswer>;
let last: Map<MachineRef, Changing>;
let catalog: CatalogItem[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  resetShellStores();
  list = ({ machine }) => ({ is: 'list', question: `q ${machine}`, things: [line()] });
  change = () => ({ is: 'sent', op: 'sent-op' });
  last = new Map();
  catalog = [];
  read = () => ({ is: 'read', at: new Date().toISOString(), beside: drawn() });
  fake = fakeClient({
    'customization.beside': () => read(),
    'customization.list': (input: { machine: MachineRef }) => list(input),
    'customization.change': (input: { machine: MachineRef; question: string }) => change(input),
    'customization.changing': (input: { machine: MachineRef }) => last.get(input.machine) ?? null,
    'catalog.home': () => ({ featured: null, shelves: [], categories: [], total: catalog.length }),
    'catalog.query': () => ({ items: catalog, nextCursor: null, total: catalog.length, restarted: false }),
    'catalog.item': ({ id }: { id: string }) => catalog.find((each) => each.id === id),
    'catalog.sources': [],
    'catalog.icon': { dataUrl: null },
  });
  const client = fake.client as unknown as PreloadBridge;
  window.maws = { ...client, invoke: async (...asked: Parameters<typeof client.invoke>) => { const answer = await client.invoke(...asked); return answer.ok ? { ...answer, value: await answer.value } : answer; } } as unknown as PreloadBridge; // one that is answered later
});
afterEach(() => {
  cleanup();
  closeSending();
  vi.useRealTimers();
  useLooks.setState(useLooks.getInitialState(), true);
  useMachines.setState({ roster: 'unread', whole: false, machines: new Map(), loaded: new Set(), left: new Map() });
  delete (window as { maws?: PreloadBridge }).maws;
});
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); await new Promise((resolve) => setTimeout(resolve, 0)); });
const press = async (name: string | RegExp) => { fireEvent.click(screen.getByRole('button', { name })); await settle(); };
const askedOf = (name: Parameters<typeof fake.invoked>[0]) => (fake.invoked(name) as { machine: MachineRef }[]).map(({ machine }) => (machine === MINI ? 'mini' : 'studio'));

describe('what is said of one thing', () => {
  it('is what that machine’s page says, and nothing where it couldn’t be read', () => {
    const both = drawn();
    const says = (kind: 'plugin' | 'skill' | 'connector', id: string) => { const { has, words } = whereOf(both, { kind, id }, 'studio', NOW); return `${String(has)}: ${words}`; };
    expect(says('plugin', 'map-review@cartographers')).toBe(`false: ${ON.absent}`);
    expect(says('plugin', 'nobody@knows-it')).toBe(`false: ${ON.absent}`);
    expect(says('plugin', 'sheet-export@tide-tools')).toBe(`true: ${ON.has}`);
    expect(says('plugin', 'code-review@claude-plugins-official')).toBe('true: 1.2.0, here 1.4.0');
    expect(says('plugin', 'hookify@claude-plugins-official')).toMatch(/^true: the same/);
    expect(says('skill', 'survey-import')).toBe('true: differs in 2 files');
    expect(says('connector', 'linear')).toBe(`false: ${ON.absent}`);
    const unread: Beside = { ...both, plugins: { ...both.plugins, read: { here: true, there: false }, rows: [] } };
    expect(whereOf(unread, { kind: 'plugin', id: 'x@y' }, 'studio', NOW)).toEqual({ has: null, words: ON.unread });
  });
});

describe('a thing’s own page', () => {
  const what = { kind: 'plugin', id: 'map-review@cartographers' } as const;
  const row = (name: string) => document.querySelector<HTMLElement>(`[data-on-machine="${name}"]`)!;

  it('has nothing of this where the person has no other machine of their own', () => {
    roster(studio({ mine: undefined }));
    const { container } = render(<OnMachines what={what} />);
    expect(container.innerHTML).toBe('');
  });

  it('claims nothing and asks no machine until it is pressed; then those that can answer say what they have', async () => {
    roster(studio(), mini({ ...AWAY }));
    render(<OnMachines what={what} />);
    await settle();
    expect(row('studio').textContent).toContain(ON.unseen);
    expect(row('mini').textContent).toContain(ON.away);
    expect(within(row('studio')).queryByRole('button', { name: /Add/ })).toBeNull();
    expect(askedOf('customization.beside')).toEqual([]);
    await press(ON.look);
    expect(askedOf('customization.beside')).toEqual(['studio']);
    expect(row('studio').textContent).toContain(ON.absent);
    vi.setSystemTime(NOW + 5 * 60_000);
    roster(studio(), mini({ ...AWAY })); // anything that draws it again
    cleanup();
    render(<OnMachines what={what} />);
    expect(row('studio').textContent, 'with the time of the look').toMatch(/doesn’t have it, as of \d/);
    expect(askedOf('customization.beside'), 'and no look by itself').toEqual(['studio']);
  });

  it('adds it there through that machine’s own question, after a new look where the last one is old', async () => {
    roster(studio());
    render(<OnMachines what={what} />);
    await press(ON.look);
    vi.setSystemTime(NOW + 5 * 60_000);
    cleanup();
    render(<OnMachines what={what} />);
    await press('Add map-review on studio');
    expect(fake.invoked('customization.beside')).toHaveLength(2);
    expect(fake.invoked('customization.list')).toEqual([{ machine: OTHER_MACHINE, look: new Date(NOW + 5 * 60_000).toISOString(), of: { do: 'plugin-add', id: what.id } }]);
    const sheet = screen.getByRole('dialog');
    expect(sheet.textContent).toContain('studio');
    expect(sheet.textContent).toContain('github.com/cartographers/maps');
    last.set(OTHER_MACHINE, { op: 'other-window', sent: AT, stands: 'over', over: AT, things: [{ do: 'plugin-add', id: what.id, end: { is: 'done' } }], now: null, stopping: false, also: [] });
    fireEvent.click(within(sheet).getByRole('button', { name: /Add|studio/ }));
    await settle();
    expect(fake.invoked('customization.change')).toEqual([{ machine: OTHER_MACHINE, question: `q ${OTHER_MACHINE}`, ticked: [0] }]);
    expect(row('studio').textContent).toContain(ON.unknown);
    expect(fake.invoked('customization.changing').at(-1)).toMatchObject({ op: 'sent-op' });
  });

  it('says of an older machine that it needs a newer MAWS, and doesn’t ask it', async () => {
    roster(studio({ capabilities: [MACHINE_SAYS_CAPABILITY] }));
    render(<OnMachines what={what} />);
    await press(ON.look);
    expect(row('studio').textContent).toContain('newer MAWS');
    expect(askedOf('customization.beside')).toEqual([]);
  });

  it('drops a look with ownership, even when the same binding returns before the answer', async () => {
    const entry = studio({ bound: 'mine' });
    roster(entry);
    let finish!: (answer: unknown) => void;
    read = () => new Promise((done) => void (finish = done));
    const pending = freshLook(entry);
    roster(studio({ mine: undefined }));
    roster(entry);
    expect(useLooks.getState().out.has(OTHER_MACHINE)).toBe(false);
    finish({ is: 'read', at: AT, beside: drawn() });
    expect(await pending).toBe('gone');
    expect(useLooks.getState().seen.size).toBe(0);
  });

  it('shares one pending look between the machine page and a sheet for the same owner', async () => {
    const entry = studio();
    roster(entry);
    let finish!: (answer: unknown) => void;
    const pending = new Promise((done) => void (finish = done));
    read = () => pending;
    const page = lookAt(OTHER_MACHINE);
    roster(studio()); // an ordinary roster update
    const sheet = freshLook(entry);
    const answer = { is: 'read', at: AT, beside: drawn() };
    finish(answer);
    expect(await page).toEqual(answer);
    expect(await sheet).toEqual(answer);
    expect(askedOf('customization.beside')).toEqual(['studio']);
    expect(useLooks.getState().out.size).toBe(0);
  });

  it('an old failure cannot finish a newer look or erase the next owner’s comparison', async () => {
    roster(studio({ bound: 'first' }));
    const finish: ((answer: unknown) => void)[] = [];
    read = () => new Promise((done) => void finish.push(done));
    const old = lookAt(OTHER_MACHINE);
    roster(studio({ bound: 'second' }));
    const middle = lookAt(OTHER_MACHINE);
    finish[0]!({ is: 'unread', why: 'gone' });
    await old;
    expect(useLooks.getState().out.has(OTHER_MACHINE)).toBe(true);
    roster(studio({ bound: 'third' }));
    const last = lookAt(OTHER_MACHINE);
    finish[2]!({ is: 'read', at: AT, beside: drawn() });
    await last;
    finish[1]!({ is: 'unread', why: 'gone' });
    await middle;
    expect(useLooks.getState().seen.get(OTHER_MACHINE)?.under).toBe('third');
    expect(useLooks.getState().why.size).toBe(0);
  });

  it('forgets what was seen with the right to it', async () => {
    roster(studio({ bound: 'one' }));
    render(<OnMachines what={what} />);
    await press(ON.look);
    roster(studio({ bound: 'another' }));
    expect(row('studio').textContent).toContain(ON.unseen);
    expect(useLooks.getState().seen.size).toBe(0);
  });
});

describe('“On” in the sheet that adds a thing', () => {
  const what = { kind: 'plugin', id: 'map-review@cartographers' } as const;
  function Adds({ project = false }: { project?: boolean }) {
    const on = useOn({ what, catalog: 'item', name: 'map-review', project });
    return (
      <QueryClientProvider client={new QueryClient()}><ManageProvider value={{ cwd: '', ops: { entries: new Map(), run: async () => null, cancel: () => {} }, ask: () => {}, reloadMods: null }}>
        {on.field}
        <button type="button" disabled={!on.ready} onClick={() => on.begin()}>{on.label ?? 'Add'}</button>
        <SentSheet />
      </ManageProvider></QueryClientProvider>
    );
  }
  const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: new RegExp(`^${name}`) });
  const tick = async (name: string) => { fireEvent.click(box(name)); await settle(); };
  const sent = (name: string) => document.querySelector<HTMLElement>(`[data-sent-to="${name}"]`)!;

  it('isn’t there without another machine of the person’s, and the button is the sheet’s own', () => {
    roster(studio({ mine: undefined }));
    render(<Adds />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', false);
  });

  it('keeps This Mac unticked even when the last other machine goes away', async () => {
    roster(studio());
    render(<Adds />);
    await tick('This Mac');
    await tick('studio');
    roster();
    expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', true);
    expect(box('This Mac').checked).toBe(false);
    await tick('This Mac');
    expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', false);
  });

  it('forgets a preview and its tick on rebind and on losing a machine, even with an answer out', async () => {
    roster(studio({ bound: 'first' }));
    render(<Adds />);
    await tick('studio');
    expect(document.querySelector('[data-on-line]')).toBeTruthy();
    const second = studio({ bound: 'second' });
    roster(second);
    expect(box('studio').checked).toBe(false);
    expect(document.querySelector('[data-on-line]')).toBeNull();
    let finish!: (answer: ListAnswer) => void;
    list = () => new Promise<ListAnswer>((done) => void (finish = done));
    await tick('studio');
    roster();
    roster(second);
    finish({ is: 'list', question: 'old', things: [line()] });
    await settle();
    expect(box('studio').checked).toBe(false);
    expect(document.querySelector('[data-on-line]')).toBeNull();
  });

  it('says why a machine can’t be ticked, and names those that aren’t the person’s', () => {
    roster(mini({ ...AWAY }), studio({ capabilities: [MACHINE_SAYS_CAPABILITY] }), machine('shop', 'ShopMachineRef00000000' as MachineRef, { mine: undefined }));
    render(<Adds />);
    expect([box('mini').disabled, box('studio').disabled, box('This Mac').disabled]).toEqual([true, true, false]);
    expect(document.body.textContent).toContain(ON.awayLater);
    expect(document.body.textContent).toContain('newer MAWS');
    expect(document.body.textContent).toContain(ON.ownersOnly(['shop']));
    expect(screen.queryByRole('checkbox', { name: /shop/ })).toBeNull();
    expect(askedOf('customization.beside')).toEqual([]);
  });

  it('shows what each would be asked for as it is ticked, the same of two once, and sends just that', async () => {
    roster(studio(), mini());
    render(<Adds project />);
    await tick('studio');
    await tick('mini');
    expect(askedOf('customization.beside')).toEqual(['studio', 'mini']);
    expect(fake.invoked('customization.list')).toEqual([OTHER_MACHINE, MINI].map((machine) => ({ machine, look: AT, of: { do: 'plugin-add', id: what.id }, catalog: 'item', on: { bound: 'owner', channel: 1 } })));
    const lines = document.querySelectorAll('[data-on-line]');
    expect([...lines].map((each) => each.textContent)).toEqual([expect.stringMatching(/^studio, mini: .*github\.com\/cartographers\/maps.*hooks and a server/)]);
    expect(document.body.textContent).toContain(ON.forAll(['studio', 'mini']));
    expect(fake.invoked('customization.change')).toEqual([]);
    await press('Add to 3 machines');
    expect(fake.invoked('customization.change')).toEqual([OTHER_MACHINE, MINI].map((machine) => ({ machine, question: `q ${machine}`, ticked: [0] })));
    expect(sent('This Mac')).toBeTruthy();
    expect(sent('studio').textContent).toContain(ON.unknown);
  });

  it.each(['missing', 'another', 'refused'])('asks about the operation that left, never a later press of the same button: %s', async (which) => {
    roster(studio());
    if (which !== 'missing') last.set(OTHER_MACHINE, {
      op: which === 'another' ? 'later' : 'sent-op', stands: 'over', sent: AT, over: AT, now: null, stopping: false, also: [],
      ...(which === 'refused' && { refused: 'read-only' }),
      things: [{ do: 'plugin-add', id: what.id, end: { is: which === 'another' ? 'done' : 'not-begun' } }],
    });
    render(<Adds />);
    await tick('This Mac');
    await tick('studio');
    await press('Add to studio');
    expect(sent('studio').textContent).toMatch(which === 'refused' ? /read-only/ : /isn’t known/);
    expect(sent('studio').textContent).not.toContain(ON.going);
    expect(fake.invoked('customization.changing').at(-1)).toMatchObject({ machine: OTHER_MACHINE, bound: 'owner', op: 'sent-op' });
  });

  it('tells this Mac’s end like the others’, and that it goes on only while one does', () => {
    const op = (state: unknown) => new Map([['op', { opId: 'op', request: { action: 'install', scope: 'user', target: what.id, input: { plugin: what.id, scope: 'user' } }, state }]]) as never;
    const shown = (state: unknown) => (
      <QueryClientProvider client={new QueryClient()}><ManageProvider value={{ cwd: '', ops: { entries: op(state), run: async () => null, cancel: () => {} }, ask: () => {}, reloadMods: null }}><SentSheet /></ManageProvider></QueryClientProvider>
    );
    useSending.setState({ now: { name: 'map-review', here: 'op', rows: [] } });
    const drawn = render(shown({ phase: 'working', opId: 'op', line: null, reloading: false }));
    expect(document.body.textContent).toContain(ON.goesOn);
    drawn.rerender(shown({ phase: 'done', event: { opId: 'op', phase: 'done', outcome: { ok: true, result: { message: 'Successfully installed plugin: map-review' } } } }));
    expect(sent('This Mac').textContent).toBe(`This Mac${ON.added}`);
    expect(document.body.textContent).not.toContain(ON.goesOn);
  });

  it('asks one machine after another, and one that isn’t confirmed holds up no other and can be asked again', async () => {
    roster(studio(), mini());
    let answers: ((answer: ChangeAnswer) => void)[] = [];
    change = () => new Promise((resolve) => void answers.push(resolve));
    render(<Adds />);
    await tick('This Mac');
    expect(screen.getByRole('button', { name: 'Add' }), 'nothing is ticked').toHaveProperty('disabled', true);
    await tick('studio');
    expect(screen.getByRole('button', { name: 'Add to studio' })).toBeTruthy();
    await tick('mini');
    await press('Add to 2 machines');
    expect(sent('This Mac')).toBeNull();
    expect([sent('studio').textContent, sent('mini').textContent]).toEqual([expect.stringContaining(ON.asks('studio')), expect.stringContaining(ON.waits)]);
    expect(askedOf('customization.change')).toEqual(['studio']);
    const next = async (answer: ChangeAnswer) => { answers.shift()!(answer); await settle(); };
    await next({ is: 'refused', why: 'step-up-cancelled' });
    expect(askedOf('customization.change')).toEqual(['studio', 'mini']);
    last.set(MINI, { op: 'sent-op', sent: AT, stands: 'over', over: AT, things: [{ do: 'plugin-add', id: what.id, end: { is: 'done' } }], now: null, stopping: false, also: [] });
    await next({ is: 'sent', op: 'sent-op' });
    expect(within(sent('mini')).getByRole('button', { name: ON.see('mini') })).toBeTruthy();
    expect(within(sent('mini')).queryByText(ON.going)).toBeNull();
    fireEvent.click(within(sent('studio')).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(askedOf('customization.change')).toEqual(['studio', 'mini', 'studio']);
    await next({ is: 'refused', why: 'offline' });
    expect(sent('studio').textContent).toContain('studio');
    expect(within(sent('studio')).queryByRole('button', { name: 'Try again' })).toBeNull();
    answers = [];
  });

  it('goes on with the others where what tells of it was closed', async () => {
    roster(studio(), mini());
    let first: (answer: ChangeAnswer) => void = () => {};
    change = ({ machine }) => (machine === OTHER_MACHINE ? new Promise((resolve) => void (first = resolve)) : { is: 'sent', op: 'sent-op' });
    const { unmount } = render(<Adds />);
    await tick('studio');
    await tick('mini');
    await press('Add to 3 machines');
    unmount();
    first({ is: 'sent', op: 'sent-op' });
    await settle();
    expect(askedOf('customization.change')).toEqual(['studio', 'mini']);
  });

  it('says why one that was ticked can’t have it, and it isn’t among those that go', async () => {
    roster(studio());
    list = () => ({ is: 'list', question: 'q', things: [line({ no: 'folder', ticked: false })] });
    render(<Adds />);
    await tick('studio');
    expect(box('studio').checked).toBe(false);
    expect(document.body.textContent).toContain('Its marketplace is a folder of this Mac, which studio doesn’t have');
    expect(screen.getByRole('button', { name: 'Add' })).toHaveProperty('disabled', false);
  });

  it('can’t be ticked where the last look saw it there', async () => {
    roster(studio());
    render(<Adds />);
    await act(async () => void useLooks.setState({ seen: new Map([[OTHER_MACHINE, { read: { is: 'read', at: AT, beside: { ...drawn(), plugins: { ...drawn().plugins, rows: drawn().plugins.rows.map((row) => (row.id === what.id ? { ...row, is: 'same' as const, there: row.here } : row)) } } }, at: NOW, under: 'owner' }]]) }));
    expect(box('studio').disabled).toBe(true);
    expect(document.body.textContent).toContain(ON.already);
  });
});

describe('a connector’s sheet', () => {
  async function fixed() {
    roster(studio(), mini());
    const gauge = item({ id: 'gauge-item', kind: 'connector', name: 'Gauge', install: { kind: 'connector', name: 'gauge', url: 'https://north.example/mcp', urlPattern: null, urlOptions: [], transport: 'sse', authPosture: 'auth_required' } as never });
    list = () => ({ is: 'list', question: 'q', things: [line({ do: 'connector-add', id: 'gauge' })] });
    render(<><ConnectorSheet request={connectorAddOf(gauge)!} env={{ cwd: '/p', runCwd: '/p', engine: { state: 'ready', env: { binary: '/engine/claude', configHome: '/cfg', globalConfig: '/cfg/.claude.json' } }, configured: { state: 'read', servers: [] }, retryServers: () => {} } as never} onConfirm={vi.fn()} onClose={vi.fn()} /><SentSheet /></>);
    for (const name of [/^This Mac/, /^studio/, /^mini/]) {
      fireEvent.click(screen.getByRole('checkbox', { name }));
      await settle();
    }
    await press('Add to 2 machines');
  }

  it.each(['new owner', 'lost channel', 'left and returned'])('never follows the second machine to a replacement while waiting: %s', async (why) => {
    let answer!: (value: ChangeAnswer) => void;
    change = () => new Promise((done) => void (answer = done));
    await fixed();
    expect(askedOf('customization.change')).toEqual(['studio']);
    if (why === 'left and returned') roster(studio());
    roster(studio(), mini(why === 'new owner' ? { bound: 'second' } : why === 'lost channel' ? { setupChannel: 2 } : {}));
    answer({ is: 'refused', why: 'offline' });
    await settle();
    expect(askedOf('customization.change')).toEqual(['studio']);
    expect(askedOf('customization.list')).toEqual(['studio']);
    if (why !== 'lost channel') expect(document.querySelector('[data-sent-to="mini"]')).toBeNull();
  });

  it('pins the fixed address and transport on the first look and its refresh and drops retry on rebind', async () => {
    let again = true;
    change = () => ({ is: 'refused', why: 'step-up-cancelled' });
    await fixed();
    const shown = { bound: 'owner', channel: 1, connector: { transport: 'sse', url: 'https://north.example/mcp' } };
    expect(fake.invoked('customization.list')[0]).toMatchObject({ on: shown });
    list = () => again ? ((again = false), { is: 'none', why: 'look' }) : { is: 'list', question: 'q', things: [line({ do: 'connector-add', id: 'gauge' })] };
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-sent-to="studio"]')!).getByRole('button', { name: 'Try again' }));
    await settle();
    expect(fake.invoked('customization.list').slice(2)).toMatchObject([{ on: shown }, { on: shown }]);
    roster(studio({ bound: 'other' }), mini());
    expect(document.querySelector('[data-sent-to="studio"]')).toBeNull();
    expect(document.querySelector('[data-sent-to="mini"]')).not.toBeNull();
  });

  it('sends the name and the address that were typed in it, by the list made at the press', async () => {
    roster(studio());
    const pattern = '^https://[a-z]+\\.example\\.com/mcp$';
    const gauge = item({ id: 'gauge-item', kind: 'connector', name: 'Gauge', install: { kind: 'connector', name: 'gauge', url: null, urlPattern: pattern, urlOptions: [], transport: 'http', authPosture: 'auth_required' } as never });
    list = () => ({ is: 'list', question: 'q', things: [line({ do: 'connector-add', id: 'gauge-two', options: [{ name: 'address', title: 'Your address', is: 'typed', value: null, required: true, address: { among: [], like: pattern } }] })] });
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(<><ConnectorSheet request={connectorAddOf(gauge)!} env={{ cwd: '/p', runCwd: '/p', engine: { state: 'ready', env: { binary: '/engine/claude', configHome: '/cfg', globalConfig: '/cfg/.claude.json' } }, configured: { state: 'read', servers: [] }, retryServers: () => {} } as never} onConfirm={onConfirm} onClose={onClose} /><SentSheet /></>);
    fireEvent.click(screen.getByRole('checkbox', { name: /^This Mac/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^studio/ }));
    await settle();
    expect(fake.invoked('customization.list')).toEqual([]);
    const [name, address] = screen.getAllByRole('textbox') as [HTMLElement, HTMLElement];
    fireEvent.change(name, { target: { value: 'gauge-two' } });
    expect(screen.getByRole('button', { name: 'Add to studio' })).toHaveProperty('disabled', true);
    fireEvent.change(address, { target: { value: 'https://north.example.com/mcp' } });
    await press('Add to studio');
    expect(fake.invoked('customization.list')).toEqual([{ machine: OTHER_MACHINE, look: AT, of: { do: 'connector-add', id: 'gauge-two' }, catalog: 'gauge-item', on: { bound: 'owner', channel: 1, connector: { url: 'https://north.example.com/mcp', transport: 'http' } } }]);
    expect(fake.invoked('customization.change')).toEqual([{ machine: OTHER_MACHINE, question: 'q', ticked: [0] }]);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Discover for a machine', () => {
  const official = (name: string) => item({ id: `item ${name}`, name, install: { kind: 'plugin', marketplaceSource: 'anthropics/claude-plugins-official', marketplaceName: 'claude-plugins-official', pluginName: name, ref: null, present: true } });
  const page = async () => {
    catalog = [{ ...official('hookify'), installed: 'no' }, { ...official('weather'), installed: 'here' }];
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AddPage machine={OTHER_MACHINE} show="plugins" /></QueryClientProvider>);
    await settle();
    await settle();
  };

  it('names the machine over the page and on every press, and marks what that machine has, not this Mac', async () => {
    roster(studio());
    await page();
    expect(document.body.textContent).toContain(`${ON.goesTo('studio')} ${ON.notHere}`);
    expect(screen.getAllByRole('img', { name: 'Installed on studio' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add weather to studio' }), 'this Mac has it, studio hasn’t').toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add [a-z]+$/ })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Not installed' })).toBeNull();
    expect(askedOf('customization.beside')).toEqual(['studio']);
    vi.setSystemTime(NOW + 10 * 60_000);
    await settle();
    expect(askedOf('customization.beside'), 'by no clock').toEqual(['studio']);
  });

  it('asks in the machine’s own sheet, with the item it was, and runs nothing here', async () => {
    roster(studio());
    await page();
    list = () => ({ is: 'list', question: 'q', things: [line({ id: 'weather@claude-plugins-official', from: null })] });
    await press('Add weather to studio');
    expect(fake.invoked('customization.list')).toEqual([{ machine: OTHER_MACHINE, look: AT, of: { do: 'plugin-add', id: 'weather@claude-plugins-official' }, catalog: 'item weather' }]);
    const sheet = screen.getByRole('dialog');
    expect(sheet.textContent).toContain('studio');
    last.set(OTHER_MACHINE, { op: 'sent-op', sent: AT, stands: 'going', over: null, things: [{ do: 'plugin-add', id: 'weather@claude-plugins-official', end: null }], now: 0, stopping: false, also: [] });
    fireEvent.click(within(sheet).getByRole('button', { name: /Add|studio/ }));
    await settle();
    expect(document.querySelector('[data-add-page]')!.textContent).toContain('weather is being added to studio');
    expect(fake.invoked('customization.changing').at(-1)).toMatchObject({ op: 'sent-op' });
    expect(fake.calls.filter((call) => /plugins\.install|marketplaces\.add/.test(call))).toEqual([]);
  });

  it('tells of a machine that is away or isn’t the person’s', async () => {
    roster(studio({ ...AWAY }));
    await page();
    expect(document.querySelector('[data-add-page] [role="status"]')!.textContent).toContain('studio');
    expect(askedOf('customization.beside')).toEqual([]);
    roster(studio({ mine: undefined }));
    expect(screen.queryByRole('button', { name: /to studio$/ })).toBeNull();
  });

  it('is left for the machine’s setup, and that for the machine', () => {
    useLayout.getState().openDestination({ kind: 'machine', ref: OTHER_MACHINE, view: 'customize', add: 'skills' });
    leavePage();
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE, view: 'customize' });
    leavePage();
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: OTHER_MACHINE });
  });
});

it('a list is made from a new look where there was none, or the machine says another was made', async () => {
  const again = vi.fn(async () => 'later');
  const of = { do: 'plugin-add', id: 'x@y' } as const;
  expect((await listOf(OTHER_MACHINE, null, of, again))?.is).toBe('list');
  let first = true;
  list = () => (first ? ((first = false), { is: 'none', why: 'look' }) : { is: 'none', why: 'offline' });
  expect(await listOf(OTHER_MACHINE, 'before', of, again)).toEqual({ is: 'none', why: 'offline' });
  expect(again).toHaveBeenCalledTimes(2);
  expect((fake.invoked('customization.list') as { look: string }[]).map(({ look }) => look)).toEqual(['later', 'before', 'later']);
});

it('the person’s own machines are those they set up', () => {
  roster(studio(), mini({ rights: [] }), machine('shop', 'ShopMachineRef00000000' as MachineRef, { mine: undefined }));
  let own: string[] = [];
  const Reads = () => ((own = useOwnMachines().map(({ name }) => name)), null);
  render(<Reads />);
  expect(own).toEqual(['studio']);
});
