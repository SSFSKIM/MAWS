// One live body per tab in view (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 1 and 9): the main area and the
// right sidebar as the shell places them, a tool and a conversation whose mounts are counted. A move re-parents the body
// and mounts nothing; what is not in view is not mounted. That a native page and a terminal survive it is the app's own
// proof (M1's probe); happy-dom has no `moveBefore`, so the move here is the fallback unless a case adds one.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { registerSlot, resetSlots } from '../app/slots';
import { queryClient } from '../ipc/query';
import { MainArea } from '../main/MainArea';
import { panelHost, registerPanelTool } from '../panel/host';
import { PanelHost } from '../panel/PanelHost';
import { PanelRegion } from '../panel/PanelRegion';
import type { PanelToolContext } from '../panel/tool';
import { useLayout } from '../stores/layout';
import { chatId, type Place } from '../stores/spaces';
import { fail, installFakeMain, ok } from '../test-support/code';
import { A, B, probeTool, resetPanelStores, type ProbeState } from '../test-support/panel';
import { carry, TabBodies } from './tab-bodies';

const layout = () => useLayout.getState();

// Mounts and unmounts by what a body draws: a tool's instance, or a conversation.
const mounts = new Map<string, number>();
const unmounts = new Map<string, number>();
const count = (map: Map<string, number>, id: string) => map.set(id, (map.get(id) ?? 0) + 1);
const counted = (id: string) => [mounts.get(id) ?? 0, unmounts.get(id) ?? 0];
function useCounted(id: string): void {
  useLayoutEffect(() => {
    count(mounts, id);
    return () => void count(unmounts, id);
  }, [id]);
}

function ToolBody({ state, ctx }: { state: ProbeState; ctx: PanelToolContext }) {
  useCounted(state.id);
  return <div data-testid={state.id} data-visible={ctx.visible} style={{ overflow: 'auto' }}><input aria-label={state.id} /></div>;
}
function Conversation({ appSessionId }: { appSessionId: AppSessionId }) {
  useCounted(appSessionId);
  return <div data-testid={`chat ${appSessionId}`} />;
}

const body = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const regionOf = (id: string) => body(id)?.closest<HTMLElement>('[data-region]')?.dataset.region ?? null;
const paneOf = (id: string) => body(id)?.closest<HTMLElement>('[data-pane]')?.dataset.pane ?? null;

let off: () => void;
beforeEach(() => {
  resetPanelStores();
  mounts.clear();
  unmounts.clear();
  installFakeMain((name) => (name === 'layout.get' ? ok({ value: null }) : name === 'layout.set' ? ok() : fail(`not answered here: ${name}`)));
  off = registerPanelTool(probeTool('terminal', { render: ToolBody }).tool);
  registerSlot('panelHost', PanelHost);
  registerSlot('composer', Conversation);
  render(
    <QueryClientProvider client={queryClient}>
      <TabBodies>
        <div data-region="main" className="flex"><MainArea /></div>
        <PanelRegion />
      </TabBodies>
    </QueryClientProvider>,
  );
});
afterEach(() => {
  cleanup();
  resetSlots();
  off();
});

const add = (pin = false) => {
  let id = '';
  act(() => void (id = panelHost.addTool('terminal', { appSessionId: A, pin })));
  return id;
};
const move = (id: string, to: Place) => act(() => void layout().moveTo(id, to));

describe('a body whose tab moves', () => {
  it('is the same mounted body right → main → right → main, what is typed in it standing', () => {
    const id = add();
    expect(regionOf(id)).toBe('panel');
    const element = body(id)!;
    element.querySelector('input')!.value = 'half a word';
    for (const [place, region] of [['main', 'main'], ['side', 'panel'], ['main', 'main']] as const) {
      move(id, { place });
      expect(regionOf(id)).toBe(region);
      expect(body(id)).toBe(element);
    }
    expect(counted(id)).toEqual([1, 0]);
    expect(element.querySelector('input')!.value).toBe('half a word');
    expect(document.querySelectorAll(`[data-testid="${id}"]`)).toHaveLength(1);
  });

  it('is the same into a second pane, across the panes, and as the split closes', () => {
    const id = add();
    move(id, { place: 'main', pane: 1, index: 0 });
    expect([paneOf(id), paneOf(`chat ${A}`)]).toEqual(['1', '0']);
    move(chatId(A), { place: 'main', pane: 1, index: 0 }); // the chat joins it: one pane again, the chat in front
    expect(layout().main.panes).toHaveLength(1);
    act(() => layout().activateTab(id));
    move(chatId(A), { place: 'main', pane: 1, index: 0 });
    expect([paneOf(id), paneOf(`chat ${A}`)]).toEqual(['0', '1']);
    expect(counted(A)[0] - counted(A)[1]).toBe(1);
    expect(document.querySelectorAll('[data-tab-body]')).toHaveLength(2);
  });

  it('is the same between the sidebar’s two groups', () => {
    const [one, two] = [add(), add()];
    const element = body(two)!;
    move(two, { place: 'side', group: 'lower' });
    expect(body(two)).toBe(element);
    expect(body(one), 'the other group shows the tab beside it').not.toBeNull();
    expect(counted(two)).toEqual([1, 0]);
  });

  it('is a conversation’s too: the chat, and another session’s as a guest, each once', () => {
    const id = add();
    act(() => layout().openSession(B, { here: true }));
    expect(regionOf(`chat ${B}`)).toBe('main');
    const element = body(`chat ${B}`)!;
    move(chatId(B), { place: 'side' });
    expect([regionOf(`chat ${B}`), body(`chat ${B}`)]).toEqual(['panel', element]);
    expect(counted(B)).toEqual([1, 0]);
    expect(element.closest<HTMLElement>('[data-pane]')?.dataset.pane, 'a boundary of its own, as a pane is').toBe('side');
    expect(body(id), 'behind it now').toBeNull();
  });

  it('knows whether its place is on screen as the place changes', () => {
    const id = add();
    act(() => layout().setPanel({ collapsed: true }));
    expect(body(id)?.dataset.visible ?? 'false').toBe('false');
    act(() => layout().setPanel({ collapsed: false }));
    expect(body(id)!.dataset.visible).toBe('true');
    move(id, { place: 'main' });
    act(() => layout().setPanel({ collapsed: true }));
    expect(body(id)!.dataset.visible, 'in the main area the sidebar hides nothing').toBe('true');
  });
});

