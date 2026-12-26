// The sidebar's lists while someone is in them (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The
// sidebar"): what is on screen when the pointer comes in stays where it is, whoever had left the keyboard in the list; the
// row the keyboard is on is never lost; and a second ⌃X means the session the first one did. The rules one by one are
// `arrange.test.ts`'s ("holding still"). And while nobody touches it: what sessions write draws only what it changes.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge, ProjectRecord } from '@shared/ipc/schema';
import { addressOf } from '@shared/machine/address';
import { digest, item, project, record, remoteRow } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { closeDialog } from '../sessions/dialogs';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions, type ListedSession } from '../stores/sessions';
import { fillStores, openInSidebar, resetShellStores } from '../test-support/shell-stores';
import { SnoozeMenuHost } from '../triage/SnoozeMenu';
import { Sidebar } from './Sidebar';
import { useSidebarView } from './view';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const orchard = project('orchard', 0);
const session = (name: string, over: Partial<SessionRecord> = {}) => record(name, { projectId: orchard.id, createdAt: hoursAgo(40), updatedAt: hoursAgo(1), ...over });
const pad = (n: number) => String(n).padStart(2, '0');

let fake: FakeClient;
beforeEach(() => {
  vi.setSystemTime(NOW);
  resetShellStores();
  let revision = 0;
  fake = fakeClient({
    'triage.act': (asked: Record<string, unknown>) => {
      const entry: Record<string, unknown> = { ...asked, at: new Date().toISOString(), revision: (revision += 1), undoable: true };
      delete entry.standing;
      return { entry, changed: true };
    },
    'session.archive': () => ({ archived: true }),
  });
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  closeDialog();
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  delete (window as { maws?: PreloadBridge }).maws;
});

const start = (sessions: SessionRecord[], projects = [orchard]) => {
  fillStores({ projects, sessions, digests: sessions.map((one) => digest(one.appId)), attention: [], engine: [], timeline: [] });
  return render(<><Sidebar /><SnoozeMenuHost /><button>Outside</button></>);
};
const open = (...lists: ('attention' | 'working' | 'snoozed' | 'quiet' | 'completed')[]) => act(() => useSidebarView.setState((s) => ({ state: { ...s.state, open: lists } })));
const list = (name: string) => document.querySelector<HTMLElement>(`[data-list="${name}"]`)!;
const rowsIn = (element: Element) => [...element.querySelectorAll('[data-kind="session"], [data-kind="listed"]')].map((row) => row.getAttribute('aria-label'));
const rows = (name: string) => rowsIn(list(name));
const row = (title: string) => screen.getByRole('treeitem', { name: title });
const heading = (name: string) => screen.getByRole('treeitem', { name: new RegExp(`^${name}, \\d`) });
const projectRows = () => [...document.querySelectorAll('[data-kind="project"]')].map((one) => one.getAttribute('aria-label'));
const studioUp = () =>
  act(() =>
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: hoursAgo(5), generation: 0 },
      { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: hoursAgo(5), generation: 0 },
    ]),
  );
const asks = (id: string) => act(() => useAttention.getState().applyChanged({ appSessionId: at(id) as AppSessionId, items: [item(at(id), 'question', hoursAgo(0.1))] }, TEST_MACHINE));
const answered = (id: string) => act(() => useAttention.getState().applyChanged({ appSessionId: at(id) as AppSessionId, items: [] }, TEST_MACHINE));
const started = (id: string, over: Partial<SessionRecord> = {}) => act(() => useSessions.getState().applyChanged({ record: { ...session(id), appId: at(id) as AppSessionId, projectId: at(orchard.id) as never, updatedAt: hoursAgo(0), ...over }, cause: 'discovered', revision: useSessions.getState().revision + 1 }, TEST_MACHINE));
const press = (element: Element, key: string) => fireEvent.keyDown(element, { key, code: `Key${key.toUpperCase()}`, ctrlKey: true });
const completed = (title: string) => waitFor(() => expect(row(title).dataset.place).toBe('completed'));
const leave = () => fireEvent.pointerLeave(document.querySelector('.group\\/sidebar')!);
const archived = () => fake.invoked('session.archive').map((asked) => (asked as { appSessionId: string }).appSessionId);

