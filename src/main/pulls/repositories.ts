// Which GitHub repositories the projects of this Mac are. A project's own is the one its pull requests are opened on:
// the one `gh repo set-default` marked or named, else the name `gh` takes first (`upstream`, `github`, `origin`), else its only
// one. Every one of its remotes on github.com is kept beside it: a pull request's branch is matched on where it was
// pushed, which for a fork is not where it was opened.
import type { ProjectRecord } from '@shared/ipc/schema';
import { REPOSITORY_NAME } from '@shared/graph/pull-request';
import { GitLate, type GitRead } from './git';
import type { ProjectRepositories } from './service';

const HELD_MS = 5 * 60_000;
const AT_ONCE = 6;
const ORDER = ['upstream', 'github', 'origin'];

/** `owner/name` of a remote on github.com, in any of the forms git takes; null for another host or a path. */
export function githubRepositoryOf(url: string): string | null {
  const match = /^(?:https?:\/\/(?:[^/@]*@)?(?:www\.)?github\.com\/|ssh:\/\/(?:[^/@]*@)?(?:ssh\.)?github\.com(?::\d+)?\/|git:\/\/github\.com\/|(?:[^/@:]*@)?github\.com:\/?)(.+)$/i.exec(url.trim());
  const name = match?.[1]!.replace(/\/+$/, '').replace(/\.git$/i, '') ?? '';
  return REPOSITORY_NAME.test(name) ? name : null;
}

/** The repositories a checkout's `git config` names, the one its pull requests are opened on first. */
export function repositoriesOfConfig(config: string): string[] {
  const remotes = new Map<string, { repository: string | null; chosen: boolean }>();
  let named: string | null = null; // `gh repo set-default` of a repository that is no remote here writes its name on one
  for (const line of config.split('\n')) {
    const match = /^remote\.(.+)\.(url|gh-resolved) (.*)$/.exec(line);
    if (match === null) continue;
    const [, name, key, value] = match as unknown as [string, string, string, string];
    const remote = remotes.get(name) ?? { repository: null, chosen: false };
    if (key === 'url') remote.repository ??= githubRepositoryOf(value);
    else if (value === 'base') remote.chosen = true;
    else if (REPOSITORY_NAME.test(value)) named = value;
    remotes.set(name, remote);
  }
  const rank = ([name, { chosen }]: [string, { chosen: boolean }]) => (chosen ? -1 : ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);
  const names = [...(named === null ? [] : [named]), ...[...remotes].sort((a, b) => rank(a) - rank(b)).flatMap(([, { repository }]) => repository ?? [])];
  return [...new Map(names.map((name) => [name.toLowerCase(), name])).values()];
}

export interface ProjectFolder { projectId: ProjectRecord['id']; directory: string; repositories: string[] }
/** The folders of this Mac's projects with their repositories on GitHub; those with none are left out. */
export function projectFolders(deps: { projects(): readonly ProjectRecord[]; git: GitRead; now?(): number }): () => Promise<ProjectFolder[]> {
  const { now = Date.now } = deps;
  const held = new Map<string, { at: number; repositories: string[] }>();
  const read = async (directory: string): Promise<string[]> => {
    const kept = held.get(directory);
    if (kept !== undefined && now() - kept.at < HELD_MS) return kept.repositories;
    // no repository, no remote or no folder: none; a remote it gets later is read within minutes. A git too slow to say is
    // asked again at the next need, what it said before standing
    const config = await deps.git(directory, ['config', '--get-regexp', '^remote\\..*\\.(url|gh-resolved)$']).catch((error: unknown) => (error instanceof GitLate ? null : ''));
    if (config === null) return kept?.repositories ?? [];
    const repositories = repositoriesOfConfig(config);
    held.set(directory, { at: now(), repositories });
    return repositories;
  };
  return async () => {
    const shown = deps.projects().filter((project) => project.hidden !== true);
    for (const directory of held.keys()) if (!shown.some((project) => project.directory === directory)) held.delete(directory);
    const found: ProjectFolder[] = [];
    for (let at = 0; at < shown.length; at += AT_ONCE)
      found.push(...(await Promise.all(shown.slice(at, at + AT_ONCE).map(async ({ id, directory }) => ({ projectId: id, directory, repositories: await read(directory) })))));
    return found.filter(({ repositories }) => repositories.length > 0);
  };
}

/** What the list asks of them: each project's own repository, and every one it knows. */
export const repositoriesOf = (folders: readonly ProjectFolder[]): ProjectRepositories => ({
  projects: folders.map(({ projectId, repositories }) => ({ projectId, repositories })),
  asked: folders.map(({ repositories }) => repositories[0]!),
});
