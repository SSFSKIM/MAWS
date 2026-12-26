// P5 O17 M10 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M10; the Decision Log's "the remote Browser view's
// shape"): the Browser tool on another machine's session. The agent's tabs there are a group after the person's own in
// the one strip; one of them shown is its live picture with a labelled focus target; Take control is the person's
// gesture, and only then do pointer and keys reach the page, mapped through the fitted image; the view lives while the
// tool is shown and open.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserInventory } from '@shared/browser/screencast';
import type { AppSessionId } from '@shared/graph/ids';
import type { RemoteViewState } from '@shared/ipc/schema/browser';
import { addressOf } from '@shared/machine/address';
import { at, OTHER_MACHINE } from '../../../../../../test/support/machine';
import { useMachines } from '../../../stores/machines';
import { useSessions } from '../../../stores/sessions';
import { browserTab, T1, T2, T3 } from '../../../test-support/browser';
import { installFakeMain, ok } from '../../../test-support/code';
import { BROWSER_COPY } from '../copy';
import { connectBrowser, resetBrowser } from '../store';
import { BrowserView } from '../View';
import type { RemoteInput } from './input';

const C = BROWSER_COPY.remote;
const BARE = 'app-r' as AppSessionId;
const R = addressOf(OTHER_MACHINE, BARE) as AppSessionId;
const summary = (tabId: string, title: string, control: 'idle' | 'agent' | 'human' = 'agent') => ({ tabId, title, url: `http://127.0.0.1:5173/${title}`, control });
const ready = (epoch: string, tabs: ReturnType<typeof summary>[], selected: string | null = null): BrowserInventory => ({ epoch, tabs, selected, state: 'ready' });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

let main: ReturnType<typeof installFakeMain>;
let opened: { inventory: BrowserInventory; view: RemoteViewState };
let localTabs: ReturnType<typeof browserTab>[];

beforeEach(() => {
  resetBrowser();
  opened = { inventory: ready('e1', [summary(T1, 'dev server'), summary(T2, 'docs')], T1), view: { kind: 'live' } };
  localTabs = [];
  main = installFakeMain((name) => {
    if (name === 'browser.tabs.list') return ok({ tabs: localTabs, selected: { [BARE]: localTabs[0]?.tabId ?? null } });
    if (name === 'browser.remote.open') return ok({ viewId: 'rv-1', ...opened });
    if (name === 'browser.remote.takeControl') return ok({ control: true });
    if (name === 'session.capabilities') return ok({ browser: { available: false, reason: 'the MAWS on studio predates the agent’s browser' } });
    return ok();
  });
  act(() => useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'studio', local: false, state: 'up', since: '2026-11-03T00:00:00.000Z', generation: 1 }]));
  // happy-dom draws nothing: a canvas with a 2d context that takes the image, a decoder that yields one, a laid-out box
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1280, height: 800, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {}, clearRect() {} } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 400, height: 400, right: 400, bottom: 400, x: 0, y: 0, toJSON() {} } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
});

const frameOf = (seq: number, tabId = T1, epoch = 'e1') => ({ viewId: 'rv-1', frame: { epoch, tabId, seq, capturedAt: seq, width: 1280, height: 800, viewport: { width: 1280, height: 800 }, jpeg: new Uint8Array([0xff, 0xd8, 0xff]) } });
const surfaceOf = () => document.querySelector<HTMLElement>('[data-remote-browser]');
const focusTarget = () => screen.getByRole('textbox', { name: /The agent’s page on studio/ });
const sentInputs = () => main.callsOf('browser.remote.input').map((call) => call.event as RemoteInput);
const sentTexts = () => sentInputs().filter((event) => event.kind === 'text');
// happy-dom's CompositionEvent and InputEvent carry no data: the fields a real one has, set on a plain event
function dispatch(target: HTMLElement, type: 'compositionend' | 'input', fields: Record<string, unknown>) {
  const event = new Event(type, { bubbles: true });
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
  act(() => void target.dispatchEvent(event));
}
async function controlled() {
  await shown();
  act(() => main.emit('browser.remote.frame', frameOf(1)));
  await settle();
  fireEvent.click(screen.getByRole('button', { name: C.takeControl }));
  await settle();
  act(() => focusTarget().focus());
}

