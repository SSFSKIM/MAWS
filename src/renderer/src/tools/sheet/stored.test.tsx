// The sheet of another Mac's session in a window, by the road main names (the hosted store's H8, docs/doperpowers/plans/
// 2026-12-22-hosted-store-h8-app.md, section 6; acceptance 12, 14 and 15): its link while it is awake, its copy at the hub
// while it is offline, over one memory. Main is the test's: `remote.attention` names the records the store draws, and
// `org.store.*` is what main would answer. "studio" is a fixture machine; every id and sentence is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreRead } from 'org-protocol';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import { NEUTRAL_DOOR, type SheetViewPage } from '@shared/sheet/view';
import type { CopiedPress } from '@shared/store-client/copy';
import type { StoreChange, StoreConnection, StoreHeld, StoreUntold, WindowMachine } from '@shared/store-client/window';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { item, record, remoteRow } from '../../../../../test/support/builders';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { askedQuestion, questionRead } from '../../../../../test/support/question-read';
import { registerPanelTool } from '../../panel/host';
import { EMPTY_MEMORY, SHEET_WORDS } from '../../sheet';
import { useAttention } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { useNotices } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { connectSheets, listSheets, resetSheetStore, updateSheetMemory, useSheets } from '../../stores/sheet';
import { connectOtherMacs } from '../../task-board-app/other-macs';
import { resetPanelStores } from '../../test-support/panel';
import { preloadOf } from '../../test-support/preload-of';
import { connectSheetRefusals } from './not-applied';
import { SheetInPlace } from './SheetInPlace';
import { openSheet, sheetTool } from './SheetTool';

vi.mock('../../composer/editor/attachments', async (original) => ({
  ...await original<typeof import('../../composer/editor/attachments')>(),
  downscaleImage: async () => ({ mediaType: 'image/png', data: 'iVBORw0KGgo=', bytes: 8 }),
}));

