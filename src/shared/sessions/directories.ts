// The directories of every session main knows (C11 M1 fix wave): each record's directory, additional directories and
// worktree, from the spine's view (P5 O3-C reader R11: the records the renderer is told, in both launch modes). Two
// readers: the reveal guard's session roots (archived included) and `git.lsFiles`'s listing roots (unarchived only, with
// the intents' and the projects' directories; src/services/git/ls-files.ts).
import type { SessionRecord } from '@shared/graph/session';

// list_permission_rules gives paths, or objects naming them.
export function workspaceDirectoriesOf(raw: readonly unknown[]): string[] {
  return raw.flatMap((d) => (typeof d === 'string' ? [d] : typeof d === 'object' && d !== null && typeof (d as { path?: unknown }).path === 'string' ? [(d as { path: string }).path] : []));
}

export const recordDirectories = (r: SessionRecord): string[] => [r.directory, ...r.additionalDirectories, ...(r.worktree ? [r.worktree.path] : [])];

export function knownSessionDirectories(view: { records(): readonly SessionRecord[] }, opts: { includeArchived?: boolean } = {}): string[] {
  const { includeArchived = true } = opts;
  return view.records().filter((r) => includeArchived || !r.archived).flatMap(recordDirectories);
}
