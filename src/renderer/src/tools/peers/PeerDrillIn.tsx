// One peer's conversation in the Peers tool (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §7, §8, §10; R3, R4;
// M3): Back, the peer's name, its machine and state, Go to session, its conversation, and an input.
//
// - The peer is the one the window's answers hold now, along the path it was opened by: the drill-in keeps every answer
//   on it (each level's, asked again while in view), and stands while each holds the next. While one is not held, after
//   a raise that says the reader's view could have shrunk, nothing of the peer is drawn; once one comes back without
//   the next, the drill-in closes, its transcript unmounted, and the tool lets the peer's input go with it (§3).
// - The conversation is the session's own transcript view (`TranscriptSlot`, the peer's target), mounted only while the
//   tool is in view, and then published as shown (`showPeerThread`), so a message read there is not left unread. Its
//   mount says what it may do (§7): a running peer whose port takes words is live (a waiting request answered in its
//   card); every other is read only. A file, a link, a subagent or a log opened from it is the peer's, never the focused
//   pane's session's.
// - While a tab of the peer is open in this window, one line says so, with Go to tab, and nothing else is drawn: one
//   place draws a session with an input. A peer the reader may list and not read says so, with whom to ask.
// - The input is the boundary's (`sendToPeer`), by the peer's route now: none for an ended peer
//   (what earlier sends to it left unresolved stays drawn); the port's words for one
//   the reader may not converse with; Stopped on ‹machine› for a stopped thread of another machine; otherwise the field
//   (for a stopped thread of this Mac, one that wakes it, M4), a Stop while its turn runs, a line for what a send came
//   to, and the pending sends of a terminal session, whose Send again goes back through the boundary.
// - M4: a message the wake had sminos record is a line, "Recorded: sminos delivers it", until its receipt: the message
//   itself in the peer's conversation, by the id sminos gave it, asked of main while the line stands and the input is
//   drawn, at once and again whenever the peer's digest or record moves (one ask at a time). The thread starting to run
//   is not a receipt. Dismiss takes the line away and nothing else.
import { useEffect, useMemo, useRef, useSyncExternalStore, type KeyboardEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { tabId } from '@shared/ipc/schema/layout';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { Peer, PeersRead } from '@shared/peers/model';
import { PendingSends } from '../../composer/PendingSends';
import { ipc } from '../../ipc/client';
import { useStopping } from '../../lane-b/stop-act';
import { panelHost } from '../../panel/host';
import { useSessionControls } from '../../session/controls/controls-for';
import { openListed } from '../../sessions/remote-openers';
import { READER } from '../../sessions/share/copy';
import { useCantRead, useReaderGrade, useWhomToAsk } from '../../sessions/share/reader';
import { showPeerThread } from '../../side/card/store';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { sameKey, useLaneA, useLaneAState, type PendingSend } from '../../stores/lane-a';
import { useLayout, type LayoutState } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { machineName } from '../../stores/org-projects';
import { useSessions } from '../../stores/sessions';
import { placeOfTab, shownKey } from '../../stores/spaces';
import { TranscriptSlot } from '../../transcript';
import type { TranscriptActions } from '../../transcript/view/context';
import { registeredActions } from '../../transcript/view/registry';
import { openFullLogOf, openSubagentOf } from '../agents/actions';
import { receiptOf, routeOf, sendToPeer, stopPeer, stoppedOn, type PeerRoute, type PeerSend } from './boundary';
import { PEERS_COPY } from './copy';
import type { PeersHandle, RecordedSend } from './PeersTool';
import { rowStateOf } from './row-state';
import { keepLevel, showLevel, usePeers } from './store';

// The peer `target` in the answer `from` (the shown session's for a peer opened by params): undefined while that answer
// is not held or could not be read, null once it is held without the peer. That answer alone: after a reader raise the
// shown session's can come back before a level's, and it lists the direct peers only.
export function peerIn(answers: ReadonlyMap<AppSessionId, PeersRead>, from: AppSessionId, target: AppSessionId): Peer | null | undefined {
  const held = answers.get(from);
  if (held === undefined || !held.ok) return undefined;
  const peers = [...(held.spawner?.kind === 'peer' ? [held.spawner.peer] : []), ...held.spawned];
  return peers.find((peer) => peer.target === target) ?? null;
}

// The peer `target` at the end of `path`, the answers that led to it from the shown session's (the closing review's
// scalpel-1#3): null once any of them is held without the next, undefined while none is but one is not held or could not
// be read, else the peer as the last holds it. A nested peer stands only while every level above it still lists the
// level that holds it.
export function peerAlong(answers: ReadonlyMap<AppSessionId, PeersRead>, path: readonly AppSessionId[], target: AppSessionId): Peer | null | undefined {
  let found: Peer | null | undefined;
  let unread = false;
  for (const [i, from] of path.entries()) {
    found = peerIn(answers, from, path[i + 1] ?? target);
    if (found === null) return null;
    if (found === undefined) unread = true;
  }
  return unread ? undefined : found;
}

const BUTTON = 'h-7 shrink-0 rounded-sm border border-border px-2 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:text-fg-faint';
const QUIET = 'h-7 shrink-0 rounded-sm px-2 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';

const chatOf = (target: AppSessionId) => tabId({ kind: 'session', appSessionId: target });
const tabHere = (state: LayoutState, target: AppSessionId) => placeOfTab(state, shownKey(state), chatOf(target));

/** Goes to the peer's own space, or brings forward the tab it has as a guest in the one shown (session tabs, 2026-12-22,
 * Binding 5): another machine's through its lane's opener. The shown session's space stays as it was left. */
export function openPeerTab(target: AppSessionId): void {
  const layout = useLayout.getState();
  const place = tabHere(layout, target);
  if (place !== null) {
    layout.activateTab(chatOf(target));
    if (place === 'main') layout.revealMain();
    return;
  }
  if (!openListed(target)) useLayout.getState().openSession(target);
}

interface Props {
  appSessionId: AppSessionId; // the shown session
  target: AppSessionId;
  path: readonly AppSessionId[]; // the answers that led to it, from the shown session's
  handle: PeersHandle;
  inView: boolean;
}

const releasing = (releases: (() => void)[]) => () => releases.forEach((release) => release());

export function PeerDrillIn({ appSessionId, target, path, handle, inView }: Props) {
  const peer = usePeers((s) => peerAlong(s.answers, path, target));
  // the answers the peer came by stay while the drill-in is open: each level's is kept, and asked again while in view
  const levels = path.filter((key) => key !== appSessionId).join('\n');
  useEffect(() => (levels === '' ? undefined : releasing(levels.split('\n').map((key) => keepLevel(key as AppSessionId)))), [levels]);
  useEffect(() => (levels !== '' && inView ? releasing(levels.split('\n').map((key) => showLevel(key as AppSessionId))) : undefined), [levels, inView]);
  useEffect(() => {
    if (peer === null) handle.back(); // the window's answers no longer hold it (§3); the tool let its input go with it
  }, [peer, handle]);
  if (peer === undefined || peer === null) {
    return (
      <div data-view="peer" aria-busy="true" className="flex h-full min-h-0 flex-col">
        <Back handle={handle} />
      </div>
    );
  }
  return <PeerView peer={peer} shownMachine={machineOf(appSessionId)} handle={handle} inView={inView} />;
}

function Back({ handle }: { handle: PeersHandle }) {
  return (
    <button type="button" onClick={handle.back} className={`m-2 mb-0 self-start ${QUIET}`}>
      {PEERS_COPY.back}
    </button>
  );
}

// The peer's route as the window knows it now, drawn again as what decides it changes.
function usePeerRoute(peer: Peer): PeerRoute {
  useLaneAState(peer.target);
  useSessions((s) => s.engine.get(peer.target)?.process);
  useReaderGrade(peer.target);
  useWhomToAsk(peer.target);
  return routeOf(peer);
}

// What the conversation opens is the peer's: a file, a link, a subagent, a log, a turn's changes.
function usePeerActions(target: AppSessionId): Partial<TranscriptActions> {
  return useMemo<Partial<TranscriptActions>>(
    () => ({
      openFile: (path, line, appSessionId, options) => registeredActions().openFile(path, line, appSessionId ?? target, options),
      openExternal: (url, appSessionId, options) => registeredActions().openExternal(url, appSessionId ?? target, options),
      openSubagent: (ref) => openSubagentOf(target, ref),
      openFullLog: (cell) => openFullLogOf(target, cell),
      reviewChanges: (turnId, path) => panelHost.addTool('review', { appSessionId: target, params: { scope: 'turn', turnId, ...(path ? { path } : {}) } }),
    }),
    [target],
  );
}

function PeerView({ peer, shownMachine, handle, inView }: { peer: Peer; shownMachine: MachineRef; handle: PeersHandle; inView: boolean }) {
  const { target } = peer;
  const tabOpen = useLayout((s) => tabHere(s, target) !== null);
  const cantRead = useCantRead(target);
  const whom = useWhomToAsk(target);
  const route = usePeerRoute(peer);
  const actions = usePeerActions(target);
  const digest = useSessions((s) => s.digests.get(target));
  const listed = useSessions((s) => s.listed.get(target));
  const pending = useAttention((s) => selectPendingOf(s, target));
  const machine = useMachines((s) => (peer.machine === shownMachine ? null : machineName(s.machines, peer.machine, ipc.localMachine)));
  const { word } = rowStateOf(peer, digest, listed, pending);
  const drawn = inView && !tabOpen && !cantRead;
  useEffect(() => (drawn ? showPeerThread(target) : undefined), [drawn, target]);
  const alias = peer.alias === '' ? PEERS_COPY.unnamed : peer.alias;
  const meta = [machine, word].filter((part): part is string => part !== null && part !== '').join(' · ');
  return (
    <div data-view="peer" data-peer={target} className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col border-b border-border">
        <Back handle={handle} />
        <div className="flex items-start gap-2.5 px-4 pt-2 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-ui font-semibold">{alias}</h2>
            {meta !== '' && (
              <p data-part="peer-meta" className="truncate text-ui-sm text-fg-muted">
                {meta}
              </p>
            )}
            {route.kind === 'wake' && (
              <p data-part="tab-restarts" className="mt-1 text-ui-sm text-fg-muted">
                {PEERS_COPY.tabRestarts}
              </p>
            )}
          </div>
          {!tabOpen && (
            <button type="button" onClick={() => openPeerTab(target)} className={BUTTON}>
              {PEERS_COPY.goToSession}
            </button>
          )}
        </div>
      </header>
      {tabOpen ? (
        <div role="status" data-part="in-its-tab" className="flex flex-col items-center gap-2 p-4 text-center text-ui text-fg-muted">
          <p className="m-0">{PEERS_COPY.openInItsTab}</p>
          <button type="button" onClick={() => openPeerTab(target)} className={BUTTON}>
            {PEERS_COPY.goToTab}
          </button>
        </div>
      ) : cantRead ? (
        <div role="status" className="flex flex-col gap-1 p-4 text-center text-ui text-fg-muted">
          <p className="m-0 text-fg">{READER.cantRead}</p>
          <p className="m-0">{READER.askForView(whom)}</p>
        </div>
      ) : (
        <>
          {drawn && <TranscriptSlot appSessionId={target} mount={route.kind === 'port' ? 'peer-live' : 'peer-read-only'} actions={actions} className="min-h-0 flex-1" />}
          {!drawn && <div className="min-h-0 flex-1" />}
          <PeerInput peer={peer} route={route} handle={handle} alias={alias} />
        </>
      )}
    </div>
  );
}

// The input's place by the route, and above it, whatever the route, the lines of what earlier sends came to: a terminal
// session's pending sends (their Send again back through the boundary) and the last send's own line. The draft, the
// line and the flight are the tool's (`PeersHandle.inputOf`), so a send that settles after Back is drawn on reopening.
function PeerInput({ peer, route, handle, alias }: { peer: Peer; route: PeerRoute; handle: PeersHandle; alias: string }) {
  const { target } = peer;
  const { draft: text, line, recorded } = useSyncExternalStore(handle.subscribe, () => handle.inputOf(target));
  const busy = useSyncExternalStore(handle.subscribe, () => handle.snapshot().sending.has(target));
  const pendingSends = useLaneA((s) => s.pendingSends.get(target)?.some((send) => send.hidden !== true) ?? false); // drawn by `PendingSends`
  // a message refused late while the input was elsewhere is offered back as it opens; one refused while it is open, then
  useEffect(() => {
    handle.refill(target, useLaneA.getState().pendingSends.get(target));
    return useLaneA.subscribe((state, before) => {
      const sends = state.pendingSends.get(target);
      if (sends !== before.pendingSends.get(target)) handle.refill(target, sends);
    });
  }, [handle, target]);
  const write = (next: string) => handle.setDraft(target, next);

  // What a send came to: sent, or waiting on its fate in the pending lines, clears the line; anything else is a line, and
  // a refusal puts the words back if the field is empty.
  const settle = (sent: PeerSend, words: string) => {
    if (sent.state === 'pending' && sent.key !== null && 'message' in sent.key) handle.recorded(target, { id: sent.key.message, text: words });
    if (sent.state === 'sent' || sent.state === 'pending') return handle.setLine(target, null);
    if (sent.state === 'held') return handle.setLine(target, { words: sent.words, text: words, ...(sent.reason !== undefined && { detail: sent.reason }) });
    if (sent.state === 'unknown') return handle.setLine(target, { words: sent.words, text: words, again: true });
    handle.setLine(target, { words: sent.words, text: words, ...(sent.chooser && { chooser: true as const }) });
    if (handle.inputOf(target).draft === '') write(words);
  };

  // A refill sent untouched from the field is its line's Send again, so the line goes once it is taken; a line's Send
  // again taken takes its untouched refill from the field.
  const send = async (words: string, retryOf?: PendingSend) => {
    if (words.trim() === '' || handle.snapshot().sending.has(target)) return; // one in flight to the peer: nothing more
    const input = handle.inputOf(target);
    const fromField = retryOf === undefined && words === input.draft;
    const refilled = input.refilledFrom;
    const again = retryOf ?? (fromField && refilled !== null ? useLaneA.getState().pendingSends.get(target)?.find((pending) => sameKey(pending.key, refilled)) : undefined);
    if (fromField) write('');
    const withdrawals = handle.withdrawalsOf(target);
    const sent = await handle.sendOnce(target, () => sendToPeer(peer, words, again));
    if (sent === undefined || handle.withdrawalsOf(target) !== withdrawals) return; // the peer went meanwhile, its input with it (§3)
    if (retryOf !== undefined && sent.state !== 'refused') handle.sentAgain(target, retryOf.key);
    settle(sent, words);
  };

  // an ended peer has no input; what is still unresolved of earlier sends stays, with its Dismiss and no Send again (the
  // closing review's scalpel-4#5)
  const ended = route.kind === 'ended';
  if (ended && line === null && recorded.length === 0 && !pendingSends) return null;
  const place = route.kind === 'closed' ? route.words : route.kind === 'stopped' ? stoppedOn(route.machine) : null;
  return (
    <div data-part="peer-input" className="flex shrink-0 flex-col gap-2 border-t border-border px-3 py-3">
      <PendingSends appSessionId={target} sendAgain={ended ? null : (pendingSend) => send(pendingSend.text, pendingSend)} />
      <RecordedLines peer={peer} recorded={recorded} handle={handle} />
      {line !== null && (
        <div role="alert" data-part="send-line" className="flex flex-wrap items-center gap-2 rounded-sm border border-border px-2 py-1 text-ui-sm text-fg">
          <span className="min-w-0 flex-1 break-words">
            {line.words}
            {line.detail !== undefined && <span className="block text-fg-muted">{line.detail}</span>}
          </span>
          {line.chooser && (
            <button type="button" onClick={() => openPeerTab(target)} className={QUIET}>
              {PEERS_COPY.goToSession}
            </button>
          )}
          {line.again && !ended && (
            <button type="button" disabled={busy} onClick={() => void send(line.text)} className={QUIET}>
              {PEERS_COPY.sendAgain}
            </button>
          )}
          <button type="button" onClick={() => handle.setLine(target, null)} className={QUIET}>
            {line.again ? PEERS_COPY.discard : PEERS_COPY.dismiss}
          </button>
        </div>
      )}
      {ended ? null : place !== null ? (
        <p role="status" data-part="input-place" className="m-0 text-ui-sm text-fg-muted">
          {place}
        </p>
      ) : (
        <Field peer={peer} label={route.kind === 'wake' ? PEERS_COPY.inputToWake(alias) : PEERS_COPY.input(alias)} text={text} busy={busy} write={write} send={() => void send(text)} />
      )}
    </div>
  );
}

// M4: the wake's recorded messages, each until its receipt is seen (§9) or it is dismissed. The receipt is asked of main
// while a line stands: at once, and again whenever the peer's digest or record moves, one ask at a time, a move during
// one asking once more after it.
function RecordedLines({ peer, recorded, handle }: { peer: Peer; recorded: readonly RecordedSend[]; handle: PeersHandle }) {
  const { target } = peer;
  const digest = useSessions((s) => s.digests.get(target));
  const record = useSessions((s) => s.records.get(target));
  const asking = useRef({ running: false, again: false });
  const waiting = recorded.map((send) => send.id).join(' ');
  useEffect(() => {
    if (waiting === '') return;
    const state = asking.current;
    if (state.running) {
      state.again = true;
      return;
    }
    const ask = () => {
      state.running = true;
      const ids = handle.inputOf(target).recorded.map((send) => send.id);
      void Promise.all(ids.map(async (id) => ((await receiptOf(peer, id).catch(() => false)) ? handle.received(target, id) : undefined))).finally(() => {
        state.running = false;
        if (!state.again) return;
        state.again = false;
        if (handle.inputOf(target).recorded.length > 0) ask();
      });
    };
    ask();
  }, [waiting, digest, record, peer, target, handle]);
  if (recorded.length === 0) return null;
  return (
    <>
      {recorded.map((send) => (
        <div key={send.id} role="status" data-part="recorded-line" data-message={send.id} className="flex flex-wrap items-center gap-2 rounded-sm border border-border px-2 py-1 text-ui-sm text-fg">
          <span className="min-w-0 flex-1 break-words">
            {send.text}
            <span className="block text-fg-muted">{PEERS_COPY.recorded}</span>
          </span>
          <button type="button" onClick={() => handle.received(target, send.id)} className={QUIET}>
            {PEERS_COPY.dismiss}
          </button>
        </div>
      ))}
    </>
  );
}

function Field({ peer, label, text, busy, write, send }: { peer: Peer; label: string; text: string; busy: boolean; write: (text: string) => void; send: () => void }) {
  const controls = useSessionControls(peer.target);
  const engineTurn = useSessions((s) => s.engine.get(peer.target)?.turn ?? null);
  const turn = controls?.turn() ?? null;
  const running = turn !== null ? turn.running : engineTurn !== null;
  const stopping = useStopping(peer.target); // a Stop out past 300 ms
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        aria-label={label}
        placeholder={label}
        rows={1}
        value={text}
        readOnly={busy}
        onChange={(event) => write(event.target.value)}
        onKeyDown={onKeyDown}
        className="max-h-[calc(4lh+0.5rem)] min-w-0 flex-1 resize-none rounded-sm border border-border bg-bg px-2 py-1 text-ui leading-snug outline-accent field-sizing-content read-only:text-fg-muted focus-visible:outline-2"
      />
      {running && (
        <button type="button" disabled={stopping} onClick={() => stopPeer(peer)} className={BUTTON}>
          {stopping ? PEERS_COPY.stopping : PEERS_COPY.stop}
        </button>
      )}
      <button type="submit" disabled={busy || text.trim() === ''} className={BUTTON}>
        {PEERS_COPY.send}
      </button>
    </form>
  );
}
