// Shared by find's tests; not a test file itself.
import { wordsOfScope } from './scope';

/** What a range draws: its contents read by the scope's own walk (a range may hold a node that is not drawn, as a link's
 *  target kept for its tip, which `toString` would read). */
export function drawnText(range: Range): string {
  const holder = document.createElement('div');
  holder.append(range.cloneContents());
  return wordsOfScope(holder);
}
