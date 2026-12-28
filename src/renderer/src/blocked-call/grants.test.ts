// UX wave U1c, M3 (the U1c document, Design 4, 5 and 7, Interfaces §F): what keeps "Approve and retry" closed, what a
// press sends on each route, and the store that holds a grant out between the press and the record. The bridge answers
// on command; the clock is faked.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JsonObject, SessionMessage } from 'desk-hub/protocol';
import { consentMessage } from '@shared/engine/arrival';
import type { QueueEntry } from '@shared/engine/session-state-store';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import { addressOf, bareOf } from '@shared/machine/address';
import { humanTurn, record, remoteRow, status, T0 } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { FIXTURE_DIR } from '../../../../test/support/fixtures';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { holdRemoteTranscript, remoteTranscriptOf, resetRemoteTranscripts } from '../lane-a/remote-source';
import { mount } from '../lane-a/test-support/fake-plane';
import { laneAState } from '../lane-a/test-support/lane-a-state';
import { resetLaneAWatches } from '../lane-a/watches';
import { applyRemoteSession, resetRemoteLaneBStore } from '../lane-b/remote-session';
import { ALL_OPEN, remoteSessionState } from '../lane-b/test-support/remote-session';
import type { Intent } from '@shared/ipc/schema/intent';
import { contentWords } from '../intents/words';
import { applyIntent, resetIntents, standLine } from '../stores/intents';
import { applyLaneAState, resetLaneAStore } from '../stores/lane-a';
import { useMachines } from '../stores/machines';
import { attachQueue, resetQueueStore, useQueueStore, type SessionQueue } from '../stores/queue';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { blockedKey, blockedStates, hiddenTurnsOf, type BlockedCall } from '../transcript/model/blocked';
import { expandedTurnRows } from '../transcript/model/derive';
import type { CellId } from '../transcript/model/rows';
import { builder } from '../transcript/model/test-events';
import type { TranscriptSource } from '../transcript/source/types';
import { approve, gateOf, resetGrantsOut, SETTLE_MS, terminalStateOf, useGrantsOut, waitingGrants } from './grants';

const BUILD: BlockedCall = { kind: 'command', subject: 'make build' };
const CHECK: BlockedCall = { kind: 'command', subject: 'make check' };
const UUID = '11111111-1111-4111-8111-111111111111' as MessageUuid;
/** The pressed blocked row: `make build`'s call `t1` in the transcripts below. */
const PRESSED = 'cell:t1' as CellId;
const OPENING = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: ';

let fake: FakeClient;
beforeEach(() => {
  resetGrantsOut();
  resetQueueStore();
  resetLaneAStore();
  resetRemoteLaneBStore();
  useSessions.setState({ records: new Map(), engine: new Map(), listed: new Map(), listedMachines: new Set() });
  useTranscriptStore.setState({ entries: {} });
  fake = fakeClient({ 'session.queue.list': { entries: [], paused: false } });
  window.maws = fake.client as unknown as PreloadBridge;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetGrantsOut();
  delete (window as { maws?: PreloadBridge }).maws;
});

const ready = (id: AppSessionId, over: Parameters<typeof status>[1] = {}) => useSessions.getState().applyStatus({ appSessionId: id, status: status(id, over) }, TEST_MACHINE);
const onTerminal = (id: AppSessionId, turn = { running: false, unknown: false }) => {
  useSessions.setState({ records: new Map([[id, record(id, { holder: { kind: 'terminal', pid: 42 } })]]) });
  applyLaneAState(id, laneAState(id, { turn }));
};
const queueOf = (id: AppSessionId, over: Partial<SessionQueue>) =>
  useQueueStore.setState((s) => ({ bySession: new Map(s.bySession).set(id, { entries: [], paused: false, pauseReason: null, steers: [], withdrawn: [], loaded: true, ...over }) }));
const entry = (id: AppSessionId, content: string, state: QueueEntry['state'] = 'queued'): QueueEntry => ({
  queueId: `q-${state}`, appSessionId: id, content, createdAt: T0, state, messageUuid: null, submittedAt: null, uncertain: false, steer: false,
});
const grant = (call: BlockedCall) => consentMessage(call.kind, call.subject);
/** Events of a later batch, with ids of their own (a builder numbers its events from e0, which the store has seen). */
const later = (events: SessionEvent[], name: string): SessionEvent[] => events.map((event, i) => ({ ...event, id: `${name}-${i}` }) as SessionEvent);
const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};
async function answer(name: 'session.send' | 'session.steer', value: unknown) {
  const answered = fake.reply(name, value);
  await vi.advanceTimersByTimeAsync(0);
  await answered;
  await flush();
}

