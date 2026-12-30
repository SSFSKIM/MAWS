// A session of a Mac that is offline, opened (the hosted store's H8, docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md,
// section 6, "A session whose Mac is offline"; acceptance 15): what the main area says and draws, where an open of its row
// lands, and what stays on screen as the Mac goes and comes back. Main is the test's: `remote.attention` names what waits and
// what the store draws, and `org.store.*` is what main would answer. "studio" and "loft" are fixture machines; every id and
// sentence is invented.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreRead } from 'org-protocol';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { RemoteRow } from '@shared/ipc/schema/org';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { NEUTRAL_DOOR, type SheetViewPage } from '@shared/sheet/view';
import type { CopiedPress } from '@shared/store-client/copy';
import type { StoreChange, StoreConnection, StoreHeld, WindowMachine } from '@shared/store-client/window';
import { questionLine } from '@shared/sheet/store';
import { tabId } from '@shared/ipc/schema/layout';
import { readStoreTask, taskRecord } from '@shared/task-store/records';
import { item, remoteRow } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { askedQuestion, questionRead } from '../../../../../test/support/question-read';
import { registerSlot, resetSlots } from '../../app/slots';
import { queryClient } from '../../ipc/query';
import { connectRemoteLaneA } from '../../lane-a/remote-connect';
import { connectRemoteLaneB } from '../../lane-b/remote-connect';
import { resetRemoteLaneBStore } from '../../lane-b/remote-session';
import { SessionTab } from '../../main/TabBody';
import { openTaskBoard } from '../../main/task-board';
import { panelHost, registerPanelTool } from '../../panel/host';
import { shownGroups } from '../../panel/shown-groups';
import { toggleSurface } from '../../panel/SurfaceRow';
import { SHEET_WORDS } from '../../sheet';
import { cardSession, closeCard, floatPanel, floatSplit } from '../../shell/floating';
import { SideOutlet, TabBodies, TabOutlet } from '../../shell/tab-bodies';
import { openRow } from '../../sidebar/open-row';
import { RowTitle, useRowGreyed } from '../../sidebar/RowTitle';
import { useAttention } from '../../stores/attention';
import { applyIntent, standLine } from '../../stores/intents';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { useNotices } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import { floatingPane } from '../../stores/layout-model';
import { chatId, shownKey } from '../../stores/spaces';
import { connectSheets, listSheets, resetSheetStore, updateSheetMemory } from '../../stores/sheet';
import { useTranscriptStore } from '../../stores/transcript';
import { connectOtherMacs } from '../../task-board-app/other-macs';
import { pinTask } from '../../task-board/test-support/pin';
import { probeTool, resetPanelStores } from '../../test-support/panel';
import { resetShellStores } from '../../test-support/shell-stores';
import { openSheet, sheetTool } from '../../tools/sheet/SheetTool';
import { connectSheetRefusals } from '../../tools/sheet/not-applied';
import { registerTranscriptActions } from '../../transcript/view/registry';
import { placesStore } from '../../triage/places';
import { OFFLINE } from '../copy';

