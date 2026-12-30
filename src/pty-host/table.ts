// The PTY host's terminals (C9 Interfaces "PTY host internals"): one entry per pty, keyed by a random `PtyId`, with
// its info, its flow state (`flow.ts`), a ring buffer of its last 512 KiB of output (`ring.ts`) and the latest
// checkpoint the renderer sent. Every state change happens on the host's single thread in the order messages arrive,
// which is the linearization the transition table relies on: a chunk is appended to the ring and emitted with its
// offset before the next message is handled, so `pty.attach`'s `nextOffset` is exactly where live events continue.
//
// node-pty on macOS reads at most 1 KiB at a time, and under a flood the host's loop is fast enough to take ~10-byte
// reads one per turn (so batching per `setImmediate` coalesces nothing, measured). The host coalesces by time: a read
// after 5 ms of quiet is flushed on the next `setImmediate` (a keystroke's echo is not delayed), reads within 5 ms of
// the last flush wait for that window to close, and 64 KiB pending flushes at once. The flow reducer, the ring and
// checkpoints see only flushed chunks. A flush always precedes `pty.exit` and the computation of
// a `pty.attach` reply, so `nextOffset` covers every byte the host has read.
//
// Every pty starts through `/bin/sh -c 'stty iutf8; exec "$0" "$@"'`: node-pty sets IUTF8 only when it decodes to
// strings, and without it canonical-mode erase removes one byte of a multi-byte character (Terminal.app's ttys have
// it). The exec replaces the wrapper in place, so the pid is the program's and `$0` is the requested path.
//
// A pty that exits on its own stays as a dead entry for an hour, so a reloaded renderer can still show its last
// screen; one the renderer killed is removed when it exits. An id the table does not hold fails with `unknown pty`.
//
// P5 O2 M4 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md): an attach with `credit: false` (a remote viewer's, which
// `mawsd` forces) answers as any attach does but leaves the flow untouched, so the reader that holds the credit keeps it;
// `shutdown` ends every live pty through the kill ladder, for the socket mode's exit order; from its start every spawn is
// refused, before and after its wait on the environment, so none outlives it. `setEnvironment` (pty.recaptureEnv) swaps
// in a fresh capture once it resolves; a spawn already waiting keeps the environment it awaited.
//
// P5 O7 M3 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M3 "The pty stream", Interfaces §O): a remote viewer
// reads where a pty stands and its ring without the flow ever seeing it: `attachMetadata` is what a remote attach keeps
// (`pty.op`, ops.ts), the info, the ring's oldest offset and `nextOffset`, with no bytes and no checkpoint; `replay` reads
// the ring from the viewer's own offset (`pty.replay`), independent of the local app's checkpoint. Both flush first, as
// an attach does, and neither steps the flow. `listFor` is `list` filtered to one session (`pty.listFor`).
//
// RW9 F5 (docs/protocol/folder-binding.md, "Terminals"): a terminal is held by a session or by a chat that isn't started
// yet, on another of the person's machines (`spawnIn`). Who holds it is a label beside its id: `handOver` changes the
// label alone, so the process, its output, its offsets and whoever reads it go on. `spawnIn` starts in the folder that
// was checked or nowhere: the pty is no terminal of the table until its first process said it stands in that folder, so
// no key can be typed into one that doesn't.
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import * as nodePty from 'node-pty';
import type { AppSessionId } from '@shared/graph/ids';
import type { HostEmit } from '@shared/host/runtime';
import { loginShell } from '@shared/host/shell-env';
import type { CommandInput, CommandOutput, PtyCheckpoint, PtyHeld, PtyId, PtyInfo, PtyOpAttach, PtySpawnPlacedInput } from '@shared/ipc/schema';
import { FLUSH_BYTES, RING_BYTES } from '@shared/terminal/output-window';
import { enter, ENTER_MOVED } from '../services/folders/enter';
import { INITIAL_FLOW, stepFlow, type Flow, type FlowInput } from './flow';
import { foregroundOf, shellAlone } from './foreground';
import { RingBuffer } from './ring';