describe('the pointer that comes to a list the keyboard was left in', () => {
  it('finds each row where it was drawn: one that came to need the person since, and one that is new', () => {
    start([session('apple'), session('pear', { updatedAt: hoursAgo(2) })]);
    open('attention', 'working');
    act(() => heading('Needs attention').focus());
    asks('pear');
    started('plum');
    expect([rows('attention'), rows('working')]).toEqual([['pear'], ['plum', 'apple']]);
    fireEvent.pointerOver(row('pear'));
    expect([rows('attention'), rows('working')]).toEqual([['pear'], ['plum', 'apple']]);
    answered('pear');
    asks('apple');
    expect([rows('attention'), rows('working')], 'and they stay under it').toEqual([['pear'], ['plum', 'apple']]);
    expect(heading('Needs attention').getAttribute('aria-label')).toBe('Needs attention, 1, 1 new');
  });

  it('presses the row it is on, though the press leaves a row that was staying above it', async () => {
    start([session('apple'), session('pear')]);
    asks('apple');
    asks('pear');
    const [first, second] = rows('attention') as [string, string];
    act(() => row(first).focus());
    press(row(first), 'x');
    await completed(first);
    fireEvent.pointerOver(row(second));
    fireEvent.pointerDown(row(second));
    act(() => row(second).focus());
    expect(rows('attention'), 'the button is still down').toEqual([first, second]);
    fireEvent.pointerUp(row(second));
    await waitFor(() => expect(rows('attention')).toEqual([second]));
  });

  it('keeps the projects that are listed, with no more and no fewer while it is there', () => {
    const projects = Array.from({ length: 18 }, (_, n) => project(`plot-${pad(n)}`, n, { createdAt: hoursAgo(100 + n) }));
    start([16, 17].map((n) => record(`in-${n}`, { projectId: projects[n].id, createdAt: hoursAgo(300), updatedAt: hoursAgo(60) })).concat(projects.slice(0, 16).map((one, n) => record(`early-${n}`, { projectId: one.id, createdAt: hoursAgo(300), updatedAt: hoursAgo(1 + n) }))), projects);
    act(() => openInSidebar(null));
    asks('in-17');
    const before = projectRows();
    expect(before).toHaveLength(16);
    expect(before.at(-1)).toBe('plot-17');
    fireEvent.pointerOver(row('plot-03'));
    asks('in-16');
    answered('in-17');
    expect(projectRows()).toEqual(before);
    leave();
    expect(projectRows().at(-1)).toBe('plot-16');
  });
});

it('the projects opened from elsewhere, the pointer at rest on the list, are all there and in their order', () => {
  const projects = Array.from({ length: 18 }, (_, n) => project(`plot-${pad(n)}`, n, { createdAt: hoursAgo(100 + n) }));
  start(projects.map((one, n) => record(`in-${n}`, { projectId: one.id, createdAt: hoursAgo(300), updatedAt: hoursAgo(1 + n) })), projects);
  asks('in-17');
  fireEvent.pointerOver(screen.getByTestId('sidebar-tree')); // below its rows, where nothing goes with the view
  act(() => openInSidebar(null));
  expect(projectRows()).toEqual([...projects.slice(0, 15).map((one) => one.name), 'plot-17']);
});