vi.mock('../../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div data-markdown="">{markdown}</div> }));

const W = SHEET_WORDS.store;
const LOFT = 'LoftMachineRef00000000' as MachineRef;
const S = '5e550000-0000-4000-8000-000000000001';
const ROW = addressOf(OTHER_MACHINE, S) as AppSessionId; // a terminal session's row
const APP = addressOf(OTHER_MACHINE, 'app-studio-1') as AppSessionId; // one MAWS runs there
const MESSAGE = '00000000-0000-4000-8000-000000000001';
const NOW = Date.now();
const MIN = 60_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const asked = (id: string, row = ROW): AttentionItem => ({ ...item(row, 'async_input', ago(MIN)), id: addressOf(OTHER_MACHINE, `sheet:${S}:${id}` as AttentionId), summary: `Question ${id}?` });
const permission = (row = ROW): AttentionItem => ({ ...item(row, 'permission', ago(MIN)), id: addressOf(OTHER_MACHINE, 'att-permission' as AttentionId), summary: 'Bash: npm publish' });
const task = (id: string, machine: MachineRef, row = ROW): AttentionItem => ({ ...item(row, 'async_input', ago(MIN)), id: addressOf(machine, `board:${id}` as AttentionId), summary: `Task ${id}` });
const machine = (ref: MachineRef, name: string, kind: string, presses: CopiedPress[] = []): WindowMachine =>
  ({ ref, name, store: true, heard: ago(26 * 60 * MIN), silent: false, indexed: true, kinds: [{ kind, status: { on: true, readOnly: false, set: 11 }, listed: ago(5 * MIN), loading: false, presses }] }) as WindowMachine;
const studio = (state: Partial<MachineState> = {}): MachineState => ({ ref: OTHER_MACHINE, name: 'studio', local: false, state: 'down', since: ago(180 * MIN), generation: 1, capabilities: ['rl2.sheet'], ...state });

let fake: FakeClient;
let offs: Array<() => void>;
let n: number;
beforeEach(() => {
  window.innerWidth = 1600; // the right sidebar stands beside the main area
  resetShellStores();
  resetPanelStores();
  resetSheetStore();
  resetRemoteLaneBStore();
  useNotices.setState({ notices: [] });
  registerPanelTool(sheetTool);
  fake = fakeClient({ 'org.store.told': true, 'org.store.cancel': undefined, 'org.store.note': undefined, 'session.get': null, 'layout.set': undefined });
  window.maws = fake.client as unknown as PreloadBridge;
  n = 1;
  offs = [
    connectSheets(fake.client),
    connectOtherMacs(fake.client, { visible: () => true, watchVisibility: () => () => {} }),
    connectSheetRefusals({ visible: () => true, watchVisibility: () => () => {} }),
    connectRemoteLaneA(),
    connectRemoteLaneB(fake.client),
    registerTranscriptActions({ openSheet, openTaskBoard }),
  ];
  // What the reader had lives in the mounted nodes, as the real slots keep it
  registerSlot('transcript', () => <div data-testid="chat">the chat</div>);
  registerSlot('composer', () => <textarea aria-label="Draft" defaultValue="" />);
  registerSlot('newSession', () => null);
});
afterEach(() => {
  cleanup();
  for (const off of offs.reverse()) off();
  resetSlots();
  resetPanelStores();
  resetSheetStore();
  resetShellStores();
  useMachines.setState({ machines: new Map() });
  useAttention.setState({ bySession: new Map(), greyed: new Set(), offline: new Set(), answerable: new Set(), stored: new Map() });
  useTranscriptStore.setState({ entries: {} });
});

const listed = (row: AppSessionId, over: Partial<RemoteRow> = {}) =>
  act(() => useSessions.setState({ listed: new Map([[row, { ...remoteRow(OTHER_MACHINE, row, { lane: 'A', title: 'harbour-import', issued: ago(180 * MIN), ...over }), appId: row }]]), listedMachines: new Set([OTHER_MACHINE]) }));
const held = (questions: StoreRead[], more: Partial<StoreHeld> = {}) =>
  act(() => fake.reply('org.store.read', { n, connection: { state: 'up' }, machines: [machine(OTHER_MACHINE, 'studio', 'question')], records: [{ machine: OTHER_MACHINE, kind: 'question', records: questions }], untold: [], ...more } satisfies StoreHeld));
const changed = (change: Omit<StoreChange, 'n'>) => act(async () => fake.event('org.store.changed', { n: (n += 1), ...change }));
/** Main's word: what waits there, what of it can be answered, and which records the store draws. */
const main = (items: AttentionItem[], { row = ROW, stored = true, beside = [], answerable = items, roster = studio() }: { row?: AppSessionId; stored?: boolean; beside?: string[]; answerable?: AttentionItem[]; roster?: MachineState } = {}) =>
  act(async () => {
    useMachines.getState().applyRoster([roster]);
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items, greyed: roster.state !== 'up', answerable: answerable.map(({ id }) => id), stored: stored ? [{ session: S, row, settled: [], beside }] : [] } as never);
  });
/** The two that tell of a Mac, each on its own: the roster, and main's word of what waits there. */
const roster = (state: Partial<MachineState>) => act(async () => useMachines.getState().applyRoster([studio(state)]));
const word = (items: AttentionItem[], away: boolean) =>
  act(async () => useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items, greyed: away, answerable: away ? items.map(({ id }) => id) : [], stored: away ? [{ session: S, row: ROW, settled: [], beside: [] }] : [] } as never));
const back = (items: AttentionItem[] = []) => main(items, { stored: false, roster: studio({ state: 'up', generation: 2, since: ago(0) }) });
const settle = () => act(async () => {});
const mount = (row = ROW) => render(<SessionTab tab={{ id: tabId({ kind: 'session', appSessionId: row }), kind: 'session', appSessionId: row, pinned: false }} paneIndex={0} />);
/** The main area and the right sidebar, each tab in front with its one body, as the shell draws them: a pane that has yielded to the floating chat draws none. */
function Shell() {
  const layout = useLayout();
  const space = shownKey(layout);
  return (
    <QueryClientProvider client={queryClient}>
      <TabBodies>
        {layout.main.panes.map((pane, index) => index !== floatingPane(layout.main) && <TabOutlet key={index} space={space} tab={pane.tabs.find((tab) => tab.id === pane.activeTabId)!} place={index as 0 | 1} />)}
        {!layout.regions.panel.collapsed && shownGroups(layout, layout.shown).map(({ shown }, index) => <SideOutlet key={index} space={space} tab={shown} />)}
      </TabBodies>
    </QueryClientProvider>
  );
}
const readChat = (row = ROW) => act(() => useTranscriptStore.setState({ entries: { [row]: { rows: [{}] } as never } }));

