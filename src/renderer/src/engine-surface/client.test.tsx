// A mod's own live drawing in its place (the mod client repair's U5): what MAWS tells its frame and the engine, what it
// draws of what the frame says, when its clock runs, and how one that misbehaves ends. The frame here is a test's: it
// records what it is sent and says what a case has it say; the real one is the built app's (e2e/mod-client.spec.ts).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameModules, ToFrame } from '@shared/client-frame/protocol';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { TEST_MACHINE } from '../../../../test/support/machine';
import type { FrameEnd, FrameHandlers } from '../client-frame/host';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { keyOf, rowsBesideCard } from './ClientRegion';
import { usePaneRosters } from './pane-roster';
import { invalidateSession, resetSurfaceRegistry } from './registry';
import { connectEngineSurface } from './site';
import { closeRestingPane, SurfaceSite } from './SurfaceSite';

const motion = vi.hoisted(() => {
  const query = { matches: false, listeners: new Set<() => void>(), addEventListener: (_: string, heard: () => void) => void query.listeners.add(heard), removeEventListener: (_: string, heard: () => void) => void query.listeners.delete(heard) };
  window.matchMedia = ((text: string) => (text.includes('reduced-motion') ? query : { ...query, matches: false })) as never;
  return query;
});
const page = vi.hoisted(() => ({ frames: [] as FakeFrame[], answers: true }));
interface FakeFrame {
  modules: FrameModules;
  sent: ToFrame[];
  handlers: FrameHandlers;
  foreground: boolean;
  gone: boolean;
  turn: number;
  heard: number;
}
vi.mock('../client-frame/host', () => ({
  CodeFrame: class {
    frame: FakeFrame;
    constructor(_client: unknown, modules: FrameModules, handlers: FrameHandlers) {
      this.frame = { modules, handlers, sent: [], foreground: false, gone: false, turn: 0, heard: 0 };
      page.frames.push(this.frame);
    }
    setForeground(on: boolean) {
      this.frame.foreground = on;
    }
    send(message: ToFrame) {
      this.frame.sent.push(message);
      this.frame.turn += 1;
      if (page.answers) this.frame.heard = this.frame.turn;
      return this.frame.turn;
    }
    handled = (turn: number) => this.frame.heard >= turn;
    settled = () => Promise.resolve();
    end() {
      this.frame.gone = true;
    }
  },
}));

const ID = 'app-live' as AppSessionId;
const PLUGIN = 'counter';
const MODULE = 'hooks/board.tsx';
const code = (hash = 'h1') => ({ plugin: PLUGIN, hash, runtime: 'r', modules: [{ module: MODULE, entry: 'e', component: 'default' }], limits: {}, files: [{ key: 'r', source: '' }, { key: 'e', source: '' }] });
const live = (key = 'board', props: unknown = { from: 1 }, more: object = {}) => ({ type: 'Client', props: { key, module: MODULE, props, ...more }, client: { plugin: PLUGIN } });
const drawn = (...children: unknown[]) => ({ tree: { type: 'Box', props: {}, children }, props: {}, rewritten: false, hooked: true, clientModules: { [PLUGIN]: hash } });
const text = (words: string) => ({ type: 'Text', children: [words] });
const button = (held: number, label = 'Add one', key = 'add') => ({ type: 'Button', props: { key, label }, held });
const ADDRESS = { plugin: PLUGIN, component: 'Pane', instanceId: 'pane', client: 'board', module: MODULE };

let hash = 'h1';
let next: unknown;
let fake: FakeClient;
let disconnect: () => void;
const later = (ms = 40) => act(() => vi.advanceTimersByTimeAsync(ms));
const attach = (on: boolean) => act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: on ? { ...status(ID), launchId: `launch-${Math.random()}`, uiSurface: { clientId: 'maws-main' } } : status(ID, { process: 'exited' }) }, TEST_MACHINE));
const Pane = () => <SurfaceSite appSessionId={ID} component="Pane" instanceId="pane" props={{}} client={fake.client} />;

