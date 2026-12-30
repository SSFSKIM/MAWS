// The Terminal tool (C9 Residue *Terminal tool and X5*): an X5 `PanelTool` whose state is the identity of a terminal in
// the registry (plus its close confirmation), so the shell, its emulator and its scrollback outlive every tab switch,
// panel close and session switch under a pin; and `openTerminal`, C10's entry point for "attach in a terminal tab".
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { HostState, PtyInfo } from '@shared/ipc/schema';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { REMOTE_ACT_PENDING_MS, REMOTE_ATTACH_PENDING_MS } from '@shared/machine/remote-pending';
import { workingFolder } from '@shared/sessions/working-folder';
import { goneNow } from '../../sessions/gone-folder';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ipc } from '../../ipc/client';
import { panelHost } from '../../panel/host';
import type { PanelTool, PanelToolInit } from '../../panel/tool';
import { useLayout } from '../../stores/layout';
import { placeOf } from '../../ipc/place';
import { unstartedFolder } from '../../panel/unstarted-folder';
import { becameOf, nowOf } from '../../sessions/became';
import { holderThere, newHolder, outlivesItsChat, settle, thereOf, wordOf, type TerminalsThere } from '../../terminal/before-chat';
import { sessionHolder, type Holder } from '../../terminal/machine';
import { endedBefore, endThere } from '../../terminal/owed-ends';
import { terminals, type Adopting, type TerminalId, type TerminalInfo } from '../../terminal/registry';
import { TerminalIcon, TerminalView } from './TerminalView';

export const TERMINAL_TOOL_ID = 'terminal';

export interface TerminalParams {
  cwd?: string; // default: the session's worktree path, else its directory
  command?: string; // typed into the first shell followed by a newline (C10's attach path)
  there?: TerminalsThere; // RW9 F5: another machine that has this tab's shell for a chat not started yet
  owner?: AppSessionId; // W13: the label a pinned tab with no session files its shell under (Settings › Engine's update)
}

// The close confirmation lives beside the terminal's identity (the host may ask to close a tab that is not shown);
// `confirmed` is the owner's "Close" in that bar, after which the host's second `beforeClose` lets the close through;
// `closeError` is why the last close could not end the shell (the tab stays until one does).
export interface TerminalTabUi {
  confirmClose: boolean;
  process: string | null; // what runs in the foreground; null when the host could not say
  confirmed: boolean;
  closeError: string | null;
  terminalId: TerminalId | null; // null until the tab has a session and a directory to start in
  lostOn?: MachineRef; // the previous shell's machine, even if its replacement starts elsewhere
  lostAtQuit: boolean; // E10: the tab's previous shell closed when MAWS quit; its line shows until dismissed
  rested: boolean; // that shell was let go while its session was archived, not at a quit (`rest`)
  adopting: boolean; // P5 O7 M3: a restored tab is still looking for its shell on another machine
  unreached: boolean; // that machine couldn't say: the shell may run there, so none is started in its place
}

export interface TerminalTabState {
  readonly terminalId: TerminalId | null; // the registry's terminal, once started (reads `ui`)
  readonly ui: StoreApi<TerminalTabUi>;
  readonly instanceId: string; // the terminal's label, which is how a reloaded page re-adopts it
  readonly restored: boolean; // E10: restored from layout.json (X5's `PanelToolInit.restored`)
  params: TerminalParams;
  owner: AppSessionId | null; // the session the tab was opened for, when known
  focusSeen: number; // the last X5 `focusRequest` the view acted on or used up (the counter outlives the view's mounts)
}

// The states the host has disposed (`dispose` below); a pending tab's retry checks it.
const disposed = new WeakSet<TerminalTabState>();
// The tabs whose idle shell was let go while their session was archived (`rest`), until each is shown again.
const rested = new Set<string>();

