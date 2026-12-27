// The compaction's row (UX wave U3b, decisions 16 and 17, Interfaces §E): "Compacting…" in the turn line's
// type, then the time since this window first saw the compaction, once it reaches a second, ticking once a second as
// the turn line's "Working for" does. A polite status whose time is a timer (`TickingStatus`), so a reader hears the
// line when it appears and not each second. It starts at the rows' left edge, not indented to the turn line's words
// (ruled R18).
import { compactingLine, EARLIER } from '../../model/copy';
import type { Row } from '../../model/rows';
import { useTranscriptStore } from '../../../stores/transcript';
import { Tip } from '../../../ui/tip';
import { TouchFact } from '../../../ui/touch-fact';
import { useTranscriptContext } from '../context';
import { duration } from '../../model/time';
import { TickingStatus, useTicker } from './parts';

type Activity = Extract<Row, { kind: 'activity' }>;

export const ActivityRow = ({ row }: { row: Activity }) => (row.activity === 'earlier' ? <EarlierWork failed={row.failed} /> : <Compacting row={row} />);

// RW5: the launch's work before the first row (view/earlier.ts), in a boundary's line: what is above it is not here yet
function EarlierWork({ failed }: { failed: string | null }) {
  const { storeKey } = useTranscriptContext();
  return (
    <div className="transcript-boundary" role="status" data-testid="earlier-work" data-failed={failed === null ? undefined : ''}>
      <span className="transcript-boundary-rule" aria-hidden="true" />
      <span className="transcript-boundary-text">
        {failed === null ? EARLIER.loading : (
          <>
            <Tip content={failed} description={failed}>
              <span tabIndex={0} className="transcript-boundary-words">{EARLIER.failed}</span>
            </Tip>
            <TouchFact className="ms-1">{failed}</TouchFact>
          </>
        )}
      </span>
      {failed !== null && (
        <button type="button" className="transcript-quiet-button" onClick={() => useTranscriptStore.getState().loadOlder(storeKey)}>
          {EARLIER.retry}
        </button>
      )}
      <span className="transcript-boundary-rule" aria-hidden="true" />
    </div>
  );
}

function Compacting({ row }: { row: Extract<Activity, { activity: 'compacting' }> }) {
  const now = useTicker(true);
  const elapsed = Math.max(0, now - Date.parse(row.since));
  return <TickingStatus className="transcript-activity" line={compactingLine} elapsed={elapsed < 1000 ? null : duration(elapsed)} />;
}
