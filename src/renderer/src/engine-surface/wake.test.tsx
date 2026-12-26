// Acting on the drawing of a session at rest (wake.ts, U3): it starts the session with no message, waits for the place to
// be drawn afresh and reaches the same element there with the new engine's handle, or reaches nothing and says so.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { input } from './actions';
import { usePaneRosters } from './pane-roster';
import { letGoAll } from './held-panes';
import { invalidateSession, resetSurfaceRegistry, useSurfaceAnswers } from './registry';
import { connectEngineSurface } from './site';
import { closeRestingPane, SurfaceSite } from './SurfaceSite';
import type { SurfaceNode } from './tree';
import { PANE_BACK_MS, REDRAW_MS, WAKE_MS } from './wake';

const ID = 'app-rest' as AppSessionId;
const PLUGIN = 'g-mod';
const button = (handle: number, label = 'Go', key = 'go') => ({ type: 'Button', props: { key, label }, press: { plugin: PLUGIN, handle } });
const field = (handle: number, value = '') => ({ type: 'Input', props: { key: 'name', label: 'Name', value }, press: { plugin: PLUGIN, handle } });
const select = (handle: number, values: string[]) => ({ type: 'Select', props: { key: 'pick', label: 'Pick', options: values.map((value) => ({ value })) }, press: { plugin: PLUGIN, handle } });
const drawn = (...children: unknown[]) => ({ tree: { type: 'Box', props: {}, children }, props: {}, rewritten: false, hooked: true });

const ANSWERS = {
  'session.ui.render': () => next,
  'session.acquire': { status: 'ready' },
  'session.ui.press': { handled: true, element: 'press' },
  'session.ui.input': { handled: true, element: 'input', value: null },
  'session.ui.select': { handled: true, element: 'select', value: null },
  'session.ui.scroll': { moved: true, offset: 0, deny: null, followEnd: false },
  'session.ui.focus': { moved: true, element: null, deny: null },
};
let fake: FakeClient;
let disconnect: () => void;
let next: unknown;
let launch = 0;
const attach = (on: boolean) => {
  if (on) launch += 1;
  act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: on ? { ...status(ID), launchId: `launch-${launch}`, uiSurface: { clientId: 'maws-main' } } : status(ID, { process: 'exited' }) }, TEST_MACHINE));
};
const said = () => useNotices.getState().notices.map((notice) => notice.text);
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const Band = () => <SurfaceSite appSessionId={ID} component="AbovePrompt" instanceId="above-prompt" props={{ isWorking: false }} client={fake.client} />;
// a band drawn by an engine that has since gone
async function rest(first: unknown) {
  next = first;
  attach(true);
  const view = render(<Band />);
  await later(0);
  attach(false);
  return view;
}
const wake = async (drawing: unknown) => {
  next = drawing;
  attach(true);
  await later(0);
};
// one command answered otherwise than ANSWERS says
const instead = (name: string, answer: () => Promise<unknown>) => {
  const { invoke } = fake.client;
  fake.client.invoke = ((asked: string, ...rest: unknown[]) => (asked === name ? answer() : (invoke as (...all: unknown[]) => unknown)(asked, ...rest))) as typeof invoke;
};

beforeEach(() => {
  vi.useFakeTimers();
  resetSurfaceRegistry();
  useSessions.setState({ engine: new Map() });
  useNotices.setState({ notices: [] });
  usePaneRosters.setState({ rosters: new Map() });
  letGoAll(null);
  fake = fakeClient(ANSWERS);
  disconnect = connectEngineSurface(fake.client);
});
afterEach(() => {
  act(() => fake.event('session.removed', { appSessionId: ID, revision: 1 }));
  disconnect();
  cleanup();
  vi.useRealTimers();
});

