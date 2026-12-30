// A message between sessions, or between a session and an agent of its own (spec 2026-12-23, binding 4): its direction in
// the gutter, whom it went to or came from, how they stand now, and its first two lines; pressing it opens the whole of
// it. A name opens its session or agent. How far it is known to have come is said until it is known to be in the
// conversation, for the least far of those it went to; opened, each has its own (RW10 G7). Only one that did not arrive is red.
// The state is drawn on the newest row that names the party, and on an older one while it is pointed at (binding 5). A
// peer's name is followed by the owners its sminos frame names, by the sidebar's rule (P5 O15 M2b, §J: a display of the
// frame, not a verification); every owner with its email, and why a message is held or not confirmed, are tips the keyboard
// reaches, which stand under the line where nothing points. A message from another session that can be answered offers Reply at the line's end, on
// hover or focus (always where nothing points, T75), and keeps it while the composer it opens is open (E7).
// The root keeps the class `transcript-peer` and, for a message between sessions, its `data-peer`, which the live e2e
// specs and the agents harness select by.
import { useMemo } from 'react';
import { peerLabel } from '@shared/engine/peer-envelope';
import { MESSAGE, messageArrowWords, peerMessageCopy } from '../../model/copy';
import { deliveryOf, partiesOf, partyWords, previewOf, reachOf, whoOf, withoutAddress } from '../../model/message';
import { handedOver } from '@shared/sessions/fate'; // RW10 G7
import { spawnsOf } from '../../model/spawns';
import { askedAt, newestNaming } from '../../model/newest';
import { messageWhole, type Row } from '../../model/rows';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore } from '../../../stores/transcript';
import { ownerEntries, ownerIdsOf, ownersLabel } from '../../../sidebar/owners';
import { readable, useWhileShown } from '../../../app/shown';
import { Tip } from '../../../ui/tip';
import { TouchFact } from '../../../ui/touch-fact';
import { useDisclosure, useRowSession, useTranscriptContext } from '../context';
import { useSearched } from '../searched';
import { Chevron } from './parts';
import { PeerComposer } from './PeerComposer';
import { NowStanding, PartyName, StateDot } from './Session';
import { FactText, GutterMark } from './Told';
const sessionsStore = readable(useSessions);
const transcriptStore = readable(useTranscriptStore);

type AgentMessageData = Extract<Row, { kind: 'agent_message' }>;

// Two lines of a narrow column hold about this much: past it the line says there is more
const SHORT = 80;
// a Korean or a Chinese letter takes two columns
const columns = (text: string) => text.length + (text.match(/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g)?.length ?? 0);
const hasMore = (text: string) => columns(text) > SHORT || text.trim().split('\n').length > 2;
const LATER_MS = 60_000;

