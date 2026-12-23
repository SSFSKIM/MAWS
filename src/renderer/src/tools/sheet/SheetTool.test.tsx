// The side sheet (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §H; S12): the session's sheet as a
// side-column tool, shown only by a person's act (`openSheet`) at the question named, its tab titled with the count of
// open questions, its Send through the app's host to `sheet.put`. O-17, kept: a record appearing, a question added and
// a `sheet.changed` leave the side column as it was. Every id, name and sentence is invented.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { AttentionItem } from '@shared/graph/attention';
import type { MachineState } from '@shared/ipc/schema/machines';
import { commands as sheetCommands } from '@shared/ipc/schema/sheet';
import { addressOf } from '@shared/machine/address';
import type { SheetModel, SheetSummary } from '@shared/sheet/model';
import { NEUTRAL_DOOR, type SheetViewItem, type SheetViewPage } from '@shared/sheet/view';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { record } from '../../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { ShownProvider } from '../../app/shown';
import { panelHost, registerPanelTool, usePanelHost } from '../../panel/host';
import type { PanelToolContext } from '../../panel/tool';
import { surfaceTabs } from '../../panel/surface-model';
import { CLASH, FIXTURE, NOTICES, sheetOf } from '../../sheet/test-support/questions';
import { pinModel } from '../../sheet/test-support/pin';
import { SHEET_WORDS } from '../../sheet';
import { summaryOf } from '@shared/sheet/read';
import { useAttention } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { connectSheets, forgetSheets, listSheets, resetSheetStore, updateSheetMemory, watchSheet } from '../../stores/sheet';
import { A as SHOWN, B, mainShowing, resetPanelStores } from '../../test-support/panel';
import { preloadOf } from '../../test-support/preload-of';
import { showWaiting } from '../../request-card/show-waiting';
import { registerTranscriptActions } from '../../transcript/view/registry';
import { appSheetHost } from './host';
import { openSheet, SHEET_TOOL_ID, sheetTool, type SheetToolParams } from './SheetTool';
import { SheetInPlace } from './SheetInPlace';
import { useSessionSheet } from './use-session-sheet';
import { showing } from '../../test-support/spaces';

