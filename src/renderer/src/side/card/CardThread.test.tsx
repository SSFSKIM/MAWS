// P2-E1 (M2): the comment card's thread phase (P2-E1 document, D5 and D6; acceptance 3, 4 and 5). A card's Side thread
// turns the card into the thread (no Side tool, no toast; the comment echoed until the thread's anchored prompt
// arrives, then the thread's own rows through the shell's transcript); Reply goes through the human send seam with its
// dispositions read in one place (a reply that started its thread is already the host's); the needs-you strip names what waits; the card yields to the Side pane or a main tab and publishes its
// thread while on screen; a thread whose card went before the fork answered is revealed as the sheet does.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import { anchoredMessage } from '@shared/anchor/message';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { Lineage } from '@shared/graph/session';
import { tabId } from '@shared/ipc/schema/layout';
import { deliverableUrl } from '@shared/maws/deliverable';
import { bareOf } from '@shared/machine/address';
import { item, record, status } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../../test/support/grant-readers';
import { at } from '../../../../../test/support/machine';
import { editAndResubmitRow, editPromptRow } from '../../composer/resubmit-seam';
import { sendHumanPrompt } from '../../composer/submit/send-human-prompt';
import { useSetup } from '../../sessions/store';
import { useAttention } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { isOpen } from '../../stores/layout-model';
import { inlineEditOf, useComposerStore } from '../../stores/composer';
import { useNotices } from '../../stores/notices';
import { resetQueueStore } from '../../stores/queue';
import { useSessions } from '../../stores/sessions';
import { A, panelOf, resetPanelStores } from '../../test-support/panel';
import { ShownProvider } from '../../app/shown';
import { resetSetupStore, trustState } from '../../test-support/setup-intents';
import { openCommentComposer, registerCommentComposer } from '../../tools/code/anchor/anchor';
import { registerRequestRenderer, registerTranscriptActions, useTranscriptStore } from '../../transcript';
import { builder, request, tool, uuid } from '../../transcript/model/test-events';
import { SIDE_TOOL_ID } from '../actions';
import { openComment, registerSidePane } from '../register';
import { showSideChild, sidePaneOf, useSidePane } from '../store';
import { CommentCardHost, type CardFrame } from './CardHost';
import { useCommentCard, type CardHostMode } from './store';
import { preloadOf } from '../../test-support/preload-of';
import { accessibleText } from '../../test-support/accessible-text';

// One spy for every run of the mock's factory (P2-F S): vitest caches an async factory's exports only once it resolves,
// so an importer arriving meanwhile runs the factory again. The transcript's lazy chunks, started at module evaluation,
// reach this module through the owner report's answering while the file's own imports do; under load the two overlap,
// and a `vi.fn()` made inside the factory handed the card one spy and this file another (its replies read undefined).
const seam = vi.hoisted(() => vi.fn<typeof sendHumanPrompt>());
vi.mock('../../composer/submit/send-human-prompt', async (original) => ({ ...(await original<typeof import('../../composer/submit/send-human-prompt')>()), sendHumanPrompt: seam }));

const PARENT = A;
const RECORD = '00000000-0000-4000-8000-0000000000e1';
const ANCHOR: Anchor = { kind: 'artifact-element', locator: '#hero', label: 'Dashboard v1 › h1#hero “Sales overview”', pageUrl: deliverableUrl(bareOf(PARENT), RECORD, 1) }; // P3-L M6b: a legacy anchor, the artifact's page (P5 O6 M2: its URL names main's bare id)
const COMMENT = 'Make the heading larger';
const REPLY = 'Done: the heading is now 48 px.';
const HOST_BOX = { width: 600, height: 800 };
const EMPTY_QUEUE = { entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [] };

// jsdom lays nothing out: the host measures this box, and the virtualiser a viewport and a height per row
const sizes = {
  clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')!,
  clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')!,
  offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!,
};
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => HOST_BOX.width });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => HOST_BOX.height });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-transcript-scroller') ? 2000 : this.hasAttribute('data-index') ? 40 : 0;
    },
  });
});
afterAll(() => {
  for (const [key, descriptor] of Object.entries(sizes)) Object.defineProperty(HTMLElement.prototype, key, descriptor);
});

let fake: FakeClient;
let childId: AppSessionId; // P5 O6 M2: main answers the bare id
let child: AppSessionId; // the page holds its address
let snapshot: SessionEvent[];
let queue: unknown;
let serial = 0;
const showVersion = vi.fn();
const offs: (() => void)[] = [];

beforeEach(() => {
  resetPanelStores();
  resetSetupStore();
  resetQueueStore();
  useSidePane.setState({ panes: new Map() });
  useNotices.setState({ notices: [] });
  useAttention.setState({ bySession: new Map() });
  registerSidePane();
  offs.push(registerCommentComposer(openComment));
  childId = `c5555555-5555-4555-8555-${String(++serial).padStart(12, '0')}` as AppSessionId;
  child = at(childId);
  snapshot = [];
  queue = EMPTY_QUEUE;
  seam.mockReset();
  showVersion.mockClear();
  fake = fakeClient({
    'side.thread.open': { status: 'starting', appSessionId: childId },
    'session.intent.get': null,
    'session.events': () => ({ events: snapshot, lastSeq: snapshot.length, complete: true }),
    'session.queue.list': () => queue,
  });
  window.maws = preloadOf(fake);
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  useCommentCard.setState({ open: null, shownThread: null });
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
});

