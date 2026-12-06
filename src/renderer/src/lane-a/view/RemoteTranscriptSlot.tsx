// P5 O9 M9: the transcript slot of another machine's terminal session (a listed lane A row). It draws from its machine's
// plane through the page's watch (`../remote-source.ts`), older rows paged in at the top as the reader reaches it, and
// streams and rests by its controls port as a local one does. `transcript/view/TranscriptSlot.tsx` loads this module
// only when such a session is shown, so the plane transcript stays out of the transcript chunk every local tab loads.
// Peers (the closing review's scalpel-1#1): the page keeps a session's rows under its address after the view goes, and
// the transcript draws what is kept before a fresh snapshot is in. A Peers answer proves the reader may list a peer,
// not read it, so a peer's mount draws the kept rows only when a snapshot was served for the reader and the session's
// policy as they are now (`useServedFor`); otherwise it waits, drawing none, for its own watch's snapshot, or for the
// refusal that closes it.
import type { AppSessionId } from '@shared/graph/ids';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { create, useStore } from 'zustand';
import { useSessionControls } from '../../session/controls/controls-for';
import { turnAtRest } from '../../session/controls/types';
import { useTranscriptStore } from '../../stores/transcript';
import type { Row } from '../../transcript/model/rows';
import { ipcRewind } from '../../transcript/source/ipc';
import { useAgentLookup } from '../../transcript/view/agent-lookup';
import { useRegisteredActions } from '../../transcript/view/registry';
import type { TranscriptActions } from '../../transcript/view/context'; // UX wave U3b
import { Transcript, type TranscriptListHandle } from '../../transcript/view/Transcript';
import { actsOf, LIVE_LINE_ALONE, peerActions, useMountRequestRenderer, useViewLane, type TranscriptSlotProps } from '../../transcript/view/TranscriptSlot'; // Peers M3: actsOf, peerActions, useMountRequestRenderer
import { useRemoteTranscript } from '../remote-source';
import { useLaneAStreaming } from '../stream/use-overlay';
import { drawnRows } from './drawn-rows';
import { useKeepPlaceThroughOlderRows } from './keep-place';
import { useOlderPages } from './older-pages';
import { LANE_A_WORDS } from '../../session/controls/lane-a';
import { usePromptAuthor } from '../../sessions/share/reader'; // board 525
import { useCompactingSince } from '../../stores/compacting'; // UX wave U3b (M4)
import { useSheetKnown } from '../../tools/sheet/known'; // the question sheet's C6.2
import { useSessions, type SessionsState } from '../../stores/sessions'; // Peers, scalpel-1#1
import { QuietSpinner } from '../../ui/spinner'; // Peers, scalpel-1#1
import { HYDRATION } from '../../transcript/model/copy'; // Peers, scalpel-1#1
import type { PlaneTranscript } from '../plane-transcript'; // Peers, scalpel-1#1

const NO_ROWS: readonly Row[] = [];

// Peers, scalpel-1#1: whom a session's snapshot was last served for (the signed-in member, and its listing's ownership,
// policy revision and audience at that moment), by its address, for the page's run.
const useServedFor = create<{ served: ReadonlyMap<AppSessionId, string> }>()(() => ({ served: new Map() }));
const readerOf = (s: Pick<SessionsState, 'member' | 'listed'>, appSessionId: AppSessionId): string => {
  const row = s.listed.get(appSessionId);
  return JSON.stringify([s.member, row?.mine ?? null, row?.policyRev ?? null, row?.audience ?? null]);
};

// Whether a snapshot of the session was served for the reader and policy now: noted at each snapshot that lands while a
// view holds the transcript, and read against the listing as it is now.
function useServedNow(appSessionId: AppSessionId, transcript: PlaneTranscript): boolean {
  const reader = useSessions((s) => readerOf(s, appSessionId));
  const served = useServedFor((s) => s.served.get(appSessionId));
  useEffect(
    () =>
      transcript.state.subscribe((state, before) => {
        if (state.phase !== 'live' || before.phase === 'live') return;
        const now = readerOf(useSessions.getState(), appSessionId);
        useServedFor.setState((s) => ({ served: new Map(s.served).set(appSessionId, now) }));
      }),
    [appSessionId, transcript],
  );
  return served === reader;
}

/** Tests: no snapshot was served for anyone. */
export function resetServedFor(): void {
  useServedFor.setState({ served: new Map() });
}

