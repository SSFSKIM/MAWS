import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { useLayout } from '../stores/layout';
import { activeTab, currentSet } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { Overview } from './Overview';
import { TEST_MACHINE } from '../../../../test/support/machine';
import type { AppSessionId } from '@shared/graph/ids'; // P5 O7 M6
import { addressOf, bareOf } from '@shared/machine/address';
import { digest, item, record, remoteRow } from '../../../../test/support/builders';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { Toolbar } from '../app/Toolbar';
import { registerRemoteOpener } from '../sessions/remote-openers';
import { useAttention } from '../stores/attention';
import { useMachines } from '../stores/machines';
import { ipc } from '../ipc/client'; // the question sheet's C3 M4
import { FIXTURE, sheetOf } from '../sheet/test-support/questions';
import { connectSheets, resetSheetStore } from '../stores/sheet';
import { SHEET_WORDS } from '../sheet';
import { preloadOf } from '../test-support/preload-of';
import type { SheetLine } from '@shared/sheet/model';
import { vi } from 'vitest';
import { registerTranscriptActions } from '../transcript/view/registry'; // the Task Board's B3 M3
vi.mock('../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div data-markdown="">{markdown}</div> }));

const nine = scenarioFile('nine-sessions');
const idOf = (title: string) => pageScenario(nine).sessions.find((r) => r.title.text === title)!.appId; // P5 O6 M2: the page's id
const requests: Record<string, SessionEvent> = Object.assign({}, ...nine.attention.map((a) => a.requests));
const offs: (() => void)[] = [];

const group = (name: string) => screen.getByRole('listitem', { name });
const cardTitles = (el: HTMLElement) => within(el).getAllByRole('button').map((a) => a.getAttribute('aria-label'));
const row = (title: string) => within(screen.getByRole('list', { name: 'Overview' })).getByRole('button', { name: title });
const inspect = (title: string) => {
  fireEvent.click(row(title));
  return card(title);
};
const card = (title: string) => screen.getByRole('article', { name: title });

beforeEach(() => {
  resetShellStores();
  resetSheetStore();
  fillStores(nine);
  window.maws = fakeClient({ 'attention.request': ({ requestId }: { requestId: string }) => ({ event: requests[requestId] ?? null }) }).client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  delete (window as { maws?: PreloadBridge }).maws;
});

describe('overview board', () => {
  it('compares waits without opening or answering them, then narrows to work beyond waits', async () => {
    const user = userEvent.setup();
    render(<Overview paneIndex={0} />);
    expect(row('Fix sidebar drag').textContent).toContain('git log');
    expect(row('Sidebar interaction pass').textContent).toContain('Which color');
    await user.click(row('Sidebar interaction pass'));
    expect(screen.getAllByRole('article')).toEqual([card('Sidebar interaction pass')]);
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('article')).toEqual([card('Quota reset recovery')]);
    expect(activeTab(useLayout.getState().main)).toBeNull();
    expect(cardTitles(group('Needs you'))).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: /^Working/ }));
    expect(cardTitles(screen.getByRole('list', { name: 'Overview' }))).toEqual(['Charter + research', 'Usage reset countdown']);
    expect(card('Charter + research').textContent).toContain('Running bun test');
    await user.click(screen.getByRole('button', { name: /^Unread/ }));
    expect(cardTitles(screen.getByRole('list', { name: 'Overview' }))).toEqual(['Fix sidebar drag', 'Quota reset recovery', 'Terminal workflow notes']);
    await user.click(screen.getByRole('button', { name: /^All/ }));
    expect(cardTitles(group('Needs you'))).toHaveLength(3);
  });

  it('keeps the inspected target across arrivals and never hands its focus to a successor in the same session', async () => {
    const id = idOf('Fix sidebar drag');
    const original = useAttention.getState().bySession.get(id)![0];
    const successor = item(id, 'permission', '2026-10-01T01:00:00Z', {
      id: addressOf(TEST_MACHINE, 'second') as never,
      summary: 'Read: next file',
      request: { ...original.request, requestId: 'second' as never },
    });
    render(<Overview paneIndex={0} />);
    const detail = card('Fix sidebar drag');
    expect(await within(detail).findByText('git log --oneline')).toBeTruthy();
    detail.focus();
    const other = idOf('Settings idle probe');
    act(() => useAttention.getState().applyChanged({ appSessionId: other, items: [item(other, 'question', '2026-01-01T00:00:00Z')] }, TEST_MACHINE));
    expect(cardTitles(group('Needs you'))[0]).toBe('Settings idle probe');
    expect(document.activeElement).toBe(detail);
    expect(card('Fix sidebar drag')).toBe(detail);
    act(() => useAttention.getState().applyChanged({ appSessionId: id, items: [successor] }, TEST_MACHINE));
    expect(within(card('Fix sidebar drag')).queryByRole('heading', { level: 3 })).toBeNull();
    expect(row('Fix sidebar drag').textContent).toContain('Read: next file');
    expect(within(inspect('Fix sidebar drag')).getByRole('heading', { level: 3 }).textContent).toBe('Read: next file');
    expect(document.activeElement).not.toBe(card('Fix sidebar drag'));
  });

  it('groups cards: Needs you first, then the projects in sidebar order, then other sessions, with no exited session that is read', () => {
    render(<Overview paneIndex={0} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Needs you · 3',
      'MAWS',
      'codex_somersault',
      'claude-usage-menubar',
      'This Mac', // P5 O6 M5 (T3): the sessions of no project are their machine's
    ]);
    expect(cardTitles(group('Needs you'))).toEqual(['Fix sidebar drag', 'Sidebar interaction pass', 'Quota reset recovery']);
    expect(cardTitles(group('claude-usage-menubar'))).toEqual(['Usage reset countdown', 'Settings idle probe']);
    for (const exited of ['Trace stream reconnects', 'SDK wire inventory', 'Workstation north star']) expect(screen.queryByRole('button', { name: exited })).toBeNull();
  });

  it('an explicit action opens the inspected session; a ⌘-click opens it here, as a tab of the shown space', async () => {
    const user = userEvent.setup();
    render(<Overview paneIndex={0} />);
    await user.click(within(inspect('Charter + research').parentElement!).getByRole('button', { name: /Open session/ }));
    expect(activeTab(useLayout.getState().main)).toMatchObject({ appSessionId: idOf('Charter + research') });
    fireEvent.click(row('Settings idle probe'), { metaKey: true });
    expect(useLayout.getState().shown).toBe(idOf('Charter + research'));
    expect(currentSet(useLayout.getState().main).panes.map((pane) => pane.tabs.map((tab) => tab.id))).toEqual([[`session:${idOf('Charter + research')}`, `session:${idOf('Settings idle probe')}`]]);
    expect(activeTab(useLayout.getState().main)?.id).toBe(`session:${idOf('Settings idle probe')}`);
  });

  it('arrow keys move focus across cards, Enter goes to the session', async () => {
    const user = userEvent.setup();
    render(<Overview paneIndex={0} />);
    const cards = within(screen.getByRole('list', { name: 'Overview' })).getAllByRole('button');
    expect(cards.filter((c) => c.tabIndex === 0)).toEqual([cards[0]]);
    cards[0].focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(cards[1]);
    await user.keyboard('{ArrowRight}{ArrowLeft}{ArrowUp}');
    expect(document.activeElement).toBe(cards[0]);
    await user.keyboard('{End}');
    expect(document.activeElement).toBe(cards.at(-1));
    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(cards[0]);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(activeTab(useLayout.getState().main)).toMatchObject({ appSessionId: idOf('Sidebar interaction pass') });
  });

  // Debt wave 5 (the cold first paint): the board shows what it has while the discovery pass reads, and says so.
  it('while the store is being indexed, says how far it has come above the cards it has, or in place of the empty board', () => {
    act(() => useSessions.getState().applyScanProgress({ scanned: 1200, total: 3274 }));
    const { unmount } = render(<Overview paneIndex={0} />);
    expect(screen.getByRole('status').textContent).toBe('Indexing sessions · 1,200 of 3,274');
    expect(cardTitles(group('Needs you'))).toEqual(['Fix sidebar drag', 'Sidebar interaction pass', 'Quota reset recovery']);
    act(() => useSessions.getState().applyScanProgress({ scanned: 3274, total: 3274 }));
    expect(screen.queryByRole('status')).toBeNull();
    unmount();

    resetShellStores();
    fillStores(scenarioFile('empty'));
    act(() => useSessions.getState().applyScanProgress({ scanned: 0, total: 3274 }));
    render(<Overview paneIndex={0} />);
    expect(screen.getByRole('status').textContent).toBe('Indexing sessions · 0 of 3,274');
    expect(screen.queryByText('Nothing live or unread')).toBeNull();
    expect(screen.getByRole('button', { name: 'New chat' })).toBeTruthy();
  });
});

