// Board ticket 703 (the owner's ruling of 2026-11-29): the card column's blocked calls, drawn while the session's
// transcript holds a call auto mode blocked that no grant approved, from any turn, newest first. A row: the command
// whole, as the grant will quote it (ruling F2 of U1c: the button stands only beside the whole of what it consents to),
// which jumps to the call's row in the transcript as the turn line's count does (the store's `jumpTo`: the folded turn
// opens, the row is scrolled to and takes the keyboard); the classifier's reason where it gave one; then the
// transcript's own control (`GrantControl`), so the press, its gate and its states are the transcript's. A row leaves
// when its row reads approved. The list and every state are `blockedCallsOf`, the transcript rows' own reading. In the
// column's card chrome with no fold, as the waiting requests' card: it is there because something waits on the person.
// While it has rows it holds the session's transcript and queue (`holdSession`, what a grant out holds), so that with the
// session's transcript out of view (a file of the session in front) what it lists, and what its gate reads, stay the
// record's. RW10 G13: a call that isn't here whole is brought whole first, and is no row, only counted, until it is: the
// card then stands for the line that says so alone. A jump brings the session's transcript to the front first, where its tab is not the one shown.
import { useEffect, useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { EARLIER, EarlierNote, useLeftOut } from '../lane-b/EarlierNote'; // RW10 G13
import { sessionsInFront } from '../request-card/show-waiting';
import { useLayout } from '../stores/layout';
import { useTranscriptStore } from '../stores/transcript';
import { blockedCallsOf, type BlockedEntry } from '../transcript/model/blocked-list';
import { useWhole } from '../transcript/view/whole';
import { BareCount } from '../ui/count';
import { Tip, UNAVAILABLE_LOOK } from '../ui/tip';
import { actionClass } from '../panel/summary/Section';
import { GrantControl } from './ApproveAndRetry';
import { BLOCKED_CARD } from './copy';
import { holdSession } from './hold';
import { OwnPart } from '../ui/own-look'; // mod client repair, U6

const BUTTON = `${actionClass} ${UNAVAILABLE_LOOK} aria-disabled:border-transparent`;
const MUTED = 'm-0 text-ui-sm text-fg-muted';
// the transcript's subject block (transcript.css, `.transcript-blocked-subject`): twelve lines, then it scrolls
const COMMAND = 'block max-h-[calc(12*1.6em+12px)] w-full overflow-auto rounded-sm border border-border bg-bg px-2.5 py-1.5 text-left font-mono text-code leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere] text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';

export function BlockedCard({ appSessionId }: { appSessionId: AppSessionId }) {
  const all = useTranscriptStore((s) => blockedCallsOf(s.entries[appSessionId]).unapproved);
  const [blocks, cut] = useMemo(() => [all.filter((block) => block.cut === undefined), all.flatMap((block) => block.cut ?? [])], [all]);
  const bringing = useWhole(appSessionId, cut.length > 0 ? cut : null);
  const leftOut = useLeftOut(appSessionId, 'blocked', all.length); // RW10 G13
  const unread = cut.length > 0 && bringing.state !== 'loading' ? cut.length : 0;
  const shown = blocks.length > 0 || leftOut > 0 || unread > 0;
  useEffect(() => (shown ? holdSession(appSessionId) : undefined), [shown, appSessionId]);
  if (!shown) return null;
  return (
    <OwnPart as="section" aria-label={BLOCKED_CARD.title} data-blocked-card="" className="shrink-0 overflow-hidden rounded-md border border-border bg-bg-raised text-ui text-fg shadow-strip">
      <h3 className="flex h-10 min-w-0 items-center gap-1.5 px-3 font-medium">
        {BLOCKED_CARD.title}
        {blocks.length > 1 && ' '}
        {blocks.length > 1 && <BareCount count={blocks.length} meaning={BLOCKED_CARD.countName(blocks.length)} />}
      </h3>
      {blocks.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-3 px-3 pb-3">
          {blocks.map((block) => <BlockedLine key={block.cell} appSessionId={appSessionId} block={block} />)}
        </ul>
      )}
      {unread > 0 && (
        <p role="status" className="m-0 flex min-h-6 items-center gap-1.5 px-3 pb-2 text-ui-sm text-fg-muted">
          <span className="min-w-0 truncate">{EARLIER.failed}</span>
          <button type="button" onClick={bringing.retry} className="shrink-0 rounded-sm px-1 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2">{EARLIER.retry}</button>
        </p>
      )}
      <EarlierNote appSessionId={appSessionId} count={all.length} missing={leftOut} className="px-3 pb-2" />
    </OwnPart>
  );
}

function BlockedLine({ appSessionId, block }: { appSessionId: AppSessionId; block: BlockedEntry }) {
  const show = () => {
    if (!sessionsInFront().includes(appSessionId)) useLayout.getState().goToChat(appSessionId); // its conversation in view, whatever its space showed last
    useTranscriptStore.getState().jumpTo(appSessionId, block.cell, { align: 'center', ...(block.turnId !== null && { turnId: block.turnId }) });
  };
  return (
    <li data-blocked-call={block.cell} className="flex min-w-0 flex-col items-start gap-1.5">
      <Tip content={BLOCKED_CARD.show} description={BLOCKED_CARD.show}>
        <button type="button" className={COMMAND} onClick={show}>
          {block.call.subject}
        </button>
      </Tip>
      {block.reason !== null && <p className={MUTED}>{block.reason}</p>}
      <GrantControl appSessionId={appSessionId} cell={block.cell} call={block.call} again={block.again} grant={block.grant as 'none' | 'waiting'} buttonClass={BUTTON} lineClass={MUTED} />
    </li>
  );
}
