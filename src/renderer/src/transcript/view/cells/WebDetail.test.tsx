// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R3, N3.8 and N3.9): a web call's receipt
// opens its address as a Markdown link does: through the opener, with the row's session and ⌘. What the window's opener
// does with it, a loopback address above all, is local-link.test.ts's.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE } from '../../../../../../test/support/machine';
import type { CellDetail } from '../../model/rows';
import { NO_ACTIONS, TranscriptProvider, useTranscriptContext, type TranscriptActions } from '../context';
import { WebDetail } from './WebDetail';

type Web = Extract<CellDetail, { kind: 'web' }>;
const R = addressOf(OTHER_MACHINE, 'session-r' as AppSessionId);
const web = (url: string): Web => ({ kind: 'web', url, query: null, output: 'fetched', truncated: null });

// The receipt inside a mounted transcript whose store key is `storeKey`, with `openExternal` as the mount's opener.
function renderReceipt(url: string, storeKey: string, openExternal: TranscriptActions['openExternal']) {
  function Mounted() {
    const context = useTranscriptContext();
    return (
      <TranscriptProvider value={{ ...context, storeKey, actions: { ...NO_ACTIONS, openExternal } }}>
        <WebDetail detail={web(url)} />
      </TranscriptProvider>
    );
  }
  render(<Mounted />);
  return screen.getByRole('button', { name: url });
}

afterEach(cleanup);

describe('a web call’s receipt', () => {
  it('passes the row’s session to the opener, and ⌘ as a Markdown link does', () => {
    const openExternal = vi.fn();
    const address = renderReceipt('http://localhost:3000/', R, openExternal);
    fireEvent.click(address);
    fireEvent.click(address, { metaKey: true });
    expect(openExternal.mock.calls).toEqual([['http://localhost:3000/', R], ['http://localhost:3000/', R, { external: true }]]);
  });

  it('in a child agent’s transcript passes the parent session, as every row there does', () => {
    const openExternal = vi.fn();
    fireEvent.click(renderReceipt('http://localhost:3000/', `${R}:agent-1`, openExternal));
    expect(openExternal.mock.calls).toEqual([['http://localhost:3000/', R]]);
  });
});