export function RemoteTranscriptSlot({ appSessionId, className, startAt, presentation, actions: overrides, mount }: TranscriptSlotProps) {
  const registered = useRegisteredActions();
  // UX wave U3b ("Routes"): no "Fork from here": the link finds a session by a MAWS session id, which a terminal session
  // on another machine has none of (U9's rule for its session menu); and no running launch (landing 2, Interfaces §P):
  // a terminal session has no engine status, so it draws no Edit above a compaction
  const actions = useMemo(() => {
    const merged: Partial<TranscriptActions> = { ...registered, ...overrides };
    delete merged.forkFrom;
    delete merged.useRunningLaunch;
    return mount === undefined ? merged : peerActions(merged); // Peers M3
  }, [registered, overrides, mount]);
  const renderRequest = useMountRequestRenderer(appSessionId, mount); // Peers M3: a peer's scoped to it
  const transcript = useRemoteTranscript(appSessionId)!;
  const state = useStore(transcript.state);
  const storeKey = transcript.key;
  const served = useServedNow(appSessionId, transcript); // Peers, scalpel-1#1
  useAgentLookup(storeKey, appSessionId);
  const controls = useSessionControls(appSessionId);
  const atRest = turnAtRest(controls?.turn());
  const filesGap = controls?.capability('rewind-files') ?? null;
  const filesReason = filesGap !== null && !filesGap.available ? filesGap.reason : null;
  const rewind = useMemo(() => (mount === undefined ? { ...ipcRewind(appSessionId), unavailable: filesReason } : undefined), [appSessionId, filesReason, mount]); // Peers M3: none in a peer's mount
  const streaming = useLaneAStreaming(appSessionId, storeKey);
  const promptAuthor = usePromptAuthor(appSessionId); // board 525: another member's session names its prompts' authors
  const ownerLane = useViewLane(appSessionId); // UX wave U2b: its channel is not read over the link, so this app's switch decides
  const compacting = useCompactingSince(appSessionId); // UX wave U3b (M4): between its bridge's `compact` start and end
  const sheetSession = useSheetKnown(appSessionId); // the question sheet's C6.2 (Z13): its sheet rows find its sheet by its id
  // Older rows when the reader reaches the top, while what is drawn does not fill the pane, and after a page that drew
  // nothing new; the reader's place kept through each (the desk's own rules, lifted with the plane transcript).
  const list = useRef<TranscriptListHandle>(null);
  const rows = useTranscriptStore((s) => s.entries[storeKey]?.rows ?? NO_ROWS);
  const tail = useRef(streaming.tail);
  useLayoutEffect(() => {
    tail.current = streaming.tail;
  }, [streaming.tail]);
  const indexOf = useCallback((id: string) => drawnRows(storeKey, tail.current, atRest).findIndex((row) => row.id === id), [storeKey, atRest]);
  useKeepPlaceThroughOlderRows(list, rows, state.loadingOlder, indexOf);
  useOlderPages(transcript, list, state, atRest);
  return (
    <>
      {/* An older page the link could not carry: asked again when the link resumes, and here, since a pane too short
          to scroll has no other way to ask (fix wave 2). */}
      {state.olderFailed !== null && (
        <div role="status" data-testid="older-failed" className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-1.5 text-ui-sm text-fg-muted">
          <span className="min-w-0 flex-1">{LANE_A_WORDS.olderFailed(state.olderFailed)}</span>
          <button type="button" onClick={() => transcript.loadOlder()} className="shrink-0 rounded-sm border border-border px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">
            {LANE_A_WORDS.retry}
          </button>
        </div>
      )}
      {mount !== undefined && !served ? (
        <div role="status" aria-busy="true" data-hydration="loading" className={`flex items-center justify-center ${className ?? ''}`}>
          <QuietSpinner label={HYDRATION.loading} />
        </div>
      ) : (
        <Transcript
          source={state.source}
          variant="session"
          actions={actions}
          rewind={rewind}
          renderRequest={renderRequest}
          className={className}
          handle={list}
          tail={streaming.tail}
          startAt={startAt}
          presentation={presentation}
          ownerLane={ownerLane}
          atRest={atRest}
          placed={streaming.kept}
          promptAuthor={promptAuthor}
          compacting={compacting}
          summaries={LIVE_LINE_ALONE} // UX wave U2b (M7): no summary is read from another machine in this landing
          sheetSession={sheetSession}
          navigationKeys // UX wave U3b, landing 2 (M7): a session pane's keys
          findPages={transcript} // UX wave U3b, landing 2 (M10): find walks the plane's pager for earlier messages
          acts={actsOf(mount)} // Peers M3
        />
      )}
    </>
  );
}