export function AgentMessageRow({ row }: { row: AgentMessageData }) {
  const searched = useSearched();
  const appSessionId = useRowSession();
  const { storeKey, acts } = useTranscriptContext();
  const [open, toggle] = useDisclosure(`line:${row.id}`);
  const [replying, toggleReply] = useDisclosure(`peer-reply:${row.id}`);
  const newest = useWhileShown(transcriptStore, (s) => { const state = s.entries[storeKey]?.state; return state === undefined || newestNaming(state, row); });
  const asked = useWhileShown(transcriptStore, (s) => { const state = s.entries[storeKey]?.state; return state === undefined ? null : askedAt(state, row); });
  const owners = useSenderOwners(row.peer?.sender?.owners ?? null);
  const peer = row.peer ?? null;
  const request = peer?.started?.request;
  const spawn = useWhileShown(transcriptStore, (s) => {
    if (!request) return peer?.started ? peer.spawnHint?.target : undefined;
    const state = s.entries[storeKey]?.state;
    return state && spawnsOf(state).later.get(request);
  });
  const parties = partiesOf(row);
  const delivery = deliveryOf(row);
  const words = messageWhole(row);
  // closed, its line has already said whom it went to, and Markdown's marks would stand raw
  const preview = useMemo(() => (open ? null : previewOf(withoutAddress(words))), [open, words]);
  const whole = preview === null || preview.map((piece) => piece.text).join('') === words;
  const more = hasMore(words) || parties.length > 1; // each of several has its own standing, whether or not the closed line has one to say
  const later = asked === null ? 0 : Date.parse(row.at) - Date.parse(asked);
  const reply = peer !== null && peer.replyTo !== null && acts === undefined ? peer.replyTo : null; // Peers M3: a mount that withholds the session's acts draws no Reply
  const everyOwner = owners !== null && owners.every !== owners.label ? owners.every : null; // more than the drawn label
  const lone = parties.length === 1;
  const why = delivery === null || (lone && delivery.tone === 'bad') ? null : delivery.why; // a lone failure's stands under the line
  const press = () => {
    if (window.getSelection()?.isCollapsed !== false) toggle(); // a drag over the words selects them
  };
  return (
    <div
      className="transcript-peer"
      data-direction={row.direction}
      data-peer={peer === null ? undefined : row.flow === 'in' ? 'inbound' : 'outbound'}
      data-address={peer === null ? undefined : (peer.sender ?? peer.recipient)?.address}
      data-part={row.report !== undefined ? 'report' : undefined}
      data-replying={replying ? '' : undefined}
      data-open={open ? '' : undefined}
    >
      <div className="transcript-peer-line-of">
        <GutterMark name={row.flow} />
        {row.peer?.started === undefined && row.report === undefined && <span className="sr-only">{`${messageArrowWords(row.flow === 'out' ? '→' : '←')} `}</span>}
        <span className="transcript-peer-who">
          {whoOf(row).map((piece, i) => (piece.party === undefined ? piece.text : <PartyName key={i} party={piece.party} spawn={spawn} />))}
        </span>
        {owners !== null && <Tip content={everyOwner} description={everyOwner}><span className="transcript-faint" data-owners="" tabIndex={everyOwner === null ? undefined : 0}>{owners.label}</span></Tip>}
        {delivery !== null && <FactText tone={delivery.tone}><Tip content={why} description={why}><span className="transcript-peer-state" data-result={peer?.result} tabIndex={why === null ? undefined : 0}>{delivery.text}</span></Tip></FactText>}
        {later >= LATER_MS && <FactText>{MESSAGE.later(Math.floor(later / LATER_MS))}</FactText>}
        {delivery?.tone !== 'bad' && <NowStanding addresses={parties.flatMap((party) => party.address ?? [])} quiet={!newest} spawn={spawn} />}
        {more && <button type="button" className="transcript-peer-more" aria-expanded={open} aria-label={MESSAGE.open} onClick={toggle}><Chevron /></button>}
        {reply !== null && (
          <button type="button" className="transcript-quiet-button transcript-peer-reply" data-on-hover="" aria-expanded={replying} onClick={toggleReply} data-find-skip="">
            {peerMessageCopy.reply}
          </button>
        )}
      </div>
      <TouchFact block className="text-ui-sm [overflow-wrap:anywhere]">{[everyOwner, why].filter((part) => part !== null).join('\n')}</TouchFact>
      {delivery?.tone === 'bad' && lone && delivery.why !== null && <p className="transcript-peer-error">{delivery.why}</p>}
      {/* UX wave U3b, landing 2 (decision 27): the one searched part of a message, its words, where it draws them whole
          (find opens the row on its way to a match) */}
      <p className="transcript-peer-body" onClick={more ? press : undefined} data-find-part={searched && whole ? 'body' : undefined}>
        {preview === null ? words : preview.map((piece, i) => (piece.code ? <code key={i}>{piece.text}</code> : piece.text))}
      </p>
      {open && parties.length > 1 && (
        <ul className="transcript-peer-parties" aria-label="Who it is for">
          {parties.map((party, i) => {
            const reach = reachOf(party);
            const got = handedOver(reach) ? 'sent' : reach === 'undelivered' ? 'failed' : reach;
            const words = partyWords(party);
            return (
              <li key={i} data-delivery={got}>
                <span className="transcript-peer-got">{got === 'sent' ? '✓' : got === 'failed' ? '✕' : <StateDot state="unknown" />}</span>
                <PartyName party={party} />
                {words !== null && <span className="transcript-peer-why">{words}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {reply !== null && replying && (
        <PeerComposer appSessionId={appSessionId} target={{ address: reply, name: peer?.sender?.name ?? null, mode: 'reply' }} label={peerLabel(reply, peer?.sender?.name ?? null)} keptAs={`peer-composer:${row.id}`} />
      )}
    </div>
  );
}

// P5 O15 M2b: the owners a peer message's frame names, labelled as the sidebar labels a session's (nothing when you
// alone own it) with `me` and `members` from the sessions store; a name the store doesn't hold is drawn as written. The
// tip lists every owner, with its email where the store has one.
function useSenderOwners(names: string[] | null): { label: string; every: string } | null {
  const me = useWhileShown(sessionsStore, (s) => s.member);
  const members = useWhileShown(sessionsStore, (s) => s.members);
  if (names === null) return null;
  const ids = ownerIdsOf(names, members);
  const asWritten = (id: string) => id;
  const label = ownersLabel(ids, me, members, asWritten);
  if (label === null) return null;
  const every = ownerEntries(ids, me, members, asWritten).map(({ name, email }) => (email === null || email === name ? name : `${name} <${email}>`)).join(', ');
  return { label, every };
}