describe('acting on a resting drawing', () => {
  it('a press starts the session with no message, shows it, and goes once to the same button by its new handle', async () => {
    await rest(drawn(button(1)));
    const go = screen.getByRole('button', { name: 'Go' });
    fireEvent.click(go);
    fireEvent.click(go);
    expect(fake.invoked('session.acquire')).toEqual([{ appSessionId: ID, reason: 'read', options: { requireEmptyMessage: true } }]);
    expect(screen.getByText('Starting…')).toBeTruthy();
    await later(0);
    expect(fake.invoked('session.ui.press')).toEqual([]);
    await wake(drawn({ type: 'Text', children: ['moved'] }, button(41)));
    expect(fake.invoked('session.ui.press')).toEqual([{ appSessionId: ID, plugin: PLUGIN, handle: 41, key: 'go' }]);
    expect(screen.queryByText('Starting…')).toBeNull();
    expect(said()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await later(0);
    expect(fake.invoked('session.ui.press')).toHaveLength(2);
    expect(fake.invoked('session.acquire')).toHaveLength(1);
  });

  it('a toggle that now reads the opposite is not pressed, nor one of two alike, and it says so', async () => {
    await rest(drawn(button(1, 'Pause')));
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await wake(drawn(button(2, 'Resume')));
    await later(REDRAW_MS);
    expect(fake.invoked('session.ui.press')).toEqual([]);
    expect(said()).toEqual(['Nothing was pressed. The mod has drawn this differently since the session started']);
    attach(false);
    useNotices.setState({ notices: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await wake(drawn(button(3, 'Resume'), button(4, 'Resume')));
    await later(REDRAW_MS);
    expect(fake.invoked('session.ui.press')).toEqual([]);
    expect(said()).toHaveLength(1);
  });

  it('a button the mod draws a moment later is still pressed', async () => {
    await rest(drawn(button(1)));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await wake(drawn({ type: 'Text', children: ['reading'] }));
    next = drawn(button(9));
    act(() => fake.event('session.eventBatch', { appSessionId: ID, events: [{ kind: 'plugin.invalidate', event: 'ui.render' }] }));
    await later(0);
    expect(fake.invoked('session.ui.press')).toMatchObject([{ handle: 9 }]);
    await later(REDRAW_MS);
    expect(said()).toEqual([]);
  });

  it('a folder not trusted any more: the session’s own card asks, and it says so', async () => {
    instead('session.acquire', async () => ({ ok: true, value: { status: 'needs_trust', trust: { status: 'undecided', directory: '/w' } } }));
    await rest(drawn(button(1)));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await later(0);
    expect(said()).toEqual(['Nothing was pressed. Trust this folder in the session to continue']);
    expect(screen.queryByText('Starting…')).toBeNull();
  });

  it('a session that starts too late presses nothing, then or later', async () => {
    instead('session.acquire', () => new Promise(() => {}));
    await rest(drawn(button(1)));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await later(WAKE_MS);
    expect(said()).toEqual(['Nothing was pressed. The session did not start in time']);
    await wake(drawn(button(5)));
    await later(REDRAW_MS);
    expect(fake.invoked('session.ui.press')).toEqual([]);
  });

  it('an engine that stops before it drew takes the press with it: the next start presses nothing', async () => {
    await rest(drawn(button(1)));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    instead('session.ui.render', () => new Promise(() => {})); // asked, never drawn
    attach(true);
    await later(1000);
    attach(false);
    expect(said()).toEqual(['Nothing was pressed. The session stopped again']);
  });

  it('reaches the place though the person has gone to another session meanwhile', async () => {
    const view = await rest(drawn(button(1)));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    view.unmount();
    await wake(drawn(button(6)));
    await later(1000);
    expect(fake.invoked('session.ui.press')).toMatchObject([{ handle: 6 }]);
    expect(fake.invoked('session.ui.render').at(-1)).toMatchObject({ component: 'AbovePrompt', instanceId: 'above-prompt', props: { isWorking: false } });
  });

  it('a pick goes only where its option is still offered', async () => {
    await rest(drawn(select(1, ['a', 'b'])));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b' } });
    await wake(drawn(select(2, ['a', 'b', 'c'])));
    expect(fake.invoked('session.ui.select')).toMatchObject([{ handle: 2, value: 'b' }]);
    attach(false);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'c' } });
    await wake(drawn(select(3, ['a'])));
    await later(REDRAW_MS);
    expect(fake.invoked('session.ui.select')).toHaveLength(1);
    expect(said()).toEqual(['Nothing was picked. The mod has drawn this differently since the session started']);
  });
});

