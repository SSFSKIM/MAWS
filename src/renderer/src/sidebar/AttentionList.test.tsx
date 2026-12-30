// The sidebar's Attention view as a person works it (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The
// sidebar"): what each list says and holds, the acts by key, menu and drag, and a list that holds still while they are in
// it. What is placed where is `triage/places.test.ts`'s, the order inside each list `arrange.test.ts`'s.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { item, record } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { closeDialog, useDialogs } from '../sessions/dialogs';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { activeTab } from '../stores/layout-model';
import { useMachines } from '../stores/machines';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { TOLD } from '../triage/copy';
import { placesStore } from '../triage/places';
import { SnoozeMenuHost } from '../triage/SnoozeMenu';
import { Sidebar } from './Sidebar';
import { useSidebarView } from './view';

const nine = scenarioFile('nine-sessions');
const page = pageScenario(nine);
const idOf = (title: string) => page.sessions.find((r) => r.title.text === title)!.appId;
const bareIdOf = (title: string) => nine.sessions.find((r) => r.title.text === title)!.appId;
const NOW = Date.parse('2026-09-28T10:10:00Z'); // the scenario's own day

let fake: FakeClient;
let revision = 0;
beforeEach(() => {
  vi.setSystemTime(NOW);
  resetShellStores();
  useNotices.setState({ notices: [] });
  fillStores(nine);
  revision = 0;
  fake = fakeClient({
    // As src/services/triage/store.ts answers an act
    'triage.act': (asked: Record<string, unknown>) => {
      const entry: Record<string, unknown> = { ...asked, at: new Date().toISOString(), revision: (revision += 1), undoable: true };
      delete entry.standing;
      return { entry, changed: true };
    },
    'session.archive': ({ appSessionId }: { appSessionId: AppSessionId }) => {
      if (at(appSessionId) === idOf('Charter + research')) return { status: 'skipped_live', holder: { kind: 'self' } }; // the one that runs
      const known = useSessions.getState().records.get(at(appSessionId))!;
      useSessions.getState().applyChanged({ record: { ...known, archived: true }, cause: 'update', revision: useSessions.getState().revision + 1 }, TEST_MACHINE);
      return { archived: true };
    },
  });
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  closeDialog();
  delete (window as { maws?: PreloadBridge }).maws;
});

const view = () => render(<><Sidebar /><SnoozeMenuHost /><button>Outside</button></>);
const tree = () => screen.getByRole('tree', { name: 'Attention' });
const heading = (name: string) => within(tree()).getByRole('treeitem', { name: new RegExp(`^${name}, \\d`) });
const list = (name: string) => document.querySelector<HTMLElement>(`[data-list="${name}"]`)!;
const rows = (name: string) => [...list(name).querySelectorAll('[data-kind="session"], [data-kind="listed"]')].map((row) => row.getAttribute('aria-label'));
const row = (title: string) => screen.getByRole('treeitem', { name: title });
const open = (...lists: ('attention' | 'working' | 'snoozed' | 'quiet' | 'completed')[]) => act(() => useSidebarView.setState((s) => ({ state: { ...s.state, open: lists } })));
const placeOf = (title: string) => placesStore.getState().of.get(idOf(title))?.placed.place;
const outside = () => screen.getByRole('button', { name: 'Outside' });
const press = (element: Element, key: string, code: string) => fireEvent.keyDown(element, { key, code, ctrlKey: true });
const toastNow = () => useNotices.getState().notices.at(-1)?.text;