// The sheet's Markdown, as text (the real renderer is a lazy chunk).
vi.mock('../../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div data-markdown="">{markdown}</div> }));

const MODEL: SheetModel = sheetOf([CLASH, NOTICES, FIXTURE]);
const SESSION = MODEL.session;
const summary = (extra: Partial<SheetSummary> = {}): SheetSummary => ({
  session: SESSION, appSessionId: SHOWN, title: null, live: true, seq: 1, open: 3, queued: 0, pending: 0, hidden: 0, oldestAskedAt: CLASH.askedAt, unreadable: false, ...extra,
});

let fake: FakeClient;
let off: () => void;

beforeEach(() => {
  resetPanelStores();
  resetSheetStore();
  fake = fakeClient();
  off = connectSheets(fake.client);
});
afterEach(() => {
  off();
  cleanup();
  resetPanelStores();
  resetSheetStore();
  useMachines.setState({ machines: new Map() });
  useSessions.setState({ listed: new Map(), records: new Map() });
});

const sideTools = () => surfaceTabs(useLayout.getState(), SHOWN).map((tab) => tab.toolId);

// The question sheet's C6.2: another machine in the roster, up, its endpoint listing `capabilities`.
const studio = (capabilities: string[]): MachineState => ({ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-11-30T09:00:00.000Z', generation: 1, capabilities });

function ctx(over: Partial<PanelToolContext> = {}): PanelToolContext {
  return {
    appSessionId: SHOWN, session: record(SHOWN), status: null, pinned: false, visible: true, focusRequest: 0,
    setTitle: () => {}, close: () => {}, openTool: (() => '') as never, editorHost: { surface: 'panel', tabId: 'sheet:test' }, ...over,
  };
}

function mount(params?: SheetToolParams, instanceId = 'sheet:test', appSessionId: AppSessionId = SHOWN) {
  const state = sheetTool.createState({ appSessionId, session: record(appSessionId), instanceId, params: params as SheetToolParams });
  const Body = sheetTool.render;
  const view = render(<Body state={state} ctx={ctx({ appSessionId, session: record(appSessionId) })} />);
  return { state, view };
}

async function listed(...summaries: SheetSummary[]) {
  await act(() => fake.reply('sheet.list', { sessions: summaries, door: { known: false } }));
}

describe('opening the side sheet', () => {
  it('is the person’s act alone: a record appearing, a question added and a change leave the side column as it was', async () => {
    registerPanelTool(sheetTool);
    await listed();
    act(() => fake.event('sheet.changed', { session: SESSION, summary: summary({ open: 1 }) })); // a record appears
    act(() => fake.event('sheet.changed', { session: SESSION, summary: summary({ seq: 2, open: 2 }) })); // a question is added
    act(() => fake.event('sheet.changed', { session: SESSION, summary: summary({ seq: 2, open: 2, queued: 1 }) }));
    expect(sideTools()).toEqual([]);
    expect(Object.keys(usePanelHost.getState().titles)).toEqual([]);
  });

  it('adds the session’s one sheet, active, at the question named; a second open moves to the next question', () => {
    registerPanelTool(sheetTool);
    act(() => openSheet(SHOWN, 'q5'));
    expect(sideTools()).toEqual([SHEET_TOOL_ID]);
    act(() => openSheet(SHOWN, 'q7'));
    act(() => openSheet(SHOWN, null)); // "+" or a notice of the session: no question named
    expect(sideTools()).toEqual([SHEET_TOOL_ID]);
  });

  // The question sheet's C6.2 (Z16): another machine's session has its sheet where that machine serves it
  it('opens another machine’s session’s sheet at the question where that machine’s roster entry lists rl2.sheet', () => {
    registerPanelTool(sheetTool);
    const elsewhere = addressOf(OTHER_MACHINE, 'app-elsewhere') as typeof SHOWN;
    useMachines.getState().applyRoster([studio(['rl2.sheet'])]);
    act(() => openSheet(elsewhere, 'q1'));
    expect(useLayout.getState().panelBySession.get(elsewhere)?.tabs.map((tab) => tab.toolId)).toEqual([SHEET_TOOL_ID]);
  });

  it('opens nothing for another machine’s session where that machine does not serve the sheet, or the roster does not name it', () => {
    registerPanelTool(sheetTool);
    const elsewhere = addressOf(OTHER_MACHINE, 'app-elsewhere') as typeof SHOWN;
    act(() => openSheet(elsewhere, 'q1'));
    useMachines.getState().applyRoster([studio(['rl2.project-acts'])]);
    act(() => openSheet(elsewhere, 'q1'));
    expect(useLayout.getState().panelBySession.size).toBe(0);
  });
});

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): a session the engine continued in its
// background host can hold two sheet records, the old session's and its successor's. A line opens the sheet its item
// names; opened with no item, the panel shows the record's current engine session's.
describe('the side sheet of a continued session', () => {
  const OLD = SESSION;
  const NEXT = '5eed0000-0000-4000-8000-0000000000e5';
  const NEXT_MODEL = sheetOf([{ ...CLASH, id: 'q1', handle: 'q1' }], { session: NEXT });
  beforeEach(() => useSessions.setState({ records: new Map([[SHOWN, record(SHOWN, { engineSessionId: NEXT as never, continuedFrom: [OLD as never] })]]) }));
  afterEach(() => useSessions.setState({ records: new Map() }));

  it('opens at the sheet the item names, and at the current engine session’s when opened with no item', async () => {
    await listed(summary(), summary({ session: NEXT, open: 1 }));
    const { state } = mount({ at: 'q5', session: OLD });
    expect(fake.invoked('sheet.read')).toEqual([{ session: OLD }]);
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5');
    act(() => sheetTool.open!(state, {})); // "+" or a notice: no item
    expect(fake.invoked('sheet.read').at(-1)).toEqual({ session: NEXT });
    await act(() => fake.reply('sheet.read', { model: NEXT_MODEL, door: { known: false } }));
    expect([...document.querySelectorAll('[data-sheet-question]')].map((card) => card.getAttribute('data-sheet-question'))).toEqual(['q1']);
    act(() => sheetTool.open!(state, { at: 'q4', session: OLD }));
    expect(fake.invoked('sheet.read').at(-1)).toEqual({ session: OLD });
  });

  it('counts on its tab the open questions of the sheet it shows', async () => {
    registerPanelTool(sheetTool);
    await listed(summary(), summary({ session: NEXT, open: 1 }));
    const { state } = mount(undefined, 'sheet:count');
    await act(() => Promise.resolve());
    expect(usePanelHost.getState().titles['sheet:count']).toBe('1');
    act(() => sheetTool.open!(state, { at: 'q5', session: OLD }));
    expect(usePanelHost.getState().titles['sheet:count']).toBe('3');
    sheetTool.dispose(state);
  });

  // the review of M5: the sheet a line named stays shown only while this session owns it; once it is another app
  // session's (a `/clear` rebind or a split), the panel and its tab fall back to the session's own
  it('falls back to the session’s own sheet once the one it was opened at is no longer this session’s', async () => {
    registerPanelTool(sheetTool);
    await listed(summary(), summary({ session: NEXT, open: 1 }));
    const { state } = mount({ at: 'q5', session: OLD }, 'sheet:owned');
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(usePanelHost.getState().titles['sheet:owned']).toBe('3');
    act(() => fake.event('sheet.changed', { session: OLD, summary: summary({ seq: 2, appSessionId: 'app-elsewhere' as AppSessionId }) })); // a split: the old record is another session's
    expect(fake.invoked('sheet.read').at(-1), 'the panel reads the session’s own').toEqual({ session: NEXT });
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } })); // the change's read of the old record, asked before
    await act(() => fake.reply('sheet.read', { model: NEXT_MODEL, door: { known: false } }));
    expect([...document.querySelectorAll('[data-sheet-question]')].map((card) => card.getAttribute('data-sheet-question'))).toEqual(['q1']);
    expect(usePanelHost.getState().titles['sheet:owned'], 'and its tab counts it').toBe('1');
    sheetTool.dispose(state);
  });

  // A9 joined, at the renderer (the review of M5): the session's two attention items, one per record, reached the way
  // every opener reaches one (`showWaiting`, through the app's `openSheet`), each open the panel at its own sheet and
  // question; after a split hands the old record to another app session, its item no longer opens it here.
  it('opens each of a continued session’s two records from its own attention item, and the old one no longer once it is another session’s', async () => {
    registerPanelTool(sheetTool);
    const offActions = registerTranscriptActions({ openSheet });
    const add = vi.spyOn(panelHost, 'addTool');
    try {
      await listed(summary(), summary({ session: NEXT, open: 1 }));
      const item = (session: string, question: string): AttentionItem => ({
        id: at(`sheet:${session}:${question}` as AttentionId), appSessionId: SHOWN, sessionId: session as AttentionItem['sessionId'], kind: 'async_input',
        request: { requestId: question as AttentionItem['request']['requestId'], toolUseId: null, taskId: null, agentId: null },
        summary: `Sentence of ${question}?`, createdAt: CLASH.askedAt, state: 'pending', stateChangedAt: CLASH.askedAt, expiresAt: null,
      });
      const before = item(OLD, 'q5');
      const after = item(NEXT, 'q1');
      act(() => useAttention.getState().applySnapshot([before, after], TEST_MACHINE));
      const shownAt = async (attentionId: AttentionId, model: SheetModel) => {
        act(() => showWaiting(SHOWN, attentionId));
        const params = add.mock.calls.at(-1)?.[1].params as SheetToolParams;
        const { state, view } = mount(params, `sheet:${attentionId}`);
        const read = fake.invoked('sheet.read').at(-1);
        await act(() => fake.reply('sheet.read', { model, door: { known: false } }));
        const focused = document.activeElement?.getAttribute('data-sheet-question') ?? null;
        view.unmount();
        sheetTool.dispose(state);
        return { params, read, focused };
      };
      expect(await shownAt(before.id, MODEL), 'the old record’s item').toEqual({ params: { at: 'q5', session: OLD }, read: { session: OLD }, focused: 'q5' });
      expect(await shownAt(after.id, NEXT_MODEL), 'the successor’s').toEqual({ params: { at: 'q1', session: NEXT }, read: { session: NEXT }, focused: 'q1' });
      act(() => fake.event('sheet.changed', { session: OLD, summary: summary({ seq: 2, appSessionId: 'app-elsewhere' as AppSessionId }) }));
      expect((await shownAt(before.id, NEXT_MODEL)).read, 'once the old record is another session’s: this session’s own').toEqual({ session: NEXT });
    } finally {
      add.mockRestore();
      offActions();
    }
  });

  it('hands the panel the sheet a line’s item names', () => {
    registerPanelTool(sheetTool);
    const add = vi.spyOn(panelHost, 'addTool');
    act(() => openSheet(SHOWN, 'q5', OLD));
    act(() => openSheet(SHOWN, null));
    expect(add.mock.calls.map((call) => call[1].params)).toEqual([{ at: 'q5', session: OLD }, {}]);
    add.mockRestore();
  });
});