const here = () => document.querySelector<HTMLElement>('[data-what-waits]');
const card = (id: string) => document.querySelector<HTMLElement>(`[data-sheet-question="${id}"]`);
const cards = (id: string) => [...document.querySelectorAll(`[data-sheet-question="${id}"]`)];
const field = (id: string) => screen.getByRole<HTMLTextAreaElement>('textbox', { name: SHEET_WORDS.answerName(id) });
const sideTools = (row: AppSessionId) => useLayout.getState().panelBySession.get(row)?.tabs.map((tab) => tab.toolId) ?? [];
const pressOf = (standing: CopiedPress['standing']): CopiedPress => {
  const { lines } = fake.invoked('org.store.press').at(-1) as { lines: NonNullable<CopiedPress['lines']> };
  return { key: 'press-0001', record: S, recorded: ago(0), lines, standing, mine: true };
};
async function answer(id: string, words: string) {
  fireEvent.change(field(id), { target: { value: words } });
  fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
  await settle();
  await act(() => fake.reply('org.store.press', { sent: 'recorded', press: 'press-0001' }));
  await changed({ machines: [machine(OTHER_MACHINE, 'studio', 'question', [pressOf({ state: 'waiting' })])] });
}

describe('opened from its row', () => {
  it('says which session, which Mac and since when, with its question in place and the keyboard on it, and adds no sheet beside', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    act(() => void openRow(ROW));
    expect(useLayout.getState().shown).toBe(ROW);
    expect(sideTools(ROW)).toEqual([]);
    mount();
    await settle();
    expect(screen.getByRole('heading', { name: 'harbour-import' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('studio doesn’t answer · last heard from 3h ago');
    expect(document.activeElement).toBe(card('q1'));
    expect(within(card('q1')!).getByText('Question q1?')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Send/ })).toBeTruthy();
    expect(screen.queryByText(/as of/)).toBeNull(); // the line above says how old it is
    expect(screen.queryByTestId('chat')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull();
  });

  // RW6: no composer here, and a message that waits for the Mac goes by itself all the same
  it('shows a message that waits under what waits there, to be stopped', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    mount();
    fake.intents.add({ id: MESSAGE, to: ROW, stands: 'waits', text: 'and run the tests', machine: 'studio' });
    act(() => (applyIntent(fake.intents.intents.get(MESSAGE)!), standLine(MESSAGE)));
    await settle();
    expect(here()!.dataset.whatWaits).toBe('page');
    const line = document.querySelector<HTMLElement>(`[data-intent="${MESSAGE}"]`)!;
    expect(within(line).getByText('and run the tests')).toBeTruthy();
    expect(within(line).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(here()!.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('of a session nothing here lists, whose Mac went before the app started, opens the same from the row main makes', async () => {
    const question = askedQuestion('q1');
    listed(APP, { lane: 'B', title: questionLine(question)! });
    await held([questionRead(S, { open: [question], appSessionId: 'app-studio-1' })]);
    await main([asked('q1', APP)], { row: APP, roster: studio({ generation: 0, capabilities: [], since: ago(0) }) });
    act(() => void openRow(APP));
    mount(APP);
    await settle();
    expect(screen.getByRole('heading', { name: OFFLINE.session('studio') })).toBeTruthy(); // its question stands once
    expect(screen.getByRole('status').textContent).toMatch(/^studio doesn’t answer · last heard from (1d ago|yesterday)$/); // since its Mac was last heard
    expect(document.activeElement).toBe(card('q1'));
  });

  it('is a visit from another tab too: a question chosen elsewhere is shown where the chat was', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1', 'q2'] })]);
    await main([asked('q1'), asked('q2')]);
    act(() => openSheet(ROW, 'q2', S));
    expect(useLayout.getState().shown).toBe(ROW);
    expect(sideTools(ROW)).toEqual([]);
    mount();
    await settle();
    expect(document.activeElement).toBe(card('q2'));
  });
});

describe('opened where the main area does not show it', () => {
  const PROBE = probeTool('probe').tool;
  const showing = () => {
    const layout = useLayout.getState();
    return { floats: cardSession(layout), side: layout.regions.panel.floating || layout.regions.panel.maximized, page: layout.destination };
  };
  const beside = () => act(() => {
    registerPanelTool(PROBE);
    useLayout.getState().goToChat(ROW);
    panelHost.addTool('probe', { appSessionId: ROW });
  });
  it.each([
    ['in the floating chat', () => floatPanel()],
    ['in the floating chat closed to its bar', () => (floatPanel(), closeCard())],
    ['behind a maximized sidebar', () => useLayout.getState().setPanel({ maximized: true })],
    ['in a split’s floating chat', () => {
      useLayout.getState().openTab({ kind: 'diagnostics' }, { pane: 'other' });
      expect(floatSplit(chatId(ROW))).toBe(true);
    }],
    ['behind Tasks', () => openTaskBoard()],
  ])('%s, it comes on screen with the page, the keyboard on the question', async (_where, away) => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    beside();
    act(away);
    const covered = showing();
    expect(covered.floats !== null || covered.side || covered.page !== null).toBe(true);
    render(<Shell />);
    act(() => openSheet(ROW, 'q1', S));
    await settle();
    expect(showing()).toEqual({ floats: null, side: false, page: null });
    expect(here()!.dataset.whatWaits).toBe('page');
    expect(document.activeElement).toBe(card('q1'));
  });

  it('a side sheet brought into view by its own key gives way to the page each time, with the keyboard', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    act(() => useLayout.getState().goToChat(ROW));
    render(<Shell />);
    for (let press = 0; press < 2; press += 1) {
      act(() => (document.activeElement as HTMLElement).blur());
      await act(async () => toggleSurface('sheet'));
      await settle();
      expect(sideTools(ROW)).toEqual([]);
      expect(cards('q1')).toHaveLength(1);
      expect(document.activeElement).toBe(card('q1'));
    }
  });

  it('a side sheet of what only its Mac can take gives way too, and no press is dead', async () => {
    listed(ROW);
    await held([]);
    await main([asked('q1')], { stored: false, answerable: [] });
    act(() => useLayout.getState().goToChat(ROW));
    render(<Shell />);
    await act(async () => toggleSurface('sheet'));
    await settle();
    expect(sideTools(ROW)).toEqual([]);
    expect(document.activeElement).toBe(here());
  });
});

describe('what waits', () => {
  it('a blocking task has a line that opens it in Tasks, at its own Mac’s, which can be a third', async () => {
    listed(ROW);
    const read = (id: string) => {
      const board = pinTask({ id, class: 'blocking', title: `Task ${id}`, updated: false, deferred: null });
      return { ...taskRecord(board, readStoreTask(board, 11)!, false, 11), digest: 'e'.repeat(64) } as StoreRead;
    };
    await held([], { machines: [machine(OTHER_MACHINE, 'studio', 'task'), machine(LOFT, 'loft', 'task')], records: [{ machine: OTHER_MACHINE, kind: 'task', records: [read('t7')] }, { machine: LOFT, kind: 'task', records: [read('t4')] }] });
    await main([task('t7', OTHER_MACHINE), task('t4', LOFT), task('t9', OTHER_MACHINE)], { stored: false });
    act(() => void openRow(ROW));
    mount();
    const lines = [...document.querySelectorAll('[data-board-line]')].map((line) => line.textContent);
    expect(lines).toEqual(['t7Task t7Open', 't4Task t4Open', 't9Task t9']);
    expect(screen.getAllByText(OFFLINE.task('studio'))).toHaveLength(1); // t9 never reached the hub
    fireEvent.click(screen.getByRole('button', { name: 'Open t7 on the task board' }));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't7', machine: OTHER_MACHINE });
    fireEvent.click(screen.getByRole('button', { name: 'Open t4 on the task board' }));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't4', machine: LOFT });
  });

  it('what only its Mac can take says so: a permission request, an error, and a question asked too late', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    const error = { ...item(ROW, 'error', ago(MIN)), id: addressOf(OTHER_MACHINE, 'att-error' as AttentionId), request: { requestId: null, toolUseId: null, taskId: null, agentId: null }, summary: 'The model could not be reached' } as AttentionItem;
    await main([asked('q1'), permission(), error, asked('q2')], { answerable: [asked('q1')], beside: ['q2'] });
    mount();
    const why = (id: string) => document.querySelector(`[data-waits-on-mac="${addressOf(OTHER_MACHINE, id as AttentionId)}"]`)?.textContent;
    expect(why('att-permission')).toContain(`Bash: npm publish${OFFLINE.request('studio')}`);
    expect(why('att-error')).toContain(`The model could not be reached${OFFLINE.other('studio')}`);
    expect(document.querySelector('[data-sheet-beside="q2"]')?.textContent).toContain(W.beside('studio')); // on its own sheet
    expect(card('q1')).toBeTruthy();
  });

  it('a question the hub has nothing of is a line, whose row opens it there and no sheet beside', async () => {
    listed(ROW);
    await held([]);
    await main([asked('q1')], { stored: false, answerable: [] });
    act(() => void openRow(ROW));
    mount();
    expect(here()!.textContent).toContain(`Question q1?${W.beside('studio')}`);
    expect(sideTools(ROW)).toEqual([]);
  });

  it('while the hub is out of reach, the question stands with what its answer waits for', async () => {
    listed(ROW);
    const down: StoreConnection = { state: 'down', cause: 'unreachable', since: ago(MIN) };
    await held([questionRead(S, { open: ['q1'] })], { connection: down });
    await main([asked('q1')], { answerable: [] });
    mount();
    expect(card('q1')).toBeTruthy();
    expect(screen.getByText(W.hubDown.unreachable)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('a session whose listing alone says it waits says that much', async () => {
    listed(ROW, { state: 'waiting' });
    await main([], { stored: false });
    mount();
    expect(screen.getByText(OFFLINE.unseen('studio'))).toBeTruthy();
  });

  it('nothing waiting is as before: the phase alone, or over the chat; and a record of the store’s with nothing open is nothing', async () => {
    listed(APP, { lane: 'B' });
    await held([questionRead(S)]);
    await main([], { row: APP });
    const { unmount } = mount(APP);
    expect(here()).toBeNull();
    expect(screen.getByRole('status').dataset.linkWords).toBe('middle');
    unmount();
    readChat();
    listed(ROW);
    mount();
    expect(here()).toBeNull();
    expect(screen.getByRole('status').dataset.linkWords).toBe('line');
    expect(screen.getByTestId('chat')).toBeTruthy();
  });

  it('an awake Mac’s session draws its chat alone, a question waiting there', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await back([asked('q1')]);
    mount();
    expect(here()).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByTestId('chat')).toBeTruthy();
    act(() => openSheet(ROW, 'q1', S));
    expect(sideTools(ROW)).toEqual(['sheet']);
  });
});

