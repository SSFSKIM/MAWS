// The Peers list (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §6; R5, R6, R8), top to bottom:
// **Started by**, one row, the shown session's spawner, or R8's one line where the reader may not see it (absent when no
// session spawned it); **Started · N**, the sessions it spawned that have not ended, in the order they were spawned
// (main's order, by `first_joined`), never reordered as states change; **Ended · N**, folded at first, newest first,
// ten and then more. A row whose peer has spawned sessions of its own opens them beneath it, indented, one level at a
// time, each answered by its own `peers.list` (so main's projection holds at every depth) and read only once opened;
// under a disclosure only the sessions that have not ended are drawn, the ones N counts, and a row whose N falls to
// none loses its disclosure and its level (the expansion is kept for when it has some again). A row names its machine
// against the panel's session at every depth. The spawner's row has no
// disclosure: what it spawned is the shown session and its siblings, which its own Peers lists.
//
// Before the first answer it says it is reading (a cold read of sminos's listing takes seconds, and a blank body reads as
// broken); a listing that could not be read says which failure it is, with Try again
// (none for a sminos older than S1, which an update mends, and the list returns by itself); it never shows an empty
// list for a list it could not read. Empty, the tool says so in words.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { Peer, PeersRead } from '@shared/peers/model';
import { useMachineMark } from '../../app/machine-mark';
import { awayFrom } from '../../panel/session-standing';
import { Standing } from '../../ui/standing';
import { PEERS_COPY } from './copy';
import { openPeersOf, useOpenPeers } from './open-peers';
import { PeerRow } from './PeerRow';
import { Pending, usePendingSpawns } from './Pending';
import { keepLevel, retryPeers, showLevel, usePeers } from './store';
import type { PeersHandle } from './PeersTool';

export const ENDED_AT_FIRST = 10; // the Ended fold's rows before "more"

interface Props {
  appSessionId: AppSessionId;
  handle: PeersHandle;
  endedOpen: boolean;
  endedShown: number;
  scrollTop: number;
  inView: boolean;
  onOpen?: (peer: Peer, path: readonly AppSessionId[]) => void; // the drill-in's hook (M3): the peer, and the keys of the answers that led to it
}

// What one row of the tree needs besides its peer: the shown session (whose opened rows are kept), whether the tool is
// in view (a level is asked for only then), the set of opened rows, and the drill-in's hook.
interface Tree {
  appSessionId: AppSessionId;
  machine: MachineRef; // the panel's session's, which every row's machine is named against
  inView: boolean;
  open: ReadonlySet<AppSessionId>;
  onOpen?: (peer: Peer, path: readonly AppSessionId[]) => void;
}

export function PeerList({ appSessionId, handle, endedOpen, endedShown, scrollTop, inView, onOpen }: Props) {
  const answer = usePeers((s) => s.answers.get(appSessionId));
  const open = useOpenPeers((s) => openPeersOf(s, appSessionId));
  const mark = useMachineMark(appSessionId);
  const scroller = useRef<HTMLDivElement>(null);
  const [restoreTo] = useState(scrollTop); // a remount returns to where the list was
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = restoreTo;
  }, [restoreTo]);

  const pending = usePendingSpawns(appSessionId, answer, inView);
  const waiting = pending.map((hint) => <Pending key={hint.target} hint={hint} />);
  if (pending.length > 0 && !answer?.ok) {
    return (
      <div data-view="list" className="flex h-full min-h-0 flex-col overflow-auto">
        <Section name="started" heading={PEERS_COPY.started(pending.length)}>{waiting}</Section>
        {answer ? <Failure read={answer} retry={() => retryPeers(appSessionId, appSessionId)} /> : <p role="status" className="px-3.5 py-2 text-ui-sm text-fg-muted">{PEERS_COPY.reading}</p>}
      </div>
    );
  }
  if (answer === undefined) {
    return (
      <div data-view="list" aria-busy="true" className="h-full">
        <Standing state={{ kind: 'reading', what: PEERS_COPY.reading, retry: () => retryPeers(appSessionId, appSessionId) }} />
      </div>
    );
  }
  if (!answer.ok) return <Failure read={answer} retry={() => retryPeers(appSessionId, appSessionId)} />;
  const tree: Tree = { appSessionId, machine: machineOf(appSessionId), inView, open, ...(onOpen && { onOpen }) };
  const started = answer.spawned.filter((peer) => peer.state !== 'ended');
  const ended = answer.spawned.filter((peer) => peer.state === 'ended');
  if (answer.spawner === null && answer.spawned.length === 0 && pending.length === 0) {
    // a machine that is away is out of the listing, which then says nothing of its sessions
    if (!mark.local && mark.offline) return <Standing state={awayFrom(mark, PEERS_COPY.returns)} />;
    return <Standing state={{ kind: 'nothing', title: PEERS_COPY.empty, detail: PEERS_COPY.emptyDetail }} />;
  }
  return (
    <div data-view="list" ref={scroller} onScroll={(e) => handle.setScrollTop(e.currentTarget.scrollTop)} className="flex h-full min-h-0 flex-col overflow-auto">
      {answer.spawner !== null && (
        <Section name="spawner" heading={PEERS_COPY.startedBy}>
          {answer.spawner.kind === 'peer' ? (
            <PeerRow peer={answer.spawner.peer} depth={0} shownMachine={tree.machine} under={null} {...(onOpen && { onOpen: (peer: Peer) => onOpen(peer, [appSessionId]) })} />
          ) : (
            <p data-part="withheld" className="px-3.5 py-2 text-ui-sm text-fg-muted">
              {PEERS_COPY.withheld}
            </p>
          )}
        </Section>
      )}
      {started.length + pending.length > 0 && (
        <Section name="started" heading={PEERS_COPY.started(started.length + pending.length)}>
          {started.map((peer) => (
            <PeerTree key={peer.target} peer={peer} depth={0} path={[appSessionId]} tree={tree} />
          ))}
          {waiting}
        </Section>
      )}
      {ended.length > 0 && (
        <Section name="ended" heading={PEERS_COPY.ended(ended.length)} fold={{ open: endedOpen, onToggle: handle.toggleEnded }}>
          {endedOpen && (
            <>
              {ended.slice(0, endedShown).map((peer) => (
                <PeerTree key={peer.target} peer={peer} depth={0} path={[appSessionId]} tree={tree} />
              ))}
              {ended.length > endedShown && (
                <button type="button" onClick={() => handle.showMoreEnded(ended.length)} className="ml-12 h-7 self-start rounded-sm px-2 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover focus-visible:outline-2">
                  {PEERS_COPY.showMore(ended.length - endedShown)}
                </button>
              )}
            </>
          )}
        </Section>
      )}
    </div>
  );
}

