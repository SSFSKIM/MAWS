// E7 (M2): the inline composer under a message from another session (Reply) and under a `ListAgents` row (Message)
// (E7 execution document, Design §4). No host path reaches another session, so the box asks this session, by one
// `'next'` steer, to SendMessage the owner's text to the address (the registered `replyToPeer`, the agent tools' relay
// store); the line above the box walks that ask from the store (`peerReplies`): asked with its elapsed, the session
// sending it, sent, how far it is known to have come where that is less (RW10 G7), or failed with the reason (the text back
// in an empty box, as the drill-in's relay does). Closed with
// the reason when the session cannot be started here or the last one to this address is still asked. A plain textarea:
// ⌘↵ sends, Enter breaks the line. P2-A (2026-10-09; the execution document §5.6): on a session with a record and no
// ready process Send starts it first (`acquireSession(id, 'peer')`, the line reading Starting…) and then asks it by
// the same steer; a refused start says why on the line and keeps the text; a terminal or job holding it, or an
// archive, closes the box with the reason. Opening the box starts nothing.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useKeyChord } from '../../../keymap/useKeyChord';
import { RELAY_LONG_WAIT_MS } from '../../../relay-wait'; // after this long asked, the long-wait clause (the drill-in relay's too)
import { acquireSession, refusalWords, STARTING_SESSION } from '../../../sessions/acquire';
import { availabilityRefusal, useAvailability } from '../../../sessions/availability';
import { displayTitle } from '../../../sessions/title';
import { sameValue } from '../../../stores/same';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore } from '../../../stores/transcript';
import { peerMessageCopy } from '../../model/copy';
import { fatesFor, type FateLookup } from '../../model/fates'; // RW10 G7
import { fateWords, handedOver } from '@shared/sessions/fate';
import { parseAddress, sendingTool } from '../../model/sminos';
import { duration } from '../../model/time';
import { Tip } from '../../../ui/tip';
import { TouchFact } from '../../../ui/touch-fact';
import { useActions, useKeptState, useTranscriptContext, type PeerAddress, type PeerReply } from '../context';
import { TickingStatus, useTicker } from './parts';
import { readable, useWhileShown } from '../../../app/shown'; // perf-under-load M7
const transcriptStore = readable(useTranscriptStore);
const sessionsStore = readable(useSessions); // perf-under-load M7: read while shown (`useWhileShown`)

/** RW10 G7: the reply as what is known of it since leaves it, by the same listing as the row of its send: further than its call said, not there after all, or not failed after all. */
export function replySince(reply: PeerReply | undefined, address: string, fates: FateLookup | undefined): PeerReply | undefined {
  const state = reply?.state;
  if (reply === undefined || state === undefined || (state.kind !== 'sent' && state.kind !== 'recorded' && state.kind !== 'failed') || state.refs === undefined || fates === undefined) return reply;
  const [known] = fatesFor([parseAddress(address)], state.refs, fates);
  if (known == null) return reply;
  const { fate, machine } = known;
  const reworded = state.reworded === true && { reworded: true as const };
  if (fate.step === 'entered' || fate.step === 'answered') return { ...reply, state: { kind: 'sent', ...reworded } };
  const { text, why } = fateWords(fate, machine);
  if (fate.step === 'undelivered') return { ...reply, state: { kind: 'failed', message: why ?? text } };
  return { ...reply, state: { kind: 'recorded', step: fate.step, machine, why, ...reworded } };
}

