// The browser's view as a surface mounts it: its chrome's tips over a live page.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { at } from '../../../../../test/support/machine';
import { browserTab, T1 } from '../../test-support/browser';
import { installFakeMain, ok } from '../../test-support/code';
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
