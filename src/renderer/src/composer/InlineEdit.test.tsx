// W3 (B6; charter line 134 and §5.3 as amended 2026-10-01): Edit turns the user bubble itself into an editor with
// Cancel, Send and Fork; Send rewinds this session to that message and resends; nothing is pulled into the composer.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { REGISTRY } from '@shared/ipc/registry';
import { addressingOf } from '@shared/machine/address';
import { digest, record, remoteRow, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { resetComposerStore, resubmitRecordOf, setResubmit, useComposerStore } from '../stores/composer';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useNotices } from '../stores/notices';
import { resetQueueStore } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { resetCatalogStore } from '../stores/catalog';
import { ipcSource, registerBubbleEditor, useTranscriptStore, type Row } from '../transcript';
import { builder } from '../transcript/model/test-events';
import { renderRow } from '../transcript/view/rows/test-support';
import { accessibleDescription } from '../test-support/accessible-text';
import { Composer } from './Composer';
import { resetDockedCards } from './docked/registry';
import { BubbleEdit, BUSY_REASON } from './InlineEdit';
import { editAndResubmitRow, editPromptRow, registerResubmitProvider } from './resubmit-seam';
import { showing } from '../test-support/spaces';

// P5 O6 M2: the stores and the page's seams hold `A`, an address, and the builders' values lifted; `fake`, installed as
// `window.maws`, stands for main, asked and answering with the bare `A_ID`.
const A_ID = 'app-a' as AppSessionId;
const A = at(A_ID);
const addressing = addressingOf(REGISTRY);
const pageRecord = () => addressing.output('session.get').lift(record(A_ID), TEST_MACHINE)!;
const pageStatus = (compact?: Parameters<typeof status>[1]) => addressing.output('engine.sessions').lift([status(A_ID, compact)], TEST_MACHINE)[0]!;
let fake: FakeClient;
let offEditor: () => void;

beforeEach(async () => {
  resetShellStores();
  resetComposerStore();
  resetQueueStore();
  resetCatalogStore();
  resetDockedCards();
  useNotices.setState({ notices: [] });
  const b = builder();
  b.turn('u-1', 'first prompt');
  b.end(['u-1']);
  b.turn('u-2', 'second prompt');
  b.end(['u-2']);
  // session.rewind and session.send are answered by each case
  fake = fakeClient({
    'session.queue.list': { entries: [], paused: false, pauseReason: null },
    'session.history.list': { entries: [] },
    'session.drafts.get': null,
    'session.drafts.set': undefined,
    'session.history.append': undefined,
    'session.events': () => ({ events: b.events, lastSeq: b.events.length, complete: true }),
  });
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ records: new Map([[A, pageRecord()]]), engine: new Map([[A, pageStatus()]]), recordsVersion: 1 });
  await act(() => useTranscriptStore.getState().attach(A, ipcSource(A))); // the session pane's transcript
  offEditor = registerBubbleEditor((props) => <BubbleEdit {...props} />);
  // the shell's pane 0 shows A's tab, focused: where a bubble's Edit is clicked
  const other = { tabs: [{ id: 'diagnostics' as const, kind: 'diagnostics' as const, pinned: false }], activeTabId: 'diagnostics' };
  const session = { tabs: [{ id: `session:${A}`, kind: 'session' as const, appSessionId: A, pinned: false }], activeTabId: `session:${A}` };
  useLayout.setState((s) => ({ ...showing({ ...s.main, panes: [session, other], focusedPane: 0, splitRatio: 0.5 }) }));
});
afterEach(() => {
  offEditor();
  cleanup();
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  delete (window as { maws?: PreloadBridge }).maws;
});

const rowOf = (uuid: string) => useTranscriptStore.getState().rows(A).find((r): r is Extract<Row, { kind: 'user' }> => r.kind === 'user' && r.messageUuid === uuid)!;
const editor = () => screen.getByRole('region', { name: 'Edit your message' });
const field = () => screen.getByRole('textbox', { name: 'Edited message' }) as HTMLTextAreaElement;
const rewound = { rewound: true, reason: null, error: null, prefillText: 'first prompt', precedingAssistantUuid: null, files: null };
const sent = { messageUuid: null, disposition: 'sent', queueId: 'q-1' };
const state = () => resubmitRecordOf(useComposerStore.getState(), A).state;