// P5 O7 M6 (M6c fix wave 1): "Overview and attention span machines": a session on another machine with no tab open,
// counted in the toolbar, has its card in the Needs-you group from its listing and its item, and opens through its lane's
// opener; a greyed machine's is counted nowhere and has none.
describe('another machine’s waiting session', () => {
  const b1 = addressOf(OTHER_MACHINE, 'b1' as AppSessionId);
  const waiting = item(b1, 'permission', '2026-09-28T01:00:00Z', { summary: 'Bash: pnpm deploy --prod', id: addressOf(OTHER_MACHINE, 'att-b1') as never });
  const waitingCount = () => Number(/Overview, (\d+) waiting/.exec(screen.getByRole('button', { name: /^Overview/ }).getAttribute('aria-label') ?? '')?.[1] ?? 0);
  beforeEach(() => {
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-01T00:00:00Z', generation: 0 },
      { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-11-01T00:00:00Z', generation: 1 },
    ]);
    useSessions.setState({ listed: new Map([[b1, { ...remoteRow(OTHER_MACHINE, 'b1', { title: 'Studio build' }), appId: b1 }]]), listedMachines: new Set([OTHER_MACHINE]) });
  });
  afterEach(() => {
    act(() => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [], greyed: false }));
    useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  });

  it('is counted in the toolbar, carded in Needs you from its listing, and opened through its lane’s opener with no tab before', async () => {
    const opened: AppSessionId[] = [];
    offs.push(registerRemoteOpener('B', (listed) => opened.push(listed.appId)));
    render(<><Toolbar /><Overview paneIndex={0} /></>);
    const before = waitingCount();
    act(() => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items: [waiting], greyed: false }));
    expect(waitingCount()).toBe(before + 1);
    expect(screen.getByRole('heading', { name: 'Needs you · 4' })).toBeTruthy();
    expect(cardTitles(group('Needs you'))[0]).toBe('Studio build'); // the oldest wait
    const remote = inspect('Studio build');
    expect(remote.dataset.card).toBe(b1);
    expect(within(remote).getByTestId('card-activity').textContent).toBe('Waiting for approval');
    expect(within(remote).getByTestId('card-summary').textContent).toBe('Bash: pnpm deploy --prod');
    expect(within(remote.parentElement!).getByText('Studio')).toBeTruthy(); // its machine, in the project's place
    expect(activeTab(useLayout.getState().main)).toBeNull();
    await userEvent.setup().click(within(remote.parentElement!).getByRole('button', { name: /Open session/ }));
    expect(opened).toEqual([b1]);
    row('Studio build').focus();
    fireEvent.keyDown(row('Studio build'), { key: 'Enter' });
    expect(opened).toEqual([b1, b1]);
  });

  // Read, with no digest and nothing waiting, it is still live while its listing says it is mid-turn: on the board and under Working
  it('a read record of it, with no digest, is carded under Working and reads Working while its listing says it is busy', async () => {
    useSessions.setState({
      records: new Map([...useSessions.getState().records, [b1, record(b1, { title: { text: 'Studio build', source: 'user' }, unread: false })]]),
      listed: new Map([[b1, { ...remoteRow(OTHER_MACHINE, 'b1', { title: 'Studio build', state: 'idle' }), appId: b1, live: 'running' as const }]]),
    });
    render(<Overview paneIndex={0} />);
    expect(within(row('Studio build')).getByRole('img', { name: 'Working' })).toBeTruthy();
    expect(within(row('Studio build')).getByTestId('card-activity').textContent).toBe('Working');
    await userEvent.setup().click(screen.getByRole('button', { name: /^Working/ }));
    expect(cardTitles(screen.getByRole('list', { name: 'Overview' }))).toContain('Studio build');
  });
});