// Re-adoption after a renderer reload (C8a's ruling, 2026-09-29): the page starts it once, before any tab could want a
// shell, so a restored tab reattaches to the pty still running under its label (the checkpoint reattach) instead of
// starting a second shell. The panel host restores tabs when the layout hydrates, which C5 drives, so the order is
// enforced here rather than by starting adoption first. The gate is per tab and bounded: every tab waits for `pty.list`,
// then only a tab whose label the host listed waits, for that pty's attach. A wait that outlasts `ADOPTION_TIMEOUT_MS`
// falls through to a new shell. No shell is killed for being slow: a pty whose attach ran out of time is released (its
// handle let go, the pty left running) and never taken by a tab, and an unadopted shell is adopted at the next reload.
// A list that answers late is taken as it comes: a pty whose label already has a newer shell is released the same way,
// any other stays adoptable by a tab still waiting for its terminal. A pty the host reports gone (a failed attach) is
// dropped by the registry.
//
// Above main's request timeout (10 s, `REQUEST_TIMEOUT_MS` in `main/hosts/supervisor.ts`): a stuck `pty.list` or
// `pty.attach` is answered by main's typed timeout, and this bound covers only a renderer whose answer never comes.
export const ADOPTION_TIMEOUT_MS = 12_000;
let adoption: Promise<TerminalId[]> | null = null;
let listing: Promise<void> | null = null; // answers when `pty.list` has, or its wait ran out
// The attaches still waited for, by handle (two ptys may carry one label); null while listing.
let attaching: Map<TerminalId, { label: string; wait: Promise<TerminalId | null> }> | null = null;
// E10: the labels the pty host listed when it answered in time; null when it did not (or no adoption ran). The pty host
// dies with the app and keeps a pty that exited as a dead entry, so a restored tab whose label it did not list lost its
// shell when MAWS quit (a relaunch); after a renderer reload the host lists it and the tab re-adopts it.
let listedLabels: Set<string> | null = null;
const abandoned = new Set<TerminalId>(); // re-adopted handles released, never taken by a tab
const timers = new Set<ReturnType<typeof setTimeout>>();
let generation = 0; // tests reset the page's adoption; an earlier one's answers are then ignored

function bounded<T>(work: Promise<T>, expired: () => T, ms = ADOPTION_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      resolve(expired());
    }, ms);
    timers.add(timer);
    void work.then((value) => {
      clearTimeout(timer);
      timers.delete(timer);
      resolve(value);
    });
  });
}

// Lets a re-adopted pty go without ending it: its handle is released, the next reload adopts it.
function leave(id: TerminalId, why: string): void {
  abandoned.add(id);
  console.error(`[terminal] ${why}; the shell is left running`);
  terminals.release(id);
}

// Waits, bounded, for each adopted pty's attach. A late entry whose label already has another live shell is left at once.
function track(pending: NonNullable<typeof attaching>, adopting: Adopting[], late: boolean): Promise<TerminalId | null>[] {
  const waits: Promise<TerminalId | null>[] = [];
  for (const { label, id, attached } of adopting) {
    if (late && terminals.list().some((info) => info.label === label && info.id !== id && !abandoned.has(info.id))) {
      leave(id, `pty.list answered late with ${label}, which has a new shell`);
      continue;
    }
    const wait = bounded(attached, () => {
      leave(id, `pty.attach for ${label} did not answer within ${ADOPTION_TIMEOUT_MS} ms`);
      return null;
    });
    pending.set(id, { label, wait });
    void wait.then(() => pending.delete(id));
    waits.push(wait);
  }
  return waits;
}

