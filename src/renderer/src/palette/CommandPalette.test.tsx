import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_IDS, ACTIONS, type ActionId, type ActionTable } from '@shared/keymap/actions';
import { formatChord } from '@shared/keymap/chord';
import { registerShellActions } from '../app/shell-actions';
import { isActionEnabled, registerAction, runAction } from '../keymap/actions-runtime';
import { connectKeys } from '../keymap/dispatcher'; // M4's second re-review
import { bindChord } from '../keymap/useKeyChord';
import { useVisits } from '../keymap/visits'; // UX wave U6b-5a M4: Recent
import { EMPTY_RECORD } from '../keymap/places';
import { useLibraryView, resetLibraryView } from '../library/view';
import { artifactId, countsOf, libraryRow } from '../test-support/remote-artifacts';
import type { AppSessionId } from '@shared/graph/ids';
import { useSessions } from '../stores/sessions';
import { useLayout } from '../stores/layout';
import { activeTab, allTabs } from '../stores/layout-model';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { OrgKey } from '@shared/machine/org-key';
import type { PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { record, remoteRow } from '../../../../test/support/builders';
import { useMachines } from '../stores/machines';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { Sidebar } from '../sidebar/Sidebar';
import { projectNodeId } from '../sidebar/tree';
import { ipc } from '../ipc/client';
import { openConversationSearch, CommandPalette, listable, paletteEntries, usePalette } from './CommandPalette';
import { RECENT_MAX } from './recent';
import { conversationSnippet } from './snippet';
import { connectTranscriptKeys } from '../transcript/keys'; // UX wave U3b, landing 2 (M7)
import { registerPaneControls } from '../transcript/view/pane-controls';
import * as places from '../transcript/far/open';
import { paneDomId } from '../main/pane-dom';

const file = scenarioFile('nine-sessions');
const nine = pageScenario(file); // P5 O6 M2: the scenario as the page holds it
const idOf = (title: string) => nine.sessions.find((r) => r.title.text === title)!.appId;
const offs: (() => void)[] = [];

beforeEach(() => {
  resetShellStores();
  fillStores(file);
  usePalette.setState({ open: false });
  useVisits.setState({ record: EMPTY_RECORD, opened: [] }); // UX wave U6b-5a M4: nothing opened in this run
  resetLibraryView();
  offs.push(registerShellActions({ invoke: vi.fn(async () => ({ ok: true, value: undefined })), on: vi.fn(() => () => {}) } as never));
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
});

const dialog = () => screen.getByRole('dialog', { name: 'Command palette' });
const group = (name: string) => within(dialog()).queryByRole('group', { name });
const options = (name: string) => {
  const g = group(name);
  return g ? within(g).queryAllByRole('option').map((o) => o.getAttribute('aria-label') ?? o.textContent) : [];
};

async function openAndType(query: string) {
  const user = userEvent.setup();
  render(<CommandPalette />);
  act(() => runAction('palette.open'));
  if (query) await user.keyboard(query);
  return user;
}

describe('command palette', () => {
  // UX wave U6b-5a (M4; P9; Interfaces §E): a row is listed when it is listable (not fixed, not a renderer row of a pane or
  // the composer, which only a key in a focused element can run) and has a handler; nothing is drawn disabled
  it('lists the rows it can run, each with its chord; a row with no handler, and a pane or composer key, are absent', async () => {
    await openAndType('');
    const values = () => within(group('Actions')!).getAllByRole('option').map((o) => o.dataset.value);
    const runnable = ACTION_IDS.filter((id) => listable(id, ACTIONS) && isActionEnabled(id));
    expect(runnable.length).toBeGreaterThan(0);
    expect(values()).toEqual(runnable.map((id) => `action:${id}`));
    for (const option of within(group('Actions')!).getAllByRole('option')) {
      const id = option.dataset.value!.slice('action:'.length) as ActionId;
      expect(option.textContent, id).toContain(ACTIONS[id].title);
      if (ACTIONS[id].chord) expect(option.textContent, id).toContain(formatChord(ACTIONS[id].chord!));
      expect(option.getAttribute('aria-disabled'), id).toBe('false');
    }
    expect(isActionEnabled('session.new')).toBe(false);
    expect(values()).not.toContain('action:session.new'); // no handler
    expect(isActionEnabled('tab.next')).toBe(true);
    expect(values()).not.toContain('action:tab.next'); // a pane's key, with a handler
    for (const id of ['composer.submit', 'composer.newLine', 'composer.newLineOption']) expect(values(), id).not.toContain(`action:${id}`); // U6a: fixed
    act(() => void offs.push(registerAction('composer.queue', () => {}), registerAction('request.allowOnce', () => {})));
    expect(values()).not.toContain('action:composer.queue'); // a composer's key, even with a handler
    expect(values()).not.toContain('action:request.allowOnce'); // a focused request's
    act(() => void offs.push(registerAction('session.new', () => {}))); // the control: a listable row's handler makes it appear
    expect(values()).toContain('action:session.new');
  });

  // UX wave U6b-5a (M4; decision 19): the sidebar's rule admits, the scorer orders by title; a session found by its folder
  // alone has no score and follows those found by title
  it('orders the sessions the sidebar’s rule finds by the scorer, one found by its folder alone after those found by title', async () => {
    const extra = [
      record(at('r1'), { title: { text: 'Ship it', source: 'user' }, directory: '/work/deploy-tools' }),
      record(at('r2'), { title: { text: 'Undeployable plan', source: 'user' }, directory: '/work/r2' }),
      record(at('r3'), { title: { text: 'Deploy checklist', source: 'user' }, directory: '/work/r3' }),
    ];
    useSessions.setState({ records: new Map([...useSessions.getState().records, ...extra.map((r) => [r.appId, r] as const)]) });
    await openAndType('deploy');
    expect(options('Sessions')).toEqual([expect.stringContaining('Deploy checklist'), expect.stringContaining('Undeployable plan'), expect.stringContaining('Ship it')]);
  });

  // The branch panel's scalpel-4#2: the row the palette selects by itself is scrolled into view, as cmdk scrolls its own
  it('scrolls the first row into view when new text gives the selection back to it', async () => {
    const owner = (() => {
      let proto: object | null = Object.getPrototypeOf(document.createElement('div'));
      while (proto && !Object.prototype.hasOwnProperty.call(proto, 'scrollIntoView')) proto = Object.getPrototypeOf(proto);
      return proto as { scrollIntoView(): void };
    })();
    const scrolled: Element[] = [];
    const spy = vi.spyOn(owner, 'scrollIntoView').mockImplementation(function (this: Element) { scrolled.push(this); });
    try {
      await openAndType('e');
      const combobox = within(dialog()).getByRole('combobox');
      fireEvent.keyDown(combobox, { key: 'End' });
      const options = () => within(dialog()).getAllByRole('option');
      expect(options().at(-1)!.getAttribute('aria-selected')).toBe('true');
      scrolled.length = 0;
      act(() => usePalette.setState({ query: 'e ' })); // the same rows: the selection goes back to the first
      const first = options()[0]!;
      expect(first.getAttribute('aria-selected')).toBe('true');
      expect(scrolled).toContain(first);
    } finally { spy.mockRestore(); }
  });

  it('⌘⏎ on a session opens it here, as a tab of the shown space', async () => {
    useLayout.getState().openSession(idOf('Charter + research'));
    const user = await openAndType('quota');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(useLayout.getState().shown).toBe(idOf('Charter + research'));
    expect(allTabs(useLayout.getState().main).map((tab) => tab.id)).toEqual([`session:${idOf('Charter + research')}`, `session:${idOf('Quota reset recovery')}`]);
    expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${idOf('Quota reset recovery')}`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('runs Focus next region after the palette releases its modal focus', async () => {
    const user = userEvent.setup();
    render(<>
      <section id="region-main"><button>Main destination</button></section>
      <section id="region-panel"><button>Panel destination</button></section>
      <CommandPalette />
    </>);
    screen.getByRole('button', { name: 'Main destination' }).focus();
    act(() => runAction('palette.open'));
    await user.keyboard('Focus next region');
    expect(document.activeElement).toBe(within(dialog()).getByRole('combobox'));
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Panel destination' })));
  });

  // UX wave U6b-3b (M1, fix 1): Go to file records where the keyboard is for Esc's second step, so it runs once the
  // palette has given the keyboard back to its opener, as the region steps do; an action that moves no keyboard runs at once
  it('runs Go to file after the palette gives the keyboard back to its opener; another action runs while the palette holds it', async () => {
    const user = userEvent.setup();
    const seen: Record<string, Element | null> = {};
    offs.push(registerAction('files.goToFile', () => void (seen.goToFile = document.activeElement)));
    offs.push(registerAction('diagnostics.open', () => void (seen.diagnostics = document.activeElement)));
    render(<><textarea aria-label="Composer" /><CommandPalette /></>);
    const composer = screen.getByRole('textbox', { name: 'Composer' });
    act(() => composer.focus());
    act(() => runAction('palette.open'));
    await user.keyboard('Go to file');
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(seen.goToFile).toBe(composer));
    act(() => composer.focus()); // the control: an action outside the set runs while the palette's field holds the keyboard
    act(() => runAction('palette.open'));
    const field = within(dialog()).getByRole('combobox');
    await user.keyboard('Diagnostics');
    await user.keyboard('{Enter}');
    expect(seen.diagnostics).toBe(field);
  });

  // The branch panel's sweep#4: a surface's toggle moves the keyboard (it shows a tool and gives it the keyboard, or hides
  // the column and gives it back), so from the palette it runs once the dialog has given the keyboard back to its opener
  it('runs a surface’s toggle after the palette gives the keyboard back to its opener', async () => {
    const id = 'surface.terminal';
    const user = userEvent.setup();
    const seen: (Element | null)[] = [];
    offs.push(registerAction(id, () => void seen.push(document.activeElement)));
    render(<><textarea aria-label="Composer" /><CommandPalette /></>);
    const composer = screen.getByRole('textbox', { name: 'Composer' });
    act(() => composer.focus());
    act(() => runAction('palette.open'));
    await user.keyboard(ACTIONS[id].title);
    await user.click(within(group('Actions')!).getAllByRole('option').find((o) => o.dataset.value === `action:${id}`)!);
    expect(screen.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(seen).toEqual([composer]));
  });

  // UX wave U3b, landing 2 (M7's review): a transcript row acts on the focused session pane, which a modal holding the
  // keyboard hides, so from the palette it runs once the dialog has given the keyboard back to its opener in that pane
  it('runs Jump to next prompt on the session pane it was opened from', async () => {
    const user = userEvent.setup();
    useLayout.getState().openTab({ kind: 'session', appSessionId: idOf(nine.sessions[0].title.text) });
    const prompt = vi.fn();
    offs.push(connectTranscriptKeys());
    render(<><div id={paneDomId(useLayout.getState().main.focusedPane)}><div className="transcript"><div tabIndex={-1} data-testid="row">a row</div></div></div><CommandPalette /></>);
    offs.push(registerPaneControls({ root: document.querySelector<HTMLElement>('.transcript')!, prompt, find: null }));
    act(() => screen.getByTestId('row').focus());
    act(() => runAction('palette.open'));
    await user.keyboard('Jump to next prompt');
    await user.click(within(group('Actions')!).getAllByRole('option').find((o) => o.dataset.value === 'action:transcript.nextPrompt')!);
    expect(screen.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(prompt).toHaveBeenCalledExactlyOnceWith(1, 'transcript'));
  });

  it('a project the sidebar’s search hides is revealed: the search clears, the project expands and its row takes focus', async () => {
    const project = nine.projects[1];
    const user = userEvent.setup();
    render(<Sidebar />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search projects and sessions' }), { target: { value: 'Terminal workflow' } });
    const projectRow = () => document.querySelector<HTMLElement>(`[data-tree-id="${projectNodeId(project.id)}"]`);
    expect(projectRow()).toBeNull(); // the filter hides the project
    render(<CommandPalette />);
    act(() => runAction('palette.open'));
    await user.keyboard(project.name.slice(0, 7));
    await user.click(within(group('Projects')!).getByRole('option'));
    expect((screen.getByRole('searchbox', { name: 'Search projects and sessions' }) as HTMLInputElement).value).toBe('');
    await vi.waitFor(() => expect(document.activeElement).toBe(projectRow()));
    expect(projectRow()!.getAttribute('aria-expanded')).toBe('true');
    expect(within(projectRow()!).getByRole('treeitem', { name: 'Quota reset recovery' })).toBeTruthy();
  });
});

// P5 O7 M6 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M6 "Search"): conversation search asks this Mac and
// each RL2 machine that is up, and draws each machine's hits under its name; a listed hit with no record is its listed
// row, opened through its lane's opener; a machine that can't answer is left out with no error.
describe('conversation search across machines', () => {
  const THIRD = 'ThirdMachineRef0000000' as MachineRef;
  const onB = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
  let bridge: unknown;
  beforeEach(() => {
    bridge = window.maws;
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-01T00:00:00Z', generation: 0 },
      { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-11-01T00:00:00Z', generation: 1 },
      { ref: THIRD, name: 'Lab', local: false, state: 'up', since: '2026-11-01T00:00:00Z', generation: 1 },
    ]);
    useSessions.setState({ listedMachines: new Set([OTHER_MACHINE, THIRD]), listed: new Map([[onB('b1'), { ...remoteRow(OTHER_MACHINE, 'b1', { title: 'Studio build' }), appId: onB('b1') }]]) });
  });
  afterEach(() => {
    window.maws = bridge as PreloadBridge;
    useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  });

  it('admits ended hits as the machine fills and opens their exact place without a session tab', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const open = vi.spyOn(places, 'openPlace').mockImplementation(() => {});
    const place = { conversation: 'before', message: 'reply', words: 'deploy' };
    try {
      useMachines.getState().applyRoster([...useMachines.getState().machines.values()].map(m => ({ ...m, capabilities: ['rl2.search-places', 'rl2.search-ended', 'rl2.whose-session'] })));
      act(() => openConversationSearch('deploy'));
      render(<CommandPalette />);
      await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
      await act(async () => {
        for (const ended of [undefined, 'filling', 'complete']) await fake.reply('session.search', { hits: [], indexing: false, incomplete: false, ended });
      });
      expect(within(dialog()).getByRole('status').textContent).toContain('older conversations on Studio');
      await vi.waitFor(() => expect(fake.machines('session.search')).toEqual([TEST_MACHINE, OTHER_MACHINE, THIRD, OTHER_MACHINE]), { timeout: 2500 });
      await act(async () => fake.reply('session.search', { hits: [{ appSessionId: 'before', ended: true, title: 'Old lighthouse', lastAt: new Date(Date.now() - 6 * 86400000).toISOString(), snippet: 'deploy here', place }], ended: 'complete', indexing: false, incomplete: false }));
      expect(options('Studio')[0]).toContain('Ended · 6d');
      await userEvent.click(within(dialog()).getByText('Old lighthouse'));
      expect(open).toHaveBeenCalledWith({ machine: OTHER_MACHINE, place, here: false });
    } finally { open.mockRestore(); }
  });

  describe('locating a legacy ended hit', () => {
    const hit = { appSessionId: 'before', ended: true, title: 'Old lighthouse', snippet: 'deploy here' };
    const place = { conversation: 'before', message: 'reply', words: 'deploy' };
    const open = vi.fn<typeof places.openPlace>();
    let fake: ReturnType<typeof fakeClient>;
    const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const answer = (ended: 'filling' | 'partial' | 'complete', hits: unknown[] = []) => act(async () => {
      const heard = fake.reply('session.search', { hits, indexing: false, incomplete: false, ended });
      await vi.advanceTimersByTimeAsync(0);
      await heard;
    });
    const pick = () => fireEvent.click(within(dialog()).getByText(hit.title));

    beforeEach(async () => {
      vi.useFakeTimers();
      fake = fakeClient();
      window.maws = fake.client as unknown as PreloadBridge;
      const spy = vi.spyOn(places, 'openPlace').mockImplementation(open.mockClear());
      offs.push(() => spy.mockRestore());
      useMachines.getState().applyRoster([...useMachines.getState().machines.values()].filter(m => m.ref !== THIRD).map(m => ({ ...m, capabilities: ['rl2.search-places', 'rl2.search-ended', 'rl2.whose-session'] })));
      act(() => openConversationSearch('deploy'));
      render(<CommandPalette />);
      await advance(150);
      await answer('complete');
      await answer('complete', [{ ...hit, locate: 'opaque' }]);
    });
    afterEach(() => { vi.useRealTimers(); });

    it('keeps finding the selected message while an expired ownership inventory refills', async () => {
      await advance(61_000);
      pick();
      await answer('filling');
      expect(within(dialog()).getByRole('status').textContent).toContain('Finding this message');
      await advance(1000);
      const locate = { query: 'deploy', terminal: true, places: true, ended: true, locate: 'opaque' };
      expect(fake.invoked('session.search').slice(2)).toEqual([locate, locate]);
      expect(fake.machines('session.search').slice(2)).toEqual([OTHER_MACHINE, OTHER_MACHINE]);
      await answer('complete', [{ ...hit, place }]);
      expect(open).toHaveBeenCalledExactlyOnceWith({ machine: OTHER_MACHINE, place, here: false });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('only calls a settled miss gone, and ignores a retry arriving after the deadline', async () => {
      pick();
      await answer('complete');
      expect(within(dialog()).getByText('This message is no longer here.')).toBeTruthy();
      pick();
      await answer('partial');
      expect(within(dialog()).getByText('Couldn’t open this conversation.')).toBeTruthy();
      pick();
      await answer('filling');
      await advance(10_000);
      expect(within(dialog()).getByText('Couldn’t open this conversation.')).toBeTruthy();
      await answer('complete', [{ ...hit, place }]);
      expect(open).not.toHaveBeenCalled();
    });

    it('drops a pending retry on a new pick, and its replacement’s late answer on Escape', async () => {
      pick();
      await answer('filling');
      pick();
      await advance(1000);
      expect(fake.pending('session.search')).toBe(1);
      fireEvent.keyDown(within(dialog()).getByRole('combobox'), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      await answer('complete', [{ ...hit, place }]);
      expect(open).not.toHaveBeenCalled();
    });

    it('does not ask again for the old message after a query edit', async () => {
      pick();
      await answer('filling');
      fireEvent.change(within(dialog()).getByRole('combobox'), { target: { value: 'new words' } });
      await advance(1000);
      expect(fake.invoked('session.search').slice(3)).toEqual([expect.objectContaining({ query: 'new words' }), expect.objectContaining({ query: 'new words' })]);
    });
  });

  it('gives a listed terminal a place in Recent, without requesting text', async () => {
    const row = { ...remoteRow(OTHER_MACHINE, 'term', { lane: 'A', title: 'Terminal build' }), appId: onB('term') };
    useSessions.setState({ listed: new Map([[row.appId, row]]) });
    useVisits.setState({ opened: [{ kind: 'session', appSessionId: row.appId }] });
    await openAndType('');
    expect(options('Recent')[0]).toContain('Terminal build');
    expect(options('Recent')[0]).toContain('@Studio');
  });

  it('shows each answer immediately, asks for terminal sessions, retries only indexing and names missing coverage', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeClient();
      const reply = (hits: unknown[], indexing = false, nth = 0) => act(async () => {
        const heard = fake.reply('session.search', { hits, indexing, incomplete: false, ended: 'complete' }, nth);
        await vi.advanceTimersByTimeAsync(0);
        await heard;
      });
      window.maws = fake.client as unknown as PreloadBridge;
      useMachines.getState().applyRoster([...useMachines.getState().machines.values()].map((m) => m.ref === THIRD ? { ...m, state: 'down' } : { ...m, capabilities: ['rl2.whose-session', 'rl2.search-places', 'rl2.search-ended'] }));
      act(() => openConversationSearch('deploy'));
      render(<CommandPalette />);
      await act(() => vi.advanceTimersByTimeAsync(150));
      expect(fake.machines('session.search')).toEqual([TEST_MACHINE, OTHER_MACHINE]);
      await reply([{ appSessionId: 'b1', snippet: 'deploy on Studio' }], true, 1);
      expect(options('Studio')).toHaveLength(1);
      expect(fake.invoked('session.search')[1]).toMatchObject({ terminal: true, places: true });
      expect(within(dialog()).getByRole('status').textContent).toMatch(/Lab/);
      await reply([]);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(fake.machines('session.search')).toEqual([TEST_MACHINE, OTHER_MACHINE, OTHER_MACHINE]);
      await reply([]);
      expect(within(dialog()).queryByText('Nothing matches')).toBeNull();
      act(() => useMachines.getState().applyRoster([...useMachines.getState().machines.values()].map((m) => m.ref === THIRD ? { ...m, state: 'up', generation: 2, capabilities: ['rl2.search-places', 'rl2.search-ended', 'rl2.whose-session'] } : m)));
      await act(() => vi.advanceTimersByTimeAsync(150));
      expect(fake.machines('session.search')).toEqual([TEST_MACHINE, OTHER_MACHINE, OTHER_MACHINE, THIRD]);
      await reply([]);
      expect(within(dialog()).getByText('Nothing matches')).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it('opens the hit’s own message, not just the session, on a terminal’s machine', async () => {
    const go = await import('../transcript/far/go');
    const land = vi.spyOn(go, 'goToPlace').mockResolvedValue('present');
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const row = { ...remoteRow(OTHER_MACHINE, 'term', { lane: 'A', title: 'Terminal build' }), appId: onB('term') };
    useSessions.setState({ listed: new Map([[row.appId, row]]) });
    offs.push(registerRemoteOpener('A', () => {}), () => land.mockRestore());
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    const place = { conversation: 'term', message: 'first', words: 'Deploy' };
    await act(async () => {
      for (const hits of [[], [{ appSessionId: 'term', snippet: 'Deploy here', lane: 'A' as const, place }], []]) await fake.reply('session.search', { hits, indexing: false, incomplete: false });
    });
    fireEvent.keyDown(within(dialog()).getByRole('combobox'), { key: 'Enter', metaKey: true });
    expect(land).toHaveBeenCalledWith({ tab: row.appId, machine: OTHER_MACHINE, place });
  });

  it('withdraws a held terminal snippet and place when a share becomes list-only, asking only that machine again', async () => {
    const go = await import('../transcript/far/go');
    const land = vi.spyOn(go, 'goToPlace').mockResolvedValue('present');
    offs.push(registerRemoteOpener('A', () => {}), () => land.mockRestore());
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const row = { ...remoteRow(OTHER_MACHINE, 'term', { lane: 'A', title: 'Deploy', mine: false, policyRev: 1, audience: ['member-1', 'reader'] }), appId: onB('term') };
    useSessions.setState({ listed: new Map([[row.appId, row]]) });
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    const place = { conversation: 'term', message: 'first', words: 'Deploy' };
    await act(async () => fake.reply('session.search', { hits: [{ appSessionId: 'term', lane: 'A', snippet: 'Deploy in private', place }], indexing: false, incomplete: false }, 1));
    const edited = { ...row, title: 'Deploy again', revision: 2, state: 'running', audience: ['reader', 'member-1'] };
    act(() => useSessions.setState({ listed: new Map([[row.appId, edited]]) }));
    expect(options('Studio')).toEqual([expect.stringContaining('Deploy in private')]);
    fireEvent.pointerDown(within(dialog()).getByRole('option'));
    act(() => useSessions.setState({ listed: new Map([[row.appId, { ...edited, policyRev: 2 }]]) }));
    expect(options('Studio')).toEqual([expect.stringContaining('Deploy again')]);
    expect(options('Studio')[0]).not.toContain('in private');
    await vi.waitFor(() => expect(fake.machines('session.search')).toEqual([TEST_MACHINE, OTHER_MACHINE, THIRD, OTHER_MACHINE]));
    fireEvent.pointerUp(within(dialog()).getByRole('option'));
    fireEvent.click(within(dialog()).getByRole('option'));
    expect(land).not.toHaveBeenCalled();
  });

  it('never joins an old answer to a restored listing, even when removal and return share a render', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const row = { ...remoteRow(OTHER_MACHINE, 'term', { lane: 'A', policyRev: 1 }), appId: onB('term') };
    const listed = new Map([[row.appId, row]]);
    useSessions.setState({ listed });
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    const old = { hits: [{ appSessionId: 'term', lane: 'A', snippet: 'deploy in private' }], indexing: false, incomplete: false };
    await act(async () => fake.reply('session.search', old, 1));
    expect(options('Studio')).toHaveLength(1);
    act(() => {
      useSessions.setState({ listed: new Map() });
      useSessions.setState({ listed });
    });
    expect(options('Studio')).toEqual([]);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    act(() => useSessions.setState({ listed: new Map([[row.appId, { ...row, owners: ['other-owner'] }]]) }));
    await act(async () => fake.reply('session.search', old, 2));
    expect(options('Studio')).toEqual([]);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    await act(async () => fake.reply('session.search', { ...old, hits: [{ ...old.hits[0], snippet: 'deploy as shared' }] }, 2));
    expect(options('Studio')).toEqual([expect.stringContaining('deploy as shared')]);
    fireEvent.pointerDown(within(dialog()).getByRole('option'));
    act(() => useMachines.getState().applyRoster([...useMachines.getState().machines.values()].map((m) => m.ref === OTHER_MACHINE ? { ...m, generation: 2 } : m)));
    expect(options('Studio')).toEqual([]);
  });

  it('an old-index lookup stops with Cancel; its late answer cannot steal the tab', async () => {
    const go = await import('../transcript/far/go');
    const { farOf, endFar } = await import('../transcript/far/store');
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    useMachines.getState().applyRoster([]);
    const tab = idOf('Quota reset recovery');
    const id = tab.slice(TEST_MACHINE.length + 1);
    offs.push(() => endFar(tab));
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(1));
    await act(async () => fake.reply('session.search', { hits: [{ appSessionId: id, snippet: 'deploy', locate: 'earlier' }], indexing: false, incomplete: false }));
    fireEvent.click(within(dialog()).getByRole('option'));
    expect(farOf(tab).going?.is).toBe('finding');
    go.stopGoing(tab);
    expect(farOf(tab).going).toBeNull();
    await act(async () => fake.reply('session.search', { hits: [], indexing: false, incomplete: false }));
    expect(farOf(tab).said).toBeNull();
  });

  it('sends new words to every machine without waiting and never revives a previous answer for the same text', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    const ask = (n: number) => vi.waitFor(() => expect(fake.pending('session.search')).toBe(n));
    await ask(3);
    act(() => usePalette.setState({ query: 'deployed' }));
    await ask(6);
    act(() => usePalette.setState({ query: 'deploy' }));
    await ask(9);
    const found = (snippet: string, n: number) => fake.reply('session.search', { hits: [{ appSessionId: 'b1', snippet }], indexing: false, incomplete: false }, n);
    await act(async () => found('deploy here now', 7));
    await act(async () => found('deploy days ago', 1));
    expect(options('Studio')).toEqual([expect.stringContaining('deploy here now')]);
  });

  it('also finds the title sminos lists even when the transcript never named it that', async () => {
    const fake = fakeClient({ 'session.search': { hits: [], indexing: false, incomplete: false } });
    window.maws = fake.client as unknown as PreloadBridge;
    act(() => openConversationSearch('Studio build'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.invoked('session.search')).toHaveLength(3));
    expect(options('Studio')).toEqual([expect.stringContaining('Studio build')]);
  });

  it('pins even the untouched first answer when earlier groups arrive, and lets the list grow below it', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    useSessions.setState({ listed: new Map([...useSessions.getState().listed, listedOn(THIRD, 'lab', 'Lab build')]) });
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    const list = within(dialog()).getByRole('listbox');
    // Model the browser's scroll clamp: only growth below the row can enlarge the viewport without pushing it down.
    const above = () => list.querySelector(`[data-search-machine="${TEST_MACHINE}"]`) ? 540 : 0;
    const below = () => list.querySelector(`[data-search-machine="${THIRD}"]`) ? 90 : 0;
    const height = () => above() + 90 + below();
    let scroll = 0;
    Object.defineProperties(list, {
      scrollHeight: { get: height },
      clientHeight: { get: () => Math.min(height(), parseFloat(list.style.maxHeight) || 420) },
      scrollTop: { get: () => scroll, set: (n: number) => { scroll = Math.max(0, Math.min(n, height() - list.clientHeight)); } },
    });
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: above() - list.scrollTop }) as DOMRect);
    offs.push(() => rect.mockRestore());
    await act(async () => fake.reply('session.search', { hits: [{ appSessionId: 'b1', snippet: 'deploy here' }], indexing: false, incomplete: false }, 1));
    const first = within(dialog()).getByRole('option', { selected: true });
    const before = first.getBoundingClientRect().top;
    const hits = nine.sessions.map(({ appId }) => ({ appSessionId: appId.slice(TEST_MACHINE.length + 1), snippet: 'deploy locally' }));
    await act(async () => fake.reply('session.search', { hits, indexing: false, incomplete: false }));
    expect(above()).toBeGreaterThan(420);
    expect(within(dialog()).getByRole('option', { selected: true })).toBe(first);
    expect(first.getBoundingClientRect().top).toBe(before);
    await act(async () => fake.reply('session.search', { hits: [{ appSessionId: 'lab', snippet: 'deploy later' }], indexing: false, incomplete: false }));
    expect(list.clientHeight).toBe(180);
    expect(first.getBoundingClientRect().top).toBe(before);
    fireEvent.keyDown(within(dialog()).getByRole('combobox'), { key: 'ArrowUp' });
    expect(list.clientHeight).toBe(420);
  });

  it('keeps a listed terminal title ahead of fifty text hits and enriches a matching title only once', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const opened: AppSessionId[] = [];
    offs.push(registerRemoteOpener('A', (row) => opened.push(row.appId)));
    const terminal = { ...remoteRow(OTHER_MACHINE, 'term', { lane: 'A', title: 'Deploy' }), appId: onB('term') };
    const hits = Array.from({ length: 50 }, (_, n) => ({ appSessionId: `hit-${n}`, snippet: `deploy here ${n}` }));
    const others = hits.map(({ appSessionId: id }, n) => listedOn(OTHER_MACHINE, id, n === 49 ? 'Deploy again' : id));
    useSessions.setState({ listed: new Map([[terminal.appId, terminal], ...others]) });
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    const selected = () => within(dialog()).getByRole('option', { selected: true }).dataset.value;
    expect(selected()).toBe(`session:${terminal.appId}`);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    await act(async () => fake.reply('session.search', { hits, indexing: false, incomplete: false }, 1));
    const rows = options('Studio');
    expect(rows).toHaveLength(50);
    expect(selected()).toBe(`session:${terminal.appId}`);
    expect(rows[1]).toContain('deploy here 49');
    expect(rows.filter((text) => text?.includes('Deploy again'))).toHaveLength(1);
    fireEvent.keyDown(within(dialog()).getByRole('combobox'), { key: 'Enter', metaKey: true });
    expect(opened).toEqual([terminal.appId]);
  });

  it('reserves a place for a held text hit when new matching titles would push it past the limit', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    await act(async () => fake.reply('session.search', { hits: [{ appSessionId: 'b1', snippet: 'deploy here' }], indexing: false, incomplete: false }, 1));
    const first = within(dialog()).getByRole('option', { selected: true });
    const titles = Array.from({ length: 50 }, (_, n) => listedOn(OTHER_MACHINE, `title-${n}`, `Deploy ${n}`));
    act(() => useSessions.setState({ listed: new Map([...useSessions.getState().listed, ...titles]) }));
    const rows = within(group('Studio')!).getAllByRole('option');
    expect(rows).toHaveLength(50);
    expect(rows.at(-1)).toBe(first);
    expect(first.getAttribute('aria-selected')).toBe('true');
    await vi.waitFor(() => expect(within(dialog()).getByRole('status').textContent).toMatch(/Still searching .*Studio/));
    expect(within(dialog()).getByRole('option', { selected: true })).toBe(first);
  });

  it('keeps missing coverage quiet and never says nothing when a returned session has left the lists', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    useMachines.getState().applyRoster([...useMachines.getState().machines.values()].map((m) => ({ ...m, capabilities: ['rl2.search-places', 'rl2.whose-session'] })));
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    await act(async () => {
      for (const hits of [[], [{ appSessionId: 'not-here', snippet: 'deploy weeks ago' }], []]) await fake.reply('session.search', { hits, indexing: false, incomplete: false });
    });
    expect(within(dialog()).queryByText('Nothing matches')).toBeNull();
    expect(within(dialog()).getByRole('status').textContent).toContain('Studio');
    expect(within(dialog()).getByText('No matches so far')).toBeTruthy();
  });

  it('merges every machine’s hits under its machine and names one that can’t answer, quietly', async () => {
    const opened: AppSessionId[] = [];
    offs.push(registerRemoteOpener('B', (listed) => opened.push(listed.appId)));
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    act(() => openConversationSearch('deploy'));
    render(<CommandPalette />);
    await vi.waitFor(() => expect(fake.pending('session.search')).toBe(3));
    expect(fake.machines('session.search')).toEqual([TEST_MACHINE, OTHER_MACHINE, THIRD]);
    const quota = nine.sessions.find((r) => r.title.text === 'Quota reset recovery')!;
    await act(async () => {
      await fake.reply('session.search', { hits: [{ appSessionId: quota.appId.slice(TEST_MACHINE.length + 1), snippet: 'the deploy step' }], indexing: false, incomplete: false });
      await fake.reply('session.search', { hits: [{ appSessionId: 'b1', snippet: 'deploy to the studio' }, { appSessionId: 'unlisted', snippet: null }], indexing: false, incomplete: false });
      await fake.fail('session.search', 'Lab doesn’t answer', 'host_unavailable');
    });
    await vi.waitFor(() => expect(group('Studio')).not.toBeNull());
    expect(options('This Mac')).toEqual([expect.stringContaining('Quota reset recovery')]);
    expect(options('Studio')).toEqual([expect.stringContaining('Studio build')]);
    expect(within(group('Studio')!).getByRole('option').textContent).toContain('deploy to the studio');
    expect(group('Lab')).toBeNull();
    expect(within(group('Studio')!).getByText('deploy').tagName).toBe('STRONG');
    expect(within(group('This Mac')!).getByText('deploy').tagName).toBe('STRONG');
    expect(within(dialog()).getByRole('status').textContent).toContain('Lab');
    expect(group('Studio')!.closest('[data-search-machine]')?.getAttribute('data-search-machine')).toBe(OTHER_MACHINE); // M6d's selector
    expect(within(dialog()).queryByRole('alert')).toBeNull();
    await userEvent.click(within(group('Studio')!).getByRole('option'));
    expect(opened).toEqual([onB('b1')]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // The All scope lists another machine's listed session by the sidebar's rule (`listedMatcher`: its title), under that
  // machine's name, as a hit is listed; ⏎ opens it through its lane's opener.
  const listedOn = (machine: MachineRef, id: string, title: string) => [addressOf(machine, id as AppSessionId), { ...remoteRow(machine, id, { title }), appId: addressOf(machine, id as AppSessionId) }] as const;

  it('draws a session once: its record takes the place of its listing, an archived record leaves both out', async () => {
    const held = (archived: boolean) => useSessions.setState({ records: new Map(useSessions.getState().records).set(onB('b1'), record(onB('b1'), { title: { text: 'Studio build', source: 'user' }, archived })) });
    held(false);
    await openAndType('studio b');
    expect(within(dialog()).getAllByRole('option', { name: /Studio build/ })).toHaveLength(1);
    cleanup();
    usePalette.setState({ open: false });
    held(true);
    await openAndType('studio b');
    expect(within(dialog()).queryAllByRole('option', { name: /Studio build/ })).toHaveLength(0);
  });

  // Decision 19 across machines: a match by folder alone has no score and follows, whichever machine holds the better one.
  it('puts the best match first across machines: another machine’s title before this Mac’s folder-only match, and ⏎ opens it', async () => {
    const opened: AppSessionId[] = [];
    offs.push(registerRemoteOpener('B', (listed) => opened.push(listed.appId)));
    useSessions.setState({
      records: new Map(useSessions.getState().records).set(at('d1') as AppSessionId, record(at('d1'), { title: { text: 'Ship it', source: 'user' }, directory: '/work/zephyr-tools' })),
      listed: new Map([listedOn(OTHER_MACHINE, 'z1', 'Zephyr checklist')]),
    });
    const user = await openAndType('zephyr');
    expect(options('Studio')).toEqual([expect.stringContaining('Zephyr checklist')]);
    expect(options('This Mac')).toEqual([expect.stringContaining('Ship it')]);
    await user.keyboard('{Enter}');
    expect(opened).toEqual([onB('z1')]);
  });
});

describe('palette entries', () => {
  it('search sessions as the sidebar does, projects by name and directory, actions by title; archived sessions never', () => {
    const records = new Map(nine.sessions.map((r) => [r.appId, r]));
    const projects = new Map(nine.projects.map((p) => [p.id, p]));
    const quota = idOf('Quota reset recovery');
    records.set(quota, { ...records.get(quota)!, archived: true });
    const found = paletteEntries('quota', { records, projects });
    expect(found.sessions).toEqual([]);
    expect(paletteEntries('MAWS', { records, projects }).projects.map((p) => p.name)).toEqual(['MAWS']);
    expect(paletteEntries('', { records, projects }).actions).toEqual(ACTION_IDS.filter((id) => listable(id, ACTIONS as ActionTable))); // UX wave U6b-5a M4
  });
});

// UX wave U11a M5 (S-10; Interfaces §F, "The Channel's entries"): "<project> · channel" for each project that has one;
// Enter opens the tab, or brings it forward.
it('⏎ on a project’s Channel opens its tab in the shown space; with it open, brings it forward without a second tab', async () => {
  const CHANNEL_ID = '2a3b4c5d-6e7f-4081-9293-a4b5c6d7e8f9';
  const projects = new Map(useSessions.getState().projects);
  const project = [...projects.values()].find((p) => p.name === 'claude-usage-menubar')!; // the one hub project; the others stay plain folders
  projects.set(project.id, { ...project, org: { key: `smns:${CHANNEL_ID}` as OrgKey, name: project.name, source: 'smns', smnsId: CHANNEL_ID } });
  useSessions.setState({ projects });
  useLayout.getState().openSession(idOf('Charter + research'));
  const user = await openAndType('channel');
  await user.keyboard('{Enter}');
  expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'channel', project: CHANNEL_ID });
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => useLayout.getState().activateTab(`session:${idOf('Charter + research')}`));
  act(() => runAction('palette.open'));
  await user.keyboard('channel');
  await user.keyboard('{Enter}');
  expect(activeTab(useLayout.getState().main)).toMatchObject({ kind: 'channel', project: CHANNEL_ID });
  expect(allTabs(useLayout.getState().main).filter((tab) => tab.kind === 'channel')).toHaveLength(1);
});

it('bounds the mounted results while searching the entire index', async () => {
  const template = nine.sessions[0];
  const records = Array.from({ length: 120 }, (_, n) => ({ ...template, appId: at(`large-${n}` as AppSessionId), title: { ...template.title, text: `Indexed session ${n}` } }));
  useSessions.setState({ records: new Map(records.map((r) => [r.appId, r])) });
  await openAndType('');
  act(() => usePalette.setState({ query: 'Indexed' })); // UX wave U6b-5a M4: with nothing typed there is no Sessions group, only Recent
  expect(within(group('Sessions')!).getAllByRole('option')).toHaveLength(50);
  expect(within(dialog()).getByText('First 50 shown')).toBeTruthy(); // the word cut (W119)
  act(() => usePalette.setState({ query: 'Indexed session 119' }));
  expect(options('Sessions')).toEqual([expect.stringContaining('Indexed session 119')]);
});

// UX wave U6b-5a M4 (Decision Log 16 (ii)): S5's following of the first row is the All scope's; in Conversations a retry
// while indexing that adds an earlier hit leaves the selection where it was, and Enter runs it
it('keeps the Conversations selection by value when an indexing retry adds an earlier hit', async () => {
  vi.useFakeTimers();
  const quota = idOf('Quota reset recovery');
  const charter = idOf('Charter + research');
  const invoke = vi.spyOn(ipc, 'invoke')
    .mockResolvedValueOnce({ ok: true, value: { hits: [{ appSessionId: quota, snippet: 'a needle' }], indexing: true, incomplete: false } } as never)
    .mockResolvedValue({ ok: true, value: { hits: [{ appSessionId: charter, snippet: 'an earlier needle' }, { appSessionId: quota, snippet: 'a needle' }], indexing: false, incomplete: false } } as never);
  try {
    render(<CommandPalette />);
    act(() => openConversationSearch('needle'));
    await act(() => vi.advanceTimersByTimeAsync(150));
    const selectedValue = () => within(dialog()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.dataset.value;
    expect(selectedValue()).toBe(`session:${quota}`);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(within(dialog()).getAllByRole('option').map((o) => o.dataset.value)).toEqual([`session:${charter}`, `session:${quota}`]); // the control: the earlier hit is drawn first
    expect(selectedValue()).toBe(`session:${quota}`);
    fireEvent.keyDown(within(dialog()).getByRole('combobox'), { key: 'Enter' });
    expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${quota}`);
  } finally { invoke.mockRestore(); vi.useRealTimers(); }
});

it('detaches the selection when an indexing retry replaces the selected hit, until the person moves it', async () => {
  vi.useFakeTimers();
  const quota = idOf('Quota reset recovery');
  const charter = idOf('Charter + research');
  const invoke = vi.spyOn(ipc, 'invoke')
    .mockResolvedValueOnce({ ok: true, value: { hits: [{ appSessionId: quota, snippet: 'old needle' }], indexing: true, incomplete: false } } as never)
    .mockResolvedValue({ ok: true, value: { hits: [{ appSessionId: charter, snippet: 'new needle' }], indexing: false, incomplete: false } } as never);
  try {
    render(<CommandPalette />);
    act(() => openConversationSearch('needle'));
    await act(() => vi.advanceTimersByTimeAsync(150));
    expect(within(dialog()).getByRole('option', { selected: true }).dataset.value).toBe(`session:${quota}`);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(within(dialog()).getByRole('option').dataset.value).toBe(`session:${charter}`);
    const input = within(dialog()).getByRole('combobox');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(within(dialog()).queryByRole('option', { selected: true })).toBeNull();
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(within(dialog()).getByRole('option', { selected: true }).dataset.value).toBe(`session:${charter}`);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${charter}`);
  } finally { invoke.mockRestore(); vi.useRealTimers(); }
});

// UX wave U6b-5a, the delta review's H6: with no row drawn there is no selection, so ⌘⏎ opens nothing. The rows here go
// without a change of the text: cmdk 1.1.1 clears its value on a new search, and when its selected row unmounts alone,
// but of several rows unmounting together it looks only at the last one's removal, so the selected value is left behind
it('with no row drawn after an indexing retry finds no hits, selects nothing and opens nothing on ⌘⏎', async () => {
  vi.useFakeTimers();
  useLayout.getState().openSession(idOf('Charter + research'));
  const quota = idOf('Quota reset recovery');
  const invoke = vi.spyOn(ipc, 'invoke')
    .mockResolvedValueOnce({ ok: true, value: { hits: [{ appSessionId: quota, snippet: 'a needle' }, { appSessionId: idOf('Charter + research'), snippet: 'another needle' }], indexing: true, incomplete: false } } as never)
    .mockResolvedValue({ ok: true, value: { hits: [], indexing: false, incomplete: false } } as never);
  try {
    render(<CommandPalette />);
    act(() => openConversationSearch('needle'));
    await act(() => vi.advanceTimersByTimeAsync(150));
    expect(within(dialog()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.dataset.value).toBe(`session:${quota}`); // the control
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(invoke).toHaveBeenCalledTimes(2);
    const input = within(dialog()).getByRole('combobox');
    expect(within(dialog()).queryAllByRole('option')).toEqual([]);
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
    expect(allTabs(useLayout.getState().main).map((tab) => tab.id)).not.toContain(`session:${quota}`);
    expect(screen.queryByRole('dialog')).not.toBeNull();
  } finally { invoke.mockRestore(); vi.useRealTimers(); }
});

// The word cut (W116, W117): a search under way is a quiet spinner, never the empty word; an index still building keeps
// the results it has.
it('says nothing matches only once a search has settled, a spinner standing for one that is out', async () => {
  vi.useFakeTimers();
  const id = idOf('Quota reset recovery');
  let answer: (value: unknown) => void = () => {};
  const invoke = vi.spyOn(ipc, 'invoke').mockImplementation(() => new Promise((resolve) => (answer = resolve)) as never);
  try {
    render(<CommandPalette />);
    act(() => openConversationSearch('needle'));
    await act(() => vi.advanceTimersByTimeAsync(650)); // the search asked at 150 ms, the spinner drawn after its own delay
    expect(within(dialog()).getByRole('progressbar', { name: 'Searching conversations' })).toBeTruthy();
    expect(within(dialog()).queryByText('Nothing matches'), 'no empty word beside the spinner while the query is out').toBeNull();
    await act(async () => answer({ ok: true, value: { hits: [{ appSessionId: id, snippet: 'Available conversation text' }], indexing: true, incomplete: false } }));
    expect(within(dialog()).queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('Available conversation text')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1000)); // the indexing retry asks again
    await act(async () => answer({ ok: true, value: { hits: [], indexing: false, incomplete: false } }));
    expect(within(dialog()).getByText('Nothing matches'), 'a settled empty answer says so').toBeTruthy();
  } finally { invoke.mockRestore(); vi.useRealTimers(); }
});

it('shows terminal incomplete indexing without polling forever or hiding available results', async () => {
  vi.useFakeTimers();
  const id = idOf('Quota reset recovery');
  const invoke = vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { hits: [{ appSessionId: id, snippet: 'Available conversation text' }], indexing: false, incomplete: true } } as never);
  try {
    render(<CommandPalette />);
    act(() => openConversationSearch('needle'));
    await act(() => vi.advanceTimersByTimeAsync(150));
    expect(screen.queryByRole('status')).toBeNull(); // a permanent indexing gap is quiet while there is a match
    expect(screen.getByText('Available conversation text')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(invoke).toHaveBeenCalledTimes(1);
  } finally { invoke.mockRestore(); vi.useRealTimers(); }
});

it.each([
  ['...red apple <message>green pear</message> blue plum...', '...red apple green pear blue plum...'],
  ['green pear</message>...', 'green pear...'],
  ['Use `<message>` for green pear, not <example>.', 'Use `<message>` for green pear, not <example>.'],
])('conversation snippets hide owner wrappers without hiding words: %s', (snippet, shown) => {
  expect(conversationSnippet(snippet)).toBe(shown);
});

// UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, M4; decisions 18 and 20; B6): with
// nothing typed the palette opens on Recent, the sessions and artifacts opened in this run (`keymap/visits.ts`), filled
// with the sessions most recently active; an artifact's row is drawn with the title its machine answers.
describe('Recent', () => {
  let bridge: unknown;
  beforeEach(() => void (bridge = window.maws));
  afterEach(() => void (window.maws = bridge as PreloadBridge));

  it('lists Recent first with nothing typed: newest first, mixed, filled by activity, eight at most; no Sessions group, no notice, no Library row', async () => {
    const notes = libraryRow(1, { title: 'Launch notes' });
    const fake = fakeClient({ 'library.get': (input: { artifactId: string }) => ({ row: input.artifactId === notes.id ? notes : null }) });
    window.maws = fake.client as unknown as PreloadBridge;
    const archived = idOf('Somersault terminal run'); // the second most recently active
    const records = new Map(useSessions.getState().records);
    records.set(archived, { ...records.get(archived)!, archived: true });
    useSessions.setState({ records });
    useVisits.setState({
      opened: [
        { kind: 'artifact', artifactId: notes.id, machine: TEST_MACHINE },
        { kind: 'session', appSessionId: idOf('Quota reset recovery') },
        { kind: 'artifact', artifactId: artifactId(2), machine: TEST_MACHINE }, // no longer exists: answered null
        { kind: 'session', appSessionId: archived },
      ],
    });
    await openAndType('');
    await vi.waitFor(() => expect(options('Recent')[0]).toContain('Launch notes')); // the control: the one that exists, by the same read
    expect(options('Recent')).toEqual([
      expect.stringContaining('Launch notes'),
      expect.stringContaining('Quota reset recovery'),
      expect.stringContaining('Usage reset countdown'), // then by last activity: the archived one and Quota left out
      expect.stringContaining('Terminal workflow notes'),
      expect.stringContaining('Trace stream reconnects'),
      expect.stringContaining('Settings idle probe'),
      expect.stringContaining('SDK wire inventory'),
      expect.stringContaining('Charter + research'),
    ]);
    expect(options('Recent')).toHaveLength(RECENT_MAX);
    expect(fake.invoked('library.get')).toEqual([{ artifactId: notes.id }, { artifactId: artifactId(2) }]);
    expect(fake.machines('library.get')).toEqual([TEST_MACHINE, TEST_MACHINE]);
    expect(group('Sessions')).toBeNull();
    expect(within(dialog()).queryByText('First 50 shown')).toBeNull();
    expect(within(dialog()).queryByText(/Search the Library/)).toBeNull();
    const before = (a: string, b: string) => Boolean(group(a)!.compareDocumentPosition(group(b)!) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before('Recent', 'Projects')).toBe(true);
    expect(before('Projects', 'Actions')).toBe(true);
    // S5 (Decision Log 15 (viii)): until the person moves it, the selection follows the first row, so once the artifact's
    // answer is drawn above the session that was first, the artifact is selected and no session stays selected above it
    const selected = within(dialog()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')!;
    expect(selected.dataset.value).toBe(`artifact:${TEST_MACHINE}/${notes.id}`);
    // the widget's own selection follows too: the combobox names the artifact's option as its active descendant
    await vi.waitFor(() => expect(within(dialog()).getByRole('combobox').getAttribute('aria-activedescendant')).toBe(selected.id));
  });

  // M4's second re-review: a late answer that changes the first row sends nothing the rest of the app reads as a key
  it('follows a late first row without a key event: a profile’s action rebound to Home is not run; the person’s Home is', async () => {
    const notes = libraryRow(1, { title: 'Launch notes' });
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    const stop = vi.fn();
    offs.push(connectKeys(window, () => ({ 'composer.stop': 'Home' })), bindChord({ id: 'composer.stop', within: null, run: stop }));
    useVisits.setState({ opened: [{ kind: 'artifact', artifactId: notes.id, machine: TEST_MACHINE }, { kind: 'session', appSessionId: idOf('Quota reset recovery') }] });
    await openAndType('');
    await vi.waitFor(() => expect(fake.pending('library.get')).toBe(1));
    const value = () => within(dialog()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.dataset.value;
    expect(value()).toBe(`session:${idOf('Quota reset recovery')}`);
    await act(() => fake.reply('library.get', { row: notes }));
    await vi.waitFor(() => expect(value()).toBe(`artifact:${TEST_MACHINE}/${notes.id}`));
    const selected = within(dialog()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')!;
    expect(within(dialog()).getByRole('combobox').getAttribute('aria-activedescendant')).toBe(selected.id);
    expect(stop).not.toHaveBeenCalled();
    fireEvent.keyDown(within(dialog()).getByRole('combobox'), { key: 'Home' }); // the control: the person's Home reaches the dispatcher
    expect(stop).toHaveBeenCalledOnce();
  });

  // The branch panel's scalpel-4#1: a moved selection whose row goes falls back to a live row, the first, in one render
  it('falls back to the first row when two artifacts arriving together take the moved selection’s row out', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    useVisits.setState({ opened: [1, 2].map((n) => ({ kind: 'artifact' as const, artifactId: artifactId(n), machine: TEST_MACHINE })) });
    await openAndType('');
    await vi.waitFor(() => expect(fake.pending('library.get')).toBe(2));
    const combobox = within(dialog()).getByRole('combobox');
    const rows = () => within(group('Recent')!).getAllByRole('option');
    expect(rows()).toHaveLength(RECENT_MAX); // eight sessions of the fill
    for (let n = 0; n < RECENT_MAX - 2; n++) fireEvent.keyDown(combobox, { key: 'ArrowDown' }); // to Recent's penultimate row
    const penultimate = rows()[RECENT_MAX - 2]!.dataset.value;
    expect(rows()[RECENT_MAX - 2]!.getAttribute('aria-selected')).toBe('true');
    await act(async () => {
      await Promise.all([fake.reply('library.get', { row: libraryRow(1, { title: 'Field notes' }) }), fake.reply('library.get', { row: libraryRow(2, { title: 'Field report' }) })]);
    });
    await vi.waitFor(() => expect(rows()[0]!.textContent).toContain('Field notes'));
    expect(rows().map((o) => o.dataset.value)).not.toContain(penultimate); // the moved row went with the fill's last two
    const selected = within(dialog()).getAllByRole('option').filter((o) => o.getAttribute('aria-selected') === 'true');
    expect(selected).toEqual([rows()[0]]);
    expect(combobox.getAttribute('aria-activedescendant')).toBe(rows()[0]!.id);
    fireEvent.keyDown(combobox, { key: 'Enter' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(activeTab(useLayout.getState().main)?.id).toBe(`artifact:${TEST_MACHINE}:${artifactId(1)}`);
  });

  // Decision Log 16 (v): Recent's reads are staged, no more out at once than the slots left in the first eight
  it('has no more library.get reads out than slots are left, and a null answer frees its slot for the next read', async () => {
    const fake = fakeClient();
    window.maws = fake.client as unknown as PreloadBridge;
    useVisits.setState({ opened: [{ kind: 'session', appSessionId: idOf('Quota reset recovery') }, ...Array.from({ length: 9 }, (_, n) => ({ kind: 'artifact' as const, artifactId: artifactId(n + 1), machine: TEST_MACHINE }))] });
    await openAndType('');
    await vi.waitFor(() => expect(fake.pending('library.get')).toBe(7));
    expect(options('Recent')[0]).toContain('Quota reset recovery'); // a session's row is drawn at once
    expect(fake.invoked('library.get')).toEqual(Array.from({ length: 7 }, (_, n) => ({ artifactId: artifactId(n + 1) })));
    await act(() => fake.reply('library.get', { row: null })); // the first no longer exists
    await vi.waitFor(() => expect(fake.invoked('library.get')).toHaveLength(8));
    expect(fake.invoked('library.get')[7]).toEqual({ artifactId: artifactId(8) });
    expect(fake.pending('library.get')).toBe(7);
  });

  it('opens a recent session’s tab on ⏎, and a recent artifact by the artifact link’s rule', async () => {
    const notes = libraryRow(1, { title: 'Launch notes' });
    window.maws = fakeClient({ 'library.get': { row: notes } }).client as unknown as PreloadBridge;
    useVisits.setState({ opened: [{ kind: 'session', appSessionId: idOf('Quota reset recovery') }, { kind: 'artifact', artifactId: notes.id, machine: TEST_MACHINE }] });
    const user = await openAndType('');
    await vi.waitFor(() => expect(options('Recent')[1]).toContain('Launch notes'));
    await user.keyboard('{Enter}');
    expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${idOf('Quota reset recovery')}`);
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => runAction('palette.open'));
    await vi.waitFor(() => expect(options('Recent')[1]).toContain('Launch notes'));
    await user.click(within(group('Recent')!).getAllByRole('option')[1]!);
    expect(screen.queryByRole('dialog')).toBeNull();
    const shown = `artifact:${TEST_MACHINE}:${notes.id}`;
    // a session on screen and no main tab of the artifact: beside the chat while a build registers the Artifacts tool,
    // else (as here) a main tab
    expect(activeTab(useLayout.getState().main)?.id).toBe(shown);
  });
});