const frame = () => page.frames.at(-1)!;
const idOf = (index = 0) => (frame().sent.filter((message) => message.type === 'mount')[index] as { id: number }).id;
const sent = (...types: ToFrame['type'][]) => frame().sent.filter(({ type }) => types.includes(type));
const says = async (message: object, index = 0) => {
  act(() => frame().handlers.onMessage({ id: idOf(index), ...message } as never));
  await later();
};
const draws = (tree: unknown, listens: { pointer?: boolean; key?: boolean } = {}, index = 0) => says({ type: 'drawn', tree: JSON.stringify(tree), pointer: false, key: false, ...listens }, index);
const ends = (end: FrameEnd) => act(() => frame().handlers.onEnd(end));
/** The mod draws `tree` in the pane, and its drawings ask for their first picture. */
async function shows(...children: unknown[]) {
  next = drawn(...children);
  attach(true);
  const view = render(<Pane />);
  await later();
  return view;
}
async function redraws(...children: unknown[]) {
  next = drawn(...children);
  act(() => invalidateSession(ID));
  await later();
}
const region = (key = 'board') => document.querySelector<HTMLElement>(`[data-surface="client"][data-key="${key}"]`)!;

beforeEach(() => {
  vi.useFakeTimers();
  resetSurfaceRegistry();
  useSessions.setState({ engine: new Map() });
  usePaneRosters.setState({ rosters: new Map() });
  useNotices.setState({ notices: [] });
  page.frames.splice(0);
  page.answers = true;
  motion.matches = false;
  hash = 'h1';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  fake = fakeClient({
    'session.ui.render': () => next,
    'session.ui.clientModule': () => code(hash),
    'session.ui.clientPress': { handled: true, reached: { type: 'press' } },
    'session.ui.clientMessage': { handled: true },
    'session.ui.clientFault': { handled: true },
    'session.ui.scroll': { moved: true, offset: 0, deny: null, followEnd: false },
    'session.ui.focus': (input: { element: unknown }) => ({ moved: true, element: input.element, deny: null }),
    'session.acquire': { status: 'ready' },
  });
  disconnect = connectEngineSurface(fake.client);
});
afterEach(() => {
  act(() => fake.event('session.removed', { appSessionId: ID, revision: 1 }));
  disconnect();
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('drawing', () => {
  it('runs the module it names with the props it was given, and draws what that answers in its place', async () => {
    await shows(text('above'), live());
    expect(fake.invoked('session.ui.clientModule')).toEqual([{ appSessionId: ID, plugin: PLUGIN }]);
    expect(frame().modules).toMatchObject({ runtime: 'r', modules: code().modules });
    expect(sent('mount', 'render').map(({ type }) => type)).toEqual(['mount', 'render']);
    expect(sent('mount')[0]).toMatchObject({ module: MODULE, props: { from: 1 }, still: false });
    await draws({ type: 'Box', children: [text('count 1'), button(7)] });
    expect(region().textContent).toBe('count 1Add one');
    expect(screen.getByText('above')).toBeTruthy();
  });

  it('is given new props where they changed, and keeps running where they did not', async () => {
    await shows(live());
    await draws(text('one'));
    await redraws(text('more'), live());
    expect(sent('props')).toEqual([]);
    await redraws(live('board', { from: 2 }));
    expect(sent('props')).toEqual([{ type: 'props', id: idOf(), props: { from: 2 } }]);
    expect(sent('render')).toHaveLength(2);
    expect(page.frames).toHaveLength(1);
  });

  it('asks for one drawing at a time however often its state changes meanwhile', async () => {
    await shows(live());
    await says({ type: 'schedule' });
    await says({ type: 'schedule' });
    expect(sent('render')).toHaveLength(1);
    await draws(text('one'));
    expect(sent('render')).toHaveLength(2);
  });

  it('two drawings of one mod run in one frame, each by its own number', async () => {
    await shows(live('left'), live('right'));
    expect(page.frames).toHaveLength(1);
    await draws(text('L'), {}, 0);
    await draws(text('R'), {}, 1);
    expect([region('left').textContent, region('right').textContent]).toEqual(['L', 'R']);
  });

  it('starts afresh on its mod’s new code', async () => {
    await shows(live());
    await draws(text('old'));
    const old = frame();
    hash = 'h2';
    await redraws(live());
    expect(old.gone).toBe(true);
    expect(page.frames).toHaveLength(2);
    expect(region().textContent).toBe('');
  });

  it('says so where the mod has no code loaded for it, and starts nothing', async () => {
    next = { ...drawn(live()), clientModules: {} };
    attach(true);
    render(<Pane />);
    await later();
    expect(screen.getByRole('note').textContent).toBe('counter’s live drawing stopped: the mod has no code loaded for it');
    expect(page.frames).toEqual([]);
  });
});

describe('beside MAWS’s question card', () => {
  it.each([[undefined, 6], ['50%', 6], [90, 20], [0, 1], [3, 3]])('declared %o high it is %i lines, whatever it draws', (declared, rows) => expect(rowsBesideCard(declared)).toBe(rows));
});

describe('acting on it', () => {
  it('a press asks the engine first, then runs its handler, by the number the frame gave it', async () => {
    await shows(live());
    await draws(button(7));
    fireEvent.click(screen.getByRole('button', { name: 'Add one' }));
    await later();
    expect(fake.invoked('session.ui.clientPress')).toEqual([{ appSessionId: ID, ...ADDRESS, element: 'add', event: { type: 'press' } }]);
    expect(fake.invoked('session.ui.press')).toEqual([]);
    expect(sent('held')).toEqual([{ type: 'held', id: idOf(), handle: 7, event: { type: 'press' } }]);
  });

  it('a press the engine did not let through runs nothing', async () => {
    const { invoke } = fake.client;
    fake.client.invoke = ((name: string, ...rest: unknown[]) => (name === 'session.ui.clientPress' ? Promise.resolve({ ok: true, value: { handled: false, reached: null } }) : (invoke as (...all: unknown[]) => unknown)(name, ...rest))) as typeof invoke;
    await shows(live());
    await draws(button(7));
    fireEvent.click(screen.getByRole('button', { name: 'Add one' }));
    await later();
    expect(sent('held')).toEqual([]);
  });

  it('drops the handlers of a drawing two drawings back', async () => {
    await shows(live());
    for (const held of [1, 2, 3]) {
      await draws(button(held));
      await says({ type: 'schedule' });
    }
    expect(sent('drop')).toEqual([{ type: 'drop', id: idOf(), handles: [1] }]);
  });

  it('hears the pointer in its own cells, one move a frame, and leaves a press on its own button to the button', async () => {
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (this.tagName === 'SPAN' && this.getAttribute('aria-hidden') ? new DOMRect(0, 0, 640, 20) : new DOMRect(100, 50, 400, 200));
    });
    await shows(live());
    expect(sent('mount')[0]).toMatchObject({ columns: 40, rows: 10 });
    await draws(button(7), { pointer: true });
    fireEvent.pointerDown(region(), { clientX: 125, clientY: 95, button: 0, buttons: 1, pointerId: 1, shiftKey: true });
    fireEvent.pointerMove(region(), { clientX: 130, clientY: 95, buttons: 1, pointerId: 1 });
    fireEvent.pointerMove(region(), { clientX: 145, clientY: 110, buttons: 1, pointerId: 1 });
    await later();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Add one' }), { clientX: 125, clientY: 95, button: 0, buttons: 1, pointerId: 1 });
    expect(sent('pointer').map((message) => (message as { event: object }).event)).toEqual([
      { type: 'down', x: 2, y: 2, fine: { x: 2.5, y: 2.25 }, button: 'left', shift: true },
      { type: 'move', x: 4, y: 3, fine: { x: 4.5, y: 3 }, button: 'left' },
    ]);
    box.mockRestore();
  });

  it('takes the keyboard only while it listens for keys, and leaves ⌘, Escape and Tab to MAWS', async () => {
    await shows(live());
    await draws(text('no keys'));
    expect(region().getAttribute('tabindex')).toBeNull();
    await says({ type: 'schedule' });
    await draws(text('keys'), { key: true });
    region().focus();
    expect(fireEvent.keyDown(region(), { key: 'ArrowUp', code: 'ArrowUp' }), 'the page does not scroll').toBe(false);
    for (const key of [{ key: 'k', metaKey: true }, { key: 'Escape' }, { key: 'Tab' }]) expect(fireEvent.keyDown(region(), key)).toBe(true);
    expect(sent('key')).toEqual([{ type: 'key', id: idOf(), event: { key: 'up' } }]);
  });
  it.each([
    [{ key: 'w' }, { key: 'w' }],
    [{ key: 'ㅈ', code: 'KeyW' }, { key: 'w' }],
    [{ key: 'ㅉ', code: 'KeyW', shiftKey: true }, { key: 'W', shift: true }],
    [{ key: ' ', ctrlKey: true, altKey: true }, { key: 'space', ctrl: true, meta: true }],
    [{ key: 'Enter' }, { key: 'return' }],
    [{ key: 'F5' }, null],
    [{ key: 'a', isComposing: true }, null],
  ])('names the key %o as %o', (event, named) => {
    expect(keyOf({ code: '', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, isComposing: false, ...event })).toEqual(named);
  });
});

