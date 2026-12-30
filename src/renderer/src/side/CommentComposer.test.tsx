// E3 (M3): the comment composer's sheet (E3 execution document, Acceptance 1 and M3's decisions): what the sheet does apart
// from the form it shares with the card (card/CommentCard.test.tsx): its toasts, its screenshot, a parent on another machine.
// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, decision 19): the sheet shows the card's
// checkbox, "Send to main", its caption as its title; ticked, the comment goes through the session's port.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { accessibleDescription } from '../test-support/accessible-text';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { Intent } from '@shared/ipc/schema/intent';
import type { PreloadBridge } from '@shared/ipc/schema';
import { record, remoteRow, status } from '../../../../test/support/builders';
import { addressOf } from '@shared/machine/address';
import type { MachineState } from '@shared/ipc/schema/machines';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { fileLineAnchor } from '../tools/code/anchor/anchor';
import { resetShellStores } from '../test-support/shell-stores';
import { CommentComposerHost, openComposer, useCommentComposer } from './CommentComposer';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a'; // UX wave U5a
import { followIntents, forgetIntent } from '../stores/intents'; // RW6
import { TOAST_DURATION_MS, ToastHost } from '../app/ToastHost';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { shownSession } from '../panel/host';
import { useMachines } from '../stores/machines';
import { resetPlaceNotes } from './card/store';
import { sidePaneOf, useSidePane } from './store'; // RW10 G10
import { T0 } from '../../../../test/support/builders';

// P5 O6 M2: main is asked and answers with the bare id; the page holds its address
const PARENT_ID = 'a1111111-1111-4111-8111-111111111111' as AppSessionId;
const PARENT = at(PARENT_ID);
const ANCHOR = fileLineAnchor('/work/repo/src/x.ts', 42);

let fake: FakeClient;

function withParent(process: 'ready' | 'exited') {
  const s = useSessions.getState();
  const engine = status(PARENT, { process } as never);
  useSessions.setState({ records: new Map([[PARENT, record(PARENT, { title: { text: 'Q3 plan', source: 'user' } })]]), engine: new Map([[PARENT, engine]]), recordsVersion: s.recordsVersion + 1 });
}

const BUILT = [{ type: 'text', text: 'the built message' }];
const MAIN_SENDS = { 'side.comment.content': { content: BUILT }, 'session.queue.list': { entries: [], paused: false }, 'session.send': { messageUuid: null, disposition: 'sent', queueId: 'q0' } } as const;
const box = () => screen.getByRole('checkbox', { name: 'Send to main' }) as HTMLInputElement;
// board ticket 815: the box's tip is its description; a fixed box keeps Tab, drawn aria-disabled
const titleOf = (input: HTMLInputElement) => accessibleDescription(input);
const fixed = (input: HTMLInputElement) => input.getAttribute('aria-disabled') === 'true';
const descriptionOf = (element: Element) => document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent ?? null;

beforeEach(() => {
  resetShellStores();
  resetLaneAStore();
  resetPlaceNotes(); // UX wave U5a: and the hand-off toasts it follows
  useNotices.setState({ notices: [] });
  fake = fakeClient(MAIN_SENDS);
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  cleanup();
  useCommentComposer.setState({ open: null });
});

const show = () => {
  render(<CommentComposerHost />);
  act(() => openComposer(ANCHOR, { appSessionId: PARENT }));
};