// The question sheet's C8 (N23), on the projected pin: after a fallback the session holds the record that fell back
// beside its successor's own, and the reader's entries name no call, so no line of the successor's reaches the other
// record. The side sheet lists each other record of the session by its storage session, as the overview counts it, and
// the entry shows it: for the pin's real two records, and for a record holding a withdrawal alone beside Y's own.
describe('the side sheet after a fallback (C8)', () => {
  const FELL = pinModel('fallback-asked', 'after')!; // the record that fell back, as the reader projects the pin
  const X = FELL.session;
  const Y = FELL.fallback!.successor;
  const OWN = sheetOf([{ ...CLASH, id: 'q1', handle: 'q1' }], { session: Y }); // the successor's own, a question on it
  const facts = { appSessionId: SHOWN, title: null, live: true };
  beforeEach(() => useSessions.setState({ records: new Map([[SHOWN, record(SHOWN, { engineSessionId: Y as never, continuedFrom: [X as never] })]]) }));
  afterEach(() => useSessions.setState({ records: new Map() }));
  const entries = () => [...document.querySelectorAll('[data-sheet-other]')].map((entry) => [entry.getAttribute('data-sheet-other'), entry.textContent]);

  const cases: [string, SheetModel][] = [['the pin’s two records', FELL], ['a withdrawal alone', { ...FELL, pending: [] }]];
  for (const [name, fell] of cases) {
    it(`shows the successor’s own sheet with an entry for the other record, which shows it, and one back: ${name}`, async () => {
      await listed(summaryOf(fell, facts), summaryOf(OWN, facts));
      mount();
      expect(fake.invoked('sheet.read').at(-1)).toEqual({ session: Y });
      await act(() => fake.reply('sheet.read', { model: OWN, door: { known: false } }));
      expect([...document.querySelectorAll('[data-sheet-question]')].map((card) => card.getAttribute('data-sheet-question'))).toEqual(['q1']);
      expect(entries()).toEqual([[X, `${SHEET_WORDS.overview.untitled(X)}${fell.pending.length > 0 ? '3 not delivered · ' : ''}conversation moved`]]);
      expect(screen.getByRole('navigation', { name: 'Other sheets of this conversation' }).querySelector(`[data-sheet-other="${X}"]`), 'the entries’ heading').not.toBeNull();
      fireEvent.click(document.querySelector(`[data-sheet-other="${X}"]`)!);
      expect(fake.invoked('sheet.read').at(-1)).toEqual({ session: X });
      await act(() => fake.reply('sheet.read', { model: fell, door: { known: false } }));
      expect(document.querySelector('[data-sheet-withdrawn="q1"]')?.textContent).toContain(SHEET_WORDS.moved.withdrawn);
      expect([...document.querySelectorAll('[data-sheet-outcome]')].map((card) => [card.getAttribute('data-sheet-outcome'), card.getAttribute('data-sheet-moved')])).toEqual(
        fell.pending.length > 0 ? [['q3', 'not-delivered'], ['q4', 'not-delivered-sent'], ['q5', 'not-delivered']] : [],
      );
      expect(entries().map(([session]) => session), 'and an entry back to the successor’s').toEqual([Y]);
    });
  }

  it('lists no entry for a session with one record', async () => {
    await listed(summaryOf(OWN, facts));
    mount();
    await act(() => fake.reply('sheet.read', { model: OWN, door: { known: false } }));
    expect(entries()).toEqual([]);
  });

  // The question sheet's C9 (E11), from the branch review of its landing 2: a running preview lives while the side sheet
  // is in view, and for the record it was drawn on. Each record asks its q1 with the same option and the same mockup,
  // and another view (the transcript's row) holds each record read, so the body keeps its model while unseen and a
  // switch between the two draws the other at once.
  describe('with a running preview on a record', () => {
    const MOCKUP: SheetModel['open'][number] = {
      ...CLASH, id: 'q1', handle: 'q1',
      options: [{ label: 'Sidebar', recommended: true, preview: '<p id="mock">Direction A</p><script>document.title = "ran";</script>', previewFormat: 'html' }, { label: 'Tabs' }],
    };
    const THEIRS = sheetOf([MOCKUP], { session: X });
    const MINE = sheetOf([MOCKUP], { session: Y });
    const frameAt = (token: string) => ({ token, url: `maws-artifact://${token}/frame.html` });
    const frame = () => document.querySelector('[data-sheet-preview] iframe');
    const settings = (window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation;
    let navigates = false;
    let held: (() => void)[] = [];
    beforeEach(() => {
      navigates = settings.disableChildFrameNavigation;
      settings.disableChildFrameNavigation = true; // a frame's address is taken, never loaded
      vi.stubGlobal('IntersectionObserver', undefined); // a place is near the view at once
      window.maws = preloadOf(fake); // the side sheet's host speaks through the app's client (`ipc`)
    });
    afterEach(() => {
      held.forEach((off) => off());
      held = [];
      settings.disableChildFrameNavigation = navigates;
      vi.unstubAllGlobals();
    });
    async function readElsewhere(...models: SheetModel[]) {
      held = models.map((model) => watchSheet(model.session));
      for (const model of models) await act(() => fake.reply('sheet.read', { model, door: { known: false } }));
    }

    it('unmounts the preview while the tab is out of view, the record still read, and mints it anew back in view', async () => {
      await listed(summaryOf(MINE, facts));
      await readElsewhere(MINE);
      const { state, view } = mount();
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(1));
      await act(() => fake.reply('layout.sealedFrame', frameAt('a1'.repeat(16))));
      expect(frame()?.getAttribute('src')).toBe(frameAt('a1'.repeat(16)).url);

      const Body = sheetTool.render;
      view.rerender(<Body state={state} ctx={ctx({ visible: false })} />); // a destination page over the side column
      expect(document.querySelector('[data-sheet-question="q1"]'), 'the sheet stays mounted unseen').not.toBeNull();
      await waitFor(() => expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: 'a1'.repeat(16) }]));
      expect(frame()).toBeNull();
      expect(fake.invoked('layout.sealedFrame')).toHaveLength(1);

      view.rerender(<Body state={state} ctx={ctx()} />); // and the sheet again
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(2));
      await act(() => fake.reply('layout.sealedFrame', frameAt('a2'.repeat(16))));
      expect(frame()?.getAttribute('src')).toBe(frameAt('a2'.repeat(16)).url);
    });

    // the re-review: the tab's `visible` is the panel's (collapsed, a page over it); a minimized window hides the document
    it('unmounts the preview while the document is hidden, the tab still the shown one, and mints it anew when the window shows again', async () => {
      const setHidden = (hidden: boolean) => {
        if (hidden) Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        else delete (document as { hidden?: unknown }).hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      };
      try {
        await listed(summaryOf(MINE, facts));
        await readElsewhere(MINE);
        mount();
        await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(1));
        await act(() => fake.reply('layout.sealedFrame', frameAt('c1'.repeat(16))));
        expect(frame()).not.toBeNull();

        act(() => setHidden(true)); // the window minimized
        expect(document.querySelector('[data-sheet-question="q1"]'), 'the sheet stays mounted unseen').not.toBeNull();
        await waitFor(() => expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: 'c1'.repeat(16) }]));
        expect(frame()).toBeNull();
        expect(fake.invoked('layout.sealedFrame')).toHaveLength(1);

        act(() => setHidden(false));
        await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(2));
      } finally {
        delete (document as { hidden?: unknown }).hidden;
      }
    });

    // MAWS issue 1123: the sheet in place (the Overview's card, the channel's) stops its preview as the side sheet does
    it('unmounts an in-place card’s preview while a host covers it, and mints it anew when it is shown again', async () => {
      await listed(summaryOf(MINE, facts));
      await readElsewhere(MINE);
      const inPlace = (shown: boolean) => (
        <ShownProvider shown={shown}>
          <SheetInPlace appSessionId={SHOWN} />
        </ShownProvider>
      );
      const view = render(inPlace(true));
      await waitFor(() => expect(document.querySelector('[data-sheet-in-place] [data-sheet-question="q1"]')).not.toBeNull());
      fireEvent.click(document.querySelector('[data-sheet-question="q1"] button[aria-expanded="false"]')!); // the compact card unfolded
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(1));
      await act(() => fake.reply('layout.sealedFrame', frameAt('d1'.repeat(16))));
      expect(frame()?.getAttribute('src')).toBe(frameAt('d1'.repeat(16)).url);

      view.rerender(inPlace(false)); // a page over the channel's tab
      expect(document.querySelector('[data-sheet-question="q1"]'), 'the card stays mounted unseen').not.toBeNull();
      await waitFor(() => expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: 'd1'.repeat(16) }]));
      expect(frame()).toBeNull();

      view.rerender(inPlace(true));
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(2));
    });

    it('runs each record’s preview for that record: a switch straight between two read records mints the other’s, and spends the ask', async () => {
      await listed(summaryOf(THEIRS, facts), summaryOf(MINE, facts));
      await readElsewhere(MINE, THEIRS);
      mount({ at: 'q1' });
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(1));
      await act(() => fake.reply('layout.sealedFrame', frameAt('b1'.repeat(16))));
      expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q1');

      fireEvent.click(document.querySelector(`[data-sheet-other="${X}"]`)!);
      expect(entries().map(([session]) => session), 'the other record, drawn at once').toEqual([Y]);
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(2));
      expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: 'b1'.repeat(16) }]);
      expect(document.activeElement?.getAttribute('data-sheet-question') ?? null, 'the ask was used on the first record').toBeNull();
      await act(() => fake.reply('layout.sealedFrame', frameAt('b2'.repeat(16))));

      fireEvent.click(document.querySelector(`[data-sheet-other="${Y}"]`)!);
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(3));
      expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: 'b1'.repeat(16) }, { token: 'b2'.repeat(16) }]);
      expect(fake.invoked('sheet.read'), 'no read between: each record was read once').toHaveLength(2);
    });
  });
});

