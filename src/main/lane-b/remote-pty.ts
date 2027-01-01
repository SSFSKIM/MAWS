// Remote terminals (P5 O7 M3, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Acts, then streams", "The pty
// stream", "The terminal's machine"; Interfaces §J, §N): the panel's terminal for a session on another machine is a shell
// of that machine's pty host, driven from this app over the machine's RL2 link. The renderer keeps the local terminal's
// commands and events (`pty.spawn`, `pty.attach`, `pty.write`, `pty.ack`, `pty.data`, `pty.exit`, …); this half of
// remote lane B turns them into acts and a byte stream.
//
// - `pty.spawn`, `pty.attach`, `pty.kill` and `pty.listFor` are acts under the pty host's ledger (executor `pty-host`),
//   built from the command's input; step-up is the link's `if-asked`, so a non-owner with a `shell` grant confirms each.
// - A spawn or an attach that ran opens the pty's stream under its opId. The stream lives across the link's channels: one
//   lost with its channel is opened again on the next from its offsets, under the same act, asking nothing (so the link
//   moves a quiet terminal between its routes: streams.ts' `busy`); one refused or closed `unavailable` or `busy` is
//   opened again on a backoff, or on the next channel; one the endpoint closed `behind` (this app took too little of
//   its output) is opened again from its last offset once the renderer has taken what it was given; one whose act the
//   machine no longer knows (`unknown`) runs a fresh `pty.attach` (a non-owner confirms again). `removed` (the grant
//   withdrawn), `grade` and anything else end the terminal: the renderer hears `pty.exit` with no status (lost).
// - Output offsets are the pty host's. Every byte past what was already said goes to the renderer as `pty.data` at its
//   offset; a reopen whose ring had moved past that offset says its first bytes past a gap, which the renderer draws as
//   lost output. The renderer's `pty.ack` is the stream's credit refund: the endpoint sends no more than the renderer has
//   not yet taken, plus the stream's credit.
// - `pty.attach` answers as the local host does, `{info, checkpoint, replay, replayFrom, nextOffset}`: the stream opens
//   from this app's own checkpoint of the pty (`pty.checkpoint` is kept here, per pty, for the app's life; the machine
//   refuses a remote one), or from the ring's start on a new app run, and the answer waits for the ring's bytes up to the
//   stream's `nextOffset`. The renderer acknowledges nothing below that, so its credit goes back as it is answered.
// - Input is numbered per pty from zero in an `inputEpoch` minted once per adapter (an app run), so the machine drops a
//   resend and a new app run under the same device keys is never read as one. What the machine has not yet taken (its
//   refunds) is held here and sent again from its first offset on the next stream, which also names the end of what was
//   already sent (`inputSent`). Resend only if the machine vouches for the epoch; otherwise let go of the whole
//   batch, since writing just the tail might execute a different command.
// - Input waits for a machine that doesn't answer for 5 s (`keysKeptMs`), counted from the channel's loss, or from the
//   machine's last taking of some or the oldest it left untaken where that is earlier. Then all of it the machine hasn't
//   taken is let go (a part of a command alone would be worse than none): a new stream names the offsets past it, which
//   also retires what an open one had queued. What was sent among it is neither sent again nor known to have arrived.
//   `pty.write` is refused `KEYS_NOT_TAKEN` until the machine answers; `pty.keys` tells the page both. Closed `behind` is
//   this app's own delay, and its input waits as long as that takes while there is a channel.
// - Resize is a stream control. The latest geometry is sent again on every stream (one in flight may die with its
//   channel; the pty takes a size it has as nothing).
// - A pty's exit closes its stream `exit` after its output: the stream is opened once more from its end to read the exit
//   status from the pty's info, said as `pty.exit`.
// - `pty.hostState` of an RL2 machine is its link's state: `ready` while the link is up, else `starting`, said again as an
//   event at each change of the link's state once asked.
// - RW9 F5 (docs/protocol/folder-binding.md, "Terminals"): `pty.spawnIn` starts one in a folder no session is in and streams
//   it as a spawn does; `pty.listBefore`, `pty.handOver` and `pty.endBefore` are acts of the same ledger. A terminal's stream, its input's
//   offsets and its checkpoint go by the pty's id, so none of them notices that a session has taken it over.
import { randomBytes } from 'node:crypto';
import { ipcError, type IpcErrorCode } from '@shared/ipc/errors';
import type { CommandName, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import type { HostState } from '@shared/ipc/schema/common';
import { PtyHeldSchema, PtyInfoSchema, PtyOpAttachSchema, type PtyCheckpoint, type PtyExit, type PtyId } from '@shared/ipc/schema/pty';
import type { MachineRef } from '@shared/machine/ref';
import type { ActHandle, ActOutcome, RemoteLink, RemoteStream, StreamOpened } from '../machines/remote/link';
import { KEYS_FULL, KEYS_KEPT_MS, KEYS_NOT_TAKEN, KEYS_TOO_LARGE, REMOTE_INPUT_MAX } from '@shared/machine/keys-away';
import { refusalError } from '../machines/remote/dispatch';
import { ownerOf, type Retry } from '../machines/remote/owner';
import { outcomeAsResult, pendingResult } from './remote-outcomes';

export interface RemotePtyTiming {
  /** A terminal's stream refused or closed for now (`unavailable`, `busy`) opens again after these, doubling. */
  streamRetryMs: readonly [number, number];
  /** The most input held for the machine (sent and not yet taken, or waiting for a stream) before a write is refused. */
  inputHeldMax: number;
  /** How long input waits for a machine that doesn't answer. */
  keysKeptMs: number;
}
export const REMOTE_PTY_TIMING: RemotePtyTiming = { streamRetryMs: [1000, 30_000], inputHeldMax: REMOTE_INPUT_MAX, keysKeptMs: KEYS_KEPT_MS };

/** The pty acts §L offers, each under the pty host's ledger. */
export const PTY_ACTS: ReadonlySet<CommandName> = new Set<CommandName>(['pty.spawn', 'pty.attach', 'pty.kill', 'pty.listFor', 'pty.spawnIn', 'pty.listBefore', 'pty.handOver', 'pty.endBefore']);
/** What the terminal's renderer sends that rides its stream, or stays here (a checkpoint). */
export const PTY_STREAM_COMMANDS: ReadonlySet<CommandName> = new Set<CommandName>(['pty.write', 'pty.resize', 'pty.ack', 'pty.checkpoint']);
/** Every `pty.*` name this half takes for an RL2 machine. */
export const PTY_NAMES: ReadonlySet<CommandName> = new Set<CommandName>([...PTY_ACTS, ...PTY_STREAM_COMMANDS, 'pty.hostState']);

export interface RemotePtyDeps {
  remote(machine: MachineRef): RemoteLink | null;
  emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  /** The act's outcome, or `pending` at `deadline` once a copy went out (remote.ts's). */
  bounded(handle: ActHandle, deadline: number): Promise<ActOutcome | 'pending'>;
  /** An act answers the renderer by then. */
  pendingMs: number;
  timing: RemotePtyTiming;
  now(): number;
  log(line: string): void;
}

export interface RemotePty {
  dispatch(link: RemoteLink, name: CommandName, fields: Record<string, unknown>): Promise<CommandResult<CommandName>>;
  /** The roster changed: a pty whose link is no longer the machine's ends. */
  linksChanged(): void;
  stop(): void;
}

type RingOpened = NonNullable<StreamOpened['pty']>;
/** A renderer's attach, waiting for the ring's bytes up to the stream's `nextOffset`. */
type Attach = { from: number; ring: RingOpened | null; chunks: Uint8Array[]; at: number; answer(result: CommandResult<CommandName>): void };
type Pty = {
  machine: MachineRef;
  link: RemoteLink;
  ptyId: string;
  /** The act the stream opens under. */
  op: string;
  stream: RemoteStream | null;
  /** Bumped at each stream, so a closed stream's sink is not heard. */
  serial: number;
  /** The current stream answered `streamOpened`. */
  live: boolean;
  phase: 'streaming' | 'behind' | 'exiting' | 'ended';
  /** The next output offset not yet said to the renderer. */
  next: number;
  /** `next` when the current stream opened: a stream closed `behind` having said nothing opens again on the backoff. */
  openedAt: number;
  /** The output offset up to which the current stream's credit went back. */
  credited: number;
  /** The furthest offset the renderer acknowledged. */
  rendered: number;
  /** This epoch's next input offset; `held` is the input the machine hasn't taken, `[inputNext - heldBytes, inputNext)`. */
  inputNext: number;
  held: Uint8Array[];
  heldBytes: number;
  /** High-water mark of input handed to the channel in this epoch, not what waits for stream credit. */
  inputSent: number;
  /** Since when input is held: its oldest, or the machine's last taking of some. */
  heldSince: number | null;
  /** Since when no stream is open though one is wanted. */
  closedSince: number | null;
  /** The next stream waits for a backlog of output (`behind`), not for the machine: only a lost channel counts against it. */
  backlog: boolean;
  /** Whether input is taken; its next check while the machine owes an answer. */
  taking: boolean;
  check: ReturnType<typeof setTimeout> | null;
  /** The latest geometry the renderer asked for: sent on every stream, since one in flight may die with its channel. */
  geometry: { cols: number; rows: number } | null;
  attach: Attach | null;
  /** Its next stream, after one refused or closed for now. */
  again: Retry;
  exitSaid: boolean;
};

const failure = (code: IpcErrorCode, message: string, issues?: unknown): CommandResult<CommandName> => ({ ok: false, error: ipcError(code, message, issues) });
const ok = (value: unknown): CommandResult<CommandName> => ({ ok: true, value }) as CommandResult<CommandName>;
const concat = (chunks: Uint8Array[]): Uint8Array => (chunks.length === 1 ? chunks[0] : new Uint8Array(Buffer.concat(chunks)));
/** RW9 F5: a chat's terminal, in the chat's own word where a session's names it. */
const asSessions = (info: unknown): unknown => {
  const before = PtyHeldSchema.safeParse(info);
  if (!before.success) return info;
  const { chat, ...held } = before.data;
  return { ...held, appSessionId: held.appSessionId ?? chat };
};
/** Whether the current channel's peer lists no `rl2.streams`; while no channel is current the act and its stream wait. */
const lacksStreams = (link: RemoteLink) => link.peerCapabilities()?.includes('rl2.streams') === false;

export function createRemotePty(deps: RemotePtyDeps): RemotePty {
  /** This app run's input epoch: 16 random bytes, base64url. */
  const epoch = randomBytes(16).toString('base64url');
  const ptys = new Map<string, Pty>();
  /** The renderer's checkpoints, per pty, for the app's life. */
  const checkpoints = new Map<string, PtyCheckpoint>();
  const watched = new Map<RemoteLink, () => void>();
  /** Since when a link has no channel. */
  const lostAt = new WeakMap<RemoteLink, number>();
  const revisions = new Map<MachineRef, number>();
  let stopped = false;
  const keyOf = (machine: MachineRef, ptyId: string) => `${machine}\n${ptyId}`;
  const log = (pty: Pty, line: string) => deps.log(`lane B: terminal ${pty.ptyId} on ${pty.link.name}: ${line}`);

  // ---- The pty host's state ------------------------------------------------------------------------------------------

  const hostState = (link: RemoteLink): HostState => ({ state: link.state() === 'up' ? 'ready' : 'starting', pid: null, restarts: 0, revision: revisions.get(link.machine) ?? 1 });

  function watch(link: RemoteLink): void {
    if (watched.has(link)) return;
    let last = hostState(link).state;
    watched.set(
      link,
      link.onState(() => {
        const state = hostState(link).state;
        if (state === last || stopped) return;
        last = state;
        revisions.set(link.machine, (revisions.get(link.machine) ?? 1) + 1);
        deps.emit(link.machine, 'pty.hostState', hostState(link));
      }),
    );
    // the channel's own life: `onState` says a loss only after the grace
    link.onChannel((event) => {
      const its = [...ptys.values()].filter((pty) => pty.link === link && pty.phase !== 'ended');
      if (event === 'lost') {
        lostAt.set(link, deps.now());
        return its.forEach(weigh);
      }
      const late = its.filter(overdue);
      lostAt.delete(link);
      for (const pty of its) answered(pty, late.includes(pty));
    });
  }

  // ---- A pty's stream ------------------------------------------------------------------------------------------------

  /** The pty's entry for a spawn or an attach that ran under `op`: made, or taken up again (its epoch's offsets kept). */
  function bind(link: RemoteLink, ptyId: string, op: string): Pty {
    const key = keyOf(link.machine, ptyId);
    const again = ownerOf(link).retry({ backoffMs: deps.timing.streamRetryMs });
    let pty = ptys.get(key);
    if (pty === undefined) {
      pty = { machine: link.machine, link, ptyId, op, stream: null, serial: 0, live: false, phase: 'streaming', next: 0, openedAt: 0, credited: 0, rendered: 0, inputNext: 0, held: [], heldBytes: 0, inputSent: 0, heldSince: null, closedSince: null, backlog: false, taking: true, check: null, geometry: null, attach: null, again, exitSaid: false };
      ptys.set(key, pty);
    }
    pty.again.stop();
    Object.assign(pty, { link, op, phase: 'streaming', exitSaid: false, again });
    return pty;
  }

  function open(pty: Pty, from: number): void {
    pty.again.stop();
    pty.stream?.close();
    const serial = ++pty.serial;
    pty.live = false;
    pty.openedAt = pty.next;
    pty.closedSince ??= deps.now();
    if (pty.backlog) {
      pty.backlog = false;
      if (pty.heldSince !== null) pty.heldSince = deps.now(); // it waited for the backlog, not for the machine
    }
    if (pty.taking && overdue(pty)) letGo(pty); // before the offsets are named
    const mine = () => serial === pty.serial;
    // Input is sent in order and refunded only once sent, so the first unrefunded offset never passes the end of what
    // was sent. An open that broke it would be malformed to the machine, which ends the whole channel: were it ever
    // broken, it is said and the end of what was sent taken as that offset (input stays at most once).
    const inputFrom = pty.inputNext - pty.heldBytes;
    if (inputFrom > pty.inputSent) {
      log(pty, `its first unrefunded input offset ${inputFrom} is past the end of what was sent, ${pty.inputSent}: a bug; the open names ${inputFrom} for both`);
      pty.inputSent = inputFrom;
    }
    pty.stream = pty.link.openStream(
      { kind: 'pty', op: pty.op, pty: { ptyId: pty.ptyId, from, inputEpoch: epoch, inputFrom, inputSent: pty.inputSent } },
      {
        opened: (opened) => mine() && onOpened(pty, opened),
        data: (offset, bytes) => mine() && onData(pty, offset, bytes),
        going: () => mine() && pty.taking && overdue(pty) && passOver(pty),
        sending: (end) => {
          if (!mine() || !pty.taking) return false;
          if (overdue(pty)) {
            // Don't re-enter the channel's scheduler from inside its current turn.
            queueMicrotask(() => mine() && passOver(pty));
            return false;
          }
          pty.inputSent = Math.max(pty.inputSent, end); // a resend may have less credit than its predecessor
          return true;
        },
        credit: (bytes) => mine() && taken(pty, bytes),
        closed: (reason) => mine() && onClosed(pty, reason),
      },
    );
    if (mine()) weigh(pty);
  }

  // ---- Input for a machine that doesn't answer ------------------------------------------------------------------------

  /** Since when the machine owes an answer; null while it owes none. */
  function owes(pty: Pty): number | null {
    if (pty.phase === 'exiting' || pty.phase === 'ended') return null;
    const lost = lostAt.get(pty.link) ?? null;
    const since = pty.backlog ? [lost] : [lost, pty.closedSince, pty.heldSince];
    return since.reduce((first, at) => (at !== null && (first === null || at < first) ? at : first), null);
  }
  const overdue = (pty: Pty): boolean => {
    const since = owes(pty);
    return since !== null && deps.now() - since >= deps.timing.keysKeptMs;
  };

  /** Lets go of the input once the machine is overdue, else looks again when it would be. */
  function weigh(pty: Pty): void {
    if (pty.check !== null) clearTimeout(pty.check);
    pty.check = null;
    const since = owes(pty);
    if (since === null || !pty.taking || stopped) return;
    if (overdue(pty)) return passOver(pty);
    pty.check = setTimeout(() => weigh(pty), since + deps.timing.keysKeptMs - deps.now());
    pty.check.unref?.();
  }

  function letGo(pty: Pty, why = `the machine hasn’t answered for ${deps.timing.keysKeptMs} ms`): void {
    const bytes = pty.heldBytes;
    pty.taking = false;
    dropHeld(pty);
    if (bytes > 0) log(pty, `${bytes} bytes of input let go: ${why}`);
    deps.emit(pty.machine, 'pty.keys', { ptyId: pty.ptyId as PtyId, taken: false, letGo: bytes > 0 });
  }

  /** Lets go, and opens the stream again where one stands: it names the offsets of what was let go, or has some of it queued. */
  function passOver(pty: Pty): void {
    const held = pty.heldBytes > 0;
    letGo(pty);
    if (held && pty.stream !== null) reopen(pty);
  }

  /** The machine answers: what waits from here on waits anew. `late`: it was overdue (a timer may run late), so what waited is let go first. */
  function answered(pty: Pty, late: boolean): void {
    if (late && pty.taking) passOver(pty);
    const now = deps.now();
    if (pty.closedSince !== null) pty.closedSince = now;
    if (pty.heldSince !== null) pty.heldSince = now;
    if (!pty.taking) {
      pty.taking = true;
      deps.emit(pty.machine, 'pty.keys', { ptyId: pty.ptyId as PtyId, taken: true, letGo: false });
    }
    weigh(pty);
  }

  /** The held input is dropped: what was never sent gives its offsets back (the machine wrote nothing past `inputSent`), so the next stream opens with `inputFrom` = `inputSent`. */
  function dropHeld(pty: Pty): void {
    pty.held = [];
    pty.heldBytes = 0;
    pty.heldSince = null;
    pty.inputNext = pty.inputSent;
  }

  /** Opened again: from the attach's start while one waits for its ring, else from what was said. */
  const reopen = (pty: Pty) => open(pty, pty.attach?.from ?? pty.next);

  function onOpened(pty: Pty, opened: StreamOpened): void {
    if (pty.inputNext - pty.heldBytes < pty.inputSent && !opened.pty?.inputKnown) {
      letGo(pty, 'the machine can’t confirm earlier input');
      return reopen(pty);
    }
    pty.live = true;
    const { serial } = pty;
    answered(pty, overdue(pty));
    if (serial !== pty.serial) return; // opened again past what was let go
    pty.closedSince = null;
    weigh(pty);
    const ring = opened.pty ?? null;
    pty.credited = ring?.ringStart ?? pty.next;
    if (pty.phase === 'exiting') {
      // the exit's status, read from the pty's info at its end
      sayExit(pty, (ring?.info as { exit?: PtyExit | null } | undefined)?.exit ?? null);
      return end(pty, null);
    }
    if (pty.attach !== null && ring !== null) Object.assign(pty.attach, { ring, chunks: [], at: ring.ringStart });
    if (pty.heldBytes > 0) {
      pty.stream!.send(concat(pty.held));
      pty.heldSince = deps.now();
      weigh(pty);
    }
    if (pty.geometry !== null) pty.stream!.control({ resize: pty.geometry }); // idempotent: the pty takes the size it has
    finishAttach(pty);
  }

  function onData(pty: Pty, offset: number, bytes: Uint8Array): void {
    const ring = pty.attach?.ring ?? null;
    if (ring !== null && offset === pty.attach!.at && offset < ring.nextOffset) {
      const take = bytes.subarray(0, Math.min(bytes.byteLength, ring.nextOffset - offset));
      pty.attach!.chunks.push(take);
      pty.attach!.at += take.byteLength;
    }
    say(pty, offset, bytes, ring?.nextOffset);
    finishAttach(pty);
  }

  /** The bytes past what was said, as `pty.data` at their offsets, cut at an attach's `nextOffset` (the renderer drops a chunk that starts below it). */
  function say(pty: Pty, offset: number, bytes: Uint8Array, boundary: number | undefined): void {
    const end = offset + bytes.byteLength;
    if (end <= pty.next) return;
    const start = Math.max(offset, pty.next);
    const cuts = boundary !== undefined && start < boundary && boundary < end ? [start, boundary, end] : [start, end];
    pty.again.reset(); // progress: the backoff starts over (an open that only closes again keeps doubling)
    for (let i = 0; i + 1 < cuts.length; i++) deps.emit(pty.machine, 'pty.data', { ptyId: pty.ptyId as PtyId, offset: cuts[i], data: bytes.slice(cuts[i] - offset, cuts[i + 1] - offset) });
    pty.next = end;
  }

  function finishAttach(pty: Pty): void {
    const attach = pty.attach;
    if (attach === null || attach.ring === null || attach.at < attach.ring.nextOffset) return;
    pty.attach = null;
    const { info, ringStart, nextOffset } = attach.ring;
    const parsed = PtyInfoSchema.safeParse(asSessions(info));
    if (!parsed.success) return attach.answer(failure('internal', `pty.attach: ${pty.link.name} described the terminal in a form this app can’t read`));
    attach.answer(ok({ info: parsed.data, checkpoint: checkpoints.get(keyOf(pty.machine, pty.ptyId)) ?? null, replay: concat(attach.chunks.length > 0 ? attach.chunks : [new Uint8Array(0)]), replayFrom: ringStart, nextOffset }));
    // The renderer acknowledges nothing the attach gave it: its credit goes back now.
    pty.rendered = Math.max(pty.rendered, nextOffset);
    refund(pty, nextOffset);
  }

  /** The credit of the current stream's output up to `offset` goes back. */
  function refund(pty: Pty, offset: number): void {
    const to = Math.min(offset, pty.next);
    if (!pty.live || to <= pty.credited) return;
    pty.stream!.credit(to - pty.credited);
    pty.credited = to;
  }

  /** The machine took `bytes` of the held input (written, or dropped as a resend). */
  function taken(pty: Pty, bytes: number): void {
    if (bytes < pty.heldBytes && overdue(pty)) return passOver(pty);
    let left = Math.min(bytes, pty.heldBytes);
    pty.heldBytes -= left;
    pty.heldSince = pty.heldBytes > 0 ? deps.now() : null;
    weigh(pty);
    while (left > 0) {
      const head = pty.held[0];
      if (head.byteLength <= left) {
        pty.held.shift();
        left -= head.byteLength;
      } else {
        pty.held[0] = head.subarray(left);
        left = 0;
      }
    }
  }

  function onClosed(pty: Pty, reason: string): void {
    pty.stream = null;
    pty.live = false;
    if (pty.phase === 'ended') return;
    pty.closedSince ??= deps.now();
    const usable = !stopped && deps.remote(pty.machine) === pty.link && pty.link.ended() === null;
    switch (reason) {
      case 'input-unknown':
        letGo(pty, 'the machine can’t confirm earlier input');
        return usable ? reopen(pty) : end(pty, reason);
      case 'carrier':
        return usable ? reopen(pty) : end(pty, reason);
      case 'behind':
        // An attach collects its ring again from its start, and a stream that said nothing new opens again on the
        // backoff (which starts over only when output is said): neither can loop tighter than it.
        pty.backlog = true;
        pty.closedSince = null;
        if (pty.attach !== null || pty.next === pty.openedAt) return later(pty);
        log(pty, 'behind: opened again from its last offset once the renderer has taken what it was given');
        pty.phase = 'behind';
        return caughtUp(pty);
      case 'exit':
        if (pty.phase === 'exiting') return end(pty, null);
        pty.phase = 'exiting';
        return usable ? reopen(pty) : end(pty, null);
      case 'unknown':
        return pty.phase === 'exiting' || !usable ? end(pty, reason) : void renew(pty);
      case 'unavailable':
      case 'busy':
      case 'closed':
        return usable ? later(pty) : end(pty, reason);
      default:
        return end(pty, reason);
    }
  }

  const later = (pty: Pty) => pty.again.later(() => reopen(pty));

  function caughtUp(pty: Pty): void {
    if (pty.phase !== 'behind' || pty.rendered < pty.next) return;
    pty.phase = 'streaming';
    reopen(pty);
  }

  /** The machine forgot the act the stream opened under: a fresh attach (a non-owner confirms it), and the stream under it. */
  async function renew(pty: Pty): Promise<void> {
    log(pty, 'its act is no longer known to the machine: attaching again');
    const deadline = deps.now() + deps.pendingMs;
    const handle = pty.link.act({ action: 'pty.attach', args: { ptyId: pty.ptyId }, executor: 'pty-host', sendBy: deadline, late: true }); // shows a shell that runs; no press
    const outcome = await deps.bounded(handle, deadline);
    if (pty.phase === 'ended' || pty.stream !== null) return;
    if (outcome === 'pending' || outcome.state !== 'done') return end(pty, 'unknown');
    pty.op = handle.opId;
    reopen(pty);
  }

  function sayExit(pty: Pty, exit: PtyExit | null): void {
    if (pty.exitSaid || stopped) return;
    pty.exitSaid = true;
    deps.emit(pty.machine, 'pty.exit', { ptyId: pty.ptyId as PtyId, exitCode: exit?.exitCode ?? null, signal: exit?.signal ?? null });
  }

  /** No more streams: the renderer hears the exit (with no status, lost, unless one was read), the held input is dropped. */
  function end(pty: Pty, reason: string | null): void {
    if (pty.phase === 'ended') return;
    pty.phase = 'ended';
    pty.again.stop();
    pty.serial += 1;
    pty.stream?.close();
    pty.stream = null;
    pty.live = false;
    if (pty.check !== null) clearTimeout(pty.check);
    pty.check = null;
    pty.taking = true; // it is gone, which says enough
    pty.closedSince = null;
    pty.backlog = false;
    dropHeld(pty); // a terminal bound again goes on in the same epoch from there
    if (reason !== null) log(pty, `ended (${reason})`);
    sayExit(pty, null);
    const attach = pty.attach;
    pty.attach = null;
    attach?.answer(reason === 'removed' || reason === 'grade' ? refusalError('pty.attach', pty.link.name, { code: reason }) : failure('host_unavailable', `pty.attach: the terminal on ${pty.link.name} can’t be reached (${reason ?? 'exit'})`));
  }

  // ---- Commands ------------------------------------------------------------------------------------------------------

  /** An act of the pty host's ledger, to its outcome or the pending bound. */
  async function act(link: RemoteLink, name: CommandName, args: Record<string, unknown>): Promise<{ handle: ActHandle; outcome: ActOutcome } | CommandResult<CommandName>> {
    const deadline = deps.now() + deps.pendingMs;
    // Late is as good as now for all but a start: a list and an attach only show what runs, a hand-over follows its chat's
    // start, and an end is of the shells it names, which would else run on.
    const starts = name === 'pty.spawn' || name === 'pty.spawnIn';
    const handle = link.act({ action: name, args, executor: 'pty-host', sendBy: deadline, ...(!starts && { late: true as const }) });
    const outcome = await deps.bounded(handle, deadline);
    if (outcome === 'pending') return pendingResult(name, link.name);
    return { handle, outcome };
  }

  async function spawn(link: RemoteLink, name: 'pty.spawn' | 'pty.spawnIn', fields: Record<string, unknown>): Promise<CommandResult<CommandName>> {
    if (lacksStreams(link)) return refusalError(name, link.name, { code: 'not-offered' });
    const ran = await act(link, name, fields);
    if ('ok' in ran) return ran;
    const result = outcomeAsResult(name, link.name, ran.outcome);
    const { ptyId } = result.ok ? (result.value as { ptyId?: string }) : {}; // none: the folder was refused
    if (ptyId !== undefined) open(bind(link, ptyId, ran.handle.opId), 0);
    return result;
  }

  async function attach(link: RemoteLink, ptyId: string): Promise<CommandResult<CommandName>> {
    if (lacksStreams(link)) return refusalError('pty.attach', link.name, { code: 'not-offered' });
    const ran = await act(link, 'pty.attach', { ptyId });
    if ('ok' in ran) return ran;
    if (ran.outcome.state !== 'done') return outcomeAsResult('pty.attach', link.name, ran.outcome);
    if (!PtyOpAttachSchema.safeParse(ran.outcome.result).success) return failure('internal', `pty.attach: ${link.name} answered in a form this app can’t read`);
    const pty = bind(link, ptyId, ran.handle.opId);
    pty.attach?.answer(failure('internal', 'pty.attach: another attach of this terminal took its place'));
    const from = checkpoints.get(keyOf(link.machine, ptyId))?.offset ?? 0;
    // The ring's bytes wait the act's bound again (`pendingMs`, REMOTE_ACT_PENDING_MS in lane B), so a whole attach, act
    // then replay, answers within twice it: REMOTE_ATTACH_PENDING_MS (src/shared/machine/remote-pending.ts), which the
    // renderer's re-adoption waits above
    const replayMs = deps.pendingMs;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pty.attach !== waiting) return;
        pty.attach = null;
        resolve(failure('timeout', `pty.attach: ${link.name} didn’t send the terminal’s output in time`));
      }, replayMs);
      const waiting: Attach = { from, ring: null, chunks: [], at: from, answer: (result) => (clearTimeout(timer), resolve(result)) };
      pty.attach = waiting;
      open(pty, from);
    });
  }

  function attached(link: RemoteLink, fields: Record<string, unknown>): Pty | null {
    const pty = ptys.get(keyOf(link.machine, String(fields.ptyId)));
    return pty === undefined || pty.phase === 'ended' ? null : pty;
  }
  const notAttached = (name: string, link: RemoteLink) => failure('host_unavailable', `${name}: the terminal on ${link.name} isn’t attached in this app`);

  async function run(link: RemoteLink, name: CommandName, fields: Record<string, unknown>): Promise<CommandResult<CommandName>> {
    watch(link);
    switch (name) {
      case 'pty.hostState':
        return ok(hostState(link));
      case 'pty.spawn':
      case 'pty.spawnIn':
        return spawn(link, name, fields);
      case 'pty.attach':
        return attach(link, String(fields.ptyId));
      case 'pty.kill':
      case 'pty.listFor':
      case 'pty.listBefore':
      case 'pty.handOver':
      case 'pty.endBefore': {
        const ran = await act(link, name, fields);
        return 'ok' in ran ? ran : outcomeAsResult(name, link.name, ran.outcome);
      }
      case 'pty.checkpoint':
        checkpoints.set(keyOf(link.machine, String(fields.ptyId)), { offset: fields.offset as number, state: fields.state as string });
        return ok(undefined);
      case 'pty.write': {
        const pty = attached(link, fields);
        if (pty === null) return notAttached(name, link);
        const data = String(fields.data);
        if (!data) return ok(undefined);
        weigh(pty); // a timer that ran late lets nothing late through
        if (!pty.taking) return failure('host_unavailable', `pty.write: ${link.name} doesn’t answer`, KEYS_NOT_TAKEN);
        const size = Buffer.byteLength(data, 'utf8');
        if (size > deps.timing.inputHeldMax) return failure('host_unavailable', 'pty.write: input too large', KEYS_TOO_LARGE);
        if (pty.heldBytes + size > deps.timing.inputHeldMax) return failure('host_unavailable', `pty.write: too much input is waiting for ${link.name}`, KEYS_FULL);
        const bytes = new Uint8Array(Buffer.from(data, 'utf8'));
        pty.heldSince ??= deps.now();
        pty.held.push(bytes);
        pty.heldBytes += bytes.byteLength;
        pty.inputNext += bytes.byteLength;
        weigh(pty);
        if (pty.live) pty.stream!.send(bytes);
        return ok(undefined);
      }
      case 'pty.resize': {
        const pty = attached(link, fields);
        if (pty === null) return notAttached(name, link);
        pty.geometry = { cols: fields.cols as number, rows: fields.rows as number };
        if (pty.live) pty.stream!.control({ resize: pty.geometry });
        return ok(undefined);
      }
      case 'pty.ack': {
        const pty = attached(link, fields);
        if (pty === null) return ok(undefined); // an ack of a terminal gone is nothing to give back
        pty.rendered = Math.max(pty.rendered, fields.offset as number);
        refund(pty, pty.rendered);
        caughtUp(pty);
        return ok(undefined);
      }
      default:
        return failure('internal', `${name}: not a terminal command`);
    }
  }

  return {
    dispatch: (link, name, fields) => run(link, name, fields),
    linksChanged() {
      for (const pty of ptys.values()) if (deps.remote(pty.machine) !== pty.link) end(pty, 'closed');
      for (const [link, off] of [...watched]) {
        if (deps.remote(link.machine) === link) continue;
        off();
        watched.delete(link);
      }
    },
    stop() {
      stopped = true;
      for (const pty of ptys.values()) end(pty, null);
      for (const off of watched.values()) off();
      watched.clear();
    },
  };
}
