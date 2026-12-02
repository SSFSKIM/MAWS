// red stub (M10): the signatures, nothing done
import type { Disclosures } from '../context';
export interface Box { top: number; bottom: number; left: number; right: number }
export interface RevealGeometry {
  rect(range: Range): Box | null;
  box(element: Element): Box | null;
  scroller(element: Element): { view: Box; x: boolean; y: boolean } | null;
  scrollBy(element: Element, axis: 'x' | 'y', px: number): void;
}
export interface RevealDeps {
  list: { readonly scrollElement: HTMLElement | null; reveal(rect: Box): void };
  disclosures: Pick<Disclosures, 'isOpen' | 'open'>;
  frame(): Promise<void>;
  stale(): boolean;
  geometry?: RevealGeometry;
}
export async function revealMatch(_range: Range, _deps: RevealDeps): Promise<void> {}
