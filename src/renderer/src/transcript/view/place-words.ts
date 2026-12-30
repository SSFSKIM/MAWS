// The words a place names, marked in the row it lands on (RW10 P2) by a highlight of their own beside find's, over what
// the row draws of them: the first, since a place names one. They may be gone, or not drawn as they were found; then the
// row's own mark says where the reader is.
import { fold } from '../model/find';
import { rangesIn } from './find/scope';

const NAME = 'transcript-place';

export function markPlaceWords(row: HTMLElement, words: string): () => void {
  if (typeof CSS === 'undefined' || !('highlights' in CSS) || typeof Highlight === 'undefined') return () => {};
  const query = fold(words.trim()).folded;
  if (query === '') return () => {};
  let mine: Highlight | null = null;
  const unmark = () => {
    if (mine !== null && CSS.highlights.get(NAME) === mine) CSS.highlights.delete(NAME); // the present's can have come while a far window's row goes
    mine = null;
  };
  const mark = () => {
    const [range] = rangesIn(row, query);
    if (range === undefined) unmark();
    else CSS.highlights.set(NAME, (mine = new Highlight(range)));
  };
  mark();
  const observer = new MutationObserver(mark); // a code block's highlighting comes late
  observer.observe(row, { subtree: true, childList: true, characterData: true });
  return () => {
    observer.disconnect();
    unmark();
  };
}