const restingField = () => (useSurfaceAnswers.getState().resting.get(`${ID}\u0000AbovePrompt\u0000above-prompt`)!.tree as unknown as { children: [Extract<SurfaceNode, { type: 'Input' }>] }).children[0];

describe('typing in a resting drawing', () => {
  const site = () => ({ appSessionId: ID, component: 'AbovePrompt', instanceId: 'above-prompt', client: fake.client }) as const;

  it('wakes nothing, and the field’s last text goes to the next engine, then the submit', async () => {
    await rest(drawn(field(1)));
    const { press } = restingField();
    const results = [input(site(), press, 'name', 'change', 'a'), input(site(), press, 'name', 'change', 'ab')];
    await later(0);
    expect(fake.invoked('session.acquire')).toEqual([]);
    expect(await results[0]).toBe(false);
    void input(site(), press, 'name', 'submit', 'ab');
    results.push(input(site(), press, 'name', 'change', 'abc')); // typed on after Enter
    expect(fake.invoked('session.acquire')).toHaveLength(1);
    await wake(drawn(field(7)));
    await later(0);
    expect(fake.invoked('session.ui.input').map((i) => { const { handle, kind, value } = i as Record<string, unknown>; return [handle, kind, value]; })).toEqual([[7, 'change', 'ab'], [7, 'submit', 'ab'], [7, 'change', 'abc']]);
    expect(await Promise.all(results)).toEqual([false, true, true]);
  });

  it('typed on the screen without a pause, all of it goes in one change; refused, the field shows what the mod draws now', async () => {
    await rest(drawn(field(1)));
    const box = () => screen.getByRole('textbox') as HTMLInputElement;
    for (const value of ['a', 'ab', 'abc']) fireEvent.change(box(), { target: { value } });
    await wake(drawn(field(7)));
    next = drawn(field(7, 'abc'));
    await later(500);
    expect([fake.invoked('session.ui.input'), box().value]).toMatchObject([[{ handle: 7, kind: 'change', value: 'abc' }], 'abc']);
    attach(false);
    await later(0);
    fireEvent.change(box(), { target: { value: 'abcd' } });
    await wake(drawn(field(9, 'theirs')));
    await later(4000);
    expect([fake.invoked('session.ui.input').length, box().value]).toEqual([1, 'theirs']);
  });

  it('keeps the words in the drawing when its place goes off screen, and shows them on return', async () => {
    const view = await rest(drawn(field(1, 'old')));
    void input(site(), restingField().press, 'name', 'change', 'typed');
    view.unmount();
    render(<Band />);
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('typed');
    await wake(drawn(field(8, 'old')));
    expect(fake.invoked('session.ui.input')).toMatchObject([{ handle: 8, kind: 'change', value: 'typed' }]);
  });

  it('a field whose drawn value is another now takes no typed text and no submit', async () => {
    await rest(drawn(field(1, '•••')));
    const { press } = restingField();
    const typed = input(site(), press, 'name', 'change', '•••d');
    const submitted = input(site(), press, 'name', 'submit', '•••d');
    await wake(drawn(field(2, '')));
    await later(REDRAW_MS);
    expect(await Promise.all([typed, submitted])).toEqual([false, false]);
    expect(fake.invoked('session.ui.input')).toEqual([]);
    expect(said()).toEqual(['Nothing was sent. The field has changed since the session started, so type it again']);
  });
});