describe('Edit turns the bubble into an editor in its place', () => {
  it('shows the bubble until its Edit, then an editor with the text as typed, Cancel and Send; nothing goes into the composer', async () => {
    const view = renderRow(rowOf('u-1'), { storeKey: A });
    expect(within(view.container).getByText('first prompt')).toBeTruthy();
    act(() => editAndResubmitRow(rowOf('u-1')));
    expect(field().value).toBe('first prompt');
    expect(document.activeElement).toBe(field());
    expect(within(editor()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Send']); // no provider: no Fork
    expect(within(view.container).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(useComposerStore.getState().prefills.size).toBe(0);
    fireEvent.click(within(editor()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('region', { name: 'Edit your message' })).toBeNull();
    expect(within(view.container).getByText('first prompt')).toBeTruthy();
  });

  // Peers M3 (review finding 1): an edit is kept by session, so one started in the tab is still in the store when the
  // peer's conversation is drawn in the Peers panel; neither mount draws the editor, whose Send would rewind the peer
  it.each(['answers', 'none'] as const)('draws an edit started in the tab as the bubble alone in a peer’s mount (acts %s)', (acts) => {
    act(() => editAndResubmitRow(rowOf('u-1')));
    expect(useComposerStore.getState().inlineEdits.size).toBe(1);
    const view = renderRow(rowOf('u-1'), { storeKey: A, acts });
    expect(screen.queryByRole('region', { name: 'Edit your message' })).toBeNull();
    expect(within(view.container).getByText('first prompt')).toBeTruthy();
    expect(within(view.container).queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('another bubble of the session stays a bubble, and Esc in the field cancels', async () => {
    renderRow(rowOf('u-2'), { storeKey: A });
    act(() => editAndResubmitRow(rowOf('u-1')));
    expect(screen.queryByRole('region', { name: 'Edit your message' })).toBeNull();
    cleanup();
    renderRow(rowOf('u-1'), { storeKey: A });
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Edit your message' })).toBeNull();
  });

  it('Send (or ⌘Enter) rewinds this session to that message with the newest message seen, then resends the edited text', async () => {
    renderRow(rowOf('u-1'), { storeKey: A });
    act(() => editAndResubmitRow(rowOf('u-1')));
    fireEvent.change(field(), { target: { value: 'first prompt, edited' } });
    fireEvent.keyDown(field(), { key: 'Enter', metaKey: true });
    await waitFor(() => expect(fake.pending('session.rewind')).toBe(1));
    expect(fake.invoked('session.rewind')).toEqual([{ appSessionId: A_ID, targetMessageUuid: 'u-1', lastSeenMessageUuid: 'u-2', files: false }]);
    expect(within(editor()).getByRole('status').textContent).toBe('Rewinding…');
    expect(field().readOnly).toBe(true);
    await act(() => fake.reply('session.rewind', rewound));
    await waitFor(() => expect(fake.pending('session.send')).toBe(1));
    expect(fake.invoked('session.send')).toEqual([{ appSessionId: A_ID, content: 'first prompt, edited' }]);
    await act(() => fake.reply('session.send', sent));
    await waitFor(() => expect(state()).toBe('idle'));
    expect(useComposerStore.getState().inlineEdits.size).toBe(0);
  });

  it('while the resend is with the host, Cancel, Fork and Send are locked and neither Esc nor ⌘Enter acts', async () => {
    const off = registerResubmitProvider({ forkFrom: vi.fn(async () => ({ appSessionId: at('app-fork' as AppSessionId) })) });
    try {
      renderRow(rowOf('u-1'), { storeKey: A });
      act(() => editAndResubmitRow(rowOf('u-1')));
      fireEvent.click(within(editor()).getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(fake.pending('session.rewind')).toBe(1));
      await act(() => fake.reply('session.rewind', rewound));
      await waitFor(() => expect(fake.pending('session.send')).toBe(1));
      expect(within(editor()).getByRole('status').textContent).toBe('Sending…');
      expect(['Cancel', 'Fork', 'Send'].map((name) => (within(editor()).getByRole('button', { name }) as HTMLButtonElement).disabled)).toEqual([true, true, true]);
      expect(field().readOnly).toBe(true);
      fireEvent.keyDown(field(), { key: 'Escape' });
      fireEvent.keyDown(field(), { key: 'Enter', metaKey: true });
      expect(fake.invoked('session.send')).toHaveLength(1);
      expect(editor()).toBeTruthy();
      await act(() => fake.reply('session.send', sent));
      await waitFor(() => expect(useComposerStore.getState().inlineEdits.size).toBe(0));
    } finally {
      off();
    }
  });

  it('Send waits while a turn runs, and says why', async () => {
    useSessions.setState({ engine: new Map([[A, pageStatus({ engineState: 'running', turn: { origin: 'human', startedAt: '2026-09-28T10:00:00.000Z', userMessageUuids: [] } })]]) });
    renderRow(rowOf('u-1'), { storeKey: A });
    act(() => editAndResubmitRow(rowOf('u-1')));
    expect((within(editor()).getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    expect(editor().textContent).toContain(BUSY_REASON);
  });

  // P2-A (2026-10-09; the execution document §5.6): an edit's Send on an exited session starts it first (resubmit)
  it('on an exited session Send stays enabled; it starts the session, reading Starting…, then rewinds once ready', async () => {
    useSessions.setState({ engine: new Map([[A, pageStatus({ process: 'exited' })]]) });
    renderRow(rowOf('u-1'), { storeKey: A });
    act(() => editAndResubmitRow(rowOf('u-1')));
    expect(fake.invoked('session.acquire')).toEqual([]);
    const send = within(editor()).getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => expect(fake.invoked('session.acquire')).toEqual([{ appSessionId: A_ID, reason: 'resubmit' }]));
    expect(within(editor()).getByRole('status').textContent).toBe('Starting…');
    expect(send.disabled).toBe(true);
    expect((within(editor()).getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled, 'Cancel may leave a start').toBe(false);
    await act(() => fake.reply('session.acquire', { status: 'ready', appSessionId: A_ID, launched: true, joined: false }));
    act(() => useSessions.setState({ engine: new Map([[A, pageStatus()]]) }));
    await waitFor(() => expect(fake.pending('session.rewind')).toBe(1));
    expect(fake.invoked('session.acquire')).toHaveLength(1);
  });

  // M3 review: a crash mid-turn keeps the engine's last `engineState: running` on the exited status; it closes nothing
  it('a session that crashed mid-turn (exited, engineState still running) lets the edit be resubmitted', () => {
    useSessions.setState({ engine: new Map([[A, pageStatus({ process: 'exited', engineState: 'running' })]]) });
    renderRow(rowOf('u-1'), { storeKey: A });
    act(() => editAndResubmitRow(rowOf('u-1')));
    expect((within(editor()).getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false);
    expect(editor().textContent).not.toContain(BUSY_REASON);
  });

  it('a session a terminal holds keeps Send disabled with the holder named', () => {
    useSessions.setState({ records: new Map([[A, { ...pageRecord(), holder: { kind: 'terminal', pid: 42 } }]]), engine: new Map(), digests: new Map([[A, digest(A, { availability: 'foreign_held' })]]) });
    renderRow(rowOf('u-1'), { storeKey: A });
    act(() => editAndResubmitRow(rowOf('u-1')));
    expect((within(editor()).getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
    expect(editor().textContent).toContain('Held by terminal · 42');
  });

  it('with C10’s provider, Fork sends the edited text in a forked session from that message and leaves this one', async () => {
    const forkFrom = vi.fn(async () => ({ appSessionId: at('app-fork' as AppSessionId) }));
    const off = registerResubmitProvider({ forkFrom });
    try {
      renderRow(rowOf('u-1'), { storeKey: A });
      act(() => editAndResubmitRow(rowOf('u-1')));
      fireEvent.click(within(editor()).getByRole('button', { name: 'Fork' }));
      await waitFor(() => expect(forkFrom).toHaveBeenCalledWith({ appSessionId: A, messageUuid: 'u-1', content: 'first prompt' }));
      expect(fake.invoked('session.rewind')).toEqual([]);
      await waitFor(() => expect(useComposerStore.getState().inlineEdits.size).toBe(0));
    } finally {
      off();
    }
  });

  // The UX wave, U9 (O-48, A8; Interfaces §4): the edit's Fork reads the one helper for a session on another machine, so a
  // fork that can't work there is drawn disabled with its sentence. The page is made another machine's (its own is not the
  // session's), the session's machine listed over RL2 by a build that doesn't serve the acts.
  it('draws Fork greyed with the helper’s sentence for a session on another machine that can’t fork it', async () => {
    const forkFrom = vi.fn(async () => ({ appSessionId: at('app-fork' as AppSessionId) }));
    const off = registerResubmitProvider({ forkFrom });
    try {
      renderRow(rowOf('u-1'), { storeKey: A });
      act(() => editAndResubmitRow(rowOf('u-1')));
      expect((within(editor()).getByRole('button', { name: 'Fork' }) as HTMLButtonElement).disabled).toBe(false);
      (fake.client as { localMachine: string }).localMachine = OTHER_MACHINE;
      act(() => {
        useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-11-13T10:00:00Z', generation: 1, capabilities: [], owner: true }]);
        useSessions.setState({ listed: new Map([[A, { ...remoteRow(TEST_MACHINE, A_ID), appId: A }]]), listedMachines: new Set([TEST_MACHINE]) });
      });
      const fork = within(editor()).getByRole('button', { name: 'Fork' }) as HTMLButtonElement;
      expect([fork.disabled, fork.getAttribute('aria-disabled')], 'greyed, keeping Tab (ticket 815)').toEqual([false, 'true']);
      expect(accessibleDescription(fork)).toBe('Can’t fork on Studio yet. Update MAWS on Studio and try again.');
      fireEvent.click(fork);
      expect(forkFrom).not.toHaveBeenCalled();
    } finally {
      off();
      (fake.client as { localMachine: string }).localMachine = TEST_MACHINE;
      useMachines.setState({ roster: 'unread', machines: new Map() });
    }
  });

  it('a prompt a hook blocked (W1’s Edit prompt) is edited in the same place and sent as a new message, never rewound', async () => {
    renderRow(rowOf('u-2'), { storeKey: A });
    act(() => editPromptRow(rowOf('u-2')));
    expect(within(editor()).queryByRole('button', { name: 'Fork' })).toBeNull();
    fireEvent.click(within(editor()).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(fake.pending('session.send')).toBe(1));
    expect(fake.invoked('session.rewind')).toEqual([]);
    expect(fake.invoked('session.send')).toEqual([{ appSessionId: A_ID, content: 'second prompt' }]);
  });
});

describe('once the rewind hid the bubble, the composer’s dock carries the resend', () => {
  function mountComposer() {
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <section aria-label="pane 0">
          <Composer appSessionId={A} paneIndex={0} />
        </section>
      </QueryClientProvider>,
    );
  }

  it('a failed resend reads Retry there, which sends again without a second rewind; × puts the text in the composer', async () => {
    mountComposer();
    act(() => editAndResubmitRow(rowOf('u-1')));
    act(() => setResubmit(A, { state: 'rewound_awaiting_send', sendFailed: true })); // as the seam leaves a failed resend
    const line = await screen.findByText('Rewound · the message was not sent');
    const dock = line.closest('[data-edit-mode]') as HTMLElement;
    fireEvent.click(within(dock).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fake.pending('session.send')).toBe(1));
    expect(fake.invoked('session.rewind')).toEqual([]);
    await act(() => fake.fail('session.send', 'still down'));
    await waitFor(() => expect(within(dock).getByRole('button', { name: 'Retry' })).toBeTruthy());
    fireEvent.click(within(dock).getByRole('button', { name: 'Leave the edit' }));
    expect(useComposerStore.getState().inlineEdits.size).toBe(0);
    await waitFor(() => expect(screen.queryByText('Rewound · the message was not sent')).toBeNull());
  });

  it('its Send and × are locked while the send is with the host, so a second click sends nothing', async () => {
    mountComposer();
    act(() => editAndResubmitRow(rowOf('u-1')));
    act(() => setResubmit(A, 'rewound_awaiting_send')); // a rewind the transcript confirmed late: Send is the human's
    const line = await screen.findByText('Rewound · send your edited message');
    const dock = line.closest('[data-edit-mode]') as HTMLElement;
    fireEvent.click(within(dock).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(fake.pending('session.send')).toBe(1));
    expect(within(dock).getByRole('status').textContent).toBe('Sending…');
    const buttons = [within(dock).getByRole('button', { name: 'Send' }), within(dock).getByRole('button', { name: 'Leave the edit' })] as HTMLButtonElement[];
    expect(buttons.map((b) => b.disabled)).toEqual([true, true]);
    buttons.forEach((b) => fireEvent.click(b));
    expect(fake.invoked('session.send')).toHaveLength(1);
    expect(useComposerStore.getState().inlineEdits.size).toBe(1);
    await act(() => fake.reply('session.send', sent));
    await waitFor(() => expect(useComposerStore.getState().inlineEdits.size).toBe(0));
  });
});


it('keeps an oversized replacement in its real bubble editor without rewinding', async () => {
  renderRow(rowOf('u-1'), { storeKey: A });
  act(() => editAndResubmitRow(rowOf('u-1')));
  const text = 'x'.repeat(1024 * 1024 + 1);
  fireEvent.change(field(), { target: { value: text } });
  await act(async () => fireEvent.click(within(editor()).getByRole('button', { name: 'Send' })));
  expect(fake.invoked('session.rewind')).toEqual([]);
  expect(fake.invoked('session.send')).toEqual([]);
  expect(state()).toBe('idle');
  expect(field().value).toBe(text);
  expect(field().readOnly).toBe(false);
  expect(useNotices.getState().notices.some((notice) => notice.text.includes('Message too large'))).toBe(true);
});
