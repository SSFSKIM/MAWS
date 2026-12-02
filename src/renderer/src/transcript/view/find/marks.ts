// red stub (M10): the signatures, nothing done
import type { FindMatch } from './controller';
export const MARK = 'transcript-find';
export const MARK_CURRENT = 'transcript-find-current';
export interface MarkRegistry { add(name: string, range: Range): void; remove(name: string, range: Range): void }
export function registerRowMarks(_row: Element, _matches: readonly FindMatch[], _folded: string, _registry: MarkRegistry): () => void {
  return () => {};
}
