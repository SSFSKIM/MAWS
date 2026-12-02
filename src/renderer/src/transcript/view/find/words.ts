// UX wave U3b, landing 2 (M8): the words of the parts read from a row's drawing. Stub for the tests-first commit.
import type { AppSessionId } from '@shared/graph/ids';
import type { AttentionState } from '../../../stores/attention';
import type { TranscriptEntry } from '../../../stores/transcript';
import type { CallLineOf } from '../../model/find';
import type { Row } from '../../model/rows';

export function drawnWordsOf(_row: Row, _mounted: Element | null): Map<string, string> {
  return new Map();
}
export interface CallLineContext {
  entry: TranscriptEntry | undefined;
  attention: Pick<AttentionState, 'bySession' | 'deliveries'>;
  session: AppSessionId | null;
  variant: 'session' | 'child';
}
export function callLineOf(_context: CallLineContext): CallLineOf {
  return () => '';
}