describe('the row the keyboard is on', () => {
  it('stays in the list when it comes to need the person elsewhere and the keyboard goes to it there', () => {
    start([session('apple'), session('pear')]);
    open('attention', 'working');
    act(() => heading('Needs attention').focus());
    asks('pear');
    fireEvent.keyDown(heading('Needs attention'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(row('pear'));
    expect(rows('attention')).toEqual(['pear']);
  });

  it('is never cut from a long list by a session that comes in before it, so a second ⌃X archives that same one', async () => {
    start(Array.from({ length: 25 }, (_, n) => session(`tree-${pad(n)}`, { updatedAt: hoursAgo(1 + n / 100) })));
    act(() => openInSidebar(at(orchard.id)));
    act(() => row('tree-19').focus());
    press(row('tree-19'), 'x');
    await completed('tree-19');
    asks('tree-23');
    expect(rowsIn(row('orchard')).slice(0, 2)).toEqual(['tree-23', 'tree-00']);
    expect(document.activeElement).toBe(row('tree-19'));
    press(row('tree-19'), 'x');
    await waitFor(() => expect(archived()).toEqual(['tree-19']));
  });

  it('stays under Quiet when it was the only one there, so a second ⌃X archives it', async () => {
    start([session('apple'), session('old', { updatedAt: hoursAgo(96), createdAt: hoursAgo(200) })]);
    open('snoozed', 'quiet');
    act(() => row('old').focus());
    press(row('old'), 'x');
    await completed('old');
    expect(document.activeElement).toBe(row('old'));
    press(row('old'), 'x');
    await waitFor(() => expect(archived()).toEqual(['old']));
  });

  it('keeps the keyboard, and the pointer its hold, when its session gains a record', () => {
    const studio = (id: string) => addressOf(OTHER_MACHINE, id) as AppSessionId;
    const listed = (id: string): [AppSessionId, ListedSession] => [studio(id), { ...remoteRow(OTHER_MACHINE, id, { issued: hoursAgo(1) }), appId: studio(id) }];
    start([session('apple')]);
    studioUp();
    act(() => useSessions.setState({ listed: new Map(['b1', 'b2', 'b3'].map(listed)) }));
    open('attention', 'working');
    const before = rows('working');
    act(() => row('b2').focus());
    fireEvent.pointerOver(row('b2'));
    asks('apple');
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(studio('b2'), record(studio('b2'), { title: { text: 'b2', source: 'user' }, updatedAt: hoursAgo(1) })), recordsVersion: s.recordsVersion + 1 })));
    expect(row('b2').dataset.kind).toBe('session');
    expect(document.activeElement).toBe(row('b2'));
    expect(rows('working'), 'nothing moved under the pointer').toEqual(before);
    expect(rows('attention')).toEqual([]);
  });
});

it('a session is listed under its project when the page hears of it first, and when the project’s key is derived', () => {
  const grove = { ...project('grove', 1, { discovered: true }), id: at('grove') as ProjectRecord['id'] };
  const told = (org?: ProjectRecord['org']) => act(() => useSessions.getState().applyProjects({ projects: [{ ...orchard, id: at(orchard.id) }, { ...grove, ...(org && { org }) }], revision: useSessions.getState().revision + 1 }, TEST_MACHINE));
  start([session('apple')]);
  act(() => openInSidebar(at(orchard.id)));
  act(() => row('apple').focus()); // the row pressed last keeps the keyboard, wherever the pointer goes
  started('plum', { projectId: grove.id, directory: grove.directory });
  told();
  fireEvent.click(within(row('grove')).getByText('grove'));
  expect(rowsIn(row('grove'))).toEqual(['plum']);
  told({ key: `folder:${TEST_MACHINE}:grove` as never, name: 'grove', source: 'folder', smnsId: null });
  expect(rowsIn(row('grove')), 'and while it is open').toEqual(['plum']);
});

it('“Show more” gives the keyboard to the first project it added, past one that was listed already', () => {
  const projects = Array.from({ length: 18 }, (_, n) => project(`plot-${pad(n)}`, n));
  start(projects.map((one, n) => record(`in-${n}`, { projectId: one.id, createdAt: hoursAgo(300), updatedAt: hoursAgo(1 + n) })), projects);
  asks('in-16');
  act(() => openInSidebar(null));
  expect(projectRows().slice(-2)).toEqual(['plot-14', 'plot-16']);
  act(() => row('Show more').focus());
  fireEvent.click(row('Show more'));
  expect(document.activeElement).toBe(row('plot-15'));
});

