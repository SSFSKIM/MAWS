// P2-D (the P2 spec, child P2-D, G1 to G5): the chooser over the real session store: a selection that holds while the
// store reorders and drops rows, other machines' sessions, and its pages.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { project, record, remoteRow } from '../../../../test/support/builders';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { useMachines } from '../stores/machines';
import { labelOf } from '../stores/org-projects';
import { formatDateTime } from '@shared/app/date-format';
import { useSessions, type ListedSession } from '../stores/sessions';
import { accessibleDescription } from '../test-support/accessible-text';
import { RESUME_COPY } from './copy';
import { clearPreviewCache } from './preview';
import { ResumeChooser } from './ResumeChooser';

// P5 O6 M2: the store holds the page's ids (addressed); a record keeps the title and directory the builder gives its bare id
const P = project(at('p'), 0, { name: 'maws', directory: '/work/p' });
const Q = project(at('q'), 1, { name: 'usage', directory: '/work/q' });
const pageRecord = (id: string, over: Partial<SessionRecord> = {}) => record(at(id), { title: { text: id, source: 'user' }, directory: `/work/${id}`, ...over });
const minute = (minutes: number) => new Date(Date.UTC(2026, 9, 1, 12, minutes)).toISOString();
const base: SessionRecord[] = [
  pageRecord('alpha', { projectId: P.id, updatedAt: minute(9) }),
  pageRecord('beta', { projectId: P.id, updatedAt: minute(5) }),
  pageRecord('gamma', { projectId: P.id, updatedAt: minute(1) }),
  pageRecord('elsewhere', { projectId: Q.id, updatedAt: minute(3) }),
];

const fill = (records: SessionRecord[]) => useSessions.setState({ records: new Map(records.map((r) => [r.appId, r])), digests: new Map(), projects: new Map([P, Q].map((p) => [p.id, p])) });
// a store write as main's `session.changed` lands one: the record replaced, the rest kept
const change = (appId: string, over: Partial<SessionRecord>) =>
  act(() => {
    const records = new Map(useSessions.getState().records);
    const current = [...records.values()].find((r) => r.appId === at(appId))!;
    records.set(current.appId, { ...current, ...over });
    useSessions.setState({ records });
  });

beforeEach(() => {
  clearPreviewCache();
  window.maws = fakeClient({
    'git.worktree.list': { repoRoot: P.directory, commonDir: `${P.directory}/.git`, worktrees: [] },
    'session.recentTurns': { turns: [], earlier: false, source: 'transcript' },
  }).client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  useSessions.setState({ records: new Map(), digests: new Map(), projects: new Map(), listed: new Map() });
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  delete (window as { maws?: PreloadBridge }).maws;
});

const mount = (projectId: ProjectId | null = P.id as ProjectId) => render(<ResumeChooser context={{ projectId, exclude: null }} close={vi.fn()} />);
const selected = () => screen.getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.querySelector('[data-title]')?.textContent;
const titles = () => screen.queryAllByRole('option').map((o) => o.querySelector('[data-title]')!.textContent);

