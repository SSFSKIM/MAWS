// node --test scripts/build-identity.test.mjs (needs git). scripts/build-identity.mjs (board ticket 934,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A35 and Interfaces 3): a build's identity over scratch
// repositories, and the comparison of two identities.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { buildIdentity, compareIdentity } from './build-identity.mjs';

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-identity-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// One committer second for every commit, unless a case gives its own: committer times tie, and nothing may order by them.
const SECOND = '2026-12-01T14:14:09+09:00';
const git = (repo, args, date = SECOND) =>
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=master', ...args], {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_CEILING_DIRECTORIES: dir },
  }).trim();
const commit = (repo, message, file = 'file') => {
  writeFileSync(join(repo, file), `${message}\n`);
  git(repo, ['add', file]);
  git(repo, ['commit', '-q', '-m', message]);
  return git(repo, ['rev-parse', 'HEAD']);
};

// master with three commits, origin/master naming its head as a fetch would
function masterRepo() {
  const repo = join(dir, 'repo');
  mkdirSync(repo);
  git(repo, ['init', '-q']);
  const shas = ['one', 'two', 'three'].map((message) => commit(repo, message));
  git(repo, ['update-ref', 'refs/remotes/origin/master', shas[2]]);
  return { repo, shas };
}

describe('buildIdentity', () => {
  test('a commit on master’s first-parent chain has its full hash, its committer time in UTC, and its count as its order', () => {
    const { repo, shas } = masterRepo();
    assert.deepEqual(buildIdentity(repo), { sha: shas[2], committedAt: '2026-12-01T05:14:09.000Z', order: 3 });
    git(repo, ['checkout', '-q', '--detach', shas[1]]);
    assert.deepEqual(buildIdentity(repo), { sha: shas[1], committedAt: '2026-12-01T05:14:09.000Z', order: 2 });
  });

  test('two commits of master made in the same committer second get different counts, and compare older and newer both ways', () => {
    const { repo, shas } = masterRepo();
    git(repo, ['checkout', '-q', '--detach', shas[0]]);
    const first = buildIdentity(repo);
    git(repo, ['checkout', '-q', '--detach', shas[1]]);
    const second = buildIdentity(repo);
    assert.equal(first.committedAt, second.committedAt);
    assert.notEqual(first.order, second.order);
    assert.equal(compareIdentity(first, second), 'older');
    assert.equal(compareIdentity(second, first), 'newer');
  });

  test('a commit on a branch off master has no order', () => {
    const { repo } = masterRepo();
    git(repo, ['checkout', '-q', '-b', 'packs/x', 'HEAD~1']);
    const off = commit(repo, 'off');
    assert.deepEqual(buildIdentity(repo), { sha: off, committedAt: '2026-12-01T05:14:09.000Z', order: null });
  });

  test('a commit master reaches only through a merge’s second parent has no order, though master contains it', () => {
    const { repo, shas } = masterRepo();
    git(repo, ['checkout', '-q', '-b', 'side', shas[1]]);
    const side = commit(repo, 'side', 'side-file');
    git(repo, ['checkout', '-q', 'master']);
    git(repo, ['merge', '-q', '--no-ff', '-m', 'merge side', 'side']);
    git(repo, ['update-ref', 'refs/remotes/origin/master', 'HEAD']);
    assert.equal(buildIdentity(repo).order, 4); // the merge itself is master's fourth
    git(repo, ['checkout', '-q', '--detach', side]);
    assert.equal(buildIdentity(repo).order, null);
  });

  test('with no origin/master, nothing has an order', () => {
    const { repo } = masterRepo();
    git(repo, ['update-ref', '-d', 'refs/remotes/origin/master']);
    assert.equal(buildIdentity(repo).order, null);
  });

  test('a shallow clone has no order: its counts are cut short', () => {
    const { repo, shas } = masterRepo();
    const shallow = join(dir, 'shallow');
    git(dir, ['clone', '-q', '--depth', '1', `file://${repo}`, shallow]);
    assert.deepEqual(buildIdentity(shallow), { sha: shas[2], committedAt: '2026-12-01T05:14:09.000Z', order: null });
  });

  test('a tree with no git is null', () => {
    const plain = join(dir, 'plain');
    mkdirSync(plain);
    assert.equal(buildIdentity(plain), null);
  });

  test('a directory inside another repository is not that repository’s build', () => {
    const { repo } = masterRepo();
    const inner = join(repo, 'vendored');
    mkdirSync(inner);
    assert.equal(buildIdentity(inner), null);
  });
});

describe('compareIdentity', () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  test('the same full commit is same, whatever the orders', () => {
    assert.equal(compareIdentity({ sha: a, order: null }, { sha: a, order: null }), 'same');
    assert.equal(compareIdentity({ sha: a, order: 7 }, { sha: a, order: null }), 'same');
    assert.equal(compareIdentity({ sha: a, order: null }, { sha: a, order: 7 }), 'same');
  });
  test('two orders: the lower count is older', () => {
    assert.equal(compareIdentity({ sha: a, order: 1 }, { sha: b, order: 2 }), 'older');
    assert.equal(compareIdentity({ sha: b, order: 2 }, { sha: a, order: 1 }), 'newer');
  });
  test('two different commits with the same count cannot be on one chain, and are incomparable', () => {
    assert.equal(compareIdentity({ sha: a, order: 5 }, { sha: b, order: 5 }), 'incomparable');
  });
  test('an order against none, none against none, and a missing identity are incomparable', () => {
    assert.equal(compareIdentity({ sha: a, order: 5 }, { sha: b, order: null }), 'incomparable');
    assert.equal(compareIdentity({ sha: a, order: null }, { sha: b, order: 5 }), 'incomparable');
    assert.equal(compareIdentity({ sha: a, order: null }, { sha: b, order: null }), 'incomparable');
    assert.equal(compareIdentity(null, { sha: b, order: 5 }), 'incomparable');
    assert.equal(compareIdentity({ sha: a, order: 5 }, null), 'incomparable');
  });
});
