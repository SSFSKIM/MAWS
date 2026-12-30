// An MCP call's detail: its fields, then its answer (an answer that is one object as its fields; text through the shared
// markdown pipeline, inline data images, anything else as JSON), and the raw data one press further.
import type { ReactNode } from 'react';
import type { ContentBlock } from '@shared/graph/events';
import { firstJsonBlock, partsTruncationOf, TRUNCATE_OVER } from '../../model/cells';
import { DETAIL } from '../../model/copy';
import type { Cell, CellDetail } from '../../model/rows';
import { useDisclosure } from '../context';
import { Fields, fieldsOf } from './Fields';
import { isRead, spilledOr, SpillLoader } from './Spill';
import { CappedMarkdown, InlineLog, Omitted, Output } from './Truncated';

type Mcp = Extract<CellDetail, { kind: 'mcp' }>;

export const json = (value: unknown) => JSON.stringify(value, null, 2) ?? String(value);

// One result block: text as markdown, a base64 image inline, the rest as JSON.
export function ResultBlock({ block }: { block: ContentBlock }) {
  if (block.type === 'text' && typeof block.text === 'string') return <CappedMarkdown text={block.text} />;
  const source = typeof block.source === 'object' && block.source !== null ? (block.source as Record<string, unknown>) : null;
  if (block.type === 'image' && typeof source?.data === 'string') {
    return <img className="transcript-detail-image" src={`data:${String(source.media_type ?? 'image/png')};base64,${source.data}`} alt="" />;
  }
  const text = json(block);
  return <Output text={text} />;
}

// What a block puts into the DOM: its text, or its JSON; an inline image is an attribute, bounded by its own box.
const sizeOf = (block: ContentBlock) => (block.type === 'text' && typeof block.text === 'string' ? block.text.length : block.type === 'image' ? 0 : json(block).length);

// A result made of blocks, bounded as a whole (residue *Bounded surfaces and truncation*): past the 64 KB budget, the
// head blocks and the tail blocks (`partsTruncationOf`, each block capped on its own) around one omitted marker with
// Open full log. The full result stays on the cell for copy and the full log.
export function ResultBlocks({ cell, blocks }: { cell: Cell; blocks: ContentBlock[] }) {
  const sizes = blocks.map(sizeOf);
  const cut = partsTruncationOf(sizes);
  if (!cut) return blocks.map((block, i) => <ResultBlock key={i} block={block} />);
  const tailFrom = blocks.length - cut.tail;
  const omitted = sizes.slice(cut.head, tailFrom).reduce((bytes, size) => bytes + size, 0);
  return (
    <>
      {blocks.slice(0, cut.head).map((block, i) => (
        <ResultBlock key={i} block={block} />
      ))}
      {tailFrom > cut.head && <Omitted cell={cell} text={DETAIL.omitted(omitted)} />}
      {blocks.slice(tailFrom).map((block, i) => (
        <ResultBlock key={tailFrom + i} block={block} />
      ))}
      {tailFrom === cut.head && sizes.some(size => size > TRUNCATE_OVER) && <InlineLog cell={cell} />}
    </>
  );
}

// The raw data, one press further (spec 2026-12-23, binding 7)
export function RawData({ id, data }: { id: string; data: Record<string, unknown> }) {
  const [raw, toggleRaw] = useDisclosure(`raw:${id}`);
  return (
    <div className="transcript-raw">
      <button type="button" className="transcript-list-foot" aria-expanded={raw} onClick={toggleRaw}>{DETAIL.raw}</button>
      {raw && <Output text={json(data)} />}
    </div>
  );
}

// `rest` (RW5): only the beginning of it is here, over what becomes of the rest, in the raw data's place
export function McpDetail({ cell, detail, rest }: { cell: Cell; detail: Mcp; rest?: ReactNode }) {
  const answer = isRead(detail.spill) ? [] : fieldsOf(firstJsonBlock(detail.result));
  const clipped = typeof detail.result === 'string' ? detail.result.length > TRUNCATE_OVER
    : answer.length > 0 && detail.result.reduce((n, block) => n + sizeOf(block), 0) > TRUNCATE_OVER;
  return (
    <div className="transcript-mcp">
      <Fields fields={fieldsOf(detail.input)} />
      {isRead(detail.spill) ? (
        <Output text={spilledOr(detail.spill, '')} />
      ) : answer.length > 0 ? (
        <Fields fields={answer} />
      ) : typeof detail.result === 'string' ? (
        detail.result && <CappedMarkdown text={detail.result} />
      ) : (
        <ResultBlocks cell={cell} blocks={detail.result} />
      )}
      {clipped && <InlineLog cell={cell} />}
      {detail.spill && <SpillLoader cell={cell} spill={detail.spill} />}
      {rest ?? <RawData id={cell.id} data={{ input: detail.input, result: detail.result, structured: detail.structured }} />}
    </div>
  );
}
