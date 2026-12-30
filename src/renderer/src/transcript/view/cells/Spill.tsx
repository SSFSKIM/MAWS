// A spilled result's loader (residue *Spilled results*): the engine wrote a result too large for the wire under
// `tool-results/`, and the detail shows the wire preview until the reader asks for the whole thing. The load goes
// through `actions.loadSpill` (by default fs.readSpill, up to the first 2 MB) and its state lives in the store, where
// the row reports it (`Spill.state`, `content`); the detail then shows the content with the same 64 KB cap as any
// output. A read that stopped short (fs.readSpill said truncated, or the content fills the 2 MB read) is `partial`:
// the head, marked as such, and the rest through Open full log (C8).
import { useTranscriptStore } from '../../../stores/transcript';
import { SPILL } from '../../model/copy';
import type { Cell, Spill } from '../../model/rows';
import { SPILL_READ_BYTES, spillWasTruncated } from '../../source/ipc';
import { NO_ACTIONS, useTranscriptContext, useRowSession } from '../context';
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
  const error = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.ui.spills.get(spill.path)?.error ?? null);
  if (actions.loadSpill === NO_ACTIONS.loadSpill) return null; // RW10 P5: a mount with no way to it
  const load = () => {
    const set = useTranscriptStore.getState().setSpill;
    set(storeKey, spill.path, { state: 'loading', error: null });
    actions.loadSpill(spill, session).then(
      (content) => set(storeKey, spill.path, { state: spillWasTruncated(spill.path) || fillsTheRead(content) ? 'partial' : 'loaded', content }),
      (reason: unknown) => set(storeKey, spill.path, { state: 'failed', content: null, error: reason instanceof Error ? reason.message : String(reason) }),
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
          <span>{SPILL.failed(error ?? '')}</span>
          <button type="button" onClick={load}>
            {SPILL.retry}
          </button>
        </div>
      );
    case 'partial':
      return <Omitted cell={cell} text={SPILL.head(SPILL_READ_BYTES)} />;
    case 'loaded':
      return null;
  }
}
