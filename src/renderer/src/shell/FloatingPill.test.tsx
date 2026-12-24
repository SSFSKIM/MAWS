// WR #59: exercise the compact surface with the real Composer/EditorController, including session changes and
// the compact-to-expanded swap. A slot probe cannot catch a draft or keyboard owner surviving the wrong boundary.
// UX wave U10b (O-43; its execution document §F.3, §F.4, M7): the compact surface is the bar, the composer's box alone.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { QueueEntry } from '@shared/engine/session-state-store';
import { LAYOUT_DEFAULTS, type TabRef } from '@shared/ipc/schema/layout';
import type { Draft } from '@shared/ipc/schema/session';
import { humanTurn, record, status, T0 } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at } from '../../../../test/support/machine';
import type { PreloadBridge } from '@shared/ipc/schema';
import { registerSlot, resetSlots } from '../app/slots';
import { Composer } from '../composer/Composer';
import { ComposerAppKeys, focusedSession } from '../composer/ComposerAppKeys';
import { docOf, paragraph, textNode } from '../composer/editor/doc';
import { connectKeys } from '../keymap/dispatcher';
import { itemFor, permission } from '../request-card/test-requests';
import { useAttention } from '../stores/attention';
import { queueComposerAttachment, resetComposerStore, useComposerStore } from '../stores/composer';
import { useLayout } from '../stores/layout';
import { currentSet } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import { mainShowing, ref } from '../test-support/panel';
import { resetShellStores } from '../test-support/shell-stores';
import { FloatingCardLayer, SplitCardLayer } from './FloatingCard';
import { useFloatingCard } from './floating';
import { drawsBesideTheBox } from './FloatingPill';
import { showing } from '../test-support/spaces';

// P5 O6 M2: the page holds addresses; the fake `window.maws` (main) is asked with, and keys its drafts by, the bare ids
const BARE_A = 'app-a' as AppSessionId;
const BARE_B = 'app-b' as AppSessionId;
const A = at(BARE_A);
const B = at(BARE_B);
const tab = (id: AppSessionId): TabRef => ({ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false });
const message = () => screen.getByRole('textbox', { name: 'Message', hidden: true }) as HTMLElement & { editor: Editor };
const compact = () => screen.getByRole('region', { name: 'Chat' });
let queued: QueueEntry[] = [];
let fake: ReturnType<typeof fakeClient>;
let query: QueryClient;
let drafts: Map<AppSessionId, Draft | null>;
let disconnect: () => void;

beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  drafts = new Map();
  queued = [];
  query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fake = fakeClient({
    'session.queue.list': () => ({ entries: queued, paused: false, pauseReason: null }),
    'session.history.list': { entries: [] },
    'session.drafts.get': ({ appSessionId }: { appSessionId: AppSessionId }) => drafts.get(appSessionId) ?? null,
    'session.drafts.set': ({ appSessionId, draft }: { appSessionId: AppSessionId; draft: Draft | null }) => { drafts.set(appSessionId, draft); },
    'session.history.append': undefined,
    'session.send': { messageUuid: null, disposition: 'sent', queueId: 'q-1' },
    'session.interrupt': { stillQueued: [], cancelled: [] },
  });
  window.maws = fake.client as unknown as PreloadBridge;
  // A selected surface, not the now-floating summary cards, gives the panel float something to stand over.
  // Keep the pinned terminal selected for both sessions so switching A/B tests the same live card boundary.
  const terminal = ref('terminal:shared00', true);
  useLayout.setState({
    ...showing(mainShowing(A)),
    panelPinned: [terminal],
    panelBySession: new Map([A, B].map((id) => [id, { tabs: [], activeTabId: terminal.id }])),
  });
  useSessions.setState({ records: new Map([[A, record(A)], [B, record(B)]]), engine: new Map([[A, status(A)], [B, status(B)]]) });
  useFloatingCard.setState({ closed: true, pillTakesFocus: false, column: null, columnDrag: null, pillHost: null });
  registerSlot('composer', Composer);
  disconnect = connectKeys();
  // happy-dom has no layout; either layer is a 1000 x 700 host.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
});
afterEach(() => {
  disconnect();
  cleanup();
  resetSlots();
  query.clear();
  delete (window as { maws?: unknown }).maws;
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function mount(host: 'panel' | 'split' = 'panel') {
  if (host === 'panel') useLayout.getState().setPanel({ floating: true });
  useFloatingCard.setState({ closed: true });
  const body = document.body.appendChild(document.createElement('div'));
  return render(<QueryClientProvider client={query}>
    <ComposerAppKeys />
    <button>Elsewhere</button>
    {host === 'panel' ? <FloatingCardLayer body={{ current: body }} /> : <SplitCardLayer />}
  </QueryClientProvider>);
}

async function stop() {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: '.', code: 'Period', metaKey: true, bubbles: true, cancelable: true }));
  });
}

it('follows panel selection with a separate editor, draft persistence and submission for each session', async () => {
  drafts.set(BARE_B, { doc: docOf([paragraph(textNode('Beta draft'))]), attachments: [], updatedAt: T0 });
  mount();
  await waitFor(() => expect(fake.invoked('session.drafts.get')).toHaveLength(1));
  act(() => void message().editor.commands.insertContent('Alpha private draft'));
  act(() => useLayout.setState({ ...showing(mainShowing(B)) }));
  await waitFor(() => expect(message().editor.getText()).toBe('Beta draft'));
  expect(compact().querySelector('[data-composer]')?.getAttribute('data-composer')).toBe(B);
  fireEvent.click(within(compact()).getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(fake.invoked('session.send')).toEqual([{ appSessionId: BARE_B, content: 'Beta draft' }]));
  act(() => useLayout.setState({ ...showing(mainShowing(A)) }));
  await waitFor(() => expect(message().editor.getText()).toBe('Alpha private draft'));
});