vi.mock('../../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div data-markdown="">{markdown}</div> }));

const W = SHEET_WORDS.store;
const S = '5e550000-0000-4000-8000-000000000001';
const ROW = addressOf(OTHER_MACHINE, S) as AppSessionId; // a terminal session's row is its record's keeper
const APP = addressOf(OTHER_MACHINE, 'app-studio-1') as AppSessionId; // one MAWS runs
const KEY = addressOf(OTHER_MACHINE, S);
const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

const asked = (id: string, row = ROW): AttentionItem => ({ ...item(row, 'async_input', ago(MIN)), id: addressOf(OTHER_MACHINE, `sheet:${S}:${id}` as AttentionId), summary: `Question ${id}?` });
const machine = (presses: CopiedPress[] = []): WindowMachine => ({ ref: OTHER_MACHINE, name: 'studio', store: true, heard: ago(2 * MIN), silent: false, indexed: true, kinds: [{ kind: 'question', status: { on: true, readOnly: false, set: 4 }, listed: ago(5 * MIN), loading: false, presses }] }) as WindowMachine;
const studio = (state: Partial<MachineState> = {}): MachineState => ({ ref: OTHER_MACHINE, name: 'studio', local: false, state: 'down', since: ago(3 * MIN), generation: 1, capabilities: ['rl2.sheet', 'rl2.sheet-pictures', 'rl2.paced'], ...state });

let fake: FakeClient;
let offs: Array<() => void>;
let n: number;
beforeEach(() => {
  resetPanelStores();
  resetSheetStore();
  useNotices.setState({ notices: [] });
  registerPanelTool(sheetTool);
  fake = fakeClient({ 'org.store.told': true, 'org.store.cancel': undefined, 'org.store.again': undefined, 'org.store.note': undefined });
  n = 1;
  offs = [connectSheets(fake.client), connectOtherMacs(fake.client, { visible: () => true, watchVisibility: () => () => {} }), connectSheetRefusals({ visible: () => true, watchVisibility: () => () => {} })];
});
afterEach(() => {
  cleanup();
  for (const off of offs.reverse()) off();
  resetPanelStores();
  resetSheetStore();
  useMachines.setState({ machines: new Map() });
  useSessions.setState({ listed: new Map(), records: new Map() });
  useAttention.setState({ bySession: new Map(), greyed: new Set(), offline: new Set(), answerable: new Set(), stored: new Map() });
  useTranscriptStore.setState({ entries: {} });
});

const held = (records: StoreRead[], more: Partial<StoreHeld> = {}) =>
  act(() => fake.reply('org.store.read', { n, connection: { state: 'up' }, machines: [machine()], records: [{ machine: OTHER_MACHINE, kind: 'question', records }], untold: [], ...more } satisfies StoreHeld));
const changed = (change: Omit<StoreChange, 'n'>) => act(async () => fake.event('org.store.changed', { n: (n += 1), ...change }));
/** Main's word of the machine: what waits there, and which records the store draws. */
const main = (items: AttentionItem[], stored: Array<{ session: string; row: AppSessionId; settled?: string[]; beside?: string[] }>, greyed = true) =>
  act(async () => {
    useMachines.getState().applyRoster([studio(greyed ? {} : { state: 'up', generation: 2 })]);
    useAttention.getState().applyRemote({ machine: OTHER_MACHINE, items, greyed, ...(stored.length > 0 && { answerable: items.map((i) => i.id), stored: stored.map(({ session, row, settled = [], beside = [] }) => ({ session, row, settled, beside })) }) } as never);
  });
const card = (id: string) => document.querySelector<HTMLElement>(`[data-sheet-question="${id}"]`);
const cards = () => [...document.querySelectorAll('[data-sheet-question]')].map((node) => node.getAttribute('data-sheet-question'));
const memoryOf = () => useSheets.getState().memories.get(KEY) ?? EMPTY_MEMORY;
const draft = (id: string, picks = ['Yes'], images: string[] = []) => act(() => updateSheetMemory(KEY, (memory) => ({ ...memory, drafts: new Map(memory.drafts).set(id, { revision: 1, picks, text: '', images }) })));
const settle = () => act(async () => {});

// The side sheet, beside a chat this window has read: with none, the main area draws it (./owner.ts)
function mountTool(row: AppSessionId = ROW, session?: string) {
  act(() => useTranscriptStore.setState({ entries: { [row]: { rows: [{}] } as never } }));
  const state = sheetTool.createState({ appSessionId: row, session: record(row), instanceId: 'sheet:test', params: session === undefined ? undefined : { session } } as never);
  const Body = sheetTool.render;
  const ctx = { appSessionId: row, session: record(row), status: null, pinned: false, visible: true, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: () => '', editorHost: { surface: 'panel', tabId: 'sheet:test' } } as never;
  render(<Body state={state} ctx={ctx} />);
}

describe('a question of a Mac that is offline', () => {
  it('is drawn from the copy, and its answer goes to the hub as one press on what was drawn', async () => {
    await held([questionRead(S, { open: ['q1', 'q2'] })]);
    await main([asked('q1'), asked('q2')], [{ session: S, row: ROW }]);
    mountTool();
    expect(cards()).toEqual(['q1', 'q2']);
    expect(screen.getByText(/^studio doesn’t answer · as of \d+m ago$/)).toBeTruthy();
    draft('q1');
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    expect(fake.invoked('sheet.put')).toEqual([]);
    expect(fake.invoked('org.store.press')).toMatchObject([{ machine: OTHER_MACHINE, kind: 'question', record: S, bound: { keeper: S, keeperGen: 0 }, bytes: [], lines: [{ kind: 'answer', id: 'q1', picks: ['Yes'], bound: { id: 'q1', revision: 1, digest: 'd'.repeat(64) } }] }]);
    const { lines } = fake.invoked('org.store.press')[0] as { lines: CopiedPress['lines'] };
    await act(() => fake.reply('org.store.press', { sent: 'recorded', press: 'press-0001' }));
    await changed({ machines: [machine([{ key: 'press-0001', record: S, recorded: ago(0), lines, standing: { state: 'waiting' } }])] });
    expect(within(card('q1')!).getByText(W.waitingFor('studio'))).toBeTruthy();
    fireEvent.click(within(card('q1')!).getByRole('button', { name: SHEET_WORDS.takeBack }));
    await settle();
    expect(fake.invoked('org.store.cancel')).toEqual([{ machine: OTHER_MACHINE, press: 'press-0001' }]);
  });

  it('of a session MAWS runs, never seen over a link, is found by the row main names, and opens in its main area though the roster lists no sheet for its Mac', async () => {
    await held([questionRead(S, { open: ['q1'], appSessionId: 'app-studio-1' })]);
    await main([asked('q1', APP)], [{ session: S, row: APP }]);
    act(() => useMachines.getState().applyRoster([studio({ generation: 0, capabilities: [] })]));
    act(() => openSheet(APP, 'q1', S));
    expect(useLayout.getState().shown).toBe(APP); // ../../session/offline draws it there
    expect(useLayout.getState().panelBySession.get(APP)?.tabs ?? []).toEqual([]);
    render(<SheetInPlace appSessionId={APP} chosen={KEY} fallback={<p>nothing here</p>} />);
    expect(screen.queryByText('nothing here')).toBeNull();
    expect(cards()).toEqual(['q1']);
  });

  it('that only the link listed has a line saying its Mac alone can take an answer; one a later word settled is not drawn', async () => {
    await held([questionRead(S, { open: ['q1', 'q2'] })]);
    await main([asked('q2'), asked('q3')], [{ session: S, row: ROW, settled: ['q1'], beside: ['q3'] }]);
    mountTool();
    expect(cards()).toEqual(['q2']);
    const line = document.querySelector<HTMLElement>('[data-sheet-beside="q3"]')!;
    expect(line.textContent).toContain('Question q3?');
    expect(within(line).getByText(W.beside('studio'))).toBeTruthy();
  });

  it('cannot be sent an answer while the hub is out of reach, which the sheet says in Send’s place', async () => {
    const down: StoreConnection = { state: 'down', cause: 'unreachable', since: ago(MIN) };
    await held([questionRead(S, { open: ['q1'] })], { connection: down });
    await main([asked('q1')], [{ session: S, row: ROW }]);
    mountTool();
    expect(screen.getByText(W.hubDown.unreachable)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    await changed({ connection: { state: 'up' } });
    expect(screen.getByRole('button', { name: /^Send/ })).toBeTruthy();
  });

  it('keeps what is typed when its Mac is back, before the link has read the sheet and after', async () => {
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')], [{ session: S, row: ROW }]);
    mountTool();
    draft('q1', ['No']);
    await main([asked('q1')], [], false);
    await settle();
    expect(memoryOf().drafts.get('q1')).toMatchObject({ picks: ['No'] });
  });
});

describe('the sheet once its Mac is back', () => {
  /** The link's own sheet of S, read: the Mac serves it, and its view is what it holds now. */
  async function linked(...ids: string[]) {
    window.maws = preloadOf(fake);
    useSessions.setState({ listed: new Map([[ROW, { ...remoteRow(OTHER_MACHINE, ROW, { lane: 'A' }), appId: ROW }]]) }); // its terminal session's row
    await act(() => fake.reply('sheet.list', { sessions: [], door: NEUTRAL_DOOR })); // this Mac's own
    act(() => listSheets(OTHER_MACHINE));
    await act(() => fake.reply('sheet.list', { sessions: [{ session: S, appSessionId: null, title: null, live: true, seq: 4, open: ids.length, queued: 0, pending: 0, hidden: 0, oldestAskedAt: ago(MIN), unreadable: false }], door: NEUTRAL_DOOR }));
  }
  const view = (...ids: string[]): SheetViewPage => ({ v: 1, page: 0, pages: 1, session: S, exists: true, seq: 4, cut: '0'.repeat(31) + '1', items: ids.map((id) => ({ part: 'open' as const, question: askedQuestion(id) })), door: NEUTRAL_DOOR });

  it('is the link’s, with a Send its Mac holds and has not taken said on its card, and sent again over the link under the same key', async () => {
    await linked('q1');
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')], [{ session: S, row: ROW }]);
    mountTool();
    await act(() => fake.reply('sheet.view', view('q1')));
    draft('q1');
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    const { lines } = fake.invoked('org.store.press')[0] as { lines: NonNullable<CopiedPress['lines']> };
    await act(() => fake.reply('org.store.press', { sent: 'recorded', press: 'press-0001' }));
    await changed({ machines: [machine([{ key: 'press-0001', record: S, recorded: ago(0), lines, standing: { state: 'handed' }, mine: true }])] });
    await main([asked('q1')], [], false); // a minute after the Mac came back, by main's word
    expect(within(card('q1')!).getByText(W.handedTo('studio'))).toBeTruthy();
    fireEvent.click(within(card('q1')!).getByRole('button', { name: SHEET_WORDS.sendAgain }));
    await settle();
    expect((fake.invoked('sheet.put')[0] as { lines: { key: string }[] }).lines.map((line) => line.key)).toEqual(lines.map((line) => line.key));
    expect(fake.machines('sheet.put')).toEqual([OTHER_MACHINE]);
    expect(fake.invoked('org.store.note')).toEqual([{ press: 'press-0001', note: 'tried' }]); // main noted it before the link's try
  });

  it('draws a Send of another window or an earlier run on its card, and none of another device’s', async () => {
    await linked('q1', 'q2');
    const lines = (id: string) => [{ v: 1, key: `line-${id}-0001`, kind: 'answer', id, revision: 1, picks: ['Yes'], bound: { id, revision: 1, digest: 'd'.repeat(64) } }] as never;
    const press = (key: string, id: string): CopiedPress => ({ key, record: S, recorded: ago(MIN), lines: lines(id), standing: { state: 'handed' } });
    await held([questionRead(S, { open: ['q1', 'q2'] })], { machines: [machine([{ ...press('press-0001', 'q1'), mine: true }, press('press-0002', 'q2')])] });
    await main([asked('q1'), asked('q2')], [], false);
    mountTool();
    await act(() => fake.reply('sheet.view', view('q1', 'q2')));
    expect(within(card('q1')!).getByText(W.handedTo('studio'))).toBeTruthy();
    expect(within(card('q1')!).getByRole('button', { name: SHEET_WORDS.sendAgain })).toBeTruthy();
    expect(within(card('q2')!).queryByText(W.handedTo('studio'))).toBeNull();
    // the Mac is asked what became of its line, and its word frees the card
    await act(() => fake.reply('sheet.view', view('q1', 'q2')));
    expect(fake.invoked('sheet.lookup')).toEqual([{ session: S, keys: ['line-q1-0001'] }]);
    await act(() => fake.reply('sheet.lookup', { sent: [{ key: 'line-q1-0001', state: 'retracted', verdict: 'retracted', kind: 'answer', id: 'q1', at: ago(0) }], closed: {}, tooLarge: { keys: [], ids: [] } }));
    expect(within(card('q1')!).queryByText(W.handedTo('studio'))).toBeNull();
    expect(fake.invoked('org.store.note')).toEqual([{ press: 'press-0001', note: 'over' }]);
    // so it covers nothing on the store's sheet either, with the Mac offline again and the hub still holding it
    await changed({ machines: [machine([{ ...press('press-0001', 'q1'), mine: true, over: true }])] });
    await main([asked('q1'), asked('q2')], [{ session: S, row: ROW }]);
    expect(within(card('q1')!).queryByText(W.handedTo('studio'))).toBeNull();
    // and the hub's own word of it, when it comes, is no news
    await changed({ untold: [{ press: 'press-0001', machine: OTHER_MACHINE, name: 'studio', kind: 'question', record: S, title: 'Header q1', lines: lines('q1'), at: ago(MIN), fate: { key: 'press-0001', state: 'answered', at: ago(0), end: 'expired' } }] });
    expect(useNotices.getState().notices).toEqual([]);
    expect(memoryOf().acts).toEqual([]);
  });

  async function pasted() {
    await linked('q1');
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')], [], false);
    mountTool();
    await act(() => fake.reply('sheet.view', view('q1')));
    draft('q1');
    const file = new File(['picture'], 'proof.png', { type: 'image/png' });
    fireEvent.paste(within(card('q1')!).getByRole('textbox'), { clipboardData: { files: [file] } });
    await waitFor(() => expect(card('q1')!.querySelector('[data-sheet-upload] img')).toBeTruthy());
    const [path] = memoryOf().drafts.get('q1')!.images;
    expect(path).toMatch(/^uploads\/store-[a-f0-9]{64}\.png$/);
    expect(fake.invoked('sheet.upload')).toEqual([]);
    return path!;
  }

  it('keeps a paste through a cut, uploading on Send and naming it only after confirmation from the right machine', async () => {
    const path = await pasted();
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    expect(fake.machines('sheet.upload')).toEqual([OTHER_MACHINE]);
    expect(fake.invoked('sheet.put')).toEqual([]);
    await act(() => fake.fail('sheet.upload', 'The link dropped.', 'host_unavailable'));
    expect(memoryOf().drafts.get('q1')!.images).toEqual([path]);
    expect(fake.invoked('sheet.put')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: SHEET_WORDS.sendAgain }));
    await settle();
    await act(() => fake.reply('sheet.upload', { ok: true, path }));
    expect(fake.invoked('sheet.put')).toMatchObject([{ session: S, lines: [{ id: 'q1', images: [path] }] }]);
    expect(fake.machines('sheet.put')).toEqual([OTHER_MACHINE]);
    expect(fake.invoked('org.store.press')).toEqual([]);
  });

  it('a Send pressed on the copy after a cut brings the live paste with it', async () => {
    const path = await pasted();
    await changed({ records: [{ machine: OTHER_MACHINE, kind: 'question', put: [questionRead(S, { open: ['q1', 'q2'] })], drop: [] }] });
    await main([asked('q1'), asked('q2')], [{ session: S, row: ROW }]);
    expect(card('q1')!.querySelector('[data-sheet-upload] img')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    expect(fake.invoked('org.store.upload')).toMatchObject([{ machine: OTHER_MACHINE }]);
    expect(fake.invoked('org.store.press')).toEqual([]);
    const hash = path.slice('uploads/store-'.length, -4);
    await act(() => fake.reply('org.store.upload', { ok: true, sha256: hash }));
    expect(fake.invoked('org.store.press')).toMatchObject([{ bytes: [hash], lines: [{ images: [path] }] }]);
    expect(fake.invoked('sheet.put')).toEqual([]);
  });

  it('a final refusal releases the draft for editing and removal', async () => {
    await pasted();
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    await act(() => fake.reply('sheet.upload', { ok: false, why: 'You may only read.' }));
    expect(memoryOf().sending).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: SHEET_WORDS.removeImage(1) }));
    expect(memoryOf().pictures?.size).toBe(0);
  });

  it('edits a queued answer using its picture on the live machine after a reload without a hub copy', async () => {
    await linked('q1');
    await held([]);
    await main([asked('q1')], [], false);
    mountTool();
    const picture = `uploads/store-${'e'.repeat(64)}.png`;
    const shown = view('q1');
    shown.items = [{ part: 'open', question: { ...askedQuestion('q1'), queued: { key: 'asked-0001', kind: 'answer', picks: ['Yes'], text: '', images: [picture], revision: 1, by: 'maws' } } }];
    await act(() => fake.reply('sheet.view', shown));
    fireEvent.click(screen.getByRole('button', { name: SHEET_WORDS.edit }));
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    expect(fake.invoked('sheet.put')).toMatchObject([{ session: S, lines: [{ kind: 'retract' }, { kind: 'answer', images: [picture] }] }]);
    expect(fake.invoked('org.store.press')).toEqual([]);
  });

  it('sends an answer with a picture pasted while the Mac was offline through the hub, which alone has it', async () => {
    await linked('q1');
    await held([questionRead(S, { open: ['q1'] })]);
    await main([asked('q1')], [], false);
    mountTool();
    await act(() => fake.reply('sheet.view', view('q1')));
    const picture = `uploads/store-${'e'.repeat(64)}.png`;
    draft('q1', ['Yes'], [picture]);
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
    await settle();
    expect(fake.invoked('sheet.put')).toEqual([]);
    expect(fake.invoked('org.store.press')).toMatchObject([{ bytes: ['e'.repeat(64)], lines: [{ id: 'q1', images: [picture] }] }]);
  });
});