// Binding 9: an unshown space keeps no more mounted than an unshown tab did
describe('a body no longer in view', () => {
  it('goes when another tab comes in front of it, and is made anew when its tab comes back', () => {
    const [one, two] = [add(), add()];
    expect([body(one), regionOf(two)]).toEqual([null, 'panel']);
    expect(counted(one)).toEqual([1, 1]);
    act(() => layout().revealTab(A, one));
    expect([regionOf(one), body(two)]).toEqual(['panel', null]);
    expect(counted(one)).toEqual([2, 1]);
  });

  it('goes with its space, and nothing of it stays in the document', () => {
    const id = add();
    act(() => layout().goTo(B));
    expect([body(id), body(`chat ${A}`), regionOf(`chat ${B}`)]).toEqual([null, null, 'main']);
    expect(document.querySelectorAll('[data-tab-body]')).toHaveLength(1);
    act(() => layout().goTo(A));
    expect([regionOf(id), regionOf(`chat ${A}`), body(`chat ${B}`)]).toEqual(['panel', 'main', null]);
    expect(counted(id)).toEqual([2, 1]);
  });

  it('a tool shown in every session keeps its one body from space to space', () => {
    const id = add(true);
    const element = body(id)!;
    act(() => layout().goTo(B));
    expect([body(id), regionOf(id)]).toEqual([element, 'panel']);
    expect(counted(id)).toEqual([1, 0]);
  });
});

describe('carrying a body’s element', () => {
  const scene = () => {
    const [from, to, host, scroller] = [0, 1, 2, 3].map(() => document.createElement('div'));
    document.body.append(from, to);
    from.append(host);
    host.append(scroller);
    scroller.scrollTop = 340;
    scroller.scrollLeft = 12;
    // what a browser does to an element that changes parent
    const drops = (node: Node) => {
      Element.prototype.append.call(to, node);
      scroller.scrollTop = 0;
      scroller.scrollLeft = 0;
    };
    return { to, host, scroller, drops };
  };
  afterEach(() => document.body.replaceChildren());

  it('puts its scroll back, which the browser drops', () => {
    const { to, host, scroller, drops } = scene();
    to.append = vi.fn(drops) as never;
    carry(host, to);
    expect(to.append).toHaveBeenCalledExactlyOnceWith(host);
    expect([host.parentElement, scroller.scrollTop, scroller.scrollLeft]).toEqual([to, 340, 12]);
  });

  it('goes over with `moveBefore` where the browser has it, and takes the scroll by hand still', () => {
    const { to, host, scroller, drops } = scene();
    const moveBefore = vi.fn((node: Node) => drops(node));
    Object.assign(to, { moveBefore, append: vi.fn() });
    carry(host, to);
    expect(moveBefore).toHaveBeenCalledExactlyOnceWith(host, null);
    expect(to.append).not.toHaveBeenCalled();
    expect(scroller.scrollTop).toBe(340);
  });

  // The text above wraps onto more lines in a narrower place, so the offset alone would show what came before
  it.each([['auto', 400], ['none', 340]])('keeps the block that was read at the top where the new place wraps the text otherwise (overflow-anchor: %s)', (anchor, expected) => {
    const { to, host, scroller, drops } = scene();
    scroller.style.setProperty('overflow-anchor', anchor);
    const block = scroller.appendChild(document.createElement('p'));
    let start = 330; // from the scroller's own start; it is read ten pixels in
    block.getBoundingClientRect = () => ({ top: start - scroller.scrollTop, bottom: start + 80 - scroller.scrollTop, height: 80 }) as DOMRect;
    scroller.getBoundingClientRect = () => ({ top: 0, bottom: 500, height: 500 }) as DOMRect;
    const moveBefore = vi.fn((node: Node) => {
      drops(node);
      start = 390;
    });
    Object.assign(to, { moveBefore });
    carry(host, to);
    expect(scroller.scrollTop).toBe(expected);
  });

  it('a body not in the document yet is appended, since `moveBefore` refuses it', () => {
    const { to } = scene();
    const fresh = document.createElement('div');
    const moveBefore = vi.fn();
    Object.assign(to, { moveBefore });
    carry(fresh, to);
    expect(moveBefore).not.toHaveBeenCalled();
    expect(fresh.parentElement).toBe(to);
  });

  it('does nothing where it is already', () => {
    const { host } = scene();
    const at = host.parentElement!;
    const append = vi.spyOn(at, 'append');
    carry(host, at);
    expect(append).not.toHaveBeenCalled();
  });
});
