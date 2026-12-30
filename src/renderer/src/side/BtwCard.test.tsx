// The `/btw` card (UX wave U4a, M7; decision 26; the child's O-20): a typed `/btw <question>` opens a small card over
// the session's pane in place of the Side pane's question view; while the answer is awaited it reads the transcript's
// live thinking words, counting; the answer appears in the card; the card folds to a chip that shows the waiting line or
// a dot for an answer not seen, and closes. Its state is the window's, per session, never stored. A session MAWS runs
// here and one on another machine (whose waiting line counts on this window's clock) are drawn here; a terminal session's
// questions are lane-a-btw.test.ts's, a start in flight and its refusal app/Shell.test.tsx's.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationEvent } from '@shared/engine/operations';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { addressOf, bareOf } from '@shared/machine/address';
import type { SideExchange } from '@shared/side/question';
import { record, remoteRow, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { heardRefusal, resetRemoteSurfaces } from '../artifacts/remote-surfaces';
import { resetRemoteLaneBStore } from '../lane-b/remote-session';
import { useMachines } from '../stores/machines';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { A, B, mainShowing, panelOf, resetPanelStores } from '../test-support/panel';
import { registerPanelTool } from '../panel/host';
import { allTabs } from '../stores/layout-model';
import { stripOfSpace } from '../stores/spaces';
import { EMPTY_STRIP } from '@shared/ipc/schema/layout';
import { fileOfTab } from '../tools/code/files/tabs';
import { filesTool } from '../tools/code/files/FilesTool';
import { useViewer } from '../tools/code/viewer/viewer-store';
import { openFile } from '../tools/code/open-file';
import { BtwCard } from './BtwCard';
import { registerSidePane } from './register';
import { btwCardOf, btwUnseen, onSideOperation, openBtwCard, resetSideQuestions, sidePaneOf, useBtwCards, useSidePane } from './store';
import { showing } from '../test-support/spaces';

// UX wave U6b-4b (R4): the opener the answers' chips call, spied through to the real one, so a case counts its calls
vi.mock('../tools/code/open-file', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tools/code/open-file')>();
  return { ...actual, openFile: vi.fn(actual.openFile) };
});

