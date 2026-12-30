// P5 O7 M3 ("Forwarding"): a loopback link out of another machine's session is a forward: a refused open kept for the
// session's browser and its retry, and the mark a tab on the local listener's port carries. Which links are forwarded, and
// the open to its end, are local-link.test.ts's.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { browserTab, T1 } from '../../test-support/browser';
import { forgetBecame, sayBecame } from '../../sessions/became';
import { forwardMarkOf, forwards, openForward, resetForwards, retryForward, whoseLocalhost } from './forward';
import { browser, resetBrowser } from './store';

const R = addressOf(OTHER_MACHINE, 'session-r' as AppSessionId);
const FORWARD = { machine: OTHER_MACHINE, port: 5173 };

beforeEach(() => {
  resetForwards();
  resetBrowser();
});
afterEach(() => {
  resetForwards();
  resetBrowser();
});

describe('openForward', () => {
  let fake: FakeClient;
  beforeEach(() => {
    fake = fakeClient({ 'browser.tabs.open': { tab: browserTab(T1, R), reused: false } });
  });

  it('a refused open opens no tab and is kept for the session’s browser, with the tab then selected; a retry that opens clears it', async () => {
    browser.setState({ sessions: new Map([[R, { tabs: [browserTab(T1, R)], selected: T1 }]]) });
    const done = openForward(fake.client, R, 'http://localhost:5173/', FORWARD);
    await fake.fail('remote.forward.open', 'remote.forward.open: machine OtherMachineRef0000000 is not reachable', 'host_unavailable');
    await done;
    expect(fake.invoked('browser.tabs.open')).toEqual([]);
    expect(forwards.getState().failures.get(R)).toMatchObject({ url: 'http://localhost:5173/', forward: FORWARD, error: { code: 'host_unavailable' }, selected: T1 });
    const retried = retryForward(fake.client, R);
    expect(fake.invoked('remote.forward.open')).toEqual([FORWARD, FORWARD]);
    await fake.reply('remote.forward.open', { localPort: 54321 });
    await retried;
    expect(forwards.getState().failures.has(R)).toBe(false);
    expect(fake.invoked('browser.tabs.open')).toHaveLength(1);
  });

  it('opens the page in the session its chat became while the port was opened', async () => {
    const done = openForward(fake.client, 'chat-1' as never, 'http://localhost:5173/', FORWARD);
    sayBecame('chat-1' as never, R);
    await fake.reply('remote.forward.open', { localPort: 54321 });
    await done;
    expect(fake.invoked('browser.tabs.open')).toMatchObject([{ appSessionId: R, url: 'http://127.0.0.1:54321/' }]);
    forgetBecame();
  });
});

// M3c fix wave 1: the mark reads main's `tab.forward`, while the tab's page is on that forward's listener
describe('forwardMarkOf', () => {
  const forward = { machine: OTHER_MACHINE, port: 5173, localPort: 54321 };
  it('answers the tab’s forward while its page is at 127.0.0.1 on the forward’s local port, and nothing otherwise', () => {
    expect(forwardMarkOf(browserTab(T1, R, { url: 'http://127.0.0.1:54321/elsewhere', forward }))).toEqual(forward);
    expect(forwardMarkOf(browserTab(T1, R, { url: 'https://127.0.0.1:54321/', forward }))).toEqual(forward);
    expect(forwardMarkOf(browserTab(T1, R, { url: 'http://127.0.0.1:54322/', forward }))).toBeNull();
    expect(forwardMarkOf(browserTab(T1, R, { url: 'http://localhost:54321/', forward })), 'only the listener’s own address').toBeNull();
    expect(forwardMarkOf(browserTab(T1, R, { url: '', forward }))).toBeNull();
    expect(forwardMarkOf(browserTab(T1, R, { url: 'http://127.0.0.1:54321/' })), 'no forward main keeps').toBeNull();
  });
});

// RW9 F5: whose localhost a page is on is said wherever another machine's is possible
describe('whoseLocalhost', () => {
  const on = (url: string, more: object = {}) => browserTab(T1, R, { url, ...more });
  it('says the machine of a forwarded page, of an address on its way there, and this Mac beside another machine; nothing else', () => {
    const forward = { machine: OTHER_MACHINE, port: 5173, localPort: 54321 };
    expect(whoseLocalhost(on('http://127.0.0.1:54321/', { forward, machine: OTHER_MACHINE }), TEST_MACHINE)).toEqual(forward);
    expect(whoseLocalhost(on('http://localhost:5173/', { machine: OTHER_MACHINE }), OTHER_MACHINE)).toEqual({ machine: OTHER_MACHINE, port: null });
    expect(whoseLocalhost(on('http://localhost:3000/', { machine: TEST_MACHINE }), OTHER_MACHINE)).toEqual({ machine: TEST_MACHINE, port: null });
    expect(whoseLocalhost(on('http://localhost:3000/'), TEST_MACHINE)).toBeNull();
    expect(whoseLocalhost(on('https://example.com/', { machine: OTHER_MACHINE }), OTHER_MACHINE)).toBeNull();
  });
});