describe('what is said of an act that did not go as asked', () => {
  it('a Save goes only with the words typed before it', async () => {
    await rest(drawn(field(1, '•••'), button(2, 'Save')));
    const typed = input({ appSessionId: ID, component: 'AbovePrompt', instanceId: 'above-prompt', client: fake.client }, restingField().press, 'name', 'change', '•••d');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await wake(drawn(field(3, ''), button(4, 'Save')));
    await later(REDRAW_MS);
    expect([fake.invoked('session.ui.input'), fake.invoked('session.ui.press'), await typed]).toEqual([[], [], false]);
    expect(said()).toEqual(['Nothing was pressed. The field has changed since the session started, so type it again']);
  });

  it('a press sent and never answered is not called unpressed', async () => {
    instead('session.ui.press', async () => ({ ok: false, error: { code: 'timeout', message: 'no' } }));
    await rest(drawn(button(1)));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await wake(drawn(button(2)));
    expect(said()).toEqual(['It is not known whether that was pressed: the session did not answer']);
  });

  const site = () => ({ appSessionId: ID, component: 'AbovePrompt', instanceId: 'above-prompt', client: fake.client }) as const;

  it('a Save whose field is still on its way is the person’s to take back, and goes by the drawing of its own turn', async () => {
    let arrived!: (value: unknown) => void;
    instead('session.ui.input', () => new Promise((resolve) => (arrived = resolve)));
    await rest(drawn(field(1), button(2, 'Save')));
    void input(site(), restingField().press, 'name', 'change', 'ab');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await wake(drawn(field(3), button(4, 'Save')));
    next = drawn(field(5, 'ab'), button(6, 'Save'));
    act(() => fake.event('session.eventBatch', { appSessionId: ID, events: [{ kind: 'plugin.invalidate', event: 'ui.render' }] }));
    await later(0);
    arrived({ ok: true, value: { handled: true, element: 'input', value: null } });
    await later(0);
    expect(fake.invoked('session.ui.press')).toMatchObject([{ handle: 6 }]);
    attach(false);
    void input(site(), restingField().press, 'name', 'change', 'abc');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await wake(drawn(field(7, 'ab'), button(8, 'Save'), button(9, 'Cancel', 'cancel')));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    arrived({ ok: true, value: { handled: true, element: 'input', value: null } });
    await later(0);
    expect(fake.invoked('session.ui.press').slice(1)).toMatchObject([{ handle: 9 }]);
  });

  it('what the person does on the fresh drawing takes the place of an act still waiting for its button', async () => {
    await rest(drawn(button(1)));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await wake(drawn(button(2, 'Cancel', 'cancel')));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    next = drawn(button(3));
    act(() => fake.event('session.eventBatch', { appSessionId: ID, events: [{ kind: 'plugin.invalidate', event: 'ui.render' }] }));
    await later(REDRAW_MS);
    expect(fake.invoked('session.ui.press')).toMatchObject([{ key: 'cancel' }]);
  });

  it('words typed at rest reach their field though its place is off screen when the session starts', async () => {
    const view = await rest(drawn(field(1)));
    void input(site(), restingField().press, 'name', 'change', 'ab');
    view.unmount();
    await wake(drawn(field(2)));
    await later(1000);
    expect(fake.invoked('session.ui.input')).toMatchObject([{ handle: 2, value: 'ab' }]);
  });

  it('words typed at rest reach their field though the engine first asked for its place stopped before it drew', async () => {
    const view = await rest(drawn(field(1)));
    void input(site(), restingField().press, 'name', 'change', 'ab');
    view.unmount();
    const { invoke } = fake.client;
    instead('session.ui.render', () => new Promise(() => {}));
    await wake(drawn(field(2)));
    await later(1000);
    attach(false);
    fake.client.invoke = invoke;
    await wake(drawn(field(3)));
    await later(1000);
    expect(fake.invoked('session.ui.input')).toMatchObject([{ handle: 3, value: 'ab' }]);
  });

  it('a card is another button when its picture is, whatever its words', async () => {
    const png = (last: string) => `iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAA${last}`;
    const card = (handle: number, picture: string) => ({ ...button(handle, 'Card'), children: [{ type: 'Image', props: { source: { png: picture }, columns: 4, rows: 2, alt: 'picture' } }] });
    await rest(drawn(card(1, png('AAAA'))));
    fireEvent.click(screen.getByRole('button', { name: 'Card' }));
    await wake(drawn(card(2, png('BBBB'))));
    await later(REDRAW_MS);
    expect(fake.invoked('session.ui.press')).toEqual([]);
  });

  it('a card is another button when its words are, whatever its label', async () => {
    const card = (handle: number, words: string) => ({ ...button(handle, 'Card'), children: [{ type: 'Text', children: [words] }] });
    await rest(drawn(card(1, 'On')));
    fireEvent.click(screen.getByRole('button', { name: 'Card' }));
    await wake(drawn(card(2, 'Off')));
    await later(REDRAW_MS);
    expect(fake.invoked('session.ui.press')).toEqual([]);
  });
});

