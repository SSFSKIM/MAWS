// The composer's keys over the stack of a session on another machine (UX wave U4b, M3;
// docs/doperpowers/plans/2026-11-15-ux-wave-U4b-composer-integrations.md, Acceptance 9, 10, 13 and 15; Interfaces D, F and
// G). Esc on a first next-step row is Send now through that machine's engine; ↑ on the newest waiting row takes it back
// across the link in U4a's order. Where the machine's build does not take the act, the key says its control's sentence
// in the stack and does nothing else. A file of its own: the composer's other suite is edited by landings in flight.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor as TiptapEditor } from '@tiptap/react';
import type { AppSessionId } from '@shared/graph/ids';
import { REGISTRY } from '@shared/ipc/registry';
import { SEND_NOW_CAPABILITY, SESSION_ACTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { PreloadBridge } from '@shared/ipc/schema';
import { DRAFT_CLAIM, settles } from '@shared/ipc/schema/session';
import { addressingOf, addressOf } from '@shared/machine/address';
import { humanTurn, record, remoteRow, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { connectKeys } from '../keymap/dispatcher';
import { resetReaderRows } from '../lane-b/reader-rows';
import { resetRemoteLaneBStore } from '../lane-b/remote-session';
import { resetCatalogStore } from '../stores/catalog';
import { resetComposerStore } from '../stores/composer';
import { useHosts } from '../stores/hosts';
import { useMachines } from '../stores/machines';
import { useNotices } from '../stores/notices';
import { resetQueueStore } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { hostStatus } from '../test-support/host-status';
import { preloadOf } from '../test-support/preload-of';
import { resetShellStores } from '../test-support/shell-stores';
import { Composer } from './Composer';
import { resetDockedCards } from './docked/registry';
import { resetEffectiveEfforts } from './effective-effort';
import { resetRemoteDrafts } from './editor/drafts';
import { resetTakeBack } from './queue/take-back';

const R_ID = 'app-r' as AppSessionId;
const R = addressOf(OTHER_MACHINE, R_ID);
const S = '44444444-4444-4444-8444-444444444444';
const TEXT = 'look at the footer too';
const THIS_BUILD = ['rl2.executor.machine', SESSION_ACTS_CAPABILITY, SEND_NOW_CAPABILITY];
const BUILD_G = ['rl2.executor.machine', SESSION_ACTS_CAPABILITY]; // its capabilities.ts: the session acts, no Send now
const addressing = addressingOf(REGISTRY);

let remote: FakeClient;
let disconnect: () => void;
let queryClient: QueryClient;
let claimGate: { promise: Promise<void>; resolve: () => void } | null = null; // the next claim waits here
let refusal: { promise: Promise<void>; resolve: () => void } | null = null; // main refuses every press, once this resolves
let settleGate: { promise: Promise<void>; resolve: () => void } | null = null; // the next settling save waits here
let kept: unknown = null; // the last draft it was given
let saved: (string | null)[] = []; // each `session.drafts.set`'s `replaces`, in order
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};

function onMachine(capabilities: string[]) {
  useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-11-15T09:00:00.000Z', generation: 1, carrier: 'relay', capabilities }]);
}

beforeEach(() => {
  resetShellStores();
  resetComposerStore();
  resetEffectiveEfforts();
  resetQueueStore();
  resetCatalogStore();
  resetDockedCards();
  resetRemoteLaneBStore();
  resetRemoteDrafts();
  resetReaderRows();
  useNotices.setState({ notices: [] });
  useHosts.setState({ supervisor: hostStatus() });
  saved = [];
  claimGate = null;
  settleGate = null;
  refusal = null;
  remote = fakeClient({
    'session.queue.list': { entries: [], paused: false, pauseReason: null },
    'session.history.list': { entries: [] },
    'session.history.append': undefined,
    'session.interrupt': { stillQueued: [], cancelled: [] },
    'session.drafts.get': null,
  });
  const answer = remote.client.invoke.bind(remote.client);
  (remote.client as { invoke: unknown }).invoke = async (name: string, input: Record<string, unknown>, opts?: unknown) => {
    if (name === 'intent.begin' && refusal !== null) {
      await refusal.promise;
      return { ok: false, error: { code: 'internal', message: 'no room for it' } };
    }
    if (name === 'session.drafts.set') {
      const replaces = (input.replaces as string | undefined) ?? null;
      saved.push(replaces);
      kept = input.draft;
      const gate = replaces === DRAFT_CLAIM ? claimGate : replaces?.startsWith(settles('')) ? settleGate : null;
      if (gate !== null) {
        if (replaces === DRAFT_CLAIM) claimGate = null;
        else settleGate = null;
        await gate.promise;
      }
      return { ok: true, value: undefined };
    }
    return (answer as (n: string, i: unknown, o?: unknown) => Promise<unknown>)(name, input, opts);
  };
  window.maws = preloadOf(remote);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  disconnect = connectKeys();
  const s = useSessions.getState();
  useSessions.setState({
    listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: R }]]),
    listedMachines: new Set([OTHER_MACHINE]),
    records: new Map(s.records).set(R, addressing.output('session.get').lift(record('app-r'), OTHER_MACHINE)!),
    engine: new Map(s.engine).set(R, addressing.output('engine.sessions').lift([status('app-r', { engineState: 'running', turn: humanTurn })], OTHER_MACHINE)[0]!),
    recordsVersion: s.recordsVersion + 1,
  });
});
afterEach(() => {
  disconnect();
  cleanup();
  resetTakeBack();
  useSessions.setState({ listed: new Map(), listedMachines: new Set() });
  delete (window as { maws?: PreloadBridge }).maws;
  vi.useRealTimers();
});

