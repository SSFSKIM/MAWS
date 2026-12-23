// P2-D (the P2 spec, child P2-D, G1 to G5): the chooser over the real session store — an empty list, a selection that
// holds while the store reorders and drops rows, and the folder badges by the scope shown.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { digest, project, record, remoteRow } from '../../../../test/support/builders';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { useMachines } from '../stores/machines';
import { labelOf } from '../stores/org-projects';
import { formatDateTime } from '@shared/app/date-format';
import { useSessions, type ListedSession } from '../stores/sessions';
import { accessibleDescription } from '../test-support/accessible-text';
import { POINTING_DELAY_MS } from '../ui/pointing';
import { RESUME_COPY } from './copy';
import { clearPreviewCache, SETTLE_MS } from './preview';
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

const tooltip = () => screen.queryByRole('tooltip')?.textContent ?? null;

describe('the resume chooser', () => {
  // the word cut (C155, C156, C158): the top left is the scope alone, "Resume session" staying the dialog's title (its
  // host's); the search field's placeholder is short and its name whole; a chip is its name, its key on its tip. What
  // stays (C161 to C163): the legend at the foot, the preview's fact labels and its heading over the messages.
  it('heads the chooser with its scope alone, a short placeholder, and chips that keep their keys for the tip', async () => {
    fill(base);
    mount();
    expect(screen.queryByRole('heading', { name: 'Resume session' })).toBeNull();
    expect(screen.queryByText('Resume session')).toBeNull();
    expect(screen.getByTestId('resume-scope').textContent).toBe('maws');
    const search = screen.getByRole('combobox', { name: 'Search by title, folder, or branch' });
    expect(search.getAttribute('placeholder')).toBe('Search sessions');
    const chips = within(screen.getByRole('group', { name: 'Scope' })).getAllByRole('button');
    expect(chips.map((chip) => chip.textContent)).toEqual(['All projects', 'Current branch', 'All worktrees', 'Archived']);
    const all = screen.getByRole('button', { name: 'All projects', description: '⌃A' });
    act(() => all.focus());
    expect(tooltip()).toBe('⌃A');
    act(() => all.blur());
    expect(screen.getByRole('button', { name: 'Archived' }).getAttribute('aria-describedby')).toBeNull(); // no key, no tip
    expect(document.querySelector('[data-legend]')?.textContent).toBe('↑↓ navigate⏎ open⌘⏎ open hereesc close');
    const preview = screen.getByTestId('resume-preview');
    expect([...preview.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual(['Folder', 'Project', 'Last active']);
    expect(within(preview).getByRole('heading', { name: 'Where you left off' })).toBeTruthy();
  });

  it('an empty project says so in the list and the preview', () => {
    fill(base.filter((r) => r.projectId !== P.id));
    mount();
    expect(screen.getByRole('listbox').textContent).toContain(RESUME_COPY.none);
    expect(screen.getByRole('region', { name: 'Preview' }).textContent).toBe(RESUME_COPY.nothing);
  });

  it('a search that matches nothing says so in the list and the preview', async () => {
    const user = userEvent.setup();
    fill(base);
    mount();
    await user.keyboard('nothing-like-it');
    expect(titles()).toEqual([]);
    expect(screen.getByRole('listbox').textContent).toContain(RESUME_COPY.noMatch);
    expect(screen.getByRole('region', { name: 'Preview' }).textContent).toBe(RESUME_COPY.nothing);
  });

  it('the opening selection stays on its session when another becomes the newest', () => {
    fill(base);
    mount();
    expect(selected()).toBe('alpha');
    change('gamma', { updatedAt: minute(30) });
    expect(titles()).toEqual(['gamma', 'alpha', 'beta']);
    expect(selected()).toBe('alpha');
  });

  it('a search’s first row stays selected when another match becomes the newest', async () => {
    const user = userEvent.setup();
    fill(base);
    mount();
    await user.keyboard('a'); // alpha, beta, gamma
    expect(selected()).toBe('alpha');
    change('beta', { updatedAt: minute(30) });
    expect(titles()[0]).toBe('beta');
    expect(selected()).toBe('alpha');
  });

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

  it('a fallback after the opening selection reads its preview once the selection settles, not at once', async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeClient({ 'git.worktree.list': { repoRoot: P.directory, commonDir: `${P.directory}/.git`, worktrees: [] }, 'session.recentTurns': { turns: [], earlier: false, source: 'transcript' } });
      window.maws = fake.client as unknown as PreloadBridge;
      const read = () => fake.invoked('session.recentTurns').map((input) => (input as { appSessionId: string }).appSessionId);
      fill(base);
      mount();
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      expect(read(), 'the opening selection at once').toEqual(['alpha']);
      change('alpha', { archived: true });
      expect(selected()).toBe('beta');
      await act(async () => void (await vi.advanceTimersByTimeAsync(SETTLE_MS - 1)));
      expect(read()).toEqual(['alpha']);
      change('beta', { archived: true });
      expect(selected()).toBe('gamma');
      await act(async () => void (await vi.advanceTimersByTimeAsync(SETTLE_MS)));
      expect(read(), 'the fallbacks settle like a move: only the one that stays is read').toEqual(['alpha', 'gamma']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a conversation whose turns all lie before the read window says earlier messages are not shown, not that it has none', async () => {
    window.maws = fakeClient({ 'git.worktree.list': { repoRoot: P.directory, commonDir: `${P.directory}/.git`, worktrees: [] }, 'session.recentTurns': { turns: [], earlier: true, source: 'transcript' } }).client as unknown as PreloadBridge;
    fill(base);
    mount();
    const turns = screen.getByTestId('resume-turns');
    expect(await within(turns).findByText(RESUME_COPY.earlier)).toBeTruthy();
    expect(turns.textContent).not.toContain(RESUME_COPY.empty);
  });

  // Ticket 815: an option takes no Tab stop (the keyboard stays in the search field), so the row's time holds no tooltip;
  // the selected row's preview carries the date and time, its last activity's Tip and description.
  it('the preview’s last activity carries the date and time in the display locale, as the rest of MAWS, a tip its words take Tab for', () => {
    fill(base);
    mount();
    const full = formatDateTime(Date.parse(minute(9)));
    const alpha = screen.getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent === 'alpha')!;
    expect(alpha.querySelector('[title]'), 'no system tooltip on the row').toBeNull();
    const facts = within(screen.getByTestId('resume-preview'));
    const lastActive = facts.getByText((_, element) => element?.tagName === 'SPAN' && accessibleDescription(element) === full);
    expect(lastActive.tabIndex).toBe(0);
    act(() => lastActive.focus());
    expect(tooltip()).toBe(full);
  });

  // Ticket 815: the row's titles once gave the checkout a session ran in and its whole branch; the preview keeps both,
  // the worktree where it is not the session's folder, the branch whole on as many lines as it takes
  it('the preview names the worktree a session ran in where it is not its folder, and its whole branch', async () => {
    const user = userEvent.setup();
    const branch = 'feature/a-branch-name-long-enough-that-a-narrow-preview-would-cut-it';
    fill([
      pageRecord('alpha', { projectId: P.id, updatedAt: minute(9), directory: '/work/p-wt/packages/app', worktree: { path: '/work/p-wt', branch } }),
      pageRecord('beta', { projectId: P.id, updatedAt: minute(5), directory: '/work/p-wt2', worktree: { path: '/work/p-wt2', branch: null } }),
    ]);
    mount();
    await user.click(screen.getByRole('button', { name: 'All worktrees' }));
    expect(selected()).toBe('alpha');
    const fact = (label: string) => {
      const dt = [...screen.getByTestId('resume-preview').querySelectorAll('dt')].find((d) => d.textContent === label);
      return dt?.nextElementSibling?.textContent ?? null;
    };
    expect(fact(RESUME_COPY.facts.folder)).toBe('/work/p-wt/packages/app');
    expect(fact(RESUME_COPY.facts.worktree)).toBe('/work/p-wt');
    expect(fact(RESUME_COPY.facts.branch)).toBe(`⎇ ${branch}`);
    await user.keyboard('{ArrowDown}');
    expect(selected()).toBe('beta');
    expect(fact(RESUME_COPY.facts.folder)).toBe('/work/p-wt2');
    expect(fact(RESUME_COPY.facts.worktree), 'the worktree is the folder').toBeNull();
  });

  it('a row its session cannot be continued from says why in its note and its description; the preview says it at rest', () => {
    vi.useFakeTimers();
    try {
      fill(base);
      useSessions.setState({ digests: new Map([[at('beta') as AppSessionId, digest(at('beta'), { availability: 'foreign_held' })]]) });
      change('beta', { holder: { kind: 'terminal', pid: 41 } });
      mount();
      const beta = screen.getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent === 'beta')!;
      const alpha = screen.getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent === 'alpha')!;
      expect(accessibleDescription(beta)).toBe('Held by terminal · 41');
      expect(alpha.hasAttribute('aria-describedby'), 'a row that can be continued has no note').toBe(false);
      expect(beta.hasAttribute('title')).toBe(false);
      const note = beta.querySelector<HTMLElement>('[data-row-note]')!;
      expect(note.hidden, 'hidden at rest').toBe(true);
      fireEvent.pointerEnter(beta);
      act(() => void vi.advanceTimersByTime(POINTING_DELAY_MS));
      expect(note.hidden, 'shown on pointing').toBe(false);
      fireEvent.click(beta);
      expect(screen.getByTestId('resume-refusal').textContent).toBe('Held by terminal · 41');
    } finally {
      vi.useRealTimers();
    }
  });

  it('badges the opened project’s rows only once All projects widens past it', async () => {
    const user = userEvent.setup();
    fill(base);
    mount();
    expect(screen.queryAllByTestId('row-folder')).toEqual([]);
    await user.click(screen.getByRole('button', { name: /^All projects/ }));
    const badge = (title: string) => within(screen.getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent === title)!).queryByTestId('row-folder')?.textContent;
    expect(badge('alpha')).toBe('maws');
    expect(badge('elsewhere')).toBe('usage');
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

  // m8-5's discovery (review 2): a window that still holds a remote session's record draws it as a record row, marked as
  // its listed row is; a local record keeps no mark
  it('marks another machine’s record row with its machine, as its listed row is, and a local record with none', () => {
    fill([...base, record(addressOf(OTHER_MACHINE, 'remote-rec' as AppSessionId), { title: { text: 'remote record', source: 'user' }, projectId: P.id, updatedAt: minute(7) })]);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: minute(0), generation: 1, carrier: 'relay' }]);
    mount();
    const row = (title: string) => screen.getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent === title)!;
    expect(row('remote record').querySelector('[data-machine-chip]')?.textContent).toBe('@mini');
    expect(row('alpha').querySelector('[data-machine-chip]')).toBeNull();
  });

  // P5 O7 M10 (a busy remote session's state): another machine's lane B record, which has no digest, by its listing, in
  // its row and its preview
  it('draws another machine’s lane B record by its listing’s state in its row and its preview', async () => {
    const remote = addressOf(OTHER_MACHINE, 'remote-rec' as AppSessionId);
    fill([...base, record(remote, { title: { text: 'remote record', source: 'user' }, projectId: P.id, updatedAt: minute(7) })]);
    useSessions.setState({ listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, 'remote-rec', { state: 'busy' }), appId: remote }]]) });
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: minute(0), generation: 1, carrier: 'relay' }]);
    mount();
    const row = screen.getAllByRole('option').find((o) => o.querySelector('[data-title]')!.textContent === 'remote record')!;
    expect(within(row).getByRole('img', { name: 'Working' })).toBeTruthy();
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
