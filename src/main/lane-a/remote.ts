// Remote lane A (P5 O9 M9, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, M9 and Interfaces §A, §C, §D): `laneA.*`
// for a terminal session on another machine, carried over that machine's RL2 link (O7's `RemoteLink`, reached only
// through `Machines.remote(ref)`). The renderer's inputs and outputs are the local driver's; only this adapter knows the
// wire. It opens no channel (O7's boundary.test.ts): every byte goes through the link's `subscribe`, `call` and `act`.
//
// The composition root wraps the router's `remote` option (`routeLaneA`): a `laneA.*` command whose target machine
// `Machines.remote` answers comes here, with its link; every other command, and `laneA.*` for a socket-linked profile,
// takes the connection manager's path as before. A remote session's bare id is its engine session id (§G, R1).
//
// - The view. Each `laneA.watch` is its own `full` subscription; its snapshot (the envelope, joined and parsed by the
//   link) and its DX4 messages go out as `laneA.plane` under the watch's id, each once (the link resumes by cursor across
//   drops, sleep and a carrier switch). `paused` and `resumed` pass through and are no discontinuity. A `snapshot` or
//   `missing` subscription after the first, an `omitted` message (the subscription is opened afresh), or a fresh
//   subscription after the endpoint ended one is a reset: `{reset: true}`, then that snapshot. An `ended` is retried with
//   backoff from 1 s doubling to 5 s, announced as `paused` until the fresh snapshot, then `resumed`; only the link's own
//   close ends the watch (`{ended}`). The page's end (`clientGone`) ends its watches. The view's state and what waits to be asked
//   again are the machine's owner's (RW4, ../machines/remote/owner.ts): told as `remote.view`, from the session's oldest
//   watch. While the machine doesn't vouch for that view though the link is up (its sminos restarting ends every
//   subscription), the state's link reason says so at once and no control acts: what is drawn is not known to be current.
//   So the backoff's bound is also how long a session that is back stays closed here, in every window that shows it.
// - RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md, "Coming back to a session"): as a session's last
//   main watch ends, the newest rows it drew are kept (./kept-view.ts, ../sessions/kept.ts). The next watch is given them
//   at once as a snapshot whose body says `kept`, then `{reset: true}` and the machine's own. sminos has no cursor that
//   outlives a subscription, so nothing goes on from the kept rows: the page merges the snapshot into them by row. Until
//   the machine vouches for the view, `remote.view` says `kept` and the link reason closes every act.
// - A subagent's own transcript (2026-11-06, the remote drill-in): a `laneA.watch` naming `agentId` is a watch of that
//   transcript, its own subscription naming the agent (`rl2.agent-scope`; the endpoint holds an upstream of the agent's
//   own in sminos), under the same view rules; it carries that transcript alone, so the session's state, its reads and
//   its hydration stay its main watches'. Its `rows` and `output` are asked of it; any other read is the session's. An
//   endpoint that doesn't list the capability is asked nothing: the watch is refused while a channel says so, and one
//   taken while none does ends `not-offered` at the first that says so.
// - The state. A remote session's `LaneAState` exists while a page watches it, from its oldest watch's subscription
//   (./remote-state.ts), and `laneA.changed` follows it; the last watch's end sends `state: null`. `laneA.list` for the
//   machine answers the states of the sessions watched there. The override and the mode the session reported (sminos
//   1.27.14) are hydrated by `read status` at each opening or replay, after each model change's outcome, and at a main-loop step-end
//   at most once per 10 s. The state carries the link (`link`: its state, this device's member, class and machine rights
//   from `caps`, and the reason no control acts, if so), refreshed at each `caps` and link state change; while that
//   reason stands every act is refused with it here. It also carries each control's act in flight (`acts`) with the
//   link's progress, until its outcome. UX wave U1a (UC-1, Interfaces §B, the ruling on Reported 8): it names each request
//   whose answer the session's machine said it took (`done` to this device's own act) in `accepted`, which every window
//   of this device reads, so the request is drawn nowhere here before the bridge's settlement; nothing reaches this
//   device of the session machine's own holder. An entry leaves at the bridge's `settled`, at a reset of the session's
//   main watch (its snapshot clears `pending` too, and the requests restated after it wait again), and when the bridge
//   stops being live. No timer: a window on a third device waits for the settlement.
// - Reads name the watch's subscription (`input.sub`). `rows`, `diff` and `output` answer `{requested: true}` and arrive
//   as plane messages of their kind; one of each kind is outstanding per watch, a second waiting for the first's answer,
//   the watch's reset or 10 s. Every other read carries an id minted here and is answered by that id's `read` message
//   within 10 s.
// - Acts are built here from typed fields (Interfaces §D) and sealed by the link: `sminos.<rpc>` with the session's
//   lane A context and the launch from the plane's presence; an answer or a decision carries DX6's request digest over
//   the raised input. Step-up is the link's `'if-asked'`. The outcome (which never rejects) maps to the port's results.
//   RW6: a Stop and an answer act on what the window showed (@shared/lane-a/presented), checked here before anything is
//   sealed and named to the machine, the turn where its sminos compares it (`controls['interrupt.turn']`), the request's
//   `appearance` where its raise has one, for sminos's own check as it acts.
// - Sends are `sminos.send` in either turn state, one in flight per session: the next act is created only once the one
//   before it has its outcome (sminos runs each RPC on its own worker, so two accepted sends could reach the bridge in
//   either order). At most 8 wait. A send's fate is its outcome; `laneA.send` answers at it or at 5 s, and the fate
//   follows in `LaneAState.deliveries` under a key minted here (nothing on the wire names it). Until its outcome a send
//   is `queued`, its act out or not: `submitted` says the session's bridge took it, which no outcome short of the fate
//   tells this side (the strip reads `submitted` as queued in the session). RW6: its code is `checking` while the link
//   asks the machine about it. The lane is the session's, not a watch's: a session whose last watch ended stays held
//   while a send or an act is still out, or a send settled that no window has seen, so a reopen finds the same lane.
// - stopTask is not offered remotely (P5 Decision Log 51). A terminal upload uses one bridge operation after
//   the endpoint has all of its checked parts, fenced to the launch the person saw.
import { randomUUID } from 'node:crypto';
import { inputSha256, type JsonValue } from 'desk-hub/protocol';
import type { RequestAnswer } from '@shared/engine/answers';
import type { AppSessionId } from '@shared/graph/ids';
import { checkUpload, MEDIA_TOTAL } from '@shared/transfer/media';
import { TERMINAL_MEDIA_CAPABILITY } from '@shared/ipc/schema/lane-a';
import { sendParts } from '../machines/remote/send-parts';
import { GRACE_MS } from '@shared/intent/words'; // RW6
import type { ClientRef } from '@shared/ipc/client';
import { ipcError } from '@shared/ipc/errors';
import type { CommandName, CommandResult, EventName, EventPayload, Shown } from '@shared/ipc/schema';
import { STARTED_AGAIN, TERMINAL_WAKES_CAPABILITY, TERMINAL_WAKING_SEND, wakingWords } from '@shared/sessions/waking';
import { failureWords } from '@shared/ipc/remote-unavailable';
import type { ControlResult, DeliveryKey, LaneAAct, LaneAAnswerOutput, LaneADelivery, LaneAPresentedAnswer, LaneAPresentedStop, LaneASendOutput, LaneAState, PlaneMessage } from '@shared/ipc/schema/lane-a';
import { validateCommandOutput } from '@shared/ipc/validate';
import { answerIntent, suggestionSha256, type AnswerIntent } from '@shared/lane-a/answers';
import { onThisChannel } from '../machines/remote/this-channel';
import { isAsked, raisedOf, UNHEARD } from '@shared/lane-a/asked'; // RW10 G1
import { TERMINAL_TOOLS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { relaysDismiss, REQUEST_CHANGED_WORDS, sameRequestShown, staleStop, STOPS_ANY, TURN_CONTROL, TURN_ENDED } from '@shared/lane-a/presented'; // RW6
import { modeOf } from '@shared/lane-a/mode';
import type { RemoteView } from '@shared/ipc/schema/remote';
import type { MachineRef } from '@shared/machine/ref';
import type { LinkState } from '../machines/manager';
import type { MainContext, RemoteDispatch } from '../ipc/router';
import type { Attempt } from '../intents/book'; // RW6
import type { RecordAct } from '../intents/ways'; // RW6
import { silentWords } from '@shared/machine/condition';
import { answersClosed, isStopped } from '@shared/machine/view-words';
import { peerLists } from '../machines/remote/capabilities';
import type { ActOutcome, ActProgress, ActRequest, RemoteLink, Subscription } from '../machines/remote/link';
import { ownerOf, type Retry, type View } from '../machines/remote/owner';
import type { StatedSessions } from '../sessions/stated';
import type { KeptSessions } from '../sessions/kept';
import type { RemoteAttention } from '../lane-b/remote-attention'; // RW10 G1
import { KeptView } from './kept-view';
import { controlOf, linkView, sendFate } from './remote-outcomes';
import { NO_BRIDGE, NOT_RUNNING, RemoteFold, type StatusRead } from './remote-state';

export type LaneACommand = Extract<CommandName, `laneA.${string}`>;
type LaneAEvent = Extract<EventName, `laneA.${string}`>;
type ReadKind = 'usage' | 'config' | 'settings' | 'mcp' | 'status' | 'rows' | 'diff' | 'output';
type ReadOutput = { ok: true; result: unknown } | { ok: false; code: 'no-bridge' | 'unsupported' | 'timeout' | 'busy' | 'failed'; message: string };
type Fields = Record<string, unknown>;

export interface RemoteLaneATiming {
  sendAnswerMs: number; // laneA.send answers by then with the send's state
  deliveryKeptMs: number; // a settled send stays in `deliveries`, from when a window has it
  sendQueueMax: number;
  readMs: number; // a read's answer, and a rows, diff or output request's hold on its kind
  hydrateEveryMs: number; // `read status` at a main-loop step-end, at most this often
  backoffMs: readonly [number, number]; // a fresh subscription after `ended`: from, doubling to
  deadlineSlackMs: number; // a background request's window, less this, is the terminal's
}

export const REMOTE_LANE_A_TIMING: RemoteLaneATiming = {
  sendAnswerMs: 5000,
  deliveryKeptMs: 60_000,
  sendQueueMax: 8,
  readMs: 10_000,
  hydrateEveryMs: 10_000,
  backoffMs: [1000, 5000],
  deadlineSlackMs: 200,
};

export interface RemoteLaneADeps {
  local: MachineRef; // this app's machine: the writer of the keys `deliveries` names its sends by
  emit<N extends LaneAEvent | 'remote.view'>(machine: MachineRef, name: N, payload: EventPayload<N>): void; // emitFrom
  shown?(machine: MachineRef, session: string): boolean; // RW4: whether a window shows the session now: it goes first
  /** RW6: a Stop's or an answer's own record, so a quit doesn't forget it (src/main/intents/); none is kept without it. */
  record?: RecordAct;
  stated?: Pick<StatedSessions, 'streamed'> & Partial<Pick<StatedSessions, 'last'>>; // RW6: what the machine states of a session, held in one place
  /** RW10 G1: what a session no window watches asks, as its machine says it (../lane-b/remote-attention.ts); null for no such request. */
  request?: RemoteAttention['terminalRequest'];
  kept?: KeptSessions; // RW5: what is kept of the sessions no window watches any more
  timing?: Partial<RemoteLaneATiming>;
  now?(): number;
  log(line: string): void;
}

export interface RemoteLaneA {
  dispatch(link: RemoteLink, name: LaneACommand, input: unknown, ctx: MainContext): Promise<CommandResult<CommandName>>;
  /** RW4: the windows' tabs, or the roster, moved: a session whose access was taken away is asked for again when it comes on screen. */
  refresh(): void;
  stop(): void;
}

/** The router's `remote` with `laneA.*` for an RL2 machine taken by the adapter; everything else goes to `base`. */
export function routeLaneA(base: RemoteDispatch, remote: (machine: MachineRef) => RemoteLink | null, laneA: RemoteLaneA): RemoteDispatch {
  return (machine, name, input, ctx) => {
    const link = name.startsWith('laneA.') ? remote(machine) : null;
    return link === null ? base(machine, name, input, ctx) : laneA.dispatch(link, name as LaneACommand, input, ctx);
  };
}

type Watch = {
  id: string;
  client: string; // the window it is for
  agentId: string | null; // a subagent's own transcript; null for the session's main one
  fold: RemoteFold;
  sub: Subscription | null;
  token: object; // the current subscription's: a callback of an earlier one is ignored
  started: boolean; // a snapshot came: a later `snapshot` or `missing` start is a reset
  paused: string | null; // the pause last told, by its reason; null while not paused
  view: View; // RW4: whether what it drew is known to be the machine's now
  drew: KeptView; // RW5: what of it is kept once it is the session's last to end
  given: { message: string } | null; // RW5: what was kept of the session, as it was given it
  returned: boolean; // RW5: the session was let go here before, and the machine hasn't vouched for what its window draws of it since
  retry: Retry;
  said: string; // the last `remote.view` sent of it
  offGone: () => void;
  requests: Map<string, { busy: boolean; waiting: Array<() => void>; timer: ReturnType<typeof setTimeout> | null }>;
  reads: Map<string, (answer: ReadOutput) => void>;
  ended: boolean;
};
type Delivery = LaneADelivery & { settled?: 'unseen' | 'seen' }; // over, and whether a window watched since
type Send = { key: DeliveryKey; text: string; shown?: string; /** RW6: the person's message it is a go of, which is answered at its end alone. */ attempt?: Attempt; answer: ((output: LaneASendOutput) => void) | null; timer: ReturnType<typeof setTimeout> | null };
type Session = {
  machine: MachineRef;
  link: RemoteLink;
  id: string; // the engine session id: the address's bare id
  watches: Map<string, Watch>;
  status: StatusRead | null;
  hydratedAt: number;
  statusRead?: object;
  deliveries: Map<string, Delivery>;
  sends: Send[];
  sending: boolean;
  waits: Promise<unknown>; // RW6: the last message to wait for the machine: the next waits behind it
  acts: Map<string, LaneAAct>; // controls' acts in flight, by opId (a send's is its delivery)
  accepted: Map<string, { launch: string; appearance?: string }>; // UC-1: the requests the machine said it took, until a word of the machine's says otherwise
  last: string; // the last state sent
};

const OP_OF: Record<string, string> = { send: 'deliver', media: 'media', interrupt: 'interrupt', model: 'model', command: 'command', btw: 'btw', compact: 'compact', 'stop-agent': 'stop-agent', tell: 'tell' };
const record = (value: unknown): Fields | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : null);
const refused = (code: string, message: string): ControlResult => ({ state: 'refused', code, message });
const keyOf = (key: DeliveryKey) => `${key.writer}#${key.seq}`;
/** RW4: a session's view once this person's access to it was taken away. */
const REVOKED: RemoteView = { state: 'unknown', reason: 'removed', missing: [], verifies: false };
/** `asked`: the subscription that asks whether it is given back, while one is out. `shown`: a window showed it at the last look. */
type Gone = { asked: Subscription | null; shown: boolean };
/** RW6: a Stop or an answer goes on the channel it was pressed on, and only this soon, however long it takes to write down. */
const PRESSED_WAITS_MS = 2_000;
/** How often a message that waits for its machine looks whether it can go. */
const LIVE_LOOK_MS = 100;
const REVOKED_WORDS = (machine: string) => `${machine} no longer lets you open this session`;
const NOT_OPEN = 'the session isn’t open here: open it to drive it';
export const STOP_TASK_GAP = 'a background shell on another machine is stopped there: stopping one from here isn’t offered';
export const MEDIA_GAP = 'Open the terminal session again before attaching a file.';
/** 2026-11-06: an endpoint that lists no `rl2.agent-scope` carries no subagent's own transcript. */
export const AGENT_SCOPE_GAP = (machine: string) => `${machine} can’t show a subagent’s own transcript here yet; update MAWS on ${machine}`;
const AGENT_READ = 'a read is the session’s: ask it on the session’s own view';
const PAST_WINDOW: LaneAAnswerOutput = { outcome: 'not_pending', settled: null, terminalOnly: true, message: 'answer this in the terminal: its window here has closed' };
const DISMISS_GAP = (machine: string) => `dismiss it in the terminal on ${machine}`; // UX wave U1a §G (correction 5)
export const ACCEPTED_IS_LOCAL = 'laneA.accepted and laneA.fate are the session machine’s own, never sent to another machine';