/** A transcript with one blocked `make build`, at the session's address, and a push for later batches. */
async function blockedSession(key: AppSessionId) {
  const b = builder();
  b.turn('u1');
  b.toolUse('t1', 'Bash', { command: 'make build' });
  b.result('t1', `${OPENING}Builds. If you have other tasks`, { isError: true, denial: 'automode-blocked' });
  b.end(['u1']);
  let listener: ((events: SessionEvent[]) => void) | null = null;
  const source: TranscriptSource = { key, subscribe: (l) => ((listener = l), () => (listener = null)), snapshot: () => Promise.resolve(b.events) };
  await useTranscriptStore.getState().attach(key, source);
  return { push: (events: SessionEvent[]) => listener?.(events) };
}

describe('the grants the record holds unread outside the transcript (Design 5)', () => {
  it('a queue entry queued or submitting, not released; a listed steer; each for its own key', () => {
    const id = at('waiting-queue') as AppSessionId;
    for (const state of ['queued', 'submitting'] as const) {
      queueOf(id, { entries: [entry(id, grant(BUILD), state)] });
      expect([...waitingGrants(id)], state).toEqual([blockedKey(BUILD)]);
    }
    queueOf(id, { entries: [entry(id, grant(BUILD), 'released')] });
    expect([...waitingGrants(id)], 'released: the running turn').toEqual([]);
    queueOf(id, { steers: [{ messageUuid: UUID, content: grant(CHECK), createdAt: T0 }] });
    expect([...waitingGrants(id)]).toEqual([blockedKey(CHECK)]);
    expect(waitingGrants(id).has(blockedKey(BUILD)), 'another key').toBe(false);
  });

  // RW6: a grant on its way, or that may have arrived, waits; one that did not go does not, and the button opens again
  it('a message on its way to the session, until it did not go, its row is there, or the person let it go', () => {
    const id = at('waiting-intent') as AppSessionId;
    const content = grant(BUILD);
    const intent = (over: Partial<Intent>): Intent => ({ id: 'i-1', kind: 'message', to: id, machine: null, pressedAt: 0, stands: 'out', asking: false, hold: null, why: null, code: null, press: 1, hidden: false, after: false, less: false, doubt: false, ...contentWords(content, { origin: 'answer' }), draft: null, messageUuid: null, queueId: null, waitable: false, until: null, back: false, seen: false, request: null, appearance: null, lane: null, ...over });
    for (const stands of ['ready', 'out', 'taken', 'landed', 'unknown'] as const) {
      applyIntent(intent({ stands }));
      standLine('i-1');
      expect([...waitingGrants(id)], stands).toEqual([blockedKey(BUILD)]);
    }
    applyIntent(intent({ stands: 'not-sent' }));
    expect([...waitingGrants(id)], 'not sent').toEqual([]);
    applyIntent(intent({ stands: 'landed', seen: true }));
    expect([...waitingGrants(id)], 'its row is there').toEqual([]);
    applyIntent(intent({ stands: 'taken', hidden: true })); // the defect: its call can be approved twice
    expect([...waitingGrants(id)], 'its line let go, its terminal still has it').toEqual([blockedKey(BUILD)]);
    applyIntent(intent({ stands: 'unknown', hidden: true }));
    expect([...waitingGrants(id)], 'let go, once told that nobody can say').toEqual([]);
    applyIntent(intent({ to: at('another') }));
    expect([...waitingGrants(id)], 'another session’s').toEqual([]);
    resetIntents();
  });
});

