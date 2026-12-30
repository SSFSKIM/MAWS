// The gap bar (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The gap bar"; acceptance 11): one row
// where a transcript's history has a hole, "Earlier history isn't available" (model/gap.ts says where it comes from). A
// quiet bar in the reading column, as the remote transcript's older-page bar (lane-a/view/RemoteTranscriptSlot.tsx): it
// reports a gap. X10: a negotiated disk omission alone has a reader that can restore it in place.
import { useState } from 'react';
import { ResultError } from '../../source/result';
import { QuietSpinner } from '../../../ui/spinner';
import type { Row } from '../../model/rows';

export function GapRow({ row }: { row: Extract<Row, { kind: 'gap' }> }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ResultError | null>(null);
  if (row.open) {
    const read = async () => {
      if (loading) return;
      setLoading(true);
      setError(null);
      try {
        await row.open!();
      } catch (reason) {
        setError(reason instanceof ResultError ? reason : new ResultError('This result isn’t available.'));
      } finally {
        setLoading(false);
      }
    };
    return (
      <div className="transcript-spill" data-error={error ? '' : undefined}>
        {error && <span role="status">{error.message}</span>}
        {loading ? <QuietSpinner label="Loading…" /> : (!error || error.retry) && <button type="button" onClick={() => void read()}>{error ? 'Retry' : row.text}</button>}
      </div>
    );
  }
  return (
    <div role="status" data-testid="history-gap" className="flex items-center gap-2 rounded-sm border border-border px-3 py-1.5 text-ui-sm text-fg-muted">
      <span className="min-w-0 flex-1">{row.text}</span>
    </div>
  );
}