const FRAME: CardFrame = { scale: 1, offset: { x: 0, y: 0 }, key: 'k1', showVersion };

function mount(frame: CardFrame = FRAME, mode: CardHostMode = 'panel') {
  return render(
    <div className="relative">
      <CommentCardHost subject="subject-1" hostId="h1" host="artifact-page" mode={mode} layout="anchored" accepts={() => true} frame={frame} visible />
    </div>,
  );
}

const card = () => document.querySelector<HTMLElement>('[data-comment-card]');
const lineage = (): Lineage => ({ kind: 'side-thread', parentAppSessionId: PARENT, parentEngineSessionId: null, anchor: ANCHOR, openedBy: 'comment' });
const withRecord = () => act(() => useSessions.setState({ records: new Map(useSessions.getState().records).set(child, { ...record(child), lineage: lineage() }) }));
const replyField = () => screen.getByRole('textbox', { name: 'Reply' }) as HTMLTextAreaElement;
const push = (events: SessionEvent[]) => act(() => fake.event('session.eventBatch', { appSessionId: childId, events }));

// Pick, type the comment, Enter: the fork answers at once and the card turns into the thread.
async function intoThread(frame?: CardFrame, mode?: CardHostMode) {
  mount(frame, mode);
  act(() => openCommentComposer(ANCHOR, { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact-page', hostId: 'h1', rect: { x: 24, y: 0, width: 300, height: 90 } } }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), `${COMMENT}{Enter}`);
  await waitFor(() => expect(card()?.dataset.cardPhase).toBe('thread'));
}

// The thread's own turn: its anchored prompt (with the chip) and the reply.
function threadTurn(b = builder()) {
  b.turn('t1', anchoredMessage({ anchor: ANCHOR, text: COMMENT, destination: 'thread', screenshot: false }));
  b.text('m1', 0, REPLY);
  b.end(['t1']);
  return b;
}

describe('the card becomes the thread', () => {
  it('Side thread adds no Side tool and no toast; the comment is echoed with “Starting…” until the thread’s anchored prompt arrives, then the thread’s rows', async () => {
    await intoThread();
    expect(useCommentCard.getState().open?.phase).toEqual({ kind: 'thread', child, echo: COMMENT });
    expect(panelOf(PARENT)?.tabs.some((t) => t.toolId === SIDE_TOOL_ID) ?? false).toBe(false);
    expect(useNotices.getState().notices).toEqual([]);
    const echo = card()!.querySelector('[data-card-echo]')!;
    expect(echo.textContent).toContain(COMMENT);
    // the word cut (P432): the echo's wait is a quiet spinner named by its words; the field keeps its own placeholder
    expect(echo.textContent).not.toContain('Starting…');
    expect(await within(echo as HTMLElement).findByRole('progressbar', { name: 'Starting…' })).toBeTruthy();
    expect(replyField().disabled).toBe(true); // no record yet
    expect(replyField().placeholder).toBe('Reply…'); // P442

    withRecord();
    await waitFor(() => expect(useTranscriptStore.getState().entries[child]?.phase).toBe('live'));
    expect(card()!.querySelector('[data-card-echo]')).not.toBeNull(); // loaded, nothing of the thread's yet

    push(threadTurn().events);
    await waitFor(() => expect(card()!.querySelector('[data-card-echo]')).toBeNull());
    const thread = within(card()!);
    expect(thread.getByText(COMMENT)).toBeTruthy();
    expect(card()!.querySelector('[data-chip="anchor"]')?.textContent).toBe(ANCHOR.label);
    expect(thread.getByText(REPLY)).toBeTruthy();
    expect(replyField().disabled).toBe(false);
  });

  it('a thread read from disk starts at its anchored prompt: none of the parent’s copied history', async () => {
    const b = builder();
    b.turn('p1', 'The parent’s copied prompt');
    b.text('pm1', 0, 'The parent’s copied answer.');
    b.end(['p1']);
    snapshot = threadTurn(b).events;
    await intoThread();
    withRecord();
    await waitFor(() => expect(within(card()!).getByText(REPLY)).toBeTruthy());
    expect(card()!.textContent).not.toContain('The parent’s copied');
  });

  it('the owner channel’s marks draw through MAWS’s presenter, without the resume line', async () => {
    const b = builder();
    b.turn('t1', anchoredMessage({ anchor: ANCHOR, text: COMMENT, destination: 'thread', screenshot: false }));
    b.text('m1', 0, '<need-input>Larger by how much?</need-input>');
    b.end(['t1']);
    snapshot = b.events;
    await intoThread();
    withRecord();
    await waitFor(() => expect(within(card()!).getByText('Larger by how much?')).toBeTruthy());
    expect(card()!.textContent).not.toContain('<need-input>');
    expect(card()!.textContent).not.toContain('Resume this session to answer.');
  });

  it('a Side thread send answered after the card closed reveals the thread as the sheet does', async () => {
    fake = fakeClient({ 'session.intent.get': null });
    window.maws = preloadOf(fake);
    mount();
    act(() => openCommentComposer(ANCHOR, { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact-page', hostId: 'h1' } }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), `${COMMENT}{Enter}`);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await act(() => fake.reply('side.thread.open', { status: 'starting', appSessionId: childId }));
    expect(sidePaneOf(useSidePane.getState(), PARENT).view).toEqual({ kind: 'thread', childAppSessionId: child });
    expect(panelOf(PARENT)?.tabs.some((t) => t.toolId === SIDE_TOOL_ID)).toBe(true);
    expect(useCommentCard.getState().open).toBeNull();
  });
});

describe('Reply through the human send seam', () => {
  async function ready(frame?: CardFrame) {
    snapshot = threadTurn().events;
    await intoThread(frame);
    withRecord();
    await waitFor(() => expect(within(card()!).getByText(REPLY)).toBeTruthy());
  }

  // P3-F (L154): a host's `onSending` (a document's card, which records what was sent in its thread) is told of a reply
  // as it sets out and then whether it went, as it is of the comment
  it('tells the host’s onSending as a reply sets out, then whether it went', async () => {
    const settle = vi.fn<(went: boolean) => void>();
    const onSending = vi.fn<NonNullable<CardFrame['onSending']>>(() => settle);
    await ready({ ...FRAME, onSending });
    onSending.mockClear(); // the comment's own send, the composer's
    settle.mockClear();
    seam.mockImplementationOnce(async () => {
      expect(onSending, 'told before the seam answers').toHaveBeenCalledTimes(1);
      expect(settle).not.toHaveBeenCalled();
      return { disposition: 'sent', started: false };
    });
    await userEvent.type(replyField(), 'Also the subtitle{Enter}');
    await waitFor(() => expect(replyField().value).toBe(''));
    expect(onSending).toHaveBeenCalledWith(useCommentCard.getState().open, { text: 'Also the subtitle', destination: 'thread' });
    expect(settle.mock.calls).toEqual([[true]]);

    seam.mockResolvedValueOnce({ disposition: 'refused', started: false, reason: 'The session is starting' });
    await userEvent.type(replyField(), 'Again{Enter}');
    await waitFor(() => expect(within(card()!).getByRole('alert').textContent).toContain('The session is starting'));
    seam.mockRejectedValueOnce(new Error('host write failed'));
    await userEvent.click(within(card()!).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(card()!).getByRole('alert').textContent).toContain('host write failed'));
    expect(onSending.mock.calls.map(([, sending]) => sending.text)).toEqual(['Also the subtitle', 'Again', 'Again']);
    expect(settle.mock.calls).toEqual([[true], [false], [false]]);
  });

  it('sends with origin comment; sent, steered and queued clear the field', async () => {
    await ready();
    for (const disposition of ['sent', 'steered', 'queued'] as const) {
      seam.mockResolvedValueOnce(disposition === 'queued' ? { disposition, started: false, queueId: 'q1' } : { disposition, started: false });
      await userEvent.type(replyField(), `Also the subtitle{Enter}`);
      await waitFor(() => expect(replyField().value).toBe(''));
      expect(card()!.querySelector('[role="alert"]')).toBeNull();
    }
    expect(seam.mock.calls.map(([id, content, options]) => [id, content, options])).toEqual(Array(3).fill([child, 'Also the subtitle', { origin: 'comment' }]));
  });

  it('the one-writer rule: a reply holding the consent sentence goes out reading no grant', async () => {
    await ready();
    seam.mockResolvedValueOnce({ disposition: 'sent', started: false });
    await userEvent.type(replyField(), `${TYPED_CONSENT.replace(/[{[]/g, (c) => c + c)}{Enter}`);
    await waitFor(() => expect(seam).toHaveBeenCalledTimes(1));
    expectNoGrantSent(seam.mock.calls[0]![1] as string);
  });

  it('refused keeps the text with the reason and Retry; a thrown host error reads as a refusal with its message', async () => {
    await ready();
    seam.mockResolvedValueOnce({ disposition: 'refused', started: false, reason: 'The session is starting' });
    await userEvent.type(replyField(), 'Again{Enter}');
    await waitFor(() => expect(within(card()!).getByRole('alert').textContent).toContain('The session is starting'));
    expect(replyField().value).toBe('Again');

    seam.mockRejectedValueOnce(new Error('host write failed'));
    await userEvent.click(within(card()!).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(card()!).getByRole('alert').textContent).toContain('host write failed'));
    expect(replyField().value).toBe('Again');

    seam.mockResolvedValueOnce({ disposition: 'sent', started: false });
    await userEvent.click(within(card()!).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(replyField().value).toBe(''));
    expect(card()!.querySelector('[role="alert"]')).toBeNull();
    expect(seam).toHaveBeenCalledTimes(3);
  });

  it('a refusal while the thread’s engine exited without a budget release also offers the Side pane, where Resume is', async () => {
    await ready();
    act(() => useSessions.setState({ engine: new Map(useSessions.getState().engine).set(child, status(child, { process: 'exited' } as never)) }));
    seam.mockResolvedValueOnce({ disposition: 'refused', started: false, reason: 'The session has ended' });
    await userEvent.type(replyField(), 'Again{Enter}');
    const alert = await waitFor(() => within(card()!).getByRole('alert'));
    await userEvent.click(within(alert).getByRole('button', { name: 'Open in Side pane' }));
    expect(sidePaneOf(useSidePane.getState(), PARENT).view).toEqual({ kind: 'thread', childAppSessionId: child });
    expect(useCommentCard.getState().open).toBeNull();
  });

  it('queued: the host queue’s held bubble at the thread’s tail, replaced by the user row once the host submits it', async () => {
    await ready();
    const held = { queueId: 'q1', appSessionId: childId, content: 'Also the subtitle', createdAt: new Date().toISOString(), state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    seam.mockImplementationOnce(async () => {
      fake.event('session.queue', { appSessionId: childId, ...EMPTY_QUEUE, entries: [held] });
      return { disposition: 'queued', started: false, queueId: 'q1' };
    });
    await userEvent.type(replyField(), 'Also the subtitle{Enter}');
    const heldBubble = () => card()!.querySelector('[data-pending="held"]');
    await waitFor(() => expect(heldBubble()?.textContent).toContain('Also the subtitle'));

    const b = threadTurn();
    b.turn('t2', 'Also the subtitle');
    act(() => fake.event('session.queue', { appSessionId: childId, ...EMPTY_QUEUE }));
    push(b.events);
    await waitFor(() => expect(heldBubble()).toBeNull());
    expect(within(card()!).getAllByRole('region', { name: 'Your message' }).at(-1)!.textContent).toContain('Also the subtitle');
  });

  // L121 (P2-F): Desktop's "Sent to Claude" on the reply's row, by X22's delivered rule (the engine's `started` for the
  // uuid beside the host's own row, or a replayed one), never by the host's optimistic write alone
  it('marks a sent reply’s row “Sent to Claude” once the engine starts it, and not before', async () => {
    await ready();
    seam.mockResolvedValueOnce({ disposition: 'sent', started: false, messageUuid: uuid('t2') });
    await userEvent.type(replyField(), 'Also the subtitle{Enter}');
    await waitFor(() => expect(replyField().value).toBe(''));
    const b = threadTurn();
    b.turn('t2', 'Also the subtitle');
    push(b.events.slice(-2)); // the host's own row: not delivered yet
    const replyRow = () => within(card()!).getAllByRole('region', { name: 'Your message' }).at(-1)!;
    await waitFor(() => expect(replyRow().textContent).toContain('Also the subtitle'));
    await act(async () => {});
    expect(within(replyRow()).queryByRole('img', { name: 'Sent to Claude' })).toBeNull();
    push([b.emit('command.lifecycle', { commandUuid: uuid('t2'), state: 'started' })]);
    // the word cut (P443): the mark is a check, "Sent to Claude" its name and its tooltip, which the keyboard reaches
    const mark = await waitFor(() => within(replyRow()).getByRole('img', { name: 'Sent to Claude' }));
    expect(mark.textContent).toBe('✓');
    expect(mark.getAttribute('title')).toBeNull();
    expect(mark.tabIndex).toBe(0);
    const rows = within(card()!).getAllByRole('region', { name: 'Your message' });
    expect(within(rows[0]!).queryByRole('img', { name: 'Sent to Claude' }), 'the comment the card did not send this time carries no mark').toBeNull();
  });

  it('a queued reply is marked once the host releases it under its minted uuid and the engine starts it', async () => {
    await ready();
    seam.mockResolvedValueOnce({ disposition: 'queued', started: false, queueId: 'q3' });
    await userEvent.type(replyField(), 'Later then{Enter}');
    await waitFor(() => expect(replyField().value).toBe(''));
    const b = threadTurn();
    b.emit('queue.transition', { action: 'release', queueId: 'q3', messageUuid: uuid('t3'), reason: null }); // the host's release, journalled
    b.turn('t3', 'Later then');
    b.emit('command.lifecycle', { commandUuid: uuid('t3'), state: 'started' });
    // the host journals the batch as it sends it, so the watch the release starts, subscribed during this batch's
    // delivery and so hearing only the next (perf-under-load M3: as Electron delivers), reads the row and its start there
    snapshot.push(...b.events.slice(-4));
    push(b.events.slice(-4));
    await waitFor(() => expect(within(within(card()!).getAllByRole('region', { name: 'Your message' }).at(-1)!).getByRole('img', { name: 'Sent to Claude' })).toBeTruthy());
  });

  // P2-A's final shape: the seam starts a released thread first and then sends, so a started reply is already the host's
  it('a reply that started its thread is sent: the field clears and Reply stays enabled', async () => {
    await ready();
    seam.mockResolvedValueOnce({ disposition: 'sent', started: true, messageUuid: 'm' as never });
    await userEvent.type(replyField(), 'Wake up and do it{Enter}');
    await waitFor(() => expect(replyField().value).toBe(''));
    expect(replyField().disabled).toBe(false);
    expect(card()!.querySelector('[role="alert"]')).toBeNull();
  });

  // Whole-branch review (fix wave): a released thread whose host queue is paused resumes with the reply queued; the held
  // bubble draws it, the card draws no bubble of its own and the field is free
  it('started, then the reply held by the host queue: one bubble (the held one) and Reply enabled', async () => {
    await ready();
    seam.mockResolvedValueOnce({ disposition: 'queued', started: true, queueId: 'q2' });
    await userEvent.type(replyField(), 'Wake up and do it{Enter}');
    await waitFor(() => expect(replyField().value).toBe(''));
    const held = { queueId: 'q2', appSessionId: childId, content: 'Wake up and do it', createdAt: new Date().toISOString(), state: 'queued', messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    act(() => fake.event('session.queue', { appSessionId: childId, ...EMPTY_QUEUE, paused: true, pauseReason: 'user', entries: [held] }));
    await waitFor(() => expect(card()!.querySelector('[data-pending="held"]')?.textContent).toContain('Wake up and do it'));
    expect(replyField().disabled).toBe(false);
  });

  // P2-F F-C1 (C scalpel-3#1): as the comment form's own refusal after its presentation went
  it.each([
    ['Close', () => userEvent.click(within(card()!).getByRole('button', { name: 'Close' }))],
    ['Open as tab', () => userEvent.click(within(card()!).getByRole('button', { name: 'Open as tab' }))],
  ])('a reply refused after the card went (%s) is a toast with its reason, the reply one click from the clipboard', async (_way, leave) => {
    await ready();
    let answer!: (result: Awaited<ReturnType<typeof sendHumanPrompt>>) => void;
    seam.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await userEvent.type(replyField(), 'Also the subtitle{Enter}');
    await leave();
    expect(card()).toBeNull();
    await act(async () => answer({ disposition: 'refused', started: false, reason: 'The session has ended' }));
    const notices = useNotices.getState().notices;
    expect(notices.map((n) => n.text)).toEqual(['The reply was not sent: The session has ended']);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    notices[0]!.actions.find((a) => a.label === 'Copy reply')!.run();
    expect(writeText).toHaveBeenCalledWith('Also the subtitle');
  });

  // tech debt (L117): the clipboard refusing the reply is said, in the toast that still offers it (acting on a toast
  // dismisses it, ToastHost's rule, so the offer moves to the failure's own toast)
  it('a refused copy of a late-refused reply says so and keeps the reply one click from the clipboard', async () => {
    await ready();
    let answer!: (result: Awaited<ReturnType<typeof sendHumanPrompt>>) => void;
    seam.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await userEvent.type(replyField(), 'Also the subtitle{Enter}');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Close' }));
    await act(async () => answer({ disposition: 'refused', started: false, reason: 'The session has ended' }));
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      // a plain function, not a vi.fn: a mock's result tracking would handle the rejection itself
      const written: string[] = [];
      let refuse = true;
      const writeText = async (text: string) => {
        written.push(text);
        if (refuse) throw new Error('Document is not focused.');
      };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      const copyReply = async () => {
        const notice = useNotices.getState().notices[0]!;
        await act(async () => {
          notice.actions.find((a) => a.label === 'Copy reply')!.run();
          useNotices.getState().dismiss(notice.id); // as the host does on the action's click
        });
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      };
      await copyReply();
      const notices = useNotices.getState().notices;
      expect(notices.map((n) => [n.level, n.text, n.actions.map((a) => a.label)])).toEqual([['warning', 'The reply was not copied: Document is not focused.', ['Copy reply']]]);
      expect(unhandled).not.toHaveBeenCalled();
      refuse = false;
      await copyReply();
      expect(written).toEqual(['Also the subtitle', 'Also the subtitle']);
      expect(useNotices.getState().notices).toEqual([]);
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('a reply the seam took after the card went says nothing', async () => {
    await ready();
    let answer!: (result: Awaited<ReturnType<typeof sendHumanPrompt>>) => void;
    seam.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await userEvent.type(replyField(), 'Also the subtitle{Enter}');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Close' }));
    await act(async () => answer({ disposition: 'sent', started: false }));
    expect(useNotices.getState().notices).toEqual([]);
  });

  // P2-F F-C1 (C scalpel-3#4): a disabled field drops the browser's focus, so Reply is read-only while its send is out
  it('keeps the field focused through an asynchronous send: read-only while it is out, never disabled', async () => {
    await ready();
    let answer!: (result: Awaited<ReturnType<typeof sendHumanPrompt>>) => void;
    seam.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await userEvent.type(replyField(), 'Also the subtitle{Enter}');
    expect(replyField().disabled).toBe(false);
    expect(replyField().readOnly).toBe(true);
    expect(document.activeElement).toBe(replyField());
    await act(async () => answer({ disposition: 'sent', started: false }));
    expect(replyField().readOnly).toBe(false);
    expect(document.activeElement).toBe(replyField());
    await userEvent.keyboard('Next');
    expect(replyField().value).toBe('Next');
  });
});

describe('needs you', () => {
  // UX wave U1b: the prompt is drawn at the thread's end, through the end row (`request-end`) the host's renderer draws
  it('a pending permission: the request card at the thread’s end, and the strip above Reply with Open in Side pane and Open as tab', async () => {
    offs.push(registerRequestRenderer((slot) => <div data-request-card="">{`Approval needed · ${slot.id}`}</div>));
    const b = threadTurn();
    b.turn('t2', 'Edit the page');
    b.toolUse('e1', 'Edit', { file_path: '/r/dashboard.html' });
    b.emit('permission.requested', { requestId: request('r1'), toolUseId: tool('e1'), toolName: 'Edit', displayName: null, input: {}, description: null, decisionReasonType: null, suggestions: [], blockedPath: null });
    snapshot = b.events;
    await intoThread();
    withRecord();
    act(() => useAttention.setState({ bySession: new Map([[child, [item(child, 'permission', new Date().toISOString())]]]) }));
    await waitFor(() => expect(card()!.querySelector('[data-request-card]')?.textContent).toBe('Approval needed · request-end'));
    const strip = card()!.querySelector<HTMLElement>('[data-needs-you]')!;
    expect(strip.dataset.needsYou).toBe('attention');
    // the word cut (P440): the waiting disc and a noun drawn, the sentence heard
    expect(strip.querySelector('[data-needs-noun]')?.textContent).toBe('Permission');
    expect(strip.querySelector('[data-needs-noun]')?.getAttribute('aria-hidden')).toBe('true');
    expect(strip.querySelector('[data-needs-disc]')).not.toBeNull();
    expect(accessibleText(strip)).toContain('Waiting for your permission');
    expect(within(strip).getByRole('button', { name: 'Open in Side pane' })).toBeTruthy();
    expect(within(strip).getByRole('button', { name: 'Open as tab' })).toBeTruthy();
  });

  it('a start waiting on trust offers the folder decision inside the comment and continues its pending operation', async () => {
    await intoThread();
    act(() => useSetup.getState().dock(child, { kind: 'trust', trust: trustState(), message: null }));
    const strip = card()!.querySelector<HTMLElement>('[data-needs-you]')!;
    expect(strip.dataset.needsYou).toBe('setup-card');
    expect(strip.textContent).toContain(trustState().directory);
    expect(within(strip).getByRole('button', { name: 'Start without trusting' })).toBeTruthy();
    await userEvent.click(within(strip).getByRole('button', { name: 'Trust and start' }));
    await waitFor(() => expect(fake.invoked('session.start')).toContainEqual({ appSessionId: childId, message: null, options: { trust: 'accepted' } }));
    expect(card()).not.toBeNull();
  });

  it('a terminal holding the thread: “Held by …” with Open as tab only, and Reply disabled', async () => {
    await intoThread();
    act(() => useSessions.setState({ records: new Map(useSessions.getState().records).set(child, { ...record(child), lineage: lineage(), holder: { kind: 'terminal', pid: 4242 } }) }));
    const strip = card()!.querySelector<HTMLElement>('[data-needs-you]')!;
    expect(strip.textContent).toContain('Held by terminal · 4242');
    expect(strip.querySelector('[data-needs-disc]'), 'a held thread keeps its words, with no waiting disc').toBeNull();
    expect(within(strip).queryByRole('button', { name: 'Open in Side pane' })).toBeNull();
    expect(within(strip).getByRole('button', { name: 'Open as tab' })).toBeTruthy();
    expect(replyField().disabled).toBe(true);
  });
});

// P2-F F-C1 (C scalpel-3#2): a nested layer's Escape (the turn summary's Radix popover, portalled out of the card's DOM
// but bubbling through its React tree) closes that layer only; the card and its unsent Reply stay
describe('Escape in a nested layer', () => {
  it('closes the turn summary and leaves the card open with its draft; the next Escape dismisses the card', async () => {
    const b = builder(); // a turn with a tool call, so its divider offers the summary
    b.turn('t1', anchoredMessage({ anchor: ANCHOR, text: COMMENT, destination: 'thread', screenshot: false }));
    b.toolUse('x1', 'Bash', { command: 'ls' }, 'm0', 0);
    b.result('x1', 'a');
    b.text('m1', 0, REPLY);
    b.end(['t1'], { durationMs: 4_000 });
    snapshot = b.events;
    await intoThread();
    withRecord();
    await waitFor(() => expect(within(card()!).getByText(REPLY)).toBeTruthy());
    await userEvent.type(replyField(), 'Unsent');
    await userEvent.click(within(card()!).getAllByRole('button', { name: 'Turn summary' })[0]!);
    const popover = await waitFor(() => document.querySelector<HTMLElement>('.transcript-popover')!);
    expect(card()!.contains(popover)).toBe(false);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('.transcript-popover')).toBeNull());
    expect(card()).not.toBeNull();
    expect(replyField().value).toBe('Unsent');
    fireEvent.keyDown(replyField(), { key: 'Escape' });
    expect(card()).toBeNull();
  });
});

describe('where the thread is drawn', () => {
  // A main tab's card stays mounted under a side column that covers the main area
  it('withdraws its thread while its host is covered, and publishes it again once revealed', async () => {
    const under = (shown: boolean) => (
      <ShownProvider shown={shown}>
        <CommentCardHost subject="subject-1" hostId="h1" host="artifact-page" mode="tab" layout="anchored" accepts={() => true} frame={FRAME} visible />
      </ShownProvider>
    );
    const view = render(under(true));
    act(() => openCommentComposer(ANCHOR, { appSessionId: PARENT, placement: { kind: 'card', host: 'artifact-page', hostId: 'h1', rect: { x: 24, y: 0, width: 300, height: 90 } } }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), `${COMMENT}{Enter}`);
    await waitFor(() => expect(useCommentCard.getState().shownThread).toMatchObject({ parent: PARENT, child }));
    view.rerender(under(false));
    expect(card()?.dataset.cardPhase, 'the card stays').toBe('thread');
    expect(useCommentCard.getState().shownThread).toBeNull();
    view.rerender(under(true));
    expect(useCommentCard.getState().shownThread).toMatchObject({ parent: PARENT, child });
  });

  it('Open as tab opens the thread as a main tab and closes the card', async () => {
    await intoThread();
    await userEvent.click(within(card()!.querySelector('header')!).getByRole('button', { name: 'Open as tab' }));
    expect(isOpen(useLayout.getState().main, tabId({ kind: 'session', appSessionId: child }))).toBe(true);
    expect(useCommentCard.getState().open).toBeNull();
  });

  it('Open in Side pane shows the thread in the parent’s Side pane and closes the card', async () => {
    await intoThread();
    act(() => useAttention.setState({ bySession: new Map([[child, [item(child, 'question', new Date().toISOString())]]]) }));
    await userEvent.click(within(card()!.querySelector<HTMLElement>('[data-needs-you]')!).getByRole('button', { name: 'Open in Side pane' }));
    expect(sidePaneOf(useSidePane.getState(), PARENT).view).toEqual({ kind: 'thread', childAppSessionId: child });
    expect(useCommentCard.getState().open).toBeNull();
  });

  it('closes when the Side pane draws the same thread, or a main tab opens it', async () => {
    await intoThread();
    act(() => showSideChild(PARENT, child));
    expect(useCommentCard.getState().open).toBeNull();

    act(() => useSidePane.setState({ panes: new Map() }));
    childId = `c5555555-5555-4555-8555-${String(++serial).padStart(12, '0')}` as AppSessionId;
    child = at(childId);
    fake = fakeClient({ 'side.thread.open': { status: 'starting', appSessionId: childId }, 'session.intent.get': null });
    window.maws = preloadOf(fake);
    cleanup();
    await intoThread();
    act(() => useLayout.getState().openTab({ kind: 'session', appSessionId: child }));
    expect(useCommentCard.getState().open).toBeNull();
  });

  it('publishes its thread while on screen, and withdraws it when it closes', async () => {
    await intoThread();
    expect(useCommentCard.getState().shownThread).toEqual({ parent: PARENT, child, mode: 'panel' });
    await userEvent.click(within(card()!.querySelector('header')!).getByRole('button', { name: 'Close' }));
    expect(useCommentCard.getState().shownThread).toBeNull();
  });

  // the unread rule leaves a main tab's card unread under Overview (session/visibility.ts), so the thread names its host's placement
  it('publishes a main tab host’s thread with that placement', async () => {
    await intoThread(undefined, 'tab');
    expect(useCommentCard.getState().shownThread).toEqual({ parent: PARENT, child, mode: 'tab' });
  });
});

// P2-F F-C1 (C scalpel-3#3): the card's transcript is its thread's, whatever the main pane shows, so its Edit edits the
// thread's message (the registered default reads the main pane's active tab)
describe('the thread’s Edit', () => {
  it('edits the thread’s own message in place while the main pane shows the parent', async () => {
    offs.push(registerTranscriptActions({ editAndResubmit: editAndResubmitRow, editPrompt: editPromptRow })); // as App.tsx's C7 block
    act(() => useLayout.getState().openTab({ kind: 'session', appSessionId: PARENT }));
    snapshot = threadTurn().events;
    await intoThread();
    withRecord();
    await waitFor(() => expect(within(card()!).getByText(REPLY)).toBeTruthy());
    const row = within(card()!).getAllByRole('region', { name: 'Your message' })[0]!;
    await userEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    expect(inlineEditOf(useComposerStore.getState(), child)?.messageUuid).toBe(uuid('t1'));
    expect(inlineEditOf(useComposerStore.getState(), PARENT)).toBeNull();
  });
});

describe('the thread’s artifact row', () => {
  // P3-L M6b: the card's artifact is the one its (legacy) anchor's page names; the viewer's `showVersion` follows the
  // latest when n is its last version (`selectionOf`), so the number goes as it is
  it('Open on the card’s own artifact shows that version in the card’s viewer; another artifact goes to the registered action', async () => {
    const registered = vi.fn();
    offs.push(registerTranscriptActions({ openArtifact: registered }));
    const b = threadTurn();
    b.turn('t2', 'Update it');
    const update = (id: string, deliverableId: string, version: number) => {
      b.toolUse(id, 'mcp__maws__artifact_update', { id: 'dash', html_path: 'dash.html' });
      b.result(id, [{ type: 'text', text: JSON.stringify({ status: 'updated', id: 'dash', deliverableId, version, title: 'Dashboard', externalReferences: 0, ownerAppSessionId: PARENT }) }]);
    };
    update('a3', RECORD, 3);
    update('a2', RECORD, 2);
    update('ax', '00000000-0000-4000-8000-0000000000e2', 4);
    b.end(['t2']);
    snapshot = b.events;
    await intoThread();
    withRecord();
    await waitFor(() => expect(card()!.querySelectorAll('[data-artifact]')).toHaveLength(3));
    const open = (n: number) => fireEvent.click(within(card()!.querySelectorAll<HTMLElement>('[data-artifact]')[n]!).getByRole('button', { description: 'Open' }) /* the word cut (T103): the artifact's name is the press */);
    open(0);
    expect(showVersion).toHaveBeenLastCalledWith({ version: 3 }); // an E2 answer names no revision: its ordinal
    open(1);
    expect(showVersion).toHaveBeenLastCalledWith({ version: 2 });
    open(2);
    expect(showVersion).toHaveBeenCalledTimes(2);
    expect(registered).toHaveBeenCalledWith(PARENT, '00000000-0000-4000-8000-0000000000e2', { version: 4 });
  });

  // P4-B4: an artifact link's place reaches the open too: the card's own page shows the version a `#v<id>` names in the
  // card's viewer; another artifact opens at its place through the registered action
  it('a link in the thread opens at its place: the card’s page at the version it names, another artifact at its block', async () => {
    const registered = vi.fn();
    const OTHER = '00000000-0000-4000-8000-0000000000e3';
    offs.push(registerTranscriptActions({ openArtifact: registered, openArtifactTab: vi.fn() }));
    const b = builder();
    b.turn('t1', anchoredMessage({ anchor: ANCHOR, text: COMMENT, destination: 'thread', screenshot: false }));
    b.text('m1', 0, `Compare [the draft](maws-artifact:${RECORD}#v2) and [the plan](maws-artifact:${OTHER}#block=b7).`);
    b.end(['t1']);
    snapshot = b.events;
    await intoThread();
    withRecord();
    const chip = async (name: string) => within(card()!).findByRole('button', { name });
    fireEvent.click(await chip('the draft'));
    expect(showVersion).toHaveBeenLastCalledWith('latest', { version: 2 });
    fireEvent.click(await chip('the plan'));
    expect(registered).toHaveBeenLastCalledWith(expect.any(String), OTHER, undefined, { block: 'b7' });
  });
  // UX wave U6d (decision 7): with the artifact also open as a main tab, a mention of the card's own artifact keeps
  // opening in the card's viewer, so the person stays on the page they comment on; any other artifact follows the
  // registered rule, which shows its open main tab
  it('a link to the card’s own artifact opens in the card’s viewer even when a main tab shows it; another shows its main tab', async () => {
    const registered = vi.fn();
    const showOpenArtifactTab = vi.fn(() => true);
    const OTHER = '00000000-0000-4000-8000-0000000000e3';
    offs.push(registerTranscriptActions({ openArtifact: registered, openArtifactTab: vi.fn(), showOpenArtifactTab }));
    const b = builder();
    b.turn('t1', anchoredMessage({ anchor: ANCHOR, text: COMMENT, destination: 'thread', screenshot: false }));
    b.text('m1', 0, `Compare [the draft](maws-artifact:${RECORD}) and [the plan](maws-artifact:${OTHER}#block=b7).`);
    b.end(['t1']);
    snapshot = b.events;
    await intoThread();
    withRecord();
    const chip = async (name: string) => within(card()!).findByRole('button', { name });
    fireEvent.click(await chip('the draft'));
    expect(showVersion).toHaveBeenLastCalledWith('latest');
    expect(showOpenArtifactTab).not.toHaveBeenCalled();
    fireEvent.click(await chip('the plan'));
    expect(showOpenArtifactTab).toHaveBeenLastCalledWith(expect.any(String), OTHER, { block: 'b7' });
    expect(registered).not.toHaveBeenCalled();
  });
});