export function createRemoteLaneA(deps: RemoteLaneADeps): RemoteLaneA {
  const timing: RemoteLaneATiming = { ...REMOTE_LANE_A_TIMING, ...deps.timing };
  const now = deps.now ?? Date.now;
  // `gone`: the sessions this person's access to was taken away, which a window is told until it is given back
  const machines = new Map<MachineRef, { link: RemoteLink; sessions: Map<string, Session>; gone: Map<string, Gone>; off: Array<() => void> }>();
  let sendSeq = 0;
  let readSeq = 0;
  const writer = `remote/${deps.local}`;
  const keptA = deps.kept?.of('A'); // RW5

  const emitPlane = (s: Session, payload: Fields) => deps.emit(s.machine, 'laneA.plane', { appSessionId: s.id as AppSessionId, ...payload } as EventPayload<'laneA.plane'>);

  // ---- Sessions and their state ----------------------------------------------------------------------------------------

  function machineOf(link: RemoteLink): Map<string, Session> {
    const held = machines.get(link.machine);
    if (held !== undefined && held.link === link) return held.sessions;
    // A new link for the machine (its roster entry was recreated): what the old one carried ends with it.
    if (held !== undefined) {
      for (const off of held.off) off();
      for (const s of [...held.sessions.values()]) for (const w of [...s.watches.values()]) endWatch(s, w, 'closed');
      for (const id of [...held.gone.keys()]) back(held.link, held.gone, id); // the new link's answers say it, if it is so still
    }
    const sessions = new Map<string, Session>();
    const gone = new Map<string, Gone>();
    // The link's state and the device's caps are in every watched session's state.
    const linkChanged = () => {
      for (const s of [...sessions.values()]) if (s.watches.size > 0) changed(s);
    };
    const linkUp = (state: LinkState) => void (state === 'up' && [...gone.keys()].forEach((id) => askAgain(link, gone, id)));
    machines.set(link.machine, { link, sessions, gone, off: [link.onState(linkChanged), link.onState(linkUp), link.onCaps(linkChanged)] });
    return sessions;
  }

  /**
   * RW4: the machine no longer lets this person open the session (or ended this Mac's access whole): nothing of it is
   * kept, and nothing asks again by itself. The windows are told before their watches end, so none opens another.
   */
  function revoked(s: Session): void {
    const held = machines.get(s.machine);
    if (held?.link !== s.link || s.link.ended() === 'closed') return;
    held.gone.set(s.id, { asked: null, shown: deps.shown?.(s.machine, s.id) === true });
    s.status = null;
    deps.emit(s.machine, 'remote.view', { appSessionId: s.id as AppSessionId, view: REVOKED });
    for (const w of [...s.watches.values()]) endWatch(s, w, 'removed');
  }

  /**
   * Whether the machine lets the person open the session again: a subscription let go at its answer, at the link's return
   * and when the session comes on screen. The windows go on saying what they say until it does.
   */
  function askAgain(link: RemoteLink, gone: Map<string, Gone>, id: string): void {
    const entry = gone.get(id);
    if (entry === undefined || entry.asked !== null) return;
    const nothing = () => {};
    entry.asked = link.subscribe(
      { session: { lane: 'A', id }, view: 'full', cursor: null },
      { subbed: () => void (gone.get(id) === entry && back(link, gone, id)), snapshot: nothing, event: nothing, paused: nothing, resumed: nothing, ended: () => void (entry.asked = null) },
    );
  }

  /** The session's windows may open it as any other. */
  function back(link: RemoteLink, gone: Map<string, Gone>, id: string): void {
    const asked = gone.get(id)?.asked;
    gone.delete(id);
    asked?.close();
    ownerOf(link).unbar(id);
    deps.emit(link.machine, 'remote.view', { appSessionId: id as AppSessionId, view: null });
  }

  /** A session nobody watches and with nothing out is let go; one with a send or an act still out, or a send's end no window saw, is held for a reopen. */
  function forget(s: Session): void {
    if (s.watches.size > 0 || s.sends.length > 0 || s.sending || s.acts.size > 0) return;
    if ([...s.deliveries.values()].some((d) => d.settled === 'unseen')) return;
    const sessions = machines.get(s.machine)?.sessions;
    if (sessions?.get(s.id) === s) sessions.delete(s.id);
  }

  function sessionOf(link: RemoteLink, id: string, create: boolean): Session | null {
    const sessions = machineOf(link);
    let s = sessions.get(id) ?? null;
    if (s === null && create) {
      s = { machine: link.machine, link, id, watches: new Map(), status: null, hydratedAt: 0, deliveries: new Map(), sends: [], sending: false, waits: Promise.resolve(), acts: new Map(), accepted: new Map(), last: '' };
      sessions.set(id, s);
    }
    return s;
  }

  /**
   * The watch of its main transcript (a subagent's carries none of the session's state) that the session's state and
   * controls stand by, in every window: RW4, the oldest one its machine still vouches for, else the oldest.
   */
  const primary = (s: Session): Watch | null => {
    const mains = [...s.watches.values()].filter((w) => w.agentId === null);
    return mains.find((w) => w.started && !isStopped(w.view.state())) ?? mains[0] ?? null;
  };

  /** RW5: whether a window watches the session's own transcript, beside `but`. */
  const hasMain = (s: Session, but?: Watch) => [...s.watches.values()].some((w) => w !== but && w.agentId === null);

  /** RW5: the watch's view; `kept` until the machine vouches for it, or, where it never says so, has sent it. */
  function viewOf(w: Watch): RemoteView {
    const view = w.view.state();
    if (view.state === 'current' || (w.started && !view.verifies)) w.returned = false;
    return w.returned ? { ...view, kept: true } : view;
  }

  function stateOf(s: Session): LaneAState | null {
    const w = primary(s);
    if (w === null) return null;
    const deliveries = [...s.deliveries.values()].map((d): LaneADelivery => ({ key: d.key, at: d.at, state: d.state, ...(d.uuid !== undefined && { uuid: d.uuid }), ...(d.reason !== undefined && { reason: d.reason }), ...(d.code !== undefined && { code: d.code }) }));
    const accepted = [...s.accepted].flatMap(([request, at]) => at.launch === w.fold.launch() && at.appearance === w.fold.raised(request)?.appearance ? [request] : []);
    const state = w.fold.state({ appSessionId: s.id, status: s.status, deliveries, link: linkView(s.link, viewOf(w)), acts: [...s.acts.values()], accepted });
    if (state.reason !== NOT_RUNNING) return state;
    return w.fold.wakes() && peerLists(s.link, TERMINAL_WAKES_CAPABILITY) ? { ...state, wake: true } : { ...state, reason: wakingWords('no-wake', s.link.name) };
  }

  /**
   * RW4: each window draws its own watch's transcript, so each is told that one's view, by the watch's id: one window's
   * says nothing of another's, which opened later or lost its subscription alone.
   */
  function sayViews(s: Session): void {
    for (const w of s.watches.values()) {
      if (w.agentId !== null) continue;
      const view = viewOf(w);
      const text = JSON.stringify(view);
      if (text === w.said) continue;
      w.said = text;
      deps.emit(s.machine, 'remote.view', { appSessionId: s.id as AppSessionId, watch: w.id, view });
    }
  }

  /** The watch `client` answers a request from: its own. */
  const ownOf = (s: Session, client: string): Watch => [...s.watches.values()].find((w) => w.agentId === null && w.client === client) ?? primary(s)!;

  /** RW6: where the watch the session stands by has its conversation, and the launch. */
  function sayStated(s: Session): void {
    const w = primary(s);
    deps.stated?.streamed(s.machine, s.id, w === null ? null : { lane: 'A', conversation: w.fold.conversation(), launch: w.fold.launch(), current: w.view.state().state === 'current' });
  }

  function changed(s: Session): void {
    sayViews(s);
    sayStated(s);
    const state = stateOf(s);
    // UC-1: an entry the state no longer names (settled, or the bridge no longer live) is gone for good
    if (state !== null) for (const request of s.accepted.keys()) if (!state.accepted?.includes(request)) s.accepted.delete(request);
    const text = JSON.stringify(state);
    if (text === s.last) return;
    s.last = text;
    deps.emit(s.machine, 'laneA.changed', { appSessionId: s.id as AppSessionId, state });
  }

  /** The live state an act needs, or why there is none. */
  function liveFor(s: Session | null, rpc: string | null): { s: Session; state: LaneAState; launch: string } | ControlResult {
    const state = s === null ? null : stateOf(s);
    if (s === null || state === null) return refused('no-bridge', NOT_OPEN);
    const link = state.link!;
    if (link.reason !== null) return refused(link.refusal !== null ? 'refused' : link.clientClass === 'web-cards' ? 'class' : 'offline', link.reason);
    if (state.wake) return refused('not-running', NOT_RUNNING);
    if (state.bridge !== 'live' || state.launch === null) return refused(state.reason === wakingWords('no-wake', s.link.name) ? 'no-wake' : 'no-bridge', state.reason ?? NO_BRIDGE);
    const op = rpc === null ? undefined : OP_OF[rpc];
    if (op !== undefined && !state.ops.includes(op)) return refused('unsupported', `not in this session’s sminos${state.sminos === null ? '' : ` (${state.sminos})`}`);
    return { s, state, launch: state.launch };
  }

  /** RW6: the same for a person's message, which waits for the machine, and the session's view, as long as its record lets it. */
  async function liveWithin(s: Session | null, rpc: string, attempt: Attempt | undefined): Promise<ReturnType<typeof liveFor>> {
    if (s === null || attempt === undefined) return liveFor(s, rpc);
    const mine = s.waits.then(() => waited(s, rpc, attempt)); // in the order pressed
    s.waits = mine;
    return mine;
  }
  async function waited(s: Session, rpc: string, attempt: Attempt): Promise<ReturnType<typeof liveFor>> {
    for (;;) {
      if (!attempt.open()) return refused('withdrawn', 'it was taken back before it went');
      const live = liveFor(s, rpc);
      if ('s' in live || now() >= attempt.pressedAt + GRACE_MS) return live;
      if (live.state !== 'refused' || (live.code !== 'offline' && live.code !== 'no-bridge' && live.code !== 'no-wake') || s.watches.size === 0) return live;
      await new Promise((resolve) => setTimeout(resolve, LIVE_LOOK_MS));
    }
  }

  /** RW10 G2: a session it no longer has a machine refuses as one this member may not act on; the session was theirs, so it is the former. */
  const toldGone = (s: Session, outcome: ActOutcome): ActOutcome => (outcome.state === 'refused' && outcome.reason === 'grade' && deps.stated?.last?.(s.machine, s.id)?.standing?.yours === true ? { state: 'refused', reason: 'gone' } : outcome);

  /** The act, sealed by the link; a control's (`target`: what it names, if anything) is in the state until its outcome. */
  function act(live: { s: Session; launch: string }, rpc: string, args: Fields, options: { target?: string; requestDigest?: ActRequest['requestDigest']; progress?: (progress: ActProgress) => void; pressedAt?: number; attempt?: Attempt; client?: ClientRef; appearance?: string | null } = {}): Promise<ActOutcome> {
    const { s, launch } = live;
    const { target, requestDigest, attempt } = options;
    const pressedAt = attempt?.pressedAt ?? options.pressedAt;
    // RW6: a Stop and an answer wait for no connection, and are kept while their end isn't known
    const name = rpc === 'interrupt' ? 'laneA.interrupt' : rpc === 'answer' || rpc === 'decide' || rpc === 'dismiss' ? 'laneA.answer' : null;
    if (name !== null && s.link.peerCapabilities() === null) return Promise.resolve({ state: 'refused', reason: 'offline' });
    const kept = name === null ? undefined : deps.record?.(name, s.machine, s.id, name === 'laneA.answer' ? { request: target ?? '', appearance: options.appearance ?? null } : null, options.client ?? null);
    const handle = s.link.act({ action: `sminos.${rpc}`, ...(rpc === 'dismiss' && { requires: TERMINAL_TOOLS_CAPABILITY }), session: s.id, context: { lane: 'A', session: s.id, launch }, args: { session: s.id, ...args }, ...(requestDigest !== undefined && { requestDigest }), ...(pressedAt !== undefined && { pressedAt }), ...(attempt !== undefined && { late: true as const } /* its record holds it to its time (../intents/book.ts) */), ...(name !== null && { sendBy: now() + PRESSED_WAITS_MS, atOnce: true as const }), ...(attempt?.hooks(rpc === 'send' ? 'laneA.send' : 'laneA.command') ?? kept?.hooks) });
    attempt?.made(handle);
    const outcome = handle.outcome.then((ended) => toldGone(s, ended));
    if (kept !== undefined) void outcome.then((outcome) => kept.ended(outcome, s.link.name));
    if (rpc === 'send') {
      // a send's progress is its delivery
      const heard = options.progress === undefined ? () => {} : handle.onProgress(options.progress);
      return outcome.finally(heard);
    }
    const shown: LaneAAct = { id: handle.opId, control: rpc, ...(target !== undefined && { target }), progress: handle.progress(), at: new Date(now()).toISOString() };
    s.acts.set(shown.id, shown);
    changed(s);
    const off = handle.onProgress((progress) => {
      shown.progress = progress;
      changed(s);
    });
    return outcome.then((outcome) => {
      off();
      s.acts.delete(shown.id);
      changed(s);
      forget(s);
      return outcome;
    });
  }

  /** `shown` (RW10 G2): what the window it was pressed in showed: the act is that launch's, and no other's. */
  async function control(s: Session | null, rpc: string, args: Fields = {}, target?: string, by: { attempt?: Attempt; client?: ClientRef; shown?: Shown | null } = {}): Promise<ControlResult> {
    const live = await liveWithin(s, rpc, by.attempt);
    if (!('s' in live)) return live;
    if (by.shown === null || (by.shown !== undefined && by.shown.launch !== live.launch)) return refused('context', by.shown?.launch == null ? NOT_OPEN : STARTED_AGAIN(live.s.link.name));
    return controlOf(await act(live, rpc, args, { target, ...by }), live.s.link.name, rpc);
  }

  /**
   * RW6: a Stop on what the window showed, held against the state every window of the session draws. An sminos before
   * `interrupt.turn` would stop the launch's running turn, whichever that is as the command lands, so none is sent to one
   * (RW10 G2). Every refusal here is the whole sentence, as main's are for a remote Stop.
   */
  async function interrupt(s: Session | null, presented: LaneAPresentedStop | undefined, client: ClientRef): Promise<ControlResult> {
    const live = liveFor(s, 'interrupt');
    if (!('s' in live)) return live;
    const machine = live.s.link.name;
    if (presented === undefined) return refused('not-presented', failureWords('session.interrupt', NOT_OPEN));
    const stale = staleStop(presented, live.state, machine);
    if (stale !== null) return refused(stale.code, failureWords('session.interrupt', stale.message));
    if (live.state.controls[TURN_CONTROL]?.available !== true || typeof presented.turn !== 'string') return refused('not-offered', failureWords('session.interrupt', STOPS_ANY(machine)));
    const result = await control(s, 'interrupt', { turn: presented.turn }, undefined, { client });
    // the machine's own refusals of the launch sealed, and of the turn named
    return result.state === 'refused' && (result.code === 'context' || result.code === 'turn-ended') ? refused(result.code, failureWords('session.interrupt', TURN_ENDED(machine))) : result;
  }

  // ---- Watches -----------------------------------------------------------------------------------------------------------

  function watch(s: Session, client: MainContext['client'], agentId: string | null): string {
    const owner = ownerOf(s.link);
    const first = () => deps.shown?.(s.machine, s.id) === true;
    const returned = agentId === null && !hasMain(s) && keptA?.seen(s.link, s.id) === true; // RW5
    const given = returned ? ((keptA?.take(s.link, s.id) ?? null) as Watch['given']) : null;
    const w: Watch = { id: randomUUID(), client: client.id, agentId, fold: new RemoteFold(s.id), sub: null, token: {}, started: false, paused: null, view: owner.view({ session: s.id, first, changed: () => changed(s), held: returned }), drew: new KeptView(), given, returned, retry: owner.retry({ backoffMs: timing.backoffMs, first }), said: '', offGone: () => {}, requests: new Map(), reads: new Map(), ended: false };
    s.watches.set(w.id, w);
    if (given !== null) {
      // RW5: at once, as the view a reset broke off, which the machine's own snapshot goes on from
      emitPlane(s, { watch: w.id, messages: [JSON.parse(given.message) as PlaneMessage] });
      emitPlane(s, { watch: w.id, reset: true });
    }
    if (agentId === null) seen(s);
    w.offGone = client.onGone(() => endWatch(s, w, null));
    subscribe(s, w);
    changed(s);
    return w.id;
  }

  function subscribe(s: Session, w: Watch): void {
    const token = {};
    w.token = token;
    const mine = () => w.token === token && !w.ended;
    w.sub = w.view.subscribe(
      { session: { lane: 'A', id: s.id }, view: 'full', cursor: null, ...(w.agentId !== null && { agentId: w.agentId }) },
      {
        subbed(mode) {
          if (!mine()) return;
          if (!w.started) return; // the first subscription: its snapshot follows
          if (mode !== 'replay') return reset(s, w);
          // A replay after a drop (only what followed the cursor comes next, maybe nothing): the view went on as it was,
          // so the page hears a resume, never a reset, and asks again what the drop lost (P5 O9 M9 landing fix wave).
          w.paused = null;
          emitPlane(s, { watch: w.id, resumed: true });
          if (primary(s) === w) void hydrate(s);
        },
        snapshot(_at, value) {
          if (!mine()) return;
          const first = !w.started;
          w.started = true;
          w.retry.reset();
          const message = value as PlaneMessage;
          if (w.agentId === null) w.fold.message(message);
          if (w.agentId === null) w.drew.message(message); // RW5
          if (primary(s) === w) s.accepted.clear(); // UC-1: a reset; the requests restated after it wait again
          emitPlane(s, { watch: w.id, messages: [message] });
          if (w.paused !== null) {
            w.paused = null;
            emitPlane(s, { watch: w.id, resumed: true });
          }
          if (primary(s) === w) changed(s);
          if (w.agentId === null && (first || primary(s) === w)) void hydrate(s);
        },
        event(_at, body) {
          if (!mine()) return;
          if (record(body)?.omitted !== undefined) return reopen(s, w); // a message too large to carry: the view is no longer whole
          const message = body as PlaneMessage;
          if (w.agentId === null) w.fold.message(message);
          if (w.agentId === null) w.drew.message(message); // RW5
          emitPlane(s, { watch: w.id, messages: [message] });
          answered(w, message);
          if (primary(s) !== w) return;
          changed(s);
          const step = record(message.body);
          if (message.kind === 'step-end' && (step?.agentId ?? null) === null && now() - s.hydratedAt >= timing.hydrateEveryMs) void hydrate(s);
        },
        paused(reason) {
          if (!mine()) return;
          w.paused = reason;
          emitPlane(s, { watch: w.id, paused: reason });
        },
        resumed() {
          if (!mine()) return;
          w.paused = null;
          emitPlane(s, { watch: w.id, resumed: true });
        },
        ended(reason) {
          if (!mine()) return;
          w.sub = null;
          if (reason === 'closed') return endWatch(s, w, reason); // the link closed for good
          if (w.view.state().reason === 'removed') return revoked(s);
          if (reason === 'not-offered') return endWatch(s, w, reason); // a subagent's, on an endpoint without rl2.agent-scope
          // The endpoint collapses every sminos end to `unavailable`: a fresh subscription, with backoff. A pause is told
          // again when its reason changes (board #525: a `grade` after the link's own pause is the page's to hear).
          if (w.paused !== reason) {
            w.paused = reason;
            emitPlane(s, { watch: w.id, paused: reason });
          }
          if (w.agentId === null) changed(s);
          w.retry.later(() => subscribe(s, w));
        },
      },
    );
  }

  /** A discontinuity: what the watch drew no longer follows; its next snapshot starts it again. */
  function reset(s: Session, w: Watch): void {
    emitPlane(s, { watch: w.id, reset: true });
    for (const kind of [...w.requests.keys()]) release(w, kind);
  }

  /** The view opened afresh under a new subscription, whose snapshot is a reset. */
  function reopen(s: Session, w: Watch): void {
    w.sub?.close();
    w.sub = null;
    subscribe(s, w);
  }

  function endWatch(s: Session, w: Watch, reason: string | null): void {
    if (w.ended) return;
    w.ended = true;
    // RW5: let go by its window, the last of the session's
    const refused = w.paused === 'grade'; // it may not be this person's to read any more: what was kept of it isn't kept on
    const kept = reason === null && !refused && w.agentId === null && !hasMain(s, w) ? (w.drew.kept() ?? w.given) : null;
    if (kept !== null) keptA?.put(s.link, s.id, kept, 2 * kept.message.length);
    w.token = {};
    w.view.close();
    w.sub?.close();
    w.sub = null;
    w.retry.stop();
    w.offGone();
    for (const kind of [...w.requests.keys()]) release(w, kind);
    for (const resolve of [...w.reads.values()]) resolve({ ok: false, code: 'failed', message: 'the view of the session ended' });
    w.reads.clear();
    if (reason !== null) emitPlane(s, { watch: w.id, ended: reason });
    if (w.said !== '') deps.emit(s.machine, 'remote.view', { appSessionId: s.id as AppSessionId, watch: w.id, view: null });
    s.watches.delete(w.id);
    if (s.watches.size === 0) {
      if (s.last !== '' && s.last !== 'null') deps.emit(s.machine, 'laneA.changed', { appSessionId: s.id as AppSessionId, state: null });
      s.last = 'null';
      sayStated(s);
      forget(s);
      return;
    }
    changed(s);
  }

  // ---- Reads -------------------------------------------------------------------------------------------------------------

  /** A message that answers a read or a request of its kind. */
  function answered(w: Watch, m: PlaneMessage): void {
    if (m.kind === 'rows' || m.kind === 'diff' || m.kind === 'output') return release(w, m.kind);
    if (m.kind !== 'read') return;
    const body = record(m.body);
    const resolve = typeof body?.id === 'string' ? w.reads.get(body.id) : undefined;
    if (resolve === undefined) return;
    w.reads.delete(body!.id as string);
    const error = record(body!.error);
    resolve(error === null ? { ok: true, result: body!.result ?? null } : { ok: false, code: readCode(error.code), message: typeof error.message === 'string' ? error.message : String(error.code) });
  }

  function readCode(code: unknown): Exclude<ReadOutput, { ok: true }>['code'] {
    return code === 'no-bridge' || code === 'unsupported' || code === 'timeout' || code === 'busy' ? code : 'failed';
  }

  function release(w: Watch, kind: string): void {
    const slot = w.requests.get(kind);
    if (slot === undefined) return;
    if (slot.timer !== null) clearTimeout(slot.timer);
    slot.timer = null;
    slot.busy = false;
    const next = slot.waiting.shift();
    if (next !== undefined) next();
    else w.requests.delete(kind);
  }

  /** The watch's one outstanding request of `kind`: resolves once it is this caller's turn. */
  function take(w: Watch, kind: string): Promise<void> {
    let slot = w.requests.get(kind);
    if (slot === undefined) w.requests.set(kind, (slot = { busy: false, waiting: [], timer: null }));
    const held = slot;
    const start = () => {
      held.busy = true;
      held.timer = setTimeout(() => release(w, kind), timing.readMs);
    };
    if (!held.busy) {
      start();
      return Promise.resolve();
    }
    return new Promise((resolve) => held.waiting.push(() => (start(), resolve())));
  }

  const callError = (error: { code: string; message?: string }, machine: string): ReadOutput => ({
    ok: false,
    code: error.code === 'timeout' ? 'timeout' : error.code === 'busy' ? 'busy' : 'failed',
    message: error.code === 'offline' ? silentWords(machine) : (error.message ?? `refused by ${machine} (${error.code})`),
  });

  async function read(s: Session | null, watchId: string, kind: ReadKind, args?: Fields): Promise<ReadOutput> {
    const w = s?.watches.get(watchId);
    if (s === null || w === undefined) return { ok: false, code: 'no-bridge', message: NOT_OPEN };
    if (w.agentId !== null && kind !== 'rows' && kind !== 'output') return { ok: false, code: 'unsupported', message: AGENT_READ };
    if (kind === 'rows' || kind === 'diff' || kind === 'output') {
      await take(w, kind);
      if (w.ended || w.sub === null) {
        release(w, kind);
        return { ok: false, code: 'failed', message: 'the view of the session is reconnecting' };
      }
      const result = await s.link.call(`sminos.${kind}`, { session: s.id, sub: w.sub.id, ...args });
      if (!result.ok) {
        release(w, kind);
        return callError(result.error, s.link.name);
      }
      if (w.ended) return { ok: false, code: 'failed', message: 'the view of the session ended' };
      return { ok: true, result: result.output };
    }
    if (w.sub === null) return { ok: false, code: 'failed', message: 'the view of the session is reconnecting' };
    const id = `r${++readSeq}`;
    const answer = new Promise<ReadOutput>((resolve) => {
      const timer = setTimeout(() => {
        w.reads.delete(id);
        resolve({ ok: false, code: 'timeout', message: `${s.link.name} didn’t answer in time` });
      }, timing.readMs);
      w.reads.set(id, (output) => (clearTimeout(timer), resolve(output)));
    });
    const asked = await s.link.call('sminos.read', { session: s.id, sub: w.sub.id, id, what: kind, ...(args !== undefined && { args }) });
    if (!asked.ok) {
      w.reads.get(id)?.(callError(asked.error, s.link.name));
      w.reads.delete(id);
    }
    return answer;
  }

  /** The override, the model and the mode the plane doesn't carry, from the bridge's `read status`. */
  async function hydrate(s: Session): Promise<void> {
    const w = primary(s);
    if (w === null) return;
    s.hydratedAt = now();
    const launch = w.fold.launch(); // the process the read asks: its mode is that process's alone
    const ticket = (s.statusRead = {});
    const answer = await read(s, w.id, 'status');
    if (s.statusRead !== ticket) return; // a reply replayed across a drop cannot displace the fresh read
    if (!answer.ok && w.ended && primary(s)?.started) return hydrate(s); // the surviving window still needs this read
    if (!answer.ok) return deps.log(`lane A: ${s.link.name}/${s.id}: read status: ${answer.message}`);
    const result = record(answer.result);
    const o = record(result?.override);
    const override = o === null ? null : { model: typeof o.model === 'string' ? o.model : null, effort: typeof o.effort === 'string' ? o.effort : null };
    s.status = { model: typeof result?.model === 'string' ? result.model : null, override: override === null || (override.model === null && override.effort === null) ? null : override, mode: modeOf(result), launch };
    if (s.watches.size > 0) changed(s);
  }

  // ---- Sends -------------------------------------------------------------------------------------------------------------

  function setDelivery(s: Session, key: DeliveryKey, fields: Partial<Delivery>): void {
    const d = s.deliveries.get(keyOf(key));
    if (d === undefined) return;
    Object.assign(d, fields);
    if (fields.state !== undefined && fields.state !== 'queued' && fields.state !== 'submitted') d.settled = 'unseen';
    if (s.watches.size === 0) return;
    if (primary(s) !== null) seen(s);
    changed(s);
  }

  /** A window has the session: its settled sends stay `deliveryKeptMs` more. */
  function seen(s: Session): void {
    for (const [key, d] of s.deliveries) {
      if (d.settled !== 'unseen') continue;
      d.settled = 'seen';
      setTimeout(() => {
        if (s.deliveries.get(key) !== d) return;
        s.deliveries.delete(key);
        if (s.watches.size > 0) changed(s);
      }, timing.deliveryKeptMs);
    }
  }

  /** Only a person's plain Send can go to a stopped terminal. A caption belongs to the launch that took its files. */
  async function readyToSend(s: Session | null, attempt?: Attempt, shown?: string) {
    const live = await liveWithin(s, 'send', attempt);
    if (s === null || attempt === undefined || shown !== undefined || 's' in live || live.state !== 'refused' || live.code !== 'not-running') return live;
    if (attempt.conversation !== null && attempt.conversation !== s.id) return refused('moved', wakingWords('moved', s.link.name));
    if (now() >= attempt.pressedAt + GRACE_MS) return refused('late', `the session isn’t running on ${s.link.name}. Send it again to start it`);
    return { s, wake: attempt };
  }

  /** The engine id names the conversation; sminos owns both the start and the delivery, under this one recorded id. */
  async function wakingSend(s: Session, text: string, attempt: Attempt, progress: (is: ActProgress) => void): Promise<ActOutcome> {
    const handle = s.link.act({
      action: TERMINAL_WAKING_SEND, requires: TERMINAL_WAKES_CAPABILITY,
      args: { session: s.id, text, ...(attempt.resume && { resume: true }) },
      pressedAt: attempt.pressedAt, sendBy: attempt.pressedAt + GRACE_MS,
      ...attempt.hooks('laneA.send'), // A rolled-back app must still recognize the delivery when it asks the ledger.
    });
    attempt.made(handle);
    const off = handle.onProgress(progress);
    return toldGone(s, await handle.outcome.finally(off));
  }

  async function send(s: Session | null, text: string, attempt?: Attempt, shown?: string): Promise<LaneASendOutput> {
    if (text.trimStart().startsWith('/')) return Promise.resolve({ key: null, state: 'refused', reason: 'a slash command goes as a command, not as words', code: 'bad-args' });
    const live = await readyToSend(s, attempt, shown);
    if (!('s' in live)) {
      const r = live as Extract<ControlResult, { state: 'refused' }>;
      return Promise.resolve({ key: null, state: 'refused', reason: r.message, code: r.code });
    }
    const session = live.s;
    if (session.sends.length >= timing.sendQueueMax) return Promise.resolve({ key: null, state: 'refused', reason: 'too many messages waiting for this session', code: 'busy' });
    const key: DeliveryKey = { writer, seq: ++sendSeq };
    session.deliveries.set(keyOf(key), { key, at: new Date(now()).toISOString(), state: 'queued' });
    return new Promise((resolve) => {
      const entry: Send = { key, text, attempt, shown, answer: resolve, timer: null };
      if (attempt === undefined) entry.timer = setTimeout(() => {
        entry.timer = null;
        if (entry.answer === null) return;
        entry.answer = null;
        resolve({ key, state: 'queued' });
      }, timing.sendAnswerMs);
      session.sends.push(entry);
      changed(session);
      void pump(session);
    });
  }

  /** The session's sends, one at a time: the next act is created only once the one before has its outcome. */
  async function pump(s: Session): Promise<void> {
    if (s.sending) return;
    s.sending = true;
    try {
      for (let head = s.sends[0]; head !== undefined; head = s.sends[0]) {
        const live = await readyToSend(s.watches.size === 0 ? null : s, head.attempt, head.shown);
        let fate: ReturnType<typeof sendFate>;
        if (!('s' in live)) {
          const r = live as Extract<ControlResult, { state: 'refused' }>;
          fate = { state: 'refused', reason: r.message, code: r.code };
        } else if (head.shown !== undefined && (!('launch' in live) || head.shown !== live.launch)) {
          fate = { state: 'refused', reason: 'the terminal session changed', code: 'context' };
        } else {
          const { key } = head;
          const progress = (is: ActProgress) => setDelivery(s, key, { code: is === 'unknown' ? 'checking' : undefined });
          const outcome = 'wake' in live
            ? await wakingSend(s, head.text, live.wake, progress)
            : await act(live, 'send', { text: head.text }, { progress, attempt: head.attempt, pressedAt: Date.parse(s.deliveries.get(keyOf(key))!.at) });
          fate = sendFate(outcome, s.link.name);
        }
        setDelivery(s, head.key, { ...fate, code: fate.code });
        s.sends.shift();
        if (head.timer !== null) clearTimeout(head.timer);
        if (head.answer !== null) {
          const answer = head.answer;
          head.answer = null;
          answer({ key: head.key, ...fate } as LaneASendOutput);
        }
      }
    } finally {
      s.sending = false;
      forget(s);
    }
  }

  // ---- Answers -----------------------------------------------------------------------------------------------------------

  // `presented`: the request `client`'s window showed (RW6); without it, whatever its watch lists under the id
  function answer(link: RemoteLink, id: string, request: string, given: RequestAnswer, client: ClientRef, presented?: LaneAPresentedAnswer): Promise<LaneAAnswerOutput> {
    const s = sessionOf(link, id, false);
    const watched = s !== null && hasMain(s) && stateOf(s)?.bridge !== 'starting'; // RW10 G1: with nothing of it here yet, the card is the feed's
    const offline = (): LaneAAnswerOutput => {
      const { code, message } = controlOf({ state: 'refused', reason: 'offline' }, link.name, 'answer') as Extract<ControlResult, { state: 'refused' }>;
      return { outcome: 'refused', code, message };
    };
    if (!watched && presented !== undefined && deps.request !== undefined) {
      const ask = deps.request;
      if (link.peerCapabilities() === null) return Promise.resolve(offline()); // up, but between two channels: nothing to press on
      return onThisChannel(link, (held) => unwatched(link, id, request, given, client, presented, ask, () => (held() ? null : offline())), offline);
    }
    if (s === null) return answerOn(s, request, given, client, presented, () => true);
    return onThisChannel(s.link, (held) => answerOn(s, request, given, client, presented, held), offline);
  }
  async function answerOn(s: Session | null, request: string, given: RequestAnswer, client: ClientRef, presented: LaneAPresentedAnswer | undefined, held: () => boolean): Promise<LaneAAnswerOutput> {
    const live = liveFor(s, null);
    if (!('s' in live)) {
      const r = live as Extract<ControlResult, { state: 'refused' }>;
      return { outcome: 'refused', code: r.code, message: r.message };
    }
    const own = ownOf(live.s, client.id);
    const closed = answersClosed(own.view.state(), live.s.link.name); // RW4: it may have been answered elsewhere
    if (closed !== null) return { outcome: 'refused', code: 'offline', message: closed };
    const { fold } = own;
    const raised = fold.raised(request);
    if (raised === null) {
      const settled = fold.settledOf(request, presented);
      // A card can precede the same raise on this watch. Keep the channel and the exact request it showed.
      if (settled === null && presented !== undefined && deps.request !== undefined && presented.launch === live.launch) {
        return unwatched(live.s.link, live.s.id, request, given, client, presented, deps.request, () => held() ? null : { outcome: 'refused', code: 'offline', message: silentWords(live.s.link.name) });
      }
      return { outcome: 'not_pending', settled, message: settled === null ? 'it is no longer pending' : `already answered: ${settled.outcome} by ${settled.by}` };
    }
    const stale: LaneAAnswerOutput = { outcome: 'refused', code: 'request-changed', message: REQUEST_CHANGED_WORDS(live.s.link.name) };
    if (presented !== undefined && !(await sameRequestShown(presented, { launch: live.launch, input: raised.input, appearance: raised.appearance }))) return stale;
    if (typeof raised.deadline === 'string' && Date.parse(raised.deadline) - timing.deadlineSlackMs <= now()) {
      return PAST_WINDOW;
    }
    const read = answerIntent({ raised, answer: given, controls: live.state.controls });
    if (!read.ok) return { outcome: 'refused', code: read.code, message: read.message };
    if (read.intent.kind === 'dismiss') {
      if (!relaysDismiss(live.state.controls, live.s.link.peerCapabilities(), raised.appearance)) return { outcome: 'refused', code: 'unsupported', message: DISMISS_GAP(live.s.link.name) };
      if (presented?.appearance === undefined) return stale;
    }
    let digest: { session: string; request: string; tool: string; input_sha256: string };
    try {
      digest = { session: live.s.id, request, tool: raised.tool, input_sha256: await inputSha256(raised.input as JsonValue) };
    } catch {
      return { outcome: 'refused', code: 'bad-args', message: 'the request’s input has no canonical form' };
    }
    const args = await argsOf(read.intent, digest, raised.appearance, presented);
    if ('outcome' in args) return args.outcome === 'stale' ? stale : args;
    const { rpc } = args;
    const outcome: ActOutcome = !held() ? { state: 'refused', reason: 'offline' } : await act(live, rpc, args.args, { target: request, requestDigest: digest, client, appearance: presented?.appearance ?? null });
    if (outcome.state === 'done') taken(live.s, request, { launch: live.launch, appearance: raised.appearance });
    return outcomeOf(outcome, live.s.link.name, rpc, fold.settledOf(request, presented));
  }

  /** The machine took an answer to that raise of the request: said to every window, where the session's view still has it. */
  function taken(s: Session, request: string, at: { launch: string; appearance?: string }): void {
    // UC-1: an old acceptance must not displace a successor's while its settlement follows on the plane.
    const current = primary(s)?.fold;
    if (current?.launch() === at.launch && current.raised(request)?.appearance === at.appearance) s.accepted.set(request, at);
    if (s.watches.size > 0) changed(s);
  }

  /**
   * RW10 G1: the same for a session no window here watches yet, from a card that drew the request alone (`attention.request`,
   * @shared/lane-a/asked). It is held against what the machine last said of that request, asked again only where nothing
   * is held of it, so it costs one exchange; whether that still stands, the session's own controls and this device's
   * rights are the machine's and its sminos's to say, as they are for any answer when it lands.
   */
  async function unwatched(link: RemoteLink, id: string, request: string, given: RequestAnswer, client: ClientRef, presented: LaneAPresentedAnswer, ask: NonNullable<RemoteLaneADeps['request']>, ended: () => LaneAAnswerOutput | null): Promise<LaneAAnswerOutput> {
    const gone = (message = 'it is no longer pending'): LaneAAnswerOutput => ({ outcome: 'not_pending', settled: null, message });
    const answer = await ask(link.machine, id, request, 'kept');
    if (answer === null) return gone();
    if (!answer.ok) return { outcome: 'refused', code: answer.error.code === 'host_unavailable' ? 'offline' : answer.error.code, message: answer.error.message };
    const { event, asked } = answer.value;
    if (event === null || asked === undefined) return gone();
    const stale: LaneAAnswerOutput = { outcome: 'refused', code: 'request-changed', message: REQUEST_CHANGED_WORDS(link.name) };
    if (asked.launch === null || !isAsked(presented, asked)) return stale;
    if (asked.deadline !== undefined && Date.parse(asked.deadline) - timing.deadlineSlackMs <= now()) return PAST_WINDOW;
    const read = answerIntent({ raised: raisedOf(event, asked), answer: given, controls: UNHEARD });
    if (!read.ok) return { outcome: 'refused', code: read.code, message: read.message };
    if (read.intent.kind === 'dismiss') {
      if (!relaysDismiss(UNHEARD, link.peerCapabilities(), asked.appearance)) return { outcome: 'refused', code: 'unsupported', message: DISMISS_GAP(link.name) };
      if (presented.appearance === undefined) return stale;
    }
    const digest = { session: id, request, tool: asked.tool, input_sha256: asked.inputSha256 };
    const args = await argsOf(read.intent, digest, asked.appearance, presented);
    if ('outcome' in args) return args.outcome === 'stale' ? stale : args;
    const over = ended(); // asked in the step that makes the act
    if (over !== null) return over;
    const s = sessionOf(link, id, true)!;
    const outcome = await act({ s, launch: asked.launch }, args.rpc, args.args, { target: request, requestDigest: digest, client, appearance: presented.appearance ?? null });
    if (outcome.state === 'done') taken(s, request, { launch: asked.launch, appearance: asked.appearance }); // it may have been opened since
    return outcomeOf(outcome, link.name, args.rpc, null);
  }

  type Digest = { session: string; request: string; tool: string; input_sha256: string };
  /** An answer's act as sminos takes it; `stale` where its suggestion is not the one the window showed. */
  async function argsOf(intent: AnswerIntent, digest: Digest, appearance: string | undefined, presented: LaneAPresentedAnswer | undefined): Promise<{ rpc: 'answer' | 'decide' | 'dismiss'; args: Fields } | { outcome: 'stale' } | Extract<LaneAAnswerOutput, { outcome: 'refused' }>> {
    const rpc = intent.kind === 'answers' ? 'answer' : intent.kind === 'dismiss' ? 'dismiss' : 'decide';
    let args: Fields;
    if (intent.kind === 'answers') args = { answers: intent.answers, digest };
    else if (intent.kind === 'dismiss') args = { digest };
    else if (intent.kind === 'deny') args = { decision: 'deny', ...(intent.message !== undefined && { message: intent.message }), digest };
    else if (intent.kind === 'allow') args = { decision: 'allow', digest };
    else {
      const sha256 = await suggestionSha256(intent.suggestion);
      if (sha256 === null) return { outcome: 'refused', code: 'bad-args', message: 'the suggestion has no canonical form' };
      if (presented !== undefined && presented.suggestionSha256 !== sha256) return { outcome: 'stale' };
      args = { decision: 'allow', scope: { suggestion: 0, sha256, destination: intent.destination }, digest };
    }
    if (appearance !== undefined) args.appearance = appearance;
    return { rpc, args };
  }

  /** What became of an answer's act. */
  function outcomeOf(outcome: ActOutcome, machine: string, rpc: string, settled: ReturnType<RemoteFold['settledOf']>): LaneAAnswerOutput {
    if (outcome.state === 'done') return { outcome: 'delivered' };
    if (outcome.state === 'unknown') return { outcome: 'unknown', why: 'gone' };
    const result = controlOf(outcome, machine, rpc) as Extract<ControlResult, { state: 'refused' }>;
    if (result.code === 'digest-mismatch') return { outcome: 'refused', code: 'request-changed', message: REQUEST_CHANGED_WORDS(machine) };
    if (result.code === 'not-pending') return { outcome: 'not_pending', settled, message: result.message };
    return { outcome: 'refused', code: result.code, message: result.message };
  }

  async function model(s: Session | null, change: { model?: string | null; effort?: string | null }, shown: Shown | null): Promise<ControlResult> {
    // Only what changed: sminos's RPC keeps the other from a live read under its own per-session lock.
    const result = await control(s, 'model', { ...(change.model !== undefined && { model: change.model }), ...(change.effort !== undefined && { effort: change.effort }) }, undefined, { shown });
    if (s !== null && s.watches.size > 0 && result.state !== 'refused') void hydrate(s);
    return result;
  }

  // ---- Dispatch ----------------------------------------------------------------------------------------------------------

  async function media(s: Session | null, input: Fields, attempt?: Attempt): Promise<ControlResult> {
    if (!input.shown) return refused('unsupported', MEDIA_GAP);
    const live = liveFor(s, 'media');
    if (!('s' in live)) return live;
    const { launch, state, s: { link, id } } = live;
    if (input.shown !== launch || (input.conversation !== undefined && input.conversation !== id)) return refused('context', MEDIA_GAP);
    if (!state.controls.media?.available) return refused('unsupported', state.controls.media?.reason ?? MEDIA_GAP);
    if (!peerLists(link, TERMINAL_MEDIA_CAPABILITY)) return refused('unsupported', `Update MAWS on ${link.name} to attach a file.`);
    const checked = checkUpload(input.files as Parameters<typeof checkUpload>[0]);
    if (!checked.ok) return refused('bad-args', checked.reason);
    if (checked.files.reduce((sum, f) => sum + f.bytes.length, 0) > MEDIA_TOTAL) return refused('bad-args', 'Attach at most 36 MB at a time.');
    const files = checked.files.map(({ name, ext, mediaType, bytes }, index) => ({
      name: /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) ? name : `attachment-${index + 1}.${ext}`,
      mediaType, bytes: bytes.length,
    }));
    const body = Buffer.concat(checked.files.map((f) => f.bytes));
    const outcome = await sendParts(link, TERMINAL_MEDIA_CAPABILITY, body, now, (part, last) => {
      // Only the final act can put anything in the session. Its opId, not a prefix's, belongs to the press.
      const hooks = last ? attempt?.hooks('laneA.media') : undefined;
      const handle = link.act({
        action: last ? 'sminos.mediaCommit' : 'endpoint.mediaPart', session: id, context: { lane: 'A', session: id, launch },
        args: { session: id, files, part }, requires: TERMINAL_MEDIA_CAPABILITY, atOnce: true,
        ...hooks,
        open: () => {
          const current = liveFor(s, 'media');
          return (attempt?.open() ?? true) && 's' in current && current.launch === launch && current.state.controls.media?.available === true;
        },
      });
      if (last) attempt?.made(handle);
      return handle;
    });
    if (outcome.state === 'done' && outcome.interrupted) return { state: 'done', result: { ...record(outcome.result), interrupted: true } };
    return controlOf(outcome, link.name, 'media');
  }

  async function run(link: RemoteLink, name: LaneACommand, input: Fields, ctx: MainContext): Promise<unknown> {
    if (name === 'laneA.list') return { states: [...machineOf(link).values()].map(stateOf).filter((x): x is LaneAState => x !== null) };
    // UX wave U1a: a session machine's endpoint tells its own spine, inside its daemon; it never crosses a link
    if (name === 'laneA.accepted' || name === 'laneA.fate') throw new Error(ACCEPTED_IS_LOCAL);
    const id = String(input.appSessionId);
    machineOf(link); // a link made again: what the last one's end left is settled first
    if (name === 'laneA.watch' && machines.get(link.machine)?.gone.has(id) === true) {
      deps.emit(link.machine, 'remote.view', { appSessionId: id as AppSessionId, view: REVOKED }); // RW4: a page that hears it only now (a reload, a second window)
      throw new Error(REVOKED_WORDS(link.name));
    }
    const s = sessionOf(link, id, name === 'laneA.watch');
    const shown = ctx.shown ?? null; // RW10 G2
    switch (name) {
      case 'laneA.state':
        return s === null ? null : stateOf(s);
      case 'laneA.watch': {
        const agentId = typeof input.agentId === 'string' ? input.agentId : null;
        // an endpoint that says it lists no rl2.agent-scope is asked nothing (one met later ends the watch `not-offered`)
        if (agentId !== null && link.peerCapabilities() !== null && !peerLists(link, 'rl2.agent-scope')) {
          forget(s!);
          throw new Error(AGENT_SCOPE_GAP(link.name));
        }
        return { watch: watch(s!, ctx.client, agentId) };
      }
      case 'laneA.unwatch': {
        const w = s?.watches.get(String(input.watch));
        if (s !== null && w !== undefined) endWatch(s, w, null);
        return undefined;
      }
      case 'laneA.catalog':
        return s === null ? null : (primary(s)?.fold.catalog() ?? null);
      case 'laneA.read':
        return read(s, String(input.watch), input.kind as ReadKind, record(input.args) ?? undefined);
      case 'laneA.send':
        return send(s, String(input.text), ctx.attempt, input.shown as string | undefined);
      case 'laneA.interrupt':
        return interrupt(s, input.presented as LaneAPresentedStop | undefined, ctx.client);
      case 'laneA.answer':
        return answer(link, id, String(input.request), input.answer as RequestAnswer, ctx.client, input.presented as LaneAPresentedAnswer | undefined);
      case 'laneA.model':
        return model(s, input as { model?: string | null; effort?: string | null }, shown);
      case 'laneA.command':
        return control(s, 'command', { name: input.name, ...(input.args !== '' && { args: input.args }) }, String(input.name), { attempt: ctx.attempt, ...(ctx.attempt === undefined && { shown }) }); // one that was typed is a message, its conversation's
      case 'laneA.btw':
        return control(s, 'btw', { prompt: input.prompt }, undefined, { shown });
      case 'laneA.compact':
        return control(s, 'compact', input.instructions === undefined ? {} : { instructions: input.instructions }, undefined, { shown });
      case 'laneA.stopAgent':
        return control(s, 'stop-agent', { agentId: input.agentId }, String(input.agentId), { shown });
      case 'laneA.tell':
        return control(s, 'tell', { agentId: input.agentId, text: input.text }, String(input.agentId), { shown });
      case 'laneA.stopTask':
        return refused('unsupported', STOP_TASK_GAP);
      case 'laneA.media':
        return media(s, input, ctx.attempt);
    }
  }

  return {
    async dispatch(link, name, input, ctx) {
      try {
        const output = await run(link, name, (record(input) ?? {}), ctx);
        return validateCommandOutput(name, output) as CommandResult<CommandName>;
      } catch (error) {
        deps.log(`lane A: ${name} for ${link.name} failed: ${(error as Error).message}`);
        return { ok: false, error: ipcError('internal', (error as Error).message) };
      }
    },
    refresh() {
      for (const [machine, { link, gone }] of machines) {
        for (const [id, entry] of [...gone]) {
          if (link.ended() === 'closed') {
            back(link, gone, id); // the machine left the roster: its next link says anew
            continue;
          }
          const on = deps.shown?.(machine, id) === true;
          if (on && !entry.shown && link.state() === 'up') askAgain(link, gone, id);
          entry.shown = on;
        }
      }
    },
    stop() {
      for (const { sessions, gone, off } of [...machines.values()]) {
        for (const unsubscribe of off) unsubscribe();
        for (const { asked } of gone.values()) asked?.close();
        for (const s of [...sessions.values()]) for (const w of [...s.watches.values()]) endWatch(s, w, 'closed');
      }
      machines.clear();
    },
  };
}
