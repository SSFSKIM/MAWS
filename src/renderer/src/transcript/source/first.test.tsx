// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): a launch longer than one answer, through
// the page's own source and store, against a host that has all of it: opened from a place on, read back a page at a time,
// gone to an early message, and rewound to before what is held.
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import { spelled } from '@shared/graph/light-event';
import type { MawsBridge } from '@shared/ipc/schema';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { sessionEventsOver } from '../../../../../test/support/fake-client';
import { LAUNCH_READS, launchAnswer, rowsUnder } from '../../../../../test/support/launch-window';
import { launchOf } from '../../../../../test/support/launches';
import { useTranscriptStore } from '../../stores/transcript';
import { rowsOf, withAllExpanded } from '../model/derive';
import { applyEvents, createState, type TranscriptState } from '../model/reduce';
import { ipcSourceOver } from './ipc';
import type { TranscriptListHandle } from '../view/Transcript';
import { useSourcePages } from '../view/source-pages';

const APP = at('first-1' as AppSessionId);
const KEY = APP as string;
const NONE: never[] = [];
const store = useTranscriptStore.getState;
const stateOf = () => store().entries[KEY]!.state;
const drawn = (state: TranscriptState) => rowsOf(withAllExpanded({ ...state, cut: null }));

function host(events: SessionEvent[]) {
  const rows = rowsUnder('first-1', 'launch', events);
  const listeners = new Map<string, Set<(payload: unknown, from: unknown) => void>>();
  const asked: string[] = [];
  const emit = (name: string, payload: unknown) => [...(listeners.get(name) ?? [])].forEach((listener) => listener(payload, { machine: TEST_MACHINE }));
  const answer = (name: string, input: unknown): unknown => {
    asked.push(name);
    if (LAUNCH_READS.has(name)) return { ok: true, value: launchAnswer(name, input, { launchId: 'launch', rows }, 'build') };
    if (name === 'session.open') {
      const { opening } = launchAnswer('session.opening', input, { launchId: 'launch', rows }, 'build') as { opening: never };
      emit('session.opened', { appSessionId: APP, opening: spelled(opening), rows: [] });
      return { ok: true, value: { opened: true } };
    }
    if (name === 'session.appEvents') return { ok: true, value: { events: [] } };
    return { ok: false, error: { code: 'unknown_command', message: name } };
  };
  const client = {
    localMachine: TEST_MACHINE,
    invoke: async (name: string, input: unknown) => (await new Promise((resolve) => setTimeout(resolve)), answer(name, input)),
    on: (name: string, listener: (payload: unknown, from: unknown) => void) => {
      listeners.set(name, (listeners.get(name) ?? new Set()).add(listener));
      return () => void listeners.get(name)!.delete(listener);
    },
    onSessionEvents: (interest: never, listener: never) => sessionEventsOver(client.on as never)(interest, listener),
    pathForFile: () => '',
  } as unknown as MawsBridge;
  return {
    client, asked, all: () => rows.flat(),
    live: (...more: SessionEvent[]) => {
      rows.push(more);
      emit('session.eventBatch', { appSessionId: APP, events: more });
    },
  };
}
const whole = (events: SessionEvent[]) => drawn(applyEvents(createState(null, null), events));

afterEach(() => {
  store().detach(KEY);
  store().drop(KEY);
});

async function opened(seed: number) {
  const machine = host(launchOf(seed, { acts: 700, huge: 9000 }));
  const source = ipcSourceOver(machine.client, APP);
  await store().attach(KEY, source);
  expect(store().entries[KEY]).toMatchObject({ phase: 'live', error: null });
  return { machine, source };
}
/** Reads what is older and what is light until nothing is. */
async function readBack(older: NonNullable<ReturnType<typeof ipcSourceOver>['older']>) {
  for (const until = Date.now() + 20_000; older.state.getState().more && Date.now() < until; ) {
    await new Promise((resolve) => setTimeout(resolve, 2)); // another read can wait behind one that is over
    store().loadOlder(KEY);
    await vi.waitFor(() => expect(older.state.getState()).toMatchObject({ loadingOlder: false, olderFailed: null }), { interval: 1 });
    await vi.waitFor(() => expect(store().entries[KEY]!.phase).toBe('live'), { interval: 1 });
  }
  expect(older.state.getState().more).toBe(false);
  const heads = stateOf().cut?.heads ?? new Set();
  if (heads.size > 0) expect(await older.whole!([...heads])).toBe('whole');
}

it.each([3, 5, 8])('opens at its end, draws no witness, and is the whole launch once it is read back (seed %i)', async (seed) => {
  const { machine, source } = await opened(seed);
  const { from } = stateOf();
  expect(from).toBeDefined();
  const rows = new Set(whole(machine.all()).map(({ id }) => id));
  for (const row of drawn(stateOf())) if (row.kind !== 'time' && row.kind !== 'divider' && row.kind !== 'group') expect(rows.has(row.id) || row.turnId === null, row.id).toBe(true);
  await readBack(source.older!);
  expect(stateOf().from).toBeUndefined();
  expect(machine.asked).not.toContain('session.events');
  expect(drawn(stateOf())).toEqual(whole(machine.all()));
}, 60_000);

it('goes to an early message by reading back to it', async () => {
  const { machine } = await opened(5);
  const early = machine.all().find((event): event is Extract<SessionEvent, { kind: 'user.message' }> => event.kind === 'user.message' && !event.isSynthetic && event.messageUuid !== null)!;
  expect(await store().reachMessage(KEY, { messageUuid: early.messageUuid! })).toBe('landed');
  expect(store().entries[KEY]!.jump).not.toBeNull();
}, 60_000);

const rewoundTo = (machine: ReturnType<typeof host>, seq: number, share: number): SessionEvent => {
  const prompts = machine.all().filter((event): event is Extract<SessionEvent, { kind: 'user.message' }> => event.kind === 'user.message' && !event.isSynthetic && event.origin === 'human' && event.seq! < seq);
  const last = machine.all().at(-1)!;
  return { id: `first-1:launch:${last.seq! + 1}:0`, sessionId: last.sessionId, at: last.at, seq: last.seq! + 1, agentId: null, parentToolUseId: null, kind: 'boundary.rewind', targetMessageUuid: prompts[Math.floor(prompts.length * share)]!.messageUuid as MessageUuid, precedingAssistantUuid: null, prefillText: null } as SessionEvent;
};

it('shows what a rewind to before it leaves', async () => {
  const { machine, source } = await opened(11);
  machine.live(rewoundTo(machine, stateOf().from!.seq, 1 / 3));
  await vi.waitFor(() => expect(stateOf().hidden).not.toBeNull());
  await readBack(source.older!);
  expect(drawn(stateOf())).toEqual(whole(machine.all()));
}, 60_000);

it.each([3, 5, 8, 11, 12])('a pane left empty by a rewind asks for what is left by itself (seed %i)', async (seed) => {
  const { machine, source } = await opened(seed);
  const element = document.createElement('div'); // as tall as what is drawn is none: every page is asked for
  const list = { current: { scrollElement: element } as unknown as TranscriptListHandle };
  const pane = renderHook(() => useSourcePages(source, KEY, list, useTranscriptStore((s) => s.entries[KEY]?.rows ?? NONE), false));
  await act(async () => machine.live(rewoundTo(machine, stateOf().from?.seq ?? Infinity, 1 / 6)));
  await vi.waitFor(() => expect(pane.result.current.state, JSON.stringify(source.older!.state.getState())).toMatchObject({ more: false, loadingOlder: false }), { timeout: 10_000 });
}, 60_000);