describe('the side sheet', () => {
  it('draws the session’s sheet, watched while it shows, with the keyboard on the question it was opened at', async () => {
    await listed(summary());
    mount({ at: 'q5' });
    expect(fake.invoked('sheet.read')).toEqual([{ session: SESSION }]);
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect([...document.querySelectorAll('[data-sheet-question]')].map((card) => card.getAttribute('data-sheet-question'))).toEqual(['q4', 'q5', 'q7']);
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5');
  });

  it('moves the keyboard to the question a later open names', async () => {
    await listed(summary());
    const { state } = mount({ at: 'q4' });
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q4');
    act(() => sheetTool.open!(state, { at: 'q7' }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q7');
  });

  // M4's review: the body mounts again whenever its tab is shown again; an ask already used moves nothing then, and an
  // ask made while the card was not listed waits for it
  it('uses an ask once for the tab’s lifetime: shown again, it moves nothing; one whose card is not listed yet waits for it', async () => {
    await listed(summary());
    const { state, view } = mount({ at: 'q5' });
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5');
    view.unmount(); // another tab of the group is shown
    const elsewhere = document.body.appendChild(document.createElement('button'));
    elsewhere.focus();
    const Body = sheetTool.render;
    const again = render(<Body state={state} ctx={ctx()} />); // and the sheet's tab again
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } })); // watched again, read again
    expect(document.querySelector('[data-sheet-question="q5"]')).not.toBeNull();
    expect(document.activeElement, 'the keyboard stays where the person left it').toBe(elsewhere);

    act(() => sheetTool.open!(state, { at: 'q9' })); // a question the model does not list yet
    expect(document.activeElement).toBe(elsewhere);
    const added = sheetOf([...MODEL.open, { ...CLASH, id: 'q9', handle: 'q9', header: 'Berth' }], { seq: 2 });
    act(() => fake.event('sheet.changed', { session: SESSION, summary: summary({ seq: 2, open: 4 }) }));
    await act(() => fake.reply('sheet.read', { model: added, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q9');
    again.unmount();
    elsewhere.focus();
    render(<Body state={state} ctx={ctx()} />);
    await act(() => fake.reply('sheet.read', { model: added, door: { known: false } }));
    expect(document.querySelector('[data-sheet-question="q9"]')).not.toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  // session tabs (2026-12-22, Binding 1): in view in either place
  it.each(['side', 'main'] as const)('takes an ask again when the host draws the body again while the tab stays in view (%s)', async (place) => {
    registerPanelTool(sheetTool);
    await listed(summary());
    act(() => openSheet(SHOWN, 'q5'));
    const tab = surfaceTabs(useLayout.getState(), SHOWN).find((ref) => ref.toolId === SHEET_TOOL_ID)!;
    if (place === 'main') act(() => void useLayout.getState().moveTo(tab.id, { place }));
    const state = sheetTool.createState({ appSessionId: SHOWN, session: record(SHOWN), instanceId: tab.id, params: { at: 'q5' } });
    const Body = sheetTool.render;
    const at = ctx({ editorHost: { surface: 'panel', tabId: tab.id } });
    const first = render(<Body state={state} ctx={at} />);
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5');
    first.unmount(); // the host draws the tab's body again, the tab still in view
    render(<Body state={state} ctx={at} />);
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5');
  });

  // M4's re-review: the side column follows the session in front; A's sheet goes when B is shown, while A's groups stay
  // saved, and comes back with A: the ask was used, so the keyboard stays where the person left it
  it('uses an ask when another session is shown: A at q5, then B, then A again moves nothing', async () => {
    registerPanelTool(sheetTool);
    await listed(summary());
    act(() => openSheet(SHOWN, 'q5'));
    const tab = surfaceTabs(useLayout.getState(), SHOWN).find((ref) => ref.toolId === SHEET_TOOL_ID)!;
    const state = sheetTool.createState({ appSessionId: SHOWN, session: record(SHOWN), instanceId: tab.id, params: { at: 'q5' } });
    const Body = sheetTool.render;
    const at = ctx({ editorHost: { surface: 'panel', tabId: tab.id } });
    const first = render(<Body state={state} ctx={at} />);
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5');
    act(() => useLayout.setState({ ...showing(mainShowing(SHOWN, B)) })); // session B in front: the column shows B's
    first.unmount();
    const elsewhere = document.body.appendChild(document.createElement('button'));
    elsewhere.focus();
    act(() => useLayout.setState({ ...showing(mainShowing(B, SHOWN)) })); // and A again
    render(<Body state={state} ctx={at} />);
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.querySelector('[data-sheet-question="q5"]')).not.toBeNull();
    expect(document.activeElement, 'the keyboard stays where the person left it').toBe(elsewhere);
    elsewhere.remove();
  });

  // The branch review of pull request 890 (R3): a destination page over the column, or a collapsed panel, hides the tab without
  // unmounting its body; an ask that landed is used then, and one whose card has not appeared waits for it
  it('uses a landed ask when the tab is hidden without unmounting; one whose card is not listed yet stays pending', async () => {
    await listed(summary());
    const state = sheetTool.createState({ appSessionId: SHOWN, session: record(SHOWN), instanceId: 'sheet:test', params: { at: 'q5' } });
    const Body = sheetTool.render;
    const view = render(<Body state={state} ctx={ctx()} />);
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q5');
    view.rerender(<Body state={state} ctx={ctx({ visible: false })} />); // the last watcher gone: the model is dropped
    const elsewhere = document.body.appendChild(document.createElement('button'));
    elsewhere.focus();
    view.rerender(<Body state={state} ctx={ctx({ visible: true })} />);
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.querySelector('[data-sheet-question="q5"]')).not.toBeNull();
    expect(document.activeElement, 'the keyboard stays where the person left it').toBe(elsewhere);

    act(() => sheetTool.open!(state, { at: 'q9' })); // a question the model does not list yet
    view.rerender(<Body state={state} ctx={ctx({ visible: false })} />);
    view.rerender(<Body state={state} ctx={ctx({ visible: true })} />);
    const added = sheetOf([...MODEL.open, { ...CLASH, id: 'q9', handle: 'q9', header: 'Berth' }], { seq: 2 });
    await act(() => fake.reply('sheet.read', { model: added, door: { known: false } }));
    expect(document.activeElement?.getAttribute('data-sheet-question'), 'the pending ask lands once its card is listed').toBe('q9');
    elsewhere.remove();
  });

  it('keeps an ask made while the column is not on screen until it is, then puts the keyboard on its card', async () => {
    await listed(summary());
    const state = sheetTool.createState({ appSessionId: SHOWN, session: record(SHOWN), instanceId: 'sheet:test', params: { at: 'q7' } });
    const Body = sheetTool.render;
    const view = render(<Body state={state} ctx={ctx({ visible: false })} />);
    act(() => watchSheet(SESSION)); // another view of the session reads it meanwhile
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(document.querySelector('[data-sheet-question="q7"]')).not.toBeNull();
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBeNull();
    view.rerender(<Body state={state} ctx={ctx({ visible: true })} />);
    expect(document.activeElement?.getAttribute('data-sheet-question')).toBe('q7');
  });

  it('keeps a draft in the window’s memory, which another mount of the session shows', async () => {
    await listed(summary());
    act(() => updateSheetMemory(SESSION, (current) => ({ ...current, drafts: new Map([['q5', { revision: 1, picks: [], text: 'Put the deck limits last.', images: [] }]]) })));
    mount();
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    expect(screen.getByDisplayValue('Put the deck limits last.')).toBeTruthy();
  });

  it('is the empty sheet with no record of the session, and says so for a record this build cannot read', async () => {
    await listed();
    const first = mount();
    expect(screen.getByText('No open questions')).toBeTruthy();
    expect(fake.invoked('sheet.read')).toEqual([]);
    first.view.unmount();
    act(() => fake.event('sheet.changed', { session: SESSION, summary: summary({ unreadable: true, open: 0 }) }));
    mount();
    expect(screen.getByText('This sheet was written by a newer sminos.')).toBeTruthy();
  });

  // The right sidebar's design (Binding 8): "No open questions" is said only of a sheet this window could have heard of
  it('says why another machine’s session has no sheet here: the machine is away, sends none, or has not answered', () => {
    const elsewhere = addressOf(OTHER_MACHINE, 'app-elsewhere') as AppSessionId;
    const standing = () => document.querySelector('[data-standing]')?.getAttribute('data-standing');
    const shownWith = (state: MachineState) => {
      useMachines.getState().applyRoster([state]);
      const { view } = mount(undefined, `sheet:${state.state}${state.capabilities?.length}`, elsewhere);
      const kind = standing();
      expect(screen.queryByText('No open questions')).toBeNull();
      view.unmount();
      return kind;
    };
    expect(shownWith({ ...studio([]), state: 'down' })).toBe('away');
    expect(shownWith(studio(['rl2.feeds']))).toBe('not-offered');
    expect(shownWith(studio(['rl2.sheet']))).toBe('reading');
  });

  it('replaces Send with the reason when the door is known not to run', async () => {
    await listed(summary());
    mount();
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: true, available: false, reason: 'No sminos with the sheet’s verbs.' } }));
    expect(screen.getByText('Answers cannot be sent from here: sminos was not found on this Mac.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  });

  it('titles its tab with the count of open questions, none at zero, while the tab lives', async () => {
    await listed(summary());
    const { state } = mount(undefined, 'sheet:count');
    await act(() => Promise.resolve());
    expect(usePanelHost.getState().titles['sheet:count']).toBe('3');
    act(() => fake.event('sheet.changed', { session: SESSION, summary: summary({ open: 2, queued: 1 }) }));
    expect(usePanelHost.getState().titles['sheet:count']).toBe('2');
    act(() => fake.event('sheet.changed', { session: SESSION, summary: summary({ open: 0, queued: 3 }) }));
    expect(usePanelHost.getState().titles['sheet:count']).toBeNull();
    sheetTool.dispose(state);
    act(() => fake.event('sheet.changed', { session: SESSION, summary: summary({ open: 1 }) }));
    expect(usePanelHost.getState().titles['sheet:count']).toBeNull();
  });
});

describe('the app’s host', () => {
  it('sends a Send’s lines to sheet.put and answers the door’s result; a call the wire refused is a failed Send', async () => {
    const host = appSheetHost(SHOWN, fake.client);
    const lines = [{ v: 1 as const, key: host.newKey(), kind: 'dismiss' as const, id: 'q4', by: 'maws' as const }];
    expect(lines[0]!.key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    const sent = host.send(SESSION, lines);
    expect(fake.invoked('sheet.put')).toEqual([{ session: SESSION, lines }]);
    await fake.reply('sheet.put', { ok: true, results: [{ key: lines[0]!.key, state: 'queued' }] });
    expect(await sent).toEqual({ ok: true, results: [{ key: lines[0]!.key, state: 'queued' }] });
    const refused = host.send(SESSION, lines);
    await fake.fail('sheet.put', 'the machine is restarting', 'host_unavailable');
    expect(await refused).toEqual({ ok: false, why: 'failed', message: 'the machine is restarting' });
  });

  it('reads a body through sheet.body, and a body the wire could not bring as gone', async () => {
    const host = appSheetHost(SHOWN, fake.client);
    const read = host.body(SESSION, { ref: 'a'.repeat(64) });
    await fake.reply('sheet.body', { kind: 'text', text: 'line one' });
    expect(await read).toEqual({ kind: 'text', text: 'line one' });
    const lost = host.body(SESSION, { ref: 'a'.repeat(64) });
    await fake.fail('sheet.body');
    expect(await lost).toEqual({ kind: 'gone' });
  });

  // MAWS issue 1073: a path link naming no reference opens as the transcript's path link does, for the session the sheet is of
  it('opens a path link through the transcript’s open, for the sheet’s session, its line and placement as handed, a subagent’s named', () => {
    const openFile = vi.fn();
    const offActions = registerTranscriptActions({ openFile });
    try {
      const host = appSheetHost(SHOWN, fake.client);
      host.openPath!('docs/notes.md', 42, { main: false });
      host.openPath!('/abs/x.md', undefined, { main: true, agent: 'a1b2c3', conversation: SESSION });
      expect(openFile.mock.calls).toEqual([
        ['docs/notes.md', 42, SHOWN, { main: false }],
        ['/abs/x.md', undefined, SHOWN, { main: true, agent: 'a1b2c3', conversation: SESSION }],
      ]);
    } finally {
      offActions();
    }
  });

  it('says whether the window holds the sheet’s session, from its records, so a relative path link is refused while it does not', async () => {
    await listed(summary());
    const { result } = renderHook(() => useSessionSheet(SHOWN));
    await act(() => fake.reply('sheet.read', { model: MODEL, door: { known: false } }));
    const held = () => (result.current.shown === 'sheet' ? result.current.host.sessionHeld : 'not drawn');
    expect(held()).toBe(true); // the panel's stores hold the shown session's record
    const records = useSessions.getState().records;
    act(() => useSessions.setState({ records: new Map([...records].filter(([id]) => id !== SHOWN)) }));
    expect(held()).toBe(false);
    act(() => useSessions.setState({ records }));
    expect(held()).toBe(true);
  });
});


// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md §Q5, Z13, Z15, Z17): the
// side sheet of a session on another machine, read from that machine's view, sent through its host.
describe('the side sheet of a session on another machine', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'app-elsewhere') as AppSessionId;
  const ENGINE = '5eed0000-0000-4000-8000-0000000000d4';
  const TERMINAL = '5eed0000-0000-4000-8000-0000000000e5';
  const AT = '2026-11-30T09:00:00.000Z';
  const remoteSummary = (extra: Partial<SheetSummary> = {}): SheetSummary => ({
    session: ENGINE, appSessionId: REMOTE, title: null, live: null, seq: 1, open: 2, queued: 0, pending: 0, hidden: 0, oldestAskedAt: AT, unreadable: false, ...extra,
  });
  const stub: SheetViewItem = { part: 'stub', of: 'open', id: 'q4', revision: 1, handle: 'q4', header: 'Imported', asker: 'main', askedAt: AT, callId: 'toolu_remote', multiSelect: false };
  const page = (session: string, items: SheetViewItem[], over: Partial<SheetViewPage> = {}): SheetViewPage => ({ v: 1, session, exists: true, seq: 1, cut: '0'.repeat(31) + '1', page: 0, pages: 1, items, door: NEUTRAL_DOOR, ...over });
  const openItem = (question: SheetModel['open'][number]): SheetViewItem => ({ part: 'open', question });
  const draft = (picks: string[]) => ({ revision: 1, picks, text: '', images: [] });
  const cards = () => [...document.querySelectorAll('[data-sheet-question]')].map((card) => card.getAttribute('data-sheet-question'));

  async function serving(...summaries: SheetSummary[]) {
    await listed();
    useMachines.getState().applyRoster([studio(['rl2.sheet'])]);
    act(() => listSheets(OTHER_MACHINE));
    await act(() => fake.reply('sheet.list', { sessions: summaries, door: NEUTRAL_DOOR }));
  }

  it('reads the view at the machine and draws a stub as too large, which Send leaves out though a draft stands on it', async () => {
    await serving(remoteSummary());
    act(() => updateSheetMemory(addressOf(OTHER_MACHINE, ENGINE), (current) => ({ ...current, drafts: new Map([['q4', draft(['Yes'])], ['q5', draft([NOTICES.options[0]!.label])]]) })));
    window.maws = preloadOf(fake); // the side sheet's host speaks through the app's client (`ipc`)
    mount(undefined, 'sheet:remote', REMOTE);
    expect(fake.invoked('sheet.view')).toEqual([{ session: ENGINE, page: 0 }]);
    expect(fake.machines('sheet.view')).toEqual([OTHER_MACHINE]);
    expect(fake.invoked('sheet.read')).toEqual([]);
    await act(() => fake.reply('sheet.view', page(ENGINE, [stub, openItem(NOTICES)])));
    expect(cards()).toEqual(['q4', 'q5']);
    expect(screen.getByText('Too large to show on this device.')).toBeTruthy();
    const send = screen.getByRole('button', { name: 'Send 1 answer' });
    fireEvent.click(send);
    await waitFor(() => expect(fake.machines('sheet.put')).toEqual([OTHER_MACHINE]));
    expect((fake.invoked('sheet.put')[0] as { lines: { id: string }[] }).lines.map((line) => line.id)).toEqual(['q5']);
  });

  it('names the machine where its door is known not to run, and reads unreadable from its summary', async () => {
    await serving(remoteSummary());
    const first = mount(undefined, 'sheet:remote', REMOTE);
    await act(() => fake.reply('sheet.view', page(ENGINE, [openItem(NOTICES)], { door: { known: true, available: false, reason: 'No sminos is installed.' } })));
    expect(screen.getByText('Answers cannot be sent from here: sminos was not found on Studio.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    first.view.unmount();
    act(() => fake.event('sheet.changed', { session: ENGINE, summary: remoteSummary({ unreadable: true, open: 0 }) }, OTHER_MACHINE));
    mount(undefined, 'sheet:remote', REMOTE);
    expect(screen.getByText('This sheet was written by a newer sminos.')).toBeTruthy();
  });

  it('finds a terminal session’s sheet by its row with no summary, and a MAWS-run session’s by its record’s engine session', async () => {
    await serving();
    const terminal = addressOf(OTHER_MACHINE, TERMINAL) as AppSessionId;
    useSessions.setState({ listed: new Map([[terminal, { lane: 'A' } as never]]) });
    const first = mount(undefined, 'sheet:terminal', terminal);
    expect(fake.invoked('sheet.view')).toEqual([{ session: TERMINAL, page: 0 }]);
    await act(() => fake.reply('sheet.view', page(TERMINAL, [openItem(CLASH)])));
    expect(cards()).toEqual(['q4']);
    first.view.unmount();
    useSessions.setState({ records: new Map([[REMOTE, record(REMOTE, { engineSessionId: ENGINE as never })]]) });
    mount(undefined, 'sheet:run', REMOTE);
    expect(fake.invoked('sheet.view')).toEqual([{ session: TERMINAL, page: 0 }, { session: ENGINE, page: 0 }]);
  });

  // §Q4's table, row by row, with the sheet mounted and a draft typed
  it('keeps the sheet drawn while the link is down, reads it again with the draft when the machine serves again, and draws no sheet while it does not', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await serving(remoteSummary());
    act(() => updateSheetMemory(addressOf(OTHER_MACHINE, ENGINE), (current) => ({ ...current, drafts: new Map([['q5', { revision: 1, picks: [], text: 'Print them last.', images: [] }]]) })));
    mount(undefined, 'sheet:remote', REMOTE);
    await act(() => fake.reply('sheet.view', page(ENGINE, [openItem(NOTICES)])));
    expect(screen.getByDisplayValue('Print them last.')).toBeTruthy();
    // the link down: a read fails for want of an answer, and what is shown stands
    act(() => fake.event('sheet.changed', { session: ENGINE, summary: remoteSummary({ seq: 2 }) }, OTHER_MACHINE));
    await act(() => fake.fail('sheet.view', 'sheet.view: machine Studio is not reachable', 'host_unavailable'));
    expect(cards()).toEqual(['q5']);
    // up again, serving: listed and read again, the draft kept
    act(() => listSheets(OTHER_MACHINE));
    await act(() => fake.reply('sheet.list', { sessions: [remoteSummary({ seq: 2 })], door: NEUTRAL_DOOR }));
    await act(() => fake.reply('sheet.view', page(ENGINE, [openItem(NOTICES)], { cut: '0'.repeat(31) + '2' })));
    expect(screen.getByDisplayValue('Print them last.')).toBeTruthy();
    // up without the name, main's null for its session: no sheet, no Send, and a view answer after lands nowhere
    act(() => fake.event('sheet.changed', { session: ENGINE, summary: remoteSummary({ seq: 3 }) }, OTHER_MACHINE));
    act(() => forgetSheets(OTHER_MACHINE));
    act(() => useMachines.getState().applyRoster([studio([])]));
    act(() => fake.event('sheet.changed', { session: ENGINE, summary: null }, OTHER_MACHINE));
    expect(cards()).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    expect(document.querySelector('[data-standing="not-offered"]')?.textContent).toContain('MAWS on Studio does not send them');
    await act(() => fake.reply('sheet.view', page(ENGINE, [openItem(NOTICES)], { cut: '0'.repeat(31) + '3' })));
    expect(cards()).toEqual([]);
    // serving again: listed and read afresh
    act(() => useMachines.getState().applyRoster([studio(['rl2.sheet'])]));
    act(() => listSheets(OTHER_MACHINE));
    await act(() => fake.reply('sheet.list', { sessions: [remoteSummary({ seq: 4 })], door: NEUTRAL_DOOR }));
    await act(() => fake.reply('sheet.view', page(ENGINE, [openItem(NOTICES)], { cut: '0'.repeat(31) + '4' })));
    expect(cards()).toEqual(['q5']);
    warn.mockRestore();
  });

  // The branch review: a moved item opens the terminal row of the session that keeps X's record (Y). Its sheet is X's
  // record under X's own key, the key the machine's changes of X name, so a revision and X's removal reach what is shown.
  it('shows a terminal session the record it keeps under that record’s own key, and follows its revision and its removal', async () => {
    const X = ENGINE;
    const Y = TERMINAL;
    const terminal = addressOf(OTHER_MACHINE, Y) as AppSessionId;
    const kept = (extra: Partial<SheetSummary> = {}) => remoteSummary({ session: X, appSessionId: addressOf(OTHER_MACHINE, 'app-index') as AppSessionId, keeper: Y, ...extra });
    await serving(kept());
    useSessions.setState({ listed: new Map([[terminal, { lane: 'A' } as never]]) });
    mount({ at: 'q5', session: addressOf(OTHER_MACHINE, X) }, 'sheet:kept', terminal);
    expect(fake.invoked('sheet.view')).toEqual([{ session: X, page: 0 }]);
    await act(() => fake.reply('sheet.view', page(X, [openItem(NOTICES)])));
    expect(cards()).toEqual(['q5']);
    act(() => fake.event('sheet.changed', { session: X, summary: kept({ seq: 2 }) }, OTHER_MACHINE)); // a revision
    expect(fake.invoked('sheet.view').at(-1)).toEqual({ session: X, page: 0 });
    await act(() => fake.reply('sheet.view', page(X, [openItem(CLASH), openItem(NOTICES)], { cut: '0'.repeat(31) + '2' })));
    expect(cards()).toEqual(['q4', 'q5']);
    act(() => fake.event('sheet.changed', { session: X, summary: null }, OTHER_MACHINE)); // X's record goes
    expect(cards()).toEqual([]);
    expect(fake.invoked('sheet.view').at(-1), 'the row’s own sheet then').toEqual({ session: Y, page: 0 });
  });

  // The branch review: an earlier link opened after a fallback, nothing of the sheet remembered here, draws the questions
  // the fallback withdrew from the view itself
  it('draws the questions a fallback withdrew from the view, with nothing remembered here', async () => {
    await serving(remoteSummary({ open: 0, movedTo: TERMINAL }));
    mount(undefined, 'sheet:fell', REMOTE);
    expect(fake.invoked('sheet.view')).toEqual([{ session: ENGINE, page: 0 }]);
    await act(() => fake.reply('sheet.view', page(ENGINE, [], { withdrawn: [{ id: 'q1', revision: 1, at: AT, header: 'Auth method' }] })));
    expect(document.querySelector('[data-sheet-withdrawn="q1"]')?.textContent).toContain(SHEET_WORDS.moved.withdrawn);
    expect(document.querySelector('[data-sheet-withdrawn="q1"]')?.textContent).toContain('Auth method');
    expect(screen.queryByText(SHEET_WORDS.empty)).toBeNull();
  });

  // The branch review: after a fallback the machine publishes X's closed record and Y's live one under one app session;
  // both are kept, Y's first, an open naming Y's question shows Y's, and the entry for the other record is the machine's
  it('keeps both records of a conversation that moved on another machine, shows the one an open names, and links the other', async () => {
    const X = ENGINE;
    const Y = TERMINAL;
    useSessions.setState({ records: new Map([[REMOTE, record(REMOTE, { engineSessionId: Y as never, continuedFrom: [X as never] })]]) });
    await serving(remoteSummary({ open: 0, moved: true }), remoteSummary({ session: Y, open: 1 }));
    mount({ at: 'q5', session: addressOf(OTHER_MACHINE, Y) }, 'sheet:both', REMOTE);
    expect(fake.invoked('sheet.view').at(-1)).toEqual({ session: Y, page: 0 });
    await act(() => fake.reply('sheet.view', page(Y, [openItem(NOTICES)])));
    expect(cards()).toEqual(['q5']);
    const others = () => [...document.querySelectorAll('[data-sheet-other]')].map((entry) => entry.getAttribute('data-sheet-other'));
    expect(others()).toEqual([addressOf(OTHER_MACHINE, X)]);
    fireEvent.click(document.querySelector('[data-sheet-other]')!);
    expect(fake.invoked('sheet.view').at(-1)).toEqual({ session: X, page: 0 });
    await act(() => fake.reply('sheet.view', page(X, [], { withdrawn: [{ id: 'q1', revision: 1, at: AT }] })));
    expect(document.querySelector('[data-sheet-withdrawn="q1"]')).not.toBeNull();
    expect(others(), 'and one back').toEqual([addressOf(OTHER_MACHINE, Y)]);
  });

  // The question sheet's C9, M3 (§I4, §I6 row 19; L11): an option's HTML preview that arrived in the machine's view, as a
  // build before Track H sends it (the view carries a question whole, its marker among it), runs in this Mac's own frame:
  // the token is main's here, asked of no machine, and released here; the answer goes to the machine.
  it('runs an HTML preview from the machine’s view in this Mac’s own frame, and sends its answer to the machine', async () => {
    const TOKEN = 'ab'.repeat(16);
    const SIDEBAR = '<!doctype html>\n<html><head><title>Sidebar</title></head><body><p id="mock">Direction A</p><script>document.title = "ran";</script></body></html>\n';
    const MOCKUPS: SheetModel['open'][number] = {
      id: 'q6', handle: 'q6', revision: 1, asker: 'main', askedAt: AT, callId: 'toolu_01Mockups0006', multiSelect: false, references: [], header: 'Settings',
      question: 'Which layout should the settings page take?',
      options: [
        { label: 'Sidebar', recommended: true, preview: SIDEBAR, previewFormat: 'html' },
        { label: 'Tabs', preview: '<div id="mock-tabs">Direction B</div>', previewFormat: 'html' },
      ],
    };
    const settings = (window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation;
    const navigates = settings.disableChildFrameNavigation;
    settings.disableChildFrameNavigation = true; // a frame's address is taken, never loaded
    vi.stubGlobal('IntersectionObserver', undefined); // a place is near the view at once
    try {
      await serving(remoteSummary({ open: 1 }));
      window.maws = preloadOf(fake);
      mount(undefined, 'sheet:framed', REMOTE);
      const sent = JSON.parse(JSON.stringify(page(ENGINE, [openItem(MOCKUPS)]))) as SheetViewPage; // as the wire carries it
      expect(sheetCommands['sheet.view'].output.parse(sent)).toEqual(sent);
      await act(() => fake.reply('sheet.view', sent));
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(1));
      // through the window's client a call that names no machine is this Mac's (`ipc` names it): never the other machine
      expect(fake.machines('layout.sealedFrame')).toEqual([TEST_MACHINE]);
      expect((fake.invoked('layout.sealedFrame')[0] as { document: string }).document).toContain(SIDEBAR);
      await act(() => fake.reply('layout.sealedFrame', { token: TOKEN, url: `maws-artifact://${TOKEN}/frame.html` }));
      expect(document.querySelector('[data-sheet-preview] iframe')?.getAttribute('src')).toBe(`maws-artifact://${TOKEN}/frame.html`);
      expect(document.querySelector('#mock, [data-sheet-not-run]')).toBeNull();

      fireEvent.click(screen.getByRole('radio', { name: /^Tabs/ }));
      await waitFor(() => expect(fake.invoked('layout.sealedFrame')).toHaveLength(2));
      expect(fake.machines('layout.sealedFrame')).toEqual([TEST_MACHINE, TEST_MACHINE]);
      expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: TOKEN }]);
      expect(fake.machines('layout.releaseFrame')).toEqual([TEST_MACHINE]);

      fireEvent.click(screen.getByRole('button', { name: 'Send 1 answer' }));
      await waitFor(() => expect(fake.machines('sheet.put')).toEqual([OTHER_MACHINE]));
      expect((fake.invoked('sheet.put')[0] as { lines: { id: string; picks: string[] }[] }).lines.map((line) => [line.id, line.picks])).toEqual([['q6', ['Tabs']]]);
    } finally {
      settings.disableChildFrameNavigation = navigates;
      vi.unstubAllGlobals();
    }
  });

  it('counts the open questions of the machine’s summary on its tab', async () => {
    await serving(remoteSummary({ open: 2 }));
    mount(undefined, 'sheet:remote-count', REMOTE);
    await act(() => Promise.resolve());
    expect(usePanelHost.getState().titles['sheet:remote-count']).toBe('2');
  });

  // fix round 1: a restored terminal tab whose machine's summary arrives before its listed row
  it('counts a terminal session’s open questions once its listed row arrives after its summary', async () => {
    const terminal = addressOf(OTHER_MACHINE, TERMINAL) as AppSessionId;
    await serving({ ...remoteSummary({ open: 4 }), session: TERMINAL, appSessionId: addressOf(OTHER_MACHINE, 'app-index') as AppSessionId });
    const state = sheetTool.createState({ appSessionId: terminal, session: null, instanceId: 'sheet:restored', params: undefined as unknown as SheetToolParams });
    await act(() => Promise.resolve());
    expect(usePanelHost.getState().titles['sheet:restored'] ?? null).toBeNull();
    act(() => useSessions.setState({ listed: new Map([[terminal, { lane: 'A' } as never]]) }));
    expect(usePanelHost.getState().titles['sheet:restored']).toBe('4');
    sheetTool.dispose(state);
  });
});