export function adoptTerminals(accept: (info: PtyInfo) => boolean = () => true): Promise<TerminalId[]> {
  if (adoption) return adoption;
  const page = ++generation;
  let listExpired = false;
  let inTime!: (adopting: Adopting[]) => void;
  const listed = new Promise<Adopting[]>((resolve) => (inTime = resolve));
  const heard = (adopting: Adopting[], listed: boolean) => {
    if (!listExpired) {
      if (listed && page === generation) listedLabels = new Set(adopting.map(({ label }) => label));
      inTime(adopting);
    }
    else if (page === generation && attaching) track(attaching, adopting, true);
  };
  terminals.adopt(accept, heard).catch((error: unknown) => {
    console.error('[terminal] re-adoption failed; tabs open new shells', error);
    heard([], false);
  });
  const expireList = (): Adopting[] => {
    listExpired = true;
    console.error(`[terminal] pty.list did not answer within ${ADOPTION_TIMEOUT_MS} ms; tabs open new shells`);
    return [];
  };
  const waits = bounded(listed, expireList).then((adopting) => {
    if (page !== generation) return [];
    const pending: NonNullable<typeof attaching> = new Map();
    attaching = pending;
    return track(pending, adopting, false);
  });
  listing = waits.then(() => {});
  adoption = waits.then((all) => Promise.all(all)).then((ids) => ids.filter((id): id is TerminalId => id !== null));
  return adoption;
}
// P5 O7 M3 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The terminal's machine"): another machine's
// shell outlives this app, so a restored tab re-adopts it through its holder's list there (the registry's adopt given the
// holder; the registry keeps the answer for the holder's other tabs until a spawn or an exit). Each tab adopts for its own
// label alone: the machine's own app lists its tabs' shells under the same session. A new tab lists nothing (no shell can
// be under a label minted now), and no remote tab waits on the local `pty.list`. Every list and attach is an act a
// non-owner confirms at the sheet, which main answers within its act bound, and an attach then waits for the ring's
// replay under a bound of its own (src/shared/machine/remote-pending.ts); each wait here is bounded a margin above
// main's, so main's typed answer comes first. RW9 F5: a machine that can't say, or whose shell didn't attach in time,
// leaves the tab `unreached`: the shell may well run there, so another isn't started over it (the person would have two,
// and see neither the command nor its output again); the tab asks again on Try again and when the machine is back.
const REMOTE_ADOPTION_MARGIN_MS = 5_000;
export const REMOTE_LIST_TIMEOUT_MS = REMOTE_ACT_PENDING_MS + REMOTE_ADOPTION_MARGIN_MS;
export const REMOTE_ATTACH_TIMEOUT_MS = REMOTE_ATTACH_PENDING_MS + REMOTE_ADOPTION_MARGIN_MS;
interface RemoteAdoption {
  holder: Holder; // whose list it is looked for in
  done: boolean;
  listedOwn: boolean; // the machine listed a pty under the tab's label
  unreached: boolean; // it couldn't say, or its shell didn't attach
  wait: Promise<void>;
}
const remoteAdoptions = new WeakMap<TerminalTabState, RemoteAdoption>();

const isRemote = (holder: Pick<Holder, 'machine'>): boolean => holder.machine !== ipc.localMachine;

/** Whose terminal the tab's is; null: its chat is set to another machine where none can start now. */
function holderOf(state: TerminalTabState, owner: AppSessionId): Holder | null {
  const { there } = state.params;
  if (there !== undefined) return holderThere(owner, there);
  return placeOf(owner).at === 'session' ? sessionHolder(owner, ipc.localMachine) : newHolder(owner);
}

function adoptRemote(state: TerminalTabState, holder: Holder): RemoteAdoption {
  const known = remoteAdoptions.get(state);
  if (known) return known;
  const label = state.instanceId;
  const adoption: RemoteAdoption = { holder, done: false, listedOwn: false, unreached: false, wait: Promise.resolve() };
  let expired = false;
  let inTime!: (adopting: Adopting[]) => void;
  const listed = new Promise<Adopting[]>((resolve) => (inTime = resolve));
  const heard = (adopting: Adopting[], answered: boolean) => {
    if (expired) {
      for (const { id } of adopting) leave(id, `${label} was listed late`);
      return;
    }
    adoption.unreached = !answered;
    adoption.listedOwn = adopting.length > 0;
    inTime(adopting);
  };
  const failed = (error: unknown) => {
    console.error(`[terminal] re-adoption of ${label} failed`, error);
    heard([], false);
  };
  // a tab opened again has the label of the one closed, whose shell may still have to end there
  const adopt = (from: Holder): void => {
    const look = () => void terminals.adopt((info) => info.label === label, heard, from).catch(failed);
    const before = endedBefore(from.machine, label);
    if (before === null) look();
    else void before.then((ended) => (ended ? look() : heard([], false)));
  };
  // the chat became a session there, which its machine may not have been told (terminal/before-chat.ts)
  const { there } = state.params;
  if (there !== undefined && there.machine !== ipc.localMachine && holder.start === undefined)
    void settle(there, holder.appSessionId).then((told) => {
      if (!told) return heard([], false);
      if (sessionHolder(holder.appSessionId, ipc.localMachine).machine !== there.machine) return adopt(holder);
      if (!outlivesItsChat(label)) state.params = { ...state.params, there: undefined };
      adopt(sessionHolder(holder.appSessionId, ipc.localMachine));
    });
  else adopt(holder);
  const expire = (): Adopting[] => {
    expired = adoption.unreached = true;
    console.error(`[terminal] the list for ${label} did not come within ${REMOTE_LIST_TIMEOUT_MS} ms`);
    return [];
  };
  const attach = ({ id, attached }: Adopting) =>
    bounded(attached, () => {
      adoption.unreached = true;
      leave(id, `pty.attach for ${label} did not answer within ${REMOTE_ATTACH_TIMEOUT_MS} ms`);
      return null;
    }, REMOTE_ATTACH_TIMEOUT_MS);
  adoption.wait = bounded(listed, expire, REMOTE_LIST_TIMEOUT_MS)
    .then((adopting) => Promise.all(adopting.map(attach)))
    .then((ids) => {
      if (adoption.listedOwn && ids.every((id) => id === null)) adoption.unreached = true; // it runs, and could not be attached to
      // Send can run while the list is out. Its follow then saw no registry entry, and the
      // tab's params in memory still name the old chat even though the layout has moved.
      const session = holder.chat !== null && holder.start !== undefined ? becameOf(holder.chat) : null;
      if (session !== null && holder.chat !== null) {
        terminals.follow(holder.chat, session);
        const there = thereOf(useLayout.getState().panelParams[label]);
        if (there === null && sessionHolder(session, ipc.localMachine).machine === holder.machine) terminals.handedOver(holder.chat, session, holder.machine);
        state.params = { ...state.params, there: there ?? undefined };
      }
      adoption.done = true;
    });
  remoteAdoptions.set(state, adoption);
  return adoption;
}

