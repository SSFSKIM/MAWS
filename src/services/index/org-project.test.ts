// P5 O6 M5 (docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "The derivation"; acceptance 10): an org
// project follows sminos's rule, held to sminos 1.15.0's own vectors (test/fixtures/sminos/, PROVENANCE.md there), and
// each derivation case is pinned on real temporary repositories under the OS temp dir, removed after each test.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import { runGit } from '../../../test/support/git-fixture';
import { tempDir } from '../../../test/support/index-fixture';
import { Index } from './index';
import { repoProjectId } from '@shared/machine/project-ids';
import type { Enrollment } from '@shared/machine/identity';
import { deriveOrg, remoteKey, remoteName } from './org-project';
import type { ProjectOrg } from '@shared/ipc/schema/session';

const FIXTURES = join(__dirname, '../../../test/fixtures/sminos');
const readVectors = <T>(file: string): { namespace: string; vectors: T[] } => JSON.parse(readFileSync(join(FIXTURES, file), 'utf8'));
const MACHINE = 'OrgTestMachine00000000' as MachineRef;
const ENROLLED: Enrollment = { org: 'ssfskim', machine: 'MacBook' };

describe("sminos 1.15.0's vectors", () => {
  it('derives every remote key, name and project id of remote-key.json', () => {
    const { vectors } = readVectors<{ org: string; url: string; key: string; name: string; hashed?: string; id?: string }>('remote-key.json');
    expect(vectors.length).toBeGreaterThan(20);
    for (const vector of vectors) {
      expect({ url: vector.url, key: remoteKey(vector.url), name: remoteName(vector.url) }).toEqual({ url: vector.url, key: vector.key, name: vector.name });
      if (vector.id !== undefined) expect(repoProjectId(vector.org, vector.key)).toBe(vector.id);
    }
  });
});

