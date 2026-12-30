// Said by a Git tool of a folder before a chat (RW9 F4) that is inside a repository: Git speaks for all of it, and the
// person chose the folder alone. `folder`: its path; null for a session, whose tools say nothing of it.
import { BEFORE_CHAT } from '../../../sessions/folder-words';
import { Tip } from '../../../ui/tip';

export function WholeRepository({ folder, repoRoot }: { folder: string | null; repoRoot: string | null }) {
  if (folder === null || repoRoot === null || folder === repoRoot) return null;
  return (
    <Tip content={repoRoot} description={repoRoot}>
      <p data-whole-repository tabIndex={0} className="m-0 shrink-0 border-b border-border px-3 py-1.5 text-ui-sm text-fg-muted outline-accent focus-visible:outline-2">
        {BEFORE_CHAT.wholeRepository(repoRoot.split('/').filter(Boolean).at(-1) ?? repoRoot)}
      </p>
    </Tip>
  );
}