const mount = (appSessionId = R) =>
  render(
    <QueryClientProvider client={queryClient}>
      <section aria-label="pane 0">
        <Composer appSessionId={appSessionId} paneIndex={0} />
      </section>
    </QueryClientProvider>,
  );
type TiptapElement = HTMLElement & { editor: { getText(): string } };
const pane = () => screen.getByRole('region', { name: 'pane 0' });
const editorOf = () => within(pane()).getByRole('textbox', { name: 'Message', hidden: true }) as TiptapElement;
const key = (target: HTMLElement, init: KeyboardEventInit) => act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));
const stackNotice = () => screen.queryByRole('status', { name: 'Stack notice' })?.textContent ?? null;
const primary = () => pane().querySelector<HTMLButtonElement>('[data-submit-state]')!;
const waiting = (over: { steers?: { messageUuid: string; content: string; createdAt: string }[] }) =>
  act(() => remote.event('session.queue', { appSessionId: R_ID, entries: [], paused: false, pauseReason: null, steers: over.steers ?? [] }, OTHER_MACHINE));
const STEER = { messageUuid: S, content: TEXT, createdAt: '2026-11-15T09:59:00.000Z' };

async function ready(capabilities: string[]) {
  onMachine(capabilities);
  mount();
  await waitFor(() => expect(remote.pending('session.queue.list')).toBe(0));
}