describe('an answer sent from it', () => {
  it('says that it waits for its Mac, with Take back, and its row is under Working', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    expect(placesStore.getState().of.get(ROW)?.placed.place).toBe('attention');
    mount();
    await answer('q1', 'Tokyo');
    await main([]); // main takes it out of what waits while its answer is under way
    expect(within(card('q1')!).getByText(W.waitingFor('studio'))).toBeTruthy();
    expect(within(card('q1')!).getByText('Tokyo')).toBeTruthy();
    expect(document.querySelector<HTMLElement>('[data-sheet-foot]')!.dataset.sheetFoot).toBe('idle'); // nothing left to send
    expect(placesStore.getState().of.get(ROW)?.placed.place).toBe('working');
    fireEvent.click(within(card('q1')!).getByRole('button', { name: SHEET_WORDS.takeBack }));
    await settle();
    expect(fake.invoked('org.store.cancel')).toEqual([{ machine: OTHER_MACHINE, press: 'press-0001' }]);
  });

  it('stays over the chat when its Mac is back, until the Mac has it, and no longer', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    mount();
    await answer('q1', 'Tokyo');
    await main([]);
    await main([], { roster: studio({ state: 'up', generation: 2, since: ago(0) }) }); // the store's until its receipt
    await changed({ machines: [machine(OTHER_MACHINE, 'studio', 'question', [pressOf({ state: 'handed' })])] });
    expect(screen.getByTestId('chat')).toBeTruthy();
    expect(within(card('q1')!).getByText(W.handedTo('studio'))).toBeTruthy();
    await changed({ machines: [machine(OTHER_MACHINE, 'studio', 'question', [pressOf({ state: 'answered', at: ago(0), receipt: { sheet: 'appended', lines: 1 }, verdicts: {} } as never)])] });
    await back();
    expect(here()).toBeNull();
    expect(screen.getByTestId('chat')).toBeTruthy();
  });
});