// The line over the box, or null when nothing was asked of this address yet: its copy with the time it has waited as
// the argument, and that time while it ticks (an ask not yet forwarded), else null. The word cut (T79): the line is the
// state, "Sending · 48s", "Sent", "Sent, reworded"; `why` (why it waits, how it was sent) is its tooltip and its
// description, and stands under the line where nothing points (the touch rule, ticket 830), outside the live line so
// nothing more is announced; a failure keeps its words and has none.
export function peerReplyLine(reply: PeerReply | undefined, { mode, address }: PeerAddress, session: string, now: number): { line: (elapsed: string) => string; elapsed: string | null; why: string | null } | null {
  const state = reply?.state;
  if (!state) return null;
  const tool = sendingTool(address);
  const fixed = (text: string, why: string | null) => ({ line: () => text, elapsed: null, why });
  switch (state.kind) {
    case 'asked': {
      const waited = now - Date.parse(state.sentAt);
      const why = !state.parentTurnOpenAtSend ? peerMessageCopy.asked : waited >= RELAY_LONG_WAIT_MS ? peerMessageCopy.askedLongWait : peerMessageCopy.askedTurnOpen;
      return { line: peerMessageCopy.line.sending, elapsed: duration(waited), why: why(mode, session) };
    }
    case 'forwarded':
      return fixed(peerMessageCopy.line.sending(''), peerMessageCopy.forwarded(mode, session, tool));
    case 'sent':
      return state.reworded ? fixed(peerMessageCopy.line.sentReworded, peerMessageCopy.sentReworded(mode, session, tool)) : fixed(peerMessageCopy.line.sent, peerMessageCopy.sent(mode, session, tool));
    case 'recorded': {
      const { line, why } = peerMessageCopy.recorded(state);
      const { sent, sentReworded, called, calledReworded } = peerMessageCopy;
      const how = (handedOver(state.step) ? (state.reworded ? sentReworded : sent) : state.reworded ? calledReworded : called)(mode, session, tool);
      return fixed(line, why === null ? how : `${how} · ${why}`);
    }
    case 'failed':
      return fixed(peerMessageCopy.failed(mode, state.message), null);
  }
}