describe('the four lists', () => {
  it('opens on what needs the person, the other three saying how many they hold and drawing no row', () => {
    view();
    expect(within(tree()).getAllByRole('treeitem').filter((item) => item.dataset.kind === 'list').map((item) => [item.getAttribute('aria-label'), item.getAttribute('aria-expanded')])).toEqual([
      ['Needs attention, 4', 'true'],
      ['Working, 7, 2 running', 'false'],
      ['Snoozed, 0', 'false'],
      ['Completed, 0', 'false'],
    ]);
    // What waits for an answer first, the longest wait's project at the top; then what was only said
    expect(rows('attention').at(-1)).toBe('Terminal workflow notes');
    expect([...rows('attention')].sort()).toEqual(['Fix sidebar drag', 'Quota reset recovery', 'Sidebar interaction pass', 'Terminal workflow notes']);
    expect(rows('working')).toEqual([]);
  });

  it('names each row’s mark, list and project to a reader, and each list’s group by its heading', () => {
    view();
    const words = row('Quota reset recovery').getAttribute('aria-describedby')!.split(' ').map((id) => {
      const element = document.getElementById(id)!;
      return element.querySelector('[role="img"]')?.getAttribute('aria-label') ?? element.textContent;
    });
    expect(words).toEqual(['Plan review', 'Needs attention', 'codex_somersault']);
    expect(within(list('attention')).getByRole('group', { name: 'Needs attention' }).contains(row('Quota reset recovery'))).toBe(true);
    expect(row('Quota reset recovery').getAttribute('aria-level')).toBe('2');
  });

  it('opens and closes by a click and stays as it was left', async () => {
    view();
    await userEvent.click(heading('Working'));
    expect(rows('working')).toHaveLength(7);
    expect(useSidebarView.getState().state.open.sort()).toEqual(['attention', 'working']);
    await userEvent.click(heading('Needs attention'));
    expect(rows('attention')).toEqual([]);
    expect(useSidebarView.getState().state.open).toEqual(['working']);
  });

  // Its heading is stuck in view wherever the list stands, so a list opened below the sidebar's end would show nothing
  it('brings a list into view as it is opened, and moves nothing as one is closed', async () => {
    const shown: Element[] = [];
    Element.prototype.scrollIntoView = function scrolled(this: Element) { shown.push(this); };
    onTestFinished(() => void Reflect.deleteProperty(Element.prototype, 'scrollIntoView'));
    view();
    await userEvent.click(heading('Working'));
    expect(shown).toEqual([within(list('working')).getByRole('group', { name: 'Working' })]);
    await userEvent.click(heading('Working'));
    expect(shown).toHaveLength(1);
  });

  it('keeps what has been quiet for three days folded inside Snoozed, counted apart', async () => {
    vi.setSystemTime(NOW + 4 * 86_400_000);
    open('attention', 'snoozed');
    view();
    expect(heading('Snoozed').getAttribute('aria-label')).toBe('Snoozed, 0');
    const quiet = heading('Quiet for 3 days');
    expect(quiet.getAttribute('aria-expanded')).toBe('false');
    expect(quiet.getAttribute('aria-level')).toBe('2');
    expect(rows('snoozed')).toEqual([]);
    await userEvent.click(quiet);
    expect(rows('snoozed')).toContain('SDK wire inventory');
    expect(rows('attention'), 'what waits is never quiet').toContain('Fix sidebar drag');
  });

  it('says that nothing needs the person', () => {
    fillStores(scenarioFile('empty'));
    useMachines.getState().applyRoster([]); // no other machine: unreported.test.tsx has those
    onTestFinished(() => useMachines.setState(useMachines.getInitialState(), true));
    view();
    expect(screen.getByText('Nothing needs you right now.')).toBeTruthy();
  });

  it('switches between its two views by a click and the arrow keys, and shows the one it was left in', async () => {
    view();
    const tab = (name: string) => screen.getByRole('tab', { name });
    expect(screen.getAllByRole('tab').map((one) => one.textContent)).toEqual(['Attention', 'Projects']);
    await userEvent.click(tab('Projects'));
    expect(screen.getByRole('tree', { name: 'Projects' })).toBeTruthy();
    expect(useSidebarView.getState().state.view).toBe('projects');
    fireEvent.keyDown(tab('Projects'), { key: 'ArrowLeft' });
    expect(tree()).toBeTruthy();
    expect(document.activeElement).toBe(tab('Attention'));
    expect(tab('Projects').tabIndex).toBe(-1);
  });
});