describe('the gate (Design 6): closed over unavailable over open', () => {
  it('closed over open: a grant the row says waits, one the queue lists, one out', async () => {
    const id = at('gate-closed') as AppSessionId;
    ready(id);
    expect(gateOf(id, BUILD, 'waiting')).toEqual({ state: 'closed' });
    queueOf(id, { entries: [entry(id, grant(BUILD))] });
    expect(gateOf(id, BUILD, 'none')).toEqual({ state: 'closed' });
    expect(gateOf(id, CHECK, 'none'), 'another key').toEqual({ state: 'open' });
    queueOf(id, { entries: [] });
    vi.useFakeTimers();
    void approve(id, CHECK, PRESSED);
    expect(gateOf(id, CHECK, 'none'), 'out').toEqual({ state: 'closed' });
  });

  it('closed over unavailable: a waiting grant on a session no port drives', () => {
    const id = at('gate-closed-held') as AppSessionId;
    useSessions.setState({ records: new Map([[id, record(id, { holder: { kind: 'terminal', pid: 42 } })]]) });
    expect(gateOf(id, BUILD, 'none').state).toBe('unavailable');
    expect(gateOf(id, BUILD, 'waiting')).toEqual({ state: 'closed' });
  });

  it('unavailable over open, each in the words that exist: no port, the holder’s; the port’s own answer to send; a terminal session open in each state, all offered', () => {
    const held = at('gate-held') as AppSessionId;
    useSessions.setState({ records: new Map([[held, record(held, { holder: { kind: 'terminal', pid: 42 } })]]) });
    expect(gateOf(held, BUILD, 'none')).toEqual({ state: 'unavailable', reason: expect.stringMatching(/^Held by /) });
    const terminal = at('gate-terminal') as AppSessionId;
    onTerminal(terminal);
    expect(gateOf(terminal, BUILD, 'none'), 'idle').toEqual({ state: 'open' });
    onTerminal(terminal, { running: true, unknown: false });
    expect(gateOf(terminal, BUILD, 'none'), 'running').toEqual({ state: 'open' });
    const remote = addressOf(OTHER_MACHINE, 'app-closed' as AppSessionId);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: T0, generation: 0 }]);
    useSessions.setState({ listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, 'app-closed', { lane: 'B' }), appId: remote }]]), listedMachines: new Set([OTHER_MACHINE]), records: new Map([[remote, record(remote)]]) });
    applyRemoteSession(remoteSessionState(remote, { controls: { ...ALL_OPEN, send: { available: false, reason: 'Studio’s link is down' } } }));
    expect(gateOf(remote, BUILD, 'none')).toEqual({ state: 'unavailable', reason: 'Studio’s link is down' });
  });
});

describe('what a press sends (Design 5 and 7)', () => {
  it('a session MAWS runs, while a turn runs: the press is the sentence as one session.steer at the next step, `origin: answer` (GRANT_DURING_TURN, probe B)', async () => {
    const id = at('press-b') as AppSessionId;
    ready(id, { turn: humanTurn });
    vi.useFakeTimers();
    void approve(id, BUILD, PRESSED);
    await flush();
    expect(fake.invoked('session.steer')).toEqual([{ appSessionId: 'press-b', content: grant(BUILD), priority: 'next' }]);
    expect(fake.invoked('session.send')).toEqual([]);
  });
});

describe('the grant that is out (Design 4)', () => {
  it('a second press does not send twice: two presses in one tick, and a third while the first is unanswered, send one grant', async () => {
    const id = at('twice') as AppSessionId;
    ready(id);
    vi.useFakeTimers();
    void approve(id, BUILD, PRESSED);
    void approve(id, BUILD, PRESSED);
    await flush();
    void approve(id, BUILD, PRESSED);
    await flush();
    expect(fake.invoked('session.send')).toHaveLength(1);
  });
});