// `keptAs` names the box within its transcript: its draft and its own start outlive its mount under that id (a folded
// listing unmounts the box, and a virtualised row unmounts it too), so a start refused meanwhile shows on reopening.
export function PeerComposer({ appSessionId, target, label, keptAs }: { appSessionId: AppSessionId | null; target: PeerAddress; label: string; keptAs: string }) {
  const actions = useActions();
  const { peerReplies } = actions;
  const asked = useSyncExternalStore(peerReplies.subscribe, () => (appSessionId === null ? undefined : peerReplies.get(appSessionId, target.address)));
  const { storeKey } = useTranscriptContext();
  const fates = useWhileShown(transcriptStore, (s) => s.entries[storeKey]?.state.fates);
  const reply = useMemo(() => replySince(asked, target.address, fates), [asked, target.address, fates]);
  // RW10 G7: what this run knows of no reply, the conversation may (MAWS started again); looked for again as a turn ends or a page joins
  const turnsAt = useWhileShown(transcriptStore, (s) => { const state = s.entries[storeKey]?.state; return state === undefined ? null : `${state.order.length} ${state.order.at(-1)} ${state.turns.get(state.order.at(-1)!)?.state}`; });
  const { address, name, mode } = target;
  useEffect(() => {
    const state = useTranscriptStore.getState().entries[storeKey]?.state;
    if (turnsAt !== null && state !== undefined && appSessionId !== null) peerReplies.recall?.(appSessionId, { address, name, mode }, state.order.map((id) => state.turns.get(id)!));
  }, [turnsAt, storeKey, appSessionId, peerReplies, address, name, mode]);
  const ready = useWhileShown(sessionsStore, (s) => appSessionId !== null && s.engine.get(appSessionId)?.process === 'ready');
  // P2-A start: a session with a record and no ready process is started by Send; the holder or the archive closes the box
  const availability = useAvailability(appSessionId ?? ('' as AppSessionId));
  const holder = useWhileShown(sessionsStore, (s) => (appSessionId === null ? null : (s.records.get(appSessionId)?.holder ?? null)));
  const closed = ready ? null : availabilityRefusal(availability, holder, peerMessageCopy.disabled.notRunningHere(target.mode));
  const [start, setStart] = useKeptState<{ kind: 'idle' } | { kind: 'starting' } | { kind: 'refused'; words: string }>(`${keptAs}:start`, () => ({ kind: 'idle' }));
  // P2-A end
  const session = displayTitle(useWhileShown(sessionsStore, (s) => (appSessionId === null ? null : (s.records.get(appSessionId) ?? null))));
  const [draft, setDraft] = useKeptState(`${keptAs}:draft`, () => ''); // a box mounted again starts with the draft it kept
  const [sending, setSending] = useKeptState(`${keptAs}:sending`, () => false); // the steer is out and unanswered
  const reason = closed ?? (reply?.state.kind === 'asked' ? peerMessageCopy.disabled.pending(target.mode) : null);
  const canSend = reason === null && !sending && draft.trim() !== '' && appSessionId !== null;
  const now = useTicker(reply?.state.kind === 'asked');
  const line = peerReplyLine(reply, target, session, now);

  // A failed ask puts its text back when the box is empty, never over a draft typed since: adjusted while rendering the
  // reply that changed, so the box never shows a frame without it. A failed ask's text stays in the relay store until
  // the next edit, so a box mounting (its row virtualised or folded away and back) takes it as a change (E11 W-D).
  const [shown, setShown] = useState<PeerReply | undefined | null>(null); // null: none shown yet, this mount
  if (!sameValue(reply, shown)) {
    setShown(reply);
    if (reply?.state.kind === 'failed' && draft.trim() === '') setDraft(reply.text);
    // RW10 G7: one that did not fail after all is not to be sent again. An edit would have put the reply away, so the box is as it was filled
    else if ((reply?.state.kind === 'sent' || reply?.state.kind === 'recorded') && draft === reply.text) setDraft('');
  }

  const send = async () => {
    if (!canSend || appSessionId === null) return;
    setSending(true);
    try {
      // P2-A start (2026-10-09): the session started first when it has no ready process
      if (!ready) {
        setStart({ kind: 'starting' });
        let refusal: string | null;
        try {
          const outcome = await acquireSession(appSessionId, 'peer');
          refusal = refusalWords(outcome);
        } catch (error) {
          refusal = error instanceof Error ? error.message : String(error);
        }
        if (refusal !== null) return setStart({ kind: 'refused', words: refusal }); // the text stays
        setStart({ kind: 'idle' });
      }
      // P2-A end
      await actions.replyToPeer(appSessionId, target, draft.trim());
    } finally {
      setSending(false);
    }
    if (peerReplies.get(appSessionId, target.address)?.state.kind !== 'failed') setDraft(''); // a refused steer keeps the draft
  };

  const edit = (next: string) => {
    setDraft(next);
    if (start.kind === 'refused') setStart({ kind: 'idle' }); // P2-A: shown until the next edit, as a failed ask's line is
    const kind = reply?.state.kind;
    if (appSessionId !== null && kind !== 'asked' && kind !== 'forwarded') peerReplies.dismiss(appSessionId, target.address); // shown until the next edit, and none is recalled after it
  };

  const root = useRef<HTMLDivElement>(null);
  useKeyChord('composer.send', () => void send(), { within: root });

  return (
    <div ref={root} data-key-sink="composer" className="transcript-peer-composer" data-part="peer-composer">
      {/* P2-A: this box's own start over the relay's line while it runs or was refused */}
      {start.kind !== 'idle' ? (
        <p role="status" data-part="peer-line" className="transcript-peer-line" data-failed={start.kind === 'refused' ? '' : undefined}>
          {start.kind === 'starting' ? STARTING_SESSION : start.words}
        </p>
      ) : (
        line !== null && (
          // the word cut (T79): why it waits, or how it went, waits on the line, which takes the keyboard for it
          <>
            <Tip content={line.why} description={line.why}>
              <TickingStatus line={line.line} elapsed={line.elapsed} tabIndex={line.why === null ? undefined : 0} data-part="peer-line" className="transcript-peer-line" data-failed={reply?.state.kind === 'failed' ? '' : undefined} />
            </Tip>
            <TouchFact block className="transcript-peer-line">
              {line.why}
            </TouchFact>
          </>
        )
      )}
      {/* the word cut (T76): no label over the box; its words are the box's name, the session in its placeholder */}
      <textarea
        rows={2}
        value={draft}
        aria-label={peerMessageCopy.label(target.mode, session)}
        disabled={reason !== null || sending}
        placeholder={reason ?? peerMessageCopy.placeholder(target.mode, label, session)}
        onChange={(e) => edit(e.target.value)}
        className="transcript-peer-input"
      />
      {/* a kept draft hides the placeholder, so the reason the box is closed shows as a line of its own */}
      {reason !== null && draft !== '' && (
        <p data-part="peer-reason" className="transcript-peer-line">
          {reason}
        </p>
      )}
      <div className="transcript-peer-actions">
        <button type="button" className="transcript-peer-send" disabled={!canSend} onClick={() => void send()}>
          {peerMessageCopy.send}
        </button>
      </div>
    </div>
  );
}
