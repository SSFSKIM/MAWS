// The tab's hold on a remote lane B session's transcript (P5 O15 M2b, Decision Log 39; ./transcript-hold.ts): over the
// real stores and a session source on a fake X2 client, the pane's own attach and detach played as its mount and its
// unmount while its tab stays (the floating card taking the session; before the UX wave's U9 M3, the offline placeholder,
// which no longer replaces a pane that has something to keep). The UX wave, U9 (M5, the ticket on history read after a link's return): a history read of the
// machine's session waits, from the roster's `up`, for main's settled word of that generation or SETTLE_BACKSTOP_MS,
// whichever is first (remote-session.test.ts's); a held key not whole at the return is decided there.
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import type { CommandName, CommandResult, EventName, EventPayload, EventSource, MawsBridge } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { sessionEventsOver } from '../../../../test/support/fake-client'; // perf-under-load M3
import { useMachines } from '../stores/machines';
import { useTranscriptStore } from '../stores/transcript';
import { builder } from '../transcript/model/test-events';
import { ipcSourceOver, UNATTACHED_SOURCE_MS } from '../transcript/source/ipc';
import { applyRemoteSession, applyRemoteSettled, resetRemoteLaneBStore } from './remote-session';
import { remoteSessionState } from './test-support/remote-session';
import type { RemoteAnswer, RemoteSession } from '@shared/ipc/schema/remote';
import { useRemoteTranscriptHold } from './transcript-hold';

// A fake X2 client: every `session.events` waits for the test to answer it; `session.appEvents` answers none at once.
function fakeClient() {
  const listeners = new Map<string, Set<(payload: unknown, from: EventSource) => void>>();
  const calls: { name: string; input: unknown; answer: (result: CommandResult<CommandName>) => void }[] = [];
  const client: MawsBridge = {
    localMachine: TEST_MACHINE,
    invoke: ((name: CommandName, input: unknown) =>
      name === 'session.appEvents' ? Promise.resolve({ ok: true, value: { events: [] } }) : new Promise((resolve) => calls.push({ name, input, answer: resolve as never }))) as MawsBridge['invoke'],
    on: ((name: EventName, listener: (payload: unknown, from: EventSource) => void) => {
      const set = listeners.get(name) ?? new Set();
      set.add(listener);
      listeners.set(name, set);
      return () => set.delete(listener);
    }) as MawsBridge['on'],
    onSessionEvents: (interest, listener) => sessionEventsOver(client.on as never)(interest, listener), // perf-under-load M3
    pathForFile: () => '',
  };
  const emit = <N extends EventName>(name: N, payload: EventPayload<N>, machine: MachineRef = TEST_MACHINE) => {
    for (const listener of [...(listeners.get(name) ?? [])]) listener(payload, { machine });
  };
  const subscriptions = () => listeners.get('session.eventBatch')?.size ?? 0;
  return { client, calls, emit, subscriptions };
}

const REMOTE = addressOf(OTHER_MACHINE, 'app-t' as AppSessionId);
const SINCE = '2026-11-10T08:00:00.000Z';
// the roster restamps `since` at each change of state, as main's does: an `up` is now
const machineState = (state: MachineState['state'], generation: number): MachineState => ({ ref: OTHER_MACHINE, name: 'mini', local: false, state, since: new Date().toISOString(), generation, ...(state === 'up' && { carrier: 'relay' as const }) });
const here: MachineState = { ref: TEST_MACHINE, name: 'this Mac', local: true, state: 'up', since: SINCE, generation: 0 };

