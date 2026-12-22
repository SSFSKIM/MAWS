// @vitest-environment happy-dom
// Mod client repair, U4: a mounted transcript's right-click menu and the rows its mods place, over a session attached as
// the engine's surface: MAWS's own acts at once, the mods' rows as they arrive, what the engine is told was clicked, a
// pick as a press, and the same at rest.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlacedRow, RenderAnswer } from '@shared/engine/surface';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../../test/support/builders';
import { at } from '../../../../../../test/support/machine';
import { placeRows, usePlaced } from '../../../engine-surface/placed';
import { resetSurfaceRegistry } from '../../../engine-surface/registry';
import { parseTree } from '../../../engine-surface/tree';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore } from '../../../stores/transcript';
import { deferred, installFakeMain, ok } from '../../../test-support/code';
import { BASH_RESULT, builder } from '../../model/test-events';
import type { TranscriptSource } from '../../source/types';
import { Transcript } from '../Transcript';
import { menuInstance, modMenuRows } from './mod-rows';

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 4000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

type Ask = { component: string; instanceId: string; props: Record<string, unknown> };
const ENGINE = (props: Record<string, unknown>): RenderAnswer => ({ tree: { type: 'engine', ref: 1 }, props, rewritten: false, hooked: true });
const button = (key: string, handle: number, label: string, detail?: string) => ({
  type: 'Button', props: { key, label: detail === undefined ? label : `${label} ${detail}` }, press: { plugin: 'p', handle },
  ...(detail !== undefined && { children: [`${label} `, { type: 'Text', props: { dimColor: true }, children: [detail] }] }),
});
const drawing = (...children: unknown[]): RenderAnswer => ({ tree: { type: 'Box', props: {}, children }, props: {}, rewritten: false, hooked: true });

let main: ReturnType<typeof installFakeMain>;
let menu: () => RenderAnswer | Promise<RenderAnswer>;
let KEY: AppSessionId;
let n = 0;
beforeEach(() => {
  resetSurfaceRegistry();
  usePlaced.setState(new Map(), true);
  KEY = at(`App-menu-${++n}` as AppSessionId);
  menu = () => ({ ...ENGINE({}), hooked: false });
  main = installFakeMain(async (name, input) => {
    if (name === 'session.ui.press') return ok({ handled: true });
    if (name !== 'session.ui.render' && name !== 'session.ui.renderSite') return ok({ activities: [] });
    const ask = input as unknown as Ask;
    if (ask.component === 'ContextMenu') return ok(await menu());
    if (ask.component === 'Placed') return ok(drawing({ type: 'Text', props: {}, children: [`placed ${String(ask.props.id)}`] }));
    return ok(ENGINE(ask.props));
  });
  useSessions.setState({ engine: new Map([[KEY, { ...status(KEY), uiSurface: { clientId: 'maws-main' } }]]) });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(() => Promise.resolve()) }, configurable: true });
});
afterEach(() => {
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  useSessions.setState({ engine: new Map() });
  resetSurfaceRegistry();
  delete (window as { maws?: unknown }).maws;
});

const menuAsks = () => main.calls.filter((call) => call.name === 'session.ui.renderSite' && call.input.component === 'ContextMenu').map((call) => call.input as unknown as Ask);
function session(): SessionEvent[] {
  const b = builder();
  b.turn('u1', 'Tidy the notes');
  b.toolUse('t1', 'Bash', { command: 'ls notes', description: 'List the notes' });
  b.result('t1', 'a.md', { structured: BASH_RESULT('a.md') });
  b.text('f1', 0, 'See [the page](https://example.com/notes) and `code`.');
  b.end(['u1']);
  return b.events;
}
async function open(events = session(), acts?: 'none') {
  const source: TranscriptSource = { key: KEY, subscribe: () => () => {}, snapshot: () => Promise.resolve(events) };
  const view = render(<Transcript source={source} variant="session" className="h-full" acts={acts} />);
  await waitFor(() => expect(view.container.querySelector('[data-kind="assistant_text"]')).not.toBeNull());
  return view;
}
const click = (element: Element) => {
  fireEvent.pointerDown(element, { button: 2, clientX: 10, clientY: 10 });
  fireEvent.contextMenu(element, { button: 2, clientX: 10, clientY: 10 });
};
const items = () => screen.queryAllByRole('menuitem').map((item) => item.textContent);