/** Asks again for a tab's shell on a machine that couldn't say (`unreached`). */
export function lookAgain(state: TerminalTabState, shown: { appSessionId: AppSessionId | null; session: SessionRecord | null }): void {
  if (!state.ui.getState().unreached) return;
  remoteAdoptions.delete(state);
  state.ui.setState({ unreached: false });
  ensureTerminal(state, shown);
}

// P5 O7 M3: whether a terminal's own machine's pty host is ready (a remote one's is its link). Closes the tracker row
// "`hostReady` reads the local pty host even for another machine's terminal".
export const hostReadyOf = (hosts: ReadonlyMap<MachineRef, HostState>, machine: MachineRef): boolean => hosts.get(machine)?.state === 'ready';

// Tests: forget the page's adoption.
export function resetTerminalAdoption(): void {
  generation++;
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  abandoned.clear();
  adoption = listing = attaching = listedLabels = null;
}

// What a tab under `label` still waits for before it may open a shell: nothing once every pty listed under its label
// has attached or run out of time, or when the host listed none.
function adoptionWait(label: string): Promise<unknown> | null {
  if (!listing) return null;
  if (!attaching) return listing;
  const waits = [...attaching.values()].filter((entry) => entry.label === label).map((entry) => entry.wait);
  return waits.length > 0 ? Promise.all(waits) : null;
}