// The ring reaches back past the acknowledged offset by CHECKPOINT_LAG_BYTES, which is how far behind it the renderer
// lets a checkpoint fall, so the checkpoint is replayable. That is what makes a reattach after a renderer reload exact.
export { RING_BYTES };

export const DEAD_ENTRY_TTL_MS = 60 * 60 * 1000;
const LOGIN_ARGS = ['-l'];
const FLUSH_INTERVAL_MS = 5;
const IUTF8_WRAPPER = ['/bin/sh', '-c', 'stty iutf8 2>/dev/null; exec "$0" "$@"'] as const;
// The same, for a shell that says first (`$0`) that it stands in its folder.
const SAYS_ENTERED = 'printf %s "$0"; stty iutf8 2>/dev/null; exec "$@"';
/** How long a terminal's first process may take to compare its folder: a disk that doesn't answer hangs it. */
const ENTER_MS = 10_000;

/** Who holds a terminal: a session, a chat not started yet, or a session that took it over from that chat. */
type Holder = Pick<PtyHeld, 'appSessionId' | 'chat'>;

interface PtyEntry {
  info: Omit<PtyInfo, 'paused' | 'offset' | 'appSessionId'>;
  holder: Holder;
  elsewhere: boolean; // another machine started it: this Mac's app may never read it
  pty: nodePty.IPty;
  ring: RingBuffer;
  flow: Flow;
  checkpoint: PtyCheckpoint | null;
  exited: Promise<void>;
  resolveExit(): void;
  termination: Promise<void> | null;
  killed: boolean; // the renderer asked for it to end: remove the entry on exit instead of keeping it dead
  expiry: ReturnType<typeof setTimeout> | null;
  pending: Buffer[]; // reads not yet flushed as an event
  pendingBytes: number;
  flushTimer: { cancel(): void } | null; // the queued flush, if any
  lastFlushAt: number; // performance.now() of the last flush
  reads: number; // node-pty reads since spawn
  read: number; // bytes node-pty delivered since spawn: `flow.total` plus what is pending
}

export interface PtyTableOptions {
  emit: HostEmit;
  // The terminal environment every pty starts with (`terminalEnvironment` over `baseEnvironment()`); a promise
  // because the login shell is asked at host start; `setEnvironment` gives a later one.
  environment: Promise<Record<string, string>>;
  onLive?(live: number): void; // the live ptys' count after each spawn and each exit (P5 Decision Log 124's quiet)
  onShutdown?(): void; // shutdown began, before it ends any pty (the idle collection stops)
}