describe('a Send that was not applied is told once', () => {
  const noon = new Date(NOW);
  noon.setDate(noon.getDate() - 1);
  const yesterday = new Date(noon.setHours(12, 0, 0, 0)).toISOString();
  const act1 = (over: Partial<StoreUntold> = {}): StoreUntold => ({ press: 'press-0001', machine: OTHER_MACHINE, name: 'studio', kind: 'question', record: S, title: 'Header q1', lines: [{ v: 1, key: 'line-0001-0001', kind: 'answer', id: 'q1', revision: 1, picks: ['Yes'], text: 'and soon', images: [], bound: { id: 'q1', revision: 1, digest: 'd'.repeat(64) } }] as never, at: yesterday, fate: null, ...over });
  const toasts = () => useNotices.getState().notices.map(({ text }) => text);

  it('after a restart: a notice that opens the sheet, and the words back in their field', async () => {
    await held([questionRead(S, { open: ['q1'] })], { untold: [act1()] });
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toMatch(/^Your answer from yesterday was not applied on studio: “Header q1” · it never reached studio\.$/);
    expect(fake.invoked('org.store.told')).toEqual([{ press: 'press-0001' }]);
    await main([asked('q1')], [{ session: S, row: ROW }]);
    mountTool();
    await settle();
    expect(memoryOf().drafts.get('q1')).toMatchObject({ picks: ['Yes'], text: 'and soon' });
    expect(screen.getByText(W.notApplied.neverArrived('studio'))).toBeTruthy();
    await changed({ untold: [] });
    expect(memoryOf().drafts.get('q1')).toMatchObject({ picks: ['Yes'] });
    expect(toasts()).toHaveLength(1);
  });

  it('taken back a minute after its Mac came back, in a run of the app before this one: the words are in their field, and nothing is said', async () => {
    const fate = { key: 'press-0001', state: 'answered' as const, at: ago(0), end: 'cancelled' as const };
    await held([questionRead(S, { open: ['q1'] })], { machines: [machine([{ key: 'press-0001', record: S, recorded: ago(MIN), lines: null, standing: fate }])], untold: [act1({ fate })] });
    expect(toasts()).toEqual([]);
    expect(fake.invoked('org.store.told')).toEqual([{ press: 'press-0001' }]);
    await main([asked('q1')], [{ session: S, row: ROW }]);
    mountTool();
    await settle();
    expect(memoryOf().drafts.get('q1')).toMatchObject({ picks: ['Yes'], text: 'and soon' });
    expect(memoryOf().acts).toEqual([]);
  });

  it('taken back, its words are in one window alone: the one main heard second takes them out again, unless they were edited', async () => {
    for (const edited of [false, true]) {
      resetSheetStore();
      const fate = { key: `press-${edited}`, state: 'answered' as const, at: ago(0), end: 'cancelled' as const };
      const invoke = fake.client.invoke;
      let first!: (value: { ok: true; value: boolean }) => void;
      const answered = new Promise((resolve) => (first = resolve));
      vi.spyOn(fake.client, 'invoke').mockImplementation(((name: string, ...rest: unknown[]) => (name === 'org.store.told' ? answered : (invoke as (...args: unknown[]) => unknown)(name, ...rest))) as never);
      if (!edited) await held([questionRead(S, { open: ['q1'] })]);
      await changed({ untold: [act1({ press: `press-${edited}`, fate })] });
      await main([asked('q1')], [{ session: S, row: ROW }]);
      mountTool();
      await settle();
      expect(memoryOf().drafts.get('q1')).toMatchObject({ picks: ['Yes'], text: 'and soon' });
      if (edited) draft('q1', ['No']);
      await act(async () => first({ ok: true, value: false }));
      expect(memoryOf().drafts.get('q1')?.picks).toEqual(edited ? ['No'] : undefined);
      expect(memoryOf().acts).toEqual([]);
      vi.restoreAllMocks();
      cleanup();
    }
  });

  it('taken back here with another answer in the field: the field keeps it, and a note shows the one that was sent', async () => {
    draft('q1', ['No']);
    const fate = { key: 'press-0001', state: 'answered' as const, at: ago(0), end: 'cancelled' as const };
    await held([questionRead(S, { open: ['q1'] })], { untold: [act1({ fate })] });
    await main([asked('q1')], [{ session: S, row: ROW }]);
    mountTool();
    await settle();
    expect(memoryOf().drafts.get('q1')).toMatchObject({ picks: ['No'] });
    const note = screen.getByRole('status');
    expect(note.textContent).toContain(W.notApplied.takenBack);
    expect(note.textContent).toContain('and soon');
    fireEvent.click(within(note).getByRole('button', { name: SHEET_WORDS.closeNote }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each([
    ['receipt', { receipt: { sheet: 'set-adrift' }, verdicts: {} }],
    ['verdict', { receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'line-0001-0001': { verdict: 'put-off', id: 'q1', kind: 'answer', at: ago(0) } } }],
  ])('with a %s this version cannot read: a notice says so, and the question can be answered, the words in its field', async (_, answer) => {
    const fate = { key: 'press-0001', state: 'answered' as const, at: ago(0), ...answer };
    await held([questionRead(S, { open: ['q1'] })], { untold: [act1({ fate })] });
    expect(toasts()[0]).toMatch(/^studio replied to your answer from yesterday on “Header q1”, and this version cannot read the reply\.$/);
    await main([asked('q1')], [{ session: S, row: ROW }]);
    mountTool();
    await settle();
    expect(memoryOf().drafts.get('q1')).toMatchObject({ text: 'and soon' });
    expect(screen.getByRole('button', { name: 'Send 1 answer' })).toBeTruthy();
  });

  it('waits while notices are held, and is told at the hold’s end with its words, though its sheet was drawn meanwhile', async () => {
    const release = useNotices.getState().holdToasts();
    const fate = { key: 'press-0001', state: 'answered' as const, at: ago(0), receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'line-0001-0001': { verdict: 'stale', id: 'q1', kind: 'answer', at: ago(0), current: 2 } } };
    await held([questionRead(S, { open: ['q1'] })], { machines: [machine([{ key: 'press-0001', record: S, recorded: ago(MIN), lines: act1().lines, standing: fate, mine: true }])], untold: [act1({ fate })] });
    await main([asked('q1')], [{ session: S, row: ROW }]);
    mountTool();
    await settle();
    expect(fake.invoked('org.store.told')).toEqual([]);
    await act(async () => release());
    await settle();
    expect(toasts()).toHaveLength(1);
    expect(fake.invoked('org.store.told')).toEqual([{ press: 'press-0001' }]);
    expect(memoryOf().drafts.get('q1')).toMatchObject({ picks: ['Yes'], text: 'and soon' });
  });

  it('is not told again by a window that opens after: neither a notice nor a note', async () => {
    const lines = act1().lines;
    const fate = { key: 'press-0001', state: 'answered' as const, at: ago(0), receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'line-0001-0001': { verdict: 'closed', id: 'q1', kind: 'answer', at: ago(0), how: 'answered' } } };
    await held([questionRead(S, { open: ['q2'] })], { machines: [machine([{ key: 'press-0001', record: S, recorded: ago(MIN), lines, standing: fate }])] });
    await main([asked('q2')], [{ session: S, row: ROW }]);
    mountTool();
    await settle();
    expect(toasts()).toEqual([]);
    expect(screen.queryByText(W.notApplied.closed('studio'))).toBeNull();
  });

  it('on a question answered there meanwhile, the note shows the answer that was sent', async () => {
    const fate = { key: 'press-0001', state: 'answered' as const, at: ago(0), receipt: { sheet: 'appended', lines: 1 }, verdicts: { 'line-0001-0001': { verdict: 'closed', id: 'q1', kind: 'answer', at: ago(0), how: 'answered' } } };
    await held([questionRead(S, { open: ['q2'] })], { machines: [machine([{ key: 'press-0001', record: S, recorded: ago(MIN), lines: null, standing: fate }])], untold: [act1({ fate })] });
    expect(toasts()[0]).toContain('“Header q1” was already answered there.');
    await main([asked('q2')], [{ session: S, row: ROW }]);
    mountTool();
    await settle();
    expect(screen.getByText(W.notApplied.closed('studio'))).toBeTruthy();
    expect(screen.getByText('and soon', { exact: false })).toBeTruthy();
  });
});
