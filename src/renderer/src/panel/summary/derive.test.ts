import { describe, expect, it } from 'vitest';
import type { GitDiffFile, GitFileStatus, GitStatus } from '@shared/ipc/schema/git';
import type { TurnActivity, TurnId } from '../../transcript';
import { changeLine, githubUrl, pathParts, sourcesOf } from './derive';

const file = (path: string, over: Partial<GitFileStatus> = {}): GitFileStatus => ({ path, oldPath: null, index: '.', worktree: 'M', untracked: false, ...over });
const status = (over: Partial<GitStatus> = {}): GitStatus => ({
  repoRoot: '/r', gitDir: '/r/.git', commonDir: '/r/.git', isWorktree: false, branch: 'main', head: 'abcdef1234567', upstream: null, remoteUrl: null,
  ahead: 0, behind: 0, dirty: false, files: [], stashCount: 0, checkedAt: '2026-09-29T10:00:00.000Z', ...over,
});
const diff = (path: string, insertions: number, deletions: number, binary = false): GitDiffFile => ({ path, oldPath: null, insertions, deletions, binary });

// A synthetic turn: only the fields the derivations read matter.
function turn(over: Partial<TurnActivity>): TurnActivity {
  return { turnId: 'turn:x' as TurnId, origin: 'human', state: 'closed', startedAt: '', endedAt: null, files: [], tools: [], subagents: [], crons: [], listings: [] /* E7 */, ...over };
}

describe('summary derivations', () => {
  describe('changeLine', () => {
    it('sums the non-binary files, counts binary rows apart, and takes K and the untracked count from the status', () => {
      const dirty = status({ dirty: true, files: [file('a.ts'), file('b.ts'), file('new.txt', { index: '?', worktree: '?', untracked: true })] });
      expect(changeLine(dirty, [diff('a.ts', 2, 1), diff('b.ts', 1, 0), diff('logo.png', 0, 0, true)])).toEqual({ kind: 'change', insertions: 3, deletions: 1, files: 3, untracked: 1, binary: 1 });
    });

    it('reads clean for a clean tree whatever the diff, and unknown while the diff has not answered', () => {
      expect(changeLine(status({ dirty: false }), null)).toEqual({ kind: 'clean' });
      expect(changeLine(status({ dirty: true, files: [file('a.ts')] }), null)).toEqual({ kind: 'unknown' });
      expect(changeLine(null, null)).toEqual({ kind: 'unknown' });
    });
  });

  describe('githubUrl', () => {
    it('converts the SSH, ssh:// and HTTPS forms, with and without .git, and appends the upstream’s branch', () => {
      for (const remote of ['git@github.com:o/r.git', 'git@github.com:o/r', 'ssh://git@github.com/o/r.git', 'ssh://git@github.com/o/r', 'https://github.com/o/r.git', 'https://github.com/o/r']) {
        expect(githubUrl(remote, null), remote).toBe('https://github.com/o/r');
        expect(githubUrl(remote, 'origin/feat/x'), remote).toBe('https://github.com/o/r/tree/feat/x');
      }
    });

    it('links the branch the upstream names, not the local one; the repository root with no upstream; each segment encoded', () => {
      // A local `work` tracking `origin/feature`: the status's upstream is what exists on GitHub.
      expect(githubUrl('git@github.com:o/r.git', 'origin/feature')).toBe('https://github.com/o/r/tree/feature');
      expect(githubUrl('git@github.com:o/r.git', 'upstream/main')).toBe('https://github.com/o/r/tree/main');
      // Not pushed: a /tree/<branch> link would be a 404.
      expect(githubUrl('git@github.com:o/r.git', null)).toBe('https://github.com/o/r');
      expect(githubUrl('git@github.com:o/r.git', 'origin/fix#12/a b')).toBe('https://github.com/o/r/tree/fix%2312/a%20b');
    });

    it('answers null for another host, another shape, or no remote', () => {
      expect(githubUrl('git@gitlab.com:o/r.git', 'main')).toBeNull();
      expect(githubUrl('https://example.com/o/r', 'main')).toBeNull();
      expect(githubUrl('https://github.com/o', 'main')).toBeNull();
      expect(githubUrl('/tmp/origin.git', 'main')).toBeNull();
      expect(githubUrl(null, 'main')).toBeNull();
    });
  });

  describe('sourcesOf', () => {
    it('says a file by its name and its folder apart, the folder within the session’s where it lies there', () => {
      expect(pathParts('/w/repo/docs/charter.md', '/w/repo')).toEqual({ name: 'charter.md', folder: 'docs' });
      expect(pathParts('/w/other/jobs/a1/report.md', '/w/repo')).toEqual({ name: 'report.md', folder: '/w/other/jobs/a1' });
      expect(pathParts('/w/repo/readme.md', '/w/repo')).toEqual({ name: 'readme.md', folder: null });
      expect(pathParts('src/util/', '/w/repo')).toEqual({ name: 'util', folder: 'src' });
      expect(pathParts('/hosts', '/w/repo')).toEqual({ name: 'hosts', folder: '/' });
    });

    it('keeps the newest use of a path, a URL or an MCP tool, and stops at the limit', () => {
      const t1 = turn({
        files: [{ path: '/p/a.ts', use: 'read', at: '2026-09-29T10:00:01.000Z', edit: null }],
        tools: [
          { name: 'WebFetch', category: 'web', at: '2026-09-29T10:00:02.000Z', url: 'https://example.com/x', mcp: null },
          { name: 'mcp__docs__search', category: 'mcp', at: '2026-09-29T10:00:03.000Z', url: null, mcp: { server: 'docs', tool: 'search' } },
        ],
      });
      const t2 = turn({
        files: [{ path: '/p/a.ts', use: 'edited', at: '2026-09-29T10:00:09.000Z', edit: null }, { path: '/p/b.ts', use: 'read', at: '2026-09-29T10:00:05.000Z', edit: null }],
        tools: [
          { name: 'WebFetch', category: 'web', at: '2026-09-29T10:00:06.000Z', url: 'https://example.com/x', mcp: null },
          { name: 'mcp__docs__search', category: 'mcp', at: '2026-09-29T10:00:04.000Z', url: null, mcp: { server: 'docs', tool: 'search' } },
        ],
      });
      expect(sourcesOf([t1, t2])).toEqual([
        { kind: 'file', path: '/p/a.ts', at: '2026-09-29T10:00:09.000Z' },
        { kind: 'web', url: 'https://example.com/x', host: 'example.com', at: '2026-09-29T10:00:06.000Z' },
        { kind: 'file', path: '/p/b.ts', at: '2026-09-29T10:00:05.000Z' },
        { kind: 'mcp', server: 'docs', tool: 'search', at: '2026-09-29T10:00:04.000Z' },
      ]);
      const many = turn({ files: Array.from({ length: 14 }, (_, i) => ({ path: `/p/${i}.ts`, use: 'read' as const, at: `2026-09-29T10:00:${String(i).padStart(2, '0')}.000Z`, edit: null })) });
      expect(sourcesOf([many])).toHaveLength(10);
      expect(sourcesOf([many])[0]).toMatchObject({ path: '/p/13.ts' });
      expect(sourcesOf([many], 3)).toHaveLength(3);
    });
  });
});
