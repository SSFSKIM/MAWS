// Any other tool's detail: its fields, then its result (text, or the blocks), both bounded, and the raw data one press
// further.
import { resultText } from '../../model/cells';
import type { Cell, CellDetail } from '../../model/rows';
import { Fields, fieldsOf } from './Fields';
import { RawData, ResultBlocks } from './McpDetail';
import { isRead, spilledOr, SpillLoader } from './Spill';
import { Output } from './Truncated';

type Generic = Extract<CellDetail, { kind: 'generic' }>;

export function GenericDetail({ cell, detail }: { cell: Cell; detail: Generic }) {
  const onlyText = typeof detail.result === 'string' || detail.result.every((block) => block.type === 'text');
  const result = onlyText ? resultText(detail.result) : null;
  return (
    <div className="transcript-generic" data-error={detail.isError ? '' : undefined}>
      <Fields fields={fieldsOf(detail.input)} />
      {isRead(detail.spill) ? (
        <Output text={spilledOr(detail.spill, '')} className={detail.isError ? 'transcript-stderr' : undefined} />
      ) : result !== null ? (
        result && <Output text={result} className={detail.isError ? 'transcript-stderr' : undefined} />
      ) : (
        <ResultBlocks cell={cell} blocks={detail.result as Exclude<Generic['result'], string>} />
      )}
      {detail.spill && <SpillLoader cell={cell} spill={detail.spill} />}
      <RawData id={cell.id} data={{ input: detail.input, result: detail.result, structured: detail.structured }} />
    </div>
  );
}