// The question sheet's C9 (E6, §I4): this Mac's host frames an HTML preview at a sealed token of main's, minted for its
// document and released once
describe('the app’s host’s frames', () => {
  const TOKEN = 'cd'.repeat(16);

  it('asks main for a sealed token for each document, one a frame, answers its address, and releases the token once', async () => {
    const minted = fakeClient({ 'layout.sealedFrame': { token: TOKEN, url: `maws-artifact://${TOKEN}/frame.html` }, 'layout.releaseFrame': undefined });
    const host = appSheetHost(SHOWN, minted.client);
    const first = await host.frame!('<p>a mockup</p>');
    const second = await host.frame!('<p>a mockup</p>');
    expect(minted.invoked('layout.sealedFrame')).toEqual([{ document: '<p>a mockup</p>' }, { document: '<p>a mockup</p>' }]); // none reused
    expect(first).toMatchObject({ ok: true, url: `maws-artifact://${TOKEN}/frame.html` });
    if (!first.ok || !second.ok) throw new Error('not framed');
    first.release();
    first.release();
    expect(minted.invoked('layout.releaseFrame')).toEqual([{ token: TOKEN }]);
  });

  it('answers no address where main refused the token, or the wire did not carry the call', async () => {
    const host = appSheetHost(SHOWN, fake.client);
    const asked = host.frame!('<p>a mockup</p>');
    await fake.fail('layout.sealedFrame', 'too many file frames in this window');
    expect(await asked).toEqual({ ok: false });
    const gone = appSheetHost(SHOWN, { ...fakeClient().client, invoke: () => Promise.reject(new Error('the bridge is gone')) });
    expect(await gone.frame!('<p>a mockup</p>')).toEqual({ ok: false });
  });
});

