// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 31, Interfaces
// §K's marks): a mounted row's matches marked where they are drawn. Each matched part's scope under the row gives its
// ranges by the walk and the fold the count used (`rangesIn`), so its ranges are its counted matches, in order; they go to
// two named highlights of the CSS Custom Highlight API, every match and the current one, which `transcript.css` colours
// from tokens. A row's marks follow its drawing: a scope that appears under it (a mod's answer that leaves MAWS's drawing,
// or a row MAWS draws once the jump reveals it) is marked, one that goes takes its marks with it, and a scope whose nodes
// change (a code block's highlighting, which arrives late and changes no text) is marked again.
//
// The registry is an argument: the app gives `CSS.highlights`, the tests a fake (the unit environment has none).
import type { FindMatch } from './controller';
import { FIND_PART, rangesIn, scopeIn } from './scope';

export const MARK = 'transcript-find';
export const MARK_CURRENT = 'transcript-find-current';
type MarkName = typeof MARK | typeof MARK_CURRENT;

export interface MarkRegistry {
  add(name: MarkName, range: Range): void;
  remove(name: MarkName, range: Range): void;
}

/** Marks a row's matches in its scopes and keeps them on its drawing; the disposer takes them away. */
export function registerRowMarks(row: Element, matches: readonly FindMatch[], folded: string, registry: MarkRegistry): () => void {
  if (matches.length === 0) return () => {};
  // a scope's matches in the order of their words, which is the order of its ranges
  const byScope = new Map<string, FindMatch[]>();
  for (const match of matches) {
    const list = byScope.get(match.scope);
    if (list === undefined) byScope.set(match.scope, [match]);
    else list.push(match);
  }
  for (const list of byScope.values()) list.sort((a, b) => a.start - b.start);
  let placed: [MarkName, Range][] = [];
  const unplace = () => {
    for (const [name, range] of placed) registry.remove(name, range);
    placed = [];
  };
  const place = () => {
    unplace();
    for (const [scope, list] of byScope) {
      const element = scopeIn(row, scope);
      if (element === null) continue;
      const ranges = rangesIn(element, folded);
      // a report head drawn closed shows only its messages' matches: each takes its place among those (`closed`)
      const closedHead = ranges.length !== list.length && list.some((match) => typeof match.closed === 'number');
      list.forEach((match, i) => {
        const at = closedHead ? match.closed : i;
        if (at === null || at === undefined) return; // not in the closed head's drawing
        const range = ranges[at];
        if (range === undefined) return; // the drawing changed under the count: the recount follows it
        const name = match.current ? MARK_CURRENT : MARK;
        registry.add(name, range);
        placed.push([name, range]);
      });
    }
  };
  place();
  // the whole row, not its scopes alone: a scope may appear under it, or be drawn anew
  const observer = new MutationObserver(place);
  observer.observe(row, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [FIND_PART] });
  return () => {
    observer.disconnect();
    unplace();
  };
}

/** The window's highlights, each made once and shared by every mounted transcript; null where the API is missing. */
export function cssMarks(): MarkRegistry | null {
  if (typeof CSS === 'undefined' || !('highlights' in CSS) || typeof Highlight === 'undefined') return null;
  const of = (name: MarkName): Highlight => {
    let highlight = CSS.highlights.get(name);
    if (highlight === undefined) {
      highlight = new Highlight();
      highlight.priority = name === MARK_CURRENT ? 1 : 0; // the current match paints over a plain one
      CSS.highlights.set(name, highlight);
    }
    return highlight;
  };
  return { add: (name, range) => void of(name).add(range), remove: (name, range) => void of(name).delete(range) };
}
