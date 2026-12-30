// What the engine told the agent of a background task's end, a scheduled prompt's firing, an answer to a question asked
// without waiting, the sminos bridge's wake, or a prompt a plugin submitted as itself: one line led by a dot in its outcome's colour (UX wave U3, O-28; UC-2
// "The rows"): green for completed, red for failed, yellow for stopped, muted for no outcome and for the other classes.
// The engine's duration, where it gave one, follows dim. The line is cut with an ellipsis at the column's edge, so it is
// always the control that shows under it its whole sentence, what the engine delivered with it (`detail`) and, where it
// names an output file this mount can open (`outputAction`, the U3a document's Interfaces I), "Open output"; that is
// drawn only where the mount gives an act for the row's session.
import { duration } from '../../model/time';
import { NOTICE, noticeLine } from '../../model/copy';
import type { Row } from '../../model/rows';
import { useActions, useDisclosure, useRowSession } from '../context';
import { useSearched } from '../searched'; // UX wave U3b, landing 2 (decision 27)
import { ArrivalBody, ArrivalLine } from './Line';

type NoticeData = Extract<Row, { kind: 'notice' }>;

export function NoticeRow({ row }: { row: NoticeData }) {
  const searched = useSearched();
  const appSessionId = useRowSession();
  const actions = useActions();
  const [open, toggle] = useDisclosure(`line:${row.id}`);
  const openOutput = row.outputFile === null ? null : (actions.outputAction?.(appSessionId) ?? null);
  return (
    <div className="transcript-notice" data-class={row.class} data-outcome={row.outcome ?? undefined}>
      <div className="transcript-line">
        <ArrivalLine mark={NOTICE.mark} open={open} onToggle={toggle}>
          {row.text}
          {row.durationMs !== null && <span className="transcript-notice-duration">{` · ${duration(row.durationMs)}`}</span>}
        </ArrivalLine>
      </div>
      <ArrivalBody open={open}>
        <div className="transcript-notice-detail">
          {/* UX wave U3b, landing 2 (decision 27): the searched parts of a notice, its whole sentence and its detail */}
          <p className="transcript-peer-body" data-find-part={searched ? 'sentence' : undefined}>{noticeLine(row)}</p>
          {row.detail !== null && <p className="transcript-peer-body" data-find-part={searched ? 'detail' : undefined}>{row.detail}</p>}
          {openOutput !== null && (
            <button type="button" className="transcript-quiet-button" onClick={() => openOutput({ taskId: row.taskId, toolUseId: row.toolUseId, conversation: row.conversation, outputAgent: row.outputAgent, path: row.outputFile!, title: row.text })}>
              {NOTICE.openOutput}
            </button>
          )}
        </div>
      </ArrivalBody>
    </div>
  );
}
