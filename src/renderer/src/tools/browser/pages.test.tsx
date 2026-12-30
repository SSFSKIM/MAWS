// E4a (Task 3.2): the renderer-drawn pages by tab state (Design §4 "The pane", §5, §15) that no e2e scene reaches: the crash
// page, and the pages of another machine's port that was not opened or didn't answer, with their Retry (`reload`). The error,
// suspended and empty pages are e2e/browser.spec.ts's.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BrowserTab } from '@shared/browser/tab';
import type { AppSessionId } from '@shared/graph/ids';
import { browserTab, T1 } from '../../test-support/browser';
import { installFakeMain, ok } from '../../test-support/code';
import { BROWSER_COPY } from './copy';
import { resetCovering } from './covering';
import { BrowserPane } from './Pane';
import { resetBrowser } from './store';
import type { MachineState } from '@shared/ipc/schema/machines';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { useMachines } from '../../stores/machines';

const A = 'app-a' as AppSessionId;
let main: ReturnType<typeof installFakeMain>;
const navigations = () => main.callsOf('browser.tabs.navigate');
const closed = () => main.callsOf('browser.tabs.close');

beforeEach(() => {
  resetBrowser();
  resetCovering();
  main = installFakeMain(() => ok({ accepted: true }));
});
afterEach(() => {
  cleanup();
  resetCovering();
  useMachines.setState({ machines: new Map() });
});

const show = (over: Partial<BrowserTab>) => render(<BrowserPane tab={browserTab(T1, A, over)} surface="panel" />);

describe('the pages', () => {
  it('crashed: the reason, and Reload', () => {
    show({ crashed: { reason: 'oom' } });
    expect(screen.getByRole('heading', { name: BROWSER_COPY.crashedHeading })).toBeTruthy();
    expect(screen.getByText(BROWSER_COPY.crashed('oom'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(navigations()).toEqual([{ tabId: T1, to: 'reload' }]);
  });

  // A page of another machine that could not be brought here, whatever load asked for it (P5 O7 M3; RW9 F5)
  const named = () => useMachines.setState({ machines: new Map([[OTHER_MACHINE, { name: 'mini', state: 'up' } as MachineState]]) });
  it.each([
    ['grade', BROWSER_COPY.forwarded.notAllowed('mini'), BROWSER_COPY.forwarded.tryAgain],
    ['unreachable', BROWSER_COPY.forwarded.unavailable('mini'), BROWSER_COPY.forwarded.tryAgain],
    ['unasked', BROWSER_COPY.forwarded.unasked, BROWSER_COPY.forwarded.open],
    [null, 'not confirmed yet', BROWSER_COPY.forwarded.tryAgain],
  ] as const)('a port of another machine not opened (%s): which, whose, why, and asking again', (why, words, button) => {
    named();
    show({ url: 'http://localhost:5173/app', failed: { message: 'not confirmed yet', forward: { machine: OTHER_MACHINE, port: 5173, why } } });
    expect(screen.getByRole('heading', { name: 'Couldn’t open port 5173 on mini' })).toBeTruthy();
    expect(screen.getByText(words)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(navigations()).toEqual([{ tabId: T1, to: 'reload' }]); // main's reload asks for the port again
  });

  it('a form that couldn’t be carried whole to or from another machine: that it wasn’t sent, and the way back to it', () => {
    show({ canGoBack: true, failed: { message: 'm', unsent: 'part' } });
    expect(screen.getByRole('heading', { name: BROWSER_COPY.unsentHeading })).toBeTruthy();
    expect(screen.getByText(BROWSER_COPY.unsent.part)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: BROWSER_COPY.unsentBack }));
    expect(navigations()).toEqual([{ tabId: T1, to: 'back' }]);
  });

  it('a form that wasn’t sent in a new tab has no page to go back to there: the tab closes', () => {
    show({ canGoBack: false, failed: { message: 'm', unsent: 'moved' } });
    expect(screen.getByText(BROWSER_COPY.unsent.moved)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: BROWSER_COPY.unsentClose }));
    expect(navigations()).toEqual([]);
    expect(closed()).toEqual([{ tabId: T1 }]);
  });

  it('an address no port can be opened for offers nothing to try', () => {
    named();
    show({ url: 'http://app.localhost:3000/', failed: { message: 'm', forward: { machine: OTHER_MACHINE, port: null, why: 'unnamed' } } });
    expect(screen.getByRole('heading', { name: BROWSER_COPY.forwarded.refused('mini') })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a port of another machine that didn’t answer is named as that machine’s, and says when the machine is away', () => {
    named();
    const url = 'http://localhost:5173/app';
    show({ url, machine: OTHER_MACHINE, loadError: { url, host: 'localhost', kind: 'generic', code: -101, description: 'ERR_CONNECTION_RESET' } });
    expect(screen.getByRole('heading', { name: 'Port 5173 on mini could not be loaded' })).toBeTruthy();
    expect(screen.getByText(BROWSER_COPY.forwarded.silent)).toBeTruthy();
    act(() => useMachines.setState({ machines: new Map([[OTHER_MACHINE, { name: 'mini', state: 'down', generation: 0, since: new Date().toISOString() } as MachineState]]) }));
    expect(screen.getByText('mini doesn’t answer')).toBeTruthy();
  });
});
