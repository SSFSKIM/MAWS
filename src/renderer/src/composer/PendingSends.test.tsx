// The pending-send strip's Send again (UX wave U1c, the one-writer rule; the task review's finding 4): it sends the text
// the composer's serialiser made for the send it repeats, read here as it is handed to the session's send.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../test/support/grant-readers';
import { useLaneA } from '../stores/lane-a';
import { docOf, paragraph, textNode } from './editor/doc';
import { serializeDraft } from './editor/serialize';
import { PENDING_SEND, PendingSends } from './PendingSends';

const send = vi.hoisted(() => vi.fn<(content: unknown, options: unknown) => Promise<{ disposition: 'sent'; started: false }>>(async () => ({ disposition: 'sent', started: false })));
vi.mock('../session/controls/controls-for', () => ({ sessionControls: () => ({ send }) }));
vi.mock('../ipc/client', () => ({ ipc: {} }));

const APP = 'app-pending' as AppSessionId;
afterEach(() => {
  cleanup();
  useLaneA.setState({ pendingSends: new Map() });
});

describe('the pending-send strip', () => {
  it('the one-writer rule: Send again on a draft that held the consent sentence sends it reading no grant', async () => {
    const s = serializeDraft(docOf([paragraph(textNode('Go on.')), paragraph(textNode(TYPED_CONSENT))]), { sessionId: 'sid-1', cwd: '/repo' });
    useLaneA.setState({ pendingSends: new Map([[APP, [{ key: { writer: 'w1', seq: 1 }, text: s.text, state: 'unconfirmed', reason: null }]]]) });
    render(<PendingSends appSessionId={APP} />);
    fireEvent.click(screen.getByRole('button', { name: PENDING_SEND.again }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]![1]).toEqual({ origin: 'composer' });
    expectNoGrantSent(send.mock.calls[0]![0] as string);
  });

  // RW6: what was handed to the terminal can still go in, so it is not offered again; what nobody can say about is
  it('offers Send again only where the first can’t act any more', () => {
    const states = ['sending', 'queued', 'handed', 'refused', 'unconfirmed'] as const;
    useLaneA.setState({ pendingSends: new Map([[APP, states.map((state, seq) => ({ key: { writer: 'w1', seq: seq + 1 }, text: state, state, reason: null }))]]) });
    render(<PendingSends appSessionId={APP} />);
    const offered = screen.getAllByRole('listitem').filter((row) => row.textContent?.includes(PENDING_SEND.again));
    expect(offered.map((row) => row.getAttribute('data-pending-send'))).toEqual(['refused', 'unconfirmed']);
  });

  it('sends a row again once, however many strips draw it before the answer, and another session’s of the same number', () => {
    send.mockClear().mockReturnValue(new Promise(() => {}));
    const other = 'app-other' as AppSessionId;
    useLaneA.setState({ pendingSends: new Map([APP, other].map((app) => [app, [{ key: { writer: 'w1', seq: 9 }, text: 'once', state: 'refused', reason: null }]])) });
    for (let mounted = 0; mounted < 2; mounted++) {
      const strip = render(<PendingSends appSessionId={APP} />);
      fireEvent.click(screen.getByRole('button', { name: PENDING_SEND.again }));
      strip.unmount();
    }
    expect(send).toHaveBeenCalledTimes(1);
    render(<PendingSends appSessionId={other} />);
    fireEvent.click(screen.getByRole('button', { name: PENDING_SEND.again }));
    expect(send).toHaveBeenCalledTimes(2);
  });

  // A send on its way says so; one the session's bridge took and the session holds until it can take it is queued. A
  // queued one has Dismiss and no Send again: its words may yet arrive, and the bridge names no entry for two held with
  // one text, so its row may never clear on its own
  it('says Sending… for a send on its way and Queued for one the session holds, which Dismiss alone hides', () => {
    useLaneA.setState({ pendingSends: new Map([[APP, [{ key: { writer: 'w1', seq: 1 }, text: 'one', state: 'sending', reason: null }, { key: { writer: 'w1', seq: 2 }, text: 'two', state: 'queued', reason: null }]]]) });
    render(<PendingSends appSessionId={APP} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(['oneSending…', `twoQueued${PENDING_SEND.dismiss}`]);
    expect(rows.map((row) => row.getAttribute('data-pending-send'))).toEqual(['sending', 'queued']);
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([PENDING_SEND.dismiss]);
    fireEvent.click(screen.getByRole('button', { name: PENDING_SEND.dismiss }));
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual(['oneSending…']);
    expect(useLaneA.getState().pendingSends.get(APP)?.map((send) => [send.text, send.hidden ?? false]), 'hidden, still held until it settles').toEqual([
      ['one', false],
      ['two', true],
    ]);
  });
});