describe('Esc on a first next-step row of a session on another machine', () => {
  it('sends it now through that machine, once per fresh press, a second while the first is out, and never interrupts', async () => {
    await ready(THIS_BUILD);
    waiting({ steers: [STEER] });
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Escape' });
    await waitFor(() => expect(remote.invoked('session.steer.sendNow')).toEqual([{ appSessionId: R_ID, messageUuid: S }]));
    await key(editorOf(), { key: 'Escape', repeat: true }); // the same press held down: nothing more
    expect(remote.invoked('session.steer.sendNow')).toHaveLength(1);
    await key(editorOf(), { key: 'Escape' }); // a fresh press while the first is out
    await waitFor(() => expect(remote.invoked('session.steer.sendNow')).toHaveLength(2));
    await remote.reply('session.steer.sendNow', { outcome: 'delivering' });
    await remote.reply('session.steer.sendNow', { outcome: 'nothing_waiting' });
    expect(remote.invoked('session.interrupt')).toEqual([]);
    expect(stackNotice()).toBeNull();
  });

  it('a row for after the turn is moved, then sent by the time of the press that moved it', async () => {
    const pressed: unknown[] = [];
    const invoke = remote.client.invoke as (n: string, i: unknown, o?: unknown) => Promise<unknown>;
    (remote.client as { invoke: unknown }).invoke = (n: string, i: unknown, o?: unknown) => {
      if (n === 'session.steer.sendNow') pressed.push((o as { pressedAt?: number } | undefined)?.pressedAt);
      return invoke(n, i, o);
    };
    await ready(THIS_BUILD);
    const row = { queueId: 'q-1', appSessionId: R_ID, content: 'later', createdAt: '2026-11-15T09:59:00.000Z', state: 'queued' as const, messageUuid: null, submittedAt: null, uncertain: false, steer: false };
    act(() => remote.event('session.queue', { appSessionId: R_ID, entries: [row], paused: false, pauseReason: null, steers: [] }, OTHER_MACHINE));
    act(() => editorOf().focus());
    const before = Date.now();
    await key(editorOf(), { key: 'Escape' });
    await waitFor(() => expect(remote.pending('session.queue.promote')).toBe(1));
    const after = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 20)); // the answer takes its time
    await remote.reply('session.queue.promote', { messageUuid: S });
    await waitFor(() => expect(pressed).toHaveLength(1));
    expect(pressed[0]).toBeGreaterThanOrEqual(before);
    expect(pressed[0]).toBeLessThanOrEqual(after);
  });

  it('on a machine that does not list `rl2.send-now` says Send now’s sentence in the stack and sends nothing; the square still stops', async () => {
    await ready(BUILD_G);
    waiting({ steers: [STEER] });
    act(() => editorOf().focus());
    await key(editorOf(), { key: 'Escape' });
    expect(stackNotice()).toBe('Can’t send now on mini yet. Update MAWS on mini and try again.');
    expect(remote.invoked('session.steer.sendNow')).toEqual([]);
    expect(remote.invoked('session.interrupt')).toEqual([]);
    await waitFor(() => expect(primary().textContent).toBe('Stop'));
    await act(async () => primary().click());
    await waitFor(() => expect(remote.invoked('session.interrupt')).toHaveLength(1));
  });
});

describe('↑ on the newest waiting row of a session on another machine', () => {
  // Interfaces F's step 2 to 4 across the link: each crossing held open in turn
  it('takes a next-step row back in order: the claim acknowledged before the cancel, the settle after the load, each save once, the box read-only throughout', async () => {
    await ready(BUILD_G);
    waiting({ steers: [STEER] });
    act(() => editorOf().focus());
    const held = () => editorOf().getAttribute('contenteditable') === 'false'; // read-only under “Taking the message back…”
    claimGate = deferred();
    settleGate = deferred();
    const claim = claimGate;
    const settle = settleGate;
    await key(editorOf(), { key: 'ArrowUp' });
    await waitFor(() => expect(saved).toEqual([DRAFT_CLAIM]));
    await waitFor(() => expect(held()).toBe(true));
    expect(remote.invoked('session.steer.cancel')).toEqual([]); // the claim is not yet acknowledged
    await key(editorOf(), { key: 'ArrowUp' }); // a second ↑ meanwhile does nothing
    await userEvent.setup().click(within(pane()).getByRole('button', { name: 'More' }));
    await userEvent.setup().click(await screen.findByRole('menuitem', { name: 'Edit' })); // nor does Edit
    expect(saved).toEqual([DRAFT_CLAIM]);
    await act(async () => claim.resolve());
    await waitFor(() => expect(remote.invoked('session.steer.cancel')).toEqual([{ appSessionId: R_ID, messageUuid: S }]));
    expect(held()).toBe(true);
    expect(saved).toEqual([DRAFT_CLAIM]); // nothing settled before the load
    await act(() => remote.reply('session.steer.cancel', { outcome: 'cancelled' }));
    await waitFor(() => expect(editorOf().editor.getText()).toContain(TEXT));
    await waitFor(() => expect(saved.filter((replaces) => replaces?.startsWith(settles('')))).toHaveLength(1));
    expect(held()).toBe(true); // until the settle is acknowledged
    await act(async () => settle.resolve());
    await waitFor(() => expect(held()).toBe(false));
    expect(saved.filter((replaces) => replaces === DRAFT_CLAIM)).toHaveLength(1);
    expect(saved.filter((replaces) => replaces?.startsWith(settles('')))).toHaveLength(1);
  });
});

