// The library's machine menu (P5 O7 M5a, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M5, "Which machine an
// artifact is on"; the composer's MachineMenu pattern): the Artifacts tab lists one machine's library at a time, this Mac
// by default, or an RL2 machine that is up, chosen by name. Its rows and Spaces are that machine's (`library.list` and
// `library.spaces` asked of it), and its artifacts open there; what would act on this Mac's library (Make something new,
// New Space, a Space's menu) is not offered for another machine's. Its own controls go to that machine.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LibraryRow, LibrarySpace } from '@shared/ipc/schema/library';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { artifactMachineOf, resetArtifactMachines } from '../artifacts/machines';
import { useMachines } from '../stores/machines';
import { deferred, fail, installFakeMain, ok } from '../test-support/code';
import { artifactId, countsOf, libraryRow } from '../test-support/remote-artifacts';
import { resetShellStores } from '../test-support/shell-stores';
import { sha256Hex } from '@shared/composer/sha256';
import { openLibraryDialog, useLibraryDialog } from './dialogs';
import { Library } from './Library';
import { connectLibrary, library, libraryList, resetLibrary } from './store';
import { resetLibraryView } from './view';

const DOWN_MACHINE = 'DownMachineRef00000000' as MachineRef;
const HERE: LibraryRow[] = [libraryRow(1, { title: 'Notes on this Mac' })];
const STUDIO: LibraryRow[] = [libraryRow(2, { title: 'Deck on the studio', kind: 'presentation', spaceId: artifactId(80), space: { id: artifactId(80), name: 'Studio work' } })];
const SPACES: Record<string, LibrarySpace[]> = {
  [TEST_MACHINE]: [{ id: artifactId(81), name: 'Home', createdAt: 1, count: 0 }],
  [OTHER_MACHINE]: [{ id: artifactId(80), name: 'Studio work', createdAt: 1, count: 1 }, { id: artifactId(85), name: 'Only on studio', createdAt: 2, count: 0 }],
};

let main: ReturnType<typeof installFakeMain>;
const sentTo = (name: string) => main.calls.flatMap((call, i) => (call.name === name ? [machines[i]] : []));
let machines: (MachineRef | undefined)[];
let studioDown = false;
let pendingCreate = false;
let pendingWrite: Promise<ReturnType<typeof ok>> | undefined;
let studioInstructions: Promise<ReturnType<typeof ok>> | undefined;
const inches = () => ok({ instructions: [{ spaceId: artifactId(80), text: 'Use inches.', at: 1 }] });
const online = () => ({ ref: OTHER_MACHINE, name: 'studio', state: 'up' as const, carrier: 'direct' as const, mine: true as const, capabilities: ['rl2.read-open', 'rl2.spaces'], rights: ['machine-admin' as const] });
const offs: (() => void)[] = [];

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: (function (this: HTMLElement) { return this.hasAttribute('data-library-scroller') ? 4000 : 0; }) });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