describe('the acts by key', () => {
  it('⌃X completes a row that stays, focused, until it is left; the arrow then goes on to the next, so ⌃X ↓ clears the list', async () => {
    const user = userEvent.setup();
    view();
    const before = rows('attention');
    for (const title of before) {
      if (document.activeElement === document.body) act(() => row(title!).focus());
      expect(document.activeElement).toBe(row(title!));
      press(row(title!), 'x', 'KeyX');
      await waitFor(() => expect(row(title!).dataset.place).toBe('completed'));
      expect(rows('attention')).toContain(title);
      await user.keyboard('{ArrowDown}');
    }
    expect(rows('attention')).toEqual([]);
    expect(heading('Completed').getAttribute('aria-label')).toBe('Completed, 4');
    expect(document.activeElement).toBe(heading('Working'));
  });

  it('a second ⌃X archives the same session, and the keyboard goes to the row after it', async () => {
    view();
    const [, second, third] = rows('attention');
    act(() => useSessions.setState((s) => ({ digests: new Map(s.digests).set(idOf(second!), { ...s.digests.get(idOf(second!))!, phase: 'idle' }) }))); // nothing runs in it, so it is archived at once
    act(() => row(second!).focus());
    press(row(second!), 'x', 'KeyX');
    await waitFor(() => expect(row(second!).dataset.place).toBe('completed'));
    press(row(second!), 'x', 'KeyX');
    await waitFor(() => expect(fake.invoked('session.archive')).toEqual([expect.objectContaining({ appSessionId: bareIdOf(second!) })]));
    await waitFor(() => expect(screen.queryByRole('treeitem', { name: second! })).toBeNull());
    expect(document.activeElement).toBe(row(third!));
  });

  it('⌃S asks until when, and the row stays in place with its new end until it is left', async () => {
    view();
    act(() => row('Quota reset recovery').focus());
    press(row('Quota reset recovery'), 's', 'KeyS');
    const menu = await screen.findByRole('dialog', { name: 'Snooze Quota reset recovery' });
    await userEvent.click(within(menu).getByRole('button', { name: /^In 1 hour/ }));
    await waitFor(() => expect(row('Quota reset recovery').dataset.place).toBe('snoozed'));
    expect(rows('attention')).toContain('Quota reset recovery');
    await waitFor(() => expect(document.activeElement).toBe(row('Quota reset recovery')));
    act(() => outside().focus());
    await waitFor(() => expect(rows('attention')).not.toContain('Quota reset recovery'));
    expect(heading('Snoozed').getAttribute('aria-label')).toMatch(/^Snoozed, 1, next /);
  });

  it('Enter and Space open the session', () => {
    view();
    for (const key of ['Enter', ' ']) {
      const title = key === 'Enter' ? 'Quota reset recovery' : 'Terminal workflow notes';
      fireEvent.keyDown(row(title), { key });
      expect(activeTab(useLayout.getState().main)).toMatchObject({ appSessionId: idOf(title) });
    }
  });
});