let f: ReturnType<typeof fakeClient>;
let generation = 1;
// The roster as `connectShell` applies it (the store), and as the session source hears it (the event).
const roster = (state: MachineState['state']) => {
  if (state === 'up') generation += 1;
  linkState = state === 'up' ? 'up' : 'down';
  const machines = [here, machineState(state, generation)];
  useMachines.getState().applyRoster(machines);
  f.emit('machines.changed', { machines });
};
// main's word on the stream, as `connectShell` applies it (the store) and as the session source hears it (the event):
// with `mode`, the stream's next answer (a `subbed`, or an end leaving it idle or ended); without, the latest said again
let answer: RemoteAnswer | null = null;
let linkState: 'up' | 'down' = 'up'; // the link main names, as the roster last moved it
const stream = (state: RemoteSession['stream'], mode?: RemoteAnswer['mode']) => {
  if (mode !== undefined) answer = { n: (answer?.n ?? 0) + 1, mode };
  const said = remoteSessionState(REMOTE, { stream: state, answer, link: { state: linkState, carrier: linkState === 'up' ? 'relay' : null, refusal: null, member: 'member-1', rights: [] } });
  applyRemoteSession(said);
  f.emit('remote.session', said, OTHER_MACHINE);
};
// the link lost past its grace, in main's order: the session's word (the link `down`), then the roster
const lose = () => {
  linkState = 'down';
  stream('paused');
  roster('down');
};
// main's settled word for the roster's current generation (the UX wave, U9, M5), as `connectShell` applies it
const settledWord = () => applyRemoteSettled({ machine: OTHER_MACHINE, generation });
const reads = () => f.calls.filter((call) => call.name === 'session.events');
const entry = () => useTranscriptStore.getState().entries[REMOTE];
const attached = () => useTranscriptStore.getState().attached(REMOTE);
const history = (() => {
  const b = builder();
  b.turn('u1');
  b.text('m1', 0, 'Answer 1');
  b.end(['u1']);
  return b.events.map((event, i): SessionEvent => ({ ...event, seq: 1 + i, id: `app-t:L1:${1 + i}:0` as EventId }));
})();
const answered = (index: number) => reads()[index]!.answer({ ok: true, value: { events: history, lastSeq: history.length, complete: true } } as never);
const refused = (index: number) => reads()[index]!.answer({ ok: false, error: { code: 'offline', message: 'session.events: the channel to machine mini it was made on ended' } } as never);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// The pane: its transcript attaches the session's source while mounted.
function pane() {
  const source = ipcSourceOver(f.client, REMOTE);
  const hydrated = useTranscriptStore.getState().attach(REMOTE, source);
  return { hydrated, unmount: () => useTranscriptStore.getState().detach(REMOTE) };
}
// The tab: the hook mounted for the tab's life.
const tab = () => renderHook(() => useRemoteTranscriptHold(REMOTE));

beforeEach(() => {
  f = fakeClient();
  resetRemoteLaneBStore();
  answer = null;
  linkState = 'up';
  stream('live', 'snapshot'); // main streams the session: it is lane B on another machine
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
});
afterEach(() => {
  for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
  resetRemoteLaneBStore();
});

// Hydrated with the link up, the tab mounted; then the machine goes offline and the pane unmounts while the tab stays.
async function heldThroughALoss() {
  roster('up');
  settledWord();
  const first = pane();
  const hold = tab();
  answered(0);
  await first.hydrated;
  lose();
  first.unmount();
  return hold;
}

