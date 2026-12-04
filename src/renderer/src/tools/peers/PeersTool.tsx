// The Peers tool (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6; R2): one single-instance, pinnable tool
// beside Agents, whose body is the shown session's peers (and, from M3, one peer's conversation; Back is a state change,
// the host sees one tab). Its state is a small handle holding an immutable snapshot the body reads through
// useSyncExternalStore, modelled on the Agents tool's (`SubagentsHandle`): its view state belongs to one session and
// resets when a pinned tab's session changes under it.
//
// While the tab is in view (selected, the panel not collapsed) the body shows its session through the store
// (`showPeers`): main holds the machine's listing for it and the list is asked for, and again at each raise. A turn of
// the shown session that ends while in view is said to main (`peers.touch`), since a spawn is made inside a turn.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { PanelTool, PanelToolContext } from '../../panel/tool';
import { useSessions } from '../../stores/sessions';
import { PEERS_COPY } from './copy';
import { ENDED_AT_FIRST, PeerList } from './PeerList';
import { PeersIcon } from './PeersIcon';
import { showPeers, touchPeers } from './store';

export const PEERS_TOOL_ID = 'peers';

// `peer`, a peer's target to open, is the drill-in's (M3); `appSessionId`, the session the selection belongs to, so a
// pinned tab holding another session's view follows it first.
export interface PeersParams {
  peer?: AppSessionId;
  appSessionId?: AppSessionId;
}

export interface PeersState {
  appSessionId: AppSessionId | null; // the session the view state belongs to
  endedOpen: boolean;
  endedShown: number;
  scrollTop: number;
}

const AT_FIRST = { endedOpen: false, endedShown: ENDED_AT_FIRST, scrollTop: 0 } as const;

export class PeersHandle {
  private state: PeersState;
  private readonly listeners = new Set<() => void>();

  constructor(appSessionId: AppSessionId | null, params: PeersParams | undefined) {
    this.state = { appSessionId, ...AT_FIRST };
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

  // X5's `open`: the session the params name is followed; the list is what it shows until M3 opens a peer.
  open = (params: PeersParams | undefined) => {
    if (params?.appSessionId !== undefined) this.follow(params.appSessionId);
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

  dispose = () => {}; // what the tab holds of main (the watch) is the body's, released as it stops showing
}

// The shown session's turn ends are said while the tool shows it: its last end as first seen is not one.
function useTurnEnds(appSessionId: AppSessionId | null, inView: boolean): void {
  const ended = useSessions((s) => (appSessionId === null ? null : (s.digests.get(appSessionId)?.lastTurnEndedAt ?? null)));
  const seen = useRef<{ appSessionId: AppSessionId | null; ended: string | null } | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = { appSessionId, ended };
    if (!inView || appSessionId === null || ended === null || before === null || before.appSessionId !== appSessionId || before.ended === ended) return;
    touchPeers(appSessionId);
  }, [appSessionId, ended, inView]);
}

function PeersBody({ state, ctx }: { state: PeersHandle; ctx: PanelToolContext }) {
  const snapshot = useSyncExternalStore(state.subscribe, state.snapshot);
  const { appSessionId, visible } = ctx;
  useEffect(() => state.follow(appSessionId), [state, appSessionId]);
  useEffect(() => (appSessionId !== null && visible ? showPeers(appSessionId) : undefined), [appSessionId, visible]);
  useTurnEnds(appSessionId, visible);
  if (appSessionId === null) {
    return <p className="flex h-full items-center justify-center p-4 text-center text-ui text-fg-muted">{PEERS_COPY.noSession}</p>;
  }
  const own = snapshot.appSessionId === appSessionId; // until the follow lands, another session's view state is not shown
  const view = own ? snapshot : { ...AT_FIRST };
  return (
    <PeerList
      key={appSessionId} // another session's list mounts afresh, its scroll restored from this session's state
      appSessionId={appSessionId}
      handle={state}
      endedOpen={view.endedOpen}
      endedShown={view.endedShown}
      scrollTop={view.scrollTop}
      inView={visible}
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