function Section({ name, heading, fold, children }: { name: string; heading: string; fold?: { open: boolean; onToggle: () => void }; children: React.ReactNode }) {
  return (
    <section data-section={name} aria-label={heading} className="flex shrink-0 flex-col border-b border-border pb-1 last-of-type:border-b-0">
      <h3 className="flex h-9 items-center px-3.5 text-ui font-semibold">
        {fold === undefined ? (
          heading
        ) : (
          <button type="button" aria-expanded={fold.open} onClick={fold.onToggle} className="rounded-sm outline-accent focus-visible:outline-2">
            {heading}
          </button>
        )}
      </h3>
      {children}
    </section>
  );
}

// A row and, while its disclosure is open, its own level beneath it.
// `path`: the keys of the answers from the shown session's to the one that holds the row (its parent's level), each
// holding the next: an open keeps them all, and the drill-in stands only while every one still holds the next (the
// closing review's scalpel-1#3).
function PeerTree({ peer, depth, path, tree }: { peer: Peer; depth: number; path: readonly AppSessionId[]; tree: Tree }) {
  const live = peer.spawned > 0;
  const opened = live && tree.open.has(peer.target);
  const under = live ? { open: opened, onToggle: () => useOpenPeers.getState().toggle(tree.appSessionId, peer.target) } : null;
  return (
    <>
      <PeerRow peer={peer} depth={depth} shownMachine={tree.machine} under={under} {...(tree.onOpen && { onOpen: (opened: Peer) => tree.onOpen!(opened, path) })} />
      {opened && <Level target={peer.target} path={path} depth={depth + 1} tree={tree} />}
    </>
  );
}

// One peer's own spawned sessions: kept while the disclosure is open, asked for while the tool is in view.
function Level({ target, path, depth, tree }: { target: AppSessionId; path: readonly AppSessionId[]; depth: number; tree: Tree }) {
  const answer = usePeers((s) => s.answers.get(target));
  useEffect(() => keepLevel(target), [target]);
  useEffect(() => (tree.inView ? showLevel(target) : undefined), [target, tree.inView]);
  if (answer === undefined) return null;
  if (!answer.ok) return <Failure read={answer} depth={depth} retry={() => retryPeers(tree.appSessionId, target)} />;
  return answer.spawned.filter((peer) => peer.state !== 'ended').map((peer) => <PeerTree key={peer.target} peer={peer} depth={depth} path={[...path, target]} tree={tree} />);
}

function Failure({ read, retry, depth }: { read: Extract<PeersRead, { ok: false }>; retry: () => void; depth?: number }) {
  const tooOld = read.why === 'too-old';
  const nested = depth !== undefined;
  return (
    <div
      data-view="failed"
      data-why={read.why}
      role="status"
      style={nested ? { marginInlineStart: depth * 24 } : undefined}
      className={nested ? 'flex flex-col gap-1 border-l border-border-strong px-3.5 py-2' : 'flex h-full flex-col items-center justify-center gap-1.5 p-4 text-center'}
    >
      <p className="text-ui">{tooOld ? PEERS_COPY.tooOld : PEERS_COPY.failed}</p>
      <p data-part="detail" className="text-ui-sm text-fg-muted">
        {read.detail}
      </p>
      {!tooOld && (
        <button type="button" onClick={retry} className={`${nested ? 'self-start' : ''} mt-1 h-7 rounded-sm border border-border px-2 text-ui-sm outline-accent hover:bg-bg-hover focus-visible:outline-2`}>
          {PEERS_COPY.tryAgain}
        </button>
      )}
    </div>
  );
}
