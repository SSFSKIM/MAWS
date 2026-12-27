import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MawsBridge, PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { registerShellActions } from '../app/shell-actions';
import { Shell } from '../app/Shell';
import { registerSlot, resetSlots } from '../app/slots';
import { runAction } from '../keymap/actions-runtime';
import { connectKeys } from '../keymap/dispatcher';
import { useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import { installResizeObserver } from '../test-support/resize';
import { fillStores, pageScenario, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { TAB_DRAG_TYPE } from '../shell/transfer';

vi.mock('../app/Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const nine = scenarioFile('nine-sessions');
const page = pageScenario(nine); // P5 O6 M2: the ids the stores and the DOM hold
const idOf = (title: string) => page.sessions.find((r) => r.title.text === title)!.appId;
const offs: (() => void)[] = [];

const main = () => document.querySelector<HTMLElement>('[data-region="main"]')!;
// The panes still own their tab state, but their strips now portal into the single chrome row.
const chrome = () => document.querySelector<HTMLElement>('[data-chrome-tabs]')!;
const strips = () => within(chrome()).getAllByRole('tablist');
const tabNames = (strip = strips()[0]) => within(strip).queryAllByRole('tab').map((t) => t.getAttribute('aria-label'));
const tab = (name: string) => within(chrome()).getByRole('tab', { name });
const selected = (strip = strips()[0]) => within(strip).getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.getAttribute('aria-label');

// A DataTransfer as a drag carries it; happy-dom's own cannot be filled from a test.
function transfer() {
  const data = new Map<string, string>();
  const types: string[] = [];
  return {
    types,
    effectAllowed: 'all',
    dropEffect: 'none',
    setData: (type: string, value: string) => {
      data.set(type, value);
      if (!types.includes(type)) types.push(type);
    },
    getData: (type: string) => data.get(type) ?? '',
    setDragImage: () => {},
  };
}

// happy-dom's DragEvent carries no pointer position, so the drop's x is set on the event itself.
function dragAt(kind: 'dragOver' | 'drop', target: HTMLElement, dataTransfer: ReturnType<typeof transfer>, clientX: number) {
  const event = createEvent[kind](target, { dataTransfer });
  Object.defineProperty(event, 'clientX', { value: clientX });
  fireEvent(target, event);
}

// Tabs laid 100 px apart from x = 0, so a drop position is a pointer x.
function layOut(strip: HTMLElement) {
  within(strip)
    .getAllByRole('tab')
    .forEach((t, i) => {
      t.getBoundingClientRect = () => ({ left: i * 100, right: i * 100 + 100, width: 100, top: 0, bottom: 30, height: 30, x: i * 100, y: 0, toJSON: () => ({}) });
    });
}

// Three tabs in one row: Charter's own chat, and two more conversations in its space, the last in front.
function openThree() {
  act(() => {
    useLayout.getState().openSession(idOf('Charter + research'));
    useLayout.getState().openSession(idOf('Fix sidebar drag'), { here: true });
    useLayout.getState().openSession(idOf('Quota reset recovery'), { here: true });
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  resetShellStores();
  fillStores(nine);
  offs.push(registerShellActions(fakeBridge()));
  window.maws = fakeClient({ 'attention.request': { event: null } }).client as unknown as PreloadBridge;
});
async function cleanupShell() {
  cleanup();
  // Repeated hover events can overwrite Radix's timer handle; unmount cancels only the latest.
  // Exhaust the remaining callbacks while happy-dom's window still exists, rather than discarding them.
  await act(async () => { await vi.runAllTimersAsync(); });
}
afterEach(async () => {
  try {
    await cleanupShell();
  } finally {
    vi.useRealTimers();
    delete (window as { maws?: PreloadBridge }).maws;
    resetSlots();
    offs.splice(0).forEach((off) => off());
  }
});

describe('the tab strip reorders and closes', () => {
  // Session tabs, Binding 3: a session's own chat never closes; ⌘W on it goes back to the session shown before, and with none
  // to the home space, whose empty pane ⌘W has nothing to close in.
  it('⌘W on a session’s own chat goes back to the session shown before, then to an empty pane saying "No open tabs", and then does nothing', async () => {
    render(<Shell />);
    act(() => useLayout.getState().openSession(idOf('Charter + research')));
    act(() => useLayout.getState().openSession(idOf('Fix sidebar drag')));
    await act(async () => runAction('tab.close'));
    expect(tabNames()).toEqual(['Charter + research']);
    act(() => useLayout.setState({ recent: [idOf('Charter + research')] })); // no session shown before it
    await act(async () => runAction('tab.close'));
    expect(tabNames()).toEqual([]);
    expect(within(within(main()).getByRole('tabpanel', { name: 'No open tabs' })).getByRole('button', { name: 'New chat' })).toBeTruthy();
    const before = useLayout.getState().main;
    await act(async () => runAction('tab.close'));
    expect(useLayout.getState().main).toBe(before);
  });

  it('the close control and a middle-click close a tab; the session’s own chat has no close control', async () => {
    const user = userEvent.setup();
    render(<Shell />);
    openThree();
    await user.click(within(tab('Fix sidebar drag')).getByRole('button', { name: 'Close Fix sidebar drag' }));
    expect(tabNames()).not.toContain('Fix sidebar drag');
    await act(async () => void fireEvent(tab('Quota reset recovery'), new MouseEvent('auxclick', { bubbles: true, button: 1 })));
    expect(tabNames()).toEqual(['Charter + research']);
    expect(within(tab('Charter + research')).queryByRole('button', { hidden: true })).toBeNull();
  });

  it('ArrowLeft and ArrowRight move focus along the strip, Enter activates, Delete closes', async () => {
    const user = userEvent.setup();
    render(<Shell />);
    openThree();
    tab('Quota reset recovery').focus();
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(tab('Fix sidebar drag'));
    expect(selected()).toBe('Quota reset recovery');
    await user.keyboard('{Enter}');
    expect(selected()).toBe('Fix sidebar drag');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(document.activeElement).toBe(tab('Charter + research')); // wraps
    await user.keyboard('{ArrowLeft}{Delete}');
    expect(tabNames()).toEqual(['Charter + research', 'Fix sidebar drag']);
  });

  // P3-F (tracker rows 200 and 264): a close puts focus back in its pane a frame later, once React has replaced the tab;
  // a surface that took focus within that frame (a page, opened at once) keeps it, and a close nobody followed
  // still lands focus on the pane's selected tab.
  it('a closed tab’s focus, restored a frame later, stays with a page opened before the frame came', async () => {
    const frames: FrameRequestCallback[] = [];
    const spy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame));
    offs.push(() => spy.mockRestore());
    render(<Shell />);
    openThree();
    tab('Fix sidebar drag').focus();
    await act(async () => void fireEvent(tab('Fix sidebar drag'), new MouseEvent('auxclick', { bubbles: true, button: 1 })));
    act(() => useLayout.getState().openDestination({ kind: 'library' }));
    const opened = document.getElementById('region-page');
    expect(document.activeElement).toBe(opened);
    act(() => frames.splice(0).forEach((frame) => frame(performance.now())));
    expect(document.activeElement).toBe(opened);
  });

  it('dragging a tab onto another position reorders it', () => {
    render(<Shell />);
    openThree();
    const strip = strips()[0];
    layOut(strip);
    const dt = transfer();
    fireEvent.dragStart(tab('Quota reset recovery'), { dataTransfer: dt });
    expect(dt.getData(TAB_DRAG_TYPE)).toBe(`session:${idOf('Quota reset recovery')}`);
    dragAt('dragOver', strip, dt, 120);
    dragAt('drop', strip, dt, 120);
    fireEvent.dragEnd(tab('Quota reset recovery'), { dataTransfer: dt });
    expect(tabNames()).toEqual(['Charter + research', 'Quota reset recovery', 'Fix sidebar drag']);
    expect(useLayout.getState().dragging).toBeNull();
  });

  it('"Close tabs to the right" on the first pinned tab keeps the pinned tab after it and closes the unpinned ones', async () => {
    render(<Shell />);
    openThree();
    act(() => {
      useLayout.getState().togglePinned(`session:${idOf('Charter + research')}`);
      useLayout.getState().togglePinned(`session:${idOf('Fix sidebar drag')}`);
      useLayout.getState().openSession(idOf('Settings idle probe'), { here: true });
    });
    expect(tabNames()).toEqual(['Charter + research', 'Fix sidebar drag', 'Quota reset recovery', 'Settings idle probe']);
    fireEvent.contextMenu(tab('Charter + research'));
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Close tabs to the right' }));
    await waitFor(() => expect(tabNames()).toEqual(['Charter + research', 'Fix sidebar drag']));
    expect(within(chrome()).getAllByRole('img', { name: 'Pinned' })).toHaveLength(2);
  });
});

it('⌘⇧\\ moves DOM focus into the other pane, onto its active tab', () => {
  render(<Shell />);
  openThree();
  act(() => runAction('pane.split')); // Quota goes right; Fix stays active on the left
  act(() => tab('Quota reset recovery').focus());
  expect(currentSet(useLayout.getState().main).focusedPane).toBe(1);
  act(() => runAction('pane.focusOther'));
  expect(currentSet(useLayout.getState().main).focusedPane).toBe(0);
  expect(document.activeElement).toBe(tab('Fix sidebar drag'));
  act(() => runAction('pane.focusOther'));
  expect(document.activeElement).toBe(tab('Quota reset recovery'));
  expect(currentSet(useLayout.getState().main).focusedPane).toBe(1);
});

// P4-B3 M1 (parent §4.5 and §2 item 5's drag half; the prior art's §3.3 rows and worked numbers; Decision Log 2 to 5): a
// session beside another tab, in a 1500 px main region.
describe('the split’s float: the divider', () => {
  const SESSION = 'Charter + research';
  const W = 1500;
  let resize: ReturnType<typeof installResizeObserver>['resize'];
  const region = () => main().querySelector<HTMLElement>('[data-main-area]')!;
  const columns = () => region().style.gridTemplateColumns;
  const set = () => currentSet(useLayout.getState().main);
  const divider = () => within(main()).getByRole('separator', { name: 'Resize panes' });
  const down = (x: number) => act(() => void fireEvent.pointerDown(divider(), { pointerId: 1, button: 0, clientX: x }));
  const move = (x: number) => act(() => void fireEvent.pointerMove(divider(), { pointerId: 1, clientX: x }));
  const up = (x: number) => act(() => void fireEvent.pointerUp(divider(), { pointerId: 1, clientX: x }));
  // The session's tab and its content, hidden or not.
  const sessionTab = () => chrome().querySelector(`[data-tab-id="session:${idOf('Charter + research')}"]`);
  const sessionBody = () => main().querySelector('[data-pane="0"] [role="tabpanel"]')?.firstElementChild;

  // S on the left (the session), A on the right (Diagnostics), at the ratio 0.5: the divider at 750 px.
  function sessionBesideDiagnostics() {
    render(<Shell />);
    act(() => {
      useLayout.getState().openSession(idOf('Charter + research'));
      useLayout.getState().openTab({ kind: 'diagnostics' }, { pane: 1 });
    });
    resize(region(), { width: W, height: 800 });
    expect(columns()).toBe('750px 1px minmax(0, 1fr)');
  }

  beforeEach(() => {
    ({ resize } = installResizeObserver());
  });
  afterEach(() => vi.unstubAllGlobals());

  // M6 (the e2e's round trip, Chromium layout): collapsed into a 0 px column, S's content reflowed at no width, so its
  // transcript's rows were re-measured and the carry its float records named another row; armed, it keeps the width it was
  // last laid out at, hidden and overflowing its column over A (left: from its start; right: from its end).
  it('follows the pointer, holds S at 320, collapses it live below 160 and restores it, writing nothing until release', () => {
    sessionBesideDiagnostics();
    const before = useLayout.getState().main;
    const panelA = within(main()).getByRole('region', { name: 'Diagnostics' });
    const tabS = sessionTab()!;
    const bodyS = sessionBody()!;
    const panelS = main().querySelector<HTMLElement>('[data-pane="0"] > [role="tabpanel"]')!;
    down(750);
    move(400);
    expect(columns()).toBe('400px 1px minmax(0, 1fr)');
    resize(panelS, { width: 400, height: 700 });
    move(200);
    expect(columns()).toBe('320px 1px minmax(0, 1fr)'); // the dead zone holds S at S_min
    move(159);
    expect(columns()).toBe('0px 1px minmax(0, 1fr)'); // armed: A spans the region
    expect(within(chrome()).queryByRole('tab', { name: SESSION })).toBeNull(); // S's column hidden...
    expect(sessionTab()).toBe(tabS); // ...and still mounted, so a disarm is lossless
    expect(sessionBody()).toBe(bodyS);
    expect(panelS.style).toMatchObject({ visibility: 'hidden', width: '400px', justifySelf: 'start' });
    move(161);
    expect([panelS.style.visibility, panelS.style.width]).toEqual(['', '']);
    expect(columns()).toBe('320px 1px minmax(0, 1fr)'); // disarmed, held at 320
    expect(within(chrome()).getByRole('tab', { name: SESSION })).toBe(tabS);
    expect(sessionBody()).toBe(bodyS);
    expect(useLayout.getState().main).toBe(before); // nothing reached main.tabs, so nothing is persisted
    move(150);
    up(150);
    expect(set().floating).toEqual({ sessionTabId: `session:${idOf('Charter + research')}` });
    expect(set().splitRatio).toBe(0.5); // r0: a float never writes the ratio
    expect(columns()).toBe('minmax(0, 1fr)');
    expect(sessionTab()).toBeNull(); // S is not rendered in the main area (M2's card draws it)
    expect(within(main()).queryByRole('separator', { name: 'Resize panes' })).toBeNull();
    expect(within(main()).getByRole('region', { name: 'Diagnostics' })).toBe(panelA); // A never remounted
  });

  it('mirrored: a session on the right arms past W − 160, collapses to 0 px on the right, and floats leaving A in place', () => {
    render(<Shell />);
    act(() => {
      useLayout.getState().openSession(idOf('Charter + research'));
      useLayout.getState().openTab({ kind: 'diagnostics' });
      useLayout.getState().activateTab(`session:${idOf('Charter + research')}`);
      useLayout.getState().splitWithActive(); // the chat to the right of Diagnostics
    });
    resize(region(), { width: W, height: 800 });
    const body = (pane: 0 | 1) => main().querySelector(`[data-pane="${pane}"] [role="tabpanel"]`)?.firstElementChild;
    const bodyA = body(0)!;
    const tabS = sessionTab()!;
    const panelS = main().querySelector<HTMLElement>('[data-pane="1"] > [role="tabpanel"]')!;
    resize(panelS, { width: 749, height: 700 });
    down(750);
    move(1300);
    expect(columns()).toBe('1180px 1px minmax(0, 1fr)'); // S held at 320 on the right
    move(1341);
    expect(columns()).toBe('minmax(0, 1fr) 1px 0px'); // armed: A spans, S's column at 0 on the right
    expect(within(chrome()).queryByRole('tab', { name: SESSION })).toBeNull();
    expect(sessionTab()).toBe(tabS);
    expect(panelS.style).toMatchObject({ visibility: 'hidden', width: '749px', justifySelf: 'end' });
    move(1339);
    expect(columns()).toBe('1180px 1px minmax(0, 1fr)'); // disarmed
    move(1400);
    up(1400);
    expect(set().floating).toEqual({ sessionTabId: `session:${idOf('Charter + research')}` });
    expect(set().splitRatio).toBe(0.5);
    expect(columns()).toBe('minmax(0, 1fr)');
    expect(sessionTab()).toBeNull();
    expect(body(0)).toBe(bodyA); // A never remounted
  });

  it('a release that is not armed persists the ratio; A clamps at its floor and never collapses', () => {
    sessionBesideDiagnostics();
    down(750);
    move(400);
    up(400);
    expect(set().splitRatio).toBe(400 / W);
    expect(set().floating).toBeUndefined();
    down(400);
    move(1450);
    expect(columns()).toBe('1180px 1px minmax(0, 1fr)');
    up(1450);
    expect(set().splitRatio).toBe(1180 / W);
  });

  it('a pointer-cancel or a lost capture leaves the split docked at r0', () => {
    sessionBesideDiagnostics();
    const before = useLayout.getState().main;
    down(750);
    move(100);
    act(() => void fireEvent.pointerCancel(divider(), { pointerId: 1 }));
    expect(useLayout.getState().main).toBe(before);
    expect(columns()).toBe('750px 1px minmax(0, 1fr)');
    down(750);
    move(500);
    act(() => void fireEvent.lostPointerCapture(divider(), { pointerId: 1 }));
    up(500); // the drag is over: the release writes nothing
    expect(useLayout.getState().main).toBe(before);
    expect(columns()).toBe('750px 1px minmax(0, 1fr)');
  });

  it('the keyboard moves within the floors and never floats; Enter and a double-click restore 0.5', async () => {
    const user = userEvent.setup();
    sessionBesideDiagnostics();
    act(() => divider().focus());
    await user.keyboard('{Home}');
    expect(set().splitRatio).toBe(320 / W);
    await user.keyboard('{ArrowLeft}{Shift>}{ArrowLeft}{/Shift}');
    expect(set().splitRatio).toBe(320 / W);
    expect(set().floating).toBeUndefined();
    await user.keyboard('{End}{ArrowLeft}');
    expect(set().splitRatio).toBe((1180 - 8) / W);
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(set().splitRatio).toBe((1180 - 40) / W);
    await user.keyboard('{Enter}');
    expect(set().splitRatio).toBe(0.5);
    act(() => useLayout.getState().setSplitRatio(0.3));
    act(() => void fireEvent.doubleClick(divider()));
    expect(set().splitRatio).toBe(0.5);
    expect(set().floating).toBeUndefined();
  });
});

describe('before the layout has hydrated', () => {
  // A relaunch drew "No open tabs" for a moment before the saved tabs arrived: the pane draws no empty state until the
  // snapshot has applied, and then only when no tab came back.
  it('draws no empty state until hydration, then the empty state when no tab came back', async () => {
    const layoutMain = fakeClient({ 'layout.list': { keys: [] } });
    useLayout.setState({ hydrated: false });
    render(<Shell />);
    const hydrating = useLayout.getState().hydrate(layoutMain.client, (id) => useSessions.getState().records.has(id));
    await act(async () => {});
    expect(layoutMain.pending('layout.get')).toBe(3); // the snapshot is still outstanding
    expect(main().querySelector('[data-empty-pane]')).toBeNull();
    expect(within(main()).queryByRole('tabpanel', { name: 'No open tabs' })).toBeNull();
    await act(async () => {
      for (let i = 0; i < 3; i++) await layoutMain.reply('layout.get', { value: null });
      await hydrating;
    });
    expect(main().querySelector('[data-empty-pane]')).not.toBeNull();
    expect(within(main()).getByRole('tabpanel', { name: 'No open tabs' })).toBeTruthy();
  });
});

// Session tabs, "The rest of the behavior": ⌃Tab goes to the session shown before, from wherever the keyboard is.
describe('stepping follows DOM focus', () => {
  it('⌃Tab goes to the session shown before and leaves the row as it is, from text entry, a key sink or a button alike', async () => {
    const user = userEvent.setup();
    offs.push(connectKeys());
    registerSlotForTest();
    render(<Shell />);
    act(() => {
      useLayout.getState().openSession(idOf('Charter + research'));
      useLayout.getState().openSession(idOf('Quota reset recovery'), { here: true });
      useLayout.getState().openSession(idOf('Fix sidebar drag'));
    });
    for (const from of [() => screen.getByLabelText('pane scratch'), () => screen.getByLabelText('terminal input'), () => screen.getByLabelText('composer input'), () => document.querySelector<HTMLElement>('[data-region="sidebar"] button')!]) {
      act(() => useLayout.getState().goTo(idOf('Fix sidebar drag')));
      act(() => from().focus());
      await user.keyboard('{Control>}{Tab}{/Control}');
      expect(useLayout.getState().shown).toBe(idOf('Charter + research'));
      expect(currentSet(useLayout.getState().main).panes[0].activeTabId, 'as it was left').toBe(`session:${idOf('Quota reset recovery')}`);
    }
  });
});

// A transcript slot holding the elements a real pane may contain: a plain textarea, a terminal and a composer.
function registerSlotForTest() {
  registerSlot('transcript', () => (
    <div>
      <textarea aria-label="pane scratch" />
      <div data-key-sink="terminal">
        <textarea aria-label="terminal input" />
      </div>
      <div data-key-sink="composer">
        <textarea aria-label="composer input" />
      </div>
    </div>
  ));
}

function fakeBridge() {
  return { invoke: vi.fn(async () => ({ ok: true, value: undefined })), on: vi.fn(() => () => {}) } as unknown as MawsBridge;
}