describe('the resume chooser', () => {
  it('a selection that leaves the list falls back to the first row, which keeps it when the other returns', () => {
    fill(base);
    mount();
    expect(selected()).toBe('alpha');
    change('alpha', { archived: true });
    expect(titles()).toEqual(['beta', 'gamma']);
    expect(selected()).toBe('beta');
    change('alpha', { archived: false });
    expect(titles()).toEqual(['alpha', 'beta', 'gamma']);
    expect(selected()).toBe('beta');
  });

  it('a conversation whose turns all lie before the read window says earlier messages are not shown, not that it has none', async () => {
    window.maws = fakeClient({ 'git.worktree.list': { repoRoot: P.directory, commonDir: `${P.directory}/.git`, worktrees: [] }, 'session.recentTurns': { turns: [], earlier: true, source: 'transcript' } }).client as unknown as PreloadBridge;
    fill(base);
    mount();
    const turns = screen.getByTestId('resume-turns');
    expect(await within(turns).findByText(RESUME_COPY.earlier)).toBeTruthy();
    expect(turns.textContent).not.toContain(RESUME_COPY.empty);
  });

  // P2-F W-V (L131): Claude Desktop's picker (cc43287c9-ua-2O55p.js:34271-34273, 34393-34399, 34519-34525, 34487-34495)
  // P5 O7 M8 (*The sidebar row*): a remote-spawned session whose tab closed stays reachable here, under its machine
  it('lists another machine’s listed session under its machine, and opens it through its lane’s opener, ⌘Enter here, beside what is shown', async () => {
    const user = userEvent.setup();
    fill(base);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: minute(0), generation: 1, carrier: 'relay' }]);
    const spawned: ListedSession = { ...remoteRow(OTHER_MACHINE, 'spawned', { title: 'Testing session', orgKey: labelOf(P) as OrgKey, issued: minute(7) }), appId: addressOf(OTHER_MACHINE, 'spawned' as AppSessionId) };
    useSessions.setState({ listed: new Map([[spawned.appId, spawned]]) });
    const open = vi.fn();
    const off = registerRemoteOpener('B', open);
    const close = vi.fn();
    render(<ResumeChooser context={{ projectId: P.id as ProjectId, row: labelOf(P), exclude: null }} close={close} />);
    expect(titles()).toEqual(['alpha', 'Testing session', 'beta', 'gamma']);
    const option = screen.getAllByRole('option')[1]!;
    expect(option.textContent).toContain('@mini');
    await user.click(option);
    expect(screen.getByTestId('resume-preview').textContent).toContain('mini');
    await user.keyboard('{Enter}');
    expect(open).toHaveBeenLastCalledWith(spawned, { here: false });
    expect(close).toHaveBeenLastCalledWith('opened');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(open).toHaveBeenLastCalledWith(spawned, { here: true });
    off();
  });

  // Ticket 815: Last active's words take Tab for their tip; an arrow there moves the selection, and where the next row's
  // preview is of the other kind the words go with it, the keyboard given back to the search field, where the arrows and
  // type-to-search are the chooser's
  it('gives the keyboard back to the search field when the preview it was in changes kind', async () => {
    const user = userEvent.setup();
    fill(base);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: minute(0), generation: 1, carrier: 'relay' }]);
    const spawned: ListedSession = { ...remoteRow(OTHER_MACHINE, 'spawned', { title: 'Testing session', orgKey: labelOf(P) as OrgKey, issued: minute(7) }), appId: addressOf(OTHER_MACHINE, 'spawned' as AppSessionId) };
    useSessions.setState({ listed: new Map([[spawned.appId, spawned]]) });
    render(<ResumeChooser context={{ projectId: P.id as ProjectId, row: labelOf(P), exclude: null }} close={vi.fn()} />);
    expect(selected()).toBe('alpha');
    const full = formatDateTime(Date.parse(minute(9)));
    const lastActive = within(screen.getByTestId('resume-preview')).getByText((_, element) => element?.tagName === 'SPAN' && accessibleDescription(element) === full);
    act(() => lastActive.focus());
    await user.keyboard('{ArrowDown}');
    expect(selected()).toBe('Testing session');
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
    await user.keyboard('{ArrowDown}');
    expect(selected()).toBe('beta');
  });

  // P5 O7 M10 (a busy remote session's state): another machine's lane B record, which has no digest, by its listing, in
  // its row and its preview, the row marked with its machine and a local one with none
  it('draws another machine’s lane B record by its listing’s state in its row and its preview', async () => {
    const remote = addressOf(OTHER_MACHINE, 'remote-rec' as AppSessionId);
    fill([...base, record(remote, { title: { text: 'remote record', source: 'user' }, projectId: P.id, updatedAt: minute(7) })]);
    useSessions.setState({ listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, 'remote-rec', { state: 'busy' }), appId: remote }]]) });
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: minute(0), generation: 1, carrier: 'relay' }]);
    mount();
    const row = screen.getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent === 'remote record')!;
    expect(within(row).getByRole('img', { name: 'Working' })).toBeTruthy();
    expect(row.querySelector('[data-machine-chip]')?.textContent).toBe('@mini');
    expect(screen.getAllByRole('option')[0]!.querySelector('[data-machine-chip]'), 'alpha, this Mac’s').toBeNull();
    await userEvent.setup().click(row);
    expect(within(screen.getByRole('region', { name: 'Preview' })).getByRole('img', { name: 'Working' })).toBeTruthy();
  });

  it('draws the 100 newest, loads 100 more when the list scrolls near its end or ArrowDown passes the last row, and a new search starts over', async () => {
    const user = userEvent.setup();
    const t0 = Date.UTC(2026, 9, 1, 12);
    fill(Array.from({ length: 250 }, (_, k) => pageRecord(`s${String(k).padStart(3, '0')}`, { projectId: P.id, updatedAt: new Date(t0 - k * 60_000).toISOString() })));
    mount();
    const list = screen.getByRole('listbox');
    expect(titles()).toHaveLength(100);
    expect(list.lastElementChild?.textContent).toBe('100 of 250'); // the word cut (C159): the count, no explanation
    expect(list.textContent).not.toMatch(/Showing|Scroll for more/);
    const scrollTo = (top: number) => {
      Object.defineProperties(list, { scrollHeight: { value: 3600, configurable: true }, clientHeight: { value: 400, configurable: true } });
      list.scrollTop = top;
      act(() => void list.dispatchEvent(new Event('scroll')));
    };
    scrollTo(2800); // 400 px from the end: not yet
    expect(titles()).toHaveLength(100);
    scrollTo(2900); // 300 px from the end
    expect(titles()).toHaveLength(200);
    expect(list.lastElementChild?.textContent).toBe('200 of 250');
    await user.click(screen.getAllByRole('option')[199]);
    await user.keyboard('{ArrowDown}');
    expect(titles()).toHaveLength(250);
    expect(selected()).toBe('s200');
    expect(list.textContent).not.toMatch(/\d of 250/);
    await user.keyboard('s'); // every session matches: the first page again
    expect(titles()).toHaveLength(100);
    expect(selected()).toBe('s000');
  });
});
