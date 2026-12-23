// Beside the message box (the mod client repair, U4): which cells fit, how each is drawn, and when none is.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { resetSurfaceRegistry } from '../../engine-surface';
import { invalidateSession } from '../../engine-surface/registry';
import { useSessions } from '../../stores/sessions';
import { dockCard, resetDockedCards } from '../docked/registry';
import { besideCells, besideColumns, BesidePrompt } from './BesidePrompt';

const frames = vi.hoisted(() => [] as { sent: { type: string }[]; gone: boolean }[]);
vi.mock('../../client-frame/host', () => ({
  CodeFrame: class {
    frame = { sent: [] as { type: string }[], gone: false };
    constructor() {
      frames.push(this.frame);
    }
    send = (message: { type: string }) => this.frame.sent.push(message);
    handled = () => true;
    settled = () => Promise.resolve();
    end = () => void (this.frame.gone = true);
  },
}));

const BARE = 'app-beside' as AppSessionId;
const ID = at(BARE);
const cell = (plugin: string, words: string) => ({ type: 'Box', part: { plugin }, children: [{ type: 'Text', props: { size: 'title' }, children: [words] }] });

let fake: FakeClient;
beforeEach(() => {
  Object.defineProperty(window, 'maws', { configurable: true, get: () => fake?.client }); // what the sites' own client reads
  resetSurfaceRegistry();
  resetDockedCards();
  // a pane of 1000 by 600, its column 700 wide with the box's top at 480, and cells of 8 by 16
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.thread-column')) return new DOMRect(150, 480, 700, 110);
    if (this.matches('span[style*="1ch"]')) return new DOMRect(0, 0, 8, 16);
    if (this.matches('[data-beside-cell]')) return new DOMRect(0, 0, 80, 16);
    return new DOMRect(0, 0, 1000, 600);
  });
  fake = fakeClient({ 'session.ui.renderSite': () => ({ tree: { type: 'Box', children: [cell('one', '[one]'), cell('two', '[two]')] }, props: {}, rewritten: false, hooked: true, drawnBy: ['two', 'one'] }) });
  act(() => useSessions.getState().applyStatus({ appSessionId: ID, status: { ...status(BARE), appSessionId: ID, uiSurface: { clientId: 'maws-main' } } }, TEST_MACHINE));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const pane = () => render(<div><div><div className="thread-column" /></div><BesidePrompt appSessionId={ID} /></div>);

describe('beside the message box', () => {
  it('the cells stand side by side, one blank between two, and are left out from the first that does not fit', () => {
    expect(besideColumns([4, 5, 3], 14)).toEqual([0, 5, 11]);
    expect(besideColumns([4, 5, 3], 13)).toEqual([0, 5, null]);
    expect(besideColumns([4, 50, 3], 13)).toEqual([0, null, null]);
    expect(besideColumns([0, 4], 13)).toEqual([0, 0]); // one of no width takes no room
    expect(besideColumns([0, 4], 0)).toEqual([0, null]);
  });

  it('every Box is drawn on the code font’s cell and no Text in a size of its own', () => {
    expect(besideCells({ type: 'Box', props: {}, children: [{ type: 'Text', props: { size: 'title', bold: true }, children: ['a'] }] })).toEqual([
      { type: 'Box', props: { mono: true, flexShrink: 0 }, children: [{ type: 'Text', props: { bold: true }, children: ['a'] }] },
    ]);
  });

  it('the live drawings of several cells all run, drawn again or not', async () => {
    const live = (plugin: string) => ({ type: 'Client', props: { key: 'pet', module: 'pet.tsx' }, client: { plugin } });
    let tree: unknown = { type: 'Box', children: [live('one'), live('two')] };
    fake = fakeClient({
      'session.ui.renderSite': () => ({ tree, props: {}, rewritten: false, hooked: true, clientModules: { one: 'h', two: 'h' } }),
      'session.ui.clientModule': ({ plugin }: { plugin: string }) => ({ plugin, hash: 'h', runtime: 'r', modules: [], limits: { nodes: 9, depth: 9, chars: 9, values: 9, dataDepth: 9 }, files: [] }),
    });
    pane();
    await act(async () => {});
    expect(frames.map(({ sent, gone }) => [sent[0]?.type, gone])).toEqual([['mount', false], ['mount', false]]);
    tree = { type: 'Box', children: [live('one'), live('two'), { type: 'Text', children: ['more'] }] };
    act(() => invalidateSession(ID));
    await act(async () => {});
    expect(frames.map(({ gone }) => gone)).toEqual([false, false]);
    tree = { type: 'Box', children: [live('two')] };
    act(() => invalidateSession(ID));
    await act(async () => {});
    expect(frames.map(({ gone }) => gone)).toEqual([true, false]);
  });

  it('tells the mods the room there is, draws what fits unread and unpressable, and nothing while a card asks', async () => {
    const { container } = pane();
    await act(async () => {});
    expect(fake.invoked('session.ui.renderSite').at(-1)).toMatchObject({ component: 'BesidePrompt', instanceId: 'site:beside-prompt', props: { maxColumns: 17, floatRows: 14, floatColumns: 125, isWorking: false, view: {} } });
    const layer = container.querySelector<HTMLElement>('[data-beside-prompt]')!;
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    expect(layer.className).toContain('pointer-events-none');
    expect([...layer.children].map((each) => [each.textContent, (each as HTMLElement).style.visibility])).toEqual([['[one]', ''], ['[two]', 'hidden']]);
    let undock = () => {};
    act(() => void (undock = dockCard(ID, { id: 'card', render: () => null })));
    expect(layer.children).toHaveLength(0);
    act(() => undock());
    expect(layer.children).toHaveLength(2);
  });
});