const roster = (...others: Pick<MachineState, 'ref' | 'name' | 'state' | 'carrier' | 'mine' | 'capabilities' | 'rights'>[]) =>
  act(() => useMachines.getState().applyRoster([
    { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-01T00:00:00.000Z', generation: 0 },
    ...others.map((machine) => ({ local: false, mine: true as const, since: '2026-11-01T00:00:00.000Z', generation: 1, ...machine })),
  ]));

beforeEach(() => {
  resetShellStores();
  resetLibrary();
  resetLibraryView();
  useLibraryDialog.setState({ open: null });
  resetArtifactMachines();
  machines = [];
  studioDown = false;
  pendingCreate = false;
  pendingWrite = undefined;
  studioInstructions = undefined;
  main = installFakeMain((name, _input, target) => {
    const machine = (typeof target === 'object' && target !== null ? (target as { machine: MachineRef }).machine : target) ?? TEST_MACHINE;
    machines.push(machine);
    if (name === 'library.list') {
      if (machine === OTHER_MACHINE && studioDown) return { ok: false, error: { code: 'host_unavailable', message: 'studio doesn’t answer' } };
      const rows = machine === OTHER_MACHINE ? STUDIO : HERE;
      return ok({ rows, counts: countsOf(rows) });
    }
    if (name === 'machine.folders.list') return ok({ entries: _input?.path ? [] : [{ name: 'Field notes', path: '/home/studio/Field notes', protected: false }], cursor: null });
    if (pendingWrite && (name === 'spaces.create' || name === 'spaces.update' || name === 'spaces.delete')) return pendingWrite;
    if (name === 'spaces.create' && pendingCreate) return fail('Asking studio', 'timeout', { pending: 'made' });
    if (name === 'remote.outcome') return ok(ok({ space: { id: artifactId(86), name: 'Trips', createdAt: 1 } }));
    if (name === 'spaces.create') return ok({ space: { id: artifactId(86), name: 'Trips', linkedDir: '/home/studio/Field notes', createdAt: 1 } });
    if (name === 'library.spaces') return ok({ spaces: SPACES[machine] ?? [] });
    if (name === 'library.exportFormats') return ok({ formats: [] });
    // UX wave U10b (M9): this Mac's instructions, held for an id the studio's Space also has
    if (name === 'spaces.instructions') return machine === OTHER_MACHINE ? studioInstructions ?? inches() : ok({ instructions: [{ spaceId: artifactId(80), text: 'Use metres.', at: 1 }] });
    if (name === 'artifacts.update') {
      const { sessions: _s, lastEditor: _e, lastEditedAt: _t, space: _p, ...artifact } = STUDIO[0]!;
      void [_s, _e, _t, _p];
      return ok({ artifact });
    }
    return new Promise(() => {});
  });
  offs.push(connectLibrary());
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  delete (window as { maws?: unknown }).maws;
});

const menu = () => screen.queryByRole('button', { name: /^Library on / });

describe('the library’s machine menu', () => {
  it('offers this Mac and the person’s other machines, says what is wrong with one that can’t show its library, and lists the one chosen: its rows, its Spaces, opened there', async () => {
    const user = userEvent.setup();
    roster({ ref: OTHER_MACHINE, name: 'studio', state: 'up', carrier: 'direct' }, { ref: DOWN_MACHINE, name: 'mini', state: 'down', carrier: 'relay' });
    render(<Library />);
    await screen.findByRole('article', { name: 'Notes on this Mac' });
    expect(menu()?.textContent).toContain('This Mac');
    await user.click(menu()!);
    const items = screen.getAllByRole('menuitemradio').map((item) => [item.textContent, item.getAttribute('aria-checked')]);
    expect(items).toEqual([['This Mac', 'true'], ['studio', 'false']]);
    expect(screen.getByRole('menuitem', { name: 'mini' }).textContent).toMatch(/^miniDoesn’t answer\..*See why ›$/);
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    await screen.findByRole('article', { name: 'Deck on the studio' });
    expect(screen.queryByRole('article', { name: 'Notes on this Mac' })).toBeNull();
    expect(menu()?.textContent).toContain('studio');
    expect(sentTo('library.list').at(-1)).toBe(OTHER_MACHINE);
    expect(sentTo('library.spaces')).toContain(OTHER_MACHINE);
    expect(artifactMachineOf(STUDIO[0]!.id)).toBe(OTHER_MACHINE);
    // what would act on this Mac's library is not offered for the studio's
    expect(screen.queryByRole('heading', { name: 'Make something new' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New Space' })).toBeNull();
  });

  it('a row of the studio’s library moves between the studio’s Spaces, on the studio, and makes no Space here', async () => {
    const user = userEvent.setup();
    roster({ ref: OTHER_MACHINE, name: 'studio', state: 'up', carrier: 'direct' });
    render(<Library />);
    await user.click(await waitFor(() => menu()!));
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    const article = await screen.findByRole('article', { name: 'Deck on the studio' });
    await user.click(within(article).getByRole('button', { name: 'Actions for Deck on the studio' }));
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Move to Space' }));
    const spaces = (await screen.findAllByRole('menuitemradio')).map((item) => item.textContent?.replace('●', ''));
    expect(spaces).toContain('Studio work');
    expect(spaces).not.toContain('Home');
    expect(screen.queryByRole('menuitem', { name: 'New Space…' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'General' }));
    await waitFor(() => expect(main.callsOf('artifacts.update')).toEqual([{ artifactId: STUDIO[0]!.id, spaceId: null }]));
    const update = main.calls.findIndex((call) => call.name === 'artifacts.update');
    expect(machines[update]).toBe(OTHER_MACHINE);
  });

  // Another library with the same Space id must never see this Mac's instructions.
  it('marks no Space of the studio’s library as having instructions, and its Space’s menu offers no “Instructions…”', async () => {
    const user = userEvent.setup();
    roster({ ref: OTHER_MACHINE, name: 'studio', state: 'up', carrier: 'direct' });
    render(<Library />);
    await user.click(await waitFor(() => menu()!));
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    await user.click(screen.getByRole('radio', { name: 'By Space' }));
    const heading = (await screen.findByRole('heading', { name: 'Studio work', level: 2 })).parentElement as HTMLElement;
    expect(within(heading).queryByRole('button', { name: 'Instructions' })).toBeNull();
    await user.click(within(heading).getByRole('button', { name: 'Actions for the Space Studio work' }));
    expect(within(await screen.findByRole('menu')).queryByRole('menuitem', { name: 'Instructions…' })).toBeNull();
    expect(sentTo('spaces.instructions').filter((machine) => machine !== TEST_MACHINE)).toEqual([]);
  });

  it('sends Create and move as one operation and sends no fresh move after recovering its answer', async () => {
    const user = userEvent.setup();
    roster(online());
    pendingCreate = true;
    render(<Library />);
    await user.click(await waitFor(() => menu()!));
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    const article = await screen.findByRole('article', { name: 'Deck on the studio' });
    await user.click(within(article).getByRole('button', { name: 'Actions for Deck on the studio' }));
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Move to Space' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New Space on studio…' }));
    const sheet = within(await screen.findByRole('dialog'));
    await user.type(sheet.getByRole('textbox'), 'Trips');
    await user.click(sheet.getByRole('button', { name: /Create and move/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(main.callsOf('remote.outcome')).toEqual([{ act: 'made' }]);
    expect(main.callsOf('artifacts.update')).toEqual([]);
    expect(main.callsOf('spaces.create')).toEqual([{ name: 'Trips', moveArtifactId: STUDIO[0]!.id }]);
  });

  async function editInstructions() {
    const user = userEvent.setup();
    roster(online());
    render(<Library />);
    await user.click(await waitFor(() => menu()!));
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    await user.click(screen.getByRole('radio', { name: 'By Space' }));
    await user.click(await screen.findByRole('button', { name: 'Instructions' }));
    await user.type(await screen.findByDisplayValue('Use inches.'), ' And feet.');
    return user;
  }

  it('keeps a draft when another owner changes the instructions while it is being edited', async () => {
    await editInstructions();
    studioInstructions = Promise.resolve(ok({ instructions: [{ spaceId: artifactId(80), text: 'Use yards.', at: 2 }] }));
    await act(async () => main.emit('library.changed', { revision: 2 }, OTHER_MACHINE));
    await screen.findByText(/instructions changed/i);
    expect(screen.getByDisplayValue('Use inches. And feet.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    expect(main.callsOf('spaces.setInstructions')).toEqual([]);
  });

  it('keeps the draft through a link loss but waits for a fresh reading before allowing Save', async () => {
    const user = await editInstructions();
    const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    roster({ ref: OTHER_MACHINE, name: 'studio', state: 'down', mine: true });
    expect(screen.getByDisplayValue('Use inches. And feet.')).toBeTruthy();
    expect(save().disabled).toBe(true);
    const reading = deferred<ReturnType<typeof ok>>();
    studioInstructions = reading.promise;
    roster(online());
    expect(save().disabled).toBe(true);
    await act(async () => reading.resolve(inches()));
    await waitFor(() => expect(save().disabled).toBe(false));
    await user.click(save());
    expect(main.callsOf('spaces.setInstructions')).toEqual([{ spaceId: artifactId(80), text: 'Use inches. And feet.', expectedDigest: sha256Hex('Use inches.') }]);
  });

  it.each(['newSpace', 'renameSpace', 'linkSpace', 'deleteSpace'] as const)('keeps %s and reports a failed write across a disconnect', async kind => {
    const user = userEvent.setup();
    const place = { machine: OTHER_MACHINE, name: 'studio' };
    const space = SPACES[OTHER_MACHINE]![0]!;
    const result = deferred<ReturnType<typeof ok>>();
    pendingWrite = result.promise;
    roster(online());
    openLibraryDialog(kind === 'newSpace' ? { kind, place } : { kind, place, space });
    render(<Library />);
    const sheet = within(await screen.findByRole('dialog'));
    if (kind === 'newSpace' || kind === 'renameSpace') await user.type(sheet.getByRole('textbox'), 'Trips');
    if (kind === 'linkSpace') {
      await user.click(await sheet.findByRole('button', { name: 'Field notes' }));
      await sheet.findByText('~/Field notes');
    }
    const submit = { newSpace: 'Create', renameSpace: 'Rename', linkSpace: 'Use this folder', deleteSpace: 'Delete' }[kind];
    await user.click(sheet.getByRole('button', { name: submit }));
    const writes = () => main.calls.filter(c => ['spaces.create', 'spaces.update', 'spaces.delete'].includes(c.name));
    expect(writes()).toHaveLength(1);
    roster({ ref: OTHER_MACHINE, name: 'studio', state: 'down', mine: true });
    await act(async () => result.resolve(fail('The outcome on studio is unknown.', 'timeout')));
    expect(screen.getByRole('dialog').textContent).toContain('The outcome on studio is unknown.');
    if (kind === 'newSpace' || kind === 'renameSpace') expect((sheet.getByRole('textbox') as HTMLInputElement).value).toContain('Trips');
    await user.click(sheet.getByRole('button', { name: submit }));
    expect(writes()).toHaveLength(1);
    roster(online());
    expect(screen.getByRole('dialog').textContent).toContain('The outcome on studio is unknown.');
    roster({ ...online(), mine: undefined });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('browses and links a folder on the machine named in the sheet without asking for a local picker', async () => {
    const user = userEvent.setup();
    roster({ ref: OTHER_MACHINE, name: 'studio', state: 'up', carrier: 'direct', mine: true, capabilities: ['rl2.read-open', 'rl2.spaces'], rights: ['machine-admin'] });
    render(<Library />);
    await user.click(await waitFor(() => menu()!));
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    await user.click(await screen.findByRole('button', { name: 'New Space on studio' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'New Space on studio' }));
    await user.type(sheet.getByRole('textbox', { name: 'Name' }), 'Trips');
    await user.click(sheet.getByRole('button', { name: 'Link a folder…' }));
    await user.click(await sheet.findByRole('button', { name: 'Field notes' }));
    await sheet.findByText('~/Field notes');
    await user.click(sheet.getByRole('button', { name: 'Use this folder' }));
    await user.click(sheet.getByRole('button', { name: 'Create' }));
    expect(sentTo('machine.folders.list')).toEqual([OTHER_MACHINE, OTHER_MACHINE]);
    expect(main.callsOf('layout.pickFiles')).toEqual([]);
    expect(sentTo('spaces.create')).toEqual([OTHER_MACHINE]);
    expect(main.callsOf('spaces.create')).toEqual([{ name: 'Trips', linkedDir: '/home/studio/Field notes' }]);
  });

  it('names the studio, reads only its instructions and drops the editor when membership goes', async () => {
    const user = userEvent.setup();
    const studio = { ref: OTHER_MACHINE, name: 'studio', state: 'up', carrier: 'direct', mine: true } as const;
    roster({ ...studio, capabilities: ['rl2.read-open'], rights: ['machine-admin'] });
    render(<Library />);
    await user.click(await waitFor(() => menu()!));
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    await screen.findByText(/Update MAWS on studio/);
    roster({ ...studio, capabilities: ['rl2.read-open', 'rl2.spaces'], rights: ['machine-admin'] });
    await user.click(screen.getByRole('radio', { name: 'By Space' }));
    await user.click(await screen.findByRole('button', { name: 'Instructions' }));
    const input = await screen.findByDisplayValue('Use inches.');
    expect(screen.getByRole('heading', { name: 'Only on studio', hidden: true })).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('studio');
    await user.type(input, ' And feet.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(sentTo('spaces.setInstructions')).toEqual([OTHER_MACHINE]);
    expect(main.callsOf('spaces.setInstructions')).toEqual([{ spaceId: artifactId(80), text: 'Use inches. And feet.', expectedDigest: sha256Hex('Use inches.') }]);
    roster({ ...studio, mine: undefined, capabilities: ['rl2.spaces'] });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: /New Space/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Instructions' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Only on studio' })).toBeNull();
    expect(screen.queryByText('Studio work')).toBeNull();
    await screen.findByRole('article', { name: 'Deck on the studio' });
    expect(within(screen.getByRole('article', { name: 'Deck on the studio' })).queryByRole('button', { name: 'General' })).toBeNull();
    expect(libraryList(library.getState(), {}, OTHER_MACHINE).value?.rows[0]).not.toHaveProperty('spaceId');
    expect(screen.queryByRole('radio', { name: 'General' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'By Space' })).toBeNull();
  });

  it('keeps artifact edits but offers no move to a chat manager who does not own the machine', async () => {
    const user = userEvent.setup();
    roster({ ref: OTHER_MACHINE, name: 'studio', state: 'up', carrier: 'direct', mine: undefined, capabilities: ['rl2.read-open', 'rl2.spaces'], rights: ['machine-admin'] });
    render(<Library />);
    await user.click(await waitFor(() => menu()!));
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    const article = await screen.findByRole('article', { name: 'Deck on the studio' });
    await user.click(within(article).getByRole('button', { name: 'Actions for Deck on the studio' }));
    const actions = within(await screen.findByRole('menu'));
    expect(actions.getByRole('menuitem', { name: /Rename/ })).toBeTruthy();
    expect(actions.queryByRole('menuitem', { name: 'Move to Space' })).toBeNull();
    expect(screen.queryByText('Studio work')).toBeNull();
  });

  // fix wave 1 (the task review): the list kept while the next is read is the same machine's, never another's
  it('a machine whose list fails shows the failure, never this Mac’s rows as its own', async () => {
    const user = userEvent.setup();
    studioDown = true;
    roster({ ref: OTHER_MACHINE, name: 'studio', state: 'up', carrier: 'direct' });
    render(<Library />);
    await screen.findByRole('article', { name: 'Notes on this Mac' });
    await user.click(menu()!);
    await user.click(screen.getByRole('menuitemradio', { name: 'studio' }));
    await screen.findByText(/studio doesn’t answer/);
    expect(menu()?.textContent).toContain('studio');
    expect(screen.queryByRole('article', { name: 'Notes on this Mac' })).toBeNull();
  });
});