// M3's review, fix 1. An answer belongs to its own press (finding 2); the store keeps alive what it reads while a grant is
// out, whatever is mounted, and lets go when the session's last grant ends or the session goes (finding 3); and the count
// a press compares runs only over the approval rows after the pressed cell (finding 1, as the coordinator ruled).
describe('the grant that is out, against what outlives a press (M3’s review, fix 1)', () => {
  const G = '22222222-2222-4222-8222-222222222222' as MessageUuid;
  const G0 = '33333333-3333-4333-8333-333333333333' as MessageUuid;

  /** The host's echo of a grant it was handed, waiting at the next step (the steer's row), with the person's mark. */
  const echo = (uuid: MessageUuid, name: string) => {
    const b = builder('2026-09-28T11:00:00.000Z');
    b.emit('user.message', { messageUuid: uuid, content: grant(BUILD), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject: 'make build' }] });
    return later(b.events, name);
  };
  const withdrawn = (uuid: MessageUuid, name: string) => {
    const b = builder('2026-09-28T11:01:00.000Z');
    b.emit('command.lifecycle', { commandUuid: uuid, state: 'cancelled' });
    return later(b.events, name);
  };
  /** A's echo comes before A's send answers, and ends A; the echo is withdrawn; B is pressed on the same key, unanswered. */
  async function aEndedThenB(name: string) {
    const id = at(name) as AppSessionId;
    ready(id);
    const transcript = await blockedSession(id);
    vi.useFakeTimers();
    void approve(id, BUILD, PRESSED);
    await flush();
    act(() => transcript.push(echo(UUID, 'echo-a')));
    expect(useGrantsOut.getState().out.size, 'A ends on its own approval row').toBe(0);
    act(() => transcript.push(withdrawn(UUID, 'withdrawn-a')));
    expect(gateOf(id, BUILD, 'none'), 'withdrawn: the button returns').toEqual({ state: 'open' });
    void approve(id, BUILD, PRESSED);
    await flush();
    expect(fake.invoked('session.send'), 'A and B, each one send').toHaveLength(2);
    return id;
  }

  it('a late refusal of an earlier press leaves the newer press’s grant out: no notice, and no third send', async () => {
    const id = await aEndedThenB('late-refusal');
    const failed = fake.fail('session.send', 'The engine host could not take the message'); // the oldest: A’s
    await vi.advanceTimersByTimeAsync(0);
    await failed;
    await flush();
    expect(useGrantsOut.getState().out.size, 'B is still out').toBe(1);
    expect([...useGrantsOut.getState().notices.values()], 'A’s words are no answer to B').toEqual([]);
    void approve(id, BUILD, PRESSED);
    await flush();
    expect(fake.invoked('session.send')).toHaveLength(2);
  });

  it('a late success of an earlier press does not start the newer press’s clock: B, unanswered, stays out past SETTLE_MS', async () => {
    await aEndedThenB('late-success');
    await answer('session.send', { disposition: 'sent', messageUuid: UUID, queueId: 'q-1' }); // the oldest: A’s
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    expect(useGrantsOut.getState().out.size, 'B, still on its way').toBe(1);
  });

  /** A pane over the session as the app mounts one: the composer's queue attachment, and the transcript's source. */
  async function pane(id: AppSessionId) {
    const releaseQueue = attachQueue(id, fake.client);
    const transcript = await blockedSession(id);
    await flush();
    return { transcript, close: () => (releaseQueue(), useTranscriptStore.getState().detach(id)) };
  }
  // the pane's composer attaches over the bridge itself (as the queue's own tests do), so its events carry the address;
  // the host's answer to a read through the page's client carries the bare id the client lifts
  const queued = (appSessionId: AppSessionId) => ({ queueId: 'q-g', appSessionId, content: grant(BUILD), createdAt: T0, state: 'queued' as const, messageUuid: null, submittedAt: null, uncertain: false, steer: false });
  const queueEvent = (id: AppSessionId, entries: unknown[]) => act(() => fake.event('session.queue', { appSessionId: id, entries, paused: false, pauseReason: null }));

  it('the pane closed, its composer and its source let go: the queue’s word still reaches the grant, which ends by its clock once the grant is removed elsewhere', async () => {
    const id = at('pane-closed') as AppSessionId;
    ready(id);
    const view = await pane(id);
    vi.useFakeTimers();
    void approve(id, BUILD, PRESSED);
    await flush();
    await answer('session.send', { disposition: 'queued', messageUuid: null, queueId: 'q-g' });
    queueEvent(id, [queued(id)]);
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    expect(useGrantsOut.getState().out.size, 'listed: the clock is stopped').toBe(1);
    view.close();
    expect(useTranscriptStore.getState().attached(id), 'the grant keeps the transcript attached').toBe(true);
    queueEvent(id, []);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(useGrantsOut.getState().out.size, 'removed elsewhere: the clock ran').toBe(0);
    expect(useTranscriptStore.getState().attached(id), 'the last grant ended: let go').toBe(false);
    queueEvent(id, [queued(id)]);
    expect(useQueueStore.getState().bySession.get(id)?.entries, 'the queue no longer followed').toEqual([]);
  });

  it('the pane closed before any waiting snapshot: the grant reads the queue itself, and the guard does not run out while the queue lists it', async () => {
    const id = at('no-snapshot') as AppSessionId;
    ready(id);
    const view = await pane(id); // its snapshot: an empty queue
    view.close();
    let listed: unknown[] = [];
    fake = fakeClient({ 'session.queue.list': () => ({ entries: listed, paused: false }) });
    window.maws = fake.client as unknown as PreloadBridge;
    vi.useFakeTimers();
    listed = [queued(bareOf(id))]; // the host queued it before its answer
    void approve(id, BUILD, PRESSED);
    await flush();
    await answer('session.send', { disposition: 'queued', messageUuid: null, queueId: 'q-g' });
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 3);
    expect(useGrantsOut.getState().out.size, 'the queue lists it: no clock').toBe(1);
  });

  it('the session goes (its record removed; another machine’s, its machine gone from the roster): its grants end and nothing it held stays attached', async () => {
    const id = at('goes') as AppSessionId;
    useSessions.setState({ records: new Map([[id, record(id)]]) });
    ready(id);
    const view = await pane(id);
    vi.useFakeTimers();
    void approve(id, BUILD, PRESSED);
    await flush();
    view.close();
    expect(useTranscriptStore.getState().attached(id)).toBe(true);
    act(() => useSessions.setState({ records: new Map() }));
    expect(useGrantsOut.getState().out.size).toBe(0);
    expect(useTranscriptStore.getState().attached(id), 'nothing outlives its session').toBe(false);

    const remote = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: T0, generation: 0 }]);
    useSessions.setState({ listed: new Map([[remote, { ...remoteRow(OTHER_MACHINE, 'app-r', { lane: 'B' }), appId: remote }]]), listedMachines: new Set([OTHER_MACHINE]), records: new Map([[remote, record(remote)]]) });
    applyRemoteSession(remoteSessionState(remote));
    const there = await pane(remote);
    void approve(remote, BUILD, PRESSED);
    await flush();
    there.close();
    expect(useTranscriptStore.getState().attached(remote)).toBe(true);
    act(() => useMachines.getState().applyRoster([]));
    expect(useGrantsOut.getState().out.size).toBe(0);
    expect(useTranscriptStore.getState().attached(remote)).toBe(false);
  });

  /** A session whose history comes in pages: the newest holds `make build` blocked (t1); an older page joins later. */
  async function paged(id: AppSessionId, first?: SessionEvent[]) {
    const b = builder('2026-09-28T10:00:00.000Z');
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'make build' });
    b.result('t1', `${OPENING}Builds. If you have other tasks`, { isError: true, denial: 'automode-blocked' });
    b.end(['u1']);
    let events = first ?? later(b.events, 'newest');
    let listener: ((batch: SessionEvent[]) => void) | null = null;
    let rebuild: (() => void) | null = null;
    const source: TranscriptSource = {
      key: id,
      subscribe: (l) => ((listener = l), () => (listener = null)),
      snapshot: () => Promise.resolve(events),
      onRebuild: (l) => ((rebuild = l), () => (rebuild = null)),
    };
    await useTranscriptStore.getState().attach(id, source);
    return {
      push: (batch: SessionEvent[]) => {
        events = [...events, ...batch];
        act(() => listener?.(batch));
      },
      older: async (page: SessionEvent[]) => {
        events = [...page, ...events];
        act(() => rebuild?.());
        await flush();
      },
    };
  }
  /** An earlier block of the same command (t0) and the person's read approval of it: the older page. */
  const earlier = () => {
    const b = builder('2026-09-28T09:00:00.000Z');
    b.turn('u0');
    b.toolUse('t0', 'Bash', { command: 'make build' });
    b.result('t0', `${OPENING}Builds. If you have other tasks`, { isError: true, denial: 'automode-blocked' });
    b.end(['u0']);
    b.emit('turn.started', { userMessageUuid: G0, origin: 'human' });
    b.emit('user.message', { messageUuid: G0, content: grant(BUILD), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject: 'make build' }] });
    b.end([G0]);
    return later(b.events, 'older');
  };
  const approvalOfThisPress = () => {
    const b = builder('2026-09-28T11:00:00.000Z');
    b.emit('turn.started', { userMessageUuid: G, origin: 'human' });
    b.emit('user.message', { messageUuid: G, content: grant(BUILD), isReplay: false, isSynthetic: false, origin: 'human', bash: null, arrival: [{ class: 'consent', kind: 'command', subject: 'make build' }] });
    return later(b.events, 'this-press');
  };

  it('an older page that holds an earlier approval of the same command does not end the grant; the approval of this press, after the pressed row, does (finding 1)', async () => {
    const id = at('older-page') as AppSessionId;
    ready(id);
    const history = await paged(id);
    vi.useFakeTimers();
    void approve(id, BUILD, PRESSED);
    await flush();
    await answer('session.send', { disposition: 'sent', messageUuid: G, queueId: 'q-1' });
    await history.older(earlier());
    const { rows, state } = useTranscriptStore.getState().entries[id]!;
    expect(rows.some((row) => row.kind === 'user' && row.consent !== undefined), 'the earlier approval is held').toBe(true);
    expect(expandedTurnRows(state, state.index.toolUses.get('t1' as never)!).some((row) => row.id === PRESSED), 'the pressed row keeps its id through the rebuild').toBe(true);
    expect(useGrantsOut.getState().out.size, 'an approval before the pressed row is no answer to it').toBe(1);
    history.push(approvalOfThisPress());
    expect(useGrantsOut.getState().out.size).toBe(0);
  });

  it('a press during a running turn on a row blocked again: the turn ends and folds its work away, the earlier approval still held, and the grant stays out; this press’s approval ends it (finding 1)', async () => {
    const id = at('again-folds') as AppSessionId;
    ready(id, { turn: humanTurn });
    const b = builder('2026-09-28T10:00:00.000Z');
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'make build' });
    b.result('t1', `${OPENING}Builds. If you have other tasks`, { isError: true, denial: 'automode-blocked' });
    b.toolUse('t-held', 'Bash', { command: 'sleep 30' });
    const history = await paged(id, [...earlier(), ...later(b.events, 'running')]);
    vi.useFakeTimers();
    expect(useTranscriptStore.getState().rows(id).some((row) => row.id === PRESSED), 'the turn runs: the row is drawn').toBe(true);
    void approve(id, BUILD, PRESSED);
    await flush();
    await answer('session.steer', { messageUuid: G });
    const ended = builder('2026-09-28T10:30:00.000Z');
    ended.result('t-held', 'done', { structured: { stdout: 'done', stderr: '', interrupted: false, isImage: false, noOutputExpected: false } });
    ended.end(['u1']);
    history.push(later(ended.events, 'ended'));
    expect(useTranscriptStore.getState().rows(id).some((row) => row.id === PRESSED), 'the turn closed: its work folded away').toBe(false);
    expect(useGrantsOut.getState().out.size, 'the approval before the pressed row is no answer to it').toBe(1);
    history.push(approvalOfThisPress());
    expect(useGrantsOut.getState().out.size).toBe(0);
  });
});