describe('when its Mac comes back', () => {
  const view = (...ids: string[]): SheetViewPage => ({ v: 1, page: 0, pages: 1, session: S, exists: true, seq: 4, cut: '0'.repeat(31) + '1', items: ids.map((id) => ({ part: 'open' as const, question: askedQuestion(id) })), door: NEUTRAL_DOOR });
  /** The Mac serves its sheets again, and its link reads this one. */
  async function serves(...ids: string[]) {
    await act(() => fake.reply('sheet.list', { sessions: [], door: NEUTRAL_DOOR })); // this Mac's own
    act(() => listSheets(OTHER_MACHINE));
    await act(() => fake.reply('sheet.list', { sessions: [{ session: S, appSessionId: null, title: null, live: true, seq: 4, open: ids.length, queued: 0, pending: 0, hidden: 0, oldestAskedAt: ago(MIN), unreadable: false }], door: NEUTRAL_DOOR }));
    await act(() => fake.reply('sheet.view', view(...ids)));
  }

  it('the chat takes the main area under the question, whose field keeps its words and the keyboard, before its link has read the sheet and after', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    mount();
    const typing = field('q1');
    act(() => typing.focus());
    fireEvent.change(typing, { target: { value: 'Tokyo, but' } });
    await back([asked('q1')]);
    expect(screen.getByTestId('chat')).toBeTruthy();
    expect(here()!.dataset.whatWaits).toBe('over');
    expect(field('q1')).toBe(typing);
    await serves('q1');
    expect(field('q1')).toBe(typing);
    expect(typing.value).toBe('Tokyo, but');
    expect(document.activeElement).toBe(typing);
    // the answer now goes over the link
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    expect(fake.invoked('sheet.put')).toMatchObject([{ lines: [{ id: 'q1', text: 'Tokyo, but' }] }]);
    expect(fake.invoked('org.store.press')).toEqual([]);
  });

  it('what is typed before its link has read the sheet is kept, and a Send then goes once, as it stands on screen', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    mount();
    const typing = field('q1');
    act(() => typing.focus());
    await back([asked('q1')]);
    fireEvent.change(typing, { target: { value: 'K' } });
    expect(typing.value).toBe('K');
    fireEvent.change(typing, { target: { value: `${typing.value}y` } });
    expect(typing.value).toBe('Ky');
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    expect(fake.invoked('org.store.press')).toMatchObject([{ lines: [{ id: 'q1', text: 'Ky' }] }]);
    await act(() => fake.reply('org.store.press', { sent: 'recorded', press: 'press-0001' }));
    expect(screen.queryByRole('button', { name: 'Send 1 answer' })).toBeNull(); // still on its way
    await changed({ machines: [machine(OTHER_MACHINE, 'studio', 'question', [pressOf({ state: 'waiting' })])] });
    await serves('q1');
    expect(within(card('q1')!).getByText('Ky')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send 1 answer' })).toBeNull();
    expect(fake.invoked('org.store.press')).toHaveLength(1);
    expect(fake.invoked('sheet.put')).toEqual([]);
  });

  it.each(['the roster', 'main'])('one that comes and goes keeps the field being typed in, %s telling of it first', async (first) => {
    const tell = async (away: boolean) => {
      const steps = [() => roster(away ? { generation: 2 } : { state: 'up', generation: 2, since: ago(0) }), () => word([asked('q1')], away)];
      for (const step of first === 'main' ? steps.reverse() : steps) {
        await step();
        expect(field('q1')).toBe(typing);
        expect(document.activeElement).toBe(typing);
        fireEvent.change(typing, { target: { value: `${typing.value}x` } });
      }
    };
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    mount();
    const typing = field('q1');
    act(() => typing.focus());
    await tell(false);
    await tell(true);
    await tell(false);
    expect(typing.value).toBe('xxxxxx');
    expect(document.querySelector('[data-waits-on-mac]')).toBeNull();
  });

  it('the page’s sheet stays the one place of its question whatever is opened beside it', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    act(() => useLayout.getState().goToChat(ROW));
    render(<Shell />);
    act(() => field('q1').focus());
    fireEvent.change(field('q1'), { target: { value: 'Tokyo, but' } });
    await back([asked('q1')]);
    await act(async () => toggleSurface('sheet'));
    await settle();
    expect(sideTools(ROW)).toEqual([]);
    expect(cards('q1')).toHaveLength(1);
    expect(here()!.dataset.whatWaits).toBe('over');
    expect(field('q1').value).toBe('Tokyo, but');
  });

  it('a question on another record of the session opens beside the one the page holds, and stays there', async () => {
    const S2 = '5e550000-0000-4000-8000-000000000002';
    const second = { ...asked('q5', APP), id: addressOf(OTHER_MACHINE, `sheet:${S2}:q5` as AttentionId) };
    const summary = (session: string) => ({ session, appSessionId: APP, title: null, live: true, seq: 4, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: ago(MIN), unreadable: false });
    listed(APP, { lane: 'B' });
    await held([questionRead(S, { open: ['q1'], appSessionId: 'app-studio-1' })]);
    await main([asked('q1', APP)], { row: APP });
    act(() => useLayout.getState().goToChat(APP));
    render(<Shell />);
    const typing = field('q1');
    fireEvent.change(typing, { target: { value: 'Tokyo, but' } });
    await back([asked('q1', APP), second]);
    await act(() => fake.reply('sheet.list', { sessions: [], door: NEUTRAL_DOOR })); // this Mac's own
    act(() => listSheets(OTHER_MACHINE));
    await act(() => fake.reply('sheet.list', { sessions: [summary(S), summary(S2)], door: NEUTRAL_DOOR }));
    await act(() => fake.reply('sheet.view', view('q1')));
    act(() => openSheet(APP, 'q5', S2));
    await settle();
    expect(sideTools(APP)).toEqual(['sheet']);
    await act(() => fake.reply('sheet.view', { ...view('q5'), session: S2 }));
    expect(sideTools(APP)).toEqual(['sheet']);
    expect(document.activeElement).toBe(card('q5'));
    expect(here()!.contains(card('q5'))).toBe(false);
    expect(field('q1')).toBe(typing);
    expect(here()!.contains(typing)).toBe(true);
    act(() => openSheet(APP, 'q1', S)); // and the page's own is still where it is drawn
    await settle();
    expect(document.activeElement).toBe(card('q1'));
    expect(cards('q1')).toHaveLength(1);
  });

  it('a question only read stays until it is answered or the session is left; what only the Mac could take is the chat’s again', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1'), permission()], { answerable: [asked('q1')] });
    const { unmount } = mount();
    await back([asked('q1'), permission()]);
    expect(card('q1')).toBeTruthy();
    expect(document.querySelector('[data-waits-on-mac]')).toBeNull();
    act(() => openSheet(ROW, 'q1', S)); // still where it is drawn
    expect(sideTools(ROW)).toEqual([]);
    unmount();
    mount();
    expect(here()).toBeNull();
    expect(screen.getByTestId('chat')).toBeTruthy();
  });

  it('a request that waited takes no keyboard from it', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([permission(), asked('q1')], { answerable: [asked('q1')] });
    act(() => void openRow(ROW));
    mount();
    act(() => field('q1').focus());
    await back([permission(), asked('q1')]);
    await settle();
    expect(document.activeElement).toBe(field('q1'));
  });
});

