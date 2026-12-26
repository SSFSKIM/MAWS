// RW5: the opened detail of a call that is too large to have come whole (model/cut.ts): its beginning, how much there is,
// and the rest on its way, which opening it asked for. Once it is here the cell is as any other and its own detail draws it.
import { resultText } from '../../model/cells';
import { LARGE } from '../../model/copy';
import type { Cell } from '../../model/rows';
import { QuietSpinner } from '../../../ui/spinner';
import { useTranscriptContext } from '../context';
import { useWhole } from '../whole';
import { Fields, fieldsOf } from './Fields';
import { Output } from './Truncated';

type Large = NonNullable<Cell['large']>;

// The beginning of what the call gave, as text; none of a picture or of a file change, half of which shows nothing
function headOf({ detail }: Cell): string {
  switch (detail.kind) {
    case 'shell': return detail.stdout || detail.stderr;
    case 'read': return detail.preview ?? '';
    case 'search': case 'web': return detail.output;
    case 'mcp': case 'generic': return typeof detail.result === 'string' || detail.result.every((block) => block.type === 'text') ? resultText(detail.result) : '';
    default: return '';
  }
}

export function LargeDetail({ cell, large }: { cell: Cell; large: Large }) {
  const { storeKey } = useTranscriptContext();
  const { state, retry } = useWhole(storeKey, large.events);
  const head = headOf(cell);
  return (
    <div className="transcript-generic" data-testid="large-result" data-state={state}>
      {(cell.detail.kind === 'mcp' || cell.detail.kind === 'generic') && <Fields fields={fieldsOf(cell.detail.input)} />}
      {cell.detail.kind === 'shell' && <Output text={cell.detail.command} />}
      {head !== '' && <Output text={head} />}
      <div className="transcript-spill" data-error={state === 'failed' ? '' : undefined}>
        <span>{state === 'failed' ? LARGE.failed : state === 'too_large' ? LARGE.tooLarge(large.length) : LARGE.head(large.length)}</span>
        {state === 'loading' && <QuietSpinner label={LARGE.loading} />}
        {state === 'failed' && <button type="button" onClick={retry}>{LARGE.retry}</button>}
      </div>
    </div>
  );
}