describe('the transcript’s menu', () => {
  it('opens at once with MAWS’s own acts, and a mod’s row joins them beside its box, its second line under the first', async () => {
    const answered = deferred<RenderAnswer>();
    menu = () => answered.promise;
    const view = await open();
    click(view.container.querySelector('[data-kind="user"] [data-user-content] p')!);
    expect(items()).toEqual(['Copy message', 'Edit message']);
    const own = screen.getAllByRole('menuitem');
    await act(async () => answered.resolve(drawing(button('keep', 7, 'Keep this', 'in the notebook'))));
    await waitFor(() => expect(items()).toEqual(['Copy message', 'Edit message', 'Keep thisin the notebook']));
    expect(screen.getAllByRole('menuitem').slice(0, 2)).toEqual(own);
    expect(screen.getByText('in the notebook').closest('[data-mod-rows]')?.className).toContain('absolute');
    expect(menuAsks()).toMatchObject([{ props: { row: { component: 'UserMessage', requestId: 'u1' } } }]);
    expect(menuAsks()[0]!.instanceId).toBe(menuInstance(menuAsks()[0]!.props));
    fireEvent.click(screen.getByText('Keep this'));
    await waitFor(() => expect(main.callsOf('session.ui.press')).toMatchObject([{ plugin: 'p', handle: 7, key: 'keep' }]));
    expect(items()).toEqual([]);
  });

  it('names the link under the pointer as the engine does, and offers MAWS’s acts on it first', async () => {
    const view = await open();
    click(view.container.querySelector('a[href]')!);
    expect(items()).toEqual(['Open link', 'Copy link', 'Copy message']);
    await waitFor(() => expect(menuAsks()).toHaveLength(1));
    expect(menuAsks()[0]!.props).toEqual({ row: { component: 'AssistantMessage', requestId: 'f1-u0' }, link: { href: 'https://example.com/notes', text: 'the page' } });
    fireEvent.click(screen.getByText('Copy link'));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://example.com/notes');
  });

  it('names code within a line, and stays closed where the person types', async () => {
    const view = await open();
    click(view.container.querySelector('[data-kind="assistant_text"] code')!);
    await waitFor(() => expect(menuAsks()).toHaveLength(1));
    expect(menuAsks()[0]!.props.code).toEqual({ text: 'code', isBlock: false });
  });

  it('shows a resting session the rows its mods last gave for the same thing', async () => {
    menu = () => drawing(button('keep', 7, 'Keep this'));
    const view = await open();
    const bubble = view.container.querySelector('[data-kind="user"] [data-user-content] p')!;
    click(bubble);
    await waitFor(() => expect(items()).toContain('Keep this'));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(items()).toEqual([]));
    const { restSession } = await import('../../../engine-surface/registry');
    act(() => {
      useSessions.setState({ engine: new Map([[KEY, { ...status(KEY), process: 'exited' }]]) });
      restSession(KEY);
    });
    click(bubble);
    expect(items()).toContain('Keep this');
    // drawn in the same pass as the menu's box, whose place is not known yet
    await waitFor(() => expect(screen.getByText('Keep this').closest<HTMLElement>('[data-mod-rows]')!.style.visibility).toBe(''));
    expect(menuAsks()).toHaveLength(1);
  });
});

describe('the rows of a drawing', () => {
  it('are its Buttons with words and its https links, in order', () => {
    const tree = parseTree(drawing({ type: 'Text', props: {}, children: ['a heading'] }, button('a', 1, 'First', 'second line'), button('b', 2, '  '),
      { type: 'Link', props: { href: 'https://example.com/' }, children: ['The page'] }, { type: 'Link', props: { href: 'http://example.com/' }, children: ['plain'] }).tree);
    expect(modMenuRows(tree)).toMatchObject([{ kind: 'press', label: 'First', detail: 'second line' }, { kind: 'link', label: 'The page', href: 'https://example.com/' }]);
  });
});

describe('a placed row in a mounted transcript', () => {
  it('is drawn after its message, asked by its two props, and goes when the engine takes it back', async () => {
    const view = await open();
    const row: PlacedRow = { plugin: 'p', id: 'summary', requestId: 'req-1', afterUuid: 'u1' };
    act(() => placeRows(KEY, [row]));
    await waitFor(() => expect(screen.getByText('placed summary')).toBeTruthy());
    const kinds = Array.from(view.container.querySelectorAll('[data-kind]'), (element) => element.getAttribute('data-kind')).filter((kind) => kind !== 'time');
    expect(kinds.slice(0, 2)).toEqual(['user', 'mod_row']);
    expect(main.calls.find((call) => call.input.component === 'Placed')?.input).toMatchObject({ instanceId: 'req-1', props: { id: 'summary', plugin: 'p' } });
    expect(within(view.container.querySelector<HTMLElement>('[data-kind="mod_row"]')!).getByText('placed summary')).toBeTruthy();
    act(() => placeRows(KEY, []));
    expect(view.container.querySelector('[data-kind="mod_row"]')).toBeNull();
  });

  it('is not drawn where the mount withholds what changes the session, nor are a mod’s rows in the menu', async () => {
    const view = await open(session(), 'none');
    act(() => placeRows(KEY, [{ plugin: 'p', id: 'summary', requestId: 'req-1', afterUuid: 'u1' }]));
    click(view.container.querySelector('[data-kind="user"] [data-user-content] p')!);
    expect(items()).toEqual(['Copy message']);
    expect(view.container.querySelector('[data-kind="mod_row"]')).toBeNull();
    expect(menuAsks()).toEqual([]);
  });
});