const A_ID = bareOf(A);
const T = Date.parse('2026-11-13T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const exchange = (over: Partial<SideExchange>): SideExchange => ({ id: 'op-1', question: 'What word?', state: 'answered', response: 'ZEBRA', synthetic: false, error: null, askedAt: '2026-11-13T09:59:00.000Z', answeredAt: '2026-11-13T09:59:02.000Z', ...over });
const pending = (over: Partial<SideExchange> = {}): SideExchange => exchange({ state: 'pending', response: null, answeredAt: null, ...over });
const completion = (parent: AppSessionId, opId: string, outcome: OperationEvent['outcome']): OperationEvent => ({ appSessionId: parent, opId, command: 'session.sideQuestion', late: false, outcome });
const answered = (response: string): OperationEvent['outcome'] => ({ ok: true, value: { response, synthetic: false } });

const card = () => document.querySelector<HTMLElement>('[data-btw-card]');
const chip = () => document.querySelector<HTMLElement>('[data-btw-chip]');
const waiting = (within: ParentNode = document) => [...within.querySelectorAll('[data-btw-waiting]')].map((line) => line.textContent);
const field = () => screen.getByRole('textbox', { name: 'Ask a side question' }) as HTMLTextAreaElement;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const descriptionOf = (element: Element) => document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent ?? null;

let fake: FakeClient;
function listing(exchanges: SideExchange[], more: Parameters<typeof fakeClient>[0] = {}) {
  fake = fakeClient({ 'side.question.list': { exchanges }, ...more });
  window.maws = fake.client as unknown as PreloadBridge;
}
function withReady(id: AppSessionId) {
  const s = useSessions.getState();
  useSessions.setState({ records: new Map(s.records).set(id, record(id)), engine: new Map(s.engine).set(id, status(id, { process: 'ready' } as never)) });
}

beforeEach(() => {
  resetPanelStores();
  resetSideQuestions();
  useSidePane.setState({ panes: new Map() });
  registerSidePane();
  listing([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete (window as { maws?: unknown }).maws;
});

describe('the /btw card', () => {
  it('reads the transcript’s waiting words while the answer is awaited, counting from when it was asked: 8s, then “Still thinking” from ten', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(T);
    listing([pending({ askedAt: iso(T - 8_000) })]);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await settle();
    expect(waiting()).toEqual(['Thinking · 8s']);
    act(() => vi.advanceTimersByTime(4_000));
    expect(waiting()).toEqual(['Still thinking · 12s']);
    act(() => onSideOperation(completion(A, 'op-1', answered('ZEBRA'))));
    await screen.findByText('ZEBRA');
    expect(waiting()).toEqual([]); // the line stops at the answer
  });

  it('a failure ends the waiting line with its reason and Retry, which asks again', async () => {
    withReady(A);
    listing([pending()]);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await settle();
    expect(waiting()).toHaveLength(1);
    act(() => onSideOperation(completion(A, 'op-1', { ok: false, error: { code: 'timeout', message: 'The side question timed out', engineCode: null } })));
    expect(waiting()).toEqual([]);
    expect(within(card()!).getByRole('alert').textContent).toContain('The side question timed out');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Retry' }));
    expect(fake.invoked('session.sideQuestion')).toEqual([{ appSessionId: A_ID, question: 'What word?', retryOf: 'op-1' }]);
  });

  it('folds to a chip in the same corner that shows the waiting line, then a dot for an answer not seen; opening clears it', async () => {
    listing([pending()]);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await settle();
    await userEvent.click(within(card()!).getByRole('button', { name: 'Fold side chat' }));
    expect(card()).toBeNull();
    expect(chip()!.textContent).toContain('Side chat');
    expect(waiting(chip()!)).toEqual([expect.stringMatching(/^(Thinking|Still thinking|Thinking more|Thinking some more|Deep in thought) · /)]);
    expect(chip()!.querySelector('[data-btw-unseen]')).toBeNull();
    act(() => onSideOperation(completion(A, 'op-1', answered('ZEBRA'))));
    listing([exchange({})]); // the host's log holds the answer now
    expect(waiting(chip()!)).toEqual([]);
    expect(chip()!.querySelector('[data-btw-unseen]')).not.toBeNull();
    await userEvent.click(chip()!);
    await screen.findByText('ZEBRA');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Fold side chat' }));
    expect(chip()!.querySelector('[data-btw-unseen]')).toBeNull(); // seen once the card was open
  });

  // M7's review, 1: folding or closing hides the conversation and keeps a question not asked yet
  it('a question typed and not asked is still in the field after a fold and after a close, and nothing was asked', async () => {
    withReady(A);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await settle();
    await userEvent.type(field(), 'half a question');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Fold side chat' }));
    await userEvent.click(chip()!);
    expect(field().value).toBe('half a question');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Close side chat' }));
    act(() => openBtwCard(A));
    expect(field().value).toBe('half a question');
    expect(fake.invoked('session.sideQuestion')).toEqual([]);
  });

  // M7's review, 3: a card mounted in a pane that is not on screen (a kept tab, a covered main area) sees nothing
  it('an answer that settles while the session is not on screen is unseen until it is shown, though its card is open', async () => {
    listing([pending({ question: 'Over here?' })]);
    act(() => openBtwCard(B));
    render(<BtwCard appSessionId={B} />); // mounted, as a kept tab's content is, while the window shows A
    await screen.findByText('Over here?');
    act(() => onSideOperation(completion(B, 'op-1', answered('ZEBRA'))));
    await screen.findByText('ZEBRA');
    const unseen = () => btwUnseen(btwCardOf(useBtwCards.getState(), B), sidePaneOf(useSidePane.getState(), B).exchanges ?? []);
    expect(unseen()).toBe(true);
    act(() => useLayout.setState({ ...showing(mainShowing(B)) }));
    expect(unseen()).toBe(false);
  });

  // the panel's finding 9: the guard on a promotion in flight outlives the card's fold, so a second press opens no second thread
  it('a “Continue as thread” in flight stays in flight across a fold: the button still waits, its spinner named Starting…, and a second press asks nothing', async () => {
    fake = fakeClient({ 'side.question.list': { exchanges: [exchange({})] } }); // `side.thread.open` left unanswered
    window.maws = fake.client as unknown as PreloadBridge;
    withReady(A);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await screen.findByText('ZEBRA');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Continue as thread' }));
    expect(fake.invoked('side.thread.open')).toHaveLength(1);
    await userEvent.click(within(card()!).getByRole('button', { name: 'Fold side chat' }));
    await userEvent.click(chip()!);
    await screen.findByText('ZEBRA');
    // the word cut (N165): the button keeps its words while the thread starts, busy, a quiet spinner in it
    const again = within(card()!).getByRole('button', { name: /^Continue as thread/ }) as HTMLButtonElement;
    expect(again.disabled).toBe(true);
    expect(again.getAttribute('aria-busy')).toBe('true');
    expect(await within(again).findByRole('progressbar', { name: 'Starting…' })).toBeTruthy();
    await userEvent.click(again);
    expect(fake.invoked('side.thread.open')).toHaveLength(1);
  });

  // the panel's finding 8: a folded card mounted again (a remote session's tab reopened after its session was forgotten,
  // whose first opening says no `remote.reopened`) lists the log, so the chip says what the host holds
  it('a folded card mounted again lists the log: an answer that settled meanwhile ends the waiting line and sets the dot', async () => {
    listing([pending()]);
    act(() => openBtwCard(A));
    const first = render(<BtwCard appSessionId={A} />);
    await settle();
    await userEvent.click(within(card()!).getByRole('button', { name: 'Fold side chat' }));
    expect(waiting(chip()!)).toHaveLength(1);
    first.unmount();
    listing([exchange({})]); // answered while no pane drew the session, and no completion heard
    render(<BtwCard appSessionId={A} />);
    await settle();
    expect(fake.invoked('side.question.list')).toEqual([{ appSessionId: A_ID }]);
    expect(waiting(chip()!)).toEqual([]);
    expect(chip()!.querySelector('[data-btw-unseen]')).not.toBeNull();
  });

  // the panel's finding 10: a late answer to a question seen failed is new, though its exchange keeps its id
  it('a late answer that replaces a failure seen in the open card sets the dot on the folded chip', async () => {
    listing([exchange({ state: 'failed', response: null, error: 'The side question timed out' })]);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await screen.findByText(/timed out/);
    await userEvent.click(within(card()!).getByRole('button', { name: 'Fold side chat' }));
    expect(chip()!.querySelector('[data-btw-unseen]')).toBeNull(); // the failure was seen
    act(() => onSideOperation({ ...completion(A, 'op-1', answered('ZEBRA')), late: true }));
    expect(sidePaneOf(useSidePane.getState(), A).exchanges).toEqual([expect.objectContaining({ id: 'op-1', state: 'answered', response: 'ZEBRA' })]);
    expect(chip()!.querySelector('[data-btw-unseen]')).not.toBeNull();
  });

  // the architect's review of finding 8: a listing asked before a completion and answered after it holds the exchange as
  // it was, pending; it never takes the place of the answer this window has applied since
  it('a listing that a completion crossed leaves the exchange answered, and the folded chip keeps its dot', async () => {
    fake = fakeClient(); // every listing answered by hand
    window.maws = fake.client as unknown as PreloadBridge;
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await act(() => fake.reply('side.question.list', { exchanges: [pending()] }));
    await userEvent.click(within(card()!).getByRole('button', { name: 'Fold side chat' }));
    expect(fake.pending('side.question.list')).toBe(1); // the chip's own listing, asked while the answer is awaited
    act(() => onSideOperation(completion(A, 'op-1', answered('ZEBRA'))));
    await act(() => fake.reply('side.question.list', { exchanges: [pending()] }));
    expect(sidePaneOf(useSidePane.getState(), A).exchanges).toEqual([expect.objectContaining({ id: 'op-1', state: 'answered', response: 'ZEBRA' })]);
    expect(waiting(chip()!)).toEqual([]);
    expect(chip()!.querySelector('[data-btw-unseen]')).not.toBeNull();
    while (fake.pending('side.question.list') > 0) await act(() => fake.reply('side.question.list', { exchanges: [exchange({})] })); // the host's log, settled before its completion went out
    expect(sidePaneOf(useSidePane.getState(), A).exchanges).toEqual([expect.objectContaining({ id: 'op-1', state: 'answered', response: 'ZEBRA' })]);
    expect(chip()!.querySelector('[data-btw-unseen]')).not.toBeNull();
  });

  it('the field reads “Ask a quick question…” before the first exchange and “Follow up…” after; Enter asks, Shift+Enter breaks the line', async () => {
    withReady(A);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await settle();
    expect(field().placeholder).toBe('Ask a quick question…');
    await userEvent.type(field(), 'First line{Shift>}{Enter}{/Shift}second');
    expect(fake.invoked('session.sideQuestion')).toEqual([]);
    expect(field().value).toBe('First line\nsecond');
    await userEvent.type(field(), '{Enter}');
    expect(fake.invoked('session.sideQuestion')).toEqual([{ appSessionId: A_ID, question: 'First line\nsecond' }]);
    expect(field().value).toBe('');
    expect(field().placeholder).toBe('Follow up…');
    expect(waiting(card()!)).toHaveLength(1); // pending at once
  });

  it('Clear starts a new side conversation; “Continue as thread” opens the thread from the answered exchanges', async () => {
    withReady(A);
    listing([exchange({})], { 'side.question.clear': {} });
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await screen.findByText('ZEBRA');
    await userEvent.type(field(), 'Now fix it.');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Continue as thread' }));
    expect(fake.invoked('side.thread.open')).toEqual([{ appSessionId: A_ID, from: { kind: 'btw', exchanges: [{ question: 'What word?', response: 'ZEBRA' }], text: 'Now fix it.' } }]);
    // what is typed while the thread opens stays: only the words that went with it go
    await userEvent.type(field(), ' And test it.');
    await act(() => fake.reply('side.thread.open', { status: 'starting', appSessionId: 'thread-1' }));
    await act(() => fake.reply('session.intent.get', null));
    expect(field().value).toBe('Now fix it. And test it.');
    await userEvent.click(within(card()!).getByRole('button', { name: 'Clear' }));
    expect(fake.invoked('side.question.clear')).toEqual([{ appSessionId: A_ID }]);
  });
});

describe('the /btw card for a session on another machine', () => {
  const R = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
  const R_ID = bareOf(R);
  beforeEach(() => {
    resetRemoteSurfaces();
    resetRemoteLaneBStore();
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
    useSessions.setState({ engine: new Map([[R, status(R)]]), listed: new Map([[R, { ...remoteRow(OTHER_MACHINE, 'app-r'), appId: R }]]), listedMachines: new Set([OTHER_MACHINE]) });
  });
  afterEach(() => {
    resetRemoteSurfaces();
    useSessions.setState({ engine: new Map(), listed: new Map(), listedMachines: new Set() });
  });
  const remoteListing = (exchanges: SideExchange[]) => {
    fake = fakeClient({ 'side.question.list': { exchanges } });
    window.maws = { ...(fake.client as unknown as PreloadBridge), localMachine: TEST_MACHINE };
  };

  it('asks the machine, and counts the wait from when this window first held it pending, never from the other machine’s clock', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(T);
    remoteListing([pending({ id: 'op-7', question: 'Over there?', askedAt: iso(T - 3_600_000) })]); // its clock an hour off ours
    act(() => openBtwCard(R));
    render(<BtwCard appSessionId={R} />);
    await settle();
    expect(waiting()).toEqual(['Thinking · 0s']);
    act(() => vi.advanceTimersByTime(3_000));
    expect(waiting()).toEqual(['Thinking · 3s']);
    fireEvent.change(field(), { target: { value: 'And here?' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await settle();
    expect(fake.invoked('session.sideQuestion')).toEqual([{ appSessionId: R_ID, question: 'And here?' }]);
  });

  // moved from side/BtwView-remote.test.tsx
  // the word cut (P408, P409): a greyed reason keeps the keyboard ("Every hidden fact has an owner that takes keyboard focus")
  it('greys Continue as thread on a machine whose build opens none (RW10 G10), and Clear once the machine was heard not offering it', async () => {
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities: ['rl2.session-acts'] }]);
    remoteListing([exchange({}), exchange({ id: 'op-2', question: 'Again?', state: 'failed', response: null, error: 'The side question failed' })]);
    act(() => openBtwCard(R));
    render(<BtwCard appSessionId={R} />);
    await screen.findByText('ZEBRA');
    const promote = within(card()!).getByRole('button', { name: 'Continue as thread' });
    expect(promote).toHaveProperty('disabled', false);
    expect(promote.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(promote)).toBe('Can’t open a side thread on mini yet. Update MAWS on mini and try again.');
    await userEvent.click(promote);
    expect(fake.invoked('side.thread.open')).toEqual([]);
    const clear = within(card()!).getByRole('button', { name: 'Clear' });
    expect(clear.getAttribute('aria-disabled')).toBeNull();
    act(() => heardRefusal('side.question.clear', { issues: { refusal: 'not-offered' } }, OTHER_MACHINE, TEST_MACHINE));
    const greyed = within(card()!).getByRole('button', { name: 'Clear' });
    expect(greyed.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(greyed)).toBe('mini doesn’t offer this');
  });
});

// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R4, L6): a path in the card's answer opens the
// file for the card's session, as a transcript's chip does.
describe('a path in the card’s answer (U6b-4b)', () => {
  const filesBeside = (id: AppSessionId) => (panelOf(id)?.tabs ?? []).filter((tab) => tab.toolId === 'files').map((tab) => useLayout.getState().panelParams[tab.id]);
  // the files in the main area of a session's space: a file's own tab, or the tab of Files that holds it (a move keeps the tab)
  const mainFiles = (id: AppSessionId) => {
    const state = useLayout.getState();
    return allTabs(stripOfSpace(state, id) ?? EMPTY_STRIP).flatMap((tab) => {
      if (tab.kind === 'file') return [{ path: tab.path, line: tab.line }];
      const held = tab.kind === 'tool' ? fileOfTab(state.panelParams[tab.id]) : null;
      return held === null ? [] : [{ path: held.file, line: held.line }];
    });
  };
  let unregister: () => void;
  beforeEach(() => {
    unregister = registerPanelTool(filesTool);
    useViewer.getState().reset();
    vi.mocked(openFile).mockClear();
    withReady(A);
    useLayout.setState({ ...showing(mainShowing(B)) }); // another session in front
  });
  afterEach(() => unregister());

  it('opens for the card’s session beside its chat at the line, and on ⌘ in the main area of its space, the session in front left as it is', async () => {
    listing([exchange({ response: 'See [a](/work/a.ts#L12).' })]);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    const chip = await within(card()!).findByRole('button', { name: 'a', description: '/work/a.ts' }); // the path is its tip (board ticket 815)
    act(() => void fireEvent.click(chip));
    expect(vi.mocked(openFile).mock.calls).toEqual([[A, '/work/a.ts', 12, { main: false, apart: true }]]); // one open per click, the tabs' reuse aside
    expect(filesBeside(A)).toEqual([{ file: '/work/a.ts', line: 12 }]); // a kept tab, as from the transcript
    act(() => void fireEvent.click(chip, { metaKey: true }));
    expect(vi.mocked(openFile).mock.calls).toEqual([[A, '/work/a.ts', 12, { main: false, apart: true }], [A, '/work/a.ts', 12, { main: true, apart: true }]]);
    expect(mainFiles(A)).toEqual([{ path: '/work/a.ts', line: 12 }]);
    expect([useLayout.getState().shown, mainFiles(B)]).toEqual([B, []]);
    expect(filesBeside(A)).toEqual([]);
    expect(filesBeside(B)).toEqual([]);
  });
});

// The word cut: Clear and Continue as thread are drawn only once they can act (P409, P408), and an answer with no text
// reads "No answer" (P413).
describe('the card’s words, after the cut', () => {
  it('draws Clear once an exchange settled, and Continue as thread once one was answered', async () => {
    listing([exchange({ state: 'failed', response: null, error: 'The side question failed' })]);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await screen.findByText('The side question failed');
    expect(within(card()!).getByRole('button', { name: 'Clear' })).toBeTruthy();
    expect(within(card()!).queryByRole('button', { name: /^Continue as thread/ })).toBeNull();
    cleanup();
    listing([exchange({})]);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    await screen.findByText('ZEBRA');
    expect(within(card()!).getByRole('button', { name: 'Continue as thread' })).toBeTruthy();
  });

  // P408: an answer with no text is nothing to continue: Clear is drawn, Continue as thread is not
  it('an answer with no text reads No answer, and leaves nothing to continue as a thread', async () => {
    listing([exchange({ response: '  ' })]);
    act(() => openBtwCard(A));
    render(<BtwCard appSessionId={A} />);
    const empty = await within(card()!).findByText('No answer');
    expect(empty.closest('[data-side-exchange="answered"]')).not.toBeNull();
    expect(within(card()!).getByRole('button', { name: 'Clear' })).toBeTruthy();
    expect(within(card()!).queryByRole('button', { name: /^Continue as thread/ })).toBeNull();
  });
});
