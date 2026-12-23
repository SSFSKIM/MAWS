// UX wave U1c (l4-approvals-12; the U1c document, Design 6, Interfaces §E): the control under a blocked call's line, in a
// session's own transcript. In order: the grant's subject whole, when the line does not name it; the one button; the
// muted line under a row blocked again; the last press's notice. The button stands only beside the whole of what it
// consents to, and what it sends is the name the rule read from the store's row (`call`), never the drawn cell's. The
// word cut (N102; "Every hidden fact has an owner that takes keyboard focus"): an unavailable button is drawn
// aria-disabled and keeps the keyboard, its reason its tooltip and description; a closed one (a grant out) is disabled.
// Board ticket 703: the button and its lines are one part (`GrantControl`), which the card column's blocked calls draw
// too, so a press there is this press and reads this gate.
import { BLOCKED } from '../transcript/model/copy';
import type { BlockedCall, CellId } from '../transcript/model/rows';
import type { BlockedCallProps } from '../transcript/view/context';
import { useRowSession } from '../transcript/view/context';
import type { AppSessionId } from '@shared/graph/ids';
import { approve, useGrant } from './grants';
import { UnavailableButton } from '../ui/tip';
import { OwnPart } from '../ui/own-look'; // mod client repair, U6

export function ApproveAndRetry(props: BlockedCallProps) {
  const appSessionId = useRowSession();
  return appSessionId === null ? null : <Control appSessionId={appSessionId} {...props} />;
}

function Control({ appSessionId, cell, call, again, grant, onLine }: BlockedCallProps & { appSessionId: AppSessionId }) {
  return (
    <OwnPart className="transcript-blocked">
      {!onLine && <pre className="transcript-blocked-subject">{call.subject}</pre>}
      <GrantControl appSessionId={appSessionId} cell={cell} call={call} again={again} grant={grant} buttonClass="transcript-button" lineClass="transcript-blocked-line" />
    </OwnPart>
  );
}

/** "Approve and retry" for one blocked row (`cell`, the row the press names), the muted line of a row blocked again and the last press's notice, in the caller's look. */
export function GrantControl({ appSessionId, cell, call, again, grant, buttonClass, lineClass }: { appSessionId: AppSessionId; cell: CellId; call: BlockedCall; again: boolean; grant: 'none' | 'waiting'; buttonClass: string; lineClass: string }) {
  const { gate, notice } = useGrant(appSessionId, call, grant);
  return (
    <>
      <UnavailableButton reason={gate.state === 'unavailable' ? gate.reason : null}>
        <button type="button" className={buttonClass} disabled={gate.state === 'closed'} onClick={() => void approve(appSessionId, call, cell)}>
          {BLOCKED.approve}
        </button>
      </UnavailableButton>
      {again && <p role="status" className={lineClass}>{BLOCKED.always[call.kind]}</p>}
      {notice !== null && <p role="status" className={lineClass}>{notice}</p>}
    </>
  );
}