describe('the keyboard’s stop', () => {
  const autoFocused = async () => {
    next = drawn(live('board', null, { autoFocus: true }));
    attach(true);
    render(<div data-plugin-pane="pane" tabIndex={-1}><Pane /></div>);
    await later();
    return document.querySelector<HTMLElement>('[data-plugin-pane]')!;
  };
  const asked = () => fake.invoked('session.ui.focus').map((input) => (input as { element: unknown }).element);

  it('is the drawing its mod chose, once it listens for keys, where the pane has the keyboard already', async () => {
    const pane = await autoFocused();
    act(() => pane.focus());
    await draws(text('a game'));
    expect(document.activeElement).toBe(pane);
    await says({ type: 'schedule' });
    await draws(text('a game'), { key: true });
    expect(document.activeElement).toBe(region());
    expect(asked().at(-1)).toEqual({ plugin: PLUGIN, key: 'board' });
  });

  it('is not taken from a person who is elsewhere', async () => {
    await autoFocused();
    const other = document.body.appendChild(document.createElement('button'));
    other.focus();
    await draws(text('a game'), { key: true });
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it('is the drawing for a button of its own, which keeps the keyboard', async () => {
    await autoFocused();
    await draws(button(7), { key: true });
    act(() => screen.getByRole('button', { name: 'Add one' }).focus());
    await later();
    expect(asked()).toEqual([{ plugin: PLUGIN, key: 'board' }]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add one' }));
  });
});

describe('telling its mod', () => {
  it('sends the newest of what it posts, one at a time, and hands the answer’s props on', async () => {
    let answer!: (value: unknown) => void;
    const { invoke } = fake.client;
    const told: unknown[] = [];
    fake.client.invoke = ((name: string, input: unknown, ...rest: unknown[]) => {
      if (name !== 'session.ui.clientMessage') return (invoke as (...all: unknown[]) => unknown)(name, input, ...rest);
      told.push((input as { data: unknown }).data);
      return new Promise((resolve) => (answer = (value) => resolve({ ok: true, value } as never)));
    }) as typeof invoke;
    await shows(live());
    act(() => {
      for (const data of ['1', '2']) frame().handlers.onMessage({ type: 'post', id: idOf(), data });
    });
    await later();
    await says({ type: 'post', data: '3' });
    expect(told).toEqual([2]);
    await act(async () => answer({ handled: true, props: { from: 5 } }));
    await later();
    expect(sent('props')).toEqual([{ type: 'props', id: idOf(), props: { from: 5 } }]);
    expect(told).toEqual([2, 3]);
  });
});

describe('its clock', () => {
  const ticks = () => sent('tick').length;
  it('keeps a shared frame in the foreground only while at least one drawing’s clock runs', async () => {
    await shows(live('left'), live('right'));
    expect(frame().foreground).toBe(false);
    await says({ type: 'timer', timer: 1, ms: 100 }, 0);
    expect(frame().foreground).toBe(true);
    await says({ type: 'timer', timer: 2, ms: 100 }, 1);
    await says({ type: 'untimer', timer: 1 }, 0);
    expect(frame().foreground).toBe(true);
    attach(false);
    await later();
    expect(frame().foreground).toBe(false);
    attach(true);
    await later();
    expect(frame().foreground).toBe(true);
    await redraws(live('left'));
    expect(frame().gone).toBe(false);
    expect(frame().foreground).toBe(false);
  });

  it('ticks in a session that runs, one tick at a time', async () => {
    await shows(live());
    await draws(text('0'));
    await says({ type: 'timer', timer: 1, ms: 100 });
    await later(1_000);
    expect(ticks()).toBe(10);
    page.answers = false; // a slow handler
    await later(1_000);
    expect(ticks()).toBe(11);
    page.answers = true;
    frame().heard = frame().turn;
    await says({ type: 'untimer', timer: 1 });
    const before = ticks();
    await later(1_000);
    expect(ticks()).toBe(before);
  });

  it('stands still in a hidden window, and goes on where it stood', async () => {
    await shows(live());
    await draws(text('0'));
    await says({ type: 'timer', timer: 1, ms: 100 });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    const before = ticks();
    await later(1_000);
    expect(ticks()).toBe(before);
    hidden.mockRestore();
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await later(1_000);
    expect(ticks()).toBe(before + 11); // the one that fell due, and ten more
  });

  it('seen again, draws at once, with the tick that fell due meanwhile', async () => {
    await shows(live());
    await draws(text('0'));
    await says({ type: 'timer', timer: 1, ms: 60_000 });
    await says({ type: 'timer', timer: 2, ms: 3_600_000 });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await later(90_000);
    expect([ticks(), sent('render').length]).toEqual([0, 1]);
    hidden.mockRestore();
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await later();
    expect([sent('tick'), sent('render').length]).toEqual([[{ type: 'tick', id: idOf(), timer: 1 }], 2]);
  });

  it('runs on for a person who asked for less motion, and the drawing is told', async () => {
    await shows(live());
    await draws(text('0'));
    await says({ type: 'timer', timer: 1, ms: 100 });
    motion.matches = true;
    act(() => motion.listeners.forEach((heard) => heard()));
    await later(1_000);
    expect(sent('still')).toEqual([{ type: 'still', id: idOf(), on: true }]);
    expect(sent('render'), 'called once more').toHaveLength(2);
    expect(ticks()).toBe(10);
  });

  it('rests with its session, keeping what it last drew; a press then starts the session and runs its handler', async () => {
    await shows(live());
    await draws(button(7, 'count 3'));
    await says({ type: 'timer', timer: 1, ms: 100 });
    attach(false);
    const before = ticks();
    await later(1_000);
    expect(ticks()).toBe(before);
    fireEvent.click(screen.getByRole('button', { name: 'count 3' }));
    await later();
    expect(fake.invoked('session.acquire')).toEqual([{ appSessionId: ID, reason: 'read', options: { requireEmptyMessage: true } }]);
    expect(sent('held')).toEqual([]);
    attach(true);
    await later();
    expect(sent('held')).toEqual([{ type: 'held', id: idOf(), handle: 7, event: { type: 'press' } }]);
    expect(page.frames, 'it is the same one, not a new start').toHaveLength(1);
  });
});

describe('acting on one at rest', () => {
  const said = () => useNotices.getState().notices.map((notice) => notice.text);
  const field = { type: 'Input', props: { key: 'name', label: 'Name', value: '' }, held: 8 };
  async function atRest() {
    await shows(live());
    await draws({ type: 'Box', children: [button(7), button(9, 'Reset', 'reset'), field] });
    attach(false);
  }
  const pressed = () => fake.invoked('session.ui.clientPress').map((input) => [(input as { element: string }).element, (input as { event: object }).event]);

  it('pressed twice acts once, and one pressed after another takes its place', async () => {
    await atRest();
    fireEvent.click(screen.getByRole('button', { name: 'Add one' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add one' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await later();
    expect(fake.invoked('session.acquire')).not.toEqual([]);
    attach(true);
    await later();
    expect(pressed()).toEqual([['reset', { type: 'press' }]]);
    expect(sent('held')).toEqual([{ type: 'held', id: idOf(), handle: 9, event: { type: 'press' } }]);
  });

  it('typing starts nothing, and the last of it is sent once the session runs', async () => {
    await atRest();
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'a' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'ab' } });
    await later();
    expect(fake.invoked('session.acquire')).toEqual([]);
    expect(pressed()).toEqual([]);
    attach(true);
    await later();
    expect(pressed()).toEqual([['name', { type: 'input', kind: 'change', value: 'ab' }]]);
  });

  it('presses nothing, and says so, where the mod now runs other code', async () => {
    await atRest();
    fireEvent.click(screen.getByRole('button', { name: 'Add one' }));
    hash = 'h3';
    next = drawn(live());
    attach(true);
    await later(4_000);
    expect(pressed()).toEqual([]);
    expect(said()).toEqual([expect.stringContaining('Nothing was pressed')]);
  });
});

describe('out of its place', () => {
  it('moved within its pane by one drawing it is the same one, and one that ended is not left running', async () => {
    await shows(live());
    await draws(text('count 3'));
    await redraws({ type: 'Box', children: [live()] });
    expect(region().textContent).toBe('count 3');
    expect(page.frames).toHaveLength(1);
    await says({ type: 'fault', during: 'run', message: 'broken' });
    await redraws(live());
    expect(page.frames).toHaveLength(2);
    await redraws(text('nothing live'));
    expect(frame().gone).toBe(true);
  });

  it('closed at rest, it goes with its pane', async () => {
    await shows(live());
    await draws(text('count 3'));
    attach(false);
    act(() => closeRestingPane(ID, 'pane'));
    expect(frame().gone).toBe(true);
  });

  it('waits as it was while its pane is not shown, and is there again with it', async () => {
    const view = await shows(live());
    await draws(text('count 3'));
    view.unmount();
    await later();
    render(<Pane />);
    await later();
    expect(region().textContent).toBe('count 3');
    expect(page.frames).toHaveLength(1);
    expect(frame().gone).toBe(false);
  });

  it('shown again after a long time, it draws at once: the time away is no cost of its drawing', async () => {
    const view = await shows(live());
    await draws(text('count 3'));
    await says({ type: 'schedule' }); // on its way as its pane goes
    view.unmount();
    await draws(text('count 4'));
    await later(600_000);
    render(<Pane />);
    await later();
    expect(region().textContent).toBe('count 4');
    expect(sent('render')).toHaveLength(3);
    await draws(text('count 5'));
    await says({ type: 'schedule' });
    expect(sent('render')).toHaveLength(4);
  });

  it('ends when its mod draws the place without it, and when its session goes', async () => {
    await shows(live());
    await redraws(text('nothing live'));
    expect(frame().gone).toBe(true);
    await redraws(live());
    expect(page.frames).toHaveLength(2);
    act(() => fake.event('session.removed', { appSessionId: ID, revision: 2 }));
    expect(frame().gone).toBe(true);
  });
});

describe('several at once', () => {
  it('mods with the same code run in frames of their own', async () => {
    const other = { ...live(), client: { plugin: 'copy' } };
    next = { ...drawn(live(), other), clientModules: { [PLUGIN]: hash, copy: hash } };
    attach(true);
    render(<Pane />);
    await later();
    expect(page.frames).toHaveLength(2);
  });

  it('of one mod draw in turns, and wait while the last took the window’s time', async () => {
    await shows(live('left'), live('right'));
    expect(sent('render')).toEqual([{ type: 'render', id: idOf(0) }]);
    await draws(text('L'), {}, 0);
    expect(sent('render')).toEqual([{ type: 'render', id: idOf(0) }, { type: 'render', id: idOf(1) }]);
  });

  it('past what MAWS holds, one no longer shown makes room, and else it says so', async () => {
    const of = (count: number) => Array.from({ length: count }, (_, n) => ({ ...live(), client: { plugin: `mod-${n}` } }));
    const modules = Object.fromEntries(Array.from({ length: 18 }, (_, n) => [`mod-${n}`, hash]));
    next = { ...drawn(...of(17)), clientModules: modules };
    attach(true);
    render(<Pane />);
    await later();
    expect(page.frames).toHaveLength(16);
    expect(screen.getByRole('note').textContent).toBe('mod-16’s live drawing stopped: too many mods draw live in this window');
    expect(fake.invoked('session.ui.clientFault')).toEqual([]);
  });
});

describe('one that misbehaves', () => {
  it('that grows by itself with each drawing is told so three times, however the page reports it', async () => {
    let rows = 1;
    const reports: (() => void)[] = [];
    const observed = () => reports.forEach((report) => report());
    vi.stubGlobal('ResizeObserver', class { constructor(report: () => void) { reports.push(report); } observe() {} disconnect() {} });
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.tagName === 'SPAN' && this.getAttribute('aria-hidden') ? new DOMRect(0, 0, 640, 20) : new DOMRect(0, 0, 400, rows * 20);
    });
    await shows(live());
    for (let n = 0; n < 6; n += 1) {
      rows += 1;
      await draws(text(String(n)));
      act(() => observed());
      await later();
      if (sent('render').length < n + 2) break;
    }
    expect(sent('size').map((message) => (message as { rows: number }).rows)).toEqual([2, 3, 4]);
    rows = 40;
    act(() => observed());
    await later();
    expect(sent('size')).toHaveLength(4);
    vi.unstubAllGlobals();
  });

  it('that asks for a clock past what the page can count gets the slowest there is', async () => {
    await shows(live());
    await draws(text('0'));
    await says({ type: 'timer', timer: 1, ms: 2 ** 32 });
    await later(5_000);
    expect(sent('tick')).toEqual([]);
  });

  const note = () => screen.getByRole('note').textContent;
  it('that throws is replaced by one sentence, its mod told, the rest of the pane as it was', async () => {
    await shows(text('above'), live());
    await says({ type: 'fault', during: 'render', message: 'x is not defined' });
    expect(note()).toBe('counter’s live drawing stopped: x is not defined');
    expect(screen.getByText('above')).toBeTruthy();
    expect(fake.invoked('session.ui.clientFault')).toEqual([{ appSessionId: ID, ...ADDRESS, phase: 'render', reason: 'x is not defined' }]);
    expect(frame().gone).toBe(true);
  });

  it('starts again on its mod’s next drawings, three times, telling a reason once', async () => {
    await shows(live());
    for (const round of [1, 2, 3, 4, 5]) {
      const started = page.frames.length;
      await says({ type: 'fault', during: 'render', message: 'broken' });
      await redraws(text(`round ${round}`), live());
      expect(page.frames.length - started).toBe(round <= 3 ? 1 : 0);
      if (round > 3) break;
    }
    expect(fake.invoked('session.ui.clientFault')).toHaveLength(1);
  });

  it('that draws itself again after every drawing is ended at the fourth', async () => {
    await shows(live());
    for (let n = 0; n < 3; n += 1) {
      await draws(text(String(n)));
      await says({ type: 'schedule' });
    }
    expect(screen.queryByRole('note')).toBeNull();
    await draws(text('3'));
    await says({ type: 'schedule' });
    expect(note()).toBe('counter’s live drawing stopped: it set its state again after every drawing');
  });

  it('that a tick has draw is not one of those', async () => {
    await shows(live());
    await draws(text('0'));
    await says({ type: 'timer', timer: 1, ms: 100 });
    for (let n = 0; n < 6; n += 1) {
      await later(100);
      await says({ type: 'schedule' });
      await draws(text(String(n)));
    }
    expect(screen.queryByRole('note')).toBeNull();
    expect(region().textContent).toBe('5');
  });

  it('whose frame is ended goes with every drawing in it', async () => {
    await shows(live('left'), live('right'));
    ends({ during: 'run', reason: 'it stopped answering' });
    expect(screen.getAllByRole('note').map((one) => one.textContent)).toEqual(Array(2).fill('counter’s live drawing stopped: it stopped answering'));
  });

  it.each([
    ['answers what MAWS does not draw', () => draws({ type: 'engine', ref: 0 }), 'it drew what MAWS cannot draw'],
    ['keeps too many timers', async () => { for (let timer = 0; timer < 33; timer += 1) await says({ type: 'timer', timer, ms: 1_000 }); }, 'it keeps more than 32 timers'],
  ])('that %s is ended', async (_name, misbehaves, reason) => {
    await shows(live());
    await misbehaves();
    expect(note()).toBe(`counter’s live drawing stopped: ${reason}`);
  });
});
