import type { ApiMessageId, ToolUseId } from '@shared/graph/ids';
import type { CellId } from './rows';

const cell = (id: string) => id as CellId;

// Text and thinking rows key on the block identity, which a live delta already carries (*Streaming*).
export const blockIdentity = (apiMessageId: ApiMessageId, blockIndex: number) => `${apiMessageId}:${blockIndex}`;

export const cellId = {
  tool: (toolUse: ToolUseId) => cell(`cell:${toolUse}`),
  thinking: (apiMessageId: ApiMessageId, blockIndex: number) => cell(`cell:think:${blockIdentity(apiMessageId, blockIndex)}`),
  reads: (firstToolUse: ToolUseId) => cell(`cell:reads:${firstToolUse}`),
};
