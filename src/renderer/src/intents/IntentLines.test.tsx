// RW6: the lines above the composer, and what a window does of main's records by itself (./connect.ts). The transcript and
// queue stores are the product's; main's records are the stand-in's (test/support/fake-intents.ts).
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import type { Intent } from '@shared/ipc/schema/intent';
import { item, T0 } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { useAttention } from '../stores/attention';
import { useNotices } from '../stores/notices';
import { resetQueueStore, useQueueStore } from '../stores/queue';
import { useTranscriptStore, type TranscriptEntry } from '../stores/transcript';
import { resetShellStores } from '../test-support/shell-stores';
import { applyEvents, createState } from '../transcript/model/reduce';
import { builder } from '../transcript/model/test-events';
import { ipcSourceOver } from '../transcript/source/ipc';
import { connectIntents, NO_ROW_MS } from './connect';
import { IntentLines } from './IntentLines';

const S = at('app-s' as AppSessionId);
const ID = '00000000-0000-4000-8000-000000000001';
const UUID = '11111111-1111-4111-8111-111111111111';
let fake: FakeClient;
let off: () => void;

beforeEach(() => {
  resetShellStores();
  resetQueueStore();
  useNotices.setState({ notices: [] });
  useTranscriptStore.setState({ entries: {} });
  fake = fakeClient({ 'session.drafts.get': null, 'session.drafts.set': undefined });
  vi.useFakeTimers();
});
afterEach(() => {
  off();
  cleanup();
  vi.useRealTimers();
});

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
/** The window loads, main holding these. */
async function load(...held: (Partial<Intent> & { id: string })[]) {
  for (const intent of held) fake.intents.add({ to: S, text: 'carry on', ...intent });
  off = connectIntents(fake.client);
  render(<IntentLines appSessionId={S} client={fake.client} />);
  await settle();
}
const set = (change: Partial<Intent>) => act(() => fake.intents.set(ID, change));
const line = () => document.querySelector(`[data-intent="${ID}"]`);
const status = () => within(line() as HTMLElement).getByRole('status').textContent;
const buttons = () => within(line() as HTMLElement).queryAllByRole('button').map((button) => button.textContent);
/** The session's conversation as this window has it: these messages' rows, followed (`live`) or not. */
function conversation(uuids: string[], phase = 'live') {
  const b = builder();
  for (const uuid of uuids) b.turn(uuid);
  useTranscriptStore.setState({ entries: { [S]: { phase, rows: [], state: applyEvents(createState(null, null), b.events) } as unknown as TranscriptEntry } });
}

