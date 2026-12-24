// E11 F2b (plan 2.4; owner decision 1): an error's notice says what happened in words and when ("2 weeks ago"), offers
// Dismiss, and once shown in its opened session for two continuous seconds while the window is in front it counts as
// seen (out of Needs you; L102's dwell, the owner's ruling at P2-F's sitting).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { PreloadBridge } from '@shared/ipc/schema';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { item, remoteRow } from '../../../../../test/support/builders';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { NoticeBody } from './Notice';
import { connectWindowFocus } from '../../app/window-active'; // ticket 979
import { ShownProvider } from '../../app/shown';
import { REL } from '../../test-support/relative-time';
import { accessibleDescription } from '../../test-support/accessible-text'; // board ticket 815

const APP = 'app-notice'; // main's (bare): what the fake bridge is asked; the item the page holds is addressed
const DAY = 86_400_000;
let fake: FakeClient;

beforeEach(() => {
  fake = fakeClient({ 'attention.acknowledge': undefined });
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as { maws?: PreloadBridge }).maws;
});

const error = (over: Partial<AttentionItem> = {}) =>
  item(at(APP), 'error', new Date(Date.now() - 14 * DAY).toISOString(), { id: at(`${APP}:error:e1`) as never, summary: 'The turn ended with an error', request: { requestId: null, toolUseId: null, taskId: null, agentId: null }, ...over });
const acknowledged = () => fake.invoked('attention.acknowledge');

describe('an error notice', () => {
  it('says what happened and when, not how long it has waited, and Dismiss retires it', async () => {
    render(<NoticeBody item={error()} />);
    expect(screen.getByText('The turn ended with an error')).toBeTruthy();
    expect(screen.getByText(REL.ago(2, 'week'))).toBeTruthy();
    expect(screen.queryByText(/waiting/)).toBeNull();
    expect(acknowledged(), 'a card elsewhere is not seeing it in its session').toEqual([]);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Dismiss' })));
    expect(acknowledged()).toEqual([{ appSessionId: APP, attentionId: `${APP}:error:e1`, how: 'dismissed' }]);
  });

  // The UX wave, U9 (A14): on a machine whose build doesn't list `rl2.session-acts` Dismiss is greyed with the update
  // sentence and nothing is acknowledged
  it('for a session on a machine that doesn’t serve the acts, greys Dismiss with the update sentence and acknowledges nothing', async () => {
    const remote = addressOf(OTHER_MACHINE, APP);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-11-13T10:00:00Z', generation: 1, capabilities: ['rl2.project-acts'], owner: true }]);
    useSessions.setState({ listed: new Map([[remote as never, { ...remoteRow(OTHER_MACHINE, APP, { lane: 'B' }), appId: remote as never }]]), listedMachines: new Set([OTHER_MACHINE]) });
    try {
      render(<NoticeBody item={error({ appSessionId: remote as never, id: addressOf(OTHER_MACHINE, `${APP}:error:e1`) as never })} seenHere />);
      const dismiss = screen.getByRole('button', { name: 'Dismiss' });
      expect([dismiss.getAttribute('aria-disabled'), accessibleDescription(dismiss)]).toEqual(['true', 'Can’t dismiss on Studio yet. Update MAWS on Studio and try again.']); // board ticket 815: greyed, it keeps the keyboard
      await act(async () => fireEvent.click(dismiss));
      expect(acknowledged()).toEqual([]);
    } finally {
      cleanup();
      useSessions.setState({ listed: new Map(), listedMachines: new Set() });
      useMachines.setState({ roster: 'unread', machines: new Map() });
    }
  });

  // L102 (P2-F wave S; the owner at the sitting, B6: "2초 확인 후 해제"): seen only after two continuous seconds in
  // front; the window going behind or the document hiding restarts the count.
  describe('the two-second dwell', () => {
    let focused: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      vi.useFakeTimers();
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    });
    afterEach(() => vi.useRealTimers());
    const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
    const SEEN = [{ appSessionId: APP, attentionId: `${APP}:error:e1`, how: 'seen' }];

    it('shown in its opened session with the window in front, it is seen after two seconds, not at 1.9', async () => {
      await act(async () => void render(<NoticeBody item={error()} seenHere />));
      await advance(1_900);
      expect(acknowledged()).toEqual([]);
      await advance(100);
      expect(acknowledged()).toEqual(SEEN);
      await advance(5_000);
      expect(acknowledged(), 'once').toEqual(SEEN);
    });

    it('the window going behind at 1.5 s restarts the count when it comes forward', async () => {
      await act(async () => void render(<NoticeBody item={error()} seenHere />));
      await advance(1_500);
      focused.mockReturnValue(false);
      await act(async () => void window.dispatchEvent(new Event('blur')));
      await advance(3_000);
      expect(acknowledged()).toEqual([]);
      focused.mockReturnValue(true);
      await act(async () => void window.dispatchEvent(new Event('focus')));
      await advance(1_900);
      expect(acknowledged()).toEqual([]);
      await advance(100);
      expect(acknowledged()).toEqual(SEEN);
    });

    // Ticket 979: the in-app browser's view takes the document's focus, not the window's
    it('the keys passing to the in-app browser at 1.5 s leave the count running; the window going behind then stops it', async () => {
      fake = fakeClient({ 'attention.acknowledge': undefined, 'attention.windowFocus': { focused: true } });
      window.maws = fake.client as unknown as PreloadBridge;
      const off = connectWindowFocus(fake.client);
      await act(async () => void render(<NoticeBody item={error()} seenHere />));
      await advance(1_500);
      focused.mockReturnValue(false);
      await act(async () => void window.dispatchEvent(new Event('blur')));
      await advance(500);
      expect(acknowledged()).toEqual(SEEN);
      cleanup();
      await act(async () => void render(<NoticeBody item={error()} seenHere />));
      await advance(1_500);
      await act(async () => fake.event('attention.windowFocusChanged', { focused: false }));
      await advance(3_000);
      expect(acknowledged(), 'nothing more once behind').toEqual(SEEN);
      off();
    });

    // The composer stays mounted under what covers the main area (the side column maximized, a sheet over it, a page)
    it('covered at 1.5 s, the window still in front, the count stops; revealed, it starts afresh', async () => {
      const notice = error();
      const under = (shown: boolean) => <ShownProvider shown={shown}><NoticeBody item={notice} seenHere /></ShownProvider>;
      const view = await act(async () => render(under(true)));
      await advance(1_500);
      await act(async () => void view.rerender(under(false)));
      await advance(5_000);
      expect(acknowledged(), 'nothing counts while covered').toEqual([]);
      await act(async () => void view.rerender(under(true)));
      await advance(1_900);
      expect(acknowledged()).toEqual([]);
      await advance(100);
      expect(acknowledged()).toEqual(SEEN);
    });

    it('the same item re-read from the store (a new object) does not restart the count', async () => {
      const view = await act(async () => render(<NoticeBody item={error()} seenHere />));
      await advance(1_500);
      await act(async () => void view.rerender(<NoticeBody item={error()} seenHere />));
      await advance(500);
      expect(acknowledged()).toEqual(SEEN);
    });
  });
});
