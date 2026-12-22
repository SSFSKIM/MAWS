// The commit a view stays at. What GitHub has now is read about once a minute, but new commits do not replace what is
// on screen by themselves: the parts that belong to a commit stay as they were shown, a bar says how many arrived, and
// until it is used nothing can be merged or approved. What does not belong to a commit (the talk, the title, who is
// asked) is shown as it is now. One that ended is shown as it ended.
import type { PullView } from '@shared/ipc/schema/pulls';

export interface Held {
  shown: PullView;
  latest: PullView;
  fresh: number | null; // commits that arrived since; null: the commits were replaced, so nobody can count them
  moved: boolean;
}

const over = ({ state }: PullView): boolean => state === 'merged' || state === 'closed';

export function hold(was: PullView | null, latest: PullView): Held {
  if (was === null || was.head.oid === latest.head.oid || over(latest)) return { shown: latest, latest, fresh: 0, moved: false };
  const at = latest.commits.indexOf(was.head.oid);
  const { head, commits, verdict, conflicts, checks, files, additions, deletions, missing } = was;
  return { shown: { ...latest, head, commits, verdict, conflicts, checks, files, additions, deletions, missing }, latest, fresh: at === -1 ? null : latest.commits.length - 1 - at, moved: true };
}
