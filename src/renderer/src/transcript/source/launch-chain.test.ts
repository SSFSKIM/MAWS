// RW10 G13: one chain all the way from an engine journal to every reader. Reproduce a
// failing prefix with MAWS_CHAIN_SEED=n; MAWS_CHAIN_RUNS=200 exercises the long gate.
import { isDeepStrictEqual } from 'node:util';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { addressOf, machineOf } from '@shared/machine/address';
import type { SessionEvent } from '@shared/graph/events';
import type { MakeChain } from '../../../../../test/support/launch-chain';
import { numbers } from '../../../../../test/support/launches';
import { createClient, ipc } from '../../ipc/client';
import { eventsOf, openLaunch, partOf, readEarlier, readOn } from '../../lane-b/open-launch';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { createTaskGraphStore } from '../../tools/agents/store';
import { createRelayStore, peerRelayKey } from '../../tools/agents/relay-store';
import { applyTaskEvents, emptyGraph } from '../../tools/agents/model/task-graph';
import { rowsOf, withAllExpanded } from '../model/derive';
import { applyEvents, createState, type TranscriptState } from '../model/reduce';
import { ipcSourceOver } from './ipc';

// The machine is typechecked under node, the window under web. Exercise both processes
// here in one VM so a seed drives a single deterministic queue including the replies.
const { makeChain } = await vi.importActual<{ makeChain: MakeChain }>('../../../../../test/lane-b/launch-chain');
const store = useTranscriptStore.getState;
const drawn = (state: TranscriptState) => rowsOf(withAllExpanded({ ...state, cut: null }));
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const seeds = process.env.MAWS_CHAIN_SEED ? [Number(process.env.MAWS_CHAIN_SEED)] : Array.from({ length: Number(process.env.MAWS_CHAIN_RUNS ?? 20) }, (_, i) => i + Number(process.env.MAWS_CHAIN_START ?? 1));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-12-29T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useSessions.setState({ engine: new Map() });
});

