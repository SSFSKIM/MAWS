// What a peer's row says of its state (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §5 "A peer's state is
// not the listing's alone", §6, §10): what MAWS knows live first, the listing's word where it knows nothing. Live is a
// request of the peer's this window holds (the waiting word and disc an Agents row has), then its digest's phase while
// a process of it runs here or its bridge drives it, then its listing's word for a session of another machine. An ended
// peer stays ended, and a live word never moves a row between Started and Ended: that is the projection's, by the
// listing (main), so a row does not jump at a digest's turn.
import { headingOf, ATTENTION_HEADINGS } from '@shared/attention/headings';
import { isActionable } from '@shared/attention/kinds';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionDigest } from '@shared/ipc/schema';
import { peerStateOf, type Peer, type PeerState } from '@shared/peers/model';
import { calmWaiting, type WaitingTone } from '../../attention/derive';
import { isSheetItem } from '@shared/attention/sheet-item';
import { isInBackground, listedStateOf } from '../../sessions/listed-state';
import type { ListedSession } from '../../stores/sessions';
import { PEERS_COPY } from './copy';

export interface PeerRowState {
  state: PeerState;
  word: string | null; // nothing for idle and for ended, whose heading says it
  waiting: { tone: WaitingTone } | null; // the disc: a request of the peer's this window holds
}

/** `pending`: the peer's waiting items (`selectPendingOf` at its target). */
export function rowStateOf(peer: Peer, digest: SessionDigest | undefined, listed: ListedSession | undefined, pending: readonly AttentionItem[]): PeerRowState {
  if (peer.state === 'ended') return { state: 'ended', word: null, waiting: null };
  const open = pending.filter(isActionable);
  if (open.length > 0) {
    const calm = calmWaiting(open);
    const word = calm ? ATTENTION_HEADINGS.async_input.text : headingOf(open.find((item) => !isSheetItem(item.id)) ?? open[0]!).text;
    return { state: 'waiting', word, waiting: { tone: calm ? 'calm' : 'warning' } };
  }
  const state = liveStateOf(peer, digest, listed);
  return { state, word: wordOf(state), waiting: null };
}

function liveStateOf(peer: Peer, digest: SessionDigest | undefined, listed: ListedSession | undefined): PeerState {
  // A session MAWS released to save memory has no process, and its digest reads idle with the released mark: it is
  // stopped, and a message restarts it (acceptance 19; ticket 974, after Peers was built).
  if (digest?.released !== undefined) return 'stopped';
  switch (digest?.phase) {
    case 'working':
    case 'starting':
      return 'working';
    case 'waiting':
      return 'waiting';
    case 'idle':
      return isInBackground(digest) ? 'working' : 'idle';
  }
  // exited, failed or foreign (no process here and no bridge driving it), or no digest: a listing of another machine
  if (listed !== undefined) {
    const word = peerStateOf(listedStateOf(digest, listed) ?? listed.state);
    if (word !== 'ended') return word;
  }
  return peer.state;
}

function wordOf(state: PeerState): string | null {
  switch (state) {
    case 'working':
      return PEERS_COPY.working;
    case 'stopped':
      return PEERS_COPY.stopped;
    case 'waiting':
      return PEERS_COPY.needsYou;
    default:
      return null;
  }
}