describe('the acts by pointer', () => {
  it('shows Snooze and Complete in place of the age while the pointer is on the row, and a click on one does not open it', async () => {
    view();
    const last = row('Terminal workflow notes');
    expect(within(last).queryByRole('button')).toBeNull();
    fireEvent.pointerOver(last);
    expect(within(last).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Snooze', 'Complete']);
    expect(last.querySelector('[data-session-age]')).toBeNull();
    fireEvent.click(within(last).getByRole('button', { name: 'Complete' }));
    expect(activeTab(useLayout.getState().main)).toBeNull();
    await waitFor(() => expect(rows('attention')).not.toContain('Terminal workflow notes')); // what the person did moves at once
    expect(toastNow()).toBe(TOLD.completed('Terminal workflow notes'));
  });

  const menuOf = async (title: string) => {
    fireEvent.contextMenu(row(title));
    return within(await screen.findByRole('menu')).getAllByRole('menuitem').map((one) => one.textContent);
  };
  const acts = ['Snooze…⌃S', 'Complete⌃X', 'Move to Working', 'Wake now', 'Reopen', 'Archive⌃X', 'Archive⌃X ⌃X', 'Mark read', 'Mark unread'];
  const shut = async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  };

  it('offers in its menu what can be done from where it is, Move to Working only for what was said', async () => {
    open('attention', 'snoozed', 'completed');
    view();
    expect((await menuOf('Terminal workflow notes')).filter((word) => acts.includes(word!))).toEqual(['Snooze…⌃S', 'Complete⌃X', 'Move to Working', 'Archive⌃X ⌃X', 'Mark read']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move to Working' }));
    await waitFor(() => expect(placeOf('Terminal workflow notes')).toBe('working'));
    expect((await menuOf('Fix sidebar drag')).filter((word) => acts.includes(word!))).toEqual(['Snooze…⌃S', 'Complete⌃X', 'Archive⌃X ⌃X', 'Mark read']);
    await userEvent.click(screen.getByRole('menuitem', { name: /^Complete/ }));
    await waitFor(() => expect(rows('completed')).toEqual(['Fix sidebar drag']));
    expect((await menuOf('Fix sidebar drag')).filter((word) => acts.includes(word!))).toEqual(['Reopen', 'Archive⌃X', 'Mark read']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reopen' }));
    await waitFor(() => expect(rows('attention')).toContain('Fix sidebar drag'));
  });

  it('opens the snooze menu at the row once its own menu has closed, and the row wakes from there', async () => {
    open('attention', 'snoozed');
    view();
    await menuOf('Quota reset recovery');
    await userEvent.click(screen.getByRole('menuitem', { name: /^Snooze…/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Snooze Quota reset recovery' })).getByRole('button', { name: 'Until I wake it' }));
    await waitFor(() => expect(rows('snoozed')).toEqual(['Quota reset recovery']));
    expect((await menuOf('Quota reset recovery')).filter((word) => acts.includes(word!))).toEqual(['Wake now', 'Snooze…⌃S', 'Complete⌃X', 'Archive⌃X ⌃X', 'Mark read']);
    await shut();
  });

  it('asks before it archives a session that runs', async () => {
    open('working');
    view();
    await menuOf('Charter + research');
    await userEvent.click(screen.getByRole('menuitem', { name: /^Archive/ }));
    await waitFor(() => expect(useDialogs.getState().open).toMatchObject({ kind: 'archive', appSessionId: idOf('Charter + research') }));
    expect(rows('working')).toContain('Charter + research');
  });
});

describe('a session dropped on a heading', () => {
  const carry = (title: string) => {
    const data = new Map<string, string>();
    const dataTransfer = { types: [] as string[], effectAllowed: '', dropEffect: '', setData: (type: string, value: string) => void (data.set(type, value), dataTransfer.types.push(type)), getData: (type: string) => data.get(type) ?? '' };
    fireEvent.dragStart(row(title), { dataTransfer });
    return dataTransfer;
  };
  const drop = (title: string, on: string) => {
    const dataTransfer = carry(title);
    fireEvent.dragOver(heading(on), { dataTransfer });
    expect(heading(on).dataset.drop).toBe('true');
    fireEvent.drop(heading(on), { dataTransfer });
    expect(heading(on).dataset.drop).toBeUndefined();
  };

  it('is completed on Completed, asked about on Snoozed, dealt with on Working, and taken back on Needs attention', async () => {
    open('attention', 'completed');
    view();
    drop('Quota reset recovery', 'Completed');
    await waitFor(() => expect(placeOf('Quota reset recovery')).toBe('completed'));
    drop('Quota reset recovery', 'Needs attention');
    await waitFor(() => expect(placeOf('Quota reset recovery')).toBe('attention'));
    drop('Terminal workflow notes', 'Working');
    await waitFor(() => expect(placeOf('Terminal workflow notes')).toBe('working'));
    drop('Fix sidebar drag', 'Snoozed');
    const menu = await screen.findByRole('dialog', { name: 'Snooze Fix sidebar drag' });
    expect(placeOf('Fix sidebar drag')).toBe('attention');
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('is refused on Working while it waits, with the reason', () => {
    view();
    drop('Fix sidebar drag', 'Working');
    expect(placeOf('Fix sidebar drag')).toBe('attention');
    expect(fake.invoked('triage.act')).toEqual([]);
    expect(toastNow()).toBe(TOLD.waits);
  });

  it('lights no heading for anything else that is dragged over it', () => {
    view();
    fireEvent.dragOver(heading('Completed'), { dataTransfer: { types: ['Files'] } });
    expect(heading('Completed').dataset.drop).toBeUndefined();
  });
});

describe('while the person is in the list', () => {
  const asks = (title: string) => act(() => useAttention.getState().applyChanged({ appSessionId: idOf(title), items: [item(idOf(title), 'question', '2026-09-28T10:09:00Z')] }, TEST_MACHINE));

  it('a session that comes to need them is counted and said to be new under the pointer, and listed once it leaves', () => {
    view();
    fireEvent.pointerOver(row('Fix sidebar drag'));
    asks('Settings idle probe');
    expect(rows('attention')).not.toContain('Settings idle probe');
    expect(heading('Needs attention').getAttribute('aria-label')).toBe('Needs attention, 5, 1 new');
    fireEvent.pointerLeave(document.querySelector('.group\\/sidebar')!);
    expect(rows('attention')).toContain('Settings idle probe');
    expect(heading('Needs attention').getAttribute('aria-label')).toBe('Needs attention, 5');
  });

  it('is listed at once under the keyboard alone, the focused row keeping its focus', () => {
    view();
    act(() => row('Quota reset recovery').focus());
    asks('Settings idle probe');
    expect(rows('attention')).toContain('Settings idle probe');
    expect(document.activeElement).toBe(row('Quota reset recovery'));
  });

  it('a row that is answered elsewhere keeps its place, in its new state, until the pointer leaves', () => {
    view();
    const before = rows('attention');
    fireEvent.pointerOver(row('Fix sidebar drag'));
    act(() => useAttention.getState().applyChanged({ appSessionId: idOf('Fix sidebar drag'), items: [] }, TEST_MACHINE));
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(idOf('Fix sidebar drag'), { ...s.records.get(idOf('Fix sidebar drag'))!, unread: false }), recordsVersion: s.recordsVersion + 1 })));
    expect(rows('attention')).toEqual(before);
    fireEvent.pointerLeave(document.querySelector('.group\\/sidebar')!);
    expect(rows('attention')).not.toContain('Fix sidebar drag');
  });

  it('gives the keyboard to the row that follows when the session it was on is gone', () => {
    view();
    const [first, second] = rows('attention');
    act(() => row(first!).focus());
    act(() => useSessions.getState().applyRemoved({ appSessionId: idOf(first!), revision: useSessions.getState().revision + 1 }, TEST_MACHINE));
    expect(document.activeElement).toBe(row(second!));
  });
});

it('a search finds a session whatever its place, and leaves both views as they were', async () => {
  act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(at('put-away' as AppSessionId), record(at('put-away'), { projectId: at('proj-maws') as never, title: { text: 'Sidebar notes', source: 'user' }, updatedAt: '2026-09-20T00:00:00Z' })) })));
  const left = useSidebarView.getState().state;
  view();
  await userEvent.type(screen.getByRole('searchbox'), 'sidebar');
  const found = screen.getAllByRole('treeitem').filter((one) => one.dataset.kind === 'session').map((one) => one.getAttribute('aria-label'));
  expect(found.sort()).toEqual(['Fix sidebar drag', 'Sidebar interaction pass', 'Sidebar notes']);
  await userEvent.keyboard('{Escape}');
  expect(tree()).toBeTruthy();
  expect(useSidebarView.getState().state).toEqual(left);
});