describe('a pane at rest', () => {
  const PANES = { panes: [{ id: 'pane', plugin: PLUGIN, title: 'Pane' }], shownId: null, focusedId: null, focusRequestedId: null } as never;
  const roster = (there: boolean) => act(() => usePaneRosters.setState({ rosters: there ? new Map([[ID, PANES]]) : new Map() }));
  async function restPane() {
    next = drawn(button(1));
    attach(true);
    roster(true);
    const view = render(<SurfaceSite appSessionId={ID} component="Pane" instanceId="pane" props={{ title: 'Pane' }} client={fake.client} />);
    await later(0);
    attach(false);
    roster(false);
    view.unmount();
    render(<SurfaceSite appSessionId={ID} component="Pane" instanceId="pane" props={{ title: 'Pane' }} asking={false} engine={<p>at rest</p>} client={fake.client} />);
  }

  it('shows what was drawn, or its own line where nothing is kept', async () => {
    await restPane();
    expect(screen.getByRole('button', { name: 'Go' })).toBeTruthy();
    act(() => closeRestingPane(ID, 'pane'));
    expect(screen.getByText('at rest')).toBeTruthy();
  });

  it('is pressed once the mod opens it again', async () => {
    await restPane();
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await wake({ ...drawn(), tree: { type: 'engine', ref: 0 } }); // it draws nothing there before
    await later(4000);
    expect(fake.invoked('session.ui.press')).toEqual([]);
    next = drawn(button(2));
    roster(true);
    act(() => invalidateSession(ID));
    await later(1000);
    expect(fake.invoked('session.ui.press')).toMatchObject([{ handle: 2 }]);
  });

  it('is pressed though no mod opens it, where the mod draws it all the same', async () => {
    await restPane();
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await wake(drawn(button(2)));
    await later(1000);
    expect(fake.invoked('session.ui.press')).toMatchObject([{ handle: 2 }]);
    await later(PANE_BACK_MS);
    expect(said()).toEqual([]);
  });

  it('takes the words typed there and then the press, though no mod opens it and its tab is off screen by then', async () => {
    next = drawn(field(1), button(2));
    attach(true);
    roster(true);
    const view = render(<SurfaceSite appSessionId={ID} component="Pane" instanceId="pane" props={{ title: 'Pane' }} client={fake.client} />);
    await later(0);
    attach(false);
    roster(false);
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    view.unmount();
    let typed!: () => void;
    instead('session.ui.input', () => new Promise((resolve) => (typed = () => resolve({ ok: true, value: { handled: true, element: 'input', value: null } }))));
    await wake(drawn(field(3), button(4)));
    await later(1000);
    typed();
    await later(1000);
    expect(fake.invoked('session.ui.press')).toMatchObject([{ handle: 4 }]);
    expect(said()).toEqual([]);
  });

  it('that the mod neither opens again nor draws says so', async () => {
    await restPane();
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    await wake({ ...drawn(), tree: { type: 'engine', ref: 0 } });
    await later(PANE_BACK_MS);
    expect(said()).toEqual([`Nothing was pressed. ${PLUGIN} has not opened this pane again`]);
  });
});