// UX wave U6b-5a (M4; S5; decisions 19 to 22; Interfaces §E): with text typed, "Artifacts" lists the Library's matches of
// this Mac and of each machine the conversation search asks, 150 ms after the last keystroke, one group per machine by
// name when more than one has matches; an answer for an older query is dropped, a later one adds rows and moves no
// selection; the last row opens the Library on the text.
describe('Artifacts in the palette', () => {
  const THIRD = 'ThirdMachineRef0000000' as MachineRef;
  type Held = { input: unknown; machine: MachineRef | undefined; resolve(value: unknown): void };
  let held: Held[];
  let restore: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    held = [];
    const invoke = vi.spyOn(ipc, 'invoke').mockImplementation(((name: string, input: unknown, opts?: { machine?: MachineRef }) =>
      name === 'library.list'
        ? new Promise((resolve) => held.push({ input, machine: opts?.machine, resolve }))
        : Promise.resolve({ ok: false, error: { code: 'internal', message: 'not staged' } })) as never);
    restore = () => invoke.mockRestore();
    render(<CommandPalette />);
  });
  afterEach(() => {
    restore();
    vi.useRealTimers();
    useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  });
  const typed = async (query: string) => {
    act(() => usePalette.setState({ open: true, scope: 'all', query }));
    await act(() => vi.advanceTimersByTimeAsync(150));
  };
  const answer = async (n: number, rows: ReturnType<typeof libraryRow>[]) => {
    held[n]!.resolve({ ok: true, value: { rows, counts: countsOf(rows) } });
    await act(() => vi.advanceTimersByTimeAsync(0));
  };
  const refuse = async (n: number, code: string) => {
    held[n]!.resolve({ ok: false, error: { code, message: 'no answer' } });
    await act(() => vi.advanceTimersByTimeAsync(0));
  };
  const selected = () => within(dialog()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.dataset.value;
  const enter = () => fireEvent.keyDown(within(dialog()).getByRole('combobox'), { key: 'Enter' });
  const twoMachines = () => {
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-01T00:00:00Z', generation: 0 },
      { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-11-01T00:00:00Z', generation: 1 },
      { ref: THIRD, name: 'Lab', local: false, state: 'up', since: '2026-11-01T00:00:00Z', generation: 1 },
    ]);
    useSessions.setState({ listedMachines: new Set([OTHER_MACHINE, THIRD]) });
  };

  it('asks 150 ms after the last keystroke; an answer that comes later adds its rows and does not move the selection', async () => {
    act(() => usePalette.setState({ open: true, scope: 'all', query: 'quo' }));
    await act(() => vi.advanceTimersByTimeAsync(100));
    act(() => usePalette.setState({ query: 'quota' }));
    await act(() => vi.advanceTimersByTimeAsync(149));
    expect(held).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(held.map((h) => [h.input, h.machine])).toEqual([[{ filter: { query: 'quota' } }, undefined]]);
    const quota = `session:${idOf('Quota reset recovery')}`;
    expect(selected()).toBe(quota);
    await answer(0, [libraryRow(1, { title: 'Quota notes' })]);
    expect(options('Artifacts')).toEqual([expect.stringContaining('Quota notes')]);
    expect(selected()).toBe(quota);
    enter();
    expect(activeTab(useLayout.getState().main)?.id).toBe(quota);
  });

  // S5 (Decision Log 15 (viii)): the selection follows the first row until the person moves it
  it('selects the first row as answers arrive: a title typed with nothing else matching selects the artifact once it is drawn, and Enter opens it', async () => {
    await typed('launch');
    expect(selected()).toBe('library:search'); // the only row before the answer
    await answer(0, [libraryRow(1, { title: 'Launch notes' })]);
    expect(selected()).toBe(`artifact:${TEST_MACHINE}/${artifactId(1)}`);
    enter();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(activeTab(useLayout.getState().main)?.id).toBe(`artifact:${TEST_MACHINE}:${artifactId(1)}`);
    expect(useLayout.getState().destination).toBeNull(); // not the Library
  });

  it('keeps a selection the person moved by value when a later answer comes above it', async () => {
    await typed('quota');
    const quota = `session:${idOf('Quota reset recovery')}`;
    expect(selected()).toBe(quota);
    fireEvent.keyDown(within(dialog()).getByRole('combobox'), { key: 'ArrowDown' });
    const moved = selected();
    expect(moved).not.toBe(quota);
    await answer(0, [libraryRow(1, { title: 'Quota notes' })]);
    expect(options('Artifacts')).toEqual([expect.stringContaining('Quota notes')]);
    expect(selected()).toBe(moved);
    act(() => usePalette.setState({ query: 'quota ' })); // the control: new text gives the selection back to the first row
    expect(selected()).toBe(quota);
  });

  it('holds the row under a press while an earlier group answers', async () => {
    await typed('quota');
    const library = within(dialog()).getByRole('option', { name: /Search the Library/ });
    fireEvent.pointerDown(library);
    await answer(0, [libraryRow(1, { title: 'Quota notes' })]);
    expect(options('Artifacts')).toEqual([]);
    fireEvent.pointerUp(library);
    fireEvent.click(library);
    expect(useLibraryView.getState().query).toBe('quota');
  });

  it('pins a moved selection’s position when results arrive above it', async () => {
    await typed('quota');
    const list = within(dialog()).getByRole('listbox');
    const library = within(dialog()).getByRole('option', { name: /Search the Library/ });
    const top = () => (options('Artifacts').length > 0 ? 130 : 60) - list.scrollTop;
    vi.spyOn(library, 'getBoundingClientRect').mockImplementation(() => ({ top: top() }) as DOMRect);
    fireEvent.pointerMove(library);
    const before = top();
    await answer(0, [libraryRow(1, { title: 'Quota notes' })]);
    expect(options('Artifacts')).toHaveLength(1);
    expect(selected()).toBe('library:search');
    expect(top()).toBe(before);
  });

  it('drops an answer for the older of two queries released last', async () => {
    await typed('artifact');
    await typed('artifact 2');
    expect(held).toHaveLength(2);
    await answer(1, [libraryRow(2)]);
    expect(options('Artifacts')).toEqual([expect.stringContaining('Artifact 2')]); // the control: the newer answer is drawn
    await answer(0, [libraryRow(1), libraryRow(2)]);
    expect(options('Artifacts')).toEqual([expect.stringContaining('Artifact 2')]);
  });

  it('draws one group per machine by name when two have matches', async () => {
    twoMachines();
    await typed('plan');
    await answer(0, [libraryRow(1, { title: 'Plan A' })]);
    expect(options('Artifacts')).toHaveLength(1);
    await answer(1, [libraryRow(2, { title: 'Plan B' })]);
    await refuse(2, 'timeout');
    expect(group('Artifacts')).toBeNull();
    expect(options('Artifacts · This Mac')).toEqual([expect.stringContaining('Plan A')]);
    expect(options('Artifacts · Studio')).toEqual([expect.stringContaining('Plan B')]);
    expect(group('Artifacts · Lab')).toBeNull();
    expect(within(dialog()).getByRole('status').textContent).toContain('Type again to retry.');
    expect(within(dialog()).getByRole('status').textContent).toContain('Lab');
    expect(within(dialog()).queryByRole('alert')).toBeNull();
  });

  it('ends on the row “Search the Library for …”, which sets the Library’s query and opens its page', async () => {
    useLibraryView.setState({ view: 'pinned', query: 'old', kind: 'document', spaceId: null, machine: OTHER_MACHINE });
    await typed('  quarter ');
    const last = within(dialog()).getAllByRole('option').at(-1)!;
    expect(last.textContent).toBe('Search the Library for “quarter”');
    fireEvent.click(last);
    expect(useLibraryView.getState()).toEqual({ view: 'all', query: 'quarter', kind: null, spaceId: null, machine: null });
    expect(useLayout.getState().destination).toEqual({ kind: 'library' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