it('routes the keyboard in the compact composer to its pane without expanding; a tab’s selection and a visit for the chat still target normally', async () => {
  const [a, b] = [tab(A), tab(B)];
  useLayout.setState({ ...showing({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [a], activeTabId: a.id }, { tabs: [b], activeTabId: b.id }], focusedPane: 1, splitRatio: 0.5, floating: { sessionTabId: a.id } }, A) });
  useSessions.setState({ engine: new Map([[A, status(A, { engineState: 'running', turn: humanTurn })], [B, status(B, { engineState: 'running', turn: humanTurn })]]) });
  mount('split');
  await waitFor(() => expect(message()).toBeTruthy());
  act(() => message().focus());
  expect(focusedSession()).toBe(A);
  expect(useFloatingCard.getState().closed).toBe(true);
  expect(screen.queryByRole('region', { name: 'Session card' })).toBeNull();
  await stop();
  expect(fake.invoked('session.interrupt').at(-1)).toMatchObject({ appSessionId: BARE_A });

  // The keyboard says which conversation a key acts on (session tabs, Binding 4), so B's tab chosen takes A's keys only once
  // the keyboard has left A's editor.
  act(() => useLayout.getState().activateTab(b.id));
  expect(focusedSession()).toBe(A);
  act(() => (document.activeElement as HTMLElement).blur());
  expect(focusedSession()).toBe(B);
  await stop();
  expect(fake.invoked('session.interrupt').at(-1)).toMatchObject({ appSessionId: BARE_B });
  expect(useFloatingCard.getState().closed).toBe(true);
  // A plain visit shows the space as it was left (session tabs, Binding 5); one for the chat itself (a notification, Show
  // waiting) deliberately opens it, unlike typing in the compact surface.
  act(() => useLayout.getState().openSession(A));
  expect(useFloatingCard.getState().closed).toBe(true);
  act(() => useLayout.getState().goToChat(A));
  expect(currentSet(useLayout.getState().main).focusedPane).toBe(0);
  expect(useFloatingCard.getState().closed).toBe(false);
  expect(await screen.findByRole('region', { name: 'Session card' })).toBeTruthy();
});

it.each([true, false])('a fresh request expands with focus handed over only when compact owned it (%s)', async (ownedFocus) => {
  mount();
  await waitFor(() => expect(message()).toBeTruthy());
  act(() => void message().editor.commands.insertContent('Draft retained across expansion'));
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
  act(() => (ownedFocus ? message() : elsewhere).focus());
  const event = permission();
  const bare = itemFor(event, A);
  const item = { ...bare, id: at(bare.id) };
  act(() => useAttention.setState({ bySession: new Map([[A, [item]]]), requests: new Map([[item.id, event]]) }));
  const card = await screen.findByRole('region', { name: 'Session card' });
  // UX wave U1b: the request is drawn in the session's transcript, never in the composer's place, so the card's own
  // composer takes the keyboard the compact one held
  expect(card.querySelector('[data-docked-frame]')).toBeNull();
  await waitFor(() => expect(ownedFocus ? card.contains(document.activeElement) && message().contains(document.activeElement) : document.activeElement === elsewhere).toBe(true));
  expect(useComposerStore.getState().focusOnMount.has(A)).toBe(false);
  await waitFor(() => expect(message().editor.getText()).toBe('Draft retained across expansion'));
});

// The bar was drawn with nothing above its box: what comes later is seen by the surface's observer
const surfaceOf = (bar: HTMLElement) => bar.querySelector<HTMLElement>('[data-bar-surface]')!;
const boxOf = (bar: HTMLElement) => bar.querySelector<HTMLElement>('[data-composer-box]')!;
const precedes = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

it('draws attached files and a waiting message above the box, on the raised surface', async () => {
  queued = [{ queueId: 'q-9', appSessionId: BARE_A, content: 'Then tidy the summary', createdAt: '2026-11-15T10:00:00.000Z', state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false }];
  window.maws = { ...(fake.client as unknown as PreloadBridge), pathForFile: () => '' } as PreloadBridge; // a dropped file's path, as the preload gives it
  mount();
  await waitFor(() => expect(message()).toBeTruthy());
  queueComposerAttachment(A, { files: [new File(['%PDF-1.4'], 'hall-booking.pdf', { type: 'application/pdf' })], text: '' });
  const bar = compact();
  const files = await within(bar).findByRole('list', { name: 'attachments' });
  expect(files.textContent).toContain('hall-booking.pdf');
  const waiting = await within(bar).findByText('Then tidy the summary');
  await waitFor(() => expect(surfaceOf(bar).hasAttribute('data-raised')).toBe(true));
  for (const above of [files, waiting]) {
    expect(surfaceOf(bar).contains(above)).toBe(true);
    expect(precedes(above, boxOf(bar)), 'above the box').toBe(true);
  }
});

it('reads words or a control outside the box as something above it, and the box, what is hidden, and empty wrappers as nothing', () => {
  const root = document.createElement('div');
  root.innerHTML = '<div><div data-composer-box><p>typed text</p><button>Send</button></div><div hidden><span role="toolbar">Model</span></div><p>   </p></div>';
  expect(drawsBesideTheBox(root)).toBe(false);
  root.insertAdjacentHTML('afterbegin', '<p>Then tidy the summary</p>');
  expect(drawsBesideTheBox(root)).toBe(true);
});
