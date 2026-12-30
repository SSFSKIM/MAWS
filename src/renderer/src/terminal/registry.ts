// The terminal registry (C9 Interfaces *Terminal registry and store*): one per page, the only subscriber of
// `pty.data`, and the owner of every terminal's renderer, container and pty identity. A terminal lives here, not in
// React, so switching tabs, closing the panel or switching sessions under a pinned tab never re-creates the emulator
// (Residue *Persistence*). It carries the renderer side of flow control (coalesced acks, the hidden throttle), the
// claim-before-request dispatch that makes reattaching gapless, boundary-safe checkpoints (Residue *Reattach
// checkpoint*), the key filter and the ⌘ rule for links, the WebGL budget, lifecycle (lost on a host crash, respawn,
// close) and theme pushes. P5 O2 M4: a running terminal waits through the pty host's `restarting` and reattaches when the
// host is `ready` again as the same process (a socket-mode host whose link closed); another pid, or `crashed`, ends it.
// P5 O7 M3 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The terminal's machine"): a terminal of another
// machine's session lists that session's ptys through `pty.listFor` (an act, so a non-owner confirms each list: the answer
// is kept per session until a spawn or an exit there), reads its readiness from that machine's `pty.hostState`, asked
// through its link, routes its links through the page's forwarder (a loopback link opens forwarded in the in-app browser),
// and draws "[output lost]" where the stream skipped bytes the machine's ring no longer had.
// RW9 F5 (docs/protocol/folder-binding.md, "Terminals"): a terminal says its machine itself. A chat that hasn't started has
// an id of this Mac's, and its terminals may run on another machine, held there under the chat's word (`chat`) until the
// session takes them over (`handedOver`): the pty, the screen and what is typed go on, and only the names change. A start
// on another machine that wasn't answered may have run, so the next one looks for the shell under the tab's label first.
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandResult, EventPayload, HostState, IpcError, MawsBridge, PtyAttach, PtyBefore, PtyExit, PtyId, PtyInfo } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { inputRefusal, REMOTE_INPUT_MAX } from '@shared/machine/keys-away';
import { workingFolder } from '@shared/sessions/working-folder';
import { goneNow } from '../sessions/gone-folder';
import { useSessions } from '../stores/sessions';
import { CHECKPOINT_LAG_BYTES } from '@shared/terminal/output-window';
import type * as z from 'zod';
import { ipc } from '../ipc/client';
import { runAction } from '../keymap/actions-runtime';
import { useSettings } from '../stores/settings';
import {
  ACK_COALESCE_BYTES,
  ACK_COALESCE_MS,
  CHECKPOINT_QUIESCENCE_MS,
  HIDDEN_ACK_BYTES_PER_TICK,
  HIDDEN_ACK_TICK_MS,
  PENDING_BYTES,
  RESIZE_DEBOUNCE_MS,
  SCROLLBACK_LINES,
  WEBGL_BUDGET,
} from './constants';
import { terminalKeyFilter } from './keys';
import { endedBefore, endThere, forgive, oweEnd, type OwedEnd } from './owed-ends';
import { sessionHolder, type Holder, type StartIn } from './machine';
import { createRenderer, type Acceleration, type RendererOptions, type TerminalFont, type TerminalRenderer, type TerminalTheme } from './renderer';
import { alignReplay, atBoundary, checkpointState, INITIAL_STREAM, resizedStream, trackStream, type StreamState } from './replay';
import { readDocumentFont, readDocumentTheme } from './theme';

export type TerminalId = string & z.$brand<'TerminalId'>; // renderer-assigned; survives "New terminal" (a new pty under the same tab)
export type TerminalStatus = 'starting' | 'running' | 'exited' | 'lost';

export interface TerminalInfo {
  id: TerminalId;
  appSessionId: AppSessionId;
  machine: MachineRef; // where it runs; never read from the id
  chat: string | null; // RW9 F5: the word its machine holds it under while no session has it
  label: string;
  cwd: string;
  ptyId: PtyId | null;
  pid: number | null;
  status: TerminalStatus;
  exit: PtyExit | null;
  title: string | null;
  acceleration: Acceleration;
  visible: boolean;
  reconnect: 'exact' | 'lossy' | null; // which reattach path ran after a reload; null for a terminal this page spawned
  error: string | null; // why the terminal could not start (spawn or renderer failure), for the tool's bar
  keysAway: 'none' | 'let-go' | 'resumed' | null; // resumed: a dropped batch still needs its notice until the next accepted input
  inputRefusal: ReturnType<typeof inputRefusal>;
}

export interface TerminalHandle {
  readonly info: TerminalInfo;
  readonly renderer: TerminalRenderer | null; // null until the renderer is created (creation is async)
  readonly container: HTMLElement;
}

// A pty `adopt` claimed: its handle exists under the pty's label; `attached` answers once the screen is restored.
export interface Adopting {
  label: string;
  id: TerminalId;
  attached: Promise<TerminalId | null>;
}

export type { Holder, StartIn };