async function shown() {
  render(<BrowserView appSessionId={R} surface="panel" />);
  await settle();
  await settle();
}

describe('the agent’s tabs on another machine’s session', () => {
  it('lists them as a group after the person’s own, and shows the agent’s own tab when the person has none of theirs shown', async () => {
    await shown();
    expect(main.callsOf('browser.remote.open')).toEqual([{ appSessionId: BARE }]);
    const group = screen.getByRole('group', { name: C.group('studio') });
    expect(within(group).getByRole('tab', { name: /dev server/ }).getAttribute('aria-selected')).toBe('true');
    expect(within(group).getByRole('tab', { name: /docs/ })).toBeTruthy();
    expect(main.callsOf('browser.remote.select')).toEqual([{ viewId: 'rv-1', epoch: 'e1', tabId: T1 }]);
    expect(surfaceOf()).not.toBeNull();
    expect(document.querySelector('[data-browser-pane]'), 'the picture in place of the pane').toBeNull();
    expect(document.querySelector('[data-browser-remote-url]')!.textContent).toBe('http://127.0.0.1:5173/dev server'); // the chip's description names it too
    expect(screen.queryByRole('textbox', { name: BROWSER_COPY.address }), 'no address field, find or comments on a screencast tab').toBeNull();
    expect(document.querySelector('[data-browser-agent-unavailable]'), 'the view’s states, not the capability’s notice').toBeNull();
  });

  it('asks for no agent browser of a session a terminal runs there, and claims nothing of one', async () => {
    useSessions.setState({ listed: new Map([[R, { lane: 'A' } as never]]) });
    try {
      await shown();
      expect(main.callsOf('browser.remote.open')).toEqual([]);
      expect(screen.queryByRole('group', { name: C.group('studio') })).toBeNull();
      expect(screen.queryByRole('button', { name: C.reconnect })).toBeNull();
      expect(document.querySelector('[data-browser-pane]'), 'the person’s own tabs still work').not.toBeNull();
    } finally {
      act(() => useSessions.setState({ listed: new Map() }));
    }
  });

  it('keeps the person’s own tab when one is shown, and shows the agent’s tab picked from the group; a chip of the person’s goes back', async () => {
    localTabs = [browserTab(T3, BARE, { title: 'Mine' })];
    await shown();
    expect(document.querySelector('[data-browser-pane]'), 'the person’s tab').not.toBeNull();
    expect(main.callsOf('browser.remote.select')).toEqual([]);
    fireEvent.click(screen.getByRole('tab', { name: /docs/ }));
    await settle();
    expect(main.callsOf('browser.remote.select')).toEqual([{ viewId: 'rv-1', epoch: 'e1', tabId: T2 }]);
    expect(surfaceOf()?.dataset.remoteTab).toBe(T2);
    fireEvent.click(screen.getByRole('tab', { name: /Mine/ }));
    await settle();
    expect(surfaceOf()).toBeNull();
    expect(document.querySelector('[data-browser-pane]')).not.toBeNull();
  });

  it('shows the person’s tab when a new one of theirs is selected (a forwarded link, the agent’s show_pane), after an agent tab was picked', async () => {
    const disconnect = connectBrowser();
    await shown();
    fireEvent.click(screen.getByRole('tab', { name: /docs/ }));
    await settle();
    expect(surfaceOf()?.dataset.remoteTab).toBe(T2);
    act(() => main.emit('browser.tabs.changed', { appSessionId: BARE, tabs: [browserTab(T3, BARE, { title: 'Forwarded' })], selected: T3 }, OTHER_MACHINE));
    await settle();
    disconnect();
    expect(surfaceOf(), 'the agent’s picture gives way').toBeNull();
    expect(document.querySelector('[data-browser-pane]')).not.toBeNull();
    expect(screen.getByRole('tab', { name: /Forwarded/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('dims a picture that is no longer live under what is wrong, never showing it as live', async () => {
    await shown();
    act(() => main.emit('browser.remote.frame', frameOf(1)));
    await settle();
    act(() => main.emit('browser.remote.inventory', { viewId: 'rv-1', inventory: { ...opened.inventory, state: 'unavailable', reason: 'the connection to studio was lost' }, view: { kind: 'lost' } }));
    await settle();
    expect(screen.getAllByText(C.lost).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-remote-browser] canvas')?.className).toContain('opacity-40');
  });

  it('a button let go past the picture is released at its edge, so the page is left in no drag', async () => {
    await shown();
    act(() => main.emit('browser.remote.frame', frameOf(1)));
    await settle();
    fireEvent.click(screen.getByRole('button', { name: C.takeControl }));
    await settle();
    fireEvent.pointerDown(surfaceOf()!, { button: 0, buttons: 1, clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(surfaceOf()!, { button: 0, buttons: 0, clientX: 200, clientY: 20, pointerId: 1 }); // the letterbox above it
    expect(main.callsOf('browser.remote.input').map((call) => call.event).at(-1)).toMatchObject({ kind: 'pointer', type: 'up', x: 640, y: 0, button: 'left' });
  });

  it('takes control only at the person’s gesture; then a click inside the image reaches the page at the viewport’s point, and keys and text go once', async () => {
    await shown();
    act(() => main.emit('browser.remote.frame', frameOf(1)));
    await settle();
    // the word cut (T493): no View only badge; Take control stands alone at the row's end
    expect(screen.queryByText('View only')).toBeNull();
    expect(document.querySelector('[data-remote-control-state]')).toBeNull();
    expect(screen.getByRole('button', { name: C.takeControl }).closest('[data-browser-nav]')!.lastElementChild).toBe(screen.getByRole('button', { name: C.takeControl }));
    fireEvent.pointerDown(surfaceOf()!, { button: 0, buttons: 1, clientX: 200, clientY: 200, pointerId: 1 });
    expect(main.callsOf('browser.remote.input'), 'view only: nothing reaches the page').toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: C.takeControl }));
    await settle();
    expect(main.callsOf('browser.remote.takeControl')).toEqual([{ viewId: 'rv-1' }]);
    expect(screen.getByText(C.youControl)).toBeTruthy();
    expect(screen.getByRole('button', { name: C.giveBack })).toBeTruthy();
    // 1280×800 fitted in 400×400: the image is 400×250 from y 75; (200, 200) is the viewport's (640, 400)
    fireEvent.pointerDown(surfaceOf()!, { button: 0, buttons: 1, clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(surfaceOf()!, { button: 0, buttons: 0, clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerDown(surfaceOf()!, { button: 0, buttons: 1, clientX: 200, clientY: 20, pointerId: 1 }); // the letterbox
    const sent = () => main.callsOf('browser.remote.input').map((call) => call.event);
    expect(sent()).toEqual([
      { kind: 'pointer', type: 'down', x: 640, y: 400, button: 'left', buttons: 1, clickCount: 1, modifiers: [] },
      { kind: 'pointer', type: 'up', x: 640, y: 400, button: 'left', buttons: 0, clickCount: 1, modifiers: [] },
    ]);
    expect(document.activeElement, 'the labelled focus target has the keyboard').toBe(focusTarget());
    fireEvent.keyDown(focusTarget(), { key: 'q', code: 'KeyQ' });
    fireEvent.keyUp(focusTarget(), { key: 'q', code: 'KeyQ' });
    fireEvent.keyDown(focusTarget(), { key: 'w', code: 'KeyW', metaKey: true }); // the app's
    const committed = new Event('compositionend', { bubbles: true }); // happy-dom's CompositionEvent carries no data
    Object.defineProperty(committed, 'data', { value: '한' });
    act(() => void focusTarget().dispatchEvent(committed));
    expect(sent().slice(2)).toEqual([
      { kind: 'key', type: 'down', key: 'q', code: 'KeyQ', repeat: false, modifiers: [] },
      { kind: 'text', text: 'q' },
      { kind: 'key', type: 'up', key: 'q', code: 'KeyQ', repeat: false, modifiers: [] },
      { kind: 'text', text: '한' },
    ]);
    const seqs = main.callsOf('browser.remote.input').map((call) => call.seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6]);
    fireEvent.keyDown(focusTarget(), { key: 'Escape', code: 'Escape' });
    expect(document.activeElement, 'Escape gives the keyboard back').not.toBe(focusTarget());
    expect(sent().at(-1)).toEqual({ kind: 'blur' });
    fireEvent.click(screen.getByRole('button', { name: C.giveBack }));
    expect(main.callsOf('browser.remote.releaseControl')).toEqual([{ viewId: 'rv-1' }]);
    expect(screen.getByRole('button', { name: C.takeControl })).toBeTruthy();
  });

  it('types text that reaches the target outside a composition once, whatever brought it', async () => {
    await controlled();
    // the Korean IME: a composing key, its syllable committed, then the word space it inserts outside the composition
    fireEvent.keyDown(focusTarget(), { key: 'Process', code: 'Space', keyCode: 229 });
    dispatch(focusTarget(), 'compositionend', { data: '한' });
    dispatch(focusTarget(), 'input', { data: ' ', isComposing: false, inputType: 'insertText' });
    fireEvent.keyUp(focusTarget(), { key: ' ', code: 'Space', keyCode: 229 });
    expect(sentTexts()).toEqual([
      { kind: 'text', text: '한' },
      { kind: 'text', text: ' ' },
    ]);
    // the Character Viewer: an input with no key at all
    dispatch(focusTarget(), 'input', { data: '😀', isComposing: false, inputType: 'insertText' });
    expect(sentTexts().at(-1)).toEqual({ kind: 'text', text: '😀' });
    // a printable key sent its text at its press: the input that may follow it is not sent again
    fireEvent.keyDown(focusTarget(), { key: 'q', code: 'KeyQ' });
    dispatch(focusTarget(), 'input', { data: 'q', isComposing: false, inputType: 'insertText' });
    fireEvent.keyUp(focusTarget(), { key: 'q', code: 'KeyQ' });
    expect(sentTexts()).toEqual([
      { kind: 'text', text: '한' },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: '😀' },
      { kind: 'text', text: 'q' },
    ]);
    // a composition's own text, which its end sends
    dispatch(focusTarget(), 'input', { data: '글', isComposing: true, inputType: 'insertCompositionText' });
    expect(sentTexts()).toHaveLength(4);
  });

  it('leaves a key an app binding took to the app, and lets a cancelled press go', async () => {
    await controlled();
    const take = (event: KeyboardEvent) => event.key === 'k' && event.ctrlKey && event.preventDefault();
    window.addEventListener('keydown', take, true); // the keymap's dispatcher listens in the capture phase
    fireEvent.keyDown(focusTarget(), { key: 'k', code: 'KeyK', ctrlKey: true });
    window.removeEventListener('keydown', take, true);
    expect(sentInputs().filter((event) => event.kind === 'key')).toEqual([]);
    fireEvent.pointerDown(surfaceOf()!, { button: 0, buttons: 1, clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerCancel(surfaceOf()!, { button: -1, buttons: 0, clientX: 200, clientY: 200, pointerId: 1 });
    const pointers = sentInputs().filter((event): event is Extract<RemoteInput, { kind: 'pointer' }> => event.kind === 'pointer');
    expect(pointers.map((event) => event.type), 'what was pressed is released').toEqual(['down', 'up']);
    expect(sentInputs().at(-1)).toMatchObject({ kind: 'pointer', type: 'up', button: 'left', buttons: 0 });
  });

  it('closes the view when the tool is let go, and opens none while the panel is collapsed', async () => {
    const { unmount } = render(<BrowserView appSessionId={R} surface="panel" />);
    await settle();
    unmount();
    expect(main.callsOf('browser.remote.close')).toEqual([{ viewId: 'rv-1' }]);
    render(<BrowserView appSessionId={R} surface="panel" visible={false} />);
    await settle();
    expect(main.callsOf('browser.remote.open')).toHaveLength(1);
  });

  it('opens no remote view for this Mac’s own session, nor in a main tab', async () => {
    render(<BrowserView appSessionId={at(BARE)} surface="panel" />);
    render(<BrowserView appSessionId={R} surface="main" />);
    await settle();
    expect(main.callsOf('browser.remote.open')).toEqual([]);
  });

  it('an older MAWS there: the reasoned unsupported state, with its capabilities’ notice', async () => {
    opened = { inventory: { epoch: '-', tabs: [], selected: null, state: 'unavailable', reason: 'the MAWS on studio is too old to show the agent’s browser here' }, view: { kind: 'unsupported' } };
    await shown();
    expect(screen.getByText(C.unsupported('studio'))).toBeTruthy();
    expect(document.querySelector('[data-browser-agent-unavailable]')).not.toBeNull();
  });
});