export interface PtyTable {
  spawn(input: CommandInput<'pty.spawn'>, elsewhere?: boolean): Promise<CommandOutput<'pty.spawn'>>; // RW9 F5: `elsewhere`: another machine starts it
  spawnIn(input: PtySpawnPlacedInput): Promise<CommandOutput<'pty.spawnIn'>>; // RW9 F5
  listBefore(input: CommandInput<'pty.listBefore'>): Promise<CommandOutput<'pty.listBefore'>>; // RW9 F5
  handOver(input: CommandInput<'pty.handOver'>): CommandOutput<'pty.handOver'>; // RW9 F5
  endBefore(input: CommandInput<'pty.endBefore'>): Promise<void>; // RW9 F5
  all(): CommandOutput<'pty.all'>; // RW9 F5
  starting(): number; // RW11 H5: opened and still entering its folder, so in no list yet
  write(input: CommandInput<'pty.write'>): void;
  resize(input: CommandInput<'pty.resize'>): void;
  kill(input: CommandInput<'pty.kill'>): Promise<void>;
  ack(input: CommandInput<'pty.ack'>): void;
  checkpoint(input: CommandInput<'pty.checkpoint'>): void;
  attach(input: CommandInput<'pty.attach'>): CommandOutput<'pty.attach'>;
  list(): CommandOutput<'pty.list'>;
  listFor(input: CommandInput<'pty.listFor'>): CommandOutput<'pty.listFor'>; // P5 O7 M3
  replay(input: CommandInput<'pty.replay'>): CommandOutput<'pty.replay'>; // P5 O7 M3: never steps the flow
  attachMetadata(ptyId: string): PtyOpAttach; // P5 O7 M3: a remote attach's answer; never steps the flow
  foreground(input: CommandInput<'pty.foreground'>): Promise<CommandOutput<'pty.foreground'>>;
  idle(input: CommandInput<'pty.idle'>): Promise<CommandOutput<'pty.idle'>>;
  shutdown(): Promise<void>; // P5 O2 M4: every live pty killed, each through its ladder; resolves once all have settled
  setEnvironment(next: Promise<Record<string, string>>): void; // P5 O2 M4: the spawns after it resolves start with it
  quiet(): boolean; // no live pty and no shutdown begun, as the table stands now (P5 Decision Log 124's quiet)
  // tests: the flow state, the ring's oldest offset, and node-pty's reads and bytes read (flushed or pending)
  inspect(ptyId: string): { flow: Flow; ringStart: number; reads: number; read: number };
}