it('opens another machine’s session through its lane, whether this window holds its record or not', () => {
  const id = addressOf(OTHER_MACHINE, 'b1') as AppSessionId;
  const opened: (AppSessionId | { here: boolean } | undefined)[][] = [];
  const off = registerRemoteOpener('B', (one, how) => opened.push([one.appId, how]));
  start([session('apple')]);
  studioUp();
  act(() => useSessions.setState((s) => ({ listed: new Map([[id, { ...remoteRow(OTHER_MACHINE, 'b1', { issued: hoursAgo(1) }), appId: id }]]), records: new Map(s.records).set(id, record(id, { title: { text: 'b1', source: 'user' }, updatedAt: hoursAgo(1) })) })));
  open('working');
  const before = useLayout.getState().main;
  fireEvent.click(row('b1'));
  fireEvent.click(row('b1'), { metaKey: true });
  off();
  expect(opened).toEqual([[id, undefined], [id, { here: true }]]);
  expect(useLayout.getState().main, 'the opener opens it').toBe(before);
  fireEvent.click(within(list('working')).getByRole('treeitem', { name: 'apple' }));
  expect(useLayout.getState().main).not.toBe(before);
});

it('a project opened under the pointer lists a session that started elsewhere meanwhile', () => {
  start([]);
  act(() => openInSidebar(null));
  fireEvent.pointerOver(row('orchard'));
  started('plum');
  fireEvent.click(within(row('orchard')).getByText('orchard'));
  expect(row('plum')).toBeDefined();
  started('fig');
  expect(screen.queryByRole('treeitem', { name: 'fig' }), 'a list on screen holds still').toBeNull();
});

// Forty terminals write a few lines a second between them, and the window stays open beside them all day
describe('what a running session writes', () => {
  const busy = (id: string, over: Partial<SessionRecord> = {}) => session(id, { holder: { kind: 'terminal', pid: 7 }, held: { state: 'busy', since: null, what: null }, ...over });
  let drawn = 0;
  const begin = () => {
    const sessions = [busy('apple'), busy('pear', { updatedAt: hoursAgo(2) }), session('fig', { updatedAt: hoursAgo(3) }), session('old', { updatedAt: hoursAgo(96), createdAt: hoursAgo(200) })];
    fillStores({ projects: [orchard], sessions, digests: sessions.map((one) => digest(one.appId, { phase: 'foreign', lastTurnEndedAt: one.updatedAt })), attention: [], engine: [], timeline: [] });
    render(<Profiler id="sidebar" onRender={() => { drawn += 1; }}><Sidebar /></Profiler>);
  };
  const writes = (id: string, hours: number, over: Partial<SessionRecord> = {}) => act(() => {
    const held = useSessions.getState().records.get(at(id) as AppSessionId)!;
    const revision = useSessions.getState().revision + 1;
    useSessions.getState().applyChanged({ record: { ...held, updatedAt: hoursAgo(hours), ...over }, cause: 'facts', revision }, TEST_MACHINE);
    useSessions.getState().applyDigest(digest(at(id), { phase: 'foreign', lastTurnEndedAt: hoursAgo(hours), revision }), TEST_MACHINE);
  });

  it('draws nothing while its list is closed, whichever of them wrote last', () => {
    begin();
    open('attention');
    expect(heading('Working').getAttribute('aria-label')).toBe('Working, 3, 2 running');
    drawn = 0;
    for (const [id, hours] of [['apple', 0.9], ['pear', 0.8], ['apple', 0.7], ['pear', 0.6]] as const) writes(id, hours);
    expect(drawn).toBe(0);
    writes('pear', 0.5, { held: { state: 'idle', since: null, what: null } });
    expect(heading('Working').getAttribute('aria-label'), 'its turn’s end is drawn').toBe('Working, 3, 1 running');
  });

  it('is in the order of the projects’ views once one of them is drawn', () => {
    begin();
    writes('pear', 0.1);
    act(() => openInSidebar(at(orchard.id)));
    act(() => useLayout.getState().setSidebar({ sort: 'recency' }));
    expect(rowsIn(row('orchard')).slice(0, 3)).toEqual(['pear', 'apple', 'fig']);
    writes('apple', 0);
    expect(rowsIn(row('orchard')).slice(0, 3)).toEqual(['apple', 'pear', 'fig']);
  });
});