// Starts the tab's terminal if it has none: the one the registry re-adopted under this tab's label after a reload, or
// a new one in `params.cwd` (a restored tab's: the folder its last shell was started in), else the session's directory.
// A tab with no session yet (X5 allows a pinned tab to be restored with no session shown) stays pending; its view asks
// for a session and calls this again when one is shown. While the page's adoption may still hand it a pty
// (`adoptionWait`), the tab also stays pending and is retried after.
export function ensureTerminal(state: TerminalTabState, shown: { appSessionId: AppSessionId | null; session: SessionRecord | null }): TerminalId | null {
  // A tab disposed while it waited (closed, reconciled or unregistered before the adoption answered) opens nothing, and
  // a shell the adoption re-created under its label is released, so no shell is left running with no tab. A later call
  // on the same disposed state (a queued retry, a view re-rendering before unmount) repeats this: the lookup finds the
  // label gone or the close already under way, and re-closing is idempotent; expected, not a leak.
  if (disposed.has(state)) {
    const orphan = terminals.list().find((info) => info.label === state.instanceId);
    if (orphan) endUnasked(orphan.id, orphan, 'of a closed tab');
    return null;
  }
  const current = state.ui.getState().terminalId;
  if (current) return current;
  // RW9 F8: a tab opened for a chat of this Mac is that chat's, whatever it is shown beside, and then its session's.
  const { there: origin } = state.params;
  const chatHere = origin?.machine === ipc.localMachine ? (addressOf(ipc.localMachine, origin.chat) as AppSessionId) : null;
  const became = chatHere === null ? null : (origin!.session ?? becameOf(chatHere)); // a Send while the shell was looked for is in the layout alone
  const here = chatHere === null ? null : { ...origin!, ...(became !== null && { session: became }) };
  const owned = here !== null ? (became ?? chatHere!) : (state.owner ?? shown.appSessionId ?? shown.session?.appId ?? null);
  const owner = owned === null ? null : nowOf(owned); // the session its chat became
  const place = owner === null ? null : placeOf(owner);
  // The chat was set to another machine since, or became a session there. The next shell is that one's, once this Mac has
  // said that the last isn't running here any more.
  const left = here !== null && place !== null && place.machine !== ipc.localMachine;
  const last = () => terminals.list().find((info) => info.label === state.instanceId && !abandoned.has(info.id));
  let sought: RemoteAdoption | null = null;
  if (left && state.restored) {
    const listed = adoptionWait(state.instanceId);
    const absent = listed === null && listedLabels !== null && !listedLabels.has(state.instanceId);
    if (listed === null && last() === undefined && !absent) sought = adoptRemote(state, { appSessionId: chatHere!, machine: ipc.localMachine, chat: null });
    const until = listed ?? (sought !== null && !sought.done ? sought.wait : null);
    if (until !== null) {
      if (!state.ui.getState().adopting) state.ui.setState({ adopting: true });
      void until.then(() => ensureTerminal(state, shown));
      return null;
    }
  }
  const holder = owner === null ? null : here === null ? holderOf(state, owner) : !left ? sessionHolder(owner, ipc.localMachine) : place!.at === 'session' ? holderThere(owner, { ...here, session: owner }) : newHolder(owner);
  if (owner !== null && holder === null && !(left && (last() !== undefined || sought?.unreached === true))) {
    if (state.ui.getState().adopting) state.ui.setState({ adopting: false });
    return null; // the tab says what its chat lacks there, and asks again as that changes
  }
  const remote = left ? sought : holder !== null && isRemote(holder) ? (state.restored ? adoptRemote(state, holder) : null) : undefined; // undefined: local
  const wait = remote === undefined ? adoptionWait(state.instanceId) : remote !== null && !remote.done ? remote.wait : null;
  if (wait) {
    if (remote && !state.ui.getState().adopting) state.ui.setState({ adopting: true });
    void wait.then(() => ensureTerminal(state, shown));
    return null;
  }
  if (state.ui.getState().adopting) state.ui.setState({ adopting: false });
  if (remote?.unreached) {
    if (!state.ui.getState().unreached) state.ui.setState({ unreached: true });
    return null;
  }
  const adopted = last();
  // none in a checkout that is gone: the tab says so and offers the one that is left (TerminalView)
  const gone = shown.session ? goneNow(shown.session) : null;
  const given = (left && place?.at !== 'session') || (gone !== null && state.params.cwd === gone.path) ? undefined : state.params.cwd; // not this Mac's folder for a shell there
  const there = place === null || place.at === 'session' ? undefined : place.at === 'folder' ? place.folder.path : '~'; // RW9 F5: said until the machine names it
  const cwd = given ?? there ?? (shown.session && gone === null ? workingFolder(shown.session).path : undefined) ?? (owner === null ? null : unstartedFolder(owner)) ?? undefined; // RW9 F8: the last, a chat not started on this Mac
  let terminalId: TerminalId | null = adopted?.id ?? null;
  if (adopted !== undefined && here?.session !== undefined) terminals.give(adopted.id, here.session); // its host knows it by the chat
  let lostAtQuit = false;
  if (!terminalId && owner && cwd) {
    const { command } = state.params;
    terminalId = terminals.open({ appSessionId: holder?.appSessionId ?? owner, ...(holder !== null && holder.chat !== null && { holder }), label: state.instanceId, cwd, ...(command ? { command } : {}) });
    // E10, §Design 5; P5 O7 M3: another machine's shell is gone when its machine listed none under the label
    lostAtQuit = left ? state.restored : remote === undefined ? state.restored && (rested.has(state.instanceId) || (listedLabels !== null && !listedLabels.has(state.instanceId))) : remote !== null && !remote.listedOwn;
  }
  if (!terminalId) return null;
  // The folder its shell was started in, which the tab's next shell starts in too; a command is run once, never again.
  // RW9 F5: and, while no session has it, where it runs and under which word.
  // F8: a chat's of this Mac too.
  const at = holder !== null && holder.chat !== null ? { machine: holder.machine, chat: holder.chat } : owner !== null && unstartedFolder(owner) !== null ? { machine: ipc.localMachine, chat: wordOf(owner) } : undefined;
  const moved = left && adopted === undefined && place?.at !== 'session';
  const kept = moved ? at : (here ?? state.params.there ?? at);
  keep(state, adopted?.cwd ?? cwd, kept);
  terminals.keepWith(terminalId, ({ machine, chat, cwd: now }) => {
    const there = thereOf(useLayout.getState().panelParams[state.instanceId]);
    if (chat !== null) {
      const session = there?.session ?? becameOf(chat);
      keep(state, now, { machine, chat, ...(session && { session }) });
    } else if (machine === ipc.localMachine && there?.machine === machine) keep(state, now, there);
    else keep(state, now, there?.session !== undefined && outlivesItsChat(state.instanceId) ? { ...there, machine } : undefined);
  });
  state.ui.setState(lostAtQuit ? { terminalId, lostAtQuit, lostOn: left ? ipc.localMachine : holder?.machine, rested: rested.delete(state.instanceId) } : { terminalId });
  return terminalId;
}