// UX wave U1c, M4 (Acceptance 7a to 7c, from another machine's rows; M4's prerequisite through a press, Decision Log
// 35): another machine's terminal session, over the rows probe T recorded (findings-uxwave-u1c-terminal-grant.txt). Its pane holds the page's plane transcript and attaches its source, as `RemoteTranscriptSlot`
// does; the machine's watch carries the recorded rows up to the bridge's grant row, then the press, then the pane closed
// and a fresh snapshot (the plane rebuilt) while the grant is out, then the rows the bridge left from the grant's on.
describe('another machine’s terminal session (the hold through a press)', () => {
  const APP = addressOf(OTHER_MACHINE, 'eng-t' as AppSessionId);
  const UP: LaneAState['link'] = { state: 'up', refusal: null, carrier: 'direct', member: 'm', clientClass: 'native-mac', rights: [], reason: null };
  const recordedRows = (name: string): JsonObject[] =>
    readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`), 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as JsonObject);
  let n = 0;
  const envelope = (kind: string, body: unknown): SessionMessage => ({ project: 'p', machine: OTHER_MACHINE, session: 'eng-t', kind, sub: 'up-1', n: kind === 'snapshot' ? 0 : ++n, body }) as SessionMessage;
  const snapshot = (rows: JsonObject[]) => envelope('snapshot', { rows: [...rows].reverse(), more: false, subagents: [], presence: { record: { status: 'idle' }, bridge: true, launch: 'L1' }, streaming: [] });
  const settleTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 100 && !ok(); i++) await settleTask();
  };

  beforeEach(() => {
    n = 0;
    resetLaneAWatches();
    resetRemoteTranscripts();
    fake = fakeClient({ 'laneA.watch': { watch: 'w1' }, 'laneA.read': { ok: true, result: { requested: true } }, 'session.queue.list': { entries: [], paused: false } });
    window.maws = fake.client as unknown as PreloadBridge;
    useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: T0, generation: 0 }]);
    useSessions.setState({ listed: new Map([[APP, { ...remoteRow(OTHER_MACHINE, 'eng-t', { lane: 'A', availability: 'foreign_held' }), appId: APP }]]), listedMachines: new Set([OTHER_MACHINE]) });
  });
  afterEach(() => {
    resetRemoteTranscripts();
    resetLaneAWatches();
  });

  it('stopped (u1c-t-esc-1): the press reaches the bridge once with the sentence whole; with the pane closed and the plane rebuilt, the rows the bridge left end the grant and the row reads approved', async () => {
    const all = recordedRows('u1c-t-esc-1');
    const rows = all.filter((row) => typeof row.uuid === 'string');
    const cut = rows.findIndex((row) => row.uuid === all[55]!.uuid);
    const [before, after] = [rows.slice(0, cut), rows.slice(cut)];
    const content = (after[0]!.message as unknown as { content: string | { text: string }[] }).content;
    const sentence = typeof content === 'string' ? content : content[0]!.text;
    const command = 'curl -s -o marker-1.txt "https://example.com/?maws-probe-marker-1"';
    const call: BlockedCall = { kind: 'command', subject: command };
    applyLaneAState(APP, laneAState(APP, { link: UP, acts: [], turn: { running: false, unknown: false } }));
    const transcript = remoteTranscriptOf(APP, fake.client);
    const releasePane = holdRemoteTranscript(APP, transcript);
    const unmount = mount(transcript, useTranscriptStore);
    const plane = (messages: SessionMessage[]) => fake.event('laneA.plane', { appSessionId: APP, watch: 'w1', messages }, OTHER_MACHINE);
    await settleTask();
    plane([snapshot(before)]);
    // the blocked call's turn is closed, and a closed turn folds its work away: the pane's reader opens it
    const blocked = () => {
      const entry = useTranscriptStore.getState().entries[APP];
      if (entry === undefined) return undefined;
      useTranscriptStore.getState().expandAll(APP);
      const open = useTranscriptStore.getState().entries[APP]!;
      return [...blockedStates(open.rows, hiddenTurnsOf(open.state))].find(([, s]) => s.call.subject === command);
    };
    await until(() => useTranscriptStore.getState().entries[APP]?.phase === 'live' && blocked() !== undefined);
    expect(terminalStateOf(APP)).toBe('stopped');
    const [pressed, unapproved] = blocked()!;
    expect(unapproved.grant).toBe('none');
    expect(gateOf(APP, call, 'none')).toEqual({ state: 'open' });

    void approve(APP, call, pressed);
    void approve(APP, call, pressed);
    await flush();
    expect(sentence).toBe(grant(call));
    expect(fake.invoked('laneA.send'), 'once, the sentence whole').toEqual([{ appSessionId: bareOf(APP), text: sentence }]);
    await fake.reply('laneA.send', { key: { writer: 'maws/test', seq: 1 }, state: 'entered', uuid: after[0]!.uuid });
    await flush();
    expect(useGrantsOut.getState().out.size, 'delivered: out until the record says').toBe(1);
    await settleTask();

    unmount();
    releasePane();
    fake.event('laneA.plane', { appSessionId: APP, watch: 'w1', reset: true }, OTHER_MACHINE);
    plane([snapshot(before)]); // a fresh snapshot over the held rows: the plane rebuilds under a new source
    await until(() => useTranscriptStore.getState().entries[APP]?.phase === 'live');
    expect(useTranscriptStore.getState().attached(APP), 'the grant keeps the transcript attached').toBe(true);
    expect(fake.invoked('laneA.unwatch'), 'and the machine’s watch open').toEqual([]);
    plane(after.map((row) => envelope('row', { row, agentId: null })));
    await until(() => useGrantsOut.getState().out.size === 0);
    expect(useGrantsOut.getState().out.size, 'ended on the record').toBe(0);
    expect(blocked()?.[1].grant, 'the row reads approved').toBe('read');
    expect(useTranscriptStore.getState().attached(APP), 'the last grant ended: let go').toBe(false);
  });
});
