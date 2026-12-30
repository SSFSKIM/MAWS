// Real engine IPC and its SessionStream, adopted from the journal even on the first start.
// Only the external process, the file-service inputs, service records and the wires are scripted.
// The journal's normalised events are the oracle: never obtain expected rows from an opening.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import { SessionStreams, type StreamHandle, type StreamPosition } from '@shared/host/stream-catchup';
import { endableClientRef } from '@shared/ipc/client';
import type { CommandInput, CommandName, CommandResult, PreloadBridge } from '@shared/ipc/schema';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { autoResponder, scriptedTransport } from '../../src/engine-host/conformance/scripted-transport';
import { handshakeResponder, launchSpec } from '../../src/engine-host/conformance/session-harness';
import { TESTED_ENGINE_VERSION } from '../../src/engine-host/engine-compat';
import { SEAM_READING } from '../../src/engine-host/fs/follow';
import { SESSION_HOST_PROTOCOL } from '../../src/engine-host/holder/protocol';
import { launchRows } from '../../src/engine-host/holder/restore';
import { registerEngineIpc, type EngineIpc } from '../../src/engine-host/ipc';
import { JournalWriter } from '../../src/engine-host/journal';
import { buildLaunch, RELAY_URL, spawnMeta } from '../../src/engine-host/launch';
import { journalDir } from '../../src/engine-host/launcher';
import { Normalizer } from '../../src/engine-host/normalizer';
import { MemorySessionStateStore } from '../../src/engine-host/store/memory-session-state-store';
import { createRemoteLaneB, type RemoteLaneB } from '../../src/main/lane-b/remote';
import { withOlderRows } from '../../src/main/sessions/older-rows';
import { createMirrorSpineView, type MirrorHosts, type SpineMirror } from '../../src/main/sessions/spine-mirror';
import { FrontStreams, type Follower } from '../../src/mawsd/front-streams';
import { record } from '../support/builders';
import type { Fault, Input, LaunchChain, MakeChain } from '../support/launch-chain';
import { TEST_MACHINE } from '../support/machine';
import { SubTable } from '../../src/main/machines/remote/subs';
import { timingOf } from '../../src/main/machines/remote/timing';
import { FakeLink, MINI } from './fake-link';

type Listener = (payload: never, machine: MachineRef) => void;
type Result = CommandResult<CommandName>;
const empty = () => {};
const no = (message: string): Result => ({ ok: false, error: { code: 'timeout', message } });
const yes = (value: unknown) => ({ ok: true, value }) as Result;
const start = '2026-01-01T00:00:00.000Z';
const base = { seq: null, sessionId: '33333333-3333-4333-8333-333333333333', agentId: null, parentToolUseId: null };
const at = (n: number) => new Date(Date.parse(start) + n * 1000).toISOString();