// What the next run of the app finds the tab's shell by.
function keep(state: TerminalTabState, cwd: TerminalInfo['cwd'] | undefined, there: TerminalsThere | undefined): void {
  if (disposed.has(state)) return;
  state.params = { ...state.params, there };
  useLayout.getState().setPanelParams(state.instanceId, { cwd, ...(there !== undefined && { there }) });
}

// The tab's first shell in a folder the person chose, where the session's own is gone.
export function startIn(state: TerminalTabState, cwd: string, shown: { appSessionId: AppSessionId | null; session: SessionRecord | null }): void {
  state.params = { ...state.params, cwd };
  ensureTerminal(state, shown);
}

// Whether X5's `focusRequest` counter carries a request the tab has not yet acted on or used up; marks it seen.
export function takeFocusRequest(state: TerminalTabState, request: number): boolean {
  if (request <= state.focusSeen) return false;
  state.focusSeen = request;
  return true;
}

function createState({ appSessionId, session, instanceId, params, restored }: PanelToolInit<TerminalParams>): TerminalTabState {
  const ui = createStore<TerminalTabUi>()(() => ({ confirmClose: false, process: null, confirmed: false, closeError: null, terminalId: null, lostAtQuit: false, rested: false, adopting: false, unreached: false }));
  const state: TerminalTabState = {
    get terminalId() {
      return ui.getState().terminalId;
    },
    ui,
    instanceId,
    restored: restored === true,
    params: restored ? restoredParams(params) : { ...params },
    owner: appSessionId ?? session?.appId ?? params?.owner ?? null, // a restored tab, or an addTool without params, has none
    focusSeen: 0,
  };
  ensureTerminal(state, { appSessionId, session });
  return state;
}

// What the layout kept for the tab, a stored value of any shape.
function restoredParams(stored: unknown): TerminalParams {
  const cwd = (stored as TerminalParams | null | undefined)?.cwd;
  const there = thereOf(stored);
  return { ...(typeof cwd === 'string' && cwd !== '' && { cwd }), ...(there !== null && { there }) };
}

// New parameters for a tab (X5's re-targeting); a tab still waiting for its terminal starts it with them.
function open(state: TerminalTabState, params: TerminalParams): void {
  if (state.terminalId) return;
  state.params = { ...state.params, ...params };
  ensureTerminal(state, { appSessionId: null, session: null });
}

/** Where a tab with no terminal is still looking for its shell, or couldn't: it may run there. */
function soughtThere(state: TerminalTabState): Holder | null {
  const { adopting, unreached } = state.ui.getState();
  return adopting || unreached ? (remoteAdoptions.get(state)?.holder ?? null) : null;
}

// A running terminal asks before it closes when a program other than the shell is in the foreground, and when the
// host cannot say (fail closed); not once the owner confirmed.
async function mayClose(state: TerminalTabState): Promise<boolean> {
  const { confirmed, terminalId } = state.ui.getState();
  if (!terminalId && !confirmed && soughtThere(state) !== null) {
    state.ui.setState({ confirmClose: true, process: null, closeError: null });
    return false;
  }
  if (!terminalId || confirmed) return true;
  if (terminals.get(terminalId)?.info.status !== 'running') {
    const runsOn = await terminals.mayRun(terminalId);
    if (runsOn) state.ui.setState({ confirmClose: true, process: null, closeError: null });
    return !runsOn;
  }
  let foreground: { process: string | null; busy: boolean };
  try {
    foreground = await terminals.foreground(terminalId);
  } catch {
    foreground = { process: null, busy: true };
  }
  if (foreground.busy) state.ui.setState({ confirmClose: true, process: foreground.process, closeError: null });
  return !foreground.busy;
}