// The question sheet's C3 M4 (§H; frame 5): where the card would mount a request card for a sheet question, the session's
// sheet questions together mount one compact sheet, a stopped session's too; the transcript's Markdown as text.
describe('a session whose sheet questions wait', () => {
  const SHEET = sheetOf([FIXTURE]);
  const asked = (appSessionId: AppSessionId, question: string, minute: number) =>
    item(appSessionId, 'async_input', `2026-09-28T07:0${minute}:00.000Z`, { id: addressOf(TEST_MACHINE, `sheet:${SHEET.session}:${question}`) as never, request: { requestId: question as never, toolUseId: 'toolu_sheet' as never, taskId: null, agentId: null } });

  // M4's review: a stopped session's one question answered from its card is queued and waits no more; the card keeps its
  // sheet, which reads the answer queued with Take back; taken back, the question is open and waits again. The branch
  // review of pull request 890 (R1): the session is read and exited, so only its held sheet keeps its card on the board.
  it('keeps a stopped session’s compact sheet once its one question is answered from it: queued with Take back, which opens it again', async () => {
    const id = idOf('Fix sidebar drag');
    let model = sheetOf([FIXTURE]);
    const summary = (queued: boolean) => ({ session: model.session, appSessionId: bareOf(id), title: null, live: false, seq: 1, open: queued ? 0 : 1, queued: queued ? 1 : 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false });
    const door = { known: true, available: true };
    const fake = fakeClient({
      'sheet.list': { sessions: [summary(false)], door },
      'sheet.read': () => ({ model, door }),
      'sheet.put': ({ lines }: { lines: SheetLine[] }) => ({ ok: true, results: lines.map((line) => ({ key: line.key, state: 'queued' })) }),
    });
    window.maws = preloadOf(fake); // the fake under the real client, so its events reach the store lifted
    act(() =>
      useSessions.setState((s) => ({
        records: new Map(s.records).set(id, { ...s.records.get(id)!, holder: { kind: 'none' }, unread: false }),
        digests: new Map(s.digests).set(id, digest(id, { phase: 'exited' })),
      })),
    );
    const waiting = asked(id, 'q7', 1);
    act(() => useAttention.getState().applyChanged({ appSessionId: id, items: [waiting] }, TEST_MACHINE));
    offs.push(connectSheets(ipc));
    render(<Overview paneIndex={0} />);
    inspect('Fix sidebar drag');
    const fix = () => card('Fix sidebar drag'); // the card moves out of the Needs-you group once nothing of it waits
    await waitFor(() => expect(fix().querySelector('[data-sheet-question="q7"]')).not.toBeNull());
    const puts = () => fake.invoked('sheet.put') as { lines: SheetLine[] }[];
    // what the service does with each line: the answer queued on the question, which no longer waits; the retract cancels it
    const changed = (queued: boolean) =>
      act(() => {
        useAttention.getState().applyChanged({ appSessionId: id, items: queued ? [] : [waiting] }, TEST_MACHINE);
        fake.event('sheet.changed', { session: model.session, summary: summary(queued) });
      });

    fireEvent.click(within(fix()).getByRole('button', { name: /q7/ })); // unfold the compact card
    fireEvent.click(within(fix()).getByRole('radio', { name: 'Replace it' }));
    fireEvent.click(within(fix()).getByRole('button', { name: SHEET_WORDS.send(1) }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    const answer = puts()[0]!.lines[0]!;
    model = sheetOf([{ ...FIXTURE, queued: { key: answer.key, kind: 'answer', picks: ['Replace it'], text: '', images: [], revision: 1, by: 'maws' } }], { sent: [{ key: answer.key, state: 'queued', kind: 'answer', id: 'q7' }] });
    changed(true);
    await waitFor(() => expect(within(fix()).getByText(SHEET_WORDS.queuedStopped)).toBeTruthy());
    expect(fix().querySelectorAll('[data-sheet-in-place]'), 'the sheet stays where the answer was sent').toHaveLength(1);
    expect(screen.queryByRole('listitem', { name: 'Needs you' }) === null || !within(group('Needs you')).queryByRole('button', { name: 'Fix sidebar drag' }), 'a queued answer waits nowhere').toBe(true);

    fireEvent.click(within(fix()).getByRole('button', { name: SHEET_WORDS.takeBack }));
    await waitFor(() => expect(puts()).toHaveLength(2));
    const retract = puts()[1]!.lines[0]!;
    expect(retract).toMatchObject({ kind: 'retract', target: answer.key });
    model = sheetOf([FIXTURE], { sent: [{ key: answer.key, state: 'queued', kind: 'answer', id: 'q7', cancelled: true }, { key: retract.key, state: 'queued', kind: 'retract', target: answer.key }] });
    changed(false);
    await waitFor(() => expect(within(fix()).queryByText(SHEET_WORDS.queuedStopped)).toBeNull());
    expect(fix().querySelectorAll('[data-sheet-in-place]')).toHaveLength(1);
    expect(fix().querySelector('[data-sheet-question="q7"]'), 'open again, its line in the card').not.toBeNull();
  });
});

// The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md N9, Q12; frame 6): a session with
// an open blocking task, stopped, stands in Needs you; its card reads the mark and "Task for you", and its task is one
// bordered line, the id faint, the title, and Open, which shows the board at the task. A request beside it is still the
// card's request. Nothing is closed from there.
describe('a session that holds an open blocking task', () => {
  const task = (appSessionId: AppSessionId, id: string, minute: number) =>
    item(appSessionId, 'async_input', `2026-09-28T07:0${minute}:00.000Z`, { id: addressOf(TEST_MACHINE, `board:${id}`) as never, summary: `Pay the proof invoice ${id}`, request: { requestId: id as never, toolUseId: null, taskId: null, agentId: null } });

  it('reads the mark and Task for you, and draws a line a task whose Open shows the board at it; a request beside it keeps its card', async () => {
    const boards: string[] = [];
    offs.push(registerTranscriptActions({ openTaskBoard: (id) => void boards.push(id) }));
    const id = idOf('Settings idle probe');
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(id, { ...s.records.get(id)!, holder: { kind: 'none' } }) })));
    act(() => useAttention.getState().applyChanged({ appSessionId: id, items: [task(id, 't9', 1)] }, TEST_MACHINE));
    render(<Overview paneIndex={0} />);
    expect(cardTitles(group('Needs you'))).toContain('Settings idle probe');
    const probe = inspect('Settings idle probe');
    expect(within(probe).getByRole('img', { name: 'Task for you' }).textContent).toBe('□');
    expect(within(probe).getByTestId('card-activity').textContent).toBe('Task for you');
    const line = probe.querySelector<HTMLElement>('[data-board-line]')!;
    expect(line.textContent).toBe('t9Pay the proof invoice t9Open');
    expect(within(probe).queryAllByRole('heading', { level: 3 }), 'a task is no request the card mounts').toEqual([]);
    await userEvent.setup().click(within(line).getByRole('button', { name: 'Open t9 on the task board' }));
    expect(boards).toEqual(['t9']);
    expect(activeTab(useLayout.getState().main), 'Open opens no session').toBeNull();
  });

  // M3's review: a task older than a request the card mounts leaves the request where it was, and its words
  it('beside an older task, a request keeps its card and its words', async () => {
    offs.push(registerTranscriptActions({ openTaskBoard: () => {} }));
    const id = idOf('Fix sidebar drag');
    const waiting = useAttention.getState().bySession.get(id) ?? [];
    act(() => useAttention.getState().applyChanged({ appSessionId: id, items: [...waiting, task(id, 't9', 0)] }, TEST_MACHINE));
    render(<Overview paneIndex={0} />);
    const fix = inspect('Fix sidebar drag');
    expect(await within(fix).findByText('git log --oneline')).toBeTruthy();
    expect(within(fix).getAllByRole('heading', { level: 3 }).map((h) => h.textContent), 'the permission’s request, alone').toEqual(['Bash']);
    expect(within(fix).getByRole('img', { name: 'Needs approval' })).toBeTruthy();
    expect(within(fix).getByTestId('card-activity').textContent).toBe('Waiting for approval');
    expect(fix.querySelector('[data-board-line]')?.textContent).toBe('t9Pay the proof invoice t9Open');
  });
});
