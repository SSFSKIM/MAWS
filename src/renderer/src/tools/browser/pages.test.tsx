// E4a (Task 3.2): the renderer-drawn pages by tab state (Design §4 "The pane", §5, §15) that no e2e scene reaches: the crash
// page, and a forwarded tab whose view could not be created, with Retry (`reload`, Decision Log 44 (c)). The error,
// suspended and empty pages are e2e/browser.spec.ts's.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

beforeEach(() => {
  resetBrowser();
  resetCovering();
  main = installFakeMain(() => ok({ accepted: true }));
});
afterEach(() => {
  cleanup();
  resetCovering();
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

  // P5 O7 M3c fix wave 1: a restored forwarded tab whose forward main could not open again at its first load
  it('a forwarded tab main could not re-forward: the port and machine in the heading, main’s words, and Retry opening it again', () => {
    useMachines.setState({ machines: new Map([[OTHER_MACHINE, { name: 'mini' } as MachineState]]) });
    show({ url: 'http://127.0.0.1:54321/app', failed: { message: 'remote.forward.open: machine mini is not reachable' }, forward: { machine: OTHER_MACHINE, port: 5173, localPort: 54321 } });
    expect(screen.getByRole('heading', { name: 'Couldn’t open port 5173 on mini' })).toBeTruthy();
    expect(screen.getByText('remote.forward.open: machine mini is not reachable')).toBeTruthy();
    expect(document.querySelector('[data-browser-page="forward-failed"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(navigations()).toEqual([{ tabId: T1, to: 'reload' }]); // main's reload opens the forward again
    useMachines.setState({ machines: new Map() });
  });
});