describe('the derivation, on real repositories', () => {
  let root: ReturnType<typeof tempDir>;
  beforeEach(() => {
    root = tempDir('maws-org-project-');
  });
  afterEach(() => root.dispose());

  const folder = (...parts: string[]) => {
    const path = join(root.path, ...parts);
    mkdirSync(path, { recursive: true });
    return path;
  };
  const repo = async (name: string, remotes: [string, string][] = []) => {
    const path = folder(name);
    await runGit(path, ['init', '-q', '-b', 'main']);
    for (const [remote, url] of remotes) await runGit(path, ['remote', 'add', remote, url]);
    return path;
  };
  const derive = (directory: string) => deriveOrg({ directory, machine: MACHINE, projectId: 'p-1', name: basename(directory) }, null);
  const repoKey = (path: string) => `repo:${MACHINE}:${createHash('sha256').update(path).digest('hex').slice(0, 16)}`;

  it('a .smns that names no valid project is passed over, as sminos warns and goes on', async () => {
    const path = await repo('broken', [['origin', 'git@github.com:example/broken.git']]);
    writeFileSync(join(path, '.smns'), JSON.stringify({ project: '../escape' }));
    expect(await derive(path)).toMatchObject({ key: 'remote:github.com/example/broken', source: 'remote' });
  });

  it("a linked worktree whose head predates the .smns reads its main checkout's", async () => {
    const main = await repo('shared', [['origin', 'https://github.com/example/shared.git']]);
    await runGit(main, ['commit', '-q', '--allow-empty', '-m', 'first']);
    const linked = join(root.path, 'shared-b');
    await runGit(main, ['worktree', 'add', '-q', '-b', 'standin-b', linked]);
    expect(await derive(linked)).toMatchObject({ key: 'remote:github.com/example/shared', name: 'shared', source: 'remote' });
    writeFileSync(join(main, '.smns'), JSON.stringify({ project: 'shared-id', name: 'Shared' }));
    expect(await derive(linked)).toEqual({ key: 'smns:shared-id', name: 'Shared', source: 'smns', smnsId: 'shared-id' });
  });

  it('origin, else the only remote, derives the key; a linked worktree reads its main checkout’s config', async () => {
    const both = await repo('both', [['upstream', 'https://gitlab.com/other/thing.git'], ['origin', 'git@github.com:Example/Both.git']]);
    expect(await derive(both)).toEqual({ key: 'remote:github.com/example/both', name: 'Both', source: 'remote', smnsId: null });
    const only = await repo('only', [['upstream', 'https://gitlab.com/Group/Sub/Only.git']]);
    expect(await derive(only)).toEqual({ key: 'remote:gitlab.com/group/sub/only', name: 'Only', source: 'remote', smnsId: null });
    await runGit(both, ['commit', '-q', '--allow-empty', '-m', 'first']);
    const linked = join(root.path, 'both-linked');
    await runGit(both, ['worktree', 'add', '-q', '-b', 'side', linked]);
    expect(await derive(linked)).toMatchObject({ key: 'remote:github.com/example/both' });
  });

  it('two remotes and no origin, a local-path remote and no remote key by the owning repository, a folder in none by itself on its machine', async () => {
    const two = await repo('two', [['a', 'https://github.com/example/a.git'], ['b', 'https://github.com/example/b.git']]);
    const local = await repo('local', [['origin', '/srv/git/local.git']]);
    const none = await repo('none');
    for (const path of [two, local, none]) {
      expect(await derive(path)).toEqual({ key: repoKey(path), name: basename(path), source: 'repository', smnsId: null });
    }
    // a subfolder is its repository's
    expect(await derive(folder('none', 'src'))).toMatchObject({ key: repoKey(none), name: 'none' });
    expect(await derive(folder('plain'))).toEqual({ key: `folder:${MACHINE}:p-1`, name: 'plain', source: 'folder', smnsId: null });
  });

  // no answer is not "no remote": the project keeps what it had, and is asked again
  it('git that gives no answer derives nothing', async () => {
    const path = await repo('no-git', [['origin', 'https://github.com/example/no-git.git']]);
    vi.stubEnv('MAWS_GIT', join(root.path, 'no-such-git'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await derive(path)).toBeNull();
    } finally {
      warn.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});

describe("the index's org projects", () => {
  let dir: ReturnType<typeof tempDir>;
  let tree: ReturnType<typeof tempDir>;
  let index: Index;
  beforeEach(() => {
    dir = tempDir();
    tree = tempDir('maws-org-index-');
    index = new Index(join(dir.path, 'index.sqlite'));
  });
  afterEach(() => {
    index.close();
    dir.dispose();
    tree.dispose();
  });

  const columns = (id: string) => {
    const db = new DatabaseSync(join(dir.path, 'index.sqlite'), { readOnly: true });
    try {
      return db.prepare('SELECT org_key, org_name, org_source, org_smns_id FROM projects WHERE id = ?').get(id);
    } finally {
      db.close();
    }
  };

  it('refreshes every project at start, persists it in the project row, and tells the change once', async () => {
    const path = join(tree.path, 'app');
    mkdirSync(path);
    await runGit(path, ['init', '-q']);
    await runGit(path, ['remote', 'add', 'origin', 'https://github.com/example/app.git']);
    const added = index.projects.add(path);
    expect(added.org).toBeUndefined(); // not derived before the refresh starts
    let changes = 0;
    index.projects.onChange(() => (changes += 1));
    await index.refreshOrgProjects({ machine: MACHINE, enrollment: () => null });
    expect(changes).toBe(1);
    expect(index.projects.list()[0].org).toEqual({ key: 'remote:github.com/example/app', name: 'app', source: 'remote', smnsId: null });
    expect(columns(added.id)).toEqual({ org_key: 'remote:github.com/example/app', org_name: 'app', org_source: 'remote', org_smns_id: null });
    await index.refreshOrgProjects({ machine: MACHINE, enrollment: () => null });
    expect(changes).toBe(1); // nothing changed, nothing told

    // the same key after enrollment: only the join id moves
    await index.refreshOrgProjects({ machine: MACHINE, enrollment: () => ENROLLED });
    expect(columns(added.id)).toMatchObject({ org_key: 'remote:github.com/example/app', org_smns_id: repoProjectId('ssfskim', 'github.com/example/app') });
    expect(changes).toBe(2);
  });

  // M6 (hosted e2e:machines): git that gives no answer while two apps start (its 2 s timeout) left a project underived
  // for the whole run. Such a derivation is asked again later in the run, a bounded number of times.
  it('asks again later in the run when git gave no answer, and stops after its last try', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const path = join(tree.path, 'slow');
      mkdirSync(path);
      const added = index.projects.add(path);
      const org: ProjectOrg = { key: `folder:${MACHINE}:${added.id}` as ProjectOrg['key'], name: 'slow', source: 'folder', smnsId: null };
      const answers: (ProjectOrg | null)[] = [null, null, org];
      const derive = vi.fn<typeof deriveOrg>(async () => answers.shift() ?? null);
      await index.refreshOrgProjects({ machine: MACHINE, enrollment: () => null, derive });
      expect(index.projects.list()[0].org).toBeUndefined();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(derive).toHaveBeenCalledTimes(3);
      // the first try keeps the short timeout, so a slow git never holds up a start; a retry waits as long as the git
      // runner does, long enough for a cold `/usr/bin/git` shim to answer once
      expect(derive.mock.calls.map((call) => call[2]), 'the git timeout of each try').toEqual([2_000, 10_000, 10_000]);
      expect(index.projects.list()[0].org).toEqual(org);

      const never = join(tree.path, 'never');
      mkdirSync(never);
      const silent = vi.fn(async () => null);
      const other = new Index(join(dir.path, 'other.sqlite'));
      try {
        other.projects.add(never);
        await other.refreshOrgProjects({ machine: MACHINE, enrollment: () => null, derive: silent });
        await vi.advanceTimersByTimeAsync(10 * 60_000);
        expect(silent.mock.calls.length, 'a bounded number of tries').toBeLessThanOrEqual(5);
        expect(other.projects.list()[0].org).toBeUndefined();
      } finally {
        other.close();
      }
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });
});
