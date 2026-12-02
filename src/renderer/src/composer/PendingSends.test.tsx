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

  // sminos 1.70.2: a queued send a panel in the terminal holds says how to let it in; one its bridge names no hold for
  // (an older bridge's) says Queued alone
  it('says how to let in a queued send that a panel open in the terminal holds, and nothing more for one without a hold', () => {
    useLaneA.setState({ pendingSends: new Map([[APP, [{ key: { writer: 'w1', seq: 1 }, text: 'one', state: 'queued', reason: null, hold: 'panel' }, { key: { writer: 'w1', seq: 2 }, text: 'two', state: 'queued', reason: null }]]]) });
    render(<PendingSends appSessionId={APP} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([`oneQueued${PENDING_SEND.dismiss}${PENDING_SEND.panel}`, `twoQueued${PENDING_SEND.dismiss}`]);
    expect(PENDING_SEND.panel).toBe('Close the panel open in the terminal (Esc) to send it.');
  });

  // sminos 1.70.2: a queued send that has waited past the time a prompt takes, with nothing the session says to explain it
  // (a panel the engine reports as busy while a background agent runs), says what most likely holds it
  it('says what most likely holds a queued send that has stalled', () => {
    useLaneA.setState({ pendingSends: new Map([[APP, [{ key: { writer: 'w1', seq: 1 }, text: 'one', state: 'queued', reason: null, hold: 'stalled' }]]]) });
    render(<PendingSends appSessionId={APP} />);
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([`oneQueued${PENDING_SEND.dismiss}${PENDING_SEND.stalled}`]);
    expect(PENDING_SEND.stalled).toBe('Waiting for the terminal. A panel open there holds it; Esc closes it.');
  });

  // the word cut (C79): a refused send says it was not sent, with the bridge's reason
  it('says Not sent with the reason a refused send has, and Not sent alone without one', () => {
    useLaneA.setState({ pendingSends: new Map([[APP, [{ key: { writer: 'w1', seq: 1 }, text: 'one', state: 'refused', reason: 'the prompt was cleared in the terminal' }, { key: { writer: 'w1', seq: 2 }, text: 'two', state: 'refused', reason: null }]]]) });
    render(<PendingSends appSessionId={APP} />);
    expect(screen.getByText('Not sent: the prompt was cleared in the terminal')).toBeTruthy();
    expect(screen.getByText('Not sent')).toBeTruthy();
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): a send carried to the session's
  // successor reads moved while its new delivery is on its way, sending or held by the session, a panel's hold still
  // said below; refused there, it reads Not sent with its reason, as any other
  it('says a carried send moved to the background while it is on its way, and Not sent once its new delivery is refused', () => {
    expect(PENDING_SEND.moved).toBe('Moved to the background · sending again');
    useLaneA.setState({
      pendingSends: new Map([[APP, [
        { key: { writer: 'w1', seq: 11 }, text: 'one', state: 'sending', reason: null, moved: true },
        { key: { writer: 'w1', seq: 12 }, text: 'two', state: 'queued', reason: null, moved: true, hold: 'panel' },
        { key: { writer: 'w1', seq: 13 }, text: 'three', state: 'refused', reason: 'the session was busy', moved: true },
      ]]]),
    });
    render(<PendingSends appSessionId={APP} />);
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      `one${PENDING_SEND.moved}`,
      `two${PENDING_SEND.moved}${PENDING_SEND.dismiss}${PENDING_SEND.panel}`,
      `threeNot sent: the session was busy${PENDING_SEND.again}${PENDING_SEND.dismiss}`,
    ]);
    expect(screen.getAllByRole('listitem').map((row) => row.getAttribute('data-pending-moved'))).toEqual(['', '', '']);
  });
});