export function createPtyTable({ emit, environment: initial, onLive, onShutdown }: PtyTableOptions): PtyTable {
  const entries = new Map<string, PtyEntry>();
  const tellLive = () => onLive?.([...entries.values()].filter((entry) => entry.info.alive).length);
  let environment = initial; // P5 O2 M4: what a spawn waits on; replaced once a recapture resolves
  let latestCapture: Promise<Record<string, string>> | null = null; // the newest recapture, which alone may replace it
  let closing = false; // P5 O2 M4: shutdown began; no spawn starts a pty
  const refuseWhileClosing = () => {
    if (closing) throw new Error('the pty host is shutting down');
  };

  const get = (ptyId: string): PtyEntry => {
    const entry = entries.get(ptyId);
    if (!entry) throw new Error('unknown pty');
    return entry;
  };
  const live = (ptyId: string): PtyEntry => {
    const entry = get(ptyId);
    if (!entry.info.alive) throw new Error('pty exited');
    return entry;
  };
  const stateOf = (entry: PtyEntry) => ({ ...entry.info, paused: entry.flow.mode === 'paused', offset: entry.flow.total });
  const heldOf = (entry: PtyEntry): PtyHeld => ({ ...stateOf(entry), ...entry.holder });
  // One no session has is a session's nowhere: it is in no `pty.list` and answers no `pty.listFor`.
  const infoOf = (entry: PtyEntry): PtyInfo[] => (entry.holder.appSessionId === null ? [] : [{ ...stateOf(entry), appSessionId: entry.holder.appSessionId }]);
  const shownOf = (entry: PtyEntry): PtyInfo | PtyHeld => infoOf(entry)[0] ?? heldOf(entry);
  const foreground = (entry: PtyEntry): Promise<CommandOutput<'pty.foreground'>> =>
    entry.info.alive ? foregroundOf({ pid: entry.info.pid, shell: entry.info.shell, process: entry.pty.process }) : Promise.resolve({ process: null, busy: false });
  const idle = async (entry: PtyEntry): Promise<boolean> => !entry.info.alive || shellAlone({ pid: entry.info.pid, shell: entry.info.shell, process: entry.pty.process });
  /** The ptys whose folder is still being compared, and the tab each is for. */
  const entering = new Map<nodePty.IPty, { chat: string; label: string; settled: Promise<unknown> }>();
  // What became of a chat, said before a start of its had finished: the session it became, or that it was discarded, and
  // which of its tabs outlive it. Kept with the host, as the terminals are.
  const became = new Map<string, AppSessionId>();
  const discarded = new Map<string, readonly string[]>();
  const chatsHolder = (chat: string): Holder => ({ appSessionId: became.get(chat) ?? null, chat });
  const refuseDiscarded = (chat: string, label: string) => {
    if (discarded.get(chat)?.includes(label) === false) throw new Error('this chat was discarded');
  };

  const remove = (ptyId: string) => {
    const entry = entries.get(ptyId);
    if (entry?.expiry) clearTimeout(entry.expiry);
    entries.delete(ptyId);
  };

  // Emits what is pending as one chunk: one exact-size copy (a pooled Buffer would otherwise travel whole through
  // structured clone), appended to the ring and stamped with its offset, then stepped through the flow reducer.
  const flush = (ptyId: string, entry: PtyEntry): void => {
    entry.flushTimer?.cancel();
    entry.flushTimer = null;
    if (entry.pendingBytes === 0) return;
    entry.lastFlushAt = performance.now();
    const data = new Uint8Array(entry.pendingBytes);
    let at = 0;
    for (const chunk of entry.pending) {
      data.set(chunk, at);
      at += chunk.byteLength;
    }
    entry.pending = [];
    entry.pendingBytes = 0;
    entry.ring.append(data);
    emit('pty.data', { ptyId: entry.info.ptyId, offset: entry.flow.total, data });
    step(ptyId, entry, { kind: 'data', bytes: data.byteLength });
  };

  const step = (ptyId: string, entry: PtyEntry, input: FlowInput): void => {
    const { flow, effect, clamped } = stepFlow(entry.flow, input);
    entry.flow = flow;
    if (clamped && input.kind === 'ack') console.warn(`[pty-host] clamped an ack at ${input.offset} for ${ptyId} to the ${flow.total} bytes emitted`);
    if (!entry.info.alive) return;
    if (effect === 'pause' && !entry.killed) entry.pty.pause();
    else if (effect === 'resume') entry.pty.resume();
  };

  // A live pty asked to end: removed once it has exited, through the shared ladder.
  const end = (ptyId: string, entry: PtyEntry, signal: string): Promise<void> => {
    entry.killed = true;
    // A paused pty would never read to its end, and node-pty reports the exit only once the output is drained.
    step(ptyId, entry, { kind: 'attach' });
    entry.termination ??= terminate(entry, signal);
    return entry.termination;
  };

  const sameTab = (holder: Holder, label: string) => (entry: PtyEntry) =>
    entry.info.label === label && (holder.appSessionId !== null ? entry.holder.appSessionId === holder.appSessionId : entry.holder.appSessionId === null && entry.holder.chat === holder.chat);
  /** The tab's place: free, or a dead terminal's under the same tab, which its replacement supersedes. */
  const takeTab = (holder: Holder, label: string): void => {
    for (const [id, entry] of entries) {
      if (!sameTab(holder, label)(entry)) continue;
      if (entry.info.alive) throw new Error(`${holder.appSessionId !== null ? `session ${holder.appSessionId}` : 'this chat'} already has a live pty labelled ${label}`);
      remove(id);
    }
  };
  const open = (argv: readonly string[], options: { cwd: string; cols: number; rows: number; env: Record<string, string> }): nodePty.IPty =>
    nodePty.spawn(argv[0]!, argv.slice(1), {
      ...options,
      name: 'xterm-256color',
      encoding: null, // raw Buffers: the renderer decodes exactly what the program wrote
      handleFlowControl: false, // the host pauses the pty itself; in-band XOFF/XON is for programs
    });

  // A pty as the table's own from here on: its entry, its output and its exit. `read` takes the output of its reads.
  const hold = (pty: nodePty.IPty, holder: Holder, { label, cwd, shell: program, cols, rows }: Pick<PtyInfo, 'label' | 'cwd' | 'shell' | 'cols' | 'rows'>, elsewhere: boolean): { ptyId: PtyId; read(chunk: Buffer): void } => {
    const ptyId = randomUUID() as PtyId;
    let resolveExit!: () => void;
    const exited = new Promise<void>((resolve) => { resolveExit = resolve; });
    const entry: PtyEntry = {
      exited,
      resolveExit,
      termination: null,
      info: { ptyId, label, pid: pty.pid, cwd, shell: program, cols, rows, spawnedAt: new Date().toISOString(), alive: true, exit: null },
      holder,
      elsewhere,
      pty,
      ring: new RingBuffer(RING_BYTES),
      flow: INITIAL_FLOW,
      checkpoint: null,
      killed: false,
      expiry: null,
      pending: [],
      pendingBytes: 0,
      flushTimer: null,
      lastFlushAt: -Infinity,
      reads: 0,
      read: 0,
    };
    entries.set(ptyId, entry);
    tellLive();

    const read = (buffer: Buffer) => {
      entry.pending.push(buffer);
      entry.pendingBytes += buffer.byteLength;
      entry.reads++;
      entry.read += buffer.byteLength;
      if (entry.pendingBytes >= FLUSH_BYTES) flush(ptyId, entry);
      else if (!entry.flushTimer) {
        const wait = entry.lastFlushAt + FLUSH_INTERVAL_MS - performance.now();
        if (wait <= 0) {
          const immediate = setImmediate(() => flush(ptyId, entry));
          entry.flushTimer = { cancel: () => clearImmediate(immediate) };
        } else {
          const timer = setTimeout(() => flush(ptyId, entry), wait);
          entry.flushTimer = { cancel: () => clearTimeout(timer) };
        }
      }
    };
    pty.onExit(({ exitCode, signal }) => {
      flush(ptyId, entry); // the program's last bytes precede its exit
      const exit = { exitCode, signal: signal || null };
      entry.info = { ...entry.info, alive: false, exit };
      emit('pty.exit', { ptyId, ...exit });
      tellLive();
      if (entry.killed) remove(ptyId);
      else if (entries.get(ptyId) === entry) {
        entry.expiry = setTimeout(() => remove(ptyId), DEAD_ENTRY_TTL_MS);
        entry.expiry.unref();
      }
      entry.resolveExit();
    });
    return { ptyId, read };
  };

  return {
    async spawn({ appSessionId, label, cwd, cols, rows, shell, args, command }, elsewhere = false) {
      refuseWhileClosing();
      const env = await environment;
      refuseWhileClosing(); // nothing has been made yet: the rest of the spawn runs without yielding
      const holder: Holder = { appSessionId: appSessionId as AppSessionId, chat: null };
      takeTab(holder, label);
      const program = shell ?? loginShell(env); // P5 O2 M8: $SHELL, else the passwd entry's, else the platform's default
      const pty = open([...IUTF8_WRAPPER, program, ...(args ?? LOGIN_ARGS)], { cwd, cols, rows, env });
      const { ptyId, read } = hold(pty, holder, { label, cwd, shell: program, cols, rows }, elsewhere);
      pty.onData((chunk: string | Buffer) => read(chunk as Buffer));
      // The tty buffers the command until the shell reads its input, whenever its startup files are done.
      if (command !== undefined) pty.write(`${command}\n`);
      return { ptyId, pid: pty.pid };
    },

    async spawnIn({ chat, label, cols, rows, folder }) {
      if ('refused' in folder) return { status: 'refused', reason: folder.refused };
      refuseWhileClosing();
      refuseDiscarded(chat, label);
      const env = await environment;
      const program = loginShell(env);
      const said = randomUUID();
      const { file, args, cwd } = await enter(folder, '/bin/sh', ['-c', SAYS_ENTERED, said, program, ...LOGIN_ARGS]);
      refuseWhileClosing(); // nothing has been made yet: from here to the pty nothing yields
      refuseDiscarded(chat, label);
      if ([...entering.values()].some((other) => other.chat === chat && other.label === label)) throw new Error(`this chat already has a live pty labelled ${label}`);
      takeTab(chatsHolder(chat), label);
      const pty = open([file, ...args], { cwd, cols, rows, env });
      let settle!: () => void;
      entering.set(pty, { chat, label, settled: new Promise<void>((resolve) => (settle = resolve)) });
      let late: ReturnType<typeof setTimeout> | undefined;
      const entered = await new Promise<PtyId | number | null>((resolve) => {
        late = setTimeout(() => {
          resolve(null);
          pty.kill('SIGKILL');
        }, ENTER_MS);
        let before: Buffer = Buffer.alloc(0);
        let read: ((chunk: Buffer) => void) | null = null;
        pty.onData((chunk: string | Buffer) => {
          if (read !== null) return read(chunk as Buffer);
          before = Buffer.concat([before, chunk as Buffer]);
          const at = before.indexOf(said);
          if (at < 0 || !entering.has(pty)) return;
          if (discarded.get(chat)?.includes(label) === false) return pty.kill('SIGKILL');
          const terminal = hold(pty, chatsHolder(chat), { label, cwd, shell: program, cols, rows }, true); // only another machine asks for one
          read = terminal.read;
          if (before.length > at + said.length) read(before.subarray(at + said.length));
          resolve(terminal.ptyId);
        });
        pty.onExit(({ exitCode }) => resolve(exitCode));
      });
      clearTimeout(late);
      entering.delete(pty);
      settle();
      if (typeof entered === 'string') return { status: 'started', ptyId: entered, pid: pty.pid, cwd };
      refuseWhileClosing();
      refuseDiscarded(chat, label);
      if (entered === ENTER_MOVED) return { status: 'refused', reason: 'replaced' };
      // It never got into the path, or never came back from it.
      return { status: 'refused', reason: await stat(cwd).then(() => 'unreadable', (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 'gone' : 'unreadable')) };
    },

    async listBefore({ chat }) {
      await Promise.all([...entering.values()].filter((start) => start.chat === chat).map(({ settled }) => settled)); // one starting now is told too
      const mine = [...entries.values()].filter((entry) => entry.holder.chat === chat);
      return { ptys: await Promise.all(mine.map(async (entry) => { const [{ process }, alone] = await Promise.all([foreground(entry), idle(entry)]); return { ...heldOf(entry), process, idle: alone }; })) };
    },

    handOver({ chat, appSessionId }) {
      if (!became.has(chat)) became.set(chat, appSessionId as AppSessionId);
      const mine = [...entries.values()].filter((entry) => entry.holder.chat === chat && (entry.holder.appSessionId === null || entry.holder.appSessionId === appSessionId));
      for (const entry of mine) entry.holder = { appSessionId: appSessionId as AppSessionId, chat };
      return { ptys: mine.map((entry) => entry.info.ptyId) };
    },

    async endBefore({ chat, keep }) {
      discarded.set(chat, keep);
      const mine = [...entries.entries()].filter(([, entry]) => entry.holder.chat === chat && entry.holder.appSessionId === null && !keep.includes(entry.info.label));
      await Promise.all(mine.map(([ptyId, entry]) => (entry.info.alive ? end(ptyId, entry, 'SIGHUP') : remove(ptyId))));
    },

    all() {
      const every = [...entries.values()];
      return { ptys: every.map(heldOf), elsewhere: every.filter((entry) => entry.elsewhere).map((entry) => entry.info.ptyId) };
    },

    starting: () => entering.size,

    write({ ptyId, data }) {
      live(ptyId).pty.write(data);
    },

    resize({ ptyId, cols, rows }) {
      const entry = live(ptyId);
      entry.pty.resize(cols, rows);
      entry.info = { ...entry.info, cols, rows };
    },

    kill({ ptyId, signal }) {
      const entry = get(ptyId);
      if (!entry.info.alive) {
        remove(ptyId);
        return Promise.resolve();
      }
      return end(ptyId, entry, signal ?? 'SIGHUP');
    },

    ack({ ptyId, offset }) {
      const entry = get(ptyId);
      step(ptyId, entry, { kind: 'ack', offset });
    },

    checkpoint({ ptyId, offset, state }) {
      const entry = get(ptyId);
      if (offset > entry.flow.total) console.warn(`[pty-host] clamped a checkpoint at ${offset} for ${ptyId} to the ${entry.flow.total} bytes emitted`);
      entry.checkpoint = { offset: Math.min(offset, entry.flow.total), state };
    },

    attach({ ptyId, credit = true }) {
      const entry = get(ptyId);
      flush(ptyId, entry); // nextOffset covers every byte read, and the renderer receives them as a live event
      if (credit) step(ptyId, entry, { kind: 'attach' }); // P5 O2 M4: a non-crediting reader leaves the credit where it is
      const replayFrom = Math.max(entry.checkpoint?.offset ?? 0, entry.ring.start);
      const [info] = infoOf(entry);
      if (info === undefined) throw new Error('no session has this pty yet'); // read over the link alone, by its `attachMetadata`
      return {
        info,
        checkpoint: entry.checkpoint,
        replay: entry.ring.since(replayFrom),
        replayFrom,
        nextOffset: entry.flow.total,
      };
    },

    list() {
      return { ptys: [...entries.values()].flatMap(infoOf) };
    },

    listFor({ appSessionId }) {
      return { ptys: [...entries.values()].filter((entry) => entry.holder.appSessionId === appSessionId).flatMap(infoOf) };
    },

    replay({ ptyId, from }) {
      const entry = get(ptyId);
      flush(ptyId, entry); // nextOffset covers every byte read; what was pending goes out as a live event below it
      const replayFrom = Math.max(from, entry.ring.start);
      return { replay: entry.ring.since(replayFrom), replayFrom, nextOffset: entry.flow.total };
    },

    attachMetadata(ptyId) {
      const entry = get(ptyId);
      flush(ptyId, entry);
      return { info: shownOf(entry), ringStart: entry.ring.start, nextOffset: entry.flow.total };
    },

    async foreground({ ptyId }) {
      return foreground(get(ptyId));
    },

    async idle({ ptyId }) {
      return { idle: await idle(get(ptyId)) };
    },

    async shutdown() {
      closing = true;
      onShutdown?.();
      for (const pty of entering.keys()) pty.kill('SIGKILL');
      const live = [...entries.values()].filter((entry) => entry.info.alive);
      const ended = await Promise.allSettled(live.map((entry) => end(entry.info.ptyId, entry, 'SIGHUP')));
      for (const [i, result] of ended.entries()) if (result.status === 'rejected') console.error(`[pty-host] ${live[i]!.info.ptyId} did not end at shutdown`, result.reason);
    },

    quiet() {
      return !closing && [...entries.values()].every((entry) => !entry.info.alive);
    },

    setEnvironment(next) {
      latestCapture = next;
      void next.then((env) => {
        if (latestCapture === next) environment = Promise.resolve(env);
      });
    },

    inspect(ptyId) {
      const entry = get(ptyId);
      return { flow: entry.flow, ringStart: entry.ring.start, reads: entry.reads, read: entry.read };
    },
  };
}

// One shared, bounded ladder per terminal. Success follows onExit's drain and table removal.
async function terminate(entry: PtyEntry, first: string): Promise<void> {
  const signals = first === 'SIGKILL' ? ['SIGKILL'] : first === 'SIGTERM' ? ['SIGTERM', 'SIGKILL'] : [first, 'SIGTERM', 'SIGKILL'];
  for (const signal of signals) {
    if (!entry.info.alive) return;
    entry.pty.kill(signal);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const exited = await Promise.race([
        entry.exited.then(() => true),
        new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), signal === 'SIGKILL' ? 1_000 : 300); }),
      ]);
      if (exited) return;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('pty did not exit after SIGKILL');
}