/** What `onInput` tells of the person's typing: that something left, that it ends a line, and that the host took that. */
export type TypedInput = 'typed' | 'return' | 'sent';
/** Whether the input sends a line: a Return, but not one inside a bracketed paste, which the shell only shows. */
// eslint-disable-next-line no-control-regex -- the paste's own delimiters
const endsLine = (data: string): boolean => /[\r\n]/.test(data.replace(/\x1b\[200~[\s\S]*?\x1b\[201~/g, ''));

export interface TerminalInit {
  appSessionId: AppSessionId;
  holder?: Holder; // RW9 F5: absent, the session's own
  label: string;
  cwd: string;
  command?: string; // written to the shell after its first spawn (C10's attach path)
}

export interface RegistryDeps {
  ipc: MawsBridge;
  createRenderer(opts: RendererOptions): Promise<TerminalRenderer>;
  readTheme(): TerminalTheme;
  readFont(): TerminalFont;
  runAction(id: 'tab.next' | 'tab.previous'): void;
  webglBudget?: number;
}

type Held = { kind: 'data'; offset: number; data: Uint8Array } | { kind: 'exit'; exit: PtyExit };

// What a terminal writes where its stream skipped bytes (a remote stream reopened past the ring's start): the pen reset,
// then a dim line, so the reader sees that something is missing between the output above and below.
export const OUTPUT_LOST = '\x1b[0m\r\n\x1b[2m[output lost]\x1b[22m\r\n';

// A page's answer for a link out of a terminal: true when it took the link (a loopback link of another machine's session,
// opened forwarded in the in-app browser), false to let the terminal open it as any link.
export type LinkForwarder = (from: Pick<TerminalInfo, 'appSessionId' | 'machine'>, url: string) => boolean;

// Events held for a pty nobody has bound yet, oldest data dropped past the host ring's size (the replay has it).
class HeldEvents {
  readonly items: Held[] = [];
  private bytes = 0;
  push(item: Held): void {
    this.items.push(item);
    if (item.kind !== 'data') return;
    this.bytes += item.data.byteLength;
    while (this.bytes > PENDING_BYTES) {
      const index = this.items.findIndex((held) => held.kind === 'data');
      const [dropped] = this.items.splice(index, 1) as [Extract<Held, { kind: 'data' }>];
      this.bytes -= dropped.data.byteLength;
    }
  }
}

type Timer = ReturnType<typeof setTimeout>;

class Entry implements TerminalHandle {
  info: TerminalInfo;
  renderer: TerminalRenderer | null = null;
  ready: Promise<TerminalRenderer | null> = Promise.resolve(null); // settles when the renderer exists (or failed)
  readonly container: HTMLDivElement;
  command: string | undefined;
  disposed = false;
  inputSequence = 0;
  inputAnswered = 0;
  // The stream. `generation` changes on every reset, so parse callbacks of a previous stream are ignored.
  generation = 0;
  bound = false; // chunks for `info.ptyId` go to the renderer; until then they are held
  held = new HeldEvents();
  nextOffset = 0; // chunks below it are already on screen
  parsed = 0; // the stream offset the renderer has parsed up to
  answered = 0; // the offset below which an earlier page's emulator parsed the stream, and so answered its queries
  acked = 0;
  ackTimer: Timer | null = null;
  hiddenTick: Timer | null = null;
  tracker: StreamState = INITIAL_STREAM;
  // Checkpoints: the offset of the last one sent (-1: none that a replay would bring to this screen), and a quiescence
  // check that found the stream mid-sequence.
  checkpointOffset = -1;
  checkpointDue = false;
  quietTimer: Timer | null = null;
  // Layout.
  parent: HTMLElement | null = null;
  observer: ResizeObserver | null = null;
  resizeTimer: Timer | null = null;
  size: { cols: number; rows: number } | null = null;
  readonly heardBy = new Set<(what: TypedInput) => void>(); // `onInput`'s
  spawning: Promise<void> | null = null; // the spawn in flight, which a respawn awaits
  focusPending = false;
  start: Holder['start']; // RW9 F5
  keep: { told: string; with(info: TerminalInfo): void } | null = null; // `keepWith`'s
  unsure = false; // a start or a look on another machine that wasn't answered: its shell may run there
  reattaches = 0; // P5 O2 M4: the reattach under way after a reconnect; an earlier one's answer is stale

  constructor(id: TerminalId, init: TerminalInit, { machine, chat, start }: Holder, status: TerminalStatus) {
    this.command = init.command;
    this.start = start;
    this.container = document.createElement('div');
    this.container.dataset.keySink = 'terminal'; // C5's dispatcher refuses pane-scoped keys inside (wave-2 ledger)
    this.container.dataset.terminalId = id;
    this.container.style.width = '100%';
    this.container.style.height = '100%';
    this.info = {
      id,
      appSessionId: init.appSessionId,
      machine,
      chat,
      label: init.label,
      cwd: init.cwd,
      ptyId: null,
      pid: null,
      status,
      exit: null,
      title: null,
      acceleration: 'dom',
      visible: false,
      reconnect: null,
      error: null,
      keysAway: null,
      inputRefusal: null,
    };
  }

  resetStream(): void {
    this.generation++;
    this.bound = false;
    this.held = new HeldEvents();
    this.nextOffset = 0;
    this.parsed = 0;
    this.answered = 0;
    this.acked = 0;
    this.tracker = INITIAL_STREAM;
    this.checkpointOffset = -1;
    this.checkpointDue = false;
    this.clearStreamTimers();
  }

  clearStreamTimers(): void {
    for (const timer of [this.ackTimer, this.hiddenTick, this.quietTimer]) if (timer) clearTimeout(timer);
    this.ackTimer = this.hiddenTick = this.quietTimer = null;
  }
}

/** What a tab finds its terminal by in the next run of the app. */
const whereOf = ({ machine, chat, cwd }: TerminalInfo): string => `${machine}\n${chat ?? ''}\n${cwd}`;
const listingKey = ({ appSessionId, machine, chat }: Pick<Holder, 'appSessionId' | 'machine' | 'chat'>): string => `${machine}\n${chat ?? appSessionId}`;
/** Whether an act that failed may have run: any failure but the machine's own refusal, which it says before it acts. */
const mayHaveRun = ({ issues }: { issues?: unknown }): boolean => ((issues as { refusal?: string } | null | undefined)?.refusal ?? 'unknown') === 'unknown';

/** RW9 F5: a chat's terminals as a session's are listed, under the id this app knows the chat, or the session it became, by. */
const asListFor = (appSessionId: AppSessionId) => (result: CommandResult<'pty.listBefore'>): CommandResult<'pty.listFor'> =>
  result.ok ? { ok: true, value: { ptys: result.value.ptys.map(({ ptyId, label, pid, cwd, shell, cols, rows, spawnedAt, alive, paused, exit, offset }) => ({ ptyId, appSessionId, label, pid, cwd, shell, cols, rows, spawnedAt, alive, paused, exit, offset })) } } : result;

const deadStatus = (exit: PtyExit | null): TerminalStatus => (exit && (exit.exitCode !== null || exit.signal !== null) ? 'exited' : 'lost');

// A failed `pty.kill` whose pty is gone anyway: the host no longer knows it, or this Mac's host itself is not running.
const ptyGone = (error: IpcError, remote: boolean): boolean => (!remote && error.code === 'host_unavailable') || /unknown pty/.test(error.message);

// `keepAnswered`'s record, read once by the page it was left for.
const ANSWERED = 'maws.terminals.answered';
function takeAnswered(): Record<string, number> {
  const kept = sessionStorage.getItem(ANSWERED);
  sessionStorage.removeItem(ANSWERED);
  return kept === null ? {} : (JSON.parse(kept) as Record<string, number>);
}

export class TerminalRegistry {
  private readonly entries = new Map<TerminalId, Entry>();
  private readonly byPty = new Map<string, Entry>(); // the dispatch map: a claimed pty's events go to its entry
  private readonly unclaimed = new Map<string, HeldEvents>(); // events for ptys whose spawn reply is still in flight
  private spawnsInFlight = 0;
  private readonly listeners = new Set<(infos: TerminalInfo[], host: HostState | null) => void>();
  private started = false;
  private checkpoints = true;
  private answered: Readonly<Record<string, number>> = {}; // what the window's last page left (`keepAnswered`), by pty
  private metaHeld = false; // a ⌘ keydown seen and not yet released (link activation events may not carry metaKey)
  private theme: TerminalTheme | null = null;
  private themeKey = '';
  private fontKey: string | null = null; // C11: the font the renderers were last given, so a root `--font-mono` change reaches them
  // Each machine's pty host, as its `pty.hostState` events say (P5 O6: they cross machine links); `host()` is this one's.
  private readonly hostStates = new Map<MachineRef, HostState>();
  // P5 O2 M4: the pid of each machine's pty host at its last `ready`, and the running terminals waiting through a
  // `restarting` of their machine's host for it
  private readonly readyPids = new Map<MachineRef, number | null>();
  private readonly waiting = new Set<Entry>();
  private readonly webglBudget: number;
  // P5 O7 M3: each remote session's `pty.listFor` answer while it holds (a spawn or an exit there drops it), and the
  // remote machines whose pty host state has been asked through their link
  private readonly listings = new Map<string, { machine: MachineRef; answer: Promise<CommandResult<'pty.listFor'>> }>();
  private readonly hostsAsked = new Set<MachineRef>();
  private forwardLink: LinkForwarder = () => false;

  constructor(private readonly deps: RegistryDeps) {
    this.webglBudget = deps.webglBudget ?? WEBGL_BUDGET;
  }

  // Subscribes once, before the first `pty.spawn` or `pty.attach` leaves the page.
  private start(): void {
    if (this.started) return;
    this.started = true;
    const { ipc: bridge } = this.deps;
    bridge.on('pty.data', (event) => this.receive(event));
    bridge.on('pty.exit', (event, from) => this.receiveExit(event, from.machine));
    bridge.on('pty.hostState', (state, from) => this.applyHost(state, from.machine));
    bridge.on('pty.keys', ({ ptyId, taken, letGo }) => {
      const entry = this.byPty.get(ptyId);
      if (!entry) return;
      if (letGo) entry.inputAnswered = ++entry.inputSequence; // a reply for an earlier key cannot clear the notice
      const uncertain = letGo || entry.info.keysAway === 'let-go' || entry.info.keysAway === 'resumed';
      this.update(entry, { keysAway: taken ? (uncertain ? 'resumed' : null) : uncertain ? 'let-go' : 'none' });
    });
    bridge.on('layout.selectAll', () => this.selectAllFocused());
    bridge.on('settings.changed', () => this.refreshTheme());
    // C11 start: C11's appearance.monoFont is a `style` override of `--font-mono` on the root, set after settings.changed
    bridge.on('settings.changed', () => this.refreshFont());
    new MutationObserver(() => this.refreshFont()).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    // C11 end
    void bridge.invoke('pty.hostState', undefined).then((result) => {
      if (result.ok) this.applyHost(result.value, bridge.localMachine);
    });
    this.answered = takeAnswered();
    window.addEventListener('pagehide', () => {
      this.checkpointAll();
      this.keepAnswered();
    });
    window.addEventListener('keydown', (ev) => ev.key === 'Meta' && (this.metaHeld = true), true);
    window.addEventListener('keyup', (ev) => ev.key === 'Meta' && (this.metaHeld = false), true);
    window.addEventListener('blur', () => (this.metaHeld = false));
    // The page sets `data-theme` after `settings.changed` arrives (a React effect), and the tokens resolve from it.
    new MutationObserver(() => this.refreshTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  open(init: TerminalInit): TerminalId {
    this.start();
    return this.createEntry(init, 'starting').info.id;
  }

  // Re-adopts the host's ptys after a reload: for each one the page accepts, a handle that claims the pty before it
  // asks for the attach, then restores the screen exactly or lossily. Resolves with the adopted ids. `onListed` hears,
  // once `pty.list` has answered (with nothing when it failed), each handle created and its attach still under way, and
  // whether the host answered (E10: a restored tab the host listed nothing for lost its shell when MAWS quit).
  // P5 O7 M3: given a holder on another machine, the ptys listed are its own there.
  async adopt(accept: (info: PtyInfo) => boolean = () => true, onListed?: (adopting: Adopting[], listed: boolean) => void, holder?: Holder): Promise<TerminalId[]> {
    this.start();
    const remote = holder !== undefined && holder.machine !== this.deps.ipc.localMachine;
    const local = () => this.deps.ipc.invoke('pty.list', undefined);
    let listed = remote ? await this.listFor(holder) : await local();
    // the local host left before answering (mawsd's pty host parked as an app reconnects, in a handover; it fails within
    // ms and the next welcome follows within a second): main holds the second ask for the host it reaches next, well
    // inside the tab's wait. Not a timeout (a host silent for 10 s is no race), and not a remote list, whose failure can
    // come late enough that a second answer would outlast the tab's wait.
    if (!remote && !listed.ok && listed.error.code === 'host_unavailable') listed = await local();
    if (!listed.ok) {
      console.error(`[terminal] ${remote ? `${holder.chat === null ? 'pty.listFor' : 'pty.listBefore'}` : 'pty.list'} failed`, listed.error);
      onListed?.([], false);
      return [];
    }
    const known = new Set([...this.entries.values()].map((entry) => entry.info.ptyId));
    const adopting = listed.value.ptys
      .filter((info) => !known.has(info.ptyId) && accept(info))
      .map((info) => {
        const entry = this.claimAdopted(info, remote ? holder : undefined);
        return { label: info.label, id: entry.info.id, attached: this.attachAdopted(entry, info) };
      });
    onListed?.(adopting, true);
    const ids = await Promise.all(adopting.map(({ attached }) => attached));
    return ids.filter((id): id is TerminalId => id !== null);
  }

  // RW9 F5: the chat became `session`: its terminals are that one's here, on whatever machine, and start as its own do.
  follow(chat: string, session: AppSessionId): void {
    for (const entry of this.entries.values()) {
      if (entry.info.chat !== chat) continue;
      entry.start = undefined;
      this.update(entry, { appSessionId: session });
    }
  }

  // RW9 F8: one terminal on this Mac, of a chat that became a session on another machine: that session's from now on, as it runs.
  give(id: TerminalId, session: AppSessionId): void {
    const entry = this.entries.get(id);
    if (entry !== undefined) this.update(entry, { appSessionId: session });
  }

  // And the session has them on `machine` too, as that machine said. The tab's id and its pty stay.
  handedOver(chat: string, session: AppSessionId, machine: MachineRef): void {
    for (const entry of this.entries.values()) {
      if (entry.info.chat !== chat || entry.info.machine !== machine) continue;
      this.listingStale(entry);
      entry.start = undefined;
      this.update(entry, { appSessionId: session, chat: null });
      this.listingStale(entry);
    }
  }

  // RW9 F5: `keep` hears where the tab's shell runs whenever that changes, before another is asked for elsewhere: what the
  // next run of the app looks for it by.
  keepWith(id: TerminalId, keep: (info: TerminalInfo) => void): void {
    const entry = this.entries.get(id);
    if (entry !== undefined) entry.keep = { told: whereOf(entry.info), with: keep };
  }
  private tellKeeper(entry: Entry): void {
    const { keep, info } = entry;
    if (keep === null || keep.told === whereOf(info)) return;
    keep.told = whereOf(info);
    keep.with(info);
  }

  get(id: TerminalId): TerminalHandle | undefined {
    return this.entries.get(id);
  }

  list(): TerminalInfo[] {
    return [...this.entries.values()].map((entry) => entry.info);
  }

  host(): HostState | null {
    return this.hostStates.get(this.deps.ipc.localMachine) ?? null;
  }

  // Each machine's pty host state as last heard (P5 O7 M3: a terminal's readiness is its own machine's).
  hosts(): ReadonlyMap<MachineRef, HostState> {
    return new Map(this.hostStates);
  }

  // P5 O7 M3: the page's forwarder for terminal links (App.tsx registers the browser tool's); the disposer restores none.
  forwardLinksWith(forwarder: LinkForwarder): () => void {
    this.forwardLink = forwarder;
    return () => {
      if (this.forwardLink === forwarder) this.forwardLink = () => false;
    };
  }

  subscribe(cb: (infos: TerminalInfo[], host: HostState | null) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // Shows the terminal in `parent`: its container is appended, acceleration acquired within the budget, the size
  // measured (a first mount spawns the pty at that size) and kept measured through a debounced ResizeObserver.
  mount(id: TerminalId, parent: HTMLElement, options: { focus?: boolean } = {}): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    parent.appendChild(entry.container);
    entry.parent = parent;
    if (options.focus) entry.focusPending = true;
    entry.observer?.disconnect();
    entry.observer = new ResizeObserver(() => this.scheduleFit(entry));
    entry.observer.observe(entry.container);
    this.update(entry, { visible: true });
    if (entry.renderer) this.shown(entry);
  }

  unmount(id: TerminalId): void {
    const entry = this.entries.get(id);
    if (!entry?.parent) return;
    entry.observer?.disconnect();
    entry.observer = null;
    if (entry.resizeTimer) clearTimeout(entry.resizeTimer);
    entry.resizeTimer = null;
    entry.container.remove();
    entry.parent = null;
    entry.renderer?.setVisible(false);
    if (entry.ackTimer) clearTimeout(entry.ackTimer);
    entry.ackTimer = null;
    this.update(entry, { visible: false, acceleration: entry.renderer?.acceleration ?? 'dom' });
    this.scheduleAck(entry); // what is parsed but unacknowledged now drains at the hidden rate
  }

  focus(id: TerminalId): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.renderer && entry.parent) entry.renderer.focus();
    else entry.focusPending = true;
  }

  // UX wave U6b-5a (Interfaces §C): the terminal that holds the keyboard, the entry whose container holds the focused
  // element (the emulator's helper textarea); null when the keyboard is elsewhere.
  focused(): TerminalHandle | null {
    const element = document.activeElement;
    if (!element) return null;
    for (const entry of this.entries.values()) if (entry.container.contains(element)) return entry;
    return null;
  }

  // Edit ▸ Select All (`layout.selectAll`): the editor command main ran selects nothing in a terminal, whose focused
  // element is the emulator's empty helper textarea, so the terminal holding focus selects its buffer.
  private selectAllFocused(): void {
    this.focused()?.renderer?.selectAll();
  }

  // An exited or lost terminal gets a new pty with the same cwd and label, in the same handle (tab and title stay);
  // the old screen is cleared. A terminal whose renderer could not start tries to create it again first (a transient
  // failure recovers); if it fails again the terminal stays exited with the new reason, and the call rejects.
  async respawn(id: TerminalId): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry || (entry.info.status !== 'exited' && entry.info.status !== 'lost')) return;
    if (entry.info.ptyId) this.byPty.delete(entry.info.ptyId);
    entry.resetStream();
    entry.renderer?.reset();
    this.update(entry, { status: 'starting', exit: null, ptyId: null, pid: null, reconnect: null, title: null, error: null, keysAway: null, inputRefusal: null });
    if (!entry.renderer && !(await this.startRenderer(entry))) throw new Error(entry.info.error ?? 'the terminal renderer could not start');
    await this.spawn(entry); // the spawn a mounted terminal's first fit already started, or a new one
  }

  // The view's Clear: the emulator's own, which is not in the pty's stream, so only a new checkpoint carries it.
  clear(id: TerminalId): void {
    const entry = this.entries.get(id);
    if (!entry?.renderer) return;
    entry.renderer.clear();
    entry.checkpointOffset = -1;
    this.scheduleCheckpoint(entry);
  }

  // Kills the pty (SIGHUP), then disposes the handle. A kill that fails while the pty may still run keeps the handle,
  // its status and its screen, and rejects, so the tool can show the failure instead of orphaning a live shell. RW9 F5:
  // where another machine can't be told, or may run a shell this page never got hold of, it is owed the end (owed-ends.ts).
  async close(id: TerminalId): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    const { ptyId, status } = entry.info;
    const remote = this.isRemote(entry);
    if (ptyId && status !== 'lost') {
      const result = await this.deps.ipc.invoke('pty.kill', { ptyId });
      if (!result.ok && !ptyGone(result.error, remote)) {
        if (!remote || !mayHaveRun(result.error)) throw new Error(`pty.kill failed: ${result.error.message}`);
        this.oweEnd(entry);
      }
    } else if (remote && this.mayRunOn(entry)) this.oweEnd(entry);
    else if (remote && entry.spawning) oweEnd(this.owed(entry)); // its start says what there is to end (`spawnPty`), in this run of the app or the next
    this.dispose(entry);
  }

  /** Hears that the person typed or pasted here, never what. */
  onInput(id: TerminalId, heard: (what: TypedInput) => void): () => void {
    const by = this.entries.get(id)?.heardBy;
    by?.add(heard);
    return () => void by?.delete(heard);
  }

  /** Whether another machine may run this terminal's shell though none is shown for it: a start that wasn't answered, or a stream that was lost. It is asked. */
  async mayRun(id: TerminalId): Promise<boolean> {
    const entry = this.entries.get(id);
    if (entry === undefined || !this.isRemote(entry) || !this.mayRunOn(entry)) return false;
    this.listingStale(entry);
    const listed = await this.listFor(entry.info);
    const { ptyId, label } = entry.info;
    return !listed.ok || listed.value.ptys.some((pty) => pty.alive && (ptyId === null ? pty.label === label : pty.ptyId === ptyId));
  }
  private mayRunOn({ unsure, info: { status } }: Entry): boolean {
    return unsure || status === 'lost';
  }

  // Lets go of a terminal without ending its pty (a re-adopted one whose attach ran out of time): the handle is disposed
  // and the pty runs on, for the next reload's adoption. An attach answering after the release restores nothing.
  release(id: TerminalId): void {
    const entry = this.entries.get(id);
    if (entry) this.dispose(entry);
  }

  // What runs in the foreground. Rejects when the host cannot answer: the tool then fails closed and asks before
  // closing, rather than reading a failure as "nothing is running".
  async foreground(id: TerminalId): Promise<{ process: string | null; busy: boolean }> {
    const entry = this.entries.get(id);
    const ptyId = entry?.info.ptyId;
    if (!ptyId || entry.info.status !== 'running') return { process: null, busy: false };
    const before = await this.beforeChat(entry);
    if (before !== null) return { process: before.idle ? null : before.process, busy: !before.idle };
    const result = await this.deps.ipc.invoke('pty.foreground', { ptyId });
    if (!result.ok) throw new Error(`pty.foreground failed: ${result.error.message}`);
    return result.value;
  }

  // Whether the shell is all that runs in the terminal. Rejects when the host cannot answer, one of an earlier build
  // among them.
  async idle(id: TerminalId): Promise<boolean> {
    const entry = this.entries.get(id);
    const ptyId = entry?.info.ptyId;
    if (!ptyId || entry.info.status !== 'running') return true;
    const before = await this.beforeChat(entry);
    if (before !== null) return before.idle;
    const result = await this.deps.ipc.invoke('pty.idle', { ptyId });
    if (!result.ok) throw new Error(`pty.idle failed: ${result.error.message}`);
    return result.value.idle;
  }

  // RW9 F5: what its machine says runs in a terminal of a chat that hasn't started; null for any other terminal.
  private async beforeChat({ info: { machine, chat, ptyId } }: Entry): Promise<Pick<PtyBefore, 'process' | 'idle'> | null> {
    if (chat === null) return null;
    const result = await this.deps.ipc.invoke('pty.listBefore', { chat }, { machine });
    if (!result.ok) throw new Error(`pty.listBefore failed: ${result.error.message}`);
    return result.value.ptys.find((pty) => pty.ptyId === ptyId && pty.alive) ?? { process: null, idle: true };
  }

  // Test hook (the harness's registry pane): off stops both the quiescence and the pagehide checkpoints.
  setCheckpoints(enabled: boolean): void {
    this.checkpoints = enabled;
    if (enabled) return;
    for (const entry of this.entries.values()) {
      if (entry.quietTimer) clearTimeout(entry.quietTimer);
      entry.quietTimer = null;
      entry.checkpointDue = false;
    }
  }

  // --- entries -------------------------------------------------------------------------------------------------

  private createEntry(init: TerminalInit, status: TerminalStatus): Entry {
    const holder = init.holder ?? sessionHolder(init.appSessionId, this.deps.ipc.localMachine);
    const entry = new Entry(crypto.randomUUID() as TerminalId, init, holder, status);
    this.entries.set(entry.info.id, entry);
    this.askHost(holder.machine);
    void this.startRenderer(entry);
    this.publish();
    return entry;
  }

  private isRemote({ info }: Entry): boolean {
    return info.machine !== this.deps.ipc.localMachine;
  }

  // P5 O7 M3: a holder's ptys on another machine, from the list kept since the last spawn or exit there, else a new
  // `pty.listFor` or `pty.listBefore` (an act: a non-owner confirms it). A failed list is not kept.
  private listFor({ appSessionId, machine, chat }: Holder): Promise<CommandResult<'pty.listFor'>> {
    const key = listingKey({ appSessionId, machine, chat });
    const kept = this.listings.get(key);
    if (kept) return kept.answer;
    const answer = chat === null ? this.deps.ipc.invoke('pty.listFor', { appSessionId }) : this.deps.ipc.invoke('pty.listBefore', { chat }, { machine }).then(asListFor(appSessionId));
    const listing = { machine, answer };
    this.listings.set(key, listing);
    void answer.then((result) => {
      if (!result.ok && this.listings.get(key) === listing) this.listings.delete(key);
    });
    return answer;
  }

  // A spawn or an exit changes what its holder's list would say; one of a pty not known here, any list of its machine.
  private listingStale(of: Entry | MachineRef): void {
    if (typeof of !== 'string') return void this.listings.delete(listingKey(of.info));
    for (const [key, listing] of [...this.listings]) if (listing.machine === of) this.listings.delete(key);
  }

  // P5 O7 M3: a remote machine's pty host state, asked once through its link; its events follow from then on. A failed
  // ask is asked again at the next terminal there.
  private askHost(machine: MachineRef): void {
    if (machine === this.deps.ipc.localMachine || this.hostsAsked.has(machine)) return;
    this.hostsAsked.add(machine);
    void this.deps.ipc.invoke('pty.hostState', undefined, { machine }).then((result) => {
      if (result.ok) this.applyHost(result.value, machine);
      else this.hostsAsked.delete(machine);
    });
  }

  private startRenderer(entry: Entry): Promise<TerminalRenderer | null> {
    const options: RendererOptions = { scrollback: SCROLLBACK_LINES, theme: this.currentTheme(), font: this.currentFont(), webgl: true }; // C11: currentFont
    entry.ready = this.deps.createRenderer(options).then(
      (renderer) => {
        this.attachRenderer(entry, renderer);
        if (entry.renderer) this.catchUpFont(entry, options.font); // C11
        return entry.renderer;
      },
      (error: unknown) => {
        // A terminal that cannot draw: one that was to spawn shows as exited with the reason; an adopted one keeps its
        // pty's status (the pty runs on, and closing the tab kills it) and carries the reason too.
        const reason = error instanceof Error ? error.message : String(error);
        console.error('[terminal] renderer creation failed', error);
        this.update(entry, { error: `the terminal renderer could not start: ${reason}`, ...(entry.info.status === 'starting' ? { status: 'exited' as const } : {}) });
        return null;
      },
    );
    return entry.ready;
  }

  // xterm sends a paste in one write, delimiters included. Don't ship an arbitrarily large string across IPC;
  // main counts the UTF-8 bytes and knows how much of the limit is already spoken for.
  private async writeInput(entry: Entry, data: string, typing: boolean): Promise<void> {
    const { ptyId, status } = entry.info;
    if (!ptyId || status !== 'running' || !data) return;
    const tell = (what: TypedInput) => typing && entry.heardBy.forEach((heard) => heard(what));
    const line = typing && entry.heardBy.size > 0 && endsLine(data);
    tell(line ? 'return' : 'typed');
    if (!typing || !this.isRemote(entry)) {
      const result = await this.deps.ipc.invoke('pty.write', { ptyId, data });
      if (line && result.ok) tell('sent');
      return;
    }
    const sequence = ++entry.inputSequence;
    let refusal: TerminalInfo['inputRefusal'] = 'too-large';
    if (data.length <= REMOTE_INPUT_MAX) {
      const result = await this.deps.ipc.invoke('pty.write', { ptyId, data });
      refusal = result.ok ? null : inputRefusal(result.error.issues);
      if (!result.ok && refusal === null) return; // a different failure isn't evidence of acceptance
      if (line && result.ok) tell('sent');
    }
    if (entry.disposed || entry.info.ptyId !== ptyId || sequence < entry.inputAnswered) return;
    entry.inputAnswered = sequence;
    if (refusal === null && entry.info.keysAway === 'resumed') this.update(entry, { inputRefusal: null, keysAway: null });
    else if (refusal !== entry.info.inputRefusal) this.update(entry, { inputRefusal: refusal });
  }

  private attachRenderer(entry: Entry, renderer: TerminalRenderer): void {
    if (entry.disposed) return renderer.dispose();
    entry.renderer = renderer;
    entry.container.append(renderer.element);
    renderer.onData((data, typing) => void this.writeInput(entry, data, typing));
    renderer.onTitle((title) => this.update(entry, { title: title || null }));
    renderer.onAccelerationChange((acceleration) => this.update(entry, { acceleration }));
    renderer.setKeyFilter((ev) => {
      const verdict = terminalKeyFilter(ev, useSettings.getState().state?.settings.keymap ?? {});
      if (verdict === 'pty') return true;
      if (verdict !== 'app' && ev.type === 'keydown' && !ev.defaultPrevented) this.deps.runAction(verdict);
      return false;
    });
    // ⌘-click opens (Residue *Copy, paste and links*). xterm activates links on any click, and under Playwright's
    // ⌘-click the activating `mouseup` arrived without `metaKey` (M1), so a ⌘ held since its keydown counts too.
    // P5 O7 M3: the page's forwarder sees the link first; one it leaves opens through main, which for another machine's
    // terminal is told that machine, so it refuses a loopback link there rather than open this Mac's.
    renderer.setLinkHandler((url, ev) => {
      if (!ev.metaKey && !this.metaHeld) return;
      if (this.forwardLink(entry.info, url)) return;
      if (this.isRemote(entry)) void this.deps.ipc.invoke('pty.openLink', { url }, { machine: entry.info.machine });
      else void this.deps.ipc.invoke('pty.openLink', { url });
    });
    if (entry.size) renderer.resize(entry.size.cols, entry.size.rows);
    if (entry.parent) this.shown(entry);
  }

  private shown(entry: Entry): void {
    const renderer = entry.renderer!;
    const inUse = [...this.entries.values()].filter((other) => other !== entry && other.renderer?.acceleration === 'webgl').length;
    if (inUse < this.webglBudget) renderer.setVisible(true);
    this.update(entry, { acceleration: renderer.acceleration });
    this.fitNow(entry);
    if (entry.focusPending) {
      entry.focusPending = false;
      renderer.focus();
    }
    if (entry.hiddenTick) clearTimeout(entry.hiddenTick);
    entry.hiddenTick = null;
    if (entry.parsed > entry.acked) this.sendAck(entry, entry.parsed); // shown: acknowledge at once what is parsed
  }

  private scheduleFit(entry: Entry): void {
    if (entry.resizeTimer) clearTimeout(entry.resizeTimer);
    entry.resizeTimer = setTimeout(() => {
      entry.resizeTimer = null;
      this.fitNow(entry);
    }, RESIZE_DEBOUNCE_MS);
  }

  // Measures the container; a size change resizes the renderer and the pty, and the first size spawns the pty. No
  // size (hidden or detached) waits for the next observer callback rather than spawning at a default size.
  private fitNow(entry: Entry): void {
    const dims = entry.parent ? entry.renderer?.fit() : null;
    if (!dims) return;
    if (!entry.size || entry.size.cols !== dims.cols || entry.size.rows !== dims.rows) {
      entry.size = dims;
      entry.renderer!.resize(dims.cols, dims.rows);
      entry.tracker = resizedStream(entry.tracker); // the emulator's resize resets its scroll regions
      entry.checkpointOffset = -1; // a replay runs at one width, so none crosses a size change, a change back included
      this.scheduleCheckpoint(entry);
      const { ptyId, status } = entry.info;
      if (ptyId && status === 'running') void this.deps.ipc.invoke('pty.resize', { ptyId, ...dims });
    }
    if (!entry.info.ptyId && entry.info.status === 'starting') void this.spawn(entry);
  }

  private owed({ info: { machine, chat, appSessionId, label, ptyId } }: Entry, pty: string | null = ptyId): OwedEnd {
    return { machine, chat, session: appSessionId, tab: label, ...(pty !== null && { pty }) };
  }
  private oweEnd(entry: Entry, pty?: string): void {
    void endThere(this.owed(entry, pty));
  }

  private spawn(entry: Entry): Promise<void> {
    if (entry.spawning) return entry.spawning;
    if (entry.info.ptyId || !entry.size || entry.disposed) return Promise.resolve();
    entry.spawning = this.spawnPty(entry, entry.size);
    return entry.spawning;
  }

  private async spawnPty(entry: Entry, measured: { cols: number; rows: number }): Promise<void> {
    if (entry.unsure && !(await this.lookFirst(entry))) {
      entry.spawning = null;
      return;
    }
    this.spawnsInFlight++;
    const { label } = entry.info;
    const spawned = { ...measured };
    const result = await this.askShell(entry, spawned);
    this.spawnsInFlight--;
    entry.spawning = null;
    if (result.ok) this.listingStale(entry);
    const held = result.ok ? this.unclaimed.get(result.value.ptyId) : undefined;
    if (result.ok) this.unclaimed.delete(result.value.ptyId);
    if (this.spawnsInFlight === 0) this.unclaimed.clear();
    if (!result.ok) {
      console.error(`[terminal] pty.spawn failed for ${label}`, result.error);
      entry.unsure = this.isRemote(entry) && !('refused' in result) && mayHaveRun(result.error);
      if (entry.disposed && this.isRemote(entry)) {
        if (entry.unsure) this.oweEnd(entry);
        else forgive(this.owed(entry));
      }
      if (entry.info.status === 'starting') this.update(entry, { status: 'exited', error: 'refused' in result ? result.error.message : `the shell could not start: ${result.error.message}` });
      return;
    }
    const { ptyId, pid, cwd = entry.info.cwd } = result.value;
    if (entry.disposed) {
      if (this.isRemote(entry)) this.oweEnd(entry, ptyId);
      else void this.deps.ipc.invoke('pty.kill', { ptyId });
      return;
    }
    entry.bound = true;
    entry.nextOffset = 0;
    this.byPty.set(ptyId, entry);
    this.update(entry, { ptyId, pid, cwd, status: 'running' });
    this.tellKeeper(entry);
    for (const item of held?.items ?? []) this.dispatch(entry, item);
    const size = entry.size;
    if (size && entry.info.status === 'running' && (size.cols !== spawned.cols || size.rows !== spawned.rows)) {
      void this.deps.ipc.invoke('pty.resize', { ptyId, ...size });
    }
  }

  // The shell's start on its machine: a session's, or (RW9 F5) in the folder of a chat that hasn't started. `refused`: that
  // machine or the chat said no, so nothing runs; any other failure there leaves it unsure.
  private async askShell(entry: Entry, size: { cols: number; rows: number }): Promise<{ ok: true; value: { ptyId: PtyId; pid: number; cwd?: string } } | { ok: false; error: { message: string; issues?: unknown }; refused?: true }> {
    const { appSessionId, chat, label, cwd } = entry.info;
    const command = entry.command;
    if (chat === null || entry.start === undefined) {
      const own = sessionHolder(appSessionId, this.deps.ipc.localMachine);
      // Both a respawn and a restored tab whose shell is gone come here. The old cwd is a path
      // on that shell's machine alone. A pinned tab may not even be beside its own session.
      let directory = cwd;
      if (own.machine !== entry.info.machine) {
        let session = useSessions.getState().records.get(appSessionId);
        if (!session) {
          const read = await this.deps.ipc.invoke('session.get', { appSessionId });
          if (!read.ok) return { ...read, refused: true };
          session = read.value ?? undefined;
        }
        if (!session || goneNow(session) || entry.disposed) return { ok: false, error: { message: 'the session’s folder is not available' }, refused: true };
        directory = workingFolder(session).path;
        this.askHost(own.machine);
      }
      this.update(entry, { machine: own.machine, cwd: directory, chat: null });
      this.tellKeeper(entry); // a quit before the reply must look on the new machine
      entry.command = undefined; // the attach command runs in the first shell only, not in a respawned one
      return this.deps.ipc.invoke('pty.spawn', { appSessionId, label, cwd: directory, ...size, ...(command ? { command } : {}) });
    }
    const start = await entry.start();
    if ('words' in start) return { ok: false, error: { message: start.words }, refused: true };
    if (entry.disposed) return { ok: false, error: { message: 'the tab was closed' }, refused: true };
    if ((await endedBefore(start.machine, label)) === false) return { ok: false, error: { message: `what ran in this tab before could not be ended` }, refused: true };
    this.askHost(start.machine);
    this.update(entry, { machine: start.machine, cwd: start.cwd }); // the chat may be set elsewhere than when this tab's last shell started
    this.tellKeeper(entry); // before it is asked: the app may be gone before it answers
    const result = await this.deps.ipc.invoke('pty.spawnIn', { binding: start.binding, chat, label, ...size }, { machine: start.machine });
    if (!result.ok) return result;
    if (result.value.status === 'refused') return { ok: false, error: { message: start.refused(result.value.reason) }, refused: true };
    return { ok: true, value: result.value };
  }

  // Whether a shell is to be started for a tab whose last start wasn't answered: not where one runs under its label, which
  // the tab takes, nor while its machine can't say.
  private async lookFirst(entry: Entry): Promise<boolean> {
    this.listingStale(entry);
    const listed = await this.listFor(entry.info);
    if (entry.disposed) return false;
    if (!listed.ok) {
      this.update(entry, { status: 'exited', error: `the shell could not start: ${listed.error.message}` });
      return false;
    }
    entry.unsure = false;
    const own = listed.value.ptys.find((pty) => pty.label === entry.info.label && pty.alive && !this.byPty.has(pty.ptyId));
    if (own === undefined) return true;
    this.claim(entry, own);
    this.update(entry, { status: 'running', cwd: own.cwd });
    if ((await this.attachAdopted(entry, own, true)) === null) entry.unsure = true;
    else this.tellKeeper(entry);
    return false;
  }

  private claimAdopted(info: PtyInfo, holder?: Holder): Entry {
    const entry = this.createEntry({ appSessionId: holder?.appSessionId ?? info.appSessionId, holder, label: info.label, cwd: info.cwd }, info.alive ? 'running' : deadStatus(info.exit));
    this.claim(entry, info);
    return entry;
  }

  // The claim precedes the request: events the host emits after its snapshot wait in the entry's held list.
  private claim(entry: Entry, info: PtyInfo): void {
    this.byPty.set(info.ptyId, entry);
    this.update(entry, { ptyId: info.ptyId, pid: info.pid, exit: info.exit });
  }

  // `retried`: the tab has the terminal already, and a failure leaves it one that can be tried again.
  private async attachAdopted(entry: Entry, info: PtyInfo, retried = false): Promise<TerminalId | null> {
    const [attached, renderer] = await Promise.all([this.deps.ipc.invoke('pty.attach', { ptyId: info.ptyId }), entry.ready]);
    if (!attached.ok) {
      console.error(`[terminal] pty.attach failed for ${info.ptyId}`, attached.error);
      this.listingStale(entry); // the list named one that can't be had: the next look asks again
      if (retried && !entry.disposed) {
        this.byPty.delete(info.ptyId);
        entry.held = new HeldEvents();
        this.update(entry, { status: 'exited', ptyId: null, pid: null, error: `the shell could not be reached: ${attached.error.message}` });
      } else this.dispose(entry);
      return null;
    }
    if (entry.disposed) return null;
    const { info: now } = attached.value;
    if (!renderer) {
      // Nothing can show this pty: release the claim and its held events, and report the handle with the reason.
      this.byPty.delete(info.ptyId);
      entry.held = new HeldEvents();
      this.update(entry, { status: now.alive ? 'running' : deadStatus(now.exit), exit: now.exit, pid: now.pid });
      return entry.info.id;
    }
    // A page that went without saying (a crash, another app run) left no offset: all of the replay counts as answered. A
    // reply nobody waits for is typed into whatever reads the pty now, which is worse than one that never comes.
    entry.answered = this.answered[info.ptyId] ?? attached.value.nextOffset;
    this.restore(entry, renderer, attached.value);
    return entry.info.id;
  }

  // The screen from an attach's answer, exactly from the checkpoint or lossily from the ring, then the events held since
  // the claim; a lossy full-screen program is nudged to repaint. `shown`: the renderer already shows an earlier screen.
  // What lies below `entry.answered` is written as a replay, so no query in it is answered again.
  private restore(entry: Entry, renderer: TerminalRenderer, attach: PtyAttach, shown = false): void {
    const { checkpoint, replay, replayFrom, nextOffset, info: now } = attach;
    const ptyId = now.ptyId;
    entry.size = { cols: now.cols, rows: now.rows };
    renderer.resize(now.cols, now.rows);
    entry.acked = nextOffset; // the attach acknowledged everything emitted
    entry.bound = true; // the restore below and the held events are written in one synchronous pass
    entry.nextOffset = nextOffset;
    const exact = checkpoint !== null && replayFrom === checkpoint.offset;
    const whole = replayFrom === 0; // all the pty ever wrote: nothing is missing above it, and its first line is a line
    if (exact) {
      if (shown) renderer.reset(); // P5 O2 M4: a screen that showed the pty before restarts from the checkpoint
      this.writeTracked(entry, checkpoint.state);
      entry.parsed = entry.checkpointOffset = checkpoint.offset;
      this.writeReplay(entry, replay, nextOffset);
    } else {
      renderer.reset();
      this.writeReplay(entry, whole ? replay : alignReplay(replay), nextOffset);
    }
    this.update(entry, { reconnect: exact || whole ? 'exact' : 'lossy', status: now.alive ? 'running' : deadStatus(now.exit), exit: now.exit, pid: now.pid });
    this.deliverHeld(entry, now);
    if (!exact && now.alive && now.rows > 1) this.nudgeRepaint(entry, ptyId, now.cols, now.rows);
  }

  // The events held while an attach was under way, in order; a dead pty's claim ends with them.
  private deliverHeld(entry: Entry, now: PtyInfo): void {
    const held = entry.held.items.splice(0);
    for (const item of held) this.dispatch(entry, item);
    if (!now.alive) this.byPty.delete(now.ptyId);
  }

  // P5 O2 M4: a terminal that waited through a reconnect to the same pty host takes its pty back by the reload's path,
  // the claim before the request. When the ring still reaches what the screen shows, the screen stays and only what it
  // lacks is written; when it does not, the screen is restored from the checkpoint or the ring, as after a reload. A pty
  // the host no longer knows ends the terminal; a host gone again before it answered leaves it waiting.
  private async reattach(entry: Entry): Promise<void> {
    const ptyId = entry.info.ptyId!;
    const renderer = entry.renderer!;
    const attempt = ++entry.reattaches;
    entry.bound = false; // what the host emits after its answer waits in the held list
    const attached = await this.deps.ipc.invoke('pty.attach', { ptyId });
    if (attempt !== entry.reattaches || entry.disposed || entry.info.ptyId !== ptyId || entry.info.status !== 'running') return;
    if (!attached.ok) {
      if (attached.error.code === 'host_unavailable' && this.hostStates.get(entry.info.machine)?.state !== 'ready') return void this.waiting.add(entry);
      console.error(`[terminal] pty.attach failed for ${ptyId} after the pty host reconnected`, attached.error);
      return this.exited(entry, { exitCode: null, signal: null });
    }
    const { replay, replayFrom, nextOffset, info: now } = attached.value;
    if (replayFrom <= entry.nextOffset && entry.nextOffset <= nextOffset) {
      entry.acked = nextOffset; // the attach acknowledged everything emitted
      entry.bound = true;
      const shown = entry.nextOffset;
      entry.nextOffset = nextOffset;
      this.writeStream(entry, replay.subarray(shown - replayFrom), nextOffset);
      this.update(entry, { reconnect: 'exact', status: now.alive ? 'running' : deadStatus(now.exit), exit: now.exit, pid: now.pid });
      return this.deliverHeld(entry, now);
    }
    const held = entry.held;
    entry.resetStream(); // the screen restarts from the answer; the events held since the claim are kept
    entry.held = held;
    this.restore(entry, renderer, attached.value, true);
  }

  // A full-screen program repaints on SIGWINCH; the lossy path has no screen to show until it does.
  private nudgeRepaint(entry: Entry, ptyId: PtyId, cols: number, rows: number): void {
    void this.deps.ipc.invoke('pty.resize', { ptyId, cols, rows: rows - 1 });
    setTimeout(() => {
      if (entry.info.ptyId === ptyId && entry.info.status === 'running' && entry.size) void this.deps.ipc.invoke('pty.resize', { ptyId, ...entry.size });
    }, RESIZE_DEBOUNCE_MS);
  }

  private dispose(entry: Entry): void {
    entry.disposed = true;
    this.unmount(entry.info.id);
    entry.clearStreamTimers();
    if (entry.info.ptyId && this.byPty.get(entry.info.ptyId) === entry) this.byPty.delete(entry.info.ptyId);
    entry.renderer?.dispose();
    this.entries.delete(entry.info.id);
    this.publish();
  }

  // --- the stream ----------------------------------------------------------------------------------------------

  private receive(event: EventPayload<'pty.data'>): void {
    this.route(event.ptyId, { kind: 'data', offset: event.offset, data: event.data });
  }

  private receiveExit(event: EventPayload<'pty.exit'>, machine: MachineRef): void {
    this.listingStale(this.byPty.get(event.ptyId) ?? machine);
    this.route(event.ptyId, { kind: 'exit', exit: { exitCode: event.exitCode, signal: event.signal } });
  }

  // A claimed pty's event goes to its entry (held there until the entry is bound); an unclaimed one is held only
  // while a spawn is in flight, because only a spawn reply can still claim it. The unclaimed lists are dropped when
  // the last spawn reply arrives, which is also where an unclaimed pty's exit ends up discarding its list.
  private route(ptyId: string, item: Held): void {
    const entry = this.byPty.get(ptyId);
    if (entry) {
      if (entry.bound) this.dispatch(entry, item);
      else entry.held.push(item);
    } else if (this.spawnsInFlight > 0) {
      const held = this.unclaimed.get(ptyId) ?? new HeldEvents();
      held.push(item);
      this.unclaimed.set(ptyId, held);
    }
  }

  private dispatch(entry: Entry, item: Held): void {
    if (item.kind === 'exit') return this.exited(entry, item.exit);
    if (item.offset < entry.nextOffset) return; // the replay (or an earlier chunk) covered it
    const end = item.offset + item.data.byteLength;
    if (item.offset > entry.nextOffset) return this.skipped(entry, item.data, end);
    entry.nextOffset = end;
    this.writeStream(entry, item.data, end);
  }

  // P5 O7 M3: the stream skipped `[nextOffset, offset)` (a remote stream reopened after `behind`, the ring past what this
  // page had). As a lossy restore does, the chunk is written from its first whole line and a full-screen program nudged
  // to repaint; the screen above stays, with "[output lost]" between.
  private skipped(entry: Entry, data: Uint8Array, end: number): void {
    entry.nextOffset = end;
    this.writeTracked(entry, OUTPUT_LOST);
    this.writeStream(entry, alignReplay(data), end);
    const { ptyId, status } = entry.info;
    if (ptyId && status === 'running' && entry.size && entry.size.rows > 1) this.nudgeRepaint(entry, ptyId, entry.size.cols, entry.size.rows);
  }

  // An attach's bytes: a replay up to what an earlier page parsed, the stream from there.
  private writeReplay(entry: Entry, data: Uint8Array, end: number): void {
    const seen = Math.min(data.byteLength, Math.max(0, entry.answered - (end - data.byteLength)));
    if (seen > 0) this.writeStream(entry, data.subarray(0, seen), end - data.byteLength + seen, true);
    if (seen < data.byteLength || seen === 0) this.writeStream(entry, data.subarray(seen), end);
  }

  // Writes stream bytes; when the renderer has parsed them the tracker follows, and acks and checkpoints are due.
  private writeStream(entry: Entry, data: Uint8Array, end: number, replayed = false): void {
    const generation = entry.generation;
    if (data.byteLength === 0) {
      entry.parsed = Math.max(entry.parsed, end);
      return;
    }
    entry.renderer!.write(data, () => {
      if (entry.generation !== generation || entry.disposed) return;
      entry.tracker = trackStream(entry.tracker, data);
      entry.parsed = Math.max(entry.parsed, end);
      this.scheduleAck(entry);
      this.scheduleCheckpoint(entry);
    }, replayed);
  }

  // Writes bytes that are not part of the stream (a checkpoint's state), keeping the tracker in step with the emulator.
  private writeTracked(entry: Entry, state: string): void {
    const generation = entry.generation;
    entry.renderer!.write(state, () => {
      if (entry.generation === generation) entry.tracker = trackStream(entry.tracker, state);
    }, true);
  }

  private exited(entry: Entry, exit: PtyExit): void {
    if (entry.info.status === 'exited' || entry.info.status === 'lost') return;
    if (entry.info.ptyId) this.byPty.delete(entry.info.ptyId);
    const status = deadStatus(exit);
    if (status === 'lost') entry.clearStreamTimers();
    this.update(entry, { status, exit });
  }

  // Acks: visible terminals acknowledge at once past 32 KiB, else 16 ms after the last parse; hidden ones at most
  // 256 KiB per 250 ms tick.
  private scheduleAck(entry: Entry): void {
    if (entry.parsed <= entry.acked || entry.info.status !== 'running') return;
    if (entry.info.visible) {
      if (entry.parsed - entry.acked >= ACK_COALESCE_BYTES) this.sendAck(entry, entry.parsed);
      else entry.ackTimer ??= setTimeout(() => this.sendAck(entry, entry.parsed), ACK_COALESCE_MS);
      return;
    }
    entry.hiddenTick ??= setTimeout(() => {
      entry.hiddenTick = null;
      if (entry.info.visible) return;
      this.sendAck(entry, Math.min(entry.parsed, entry.acked + HIDDEN_ACK_BYTES_PER_TICK));
      this.scheduleAck(entry);
    }, HIDDEN_ACK_TICK_MS);
  }

  private sendAck(entry: Entry, offset: number): void {
    if (entry.ackTimer) clearTimeout(entry.ackTimer);
    entry.ackTimer = null;
    const { ptyId, status } = entry.info;
    if (!ptyId || status !== 'running' || offset <= entry.acked) return;
    entry.acked = offset;
    void this.deps.ipc.invoke('pty.ack', { ptyId, offset });
  }

  // --- checkpoints ---------------------------------------------------------------------------------------------

  private canCheckpoint(entry: Entry): boolean {
    const { ptyId, status } = entry.info;
    return this.checkpoints && entry.bound && !!ptyId && !!entry.renderer && (status === 'running' || status === 'exited');
  }

  // A point the serializer can restore exactly; the terminal's height lets a region spelled out as the full screen count.
  private atBoundary(entry: Entry): boolean {
    return atBoundary(entry.tracker, entry.size?.rows);
  }

  // Whether the host's checkpoint no longer serves (ticket 1049; a checkpoint serializes the whole buffer, about 100 ms of
  // a full one): there is none a replay would bring to this screen (none yet, a size change or a Clear since), or the ring
  // might not reach it by the next attach (CHECKPOINT_LAG_BYTES, @shared/terminal/output-window). The lag is taken from the acknowledged offset where that is ahead of the parsed one, as it is while
  // an attach's replay is still being parsed: what the pty can write next is counted from there.
  private checkpointOwed(entry: Entry): boolean {
    if (entry.parsed === 0) return false;
    if (entry.checkpointOffset < 0) return true;
    return entry.parsed > entry.checkpointOffset && Math.max(entry.parsed, entry.acked) - entry.checkpointOffset >= CHECKPOINT_LAG_BYTES;
  }

  // Quiescence: 500 ms after the last parsed byte (or size change); if one is owed and the stream is mid-sequence then,
  // the first chunk after that which ends on a boundary.
  private scheduleCheckpoint(entry: Entry): void {
    if (!this.canCheckpoint(entry)) return;
    if (entry.quietTimer) clearTimeout(entry.quietTimer);
    entry.quietTimer = setTimeout(() => {
      entry.quietTimer = null;
      if (!this.checkpointOwed(entry)) return;
      if (this.atBoundary(entry)) this.takeCheckpoint(entry);
      else entry.checkpointDue = true;
    }, CHECKPOINT_QUIESCENCE_MS);
    if (entry.checkpointDue && this.atBoundary(entry)) this.takeCheckpoint(entry);
  }

  // `pagehide` (a reload or a closing window) cannot wait: a live handle that owes one and stands at a boundary is
  // checkpointed now, synchronously; the rest keep the checkpoint the host already has.
  private checkpointAll(): void {
    for (const entry of this.entries.values()) {
      if (this.canCheckpoint(entry) && this.checkpointOwed(entry) && this.atBoundary(entry)) this.takeCheckpoint(entry);
    }
  }

  // What this page's emulators have parsed, and so answered, per pty: for the window's next page (`restore`), which a
  // reload keeps the session storage for.
  private keepAnswered(): void {
    const kept: Record<string, number> = { ...this.answered }; // a pty released, or its attach still unanswered: as it was
    for (const { info, bound, parsed, answered } of this.entries.values()) {
      const offset = Math.max(parsed, answered);
      if (info.ptyId && (bound || offset > 0)) kept[info.ptyId] = offset; // 0 too: nothing answered yet
    }
    sessionStorage.setItem(ANSWERED, JSON.stringify(kept));
  }

  private takeCheckpoint(entry: Entry): void {
    const serialized = entry.renderer!.serialize();
    entry.checkpointDue = false;
    if (serialized === null) return;
    entry.checkpointOffset = entry.parsed;
    const state = checkpointState(serialized, entry.tracker);
    void this.deps.ipc.invoke('pty.checkpoint', { ptyId: entry.info.ptyId!, offset: entry.parsed, state });
  }

  // --- host, theme, publishing ---------------------------------------------------------------------------------

  // A crashed host has taken every pty of its machine with it: that machine's live handles are lost (the supervisor's
  // `pty.exit` events say the same and find them lost already). Each machine's revisions are its own host's. P5 O2 M4: through `restarting` a
  // running terminal waits instead (a starting one is lost as before), since a socket-mode host may only have lost its
  // link; at that machine's next `ready` the same pid reattaches each waiting terminal, and another pid (a utility host
  // always comes back new), or no `ready` seen before, ends it.
  private applyHost(state: HostState, machine: MachineRef): void {
    const known = this.hostStates.get(machine);
    if (known && state.revision < known.revision) return;
    this.hostStates.set(machine, state);
    const lost = (entry: Entry) => this.exited(entry, { exitCode: null, signal: null });
    const ofMachine = (entry: Entry) => entry.info.machine === machine;
    if (state.state === 'restarting') {
      for (const entry of this.entries.values()) {
        if (!ofMachine(entry)) continue;
        if (entry.info.status === 'running' && entry.info.ptyId) this.waiting.add(entry);
        else if (entry.info.status === 'starting') lost(entry);
      }
    } else if (state.state === 'crashed') {
      for (const entry of [...this.waiting]) if (ofMachine(entry)) this.waiting.delete(entry);
      for (const entry of this.entries.values()) if (ofMachine(entry) && (entry.info.status === 'running' || entry.info.status === 'starting')) lost(entry);
    } else if (state.state === 'ready') {
      const readyPid = this.readyPids.get(machine);
      const same = readyPid !== undefined && readyPid !== null && state.pid === readyPid;
      const waiting = [...this.waiting].filter(ofMachine);
      for (const entry of waiting) this.waiting.delete(entry);
      for (const entry of waiting.filter((e) => !e.disposed && e.info.status === 'running')) {
        if (!same) lost(entry);
        else if (entry.renderer) void this.reattach(entry); // one without a renderer shows nothing and keeps no claim
      }
      this.readyPids.set(machine, state.pid);
    }
    this.publish();
  }

  private currentTheme(): TerminalTheme {
    if (!this.theme) {
      this.theme = this.deps.readTheme();
      this.themeKey = JSON.stringify(this.theme);
    }
    return this.theme;
  }

  private refreshTheme(): void {
    let next: TerminalTheme;
    try {
      next = this.deps.readTheme();
    } catch (error) {
      console.error('[terminal] theme tokens unreadable', error);
      return;
    }
    const key = JSON.stringify(next);
    if (key === this.themeKey) return;
    this.theme = next;
    this.themeKey = key;
    for (const entry of this.entries.values()) entry.renderer?.setTheme(next);
  }

  // C11 start: the font follows `--font-mono` at the document root (C11's monoFont override), as the theme follows
  // `data-theme`: read for each new renderer, and pushed to every handle, hidden ones included, when it changes.
  private currentFont(): TerminalFont {
    const font = this.deps.readFont();
    this.fontKey ??= JSON.stringify(font); // what every renderer holds; only refreshFont moves it, so none is skipped
    return font;
  }

  private refreshFont(): void {
    if (this.fontKey === null) return; // no renderer has been created: the next one reads the font itself
    const next = this.deps.readFont();
    const key = JSON.stringify(next);
    if (key === this.fontKey) return;
    this.fontKey = key;
    for (const entry of this.entries.values()) {
      if (!entry.renderer) continue; // still being created: catchUpFont gives it the font once it attaches
      entry.renderer.setFont(next);
      this.scheduleFit(entry); // another family measures another cell: the grid and the pty follow
    }
  }

  // A renderer created with a font that has moved on while it was being created.
  private catchUpFont(entry: Entry, created: TerminalFont): void {
    if (this.fontKey === null || this.fontKey === JSON.stringify(created)) return;
    entry.renderer!.setFont(JSON.parse(this.fontKey) as TerminalFont);
    this.scheduleFit(entry);
  }
  // C11 end

  private update(entry: Entry, patch: Partial<TerminalInfo>): void {
    entry.info = { ...entry.info, ...patch };
    this.publish();
  }

  private publish(): void {
    const infos = this.list();
    const host = this.host();
    this.listeners.forEach((cb) => cb(infos, host));
  }
}

// The page's registry: xterm.js, the document's tokens, C5's action runtime.
export const terminals = new TerminalRegistry({
  ipc,
  createRenderer: (opts) => createRenderer('xterm', opts),
  readTheme: readDocumentTheme,
  readFont: readDocumentFont,
  // read at the press: the actions lead here (a chat’s start hands over its terminals) and may still be loading
  runAction: (id) => runAction(id),
});
