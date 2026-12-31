// The fake bridge (P5 O9, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, Interfaces §F): a stand-in for sminos's
// DX5 child (doperpowers `sminos/skills/sminos/scripts/sminos_bridge.py`) that speaks its HTTP over the Unix socket
// `<home>/bridge/<session>.sock`, for main's lane A driver's units and `e2e:lane-a`. It keeps what the child keeps for
// its routes: the pending requests and recent settlements, the turns, the streaming steps, the override and the catalog
// (a light fold of the events a test emits), `deliver`'s high-water mark per writer, and the launch fence. It runs no
// mod: a command is answered by its op's script (default ok), and the events a test emits stand for the mod's. The
// permission mode the session last reported (sminos 1.27.14) is set by the test, as the mod's hooks would observe it,
// and carried by `read status` and each heartbeat the test asks for, as the mod carries it. The session's subagents
// (UX wave U8d M2) are the `agent` events a test emits, folded into the snapshot's `agents` as the child folds them (every
// key but `type`, `phase` and `n`; `running` until a stop), in the shape the bridge was recorded sending
// (spikes/protocol-probe/fixtures/uxwave/u8d-p2-*.terminal.json, key `bridge`). Board 940: a session that moved to the
// background (sminos 1.71.1, doperpowers `bridge-moved.tsx` and `bridge.tsx` `deliver`; M0's `race` set): the stream says
// `session` `moved`, again as the successor, its alias and its socket are named, and a resync carries it under
// `sessionInfo.moved`; a `deliver` is then answered `{ok: false, code: 'moved', error, successor?}` before the mark is read,
// so the post marks nothing; `/status` does not change. A post's answer is lost by a script answering `{drop: true}`,
// after the mark took its key.
import { chmodSync, mkdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';

export type FakeCapabilities = {
  sminos: string;
  protocol: number;
  engine: string;
  ops: string[];
  reads: string[];
  routes: { measured: string };
  controls?: Record<string, { available: boolean; reason?: string }>;
};

export type FakeReply = { status: number; body: unknown } | { drop: true };
// The mod's report of the main loop's permission mode (doperpowers `bridge.tsx` `observeMode`): the engine's word, when
// the mod read it (epoch ms) and the event it came in.
export type FakeMode = { mode: string; at: number; from: string };
export type FakeRaised = { request: string; tool: string; input: Record<string, unknown>; agentId?: string | null; deadline?: number; async?: true; toolUseId?: string; suggestions?: unknown[]; truncated?: true; appearance?: string /* RW6: a newer sminos's id of this raise */ };

export interface FakeBridgeOptions {
  home: string;
  session: string;
  pid?: number;
  launch?: string | null;
  capabilities?: FakeCapabilities | null;
  ready?: boolean;
  lane?: 'match' | 'mismatch' | 'unresolved';
  readyWaitMs?: number; // how long GET /events waits for readiness before its 503 (the child's SMINOS_BRIDGE_READY_WAIT)
  sessionInfo?: Record<string, unknown>;
}

// Where a moved session went, as the bridge says it once known (`moveFields`).
export type FakeMoved = { successor?: string; alias?: string; socket?: string };

// An agent's spawn as the bridge reports it (P2): every key present, null where the engine gave none.
export type FakeAgentSpawn = { agentId: string; toolUseId: string; parentAgentId?: string | null; subagentType?: string; description?: string; name?: string | null; background?: boolean; model?: string | null };

export interface FakeBridge {
  readonly socket: string;
  readonly commands: { op: string; body: Record<string, unknown> }[]; // every POST /command, in order
  readonly decisions: { request: string; body: Record<string, unknown> }[]; // every decision taken
  readonly requestReads: string[]; // every GET /requests/<id>
  answer(op: string, reply: (body: Record<string, unknown>) => FakeReply | Promise<FakeReply>): void; // an op, `decision`, or `request` (GET /requests/<id>), each optionally `:<request>`
  emit(event: Record<string, unknown>): void;
  raise(raised: FakeRaised): void;
  settle(request: string, winner: 'terminal' | 'web' | 'other', outcome?: string, by?: string): void;
  setReady(ready: boolean): void;
  holdStreams(hold: boolean): void; // while held, a new GET /events waits with no line (its snapshot unsent) though the bridge reads ready
  setStatus(patch: Partial<Pick<FakeBridgeOptions, 'launch' | 'capabilities' | 'lane'>>): void;
  setMode(mode: FakeMode | null): void; // the mode the session last reported; null: none yet (a new process)
  heartbeat(): void; // one heartbeat as the mod posts it every 5 s: the main loop's turn, and the mode while one is reported
  agentSpawned(spawn: FakeAgentSpawn): void; // an `agent` event, phase spawn
  agentStopped(agentId: string, stop?: { agentType?: string; status?: string }): void; // phase stop; a background agent's carries `status`
  resyncAgents(agents: Record<string, unknown>[]): void; // the mod's resync: the child's agents replaced, every stream ended
  // board 940: the session left this process; called again as more of where it went is known. `announce: false` leaves
  // the stream unsaid for now, as when a `deliver`'s answer outruns the stream's word of the same notice
  move(fields?: FakeMoved, options?: { announce?: boolean }): void;
  refuseMoved(key: Record<string, unknown>): void; // board 940: a send taken and not entered, settled on the stream as the move
  subscribers(): number;
  reset(): void; // ends every stream (a module reload)
  close(): Promise<void>; // the socket goes; probes then fail
}

const OBSERVER_REASON = 'MAWS controls this session';
const CONTROL_OPS = new Set(['steer', 'interrupt', 'stop', 'model', 'compact', 'deliver', 'answer', 'command', 'btw', 'stop-agent', 'tell', 'media']);

export const FULL_CAPABILITIES: FakeCapabilities = {
  sminos: '1.25.0',
  protocol: 2,
  engine: '2.1.300',
  ops: ['ping', 'steer', 'interrupt', 'stop', 'model', 'compact', 'deliver', 'answer', 'read', 'command', 'btw', 'stop-agent', 'tell', 'media'],
  reads: ['status', 'catalog', 'usage', 'config', 'settings', 'mcp'],
  routes: { measured: '2.1.300' },
  controls: {
    'read.usage': { available: true }, 'read.config': { available: true }, 'read.settings': { available: true }, 'read.mcp': { available: true },
    btw: { available: true }, compact: { available: true }, model: { available: true },
    'mcp.enable': { available: true }, 'mcp.disable': { available: false, reason: 'the route table drops /mcp disable on this engine' }, 'mcp.reconnect': { available: true },
    decide: { available: true }, 'decide.scope': { available: true }, 'decide.interrupt': { available: false, reason: 'deny-and-interrupt is answered in the terminal' },
    'decide.addDirectory': { available: true }, 'stop-agent': { available: true }, tell: { available: true },
    media: { available: true }, forget: { available: false, reason: 'forget runs in the terminal' }, 'rewind-files': { available: false, reason: 'file rollback runs in the terminal' },
    'elicitation.answer': { available: false, reason: 'answer this form in the terminal' },
  },
};

const json = (res: ServerResponse, status: number, body?: unknown) => {
  const data = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), Connection: 'close' });
  res.end(data);
};

const readBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text === '' ? null : (JSON.parse(text) as unknown));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    req.on('error', reject);
  });

const omit = (e: Record<string, unknown>, ...keys: string[]) => Object.fromEntries(Object.entries(e).filter(([k]) => !keys.includes(k)));
const markOf = (key: Record<string, unknown>) => (typeof key.project === 'string' ? `${key.project}/${String(key.writer)}` : String(key.writer));
const stepKey = (e: Record<string, unknown>) => `${String(e.turnId)}|${String(e.agentId ?? null)}|${String(e.step)}`;

export async function startFakeBridge(options: FakeBridgeOptions): Promise<FakeBridge> {
  const { home, session } = options;
  const dir = join(home, 'bridge');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const socket = join(dir, `${session}.sock`);
  const temporary = join(dir, `.${session.slice(0, 8)}.${process.pid}.sock`);
  rmSync(temporary, { force: true });

  let launch = options.launch === undefined ? 'launch-1' : options.launch;
  let capabilities = options.capabilities === undefined ? FULL_CAPABILITIES : options.capabilities;
  let lane = options.lane;
  let ready = options.ready ?? true;
  let held = false;
  const heldStreams = new Set<() => void>();
  const readyWaitMs = options.readyWaitMs ?? 5000;
  const readyWaiters = new Set<() => void>();

  const pending = new Map<string, Record<string, unknown>>();
  const settled = new Map<string, Record<string, unknown>>();
  const turns = new Map<string, Record<string, unknown>>();
  const streaming = new Map<string, Record<string, unknown>>();
  let agents = new Map<string, Record<string, unknown>>();
  const marks = new Map<string, number>();
  let override: Record<string, unknown> | null = null;
  let catalog: Record<string, unknown> | null = null;
  let usage: Record<string, unknown> | null = null;
  let mode: FakeMode | null = null;
  let moved: FakeMoved | null = null;
  // the bridge's words for a moved session (`movedReason`): with the successor once named, its alias and short id
  const movedReason = () => {
    const said = 'the session moved to the background (← in the terminal)';
    if (moved?.successor === undefined) return said;
    const short = moved.successor.slice(0, 8);
    return `${said}; it continues as ${moved.alias !== undefined ? `${moved.alias} (${short})` : short}`;
  };
  const sessionInfo = options.sessionInfo ?? { session, cwd: home, model: 'claude-opus-4-5', version: '2.1.300' };
  const scripts = new Map<string, (body: Record<string, unknown>) => FakeReply | Promise<FakeReply>>();
  const commands: FakeBridge['commands'] = [];
  const decisions: FakeBridge['decisions'] = [];
  const requestReads: string[] = [];
  type Subscriber = { write(line: string): void; end(): void };
  const subscribers = new Set<Subscriber>();
  let commandIds = 0;

  const observing = () => lane !== undefined && lane !== 'mismatch';
  // the mode's three fields, as the heartbeat's `state` and `read status`'s result carry them: absent until a report
  const modeFields = () => (mode === null ? {} : { permissionMode: mode.mode, permissionModeAt: mode.at, permissionModeFrom: mode.from });

  const fold = (e: Record<string, unknown>) => {
    const { type, phase } = e;
    if (type === 'raised' && typeof e.request === 'string') {
      pending.set(e.request, omit(e, 'type'));
    } else if (type === 'settled' && typeof e.request === 'string') {
      pending.delete(e.request);
      settled.set(e.request, omit(e, 'type'));
    } else if (type === 'turn' && phase === 'start') turns.set(String(e.turnId), { turnId: e.turnId, agentId: e.agentId ?? null, t: e.t });
    else if (type === 'turn' && phase === 'complete') {
      turns.delete(String(e.turnId));
      for (const [k, m] of streaming) if (m.turnId === e.turnId) streaming.delete(k);
    } else if (type === 'step' && phase === 'start') streaming.set(stepKey(e), { turnId: e.turnId, agentId: e.agentId ?? null, step: e.step, upTo: -1, blocks: [] });
    else if (type === 'step' && phase === 'end') streaming.delete(stepKey(e));
    else if (type === 'chunk') {
      const m = streaming.get(stepKey(e));
      if (m) {
        m.upTo = e.chunkIndex;
        // DX5's chunk: `{kind: 'text' | 'thinking', index, text}` (the bridge's own; `lane-a/stream/dx4-stream.json`)
        const chunk = (e.chunk ?? {}) as { index?: number; kind?: string; text?: string; delta?: { text?: string } };
        const blocks = m.blocks as { index: number; kind: string; text: string; upTo: number }[];
        let block = blocks.find((b) => b.index === chunk.index);
        if (!block) blocks.push((block = { index: chunk.index ?? 0, kind: chunk.kind === 'thinking' ? 'thinking' : 'text', text: '', upTo: -1 }));
        block.text += chunk.text ?? chunk.delta?.text ?? '';
        block.upTo = Number(e.chunkIndex);
      }
    } else if (type === 'model') override = e.model === null && e.effort === null ? null : { model: e.model ?? null, effort: e.effort ?? null };
    else if (type === 'catalog') {
      catalog = omit(e, 'type', 'n');
    } else if (type === 'usage') usage = { ...e };
    else if (type === 'agent' && typeof e.agentId === 'string') {
      agents.set(e.agentId, { ...(agents.get(e.agentId) ?? { agentId: e.agentId }), ...omit(e, 'type', 'phase', 'n'), running: phase !== 'stop' });
    }
  };

  const snapshot = () => ({
    type: 'snapshot', session, protocol: 1, pid: options.pid ?? 4242, sessionInfo: moved === null ? sessionInfo : { ...sessionInfo, moved },
    turns: [...turns.values()], streaming: [...streaming.values()], agents: [...agents.values()], usage, override, capabilities,
    ...(catalog !== null && { catalog }), cut: { main: null }, namedBlocks: true,
    pending: [...pending.values()], settled: [...settled.values()],
  });

  const fanOut = (e: Record<string, unknown>) => {
    for (const sub of subscribers) sub.write(JSON.stringify(e));
  };

  const emit = (event: Record<string, unknown>) => {
    const e = { t: Date.now(), ...event };
    fold(e);
    fanOut(e);
  };

  // `media` as the mod takes it (doperpowers `bridge-media.tsx` `acceptMedia`): its upload id and absolute root, 1 to 4
  // files each a file inside the root by its own real path; an upload already held answers `duplicate`.
  const uploads = new Set<string>();
  const acceptMedia = (body: Record<string, unknown>): FakeReply => {
    const { upload, root, files } = body;
    const refuse = (error: string): FakeReply => ({ status: 200, body: { ok: false, error } });
    if (typeof upload !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(upload) || typeof root !== 'string' || !root.startsWith('/')) return refuse('media needs its upload id and the absolute directory it was saved in');
    if (!Array.isArray(files) || files.length === 0 || files.length > 4) return refuse('media holds 1 to 4 files');
    if (uploads.has(upload)) return { status: 200, body: { ok: true, result: { duplicate: true, upload } } };
    for (const f of files as Record<string, unknown>[]) {
      const path = typeof f.path === 'string' ? f.path : '';
      let real: string | null;
      try {
        real = statSync(path).isFile() ? realpathSync(path) : null;
      } catch {
        return refuse(`${String(f.name)} is missing: nothing is at ${path}`);
      }
      if (real !== path || !path.startsWith(`${root}/`)) return refuse(`${String(f.name)} is not a file inside its upload directory ${root}`);
    }
    uploads.add(upload);
    return { status: 200, body: { ok: true, result: { queued: true, upload } } };
  };

  const defaultReply = (body: Record<string, unknown>): FakeReply => {
    if (body.op === 'deliver') {
      emit({ type: 'delivered', key: body.key, outcome: 'entered', uuid: `row-${String((body.key as { seq?: unknown }).seq)}` });
      return { status: 200, body: { ok: true, result: { submitted: true } } };
    }
    if (body.op === 'model') {
      const next = { model: (body.model as string | null | undefined) ?? null, effort: (body.effort as string | null | undefined) ?? null };
      emit({ type: 'model', ...next });
      return { status: 200, body: { ok: true, result: next } };
    }
    if (body.op === 'read' && body.what === 'status') {
      const cwd = typeof sessionInfo.cwd === 'string' ? sessionInfo.cwd : home;
      return { status: 200, body: { ok: true, result: { version: { version: '2.1.300' }, model: sessionInfo.model ?? null, cwd, root: cwd, repo: null, surfaces: [], override, ...modeFields() } } };
    }
    if (body.op === 'media') return acceptMedia(body);
    return { status: 200, body: { ok: true, result: {} } };
  };

  const handleCommand = async (req: IncomingMessage, res: ServerResponse, url: URL) => {
    const body = (await readBody(req)) as Record<string, unknown> | null;
    if (body === null || typeof body !== 'object' || typeof body.op !== 'string' || body.op === '') return json(res, 400, { error: 'a command is an object with an op' });
    if ('launch' in body && body.launch !== launch) {
      return json(res, 409, { ok: false, code: 'launch', error: `sealed for launch ${String(body.launch)} of the session; it runs as launch ${launch ?? 'unnamed'} now` });
    }
    const id = `cmd-${++commandIds}`;
    const relayed = omit(body, 'launch');
    commands.push({ op: body.op, body: relayed });
    if (observing() && CONTROL_OPS.has(body.op)) return json(res, 200, { id, ok: false, error: OBSERVER_REASON, code: 'lane-b' });
    // board 940: a session gone from this process refuses each delivery at once, before its mark is read
    if (body.op === 'deliver' && moved !== null) {
      return json(res, 200, { id, ok: false, error: movedReason(), code: 'moved', ...(moved.successor !== undefined && { successor: moved.successor }) });
    }
    // deliver's high-water mark per writer: a key at or below it is a repeat (the mod's rule, set before it answers)
    if (body.op === 'deliver') {
      const key = (body.key ?? {}) as Record<string, unknown>;
      const mark = markOf(key);
      const seq = Number(key.seq);
      if (seq <= (marks.get(mark) ?? 0)) {
        emit({ type: 'delivered', key, outcome: 'duplicate' });
        return json(res, 200, { id, ok: true, result: { duplicate: true } });
      }
      marks.set(mark, seq);
      if (!scripts.has('deliver')) emit({ type: 'delivered', key, outcome: 'submitted' });
    }
    const script = scripts.get(body.op);
    const reply = script ? await script(relayed) : defaultReply(relayed);
    if ('drop' in reply) {
      req.socket.destroy();
      return;
    }
    const wait = Number(url.searchParams.get('wait') ?? '0');
    if (reply.status === 200 && wait <= 0) return json(res, 202, { id, status: 'sent' });
    const out = reply.body as Record<string, unknown> | null;
    // the child names its command id in an answer and in a 504 (`{id, error}`): the op may still run, and its outcome names it
    return json(res, reply.status, (reply.status === 200 || reply.status === 504) && out !== null && typeof out === 'object' ? { id, ...out } : out);
  };

  const handleDecision = async (req: IncomingMessage, res: ServerResponse, request: string) => {
    const body = (await readBody(req)) as Record<string, unknown> | null;
    if (body !== null && typeof body === 'object' && 'launch' in body && body.launch !== launch) {
      return json(res, 409, { ok: false, code: 'launch', error: `sealed for launch ${String(body.launch)}` });
    }
    if (observing()) return json(res, 409, { error: OBSERVER_REASON, code: 'lane-b' });
    const raised = pending.get(request);
    if (!raised) {
      const s = settled.get(request);
      if (s) return json(res, 409, { error: 'already settled', settled: s });
      return json(res, 404, { error: `no request ${request} is pending in this session` });
    }
    // UX wave U1a §G: a bridge of sminos 1.47.0 (its status declaring `decide.dismiss`) also takes an async question's
    // dismissal; one before it answers 400 before it records anything
    const dismissing = capabilities?.controls?.['decide.dismiss']?.available === true;
    if (body === null || typeof body !== 'object' || (body.behavior !== 'allow' && body.behavior !== 'deny' && !(dismissing && body.behavior === 'dismiss'))) {
      return json(res, 400, { error: dismissing ? 'behavior is allow, deny or dismiss' : 'behavior is allow or deny' });
    }
    if (body.behavior === 'dismiss' && raised.async !== true) return json(res, 400, { error: 'only an async question is dismissed' });
    if (typeof body.by !== 'string' || body.by === 'terminal' || body.by === 'bridge') return json(res, 400, { error: 'by names who decided' });
    const script = scripts.get(`decision:${request}`) ?? scripts.get('decision');
    if (script) {
      const reply = await script(body);
      if ('drop' in reply) {
        req.socket.destroy();
        return;
      }
      if (reply.status === 200) decisions.push({ request, body });
      return json(res, reply.status, reply.body);
    }
    decisions.push({ request, body });
    return json(res, 200, { accepted: true, request });
  };

  const handleEvents = (req: IncomingMessage, res: ServerResponse) => {
    const start = () => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', Connection: 'close' });
      let n = 0;
      const sub: Subscriber = {
        write(line) {
          if (res.writableEnded) return;
          n += 1;
          res.write(`${JSON.stringify({ n, ...(JSON.parse(line) as object) })}\n`);
        },
        end() {
          subscribers.delete(sub);
          if (!res.writableEnded) res.end();
        },
      };
      res.write(`${JSON.stringify(snapshot())}\n`);
      subscribers.add(sub);
      req.on('close', () => subscribers.delete(sub));
    };
    if (ready && held) {
      heldStreams.add(start);
      req.on('close', () => heldStreams.delete(start));
      return;
    }
    if (ready) return start();
    const timer = setTimeout(() => {
      readyWaiters.delete(go);
      json(res, 503, { error: "the session's state has not reached its bridge yet" });
    }, readyWaitMs);
    const go = () => {
      clearTimeout(timer);
      start();
    };
    readyWaiters.add(go);
    req.on('close', () => {
      clearTimeout(timer);
      readyWaiters.delete(go);
    });
  };

  const status = () => ({
    session, pid: options.pid ?? 4242, protocol: 1, socket, started: 1, ready, subscribers: subscribers.size, mod: { events: 0, last: null },
    ...(lane !== undefined && { lane }), ...(launch !== null && { launch }), ...(capabilities !== null && { capabilities }),
  });

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://bridge');
    const parts = url.pathname.split('/');
    void (async () => {
      if (req.method === 'GET' && url.pathname === '/status') return json(res, 200, status());
      if (req.method === 'GET' && url.pathname === '/events') return handleEvents(req, res);
      if (req.method === 'GET' && url.pathname === '/requests') return json(res, 200, { pending: [...pending.values()], settled: [...settled.values()] });
      if (req.method === 'GET' && parts.length === 3 && parts[1] === 'requests') {
        const id = decodeURIComponent(parts[2]!);
        requestReads.push(id);
        const script = scripts.get(`request:${id}`) ?? scripts.get('request'); // a read a test holds open or answers itself
        if (script) {
          const reply = await script({});
          if ('drop' in reply) return void req.socket.destroy();
          return json(res, reply.status, reply.body);
        }
        const p = pending.get(id);
        if (p) return json(res, 200, { ...p, session });
        const s = settled.get(id);
        if (s) return json(res, 410, { error: 'settled', settled: s });
        return json(res, 404, { error: `no request ${id} is pending in this session` });
      }
      if (req.method === 'POST' && url.pathname === '/command') return handleCommand(req, res, url);
      if (req.method === 'POST' && parts.length === 4 && parts[1] === 'requests' && parts[3] === 'decision') return handleDecision(req, res, decodeURIComponent(parts[2]!));
      return json(res, 404, { error: `no route ${url.pathname}` });
    })().catch((error: unknown) => json(res, 500, { error: String(error) }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(temporary, () => resolve());
  });
  chmodSync(temporary, 0o600);
  renameSync(temporary, socket);

  return {
    socket,
    commands,
    decisions,
    requestReads,
    answer(op, reply) {
      scripts.set(op, reply);
    },
    emit,
    raise(raised) {
      emit({ type: 'raised', agentId: null, ...raised });
    },
    settle(request, winner, outcome = 'allow', by = winner === 'terminal' ? 'terminal' : winner === 'web' ? 'maws' : 'cli') {
      const appearance = pending.get(request)?.appearance; // as sminos settles one: naming the raise it settles
      emit({ type: 'settled', request, winner, outcome, by, ...(appearance !== undefined && { appearance }) });
    },
    setReady(next) {
      ready = next;
      if (ready) for (const go of [...readyWaiters]) go();
      readyWaiters.clear();
    },
    holdStreams(hold) {
      held = hold;
      if (held) return;
      for (const go of [...heldStreams]) go();
      heldStreams.clear();
    },
    setStatus(patch) {
      if (patch.launch !== undefined) launch = patch.launch;
      if (patch.capabilities !== undefined) capabilities = patch.capabilities;
      if ('lane' in patch) lane = patch.lane;
    },
    setMode(next) {
      mode = next;
    },
    heartbeat() {
      const mainTurn = [...turns.values()].find((t) => (t.agentId ?? null) === null)?.turnId ?? null;
      emit({ type: 'heartbeat', state: { mainTurn, isStreaming: streaming.size > 0, tools: [], ...modeFields() } });
    },
    agentSpawned(spawn) {
      emit({ type: 'agent', phase: 'spawn', parentAgentId: null, subagentType: 'general-purpose', description: '', name: null, background: true, model: 'claude-haiku-4-5', ...spawn });
    },
    agentStopped(agentId, stop = {}) {
      emit({ type: 'agent', phase: 'stop', agentId, agentType: stop.agentType ?? 'general-purpose', ...(stop.status !== undefined && { status: stop.status }) });
    },
    resyncAgents(next) {
      agents = new Map(next.map((a) => [String(a.agentId), { ...a }]));
      for (const sub of [...subscribers]) sub.end();
    },
    move(fields = {}, { announce = true } = {}) {
      moved = { ...(moved ?? {}), ...fields };
      if (announce) emit({ type: 'session', phase: 'moved', ...moved });
    },
    refuseMoved(key) {
      emit({ type: 'delivered', key, outcome: 'refused', reason: movedReason(), code: 'moved', ...(moved?.successor !== undefined && { successor: moved.successor }) });
    },
    subscribers: () => subscribers.size,
    reset() {
      for (const sub of [...subscribers]) sub.end();
    },
    async close() {
      for (const sub of [...subscribers]) sub.end();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(socket, { force: true });
    },
  };
}