// RW6, RW8: what is said of a message comes 300 ms after the press at the earliest, so the box itself says that it was
// pressed: its words muted and Send dimmed for as long as they are on their way.
describe('the press of a message', () => {
  const leaving = () => pane().querySelector('[data-leaving]') !== null;
  const words = () => pane().querySelector('[data-leaving-words]')?.textContent;
  const typed = (words: string) => act(async () => void (editorOf() as unknown as { editor: { commands: { insertContent(text: string): void } } }).editor.commands.insertContent(words));
  const idle = (id: AppSessionId, app: string) => useSessions.setState((s) => ({ engine: new Map(s.engine).set(id, { ...status(app, { engineState: 'idle', turn: null }), appSessionId: id }) }));

  it('shows in the box at once on a session of another machine, until the message is taken', async () => {
    idle(R, 'app-r');
    await ready(THIS_BUILD);
    await typed('go on');
    expect(leaving()).toBe(false);
    await key(editorOf(), { key: 'Enter' });
    expect(leaving()).toBe(true);
    expect(words()).toBe('go on');
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    await remote.reply('session.send', { messageUuid: S, disposition: 'sent', queueId: 'q1' });
    await waitFor(() => expect(leaving()).toBe(false));
    expect(editorOf().textContent).toBe('');
  });

  // the defect: the box took no key from the press until the message was taken, and what was typed on was lost
  it('loses nothing typed meanwhile: it is the next message’s, and sent with none', async () => {
    idle(R, 'app-r');
    await ready(THIS_BUILD);
    await typed('go on');
    await key(editorOf(), { key: 'Enter' });
    expect(editorOf().getAttribute('contenteditable')).toBe('true');
    await typed('and then');
    await key(editorOf(), { key: 'Enter' }); // one message at a time, as before
    expect(words()).toBe('go on');
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(JSON.stringify(remote.invoked('session.send'))).not.toContain('and then');
    await remote.reply('session.send', { messageUuid: S, disposition: 'sent', queueId: 'q1' });
    await waitFor(() => expect(leaving()).toBe(false));
    expect(editorOf().textContent).toBe('and then');
    expect(remote.pending('session.send')).toBe(0);
  });

  it('ends with the words back in full where the message did not go', async () => {
    refusal = deferred();
    idle(R, 'app-r');
    await ready(THIS_BUILD);
    await typed('go on');
    await key(editorOf(), { key: 'Enter' });
    expect(leaving()).toBe(true);
    await act(async () => refusal!.resolve());
    await waitFor(() => expect(leaving()).toBe(false));
    expect(editorOf().textContent).toBe('go on');
  });

  it('puts the words back before what was typed meanwhile, once a composition there is over', async () => {
    refusal = deferred();
    idle(R, 'app-r');
    await ready(THIS_BUILD);
    await typed('go on');
    await key(editorOf(), { key: 'Enter' });
    await typed('and th');
    let composing = true;
    Object.defineProperty((editorOf() as unknown as { editor: { view: object } }).editor.view, 'composing', { configurable: true, get: () => composing });
    await act(async () => refusal!.resolve());
    await act(() => new Promise((r) => setTimeout(r, 150)));
    expect(editorOf().textContent).toBe('and th');
    composing = false;
    await waitFor(() => expect(leaving()).toBe(false));
    expect([...editorOf().children].map((block) => block.textContent)).toEqual(['go on', 'and th']);
  });

  const onWay = async () => {
    idle(R, 'app-r');
    const shown = await ready(THIS_BUILD);
    await typed('go on');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    return shown;
  };
  const taken = async () => {
    await remote.reply('session.send', { messageUuid: S, disposition: 'sent', queueId: 'q1' });
    await waitFor(() => expect(leaving()).toBe(false));
  };
  const tiptap = () => (editorOf() as unknown as { editor: TiptapEditor }).editor;

  it('keeps what is typed meanwhile when the pane closes before the message is taken', async () => {
    await onWay();
    await typed('and then');
    cleanup();
    await act(() => remote.reply('session.send', { messageUuid: S, disposition: 'sent', queueId: 'q1' }));
    await waitFor(() => expect(JSON.stringify(kept)).toContain('and then'));
    expect(JSON.stringify(kept)).not.toContain('go on');
  });

  it('keeps it too when the pane closes in a composition, the message just refused', async () => {
    refusal = deferred();
    idle(R, 'app-r');
    await ready(THIS_BUILD);
    await typed('go on');
    await key(editorOf(), { key: 'Enter' });
    await typed('and then');
    Object.defineProperty(tiptap().view, 'composing', { configurable: true, get: () => true });
    await act(async () => refusal!.resolve());
    await act(() => new Promise((r) => setTimeout(r, 20)));
    cleanup();
    await waitFor(() => expect(JSON.stringify(kept)).toContain('and then'));
    expect(JSON.stringify(kept)).toContain('go on');
  });

  it('has a history of its own for what is typed meanwhile: no undo or recall brings the message back into it', async () => {
    await onWay();
    await act(async () => void tiptap().commands.undo());
    expect(editorOf().textContent).toBe('');
    await key(editorOf(), { key: 'ArrowUp' });
    expect(editorOf().textContent).toBe('');
    await typed('and then');
    await key(editorOf(), { key: 'ArrowDown' });
    await taken();
    expect(editorOf().textContent).toBe('and then');
    await act(async () => void tiptap().commands.undo());
    expect(editorOf().textContent).toBe('');
  });

  it('leaves the caret and the undo as they were where nothing was typed and the message did not go', async () => {
    refusal = deferred();
    idle(R, 'app-r');
    await ready(THIS_BUILD);
    await typed('go on');
    await act(async () => void tiptap().commands.setTextSelection(3));
    await key(editorOf(), { key: 'Enter' });
    await act(async () => refusal!.resolve());
    await waitFor(() => expect(leaving()).toBe(false));
    expect(tiptap().state.selection.from).toBe(3);
    await act(async () => void tiptap().commands.undo());
    expect(editorOf().textContent).toBe('');
  });

  it('shows nothing new on a session of this machine', async () => {
    const HERE = at('app-here' as AppSessionId);
    useSessions.setState((s) => ({ records: new Map(s.records).set(HERE, { ...record('app-here'), appId: HERE }), recordsVersion: s.recordsVersion + 1 }));
    idle(HERE, 'app-here');
    mount(HERE);
    await waitFor(() => expect(remote.pending('session.queue.list')).toBe(0));
    await typed('go on');
    await key(editorOf(), { key: 'Enter' });
    await waitFor(() => expect(remote.pending('session.send')).toBe(1));
    expect(editorOf().textContent).toBe('go on');
    expect(leaving()).toBe(false);
    await remote.reply('session.send', { messageUuid: S, disposition: 'sent', queueId: 'q1' });
    await waitFor(() => expect(editorOf().textContent).toBe(''));
  });
});