describe('the hold', () => {
  // M5's review, finding 1: main says the roster's `down` before the session's (machines/index.ts, manager.ts), and the
  // store publishes `hydrating` before it counts the pane's attachment, so a hold mounted first has acquired at neither
  // word of the loss; the pane stays mounted through the outage, and nothing subscribes or remounts at the return
  it('in main’s order, the roster’s down before the session’s: a hold not yet acquired at the loss heals a hydration that failed in the outage at the next generation’s word', async () => {
    roster('up');
    settledWord();
    const hold = tab();
    const first = pane();
    try {
      roster('down'); // main's order: the roster first
      stream('paused'); // then the session's word, the link down
      refused(0);
      await first.hydrated;
      expect(entry().phase).toBe('failed');
      roster('up');
      await settle();
      expect(reads(), 'decided at the settled word').toHaveLength(1);
      settledWord();
      await vi.waitFor(() => expect(reads()).toHaveLength(2));
      answered(1);
      await vi.waitFor(() => expect(entry().phase).toBe('live'));
    } finally {
      // unmounted on a failure too: a hold left mounted hears the next test's words with this test's source
      first.unmount();
      hold.unmount();
    }
  });

  it('keeps the key the pane attached across offline: at up the pane joins it, and nothing is read again', async () => {
    const hold = await heldThroughALoss();
    expect(attached(), 'held while the pane is unmounted').toBe(true);
    roster('up');
    const again = pane();
    stream('live', 'replay');
    await again.hydrated;
    await settle();
    expect(reads(), 'one read in all: the first hydration').toHaveLength(1);
    expect(entry().phase).toBe('live');
    expect(entry().state.seen.size).toBe(history.length);
    again.unmount();
    hold.unmount();
  });

  it('closing the tab releases it, with its pane unmounted or mounted', async () => {
    const offline = await heldThroughALoss();
    offline.unmount();
    expect(attached()).toBe(false);
    roster('up');
    settledWord();
    const shown = pane();
    const hold = tab();
    expect(reads()).toHaveLength(2); // the next mount hydrates, the machine settled
    shown.unmount();
    hold.unmount();
    expect(attached()).toBe(false);
  });

  // perf-under-load M4, round 2 (board 951): a tab mounted while its machine is away, past the source cache's grace for a
  // source obtained and never attached, then the pane's at the return: the tab holds the pane's attachment and brings no
  // source of its own, so the key has one subscription and the pane's source is the one whose pages are read.
  it('a tab mounted offline past the cache’s grace holds the pane’s own source at the return', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    lose();
    let hold: ReturnType<typeof tab> | null = tab();
    let shown: ReturnType<typeof pane> | null = null;
    try {
      vi.advanceTimersByTime(UNATTACHED_SOURCE_MS + 1);
      useTranscriptStore.getState().setLive('another-session', true); // the store's other writes go on meanwhile
      useTranscriptStore.getState().setLive('another-session', null);
      roster('up');
      settledWord();
      const paneSource = ipcSourceOver(f.client, REMOTE);
      shown = pane();
      reads()[0]!.answer({ ok: true, value: { events: history, lastSeq: history.length, complete: true, earlier: history[0]!.id } } as never);
      await shown.hydrated;
      await settle();
      expect(entry().phase).toBe('live');
      expect(f.subscriptions(), 'one subscription').toBe(1);
      expect(reads(), 'one read').toHaveLength(1);
      expect(paneSource.older!.state.getState().more, 'the pane’s source has the older pages').toBe(true);
      paneSource.older!.loadOlder();
      expect(reads()).toHaveLength(2);
      expect(reads()[1]!.input).toMatchObject({ before: history[0]!.id });
      shown.unmount();
      shown = null;
      expect(attached(), 'held while the pane is unmounted').toBe(true);
      hold.unmount();
      hold = null;
      expect(attached()).toBe(false);
    } finally {
      shown?.unmount();
      hold?.unmount();
      vi.useRealTimers();
    }
  });
});

// The coordinator's B: today's remount gives a pane that is not whole at the return a free retry; the hold keeps it, at
// the stream's return (`remote.session` past `paused`), never before that stream's `subbed`.
describe('a held key not whole at the return', () => {
  it('whose hydration was still out at the loss waits for it, and reads again only if it failed', async () => {
    for (const outcome of ['failed', 'answered'] as const) {
      f = fakeClient();
      useTranscriptStore.getState().drop(REMOTE);
      roster('up');
      settledWord();
      const first = pane();
      const hold = tab();
      lose();
      first.unmount();
      roster('up');
      settledWord();
      await settle();
      expect(reads(), outcome).toHaveLength(1);
      if (outcome === 'failed') refused(0);
      else answered(0);
      await settle();
      expect(reads(), outcome).toHaveLength(outcome === 'failed' ? 2 : 1);
      hold.unmount();
    }
  });

  it('a whole key reads nothing at the stream’s return', async () => {
    const hold = await heldThroughALoss();
    roster('up');
    stream('live', 'replay');
    settledWord();
    await settle();
    expect(reads()).toHaveLength(1);
    hold.unmount();
  });
});

// The UX wave, U9 (M5, the first case of the ticket on history read after a link's return): a pane's first read with
// nothing held is made once the machine settled, not beside the live sessions' resumes (the source's wait, ipc.ts)
describe('a first read with nothing held', () => {
  it('waits from the roster’s up for the settled word of its generation, and a pane mounted after it reads at once', async () => {
    roster('up');
    const first = pane();
    await settle();
    expect(reads(), 'up is not settled').toHaveLength(0);
    settledWord();
    await settle();
    expect(reads()).toHaveLength(1);
    answered(0);
    await first.hydrated;
    first.unmount();
    useTranscriptStore.getState().drop(REMOTE);
    const later = pane();
    expect(reads(), 'mounted after the word: at once').toHaveLength(2);
    later.unmount();
  });
});
