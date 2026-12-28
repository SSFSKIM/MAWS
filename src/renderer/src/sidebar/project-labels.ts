import type { ProjectRecord } from '@shared/ipc/schema';

type Folder = Pick<ProjectRecord, 'id' | 'name' | 'directory'>;
// Editors' duplicate-tab rule: only colliding names gain the shortest distinguishing parent suffix. UX wave U4a M6
// (l3-input-07): the suffix alone, for each project of those given, which the New chat chooser draws in a project's
// folder name's place; null where no other project given has its name. One folder is named alone; a path of several that
// reaches the root is written from it. The same folder on two machines is told apart by its machine, which no path can do, so it takes none.
export function projectSuffixes(projects: readonly Folder[]): Map<ProjectRecord['id'], string | null> {
  const parents = new Map(projects.map((p) => [p.id, p.directory.split('/').filter(Boolean).slice(0, -1)]));
  return new Map(projects.map((p) => {
    const peers = projects.filter((other) => other.id !== p.id && other.name === p.name && other.directory !== p.directory);
    if (peers.length === 0) return [p.id, null];
    const parts = parents.get(p.id)!;
    let depth = 1;
    while (depth < parts.length && peers.some((other) => parents.get(other.id)!.slice(-depth).join('/') === parts.slice(-depth).join('/'))) depth++;
    const suffix = parts.slice(-depth).join('/');
    return [p.id, parts.length === 0 || (depth > 1 && depth >= parts.length) ? `/${suffix}` : suffix];
  }));
}

export function projectLabels(projects: readonly ProjectRecord[]) {
  const suffixes = projectSuffixes(projects);
  return new Map(projects.map((p) => {
    const suffix = suffixes.get(p.id) ?? null;
    return [p.id, suffix === null ? p.name : `${p.name} · ${suffix}`];
  }));
}

// Each project's label with the machine it is on, for assistive technology in a list that draws its path and machine apart
// from its name. `elsewhere` names another machine, null for this one.
export function projectNames(projects: readonly ProjectRecord[], elsewhere: (id: ProjectRecord['id']) => string | null) {
  const labels = projectLabels(projects);
  return new Map(projects.map((p) => {
    const machine = elsewhere(p.id);
    return [p.id, machine === null ? labels.get(p.id)! : `${labels.get(p.id)!} on ${machine}`];
  }));
}
