// The browser's view as a surface mounts it: its chrome's tips over a live page.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { resetSpawnTargets, useRemoteSpawn } from '../../sessions/spawn-target';
import { useMachines } from '../../stores/machines';
import type { MachineState } from '@shared/ipc/schema/machines';
import userEvent from '@testing-library/user-event';
import { browserTab, T1 } from '../../test-support/browser';
import { installFakeMain, ok } from '../../test-support/code';
import { openTab, setMachine } from './actions';
import { BROWSER_COPY } from './copy';
import { resetCovering } from './covering';
import { connectBrowser, resetBrowser } from './store';
import { BrowserView } from './View';

const MAIN_A = 'app-a' as AppSessionId; // main's bare id; the page's is its address
const A = at(MAIN_A);
const ROOM = { left: 0, top: 80, right: 1000, bottom: 980 }; // the page box, as the window lays it out

let main: ReturnType<typeof installFakeMain>;
let disconnect: () => void;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  resetBrowser();
  resetCovering();
  main = installFakeMain((name) => (name === 'browser.tabs.list' ? ok({ tabs: [browserTab(T1, MAIN_A)], selected: { [MAIN_A]: T1 } }) : ok()));
  disconnect = connectBrowser();
});
afterEach(() => {
  disconnect();
  cleanup();
  resetCovering();
  vi.restoreAllMocks();
});

// Board ticket 815, the medium review of fix wave 1: the chrome's tips open above it, never flipped onto the live page
// below, and a tip covers nothing: covering the page would freeze it and take its keyboard.
describe('the chrome’s tips', () => {
  it('open above the chrome and ask main for no cover, even where one would reach the page', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const r = this.matches('[data-radix-popper-content-wrapper]')
        ? { left: 100, top: 90, right: 400, bottom: 160 } // a tall tip over the page's top
        : this.matches('[data-browser-page-box], [data-browser-pane]')
          ? ROOM
          : { left: 0, top: 0, right: 0, bottom: 0 };
      return { ...r, x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top, toJSON: () => r } as DOMRect;
    });
    render(<BrowserView appSessionId={A} surface="main" browserTabId={T1} />);
    await settle();
    const back = within(document.querySelector<HTMLElement>('[data-browser-view="main"]')!).getByRole('button', { name: BROWSER_COPY.back });
    act(() => back.focus());
    const tip = await screen.findByRole('tooltip');
    expect(tip.closest('[data-side]')?.getAttribute('data-side')).toBe('top');
    await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await settle();
    expect(main.callsOf('browser.view.cover').filter((call) => call.covered === true)).toEqual([]);
  });
});

// RW9 F5: the browser of a chat set to start on another machine offers the person's own tabs, says nothing of an agent's,
// and says whose localhost a tab means, which the person can change
describe('a chat not started that is set to another machine', () => {
  const list = (over: object) =>
    installFakeMain((name) => {
      if (name === 'browser.tabs.list') return ok({ tabs: [browserTab(T1, MAIN_A, over)], selected: { [MAIN_A]: (over as { tabId?: string }).tabId ?? T1 } });
      if (name === 'session.capabilities') return ok({ browser: { available: false, reason: 'no engine here' } });
      return name === 'browser.tabs.open' ? ok({ tab: browserTab(T1, MAIN_A), reused: false }) : ok({ accepted: true });
    });
  beforeEach(() => {
    useMachines.setState({ machines: new Map([[OTHER_MACHINE, { name: 'mini', state: 'up' } as MachineState]]) });
    useRemoteSpawn.getState().choose(A, { machine: OTHER_MACHINE, name: 'mini', checkout: '/r', key: null, label: 'r', folder: { path: '/r', id: 'i', binding: 'f1.b' } });
  });
  afterEach(() => {
    resetSpawnTargets();
    useMachines.setState({ machines: new Map() });
  });
  const shown = async (over: object) => {
    main = list(over);
    render(<BrowserView appSessionId={A} surface="panel" />);
    await settle();
  };

  it('says nothing of an agent’s browser, which this Mac’s answer is not about', async () => {
    await shown({ url: 'https://example.com/' });
    expect(document.querySelector('[data-browser-agent-unavailable]')).toBeNull();
    act(() => resetSpawnTargets()); // this Mac's again: its own answer stands
    await settle();
    expect(document.querySelector('[data-browser-agent-unavailable]')).not.toBeNull();
  });

  it('marks a page of this Mac beside it, and lets the person change whose localhost the tab means', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    await shown({ url: 'http://localhost:3000/' });
    expect(document.querySelector('[data-forward-mark]')?.textContent).toBe('localhost of This Mac');
    await user.click(screen.getByRole('button', { name: BROWSER_COPY.options }));
    await user.click(await screen.findByRole('menuitem', { name: BROWSER_COPY.menu.localhost }));
    const choices = await screen.findAllByRole('menuitemradio');
    expect(choices.map((item) => [item.textContent, item.getAttribute('aria-checked')])).toEqual([['mini', 'false'], ['This Mac', 'true']]);
    act(() => choices[0]!.click());
    expect(main.callsOf('browser.tabs.setMachine')).toEqual([{ tabId: T1, machine: OTHER_MACHINE }]);
  });

  it('sets an empty tab to the machine the chat is set to before anything is opened in it, unless the person said which, and leaves a used tab as it was', async () => {
    const tab = { tabId: 'b_00000000000b', url: '', machine: undefined };
    await shown(tab);
    const set = () => main.callsOf('browser.tabs.setMachine');
    expect(set()).toEqual([{ tabId: tab.tabId, machine: OTHER_MACHINE }]);
    for (const over of [{ ...tab, machine: OTHER_MACHINE }, { url: 'https://example.com/' }]) {
      cleanup();
      resetBrowser();
      await shown(over);
      expect(set()).toEqual([]);
    }
    setMachine(tab.tabId, TEST_MACHINE);
    cleanup();
    resetBrowser();
    await shown({ ...tab, machine: TEST_MACHINE });
    expect(set()).toEqual([]);
  });

  it('opens a new tab for the machine the chat is set to, with no page yet too', async () => {
    main = list({});
    await openTab(A, null);
    expect(main.callsOf('browser.tabs.open')).toMatchObject([{ url: null, machine: OTHER_MACHINE }]);
  });
});