describe('when its Mac goes with its chat on screen', () => {
  it('the chat and its draft stay as they are, with what waits between them and the line; back again, it goes unless the person is at it', async () => {
    listed(ROW);
    readChat();
    await held([questionRead(S, { open: ['q1'] })]);
    await back([asked('q1')]);
    mount();
    const chat = screen.getByTestId('chat');
    const draft = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Draft' });
    fireEvent.change(draft, { target: { value: 'half a message' } });
    await main([asked('q1'), permission()], { answerable: [asked('q1')], roster: studio({ generation: 2 }) });
    expect(screen.getByTestId('chat')).toBe(chat);
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(draft);
    expect(draft.value).toBe('half a message');
    expect(screen.getByRole('status').textContent).toBe('studio doesn’t answer See studio');
    expect(here()!.dataset.whatWaits).toBe('over');
    expect(here()!.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: /Question q1/ }).getAttribute('aria-expanded')).toBe('false'); // a line until chosen
    expect(document.querySelector('[data-waits-on-mac]')).toBeNull(); // the chat draws its own requests
    await back([asked('q1')]);
    expect(here()).toBeNull();
    expect(screen.getByTestId('chat')).toBe(chat);
    await main([asked('q1')], { roster: studio({ generation: 2 }) });
    act(() => updateSheetMemory(ROW, (memory) => ({ ...memory, drafts: new Map(memory.drafts).set('q1', { revision: 1, picks: ['Yes'], text: '', images: [] }) })));
    await back([asked('q1')]);
    expect(card('q1')).toBeTruthy();
    expect(screen.getByTestId('chat')).toBe(chat);
  });

  it('a question the side column has in view stays there, drawn once; its tab closed, it stands over the chat', async () => {
    listed(ROW);
    readChat();
    await held([questionRead(S, { open: ['q1'] })]);
    await back([asked('q1')]);
    act(() => void openRow(ROW));
    expect(sideTools(ROW)).toEqual(['sheet']);
    render(<Shell />);
    await main([asked('q1')], { roster: studio({ generation: 2 }) });
    await settle();
    expect(cards('q1')).toHaveLength(1);
    expect(here()).toBeNull();
    act(() => openSheet(ROW, 'q1', S)); // where it is
    expect(sideTools(ROW)).toEqual(['sheet']);
    await act(() => panelHost.closeTab(useLayout.getState().panelBySession.get(ROW)!.tabs[0]!.id));
    expect(cards('q1')).toHaveLength(1);
    expect(here()!.dataset.whatWaits).toBe('over');
  });

  it('opened from under Tasks, the question is come to in the side sheet that has it', async () => {
    listed(ROW);
    readChat();
    await held([questionRead(S, { open: ['q1'] })]);
    await back([asked('q1')]);
    act(() => void openRow(ROW));
    render(<Shell />);
    await main([asked('q1')], { roster: studio({ generation: 2 }) });
    await settle();
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => openTaskBoard());
    await settle();
    act(() => void openRow(ROW));
    await settle();
    expect(useLayout.getState().destination).toBeNull();
    expect(sideTools(ROW)).toEqual(['sheet']);
    expect(here()).toBeNull();
    expect(cards('q1')).toHaveLength(1);
    expect(document.activeElement).toBe(card('q1'));
  });

  it('with no chat to show, the page takes the question from the side column', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await back([asked('q1')]);
    act(() => void openRow(ROW));
    expect(sideTools(ROW)).toEqual(['sheet']);
    await main([asked('q1')], { roster: studio({ generation: 2 }) });
    render(<Shell />);
    await settle();
    expect(sideTools(ROW)).toEqual([]);
    expect(cards('q1')).toHaveLength(1);
    expect(here()!.dataset.whatWaits).toBe('page');
  });
});