// The close happens here: the shell is killed and the handle disposed before the host may remove the tab, so a kill that
// fails keeps the tab with the reason instead of leaving a shell running behind no tab.
async function beforeClose(state: TerminalTabState): Promise<boolean> {
  if (!(await mayClose(state))) return false;
  const { terminalId } = state.ui.getState();
  if (!terminalId) {
    const sought = soughtThere(state);
    if (sought !== null) void endThere({ machine: sought.machine, chat: sought.chat, session: sought.appSessionId, tab: state.instanceId });
    return true; // else it never started: nothing runs
  }
  try {
    await terminals.close(terminalId);
  } catch (error) {
    state.ui.setState({ closeError: error instanceof Error ? error.message : String(error) });
    return false;
  }
  state.ui.setState({ closeError: null });
  return true;
}

// The session's space is out of sight for good (archived): a shell with nothing running in it ends, and its tab starts
// another when it is shown again, as a restored one does. False, and nothing done, while anything runs there, a background
// or a stopped job included, or the host cannot say. Another machine's shell is let go and lives on there.
async function rest(state: TerminalTabState, still: () => boolean): Promise<boolean> {
  const { terminalId } = state.ui.getState();
  const info = terminalId === null ? undefined : terminals.get(terminalId)?.info;
  if (terminalId === null || info?.status !== 'running') return true;
  try {
    if (!(await terminals.idle(terminalId)) || !still()) return false;
    if (isRemote(info)) terminals.release(terminalId);
    else await terminals.close(terminalId);
  } catch {
    return false;
  }
  if (!isRemote(info)) rested.add(state.instanceId);
  return true;
}

// The backstop: a host may dispose a tab without asking (C8a removes a deleted session's tabs without `beforeClose`), so
// a terminal still in the registry is ended here, fire-and-forget, the failure only logged since no tab is left to show
// it. After a completed `beforeClose` the registry no longer has the terminal and nothing is killed; a second dispose
// of the same state does nothing. The owner's own close keeps `beforeClose`'s contract (ask when busy, veto a failed kill).
function dispose(state: TerminalTabState): void {
  if (disposed.has(state)) return;
  disposed.add(state);
  const { terminalId } = state.ui.getState();
  state.ui.setState({ confirmClose: false, process: null, confirmed: false, closeError: null });
  const handle = terminalId ? terminals.get(terminalId) : undefined;
  if (handle) endUnasked(handle.info.id, handle.info, 'on dispose');
}

// A terminal whose tab went without the owner's close: a local shell is killed, as before; P5 O7 M3 (fix wave 1) another
// machine's is let go and lives on there (the spec's "the shell lives with the machine until killed"), since a kill there
// is an act a non-owner would be asked to confirm with nothing on screen asking for it. The tab's own close
// (`beforeClose`) still kills it.
function endUnasked(id: TerminalId, on: Pick<Holder, 'machine'>, why: string): void {
  if (isRemote(on)) return terminals.release(id);
  terminals.close(id).catch((error: unknown) => console.error(`[terminal] could not end ${id} ${why}`, error));
}

export const terminalTool: PanelTool<TerminalTabState, TerminalParams> = {
  id: TERMINAL_TOOL_ID,
  title: 'Terminal',
  icon: TerminalIcon,
  pinnable: true,
  multiInstance: true,
  createState,
  open,
  mayClose,
  beforeClose,
  rest,
  dispose,
  render: TerminalView,
};

// C10's "attach in a terminal tab": a new Terminal tab in `cwd` whose shell runs `command` first. Returns the tab id.
export function openTerminal({ appSessionId, cwd, command }: { appSessionId: AppSessionId; cwd: string; command?: string }): string {
  return panelHost.addTool<TerminalParams>(TERMINAL_TOOL_ID, { appSessionId, params: { cwd, ...(command ? { command } : {}) } });
}
