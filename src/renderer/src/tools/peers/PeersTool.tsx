// The Peers tool (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6, §7; R2, R3): one single-instance, pinnable
// tool beside Agents, whose body is the shown session's peers or one peer's conversation (the drill-in, PeerDrillIn.tsx;
// Back is a state change, the host sees one tab). Its state is a small handle holding an immutable snapshot the body reads through
// useSyncExternalStore, modelled on the Agents tool's (`SubagentsHandle`): its view state belongs to one session and
// resets when a pinned tab's session changes under it.
//
// While the tab is in view (selected, the panel not collapsed or covered, and the window's document not hidden) the body
// shows its session through the store (`showPeers`): main holds the machine's listing for it and the list is asked for,
// and again at each raise. A turn of the shown session that ends while in view is said to main (`peers.touch`), since a
// spawn is made inside a turn. The turn's end is the session's digest leaving a busy phase (working, waiting) for a
// settled one (idle, exited, failed), an engine's start being no turn: the one turn signal the window holds for every
// session of this Mac whatever runs it, MAWS's engine or a bridge. `lastTurnEndedAt` is not one: for a terminal's session the index takes it from the
// transcript's last record, which a prompt or a tool's result inside the turn moves. A session with no digest (another
// machine's) says none; its spawns reach the listing by their arrival.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { SessionDigest } from '@shared/ipc/schema';
import { useShown } from '../../app/shown';
import type { AppSessionId } from '@shared/graph/ids';
import type { PanelTool, PanelToolContext } from '../../panel/tool';
import type { DeliveryKey } from '@shared/ipc/schema/lane-a';
import type { PeersRead } from '@shared/peers/model';
import { sameKey, type PendingSend } from '../../stores/lane-a';
import { useSessions } from '../../stores/sessions';
import { PEERS_COPY } from './copy';
import { PeerDrillIn, peerAlong } from './PeerDrillIn';
import { ENDED_AT_FIRST, PeerList } from './PeerList';
import { PeersIcon } from './PeersIcon';
import { showPeers, touchPeers, usePeers } from './store';

export const PEERS_TOOL_ID = 'peers';

// `peer`, a peer's target to open, is the drill-in's (M3); `appSessionId`, the session the selection belongs to, so a
// pinned tab holding another session's view follows it first.
export interface PeersParams {
  peer?: AppSessionId;
  appSessionId?: AppSessionId;
}

// M3: the list, or one peer's conversation; `path`, the keys of the answers that led to the peer, from the shown
// session's to the one that holds it (a level's, for a nested peer), which the drill-in keeps while it is open
export type PeersView = { kind: 'list' } | { kind: 'peer'; target: AppSessionId; path: readonly AppSessionId[] };

export interface PeersState {
  appSessionId: AppSessionId | null; // the session the view state belongs to
  view: PeersView;
  endedOpen: boolean;
  endedShown: number;
  scrollTop: number;
  sending: ReadonlySet<AppSessionId>; // M3: the peers a send is in flight to
  inputs: ReadonlyMap<AppSessionId, PeerInputState>; // M3: each peer's input, by its target
}

/**
 * What a send came to, drawn above the input until dismissed: `chooser`, with Go to session; `again`, with Send again and
 * Discard; `detail`, sminos's own words under it (a held message's reason, M4).
 */
export type SendLine = { words: string; text: string; chooser?: true; again?: true; detail?: string };

/** M4: a message the wake had sminos record, by the id sminos gave it, drawn until its receipt is seen or it is dismissed. */
export type RecordedSend = { id: string; text: string };

/**
 * M3: a peer's input, kept by the tool so it survives Back, a pinned tab's follow and a send that settles while the
 * drill-in is closed, and goes with the tab, or with the peer once an answer on the path it was opened by confirms the
 * peer is no longer there (§3; the closing review's scalpel-1#5): a failed read or an answer not yet back keeps it. A
 * send that settles after that is drawn nowhere. `refilledFrom`: the late refusal whose text the draft is, while untouched.
 */
export interface PeerInputState {
  draft: string;
  refilledFrom: DeliveryKey | null;
  line: SendLine | null;
  recorded: readonly RecordedSend[]; // M4
}
const NO_INPUT: PeerInputState = { draft: '', refilledFrom: null, line: null, recorded: [] };

const LIST: PeersView = { kind: 'list' };
const AT_FIRST = { view: LIST, endedOpen: false, endedShown: ENDED_AT_FIRST, scrollTop: 0 } as const;