describe('a line', () => {
  it('says each state in its words, with what can be done then', async () => {
    await load({ id: ID, stands: 'ready' });
    const said: unknown[] = [[status(), buttons()]];
    for (const change of [{ stands: 'out' }, { asking: true, machine: 'mini' }, { stands: 'taken', asking: false }, { stands: 'not-sent', why: 'Not sent: mini doesn’t answer' }, { stands: 'unknown', why: 'mini can’t say whether this arrived' }, { text: null }] as Partial<Intent>[]) {
      set(change);
      said.push([status(), buttons()]);
    }
    expect(said).toEqual([
      ['Sending…', ['Cancel']],
      ['Sending…', []],
      ['Checking whether mini got this…', []],
      ['The terminal on mini has it', ['Dismiss']],
      ['Not sent: mini doesn’t answer', ['Send again', 'Edit']],
      ['mini can’t say whether this arrived', ['Send again', 'Dismiss']],
      ['mini can’t say whether this arrived', ['Dismiss']], // words nobody holds can't go again
    ]);
  });

  it('goes in the pass that draws its message’s row, never before and never beside it', async () => {
    await load({ id: ID, stands: 'out' });
    conversation(['another']);
    set({ stands: 'landed', messageUuid: UUID });
    expect(line()).not.toBeNull();
    act(() => {
      conversation(['another', UUID]);
      // the store holds the row now; nothing is drawn before this pass ends
    });
    expect(line()).toBeNull();
    await settle();
    expect(fake.intents.intents.size).toBe(0); // main heard it is seen
  });

  // RW5: the row can come inside what a lost link held back, told at once with its long texts cut, so no text of it is whole.
  // The line reads the transcript the store holds, which took that telling in, by the row's uuid
  it('goes when its row comes in what a lost link held back, its text cut', async () => {
    const LONG = 'carry on '.repeat(1_000);
    const b = builder();
    b.turn('first');
    b.end(['first']);
    const held = b.events.length;
    b.turn(UUID, LONG);
    const events = b.events.map((event, i): SessionEvent => ({ ...event, seq: i + 1, id: `app-s:L1:${i + 1}:0` as EventId }));
    fake = fakeClient({ 'session.drafts.get': null, 'session.open': { opened: false }, 'session.events': { events: events.slice(0, held), lastSeq: held, complete: true } });
    void useTranscriptStore.getState().attach(S, ipcSourceOver(fake.client, S));
    await load({ id: ID, stands: 'landed', messageUuid: UUID, text: LONG });
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(useTranscriptStore.getState().entries[S]?.phase).toBe('live');
    expect(line()).not.toBeNull();
    const missed = events.slice(held).map((event) => ('content' in event && typeof event.content === 'string' ? { ...event, content: event.content.slice(0, 40) } : event)) as SessionEvent[];
    const light = missed.flatMap((event, at) => ('content' in event ? [{ at, cuts: [['content', LONG.length]] }] : []));
    act(() => fake.event('session.opened', { appSessionId: S, rows: [], opening: { launchId: 'L1', events: missed, light, lastSeq: events.length, lightThrough: null, after: { seq: held, idx: 0 } } }));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(line()).toBeNull();
    useTranscriptStore.getState().detach(S);
    useTranscriptStore.getState().drop(S);
  });

  it('goes for a message the stack of waiting ones draws, by its queue id; one with the same words stays', async () => {
    await load({ id: ID, stands: 'out' }, { id: '00000000-0000-4000-8000-000000000002', stands: 'out' });
    const entry = { queueId: 'q-1', appSessionId: S, content: 'carry on', createdAt: T0, state: 'queued' as const, messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    act(() => useQueueStore.setState((s) => ({ bySession: new Map(s.bySession).set(S, { entries: [entry], steers: [], paused: false, pauseReason: null } as never) })));
    expect(screen.getAllByText('carry on')).toHaveLength(2);
    set({ stands: 'landed', queueId: 'q-1' });
    expect(line()).toBeNull();
    expect(screen.getAllByText('carry on')).toHaveLength(1);
  });

  it('of a message that leaves no row goes once the conversation was followed for ten seconds, and stays while it is cut off', async () => {
    conversation([], 'snapshotting');
    await load({ id: ID, stands: 'landed', messageUuid: UUID });
    await act(() => vi.advanceTimersByTimeAsync(NO_ROW_MS * 3));
    expect(line()).not.toBeNull();
    act(() => conversation([]));
    await act(() => vi.advanceTimersByTimeAsync(NO_ROW_MS - 1));
    expect(line()).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(line()).toBeNull();
  });

  it('whose Cancel came too late says so, until what became of the message is known', async () => {
    await load({ id: ID, stands: 'ready' });
    const button = screen.getByRole('button', { name: 'Cancel' });
    // main let it go out in the moment of the press
    fake.intents.intents.set(ID, { ...fake.intents.intents.get(ID)!, stands: 'out' });
    act(() => button.click());
    await settle();
    set({ stands: 'out' });
    expect([status(), buttons()]).toEqual(['It had already gone out', []]);
    set({ stands: 'unknown', why: 'mini can’t say whether this arrived' });
    expect(status()).toBe('mini can’t say whether this arrived');
  });
});

describe('what a window does of the records by itself', () => {
  it('clears the stored draft whose words the session has, and no other version', async () => {
    const V = '2026-12-27T10:00:00.000Z';
    fake = fakeClient({ 'session.drafts.get': { doc: { type: 'doc', content: [] }, attachments: [], updatedAt: V }, 'session.drafts.set': undefined });
    await load({ id: ID, stands: 'landed', draft: V }, { id: '00000000-0000-4000-8000-000000000002', to: at('app-t' as AppSessionId), stands: 'landed', draft: '2026-12-27T09:00:00.000Z' });
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(fake.invoked('session.drafts.set')).toEqual([expect.objectContaining({ appSessionId: S, draft: null, replaces: V })]);
  });

  // the window that pressed is gone: the one that loads says it, once, in the place that act has
  it('says once what became of a Stop, and of an answer on its card, whose window is gone', async () => {
    const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    const asked = item(R, 'permission', T0);
    useAttention.setState({ bySession: new Map([[R, [asked]]]) });
    const ANSWER = '00000000-0000-4000-8000-000000000002';
    await load({ id: ID, kind: 'stop', to: R, stands: 'out', text: null }, { id: ANSWER, kind: 'answer', to: R, stands: 'out', text: null, request: asked.request.requestId });
    expect([useNotices.getState().notices, useAttention.getState().deliveries.size]).toEqual([[], 0]);
    set({ stands: 'unknown', why: 'mini can’t say whether it stopped' });
    act(() => fake.intents.set(ANSWER, { stands: 'not-sent', why: 'Not answered: mini doesn’t answer' }));
    await settle();
    expect(useNotices.getState().notices.map((notice) => notice.text)).toEqual(['mini can’t say whether it stopped']);
    expect(useAttention.getState().deliveries.get(asked.id)).toMatchObject({ phase: 'failed', detail: 'Not answered: mini doesn’t answer' });
    expect(fake.intents.intents.size, 'no other window says it again').toBe(0);
  });
});
