import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestId } from '@shared/graph/ids';
import { PANE_ANSWER_MS } from '@shared/maws/panes';
import { SHOW_PANE_NOTES /* U12a */, TOOL_ERRORS } from '@shared/maws/tools';
import { PaneBridge, type PaneShowRequest } from './panes';

const terminal = { kind: 'panel-tool', toolId: 'terminal', tabId: 'terminal:1', title: 'Terminal' } as const;
const req = (id: string, over: Partial<PaneShowRequest> = {}): PaneShowRequest => ({ requestId: id as RequestId, pane: 'terminal', target: null, line: null, ...over });

afterEach(() => vi.useRealTimers());

describe('the pane bridge (residue 3)', () => {
  it('turns silence into the timeout error after PANE_ANSWER_MS', async () => {
    vi.useFakeTimers();
    const bridge = new PaneBridge({ show: () => {} });
    let settled: unknown = null;
    void bridge.request(req('r1'), new AbortController().signal).then((value) => (settled = value));
    await vi.advanceTimersByTimeAsync(PANE_ANSWER_MS - 1);
    expect(settled).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual({ error: TOOL_ERRORS.paneTimeout });
    expect(bridge.answer('r1' as RequestId, { ok: true, opened: terminal })).toBe('not_pending');
  });
});

// U12a (M1; Interfaces §A, ruling R8): a browser answer carries the window's `page` and, in a session launched with a
// browser backend, the note that matches it, written here; the keys in the order the agent reads them.
describe('the pane bridge’s browser answer (U12a)', () => {
  const browser = { kind: 'panel-tool', toolId: 'browser', tabId: 'browser:1', title: 'Browser' } as const;
  const asked = (inAppBrowser: boolean | undefined, result: Parameters<PaneBridge['answer']>[1], over: Partial<PaneShowRequest> = { pane: 'browser', target: 'https://a.test/' }) => {
    const bridge = new PaneBridge({ show: () => {}, ...(inAppBrowser !== undefined && { inAppBrowser }) });
    const answer = bridge.request(req('r1', over), new AbortController().signal);
    bridge.answer('r1' as RequestId, result);
    return answer;
  };

  it('with a backend: page and the note, browserKept for a kept page and browser otherwise, in the order status, pane, opened, page, note', async () => {
    for (const page of ['opened', 'reloaded'] as const) {
      const answer = await asked(true, { ok: true, opened: browser, page });
      expect(JSON.stringify(answer)).toBe(JSON.stringify({ status: 'shown', pane: 'browser', opened: browser, page, note: SHOW_PANE_NOTES.browser }));
    }
    expect(JSON.stringify(await asked(true, { ok: true, opened: browser, page: 'kept' }))).toBe(JSON.stringify({ status: 'shown', pane: 'browser', opened: browser, page: 'kept', note: SHOW_PANE_NOTES.browserKept }));
  });

  it('without a backend (or not told): page and no note', async () => {
    expect(await asked(false, { ok: true, opened: browser, page: 'reloaded' })).toEqual({ status: 'shown', pane: 'browser', opened: browser, page: 'reloaded' });
    expect(await asked(undefined, { ok: true, opened: browser, page: 'kept' })).toEqual({ status: 'shown', pane: 'browser', opened: browser, page: 'kept' });
  });
});