describe('the host of a session on another machine', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'app-elsewhere') as AppSessionId;

  it('sends at the machine and answers its result as it is; an invoke that failed is a failed Send', async () => {
    const host = appSheetHost(REMOTE, fake.client);
    expect(host.by).toBe('maws');
    const lines = [{ v: 1 as const, key: host.newKey(), kind: 'dismiss' as const, id: 'q4', by: 'maws' as const }];
    const sent = host.send(SESSION, lines);
    expect(fake.invoked('sheet.put')).toEqual([{ session: SESSION, lines }]);
    expect(fake.machines('sheet.put')).toEqual([OTHER_MACHINE]);
    await fake.reply('sheet.put', { ok: false, why: 'refused', message: 'the session is not one you may answer' });
    expect(await sent).toEqual({ ok: false, why: 'refused', message: 'the session is not one you may answer' });
    const lost = host.send(SESSION, lines);
    await fake.fail('sheet.put', 'the link closed', 'host_unavailable');
    expect(await lost).toEqual({ ok: false, why: 'failed', message: 'the link closed' });
  });

  it('reads a body at the machine: too large where the machine refused it so, gone for any other failure', async () => {
    const host = appSheetHost(REMOTE, fake.client);
    const read = host.body(SESSION, { ref: 'a'.repeat(64) });
    expect(fake.machines('sheet.body')).toEqual([OTHER_MACHINE]);
    await fake.reply('sheet.body', { kind: 'text', text: 'line one' });
    expect(await read).toEqual({ kind: 'text', text: 'line one' });
    const large = host.body(SESSION, { ref: 'a'.repeat(64) });
    await fake.fail('sheet.body', 'sheet.body: too large to send to this device from Studio', 'internal', { refusal: 'too-large' });
    expect(await large).toEqual({ kind: 'too-large' });
    const refused = host.body(SESSION, { ref: 'a'.repeat(64) });
    await fake.fail('sheet.body', 'sheet.body: refused grade by machine Studio', 'internal', { refusal: 'grade' });
    expect(await refused).toEqual({ kind: 'gone' });
    const lost = host.body(SESSION, { ref: 'a'.repeat(64) });
    await fake.fail('sheet.body', 'sheet.body: machine Studio is not reachable', 'host_unavailable');
    expect(await lost).toEqual({ kind: 'gone' });
  });

  // MAWS issue 1073 (the sheet's holder's ruling): a path link opens as the transcript opens that session's links, at its machine
  it('opens a path link through the transcript’s open, for the session of the other machine', () => {
    const openFile = vi.fn();
    const offActions = registerTranscriptActions({ openFile });
    try {
      const host = appSheetHost(REMOTE, fake.client);
      host.openPath!('docs/notes.md', 7, { main: false });
      host.openPath!('/abs/x.md', undefined, { main: false, agent: 'a1b2c3', conversation: REMOTE }); // its key is an address, no conversation
      expect(openFile.mock.calls).toEqual([
        ['docs/notes.md', 7, REMOTE, { main: false }],
        ['/abs/x.md', undefined, REMOTE, { main: false, agent: 'a1b2c3' }],
      ]);
    } finally {
      offActions();
    }
  });

  // The question sheet's C9, M3 (§I4): another machine's session's preview is framed by this Mac's main, as this Mac's are
  it('frames a document at this Mac’s own token, asked of no machine, and releases it once', async () => {
    const TOKEN = 'ef'.repeat(16);
    const minted = fakeClient({ 'layout.sealedFrame': { token: TOKEN, url: `maws-artifact://${TOKEN}/frame.html` }, 'layout.releaseFrame': undefined });
    const host = appSheetHost(REMOTE, minted.client);
    const framed = await host.frame!('<p>a mockup</p>');
    expect(minted.invoked('layout.sealedFrame')).toEqual([{ document: '<p>a mockup</p>' }]);
    expect(minted.machines('layout.sealedFrame')).toEqual([undefined]);
    expect(framed).toMatchObject({ ok: true, url: `maws-artifact://${TOKEN}/frame.html` });
    if (!framed.ok) throw new Error('not framed');
    framed.release();
    framed.release();
    expect(minted.invoked('layout.releaseFrame')).toEqual([{ token: TOKEN }]);
    expect(minted.machines('layout.releaseFrame')).toEqual([undefined]);
  });

  it('offers no paste: a pasted image is not offered for another machine', () => {
    const host = appSheetHost(REMOTE, fake.client);
    expect(host.saveImage).toBeUndefined();
    expect(appSheetHost(SHOWN, fake.client).saveImage).toBeDefined(); // this Mac's host as before
  });

  // MAWS issue 1077: a reference's Open file opens its file as the path link does, at the session's machine (U6f)
  it('opens a reference’s file through the transcript’s open, for the session of the other machine, at its line or none', () => {
    const openFile = vi.fn();
    const offActions = registerTranscriptActions({ openFile });
    try {
      const host = appSheetHost(REMOTE, fake.client);
      host.openFile!('/Users/me/work/README.md', 12);
      host.openFile!('/Users/me/work/shot.png', null);
      expect(openFile.mock.calls).toEqual([
        ['/Users/me/work/README.md', 12, REMOTE],
        ['/Users/me/work/shot.png', undefined, REMOTE],
      ]);
    } finally {
      offActions();
    }
  });
});