it.each(seeds)('from journal to a window (seed %i)', async (seed) => {
  const remote = seed % 2 === 0;
  const chain = makeChain(remote, seed);
  const { id } = chain;
  vi.stubGlobal('maws', chain.bridge);
  const status = ipc.on('session.status', (value, { machine }) => useSessions.getState().applyStatus(value, machine));
  const graph = createTaskGraphStore();
  const relays = createRelayStore();
  const source = ipcSourceOver(ipc, id);
  const older = source.older!;
  const entry = () => store().entries[id]!;
  const tasks = () => graph.getState().entries.get(id)!;
  let unwatch: (() => void) | undefined;
  const second = createClient(() => chain.bridge);
  const random = numbers(seed);
  const actions = ['live', 'older', 'light', 'picker', 'panel', 'second', 'short', 'packed', 'long', 'overflow', 'same', 'build', 'mawsd', 'older-peer', 'next', 'rewind', 'retract', 'relay', 'slow', 'fail-seam', 'fail-rows', 'failed', 'late', 'repeat'] as const;
  type Action = typeof actions[number];
  const pool: Action[] = [...actions, 'live', 'live', 'older', 'older', 'picker', 'second', 'late', 'failed', 'panel', 'packed', 'short', 'build', 'mawsd', 'next', 'live', 'older'];
  const order: string[] = [];
  const generated = Array.from({ length: pool.length }, () => {
    const step = pool.splice(Math.floor(random() * pool.length), 1)[0]!;
    if (step === 'failed' || step === 'late' || step === 'repeat') return step + ':' + ['open', 'earlier', 'content', 'events', 'opening'][Math.floor(random() * 5)];
    if (step === 'short' || step === 'packed' || step === 'long' || step === 'rewind' || step === 'retract') return step + (random() < 0.5 ? ':channel' : '');
    return step;
  });
  const orders = process.env.MAWS_CHAIN_ORDER?.split(' ') ?? generated;
  const running = new Set<string>();
  const peer = { kind: 'peer', address: 'peer', mode: 'message', name: null } as const;
  const relay = () => relays.getState().peers.get(peerRelayKey(id, peer.address))?.state;
  let serial = 0;
  let fault: Error | null = null;
  const run = (what: string, work: Promise<unknown>, mayFail = false) => {
    const key = what + ++serial;
    running.add(key);
    void work.catch((error) => { if (!mayFail) fault = error; }).finally(() => running.delete(key));
  };
  const fail = (why: string): never => {
    throw new Error(`${why} (seed ${seed}, ${remote ? 'remote' : 'local'}). MAWS_CHAIN_ORDER="${order.join(' ')}"\n${JSON.stringify({ pending: chain.pending, running: [...running], recent: chain.reads.slice(-8), pager: older.state.getState(), phase: entry()?.phase, from: entry()?.state.from, nodes: tasks() && [...tasks().graph.tasks.keys()], relay: relay()?.kind })}`);
  };
  const quiet = async () => {
    for (let i = 0; i < 1600; i++) {
      await pass(chain.pending.length ? 5 : 1_000);
      if (!chain.pending.length && !running.size && !older.state.getState().loadingOlder && entry()?.phase === 'live' && tasks()?.phase === 'live') return;
    }
    fail('a reader did not settle');
  };
  let before = emptyGraph();
  const rows = () => {
    const sides = chain.sides.map((event) => event.kind === 'side.thread.opened' || event.kind === 'side.thread.summarised' ? { ...event, childAppSessionId: addressOf(machineOf(id), event.childAppSessionId) } : event);
    return [...chain.transcript, ...sides, ...chain.events].sort((a, b) => a.at.localeCompare(b.at));
  };
  const check = (final: boolean) => {
    const { state } = entry();
    if (fault) fail(fault.message);
    if (relay()?.kind === 'failed') fail('a successful send was reported as not sent');
    const part = partOf(ipc, id);
    const known = new Set(chain.events.map(({ id }) => id));
    if (part && part.launchId === chain.launch && part.build === chain.build) {
      const holds = (e: SessionEvent) => e.seq! > part.from.seq || (e.seq === part.from.seq && Number(e.id.split(':').at(-1)) >= part.from.idx);
      const actual = part.events.filter(holds).map((e) => e.id);
      const expected = chain.events.filter(holds).map((e) => e.id);
      if (!isDeepStrictEqual(actual, expected)) fail('holder: ' + apart(actual, expected));
    }
    if (entry().phase !== 'live' || chain.pending.length || running.size) {
      if (final) fail('a read is still pending');
      return;
    }
    const held = [...state.seen].filter((eventId) => known.has(eventId));
    const expected = chain.events.filter((e) => !state.from || state.from.launchId !== chain.launch || e.seq! > state.from.seq || (e.seq === state.from.seq && Number(e.id.split(':').at(-1)) >= state.from.idx)).map((e) => e.id);
    const contiguous = new Set(expected);
    const actual = held.filter((key) => contiguous.has(key));
    if (!isDeepStrictEqual(actual, expected)) fail('transcript: ' + apart(actual, expected));
    if (!older.state.getState().more && !state.seen.has(chain.transcript[0]!.id)) fail('said the transcript began without its first message');
    const graphNow = applyTaskEvents(before, chain.events);
    if (tasks().phase === 'live' && !isDeepStrictEqual([...tasks().graph.tasks.keys()], [...graphNow.tasks.keys()])) fail('lost or retained agents: wanted ' + [...graphNow.tasks.keys()].join(','));
    if (!final) return;
    if (state.from || state.cut?.unread.size || state.cut?.heads.size || older.state.getState().more) fail('unfinished history');
    if (!isDeepStrictEqual(tasks().graph, graphNow)) fail('agent graph: ' + apart([...tasks().graph.tasks.values()], [...graphNow.tasks.values()]));
    const wanted = drawn(applyEvents(createState(null, null), rows()));
    const got = drawn(state);
    // A row can fold out of sight and still be a target in the rewind picker.
    if (chain.transcript.some((e) => !state.seen.has(e.id)) || chain.sides.some((e) => !state.seen.has(e.id))) fail('missing transcript or side-thread history');
    if (!isDeepStrictEqual(got, wanted)) fail('whole fold: ' + apart(got, wanted));
  };
  let long = seed % 4 < 2;
  let sends = 0;
  const open = () => run('panel', openLaunch(ipc, id, () => {}));
  const page = () => run('page', readEarlier(ipc, id), true);
  const action = async (step: Action, detail?: string) => {
    switch (step) {
      case 'live': chain.write('batch'); break;
      case 'older': store().loadOlder(id); break;
      case 'light': {
        const cut = entry().state.cut;
        if (cut) run('whole', older.whole!([...cut.heads, ...cut.unread]));
        else open();
        break;
      }
      case 'picker':
        if (partOf(ipc, id)) run('picker', readOn(ipc, id, () => false), true);
        else open();
        break;
      case 'panel': page(); break;
      case 'second':
        run('second', openLaunch(second, id, (opened) => {
          const from = opened.part?.from;
          const shown = eventsOf(opened).filter((event) => !from || event.seq! > from.seq || (event.seq === from.seq && Number(event.id.split(':').at(-1)) >= from.idx)).map((event) => event.id);
          const wanted = chain.events.filter((event) => !from || event.seq! > from.seq || (event.seq === from.seq && Number(event.id.split(':').at(-1)) >= from.idx)).map((event) => event.id);
          if (!isDeepStrictEqual(shown, wanted)) fault = new Error('second window: ' + apart(shown, wanted));
        }));
        break;
      case 'short':
      case 'long':
      case 'packed':
        chain.cut();
        chain.write(step === 'short' ? 'batch' : step);
        chain.back(detail === 'channel');
        break;
      case 'overflow':
        chain.cut();
        chain.back(false);
        chain.write('big');
        open();
        break;
      case 'same': case 'mawsd': await chain.restart(step); break;
      case 'build': await chain.restart('changed'); break;
      case 'older-peer': await chain.restart('older'); break;
      case 'next': {
        const prior = chain.events;
        long = !long;
        await chain.restart('next', long);
        before = applyTaskEvents(before, prior);
        break;
      }
      case 'rewind':
      case 'retract':
        if (detail === 'channel') {
          chain.cut();
          chain.write('packed');
          chain.write(step);
          chain.back(true);
        } else chain.write(step);
        break;
      case 'relay':
        await relays.getState().send(id, peer, 'hello-' + ++sends, true);
        chain.cut();
        chain.write('send');
        chain.write('long');
        chain.back(true);
        chain.write('complete');
        break;
      case 'slow': case 'fail-seam': case 'fail-rows':
        chain.seam(step === 'slow' ? 10 : 0, step === 'fail-seam');
        if (step === 'fail-rows') chain.fault('session.appEvents', 'fail');
        await chain.restart('changed');
        store().loadOlder(id);
        break;
      case 'failed': case 'late': case 'repeat': {
        const name = 'session.' + detail;
        chain.fault(name, step === 'failed' ? 'fail' : step);
        if (name === 'session.open') open();
        else if (name === 'session.earlier') page();
        else if (name === 'session.events') store().loadOlder(id);
        else await chain.restart('changed');
        break;
      }
    }
  };
  try {
    await chain.start(long);
    await pass(10);
    unwatch = graph.getState().watch(id);
    run('attach', store().attach(id, source));
    await quiet();
    if (Boolean(partOf(ipc, id)) !== long) fail('the opening was not of the generated size');
    check(false);
    for (const instruction of orders) {
      const [step, detail] = instruction.split(':');
      order.push(instruction);
      await action(step as Action, detail);
      await pass(5);
      if (step !== 'late') {
        chain.release();
        await quiet();
      }
      check(false);
      if (step === 'relay' && relay()?.kind !== 'sent') fail('a relay did not reach its successful result');
    }
    chain.release();
    await quiet();
    for (let i = 0; i < 30 && older.state.getState().more; i += 1) {
      store().loadOlder(id);
      await quiet();
    }
    const heads = entry().state.cut?.heads;
    if (heads?.size) run('heads', older.whole!([...heads]));
    await quiet();
    check(true);
  } finally {
    unwatch?.();
    status();
    store().detach(id);
    store().drop(id);
    await chain.close();
  }
}, 45_000);

function apart(is: unknown[], want: unknown[]) {
  const i = is.findIndex((one, n) => !isDeepStrictEqual(one, want[n]));
  const n = i < 0 ? is.length : i;
  const show = (value: unknown) => JSON.stringify(value, (_key, field) => typeof field === 'string' && field.length > 80 ? field.slice(0, 20) + '(' + field.length + ')' : field)?.slice(0, 440);
  return `${is.length} of ${want.length} at ${n}: ${show(is[n])} wanted ${show(want[n])}`;
}
