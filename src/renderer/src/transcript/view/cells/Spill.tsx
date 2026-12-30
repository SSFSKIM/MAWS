// A spilled result's loader (residue *Spilled results*): the engine wrote a result too large for the wire under
// `tool-results/`, and the detail shows the wire preview until the reader asks for the whole thing. The load goes
// through `actions.loadSpill` (up to the first 2 MB) and its state lives in the store, where
// the row reports it (`Spill.state`, `content`); the detail then shows the content with the same 64 KB cap as any
// output. A read that stopped short (the host said truncated, or the content fills the 2 MB read) is `partial`:
// the head, marked as such, and the rest through Open full log (C8).
import { useTranscriptStore } from '../../../stores/transcript';
import { DETAIL, SPILL } from '../../model/copy';
import { spillKey, type Cell, type Spill } from '../../model/rows';
import { truncationOf } from '../../model/cells';
import { InterruptedSpill, SPILL_READ_BYTES, spillWasTruncated } from '../../source/ipc';
import { ResultError } from '../../source/result';
import { NO_ACTIONS, useGiven, useTranscriptContext, useRowSession } from '../context';
import { Omitted } from './Truncated';
import { QuietSpinner } from '../../../ui/spinner';
import { readable, useWhileShown } from '../../../app/shown'; // perf-under-load M7
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

// Whether the reader loaded the spill, all of it or its head.
export const isRead = (spill: Spill | null): spill is Spill & { content: string } => (spill?.state === 'loaded' || spill?.state === 'partial') && spill.content !== null;

// What a detail shows as the result: the loaded spill, else the wire preview.
export const spilledOr = (spill: Spill | null, preview: string) => (isRead(spill) ? spill.content : preview);

// Content that fills the read is the head of something larger, whoever loaded it (a caller's own `loadSpill` included).
const fillsTheRead = (content: string) =>
  content.length >= SPILL_READ_BYTES || (content.length * 3 >= SPILL_READ_BYTES && new TextEncoder().encode(content).length >= SPILL_READ_BYTES);

export function SpillLoader({ cell, spill }: { cell: Cell; spill: Spill }) {
  const { storeKey, actions } = useTranscriptContext();
  const session = useRowSession();
  const key = spillKey(spill);
  const openFullLog = useGiven('openFullLog');
  const current = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.ui.spills.get(key));
  if (actions.loadSpill === NO_ACTIONS.loadSpill) return null; // RW10 P5: a mount with no way to it
  const load = () => {
    const set = useTranscriptStore.getState().setSpill;
    const held = () => useTranscriptStore.getState().entries[storeKey]?.state.ui.spills.get(key);
    if (held()?.state === 'loading') return;
    set(storeKey, key, { state: 'loading', error: null, resume: null });
    const pending = held();
    const read = current?.resume ? current.resume(spill) : actions.loadSpill(spill, session);
    read.then(
      (content) => {
        if (held() === pending) set(storeKey, key, { state: spillWasTruncated(spill) || fillsTheRead(content) ? 'partial' : 'loaded', content });
      },
      (reason: unknown) => {
        const resume = reason instanceof InterruptedSpill ? reason.resume : reason instanceof ResultError ? false : null;
        if (held() === pending) set(storeKey, key, { state: 'failed', content: null, error: reason instanceof Error ? reason.message : String(reason), resume });
      },
    );
  };
  switch (spill.state) {
    case 'not_loaded':
      return (
        <div className="transcript-spill">
          <button type="button" onClick={load}>
            {SPILL.load(spill.bytes)}
          </button>
        </div>
      );
    case 'loading': // the word cut (T26): a quiet spinner where Load was, the wait's words its name
      return (
        <div className="transcript-spill">
          <QuietSpinner label={SPILL.loading} />
        </div>
      );
    case 'failed':
      return (
        <div className="transcript-spill" data-error="">
          <span>{current?.resume == null ? SPILL.failed(current?.error ?? '') : current.error}</span>
          {current?.resume !== false && <button type="button" onClick={load}>{SPILL.retry}</button>}
        </div>
      );
    case 'partial':
      return <Omitted cell={cell} text={SPILL.head(SPILL_READ_BYTES)} />;
    case 'loaded':
      // Shell has its own footer. Other tools can still omit the middle at the DOM cap.
      return cell.detail.kind !== 'shell' && openFullLog && truncationOf(spill.content ?? '') ? (
        <div className="transcript-spill"><button type="button" onClick={() => openFullLog(cell, session)}>{DETAIL.openFullLog}</button></div>
      ) : null;
  }
}
