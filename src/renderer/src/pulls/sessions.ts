// Which session a pull request belongs to (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, Binding 7): the one
// whose engine reported creating it, whatever became of the session since. Without one, the only session that works on
// exactly its branch, of a repository that is exactly where the branch lives, is offered as a guess. Nothing else is one.
import { useMemo } from 'react';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { pullKey, REPOSITORY_NAME, type PullRef } from '@shared/graph/pull-request';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord } from '@shared/ipc/schema';
import type { PullList, PullRow } from '@shared/ipc/schema/pulls';
import { machineOf } from '@shared/machine/address';
import { workingBranch } from '@shared/sessions/working-folder';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';

export interface Author { made: AppSessionId | null; guess: AppSessionId | null }
type Pull = PullRef & Pick<PullRow, 'head' | 'base'>;
type Projects = PullList['projects'];

const HOST = 'github.com/';
/** `owner/name` of another machine's project, from the remote its record names (`remoteKey`, src/services/index/org-project.ts). */
function repositoryOf({ remote }: Pick<ProjectRecord, 'remote'>): string | null {
  if (remote?.startsWith(HOST) !== true) return null;
  const name = remote.slice(HOST.length).replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return REPOSITORY_NAME.test(name) ? name : null; // one that GitHub could not have would refuse the whole question
}

/** The repositories of projects on other machines, which this Mac has no folder of; sorted, so the same ones ask the same. */
export function repositoriesElsewhere(projects: ReadonlyMap<ProjectId, ProjectRecord>, local = ipc.localMachine): string[] {
  const found = [...projects.values()].flatMap((project) => (project.hidden === true || machineOf(project.id) === local ? [] : (repositoryOf(project) ?? [])));
  return [...new Set(found)].sort().slice(0, 100);
}

export interface AuthorIndex { made: ReadonlyMap<string, AppSessionId>; on: ReadonlyMap<string, readonly AppSessionId[]> }
const branchKey = (repository: string, branch: string) => `${repository.toLowerCase()}\n${branch}`;

export function indexAuthors(records: ReadonlyMap<AppSessionId, SessionRecord>, projects: ReadonlyMap<ProjectId, ProjectRecord>, own: Projects): AuthorIndex {
  const repositories = new Map<ProjectId, readonly string[]>(own.map((each) => [each.projectId, each.repositories]));
  const made = new Map<string, { id: AppSessionId; at: string }>();
  const on = new Map<string, AppSessionId[]>();
  for (const [id, record] of records) {
    for (const pull of record.pullRequests ?? []) {
      const [key, kept] = [pullKey(pull), made.get(pullKey(pull))];
      if (kept === undefined || pull.at < kept.at) made.set(key, { id, at: pull.at }); // a fork's copy of the report came later
    }
    const branch = workingBranch(record);
    if (branch === null || record.projectId === null) continue;
    const elsewhere = projects.get(record.projectId);
    const names = repositories.get(record.projectId) ?? (elsewhere === undefined ? [] : [repositoryOf(elsewhere)]);
    for (const name of names) {
      if (name === null) continue;
      const key = branchKey(name, branch);
      on.set(key, [...(on.get(key) ?? []), id]);
    }
  }
  return { made: new Map([...made].map(([key, { id }]) => [key, id])), on };
}

export function authorIn({ made, on }: AuthorIndex, pull: Pull): Author {
  const by = made.get(pullKey(pull)) ?? null;
  if (by !== null) return { made: by, guess: null };
  // a branch that is the base itself (a sync between two long-lived branches) is many sessions' own
  const there = pull.head.repository === null || pull.head.ref === pull.base ? [] : (on.get(branchKey(pull.head.repository, pull.head.ref)) ?? []);
  return { made: null, guess: there.length === 1 ? there[0]! : null };
}

/** The index over the sessions as they are; `own`, what the list answered of this Mac's projects. */
export function useAuthors(own: Projects): AuthorIndex {
  const records = useSessions((s) => s.records);
  const projects = useSessions((s) => s.projects);
  return useMemo(() => indexAuthors(records, projects, own), [records, projects, own]);
}
