// A build's identity (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A35 and Interfaces
// 3): what names the commit a build was made from and orders it against another. One function computes it for the
// app's build (electron.vite.config.ts's `__MAWS_SOURCE__`) and for the pack (scripts/mawsd-pack.mjs's `mawsd.sha`,
// `mawsd.committedAt`, `mawsd.order`), so the two cannot differ; `mawsd install --if-newer` and the app compare two of
// them with `compareIdentity`.
//
//   sha          the full commit hash: an 8-digit prefix names a commit only by luck
//   committedAt  HEAD's committer time, UTC ISO with milliseconds; it names a pack's release day and orders nothing
//                (two commits of master have carried the same committer second)
//   order        the number of first-parent commits up to HEAD, for a commit on the first-parent chain of
//                `origin/master`; null for any other (a branch's commit, one master reaches only through a merge's
//                second parent, a shallow clone, a checkout with no `origin/master`). Only master's line orders: a count
//                on any other ref would look comparable and mean nothing.
//
// A directory that is not the top of a git work tree (no git, or one vendored inside another repository) has no identity.
// Charter: docs/charter.md, parent pin blob 254d00aa419ca4504aa17c4582d583837fca6990 at master 5fc131cb7.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

const MASTER = 'refs/remotes/origin/master';

const git = (root, args) => {
  const ran = spawnSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return ran.status === 0 ? ran.stdout.trim() : null;
};

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

/** @returns {{ sha: string; committedAt: string; order: number | null } | null} */
export function buildIdentity(root) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (top === null || real(top) !== real(root)) return null;
  const sha = git(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const seconds = git(root, ['show', '-s', '--format=%ct', 'HEAD']);
  if (sha === null || seconds === null) return null;
  return { sha, committedAt: new Date(Number(seconds) * 1000).toISOString(), order: orderOf(root, sha) };
}

// HEAD's place on master's first-parent chain: its own first-parent count is its position from the root, and the commit
// master's chain holds at that position must be HEAD itself (on one first-parent chain a position names one commit).
function orderOf(root, sha) {
  if (git(root, ['rev-parse', '--is-shallow-repository']) !== 'false') return null;
  const tip = git(root, ['rev-parse', '--verify', '--quiet', `${MASTER}^{commit}`]);
  if (tip === null) return null;
  const count = Number(git(root, ['rev-list', '--first-parent', '--count', sha]));
  const length = Number(git(root, ['rev-list', '--first-parent', '--count', tip]));
  if (!Number.isSafeInteger(count) || !Number.isSafeInteger(length) || count < 1 || count > length) return null;
  const there = git(root, ['rev-list', '--first-parent', `--skip=${length - count}`, '--max-count=1', tip]);
  return there === sha ? count : null;
}

/**
 * How `a` stands to `b`: the same full commit is `same`, whatever either's order; two orders that differ are `older` (a
 * is older than b) or `newer`; anything else, two commits with one count and a missing identity among them, is
 * `incomparable`, which is never taken for older.
 * @returns {'same' | 'older' | 'newer' | 'incomparable'}
 */
export function compareIdentity(a, b) {
  if (a == null || b == null) return 'incomparable';
  if (a.sha === b.sha) return 'same';
  if (a.order === null || b.order === null || a.order === b.order) return 'incomparable';
  return a.order < b.order ? 'older' : 'newer';
}