export class PeersHandle {
  private state: PeersState;
  private readonly listeners = new Set<() => void>();
  private readonly refusals = new Set<string>(); // M3: the late refusals whose text was offered back, each once
  private readonly paths = new Map<AppSessionId, readonly AppSessionId[]>(); // each opened peer's path, which confirms its removal
  private readonly withdrawals = new Map<AppSessionId, number>(); // how many times each peer's input went with it
  private readonly offAnswers: () => void;

  constructor(appSessionId: AppSessionId | null, params: PeersParams | undefined) {
    this.state = { appSessionId, ...AT_FIRST, sending: new Set(), inputs: new Map() };
    this.offAnswers = usePeers.subscribe((s, before) => {
      if (s.answers !== before.answers) this.prune(s.answers);
    });
    this.open(params);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.state;

  private update(patch: Partial<PeersState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  // X5's `open`: the session the params name is followed, then the peer they name opened, found in that session's answer.
  open = (params: PeersParams | undefined) => {
    if (params?.appSessionId !== undefined) this.follow(params.appSessionId);
    const session = this.state.appSessionId;
    if (params?.peer !== undefined && session !== null) this.openPeer(params.peer, [session]);
  };

  // M3: a row opens its peer's conversation in the panel; Back returns to the list as it was
  openPeer = (target: AppSessionId, path: readonly AppSessionId[]) => {
    this.paths.set(target, path);
    this.update({ view: { kind: 'peer', target, path } });
  };

  // §3: a peer an answer on its path no longer holds goes, and its input with it
  private prune(answers: ReadonlyMap<AppSessionId, PeersRead>): void {
    for (const [target, path] of this.paths) {
      if (peerAlong(answers, path, target) !== null) continue;
      this.paths.delete(target);
      this.withdrawals.set(target, this.withdrawalsOf(target) + 1);
      if (this.state.inputs.has(target)) {
        const inputs = new Map(this.state.inputs);
        inputs.delete(target);
        this.update({ inputs });
      }
    }
  }

  /** How many times the peer's input went with it: a send that settles under another count is drawn nowhere. */
  withdrawalsOf = (target: AppSessionId): number => this.withdrawals.get(target) ?? 0;

  back = () => {
    if (this.state.view.kind !== 'list') this.update({ view: LIST });
  };

  inputOf = (target: AppSessionId): PeerInputState => this.state.inputs.get(target) ?? NO_INPUT;

  private setInput(target: AppSessionId, patch: Partial<PeerInputState>): void {
    const next = { ...this.inputOf(target), ...patch };
    const inputs = new Map(this.state.inputs);
    if (next.draft === '' && next.refilledFrom === null && next.line === null && next.recorded.length === 0) inputs.delete(target);
    else inputs.set(target, next);
    this.update({ inputs });
  }

  /** What the person typed: no longer a refill. */
  setDraft = (target: AppSessionId, text: string) => this.setInput(target, { draft: text, refilledFrom: null });

  setLine = (target: AppSessionId, line: SendLine | null) => this.setInput(target, { line });

  /** M4: the wake's message sminos recorded, pending until its receipt. */
  recorded = (target: AppSessionId, send: RecordedSend) => {
    const { recorded } = this.inputOf(target);
    if (!recorded.some((each) => each.id === send.id)) this.setInput(target, { recorded: [...recorded, send] });
  };

  /** M4: the message `id` is in the peer's conversation (its receipt), or the person dismissed its line. */
  received = (target: AppSessionId, id: string) => {
    const { recorded } = this.inputOf(target);
    if (recorded.some((each) => each.id === id)) this.setInput(target, { recorded: recorded.filter((each) => each.id !== id) });
  };

  /** §8: a message refused late puts its text back in the peer's input if that is empty, once per refusal. */
  refill = (target: AppSessionId, sends: readonly PendingSend[] | undefined): void => {
    for (const send of sends ?? []) {
      const id = `${target}\n${send.key.writer}\n${send.key.seq}`;
      if (send.state !== 'refused' || this.refusals.has(id)) continue;
      this.refusals.add(id);
      if (this.inputOf(target).draft === '') this.setInput(target, { draft: send.text, refilledFrom: send.key });
    }
  };

  /** The refusal `key`'s message went again from its line: its refill leaves the input, unless the person changed it. */
  sentAgain = (target: AppSessionId, key: DeliveryKey) => {
    const { refilledFrom } = this.inputOf(target);
    if (refilledFrom !== null && sameKey(refilledFrom, key)) this.setInput(target, { draft: '', refilledFrom: null });
  };

  /** One send to a peer at a time: `run` unless a send to `target` is in flight, which answers undefined. */
  sendOnce = <T,>(target: AppSessionId, run: () => Promise<T>): Promise<T | undefined> => {
    if (this.state.sending.has(target)) return Promise.resolve(undefined);
    this.update({ sending: new Set(this.state.sending).add(target) });
    return run().finally(() => {
      const sending = new Set(this.state.sending);
      sending.delete(target);
      this.update({ sending });
    });
  };

  toggleEnded = () => this.update({ endedOpen: !this.state.endedOpen });

  showMoreEnded = (count: number) => this.update({ endedShown: count });

  setScrollTop = (scrollTop: number) => {
    if (scrollTop !== this.state.scrollTop) this.update({ scrollTop });
  };

  // A pinned tab's session changed under it: that session's list, with the fold and scroll reset (the rows opened under
  // a peer are that session's own, `useOpenPeers`). No session shown (the Overview) changes nothing.
  follow = (appSessionId: AppSessionId | null) => {
    if (appSessionId === null || appSessionId === this.state.appSessionId) return;
    this.update({ appSessionId, ...AT_FIRST });
  };

  dispose = () => this.offAnswers(); // what the tab holds of main (the watch) is the body's, released as it stops showing
}

// `starting` is no turn: an engine that starts and settles idle has run none
const BUSY: ReadonlySet<SessionDigest['phase']> = new Set(['working', 'waiting']);
const SETTLED: ReadonlySet<SessionDigest['phase']> = new Set(['idle', 'exited', 'failed']);

// The shown session's turn ends are said while the tool shows it: its digest going from busy to settled.
function useTurnEnds(appSessionId: AppSessionId | null, inView: boolean): void {
  const phase = useSessions((s) => (appSessionId === null ? null : (s.digests.get(appSessionId)?.phase ?? null)));
  const seen = useRef<{ appSessionId: AppSessionId | null; phase: SessionDigest['phase'] | null } | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = { appSessionId, phase };
    if (!inView || appSessionId === null || before === null || before.appSessionId !== appSessionId) return;
    if (before.phase !== null && BUSY.has(before.phase) && phase !== null && SETTLED.has(phase)) touchPeers(appSessionId);
  }, [appSessionId, phase, inView]);
}