describe('when its Mac goes with a side sheet open and no chat ever read', () => {
  /** The session opened from its row while its Mac is awake: its sheet beside it, read over the link. */
  async function beside() {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await back([asked('q1')]);
    act(() => void openRow(ROW));
    render(<Shell />);
    await act(() => fake.reply('sheet.list', { sessions: [], door: NEUTRAL_DOOR }));
    act(() => listSheets(OTHER_MACHINE));
    await act(() => fake.reply('sheet.list', { sessions: [{ session: S, appSessionId: null, title: null, live: true, seq: 4, open: 1, queued: 0, pending: 0, hidden: 0, oldestAskedAt: ago(MIN), unreadable: false }], door: NEUTRAL_DOOR }));
    await act(() => fake.reply('sheet.view', { v: 1, page: 0, pages: 1, session: S, exists: true, seq: 4, cut: '0'.repeat(31) + '1', items: [{ part: 'open', question: askedQuestion('q1') }], door: NEUTRAL_DOOR } satisfies SheetViewPage));
    expect(sideTools(ROW)).toEqual(['sheet']);
  }
  const goes = async () => {
    await roster({ generation: 2 });
    await word([asked('q1')], true);
    await settle();
  };
  const front = () => useLayout.getState().main.panes[0]!.activeTabId;
  const leave = () => act(() => (document.activeElement as HTMLElement).blur());
  const paged = () => {
    expect(sideTools(ROW)).toEqual([]);
    expect(cards('q1')).toHaveLength(1);
    expect(here()!.contains(card('q1'))).toBe(true);
  };

  it('a field typed in stays where it is, the page saying where the question is, until it is done with', async () => {
    await beside();
    const typing = field('q1');
    act(() => typing.focus());
    await goes();
    expect(field('q1')).toBe(typing);
    expect(document.activeElement).toBe(typing);
    expect(cards('q1')).toHaveLength(1);
    expect(here()!.contains(typing)).toBe(false);
    expect(here()!.dataset.whatWaits).toBe('page');
    expect(within(here()!).getByText(OFFLINE.beside(1))).toBeTruthy();
    fireEvent.change(typing, { target: { value: 'Tokyo, but' } });
    leave();
    expect(field('q1')).toBe(typing); // an answer begun is in use still
    act(() => openSheet(ROW, 'q1', S)); // and an open goes there
    await settle();
    expect(sideTools(ROW)).toEqual(['sheet']);
    fireEvent.change(typing, { target: { value: '' } });
    leave();
    await settle();
    paged();
    expect(within(here()!).queryByText(OFFLINE.beside(1))).toBeNull();
  });

  const layout = () => useLayout.getState();
  const width = (px: number) => { window.innerWidth = px; window.dispatchEvent(new Event('resize')); };
  const COVERS: Array<[string, () => void, () => void]> = [
    ['the sidebar maximised', () => layout().setPanel({ maximized: true }), () => layout().setPanel({ maximized: false })],
    ['a narrow window', () => width(680), () => width(1600)],
    ['Tasks', () => openTaskBoard(), () => layout().closeDestination()],
  ];
  it.each(COVERS)('a field with an answer begun stays where it is through %s over the page, and after', async (_cover, on, off) => {
    await beside();
    const typing = field('q1');
    fireEvent.change(typing, { target: { value: 'Tokyo, but' } });
    await goes();
    for (const step of [on, off]) {
      await act(async () => step());
      await settle();
      expect(sideTools(ROW)).toEqual(['sheet']);
      expect(field('q1')).toBe(typing);
      expect(typing.value).toBe('Tokyo, but');
      expect(cards('q1')).toHaveLength(1);
    }
    expect(within(here()!).getByText(OFFLINE.beside(1))).toBeTruthy();
  });

  it.each([['Tokyo, but', ['sheet']], ['', []]])('from under Tasks, an open of the question lands on it, with "%s" typed beside', async (words, tools) => {
    await beside();
    fireEvent.change(field('q1'), { target: { value: words } });
    leave();
    act(() => openTaskBoard());
    await goes();
    act(() => void openRow(ROW));
    await settle();
    expect(layout().destination).toBeNull();
    expect(sideTools(ROW)).toEqual(tools);
    expect(cards('q1')).toHaveLength(1);
    expect(document.activeElement).toBe(card('q1'));
  });

  it('closed with an answer begun, it goes on in the page', async () => {
    await beside();
    fireEvent.change(field('q1'), { target: { value: 'Tokyo, but' } });
    await goes();
    await act(() => panelHost.closeTab(useLayout.getState().panelBySession.get(ROW)!.tabs[0]!.id));
    paged();
    expect(field('q1').value).toBe('Tokyo, but');
  });

  it('one nobody is at gives way to the page on screen, and moves no keyboard', async () => {
    await beside();
    leave();
    await goes();
    paged();
    expect(document.activeElement).toBe(document.body);
  });

  it('with another tab in front, the main area stays as it is and the side sheet with it, until the session is shown there', async () => {
    await beside();
    act(() => useLayout.getState().openTab({ kind: 'diagnostics' }));
    const shown = front();
    fireEvent.change(field('q1'), { target: { value: 'Tokyo, but' } });
    const typing = field('q1');
    leave();
    await goes();
    expect(front()).toBe(shown);
    expect(field('q1')).toBe(typing);
    expect(here()).toBeNull();
    act(() => useLayout.getState().activateTab(chatId(ROW)));
    await settle();
    paged();
    expect(field('q1').value).toBe('Tokyo, but');
  });

  it('with another tab in front, its own key opens it beside that tab, and an open of the question shows the page', async () => {
    listed(ROW);
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')]);
    act(() => useLayout.getState().goToChat(ROW));
    act(() => useLayout.getState().openTab({ kind: 'diagnostics' }));
    const shown = front();
    render(<Shell />);
    await act(async () => toggleSurface('sheet'));
    await settle();
    expect(front()).toBe(shown);
    expect(sideTools(ROW)).toEqual(['sheet']);
    expect(cards('q1')).toHaveLength(1);
    await act(async () => toggleSurface('sheet')); // hidden again
    act(() => openSheet(ROW, 'q1', S));
    await settle();
    expect(front()).toBe(chatId(ROW));
    expect(cards('q1')).toHaveLength(1);
    expect(document.activeElement).toBe(card('q1'));
  });
});

describe('its row in the sidebar', () => {
  const Row = () => <RowTitle title="harbour-import" owners={null} offline={useRowGreyed(ROW, true)} strong />;
  const greyed = () => document.querySelector('[data-session-title]')!.className.includes('text-fg-faint');
  it('is greyed while nothing of it can be answered, and not beside a question that can', async () => {
    listed(ROW);
    await main([permission()], { stored: false, answerable: [] });
    render(<Row />);
    expect(greyed()).toBe(true);
    await main([permission(), asked('q1')], { answerable: [asked('q1')] });
    expect(greyed()).toBe(false);
    await main([permission()], { answerable: [] });
    expect(greyed()).toBe(true);
  });
});