describe('the comment composer', () => {
  // RW10 G10: beside a chat on another machine a comment opens a side thread there, once; where the machine is away for a
  // moment it stays in the form, its destination as chosen; and where the session takes none at all (an older build,
  // another member's machine) the checkbox is ticked and locked, and the comment goes to its main conversation
  describe('for a parent on another machine', () => {
    const remote = addressOf(OTHER_MACHINE, PARENT_ID);
    const studio = (over: Partial<MachineState> = {}): MachineState => ({ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: T0, generation: 0, capabilities: ['rl2.side-threads'], owner: true, ...over });
    const open = (machine: MachineState) => {
      useMachines.getState().applyRoster([machine]);
      useSessions.setState({ records: new Map([[remote, record(remote)]]), engine: new Map([[remote, status(remote)]]), listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, PARENT_ID), appId: remote }]]), listedMachines: new Set([OTHER_MACHINE]) });
      render(<CommentComposerHost />);
      act(() => openComposer({ ...ANCHOR, screenshot: SHOT }, { appSessionId: remote }));
    };
    const SHOT = { path: '/user-data/browser/crops/one.png', width: 640, height: 480 };
    afterEach(() => useSessions.setState({ listed: new Map(), listedMachines: new Set() }));

    it('opens a side thread there, its picture drawn from this Mac, and asks for it once however long its end takes', async () => {
      fake = fakeClient({ ...MAIN_SENDS, 'side.screenshot.preview': { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' } });
      window.maws = fake.client as unknown as PreloadBridge;
      open(studio());
      expect([box().checked, fixed(box())]).toEqual([false, false]);
      await screen.findByRole('img', { name: 'Screenshot · 640 × 480' });
      await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), 'Why twice?{Enter}{Enter}');
      expect(fake.invoked('side.thread.open')).toEqual([{ appSessionId: PARENT_ID, from: { kind: 'comment', anchor: ANCHOR, text: 'Why twice?', screenshot: SHOT } }]);
      await act(() => fake.fail('side.thread.open', 'Studio hasn’t confirmed this yet', 'timeout', { pending: 'p1' }));
      expect(fake.invoked('remote.outcome')).toEqual([{ act: 'p1' }]);
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment' }), { key: 'Enter' });
      await act(() => fake.reply('remote.outcome', { ok: true, value: { status: 'starting', appSessionId: 'thread-1' } })); // named as its machine names it
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(sidePaneOf(useSidePane.getState(), remote).view).toEqual({ kind: 'thread', childAppSessionId: addressOf(OTHER_MACHINE, 'thread-1' as AppSessionId) });
      expect(fake.invoked('side.thread.open')).toHaveLength(1);
      expect(fake.invoked('session.intent.get')).toEqual([]);
    });

    it('keeps the comment and its destination while the machine is away', () => {
      open(studio());
      fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Why twice?' } });
      act(() => useMachines.getState().applyRoster([studio({ state: 'connecting' })]));
      expect(box().checked).toBe(false);
      expect(screen.getByText('Connecting to Studio…')).toBeTruthy();
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment' }), { key: 'Enter' });
      expect([fake.invoked('side.thread.open'), fake.invoked('session.send')]).toEqual([[], []]);
    });

    it.each([
      ['an older build', { capabilities: ['rl2.session-acts'] }, 'Can’t open a side thread on Studio yet. Update MAWS on Studio and try again.'],
      ['another member’s machine', { owner: false }, 'Only Studio’s owners can open a side thread there.'],
    ])('ticks and locks the checkbox on %s, saying why, and sends to its main conversation', async (_, over, words) => {
      open(studio(over));
      expect(box().checked).toBe(true);
      expect(fixed(box())).toBe(true);
      expect(titleOf(box())).toBe(words);
      fireEvent.click(box()); // board ticket 815: the fixed box keeps Tab, and its tick is swallowed
      expect(box().checked).toBe(true);
      await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), 'Why twice?{Enter}');
      await vi.waitFor(() => expect(fake.invoked('session.send')).toHaveLength(1));
      expect(fake.invoked('side.comment.content')).toEqual([{ comments: [{ anchor: ANCHOR, text: 'Why twice?', screenshot: SHOT }] }]);
      expect(fake.invoked('side.thread.open')).toEqual([]);
      expect(fake.invoked('side.sendToMain')).toEqual([]);
    });
  });

  // UX wave U5a: the send starts the session itself (the port's acquisition); the form acquires nothing of its own
  // RW6: the start outlasts 300 ms, from where the message's line in that session has the words, and the sheet closes
  it('Send to main on an exited parent: the send starts it, and the sheet closes meanwhile; it goes once, after the start', async () => {
    withParent('exited');
    show();
    await userEvent.click(box());
    await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), 'Look here{Enter}');
    await vi.waitFor(() => expect(fake.invoked('session.acquire')).toEqual([{ appSessionId: PARENT_ID, reason: 'send' }]));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.invoked('session.send')).toEqual([]);
    await act(() => fake.reply('session.acquire', { status: 'ready', appSessionId: PARENT_ID, launched: true, joined: false }));
    await vi.waitFor(() => expect(fake.invoked('session.send')).toEqual([{ appSessionId: PARENT_ID, content: BUILT }]));
    expect(fake.invoked('session.acquire')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // E11 F2b (Q4, owner-decided: "a small image preview"): the screenshot shows as a thumbnail of itself, named as the chip
  // was, so the area can be checked before sending; Remove stays a button of its own; a picture main will not read keeps
  // the words alone
  it('shows a producer’s screenshot as a thumbnail named with its size, removable by keyboard; an unreadable one keeps its words', async () => {
    const DATA = 'data:image/png;base64,iVBORw0KGgo=';
    fake = fakeClient({ 'side.screenshot.preview': { dataUrl: DATA } });
    window.maws = fake.client as unknown as PreloadBridge;
    withParent('ready');
    render(<CommentComposerHost />);
    const screenshot = { path: '/user-data/browser/crops/one.png', width: 640, height: 480 };
    act(() => openComposer({ ...ANCHOR, screenshot }, { appSessionId: PARENT }));
    const thumbnail = await screen.findByRole('img', { name: 'Screenshot · 640 × 480' });
    expect(thumbnail.getAttribute('src')).toBe(DATA);
    expect(fake.invoked('side.screenshot.preview')).toEqual([{ appSessionId: PARENT_ID, screenshot }]);
    const remove = screen.getByRole('button', { name: 'Remove screenshot' });
    remove.focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByRole('img', { name: 'Screenshot · 640 × 480' })).toBeNull();
    act(() => useCommentComposer.setState({ open: null }));

    fake = fakeClient({});
    window.maws = fake.client as unknown as PreloadBridge;
    act(() => openComposer({ ...ANCHOR, screenshot }, { appSessionId: PARENT }));
    await act(() => fake.fail('side.screenshot.preview', 'screenshot: not found'));
    expect(screen.queryByRole('img', { name: 'Screenshot · 640 × 480' })).toBeNull();
    expect(descriptionOf(screen.getByText('Screenshot'))).toBe('640 × 480');
    expect(screen.getByRole('button', { name: 'Remove screenshot' })).toBeTruthy();
  });

  // M3's review (M4): the failure paths
  it('a refusal arriving after the sheet closed mid-send is a toast with its reason', async () => {
    withParent('ready');
    show();
    await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), 'Why?{Enter}');
    expect(fake.pending('side.thread.open')).toBe(1);
    act(() => useCommentComposer.setState({ open: null }));
    await act(() => fake.reply('side.thread.open', { status: 'refused', appSessionId: 'b2222222-2222-4222-8222-222222222222', reason: 'unknown_session', message: 'The session is gone' }));
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['The comment was not sent: The session is gone']);
  });

  // UX wave U5a: the sheet has no place of its own to draw a line in, so what a card's place would say beyond a plain
  // delivery is its toast: a send the app queue holds, and a hand-off a terminal session has not confirmed
  it('Send to main held by the app queue says so in a toast', async () => {
    fake = fakeClient({ ...MAIN_SENDS, 'session.send': { messageUuid: null, disposition: 'queued', queueId: 'q1' } });
    window.maws = fake.client as unknown as PreloadBridge;
    withParent('ready');
    show();
    await userEvent.click(box());
    await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), 'Later{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['Queued for Q3 plan']); // the word cut (P438)
  });

  // Decision Log 27 (the architect's ruling), RW6: the hand-off's toast is keyed and follows its message as a place's
  // pending line does: it stays past the toast's time while the message has not ended or did not go, its words following
  // it; it reads "Sent to <title>" once the session has it and then leaves on the ordinary time; it leaves when the
  // person lets the message go; each send has its own; a plain delivery says nothing
  describe('a terminal session’s unconfirmed hand-off', () => {
    const toasts = () => useNotices.getState().notices.filter((n) => n.kind === 'toast').map((n) => n.text);
    const sendThrough = async (state: 'unconfirmed' | 'entered' = 'unconfirmed') => {
      fake = fakeClient({ 'side.comment.content': { content: BUILT }, 'laneA.send': { key: { writer: 'maws/m', seq: 2 }, state } });
      window.maws = fake.client as unknown as PreloadBridge;
      followIntents(fake.client);
      act(() => openComposer(ANCHOR, { appSessionId: PARENT }));
      await userEvent.click(box());
      await userEvent.type(screen.getByRole('textbox', { name: 'Comment' }), 'Look here{Enter}');
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const { set, intents } = fake.intents;
      return { fate: (change: Partial<Intent>) => act(() => set([...intents.keys()][0]!, change)), id: [...intents.keys()][0]! };
    };
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true }); // before any toast mounts, so the host's timeout is a fake one
      useSessions.setState({ records: new Map([[PARENT, record(PARENT, { title: { text: 'Q3 plan', source: 'user' }, holder: { kind: 'terminal', pid: 42 } })]]), engine: new Map() });
      applyLaneAState(PARENT, laneAState(PARENT));
      render(<CommentComposerHost />);
      render(<ToastHost />);
    });
    afterEach(() => vi.useRealTimers());

    it('stays past the toast’s time while pending, follows a late refusal, and leaves when the person lets the message go', async () => {
      const { fate, id } = await sendThrough();
      await vi.waitFor(() => expect(screen.getByText('The terminal of Q3 plan has it')).toBeTruthy());
      await act(async () => vi.advanceTimersByTime(TOAST_DURATION_MS + 500));
      expect(screen.getByText('The terminal of Q3 plan has it')).toBeTruthy();
      fate({ stands: 'not-sent', why: 'Not sent: the terminal was busy' });
      expect(screen.getByText('Not sent: the terminal was busy')).toBeTruthy();
      await act(async () => vi.advanceTimersByTime(TOAST_DURATION_MS + 500));
      expect(toasts()).toEqual(['Not sent: the terminal was busy']);
      act(() => forgetIntent(id)); // the line's Edit
      expect(toasts()).toEqual([]);
    });

    it('reads Sent to <title> once the session has it and leaves on the ordinary time; each send has its own; Show brings the session’s tab; a plain delivery says nothing', async () => {
      const first = await sendThrough();
      const second = await sendThrough();
      await vi.waitFor(() => expect(toasts()).toEqual(['The terminal of Q3 plan has it', 'The terminal of Q3 plan has it']));
      first.fate({ stands: 'landed' });
      expect(toasts()).toEqual(['Sent to Q3 plan', 'The terminal of Q3 plan has it']);
      await act(async () => vi.advanceTimersByTime(TOAST_DURATION_MS + 500));
      expect(toasts()).toEqual(['The terminal of Q3 plan has it']);
      const [notice] = useNotices.getState().notices;
      expect(notice!.actions.map((a) => a.label)).toEqual(['Show']);
      act(() => screen.getByRole('button', { name: 'Show' }).click());
      expect(shownSession()).toBe(PARENT);
      expect(toasts(), 'acting on a toast dismisses it; the line it showed says the rest').toEqual([]);
      second.fate({ stands: 'landed' });
      expect(toasts()).toEqual([]);

      await sendThrough('entered');
      await act(async () => {});
      expect(toasts()).toEqual([]);
    });
  });
});
