// RW6: the lines above the composer, and what a window does of main's records by itself (./connect.ts). The transcript and
// queue stores are the product's; main's records are the stand-in's (test/support/fake-intents.ts).
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import { lightOf, marksApart } from '@shared/graph/light-event';
import type { Intent } from '@shared/ipc/schema/intent';
import { humanTurn, item, record, status as engineStatus, T0 } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { attachmentsOf, docOf, paragraph, textNode, type ComposerDoc } from '../composer/editor/doc';
import { useRemoteLaneB } from '../lane-b/remote-session';
import { useAttention } from '../stores/attention';
import { handing, useIntents } from '../stores/intents';
import { useLaneA } from '../stores/lane-a';
import { useNotices } from '../stores/notices';
import { resetQueueStore, useQueueStore } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore, type TranscriptEntry } from '../stores/transcript';
import { resetShellStores } from '../test-support/shell-stores';
import { applyEvents, createState } from '../transcript/model/reduce';
import { builder } from '../transcript/model/test-events';
import { ipcSourceOver } from '../transcript/source/ipc';
import { connectIntents, NO_ROW_MS } from './connect';
import { IntentLines } from './IntentLines';

const S = at('app-s' as AppSessionId);
const ID = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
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
  useTranscriptStore.setState({ entries: { [S]: { phase, rows: [], state: applyEvents(createState(null, null), b.events) } as unknown as TranscriptEntry }, attached: () => true });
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
    b.emit('session.started', { cwd: '/w', engineVersion: '1' } as never);
    b.turn('first');
    b.end(['first']);
    const held = b.events.length;
    b.turn(UUID, LONG);
    const events = b.events.map((event, i): SessionEvent => ({ ...event, seq: i + 1, id: `app-s:L1:${i + 1}:0` as EventId }));
    const told = (part: SessionEvent[], after?: { seq: number; idx: number }) => {
      const cut = marksApart(part.map((event) => lightOf(event)));
      act(() => fake.event('session.opened', { appSessionId: S, rows: [], opening: { launchId: 'L1', ...cut, lastSeq: part.at(-1)!.seq!, lightThrough: null, ...(after !== undefined && { after }) } }));
    };
    fake = fakeClient({ 'session.drafts.get': null, 'session.open': { opened: true } });
    void useTranscriptStore.getState().attach(S, ipcSourceOver(fake.client, S));
    await load({ id: ID, stands: 'landed', messageUuid: UUID, text: LONG });
    told(events.slice(0, held));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(useTranscriptStore.getState().entries[S]?.phase).toBe('live');
    expect(line()).not.toBeNull();
    told(events.slice(held), { seq: held, idx: 0 });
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

  // the defect: the wait runs on while the machine is out of reach, and the words go before anyone could see their row
  it('of a message with no row yet stays while its machine’s view is not current, however long, and counts anew after', async () => {
    const view = (state: 'current' | 'behind') => useRemoteLaneB.setState({ views: new Map([[S, { state } as never]]) });
    conversation([]);
    view('current');
    await load({ id: ID, stands: 'landed', messageUuid: UUID });
    await act(() => vi.advanceTimersByTimeAsync(NO_ROW_MS - 1_000));
    act(() => view('behind'));
    await act(() => vi.advanceTimersByTimeAsync(NO_ROW_MS * 2));
    expect(line()).not.toBeNull();
    act(() => view('current'));
    await act(() => vi.advanceTimersByTimeAsync(NO_ROW_MS - 1));
    expect(line()).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(line()).toBeNull();
  });

  // RW10 G2
  it('away from the conversation goes as soon as the session has the message, though nobody follows it there', async () => {
    await load({ id: ID, stands: 'out' });
    conversation([OTHER], 'hydrating');
    render(<div data-testid="away"><IntentLines away appSessionId={S} client={fake.client} /></div>);
    const away = () => screen.getByTestId('away').querySelector(`[data-intent="${ID}"]`);
    expect(away()).not.toBeNull();
    set({ stands: 'landed', messageUuid: UUID });
    await act(() => vi.advanceTimersByTimeAsync(NO_ROW_MS * 2));
    expect(away()).toBeNull();
    expect(line(), 'above its composer it stands until its row is drawn').not.toBeNull();
  });
  it('of a session a person stopped offers Resume & send, and sends it so', async () => {
    useSessions.setState({ records: new Map([[S, record(S)]]) });
    fake = fakeClient({ 'session.drafts.get': null, 'session.drafts.set': undefined });
    await load({ id: ID, stands: 'not-sent', code: 'stopped', why: 'Not sent: the session was stopped on mini', doc: { from: 'content', content: 'carry on', options: { origin: 'reply' } } });
    expect([status(), buttons()]).toEqual(['Not sent: the session was stopped on mini', ['Resume & send', 'Edit']]);
  });

  // the defect: Cancel stays disabled for as long as the message sent again waits to go
  it('sent again and waiting, can be taken back', async () => {
    useSessions.setState({ records: new Map([[S, record(S)]]) });
    fake = fakeClient({ 'session.drafts.get': null, 'session.drafts.set': undefined });
    await load({ id: ID, stands: 'not-sent', why: 'Not sent: no', doc: { from: 'content', content: 'carry on', options: { origin: 'reply' } } });
    handing.set(S, new Promise(() => {})); // an earlier message of the session still uploads its files
    act(() => screen.getByRole('button', { name: 'Send again' }).click());
    await settle();
    const cancel = screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' });
    expect(cancel.disabled).toBe(false);
    act(() => cancel.click());
    await settle();
    expect(line()).toBeNull();
    expect(fake.invoked('intent.send')).toEqual([]);
  });

  // the defect: kept for after the turn, or sent from a notification, it goes into the running turn the second time
  it('sent again while a turn runs, waits for its end if it was pressed to, and if a notification sent it', async () => {
    fake = fakeClient({ 'session.drafts.get': null, 'session.drafts.set': undefined, 'session.queue.list': { entries: [], paused: false, pauseReason: null } });
    useSessions.setState({ records: new Map([[S, record(S)]]), engine: new Map([[S, engineStatus(S, { engineState: 'running', turn: humanTurn })]]) });
    const doc = { from: 'box', doc: docOf([paragraph(textNode('carry on'))]) };
    for (const [n, over] of [{ doc, after: true }, { doc: null, after: true }, { doc, after: false }].entries()) {
      await load({ id: `00000000-0000-4000-8000-00000000001${n}`, stands: 'not-sent', ...over });
      act(() => screen.getByRole('button', { name: 'Send again' }).click());
      await settle();
      cleanup();
      off();
      fake.intents.intents.clear();
      useIntents.setState({ intents: new Map() });
    }
    expect([fake.invoked('session.send').length, fake.invoked('session.steer').length]).toEqual([2, 1]);
  });

  // the defect: Edit puts a comment's drawn words, its files and its anchor gone, into the plain field beside the line
  it('gives a plain message back to the field beside it, and any other to the session’s box', async () => {
    const give = vi.fn();
    const content = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBO' } }, { type: 'text', text: 'carry on' }];
    await load({ id: ID, stands: 'not-sent', doc: { from: 'content', content, options: { origin: 'comment' } } }, { id: OTHER, stands: 'not-sent', text: 'and this', doc: { from: 'content', content: 'and this', options: { origin: 'reply' } } });
    cleanup();
    render(<IntentLines appSessionId={S} client={fake.client} give={give} />);
    for (const button of screen.getAllByRole('button', { name: 'Edit' })) act(() => button.click());
    await settle();
    expect(give.mock.calls).toEqual([['and this']]);
    const saved = fake.invoked('session.drafts.set').at(-1) as { draft: { doc: ComposerDoc } };
    expect(attachmentsOf(saved.draft.doc)).toHaveLength(1);
  });

  // the defect: the stored draft it was still holds the files that are in the session, and Edit offers them again
  it('whose files went in gives back its words alone, and clears the draft that holds both', async () => {
    const V = '2026-12-27T10:00:00.000Z';
    const paste = { type: 'doc', attrs: { attachments: [{ id: 'a-1', kind: 'image' }] }, content: [paragraph(textNode('carry on'))] };
    let kept: unknown = { doc: paste, attachments: [], updatedAt: V };
    fake = fakeClient({ 'session.drafts.get': () => kept, 'session.drafts.set': (input: unknown) => void (kept = (input as { draft: unknown }).draft) });
    await load({ id: ID, stands: 'not-sent', draft: V, less: true, doc: { from: 'box', doc: docOf([paragraph(textNode('carry on'))]) } });
    act(() => screen.getByRole('button', { name: 'Edit' }).click());
    await settle();
    const { doc } = kept as { doc: ComposerDoc };
    expect([JSON.stringify(doc).split('carry on').length - 1, attachmentsOf(doc)]).toEqual([1, []]);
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

// A message that waits for its machine (docs/doperpowers/specs/2026-12-28-rw6-wait-report.md)
describe('the line of a message that can wait, waits, or came back', () => {
  const UNREACHED = { stands: 'not-sent', machine: 'mini', why: 'Not sent: mini doesn’t answer', code: 'offline', waitable: true } as const;
  const press = (name: string) => act(() => screen.getByRole('button', { name }).click());
  const box = (doc: ComposerDoc) => ({ from: 'box', doc });
  const said = (content: unknown, options: object = { origin: 'reply' }) => ({ from: 'content', content, options });

  // the defect: a file, a command or a message that may have arrived is chosen to wait, and goes as other words than it was
  it('offers to wait for words alone that can go later as they are, and only where main says that it may', async () => {
    const file = { ...docOf([paragraph(textNode('look'))]), attrs: { attachments: [{ id: 'a-1', kind: 'file', name: 'n.txt' }] } } as ComposerDoc;
    const mayWait: [string, Partial<Intent>][] = [
      ['a field’s words', {}],
      ['a box’s words', { doc: box(docOf([paragraph(textNode('carry on'))])) }],
      ['main doesn’t offer it', { waitable: false }],
      ['a file', { doc: box(file) }],
      ['an image', { doc: said([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBO' } }, { type: 'text', text: 'look' }]) }],
      ['a command', { doc: said('/compact') }],
      ['shell input', { doc: box(docOf([paragraph(textNode('!ls'))])) }],
      ['a message that may start no engine', { doc: said('carry on', { origin: 'peer', acquire: 'never' }) }],
      ['an earlier attempt that may have arrived', { doubt: true }],
      ['its files are in already', { less: true }],
      ['words nobody holds', { text: null }],
    ];
    const offered: string[] = [];
    for (const [what, over] of mayWait) {
      await load({ id: ID, ...UNREACHED, ...over });
      if (buttons().includes('Send when mini is back')) offered.push(what);
      else expect(buttons()[0], what).toBe(over.text === null ? 'Dismiss' : 'Send again');
      cleanup();
      off();
      fake.intents.intents.clear();
      useIntents.setState({ intents: new Map() });
    }
    expect(offered).toEqual(['a field’s words', 'a box’s words']);
  });

  // the defect: a surface that sends its own way, or not at all, offers a wait for what it could not send
  it('offers it on a surface that sends another way for plain words alone, and on one nothing is sent from never', async () => {
    const boxed = { doc: box(docOf([paragraph(textNode('carry on'))])) };
    const seen: (string | null)[][] = [];
    for (const [over, resend] of [[{}, () => {}], [boxed, () => {}], [{}, null]] as const) {
      await load({ id: ID, ...UNREACHED, ...over });
      cleanup();
      render(<IntentLines appSessionId={S} client={fake.client} resend={resend} />);
      seen.push(buttons());
      cleanup();
      off();
      fake.intents.intents.clear();
      useIntents.setState({ intents: new Map() });
    }
    expect(seen).toEqual([['Send when mini is back', 'Edit'], ['Edit'], ['Edit']]);
  });

  // the defect: main is given the words as the line draws them, which is not what a Send would put into the session
  it('chosen to wait, names its press and the text that would go; then it rests, and says until when', async () => {
    vi.setSystemTime(new Date(2026, 11, 28, 14, 5));
    await load({ id: ID, ...UNREACHED, press: 2, text: 'one two', doc: said('  one\ntwo  ') });
    press('Send when mini is back');
    await settle();
    expect(fake.invoked('intent.wait')).toEqual([{ id: ID, press: 2, goes: '  one\ntwo  ' }]);
    expect(status()).toMatch(/^Waits for mini until tomorrow, /);
    expect(buttons()).toEqual(['Cancel', 'Edit']);
    expect(line()!.querySelector('.animate-spin'), 'it is not on its way').toBeNull();
    expect(within(line() as HTMLElement).getByRole('status').className).not.toContain('text-warning');
    // past midnight the day it names is today
    await act(() => vi.advanceTimersByTimeAsync(10 * 3_600_000));
    expect(status()).toMatch(/^Waits for mini until \d/);
  });

  // the defect: the line goes, or its button stays disabled, though nothing waits
  it('stays as it was where main refuses the wait', async () => {
    fake = fakeClient({ 'session.drafts.get': null, 'session.drafts.set': undefined, 'intent.wait': { won: false } });
    await load({ id: ID, ...UNREACHED });
    press('Send when mini is back');
    await settle();
    expect([status(), buttons()]).toEqual(['Not sent: mini doesn’t answer', ['Send when mini is back', 'Edit']]);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send when mini is back' }).disabled).toBe(false);
  });

  // the defect: Cancel empties the line, and the words are in the box, or nowhere
  it('that waits keeps its words in the line at Cancel, and puts none into the box', async () => {
    const give = vi.fn();
    await load({ id: ID, stands: 'waits', machine: 'mini', until: Date.now() + 3_600_000 });
    cleanup();
    render(<IntentLines appSessionId={S} client={fake.client} give={give} />);
    press('Cancel');
    await settle();
    expect([screen.getByText('carry on') !== null, status(), buttons()]).toEqual([true, 'Not sent: it no longer waits for mini', ['Send again', 'Edit']]);
    expect([give.mock.calls, fake.invoked('intent.boxed'), fake.invoked('session.drafts.set')]).toEqual([[], [], []]);
  });

  // the defect: main lets go of its copy before the field has the words, and a window that ends between loses them
  it.each(['waits', 'asks', 'not-sent'] as const)('that stands `%s` is main’s until the words taken back are in the field', async (stands) => {
    const order: string[] = [];
    const { client } = fake;
    const heard = { ...client, invoke: (name: string, input: unknown) => (order.push(name), (client.invoke as (n: string, i: unknown) => unknown)(name, input)) } as unknown as typeof client;
    await load({ id: ID, stands, machine: 'mini', until: Date.now() + 3_600_000 });
    cleanup();
    render(<IntentLines appSessionId={S} client={heard} give={(text) => void order.push(`field: ${text}`)} />);
    order.length = 0;
    press('Edit');
    await settle();
    expect(order).toEqual(['intent.close', 'field: carry on', 'intent.boxed']);
    expect([line(), fake.intents.boxing.size]).toEqual([null, 0]);
  });

  // the defect: with no box open the words are said to be in one before the draft they become is kept
  it('taken back with no box open is main’s until its draft is saved', async () => {
    fake = fakeClient();
    await load({ id: ID, stands: 'asks', machine: 'mini', why: 'mini is back. Send this now?' });
    press('Edit');
    await settle();
    expect([line(), fake.intents.boxing.size]).toEqual([null, 1]);
    vi.useRealTimers();
    await act(() => fake.reply('session.drafts.get', null));
    expect(fake.invoked('session.drafts.set')).toHaveLength(1);
    expect(fake.intents.boxing.size).toBe(1);
    await act(() => fake.reply('session.drafts.set', undefined));
    expect(fake.intents.boxing.size).toBe(0);
  });

  // the defect: Edit loses to the message going out, and nothing says why the words stay
  it('whose Edit came too late says that it had gone out; one another window took back does not', async () => {
    await load({ id: ID, stands: 'waits', machine: 'mini', until: Date.now() + 3_600_000 });
    fake.intents.intents.set(ID, { ...fake.intents.intents.get(ID)!, stands: 'out' }); // main sends it in the moment of the press
    press('Edit');
    await settle();
    set({ stands: 'out' });
    expect([status(), buttons()]).toEqual(['It had already gone out', []]);
    set({ stands: 'waits' });
    // another window's Cancel came first, and this window heard of it before its own was refused
    const { client } = fake;
    const late = { ...client, invoke: (name: string, input: unknown) => {
      if (name === 'intent.cancel') fake.intents.set(ID, { stands: 'not-sent', why: 'Not sent: it no longer waits for mini' });
      return (client.invoke as (n: string, i: unknown) => unknown)(name, input);
    } } as unknown as typeof client;
    cleanup();
    render(<IntentLines appSessionId={S} client={late} />);
    press('Cancel');
    await settle();
    expect(status()).toBe('Not sent: it no longer waits for mini');
  });

  // the defect: a press this Mac couldn't write down says that the message is out, though it goes on waiting, or says nothing
  it.each(['Cancel', 'Edit', 'Dismiss'] as const)('whose %s couldn’t be written down says so and waits on; it did not go out', async (name) => {
    const WHY = 'Not changed: this Mac couldn’t write it down';
    const { client } = fake;
    const full = { ...client, invoke: (command: string, input: unknown) => (command === 'intent.cancel' || command === 'intent.close' ? Promise.resolve({ ok: true, value: { won: false, why: WHY } }) : (client.invoke as (n: string, i: unknown) => unknown)(command, input)) } as unknown as typeof client;
    await load({ id: ID, stands: 'waits', machine: 'mini', until: Date.now() + 3_600_000 });
    const before = status();
    cleanup();
    render(<IntentLines appSessionId={S} client={full} boxless={name === 'Dismiss' ? true : undefined} />);
    press(name);
    await settle();
    expect(useNotices.getState().notices.map(({ kind, level, text }) => [kind, level, text])).toEqual([['toast', 'warning', WHY]]);
    expect([status(), buttons()]).toEqual([before, ['Cancel', name === 'Dismiss' ? 'Dismiss' : 'Edit']]);
  });

  // the defect: what came back looks as if it were still on its way, or can't be sent
  it('that came back asks as one not sent does; Send is a new press of it', async () => {
    useSessions.setState({ records: new Map([[S, record(S)]]), engine: new Map([[S, engineStatus(S)]]) });
    fake = fakeClient({ 'session.drafts.get': null, 'session.drafts.set': undefined, 'session.queue.list': { entries: [], paused: false, pauseReason: null } });
    await load({ id: ID, stands: 'asks', machine: 'mini', why: 'mini is back. Send this now?', back: true, press: 3 });
    expect([status(), buttons()]).toEqual(['mini is back. Send this now?', ['Send', 'Edit']]);
    expect(within(line() as HTMLElement).getByRole('status').className).toContain('text-warning');
    press('Send');
    await settle();
    expect(fake.invoked('intent.again')).toMatchObject([{ id: ID, press: 3 }]);
    expect(fake.invoked('session.send')).toMatchObject([{ content: 'carry on' }]);
  });

  it('on a surface with no box has Dismiss for Edit, and one whose words can’t be read only what lets it go', async () => {
    await load({ id: ID, stands: 'waits', machine: 'mini', until: Date.now() + 3_600_000 });
    const seen = [buttons()];
    cleanup();
    render(<IntentLines appSessionId={S} client={fake.client} boxless />);
    seen.push(buttons());
    set({ text: null });
    seen.push(buttons());
    set({ stands: 'asks', why: 'mini is back. Send this now?' });
    seen.push(buttons());
    expect(seen).toEqual([['Cancel', 'Edit'], ['Cancel', 'Dismiss'], ['Cancel'], ['Dismiss']]);
  });
});

describe('what a window does of the records by itself', () => {
  it('clears the stored draft whose words the session has, by its version, so that a newer one stays', async () => {
    const V = '2026-12-27T10:00:00.000Z';
    fake = fakeClient({ 'session.drafts.get': { doc: { type: 'doc', content: [] }, attachments: [], updatedAt: V }, 'session.drafts.set': undefined });
    await load({ id: ID, stands: 'landed', draft: V }, { id: '00000000-0000-4000-8000-000000000002', to: at('app-t' as AppSessionId), stands: 'not-sent', draft: '2026-12-27T09:00:00.000Z' });
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(fake.invoked('session.drafts.set')).toEqual([{ appSessionId: S, draft: null, replaces: V }]);
  });

  // the defect: dismissed as the machine goes out of reach, its draft is a draft again at the next start, and may go twice
  it('a dismissed message’s draft is cleared before its record goes, at the next start if not now', async () => {
    const V = '2026-12-27T10:00:00.000Z';
    fake = fakeClient({ 'session.drafts.get': null });
    await load({ id: ID, stands: 'unknown', draft: V });
    act(() => screen.getByRole('button', { name: 'Dismiss' }).click());
    await settle();
    expect(line()).toBeNull();
    fake.fail('session.drafts.set', 'no answer', 'timeout');
    await settle();
    expect(fake.intents.intents.get(ID)).toMatchObject({ hidden: true, draft: V });
    off();
    cleanup();
    resetShellStores();
    await load();
    expect(fake.invoked('session.drafts.set').at(-1)).toEqual({ appSessionId: S, draft: null, replaces: V });
    fake.reply('session.drafts.set', undefined);
    await settle();
    expect(fake.intents.intents.size).toBe(0);
  });

  // the defect: words kept in a window alone go without a question at a quit after its page loaded again
  it('tells main at its start of every session whose words it alone keeps', async () => {
    sessionStorage.setItem(`maws.draft.apart:${S}`, '{}');
    await load();
    expect(fake.invoked('intent.unkept')).toEqual([{ to: S, held: true }]);
    sessionStorage.clear();
  });

  // the defect: an answer's end is said on a request raised again since; a terminal's card is closed to a new answer for ever
  it('says an answer’s end on the raise it was given to alone, and leaves a terminal’s card to be answered', async () => {
    const other = at('app-t' as AppSessionId);
    const [mine, terminal] = [item(S, 'permission', T0), item(other, 'permission', T0)];
    useAttention.setState({ bySession: new Map([[S, [mine]], [other, [terminal]]]), requests: new Map([[mine.id, { id: 'raise-2' } as never]]), deliveries: new Map([[mine.id, { phase: 'unconfirmed', detail: 'asking' }]]) });
    useLaneA.setState({ states: new Map([[other, { pending: [{ request: terminal.request.requestId, appearance: 'r-1' }] } as never]]) });
    const said = { kind: 'answer', stands: 'unknown', text: null, why: 'nobody can say' } as const;
    await load({ ...said, id: ID, request: mine.request.requestId, lane: 'B', appearance: 'raise-1' }, { ...said, id: OTHER, to: other, request: terminal.request.requestId, lane: 'A', appearance: 'r-1' });
    expect(useAttention.getState().deliveries.get(mine.id)).toMatchObject({ detail: 'asking' });
    expect(useAttention.getState().deliveries.get(terminal.id)).toMatchObject({ phase: 'failed', unsure: true, detail: 'nobody can say' });
    act(() => fake.intents.add({ ...said, id: '00000000-0000-4000-8000-000000000003', to: S, stands: 'not-sent', why: 'Not answered', request: mine.request.requestId, lane: 'B', appearance: 'raise-2' }));
    await settle(); // whenever main comes to know it, in a window that stayed open
    expect(useAttention.getState().deliveries.get(mine.id)).toMatchObject({ phase: 'failed', detail: 'Not answered' });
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