function PeersBody({ state, ctx }: { state: PeersHandle; ctx: PanelToolContext }) {
  const snapshot = useSyncExternalStore(state.subscribe, state.snapshot);
  const { appSessionId } = ctx;
  const shown = useShown(); // a hidden window holds nothing of main's either
  const visible = ctx.visible && shown;
  useEffect(() => state.follow(appSessionId), [state, appSessionId]);
  useEffect(() => (appSessionId !== null && visible ? showPeers(appSessionId) : undefined), [appSessionId, visible]);
  useTurnEnds(appSessionId, visible);
  if (appSessionId === null) {
    return <p className="flex h-full items-center justify-center p-4 text-center text-ui text-fg-muted">{PEERS_COPY.noSession}</p>;
  }
  const own = snapshot.appSessionId === appSessionId; // until the follow lands, another session's view state is not shown
  const view = own ? snapshot : { ...AT_FIRST };
  if (view.view.kind === 'peer') {
    return <PeerDrillIn key={view.view.target} appSessionId={appSessionId} target={view.view.target} path={view.view.path} handle={state} inView={visible} />;
  }
  return (
    <PeerList
      key={appSessionId} // another session's list mounts afresh, its scroll restored from this session's state
      appSessionId={appSessionId}
      handle={state}
      endedOpen={view.endedOpen}
      endedShown={view.endedShown}
      scrollTop={view.scrollTop}
      inView={visible}
      onOpen={(peer, path) => state.openPeer(peer.target, path)}
    />
  );
}

export const peersTool: PanelTool<PeersHandle, PeersParams> = {
  id: PEERS_TOOL_ID,
  title: PEERS_COPY.title,
  icon: PeersIcon,
  pinnable: true,
  multiInstance: false,
  createState: (init) => new PeersHandle(init.appSessionId, init.params),
  open: (state, params) => state.open(params),
  beforeClose: () => Promise.resolve(true),
  dispose: (state) => state.dispose(),
  render: PeersBody,
};