export const makeChain: MakeChain = (remote, seed) => {
  const app = ('chain-' + seed) as AppSessionId;
  const machine = remote ? MINI : TEST_MACHINE;
  const id = addressOf(machine, app);
  const userData = mkdtempSync(join(tmpdir(), 'launch-chain-'));
  const dir = journalDir(userData, app);
  const spec = launchSpec({ appSessionId: app, cwd: userData });
  const store = new MemorySessionStateStore();
  const listeners = new Map<string, Set<Listener>>();
  const on = (name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    listeners.set(name, set);
    set.add(listener);
    return () => void set.delete(listener);
  };
  const reads: string[] = [];
  let journalReads = 0;
  const pending = new Map<object, string>();
  const later: (() => void)[] = [];
  const faults = new Map<string, Fault>();
  let slow = 0;
  let failSeam = false;
  const io = new Set<Promise<unknown>>();
  let firsts = true;
  let listening = false;
  let build = 1;
  let launch = 1;
  let n = 0;
  let sent = 0;
  let engine: EngineIpc;
  let handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  let events: SessionEvent[] = [];
  let front: FrontStreams;
  let follower: Follower;
  let stream!: () => void;
  let mirror: SpineMirror | undefined;
  let main: RemoteLaneB | undefined;
  const launchId = () => 'L' + launch;
  const buildId = () => 'B' + build;
  const transcript = [0, 1].map((i) => ({ ...base, id: 'disk:' + i, kind: 'user.message', messageUuid: 'old-' + i, content: 'before ' + i, at: at(i * 50), isReplay: false, isSynthetic: false, origin: 'human', bash: null }) as unknown as SessionEvent);
  const side = (i: number) => {
    const childAppSessionId = 'child-' + i;
    const pair = { ...base, childAppSessionId };
    return [
      { ...pair, at: at(i + 1), id: app + ':open:' + i, kind: 'side.thread.opened', openedBy: 'btw', anchor: null, childEngineSessionId: null },
      { ...pair, at: at(i + 20), id: app + ':sum:' + i, kind: 'side.thread.summarised', text: i + 'z'.repeat(6200), isError: false, turns: 1 },
    ] as unknown as SessionEvent[];
  };
  const sides = Array.from({ length: 12 }, (_, i) => side(i)).flat();
  const emit = (name: string, payload: unknown) => {
    for (const listener of [...(listeners.get(name) ?? [])]) listener(payload as never, machine);
  };

  // The clock, the journal and the stream all belong to the real host. Feed its journal inlet
  // directly so an entire burst can land while a reply is still on the wire.
  const session = () => engine.table.get(app)!;
  const write = (input: Input) => {
    // Another thread becomes known while a link is down. A replacement must not
    // reuse the last opening's complete list as proof that it has no more rows.
    if (input === 'long' && remote) {
      const at = new Date(Date.now() - 1).toISOString();
      sides.push(...side(sides.length / 2).map((row) => ({ ...row, at })));
    }
    const row = (direction: 'meta' | 'in' | 'out', frame: object) => session()['record'](direction, frame);
    const incoming = (frame: object) => row('in', { session_id: spec.sessionId, uuid: 'in-' + ++n, ...frame });
    const assistant = (block: object) => incoming({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg-' + n, model: 'm', role: 'assistant', content: [block] } });
    const lifecycle = (command_uuid: string, state: string) => incoming({ type: 'command_lifecycle', command_uuid, state });
    if (input === 'rewind') {
      const request_id = 'rewind-' + ++n;
      const target = 'prompt-' + launch;
      row('out', { type: 'control_request', request_id, request: { subtype: 'rewind_conversation', target_message_uuid: target } });
      incoming({ type: 'control_response', response: { subtype: 'success', request_id, response: { rewound: true, targetMessageUuid: target, prefillText: null, precedingAssistantUuid: null } } });
    } else if (input === 'retract') {
      const reply = events.findLast((e) => e.kind === 'assistant.block.complete');
      incoming({ type: 'system', subtype: 'model_refusal_fallback', original_model: 'a', fallback_model: 'b', retracted_message_uuids: reply ? [reply.messageUuid] : [], content: 'refused' });
    } else if (input === 'exit') row('meta', { event: 'exit', code: 0, reason: 'stop' });
    else if (input === 'send') {
      lifecycle('relay-' + sent, 'started');
      const call = 'send-' + sent;
      assistant({ type: 'tool_use', name: 'SendMessage', id: call, input: { to: 'peer', message: 'hello-' + sent } });
      incoming({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: 'sent' }] } });
    } else if (input === 'complete') lifecycle('relay-' + sent, 'completed');
    else if (input === 'batch') {
      const uuid = 'live-' + ++n;
      row('out', { type: 'user', uuid, message: { role: 'user', content: uuid }, parent_tool_use_id: null, origin: { kind: 'human' } });
      lifecycle(uuid, 'started');
      assistant({ type: 'text', text: 'reply ' + uuid });
    } else if (input === 'big') row('meta', { event: 'notice', text: 'a'.repeat(2_110_000), level: 'info' });
    else for (let i = 0; i < (input === 'long' ? 241 : 23); i++) row('meta', { event: 'notice', text: 'row-' + ++n, key: 'k'.repeat(1600), level: 'info' });
    session()['emit']('status', session().status()); // flush, including a batch still inside its 16 ms
  };
  const boot = async (newLaunch: boolean, long: boolean) => {
    const holderId = launchId();
    const env = { PATH: '/usr/bin', HOME: userData, CLAUDE_CONFIG_DIR: userData };
    const binary = '/fixture/holder';
    if (newLaunch) {
      const plan = buildLaunch(spec, env, { relayUrl: RELAY_URL, bin: '/fixture/engine', engineVersion: TESTED_ENGINE_VERSION, spawnerPid: 4100, holder: { gateSocket: '/fixture/gate' } });
      const writer = new JournalWriter(dir, holderId, { maxBytes: 128 * 1024 * 1024 });
      writer.row('meta', spawnMeta({ ...plan, launchId: holderId }, { appVersion: 'test', holder: { pid: 4100, holderId, binary } }));
      writer.row('out', { type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: {} } });
      writer.row('in', { type: 'control_response', response: { subtype: 'success', request_id: 'init', response: { commands: [], models: [], account: {}, current_permission_mode: 'default' } } });
      writer.row('in', { type: 'user', uuid: 'prompt-' + launch, session_id: spec.sessionId, message: { role: 'user', content: 'first ' + launch }, parent_tool_use_id: null, isReplay: true });
      writer.row('in', { type: 'system', subtype: 'task_started', task_id: 'agent-' + holderId + '-' + buildId(), tool_use_id: 'tool-' + launch, task_type: 'local_agent', description: 'working', is_backgrounded: true });
      if (long) for (let i = 0; i < 163; i++) writer.row('meta', { event: 'notice', key: 'k'.repeat(1600), text: 'old-' + i, level: 'info' });
      writer.row('meta', { event: 'notice', key: 'light', text: 'content-' + buildId() + 'x'.repeat(140_000), level: 'info' });
      await writer.close();
    } else {
      // Simulate a different normalisation of the *same places*, not just a different build label.
      const path = join(dir, holderId + '.jsonl');
      const rows = readFileSync(path, 'utf8');
      writeFileSync(path, rows.replace(/agent-L(\d+)-B\d+/g, 'agent-L$1-' + buildId()).replace(/content-B\d+/g, 'content-' + buildId()));
    }
    handlers = new Map();
    const here = transcript.slice();
    const cursor = ('seam:' + holderId) as EventId;
    engine = registerEngineIpc((name, handle) => void handlers.set(name, handle as (input: unknown) => Promise<unknown>), (name, payload) => {
      if (listening) {
        if (remote) plane.liveEvent(name, payload);
        else front.liveEvent(name, payload);
      }
      return true;
    }, {
      userData, buildId: buildId(), replayEnabled: false, store, log: empty, captureEnv: async () => env, ringSize: 32,
      holder: {
        gateSocket: '/fixture/gate', start: async () => { throw new Error('unexpected spawn'); }, release: async () => {},
        adopt: async () => {
          const transport = scriptedTransport({ holder: { pid: 4100, holderId, fence: 2 }, pid: 4101, onWrite: autoResponder(handshakeResponder()) });
          transport.pushProblem({ kind: 'host_caught_up', message: 'caught up', length: 0, typeGuess: null });
          return { transport, fence: 2 };
        },
      },
      diskTranscript: () => 'file', diskMessageBefore: (_id, before) => before === cursor,
      diskSeam: async () => {
        reads.push('seam');
        if (failSeam) { failSeam = false; throw new Error('not bound'); }
        if (slow > 0) { slow -= 1; return SEAM_READING; }
        return cursor;
      },
      diskEvents: async (_id, request) => {
        if (request.before !== cursor) throw new Error('unknown history cursor');
        return { events: here, complete: true };
      },
    });
    await engine.adopt({ protocol: SESSION_HOST_PROTOCOL, holderId, pid: 4100, procStart: 'then', startedAt: start, socket: '/fixture/holder.sock', binary, appSessionId: app, engineSessionId: spec.sessionId, state: 'running', child: { pid: 4101, procStart: 'then' }, fence: 1, exit: null });
    const normalizer = new Normalizer({ appSessionId: app, launchId: holderId, sessionId: spec.sessionId });
    events = [...launchRows(dir, holderId)].flatMap((row) => normalizer.push(row));
    session().on('events', (batch) => events.push(...batch));
  };

  const post = async (name: string, ask: () => Promise<Result>): Promise<Result> => {
    const key = { name };
    pending.set(key, name);
    reads.push(name);
    const fault = faults.get(name);
    faults.delete(name);
    try {
      if (fault === 'fail') return no(name);
      // Reserve the barrier before disk I/O yields: release can precede the answer.
      const barrier = fault === 'late' ? new Promise<void>((resolve) => later.push(resolve)) : null;
      const answer = await ask();
      if (barrier !== null) await barrier;
      return fault === 'repeat' ? await ask() : answer;
    } catch (error) {
      return no(String(error));
    } finally {
      pending.delete(key);
    }
  };
  const host = (name: string, input: unknown) => post(name, async () => {
    if (name === 'session.appEvents') return yes({ events: [...sides] });
    if (name === 'fs.subagents') return yes({ agents: [] });
    if (name === 'fs.workflows') return yes({ runs: [] });
    const handle = handlers.get(name);
    if (!handle) throw new Error('unexpected command ' + name);
    if (name === 'session.events' && !(input as { before?: string }).before) journalReads += 1;
    const reading = handle(input);
    io.add(reading);
    try { return yes(await reading); }
    finally { io.delete(reading); }
  });
  const options = { read: host, log: empty, opens: () => true, firsts: () => firsts };

  // A fresh services connection asks via the mirror's actual session.follow command.
  const local = () => {
    const snapshot: Record<string, unknown> = {
      'session.list': { sessions: [record(app)], revision: 1 }, 'session.projects.list': { projects: [], rows: [], revision: 1 },
      'session.digests': { digests: [] }, 'session.intent.list': { intents: [] }, 'session.visible': { sessions: [] },
      'session.launchMode': { mode: 'index' }, 'session.engineStatuses': { statuses: [] }, 'attention.list': [], 'triage.list': [],
    };
    const hosts = {
      dispatch: async (_owner: string, name: string, input: unknown) => name === 'session.follow' ? yes(await follower.follow(input as CommandInput<'session.follow'>)) : yes(snapshot[name]),
      onEvent: on, onState: () => empty, onStreaming: (_owner: string, listen: () => void) => { stream = listen; return empty; },
      snapshot: () => ({ state: 'ready' }), streaming: () => false,
    } as unknown as MirrorHosts;
    mirror = createMirrorSpineView({ hosts, spineRefused: () => null, browserSocket: () => null, onDaemonStatus: () => empty, log: empty });
    newFront();
  };
  const newFront = () => {
    front?.stop();
    front = new FrontStreams({ ...options, rows: async () => sides, liveSessions: async () => [app] });
    follower = front.follower(emit);
    stream();
  };
  const plane = new SessionStreams({ ...options, available: true, inOneBytes: 32 * 1024 });
  const link = new FakeLink();
  const client = endableClientRef('window');
  const handles = new Map<string, StreamHandle>();
  const peers = () => ['rl2.executor.machine', 'rl2.light-opening', 'rl2.events-budget', 'rl2.ready-mark', ...(firsts ? ['rl2.first-answer'] : [])];
  // The real subscription table owns the cursor, including on a channel swap. Don't
  // supply the build from the oracle: only the receiver knows what came through.
  const table = new SubTable({
    current: () => link.peerCapabilities() !== null, peerCapabilities: () => link.peerCapabilities(),
    timing: timingOf(), log: empty,
    send(message) {
      if (message.t !== 'sub' && message.t !== 'unsub') return true;
      const { sub } = message;
      const previous = handles.get(sub);
      if (previous) plane.closeStream(previous);
      if (message.t === 'unsub' || message.feed !== undefined || message.session.id !== app) return true;
      const snap = (at: StreamPosition, value: unknown) => table.receive({ t: 'snap', sub, ...at, page: 0, last: true, body: JSON.stringify(value) });
      handles.set(sub, plane.openStream({ app, view: 'full', from: 'start', light: message.light, first: message.first, cursor: message.cursor, build: message.build }, {
        ended: false, backlog: 0, paused: empty, resumed: empty, end: (reason) => { throw new Error(reason); },
        subbed: (mode, at) => table.receive({ t: 'subbed', sub, mode, ...at }),
        snap,
        opening: (at, state, opening) => snap(at, { ...state, opening }),
        ev: (at, body) => table.receive({ t: 'ev', sub, ...at, body }),
        ready: (at) => table.receive({ t: 'ready', sub, ...at }),
      }));
      return true;
    },
  });
  const distant = () => {
    link.peers = peers();
    link.subscribe = (request, sink, options) => table.subscribe(request, sink, null, options);
    link.answers.set('session.get', () => ({ ok: true, output: record(app) }));
    for (const name of ['session.events', 'session.earlier', 'session.content', 'session.appEvents', 'session.status', 'session.recentContent', 'fs.subagents', 'fs.workflows']) {
      link.answers.set(name, async (input) => {
        const answer = await host(name, input);
        return answer.ok ? { ok: true, output: answer.value } : { ok: false, error: answer.error };
      });
    }
    const tab = { id: 'session:' + id, kind: 'session', appSessionId: id, pinned: false };
    const tabs = { version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: [{ tabs: [tab], activeTabId: tab.id }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] };
    main = createRemoteLaneB({ local: TEST_MACHINE, layout: { get: (key) => key === 'main.tabs' ? tabs : null, onChange: () => empty }, remote: (m) => m === MINI ? link : null, onRemote: () => empty, emit: (_machine, name, payload) => emit(name, payload), log: empty });
  };
  const invoke = async (name: CommandName, input: unknown): Promise<Result> => {
    if (name === 'fs.subagents' || name === 'fs.workflows') return host(name, input); // empty sidecar providers
    if (name === 'session.steer') return yes({ messageUuid: 'relay-' + ++sent }); // scripted engine accepts the send
    const ask = async () => {
      if (main) return main.dispatch(link, name, input, { client, target: MINI });
      if (name === 'session.open') return yes({ opened: await follower.open(app, (input as CommandInput<'session.open'>).first) });
      if (name === 'session.earlier') return withOlderRows(host(name, input), host('session.appEvents', { appSessionId: app }).then((read) => read.ok ? sides : null));
      return host(name, input);
    };
    return post(name === 'session.open' ? name : 'ipc:' + name, ask);
  };
  const back = (channel: boolean) => {
    listening = true;
    if (!remote) front.relinked();
    else if (channel) { link.lose(); table.onLost(); link.relink(peers()); table.onCurrent(); }
    else plane.relinked();
  };
  const chain: LaunchChain = {
    id, bridge: { invoke, on, pathForFile: () => '', localMachine: TEST_MACHINE } as PreloadBridge,
    get launch() { return launchId(); }, get build() { return buildId(); }, async io() { await Promise.allSettled([...io]); },
    get events() { return events; }, transcript, sides, reads, get pending() { return [...pending.values()]; },
    async start(long) {
      await store.saveLaunchSpec(app, spec);
      await boot(true, long);
      listening = true;
      if (remote) distant(); else local();
    },
    write,
    cut() { listening = false; },
    back,
    get journalReads() { return journalReads; },
    async restart(kind, long = false, whileReserved) {
      if (kind === 'mawsd') {
        if (remote) back(true); else newFront();
        return;
      }
      if (kind === 'next') {
        write('exit');
        for (const event of events) if (event.kind === 'user.message' && !event.isSynthetic) transcript.push({ ...event, seq: null, id: ('disk:' + event.id) as EventId });
        launch += 1;
      }
      listening = false;
      await engine.shutdown(0, 'detach');
      if (kind === 'changed' || kind === 'older') build += 1;
      firsts = kind !== 'older';
      if (whileReserved) {
        // The successor already serves the session: ProcessTable.reserve woke the
        // stream, but EngineSession.run still reads state before folding its journal.
        let reserved!: () => void;
        let proceed!: () => void;
        const starting = new Promise<void>((resolve) => (reserved = resolve));
        const barrier = new Promise<void>((resolve) => (proceed = resolve));
        const load = store.loadKeep.bind(store);
        store.loadKeep = async (id) => { reserved(); await barrier; return load(id); };
        const adopting = boot(false, false);
        try {
          await Promise.race([starting, adopting]);
          back(!link.peers.includes('rl2.first-answer'));
          await whileReserved();
        } finally {
          store.loadKeep = load;
          proceed();
          await adopting;
        }
        return;
      }
      await boot(kind === 'next', long);
      if (kind === 'next') {
        listening = true;
        session()['emit']('status', session().status());
      } else back(kind === 'older' || !link.peers.includes('rl2.first-answer'));
    },
    fault(name, kind) { faults.set(name, kind); },
    seam(tries, fail) { slow = tries; failSeam = fail; },
    release() { faults.clear(); for (const done of later.splice(0)) done(); },
    async close() {
      chain.release();
      listening = false;
      main?.stop();
      table.close('closed');
      mirror?.stop();
      front?.stop();
      plane.stop();
      await engine?.shutdown(0, 'detach');
      rmSync(userData, { recursive: true, force: true });
    },
  };
  return chain;
};
