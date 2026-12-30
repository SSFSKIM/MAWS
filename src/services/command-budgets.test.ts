// The spine's commands that run past a host request's default deadline keep a budget of their own (./command-budgets.ts):
// one left out would have main answer `timeout` for a commit mawsd then finishes, inviting a retry.
import { expect, it } from 'vitest';
import { REQUEST_TIMEOUT_MS } from '@shared/host/host-supervisor';
import { REGISTRY } from '@shared/ipc/registry';
import type { CommandName } from '@shared/ipc/schema';
import { COMMAND_BUDGETS_MS } from './command-budgets';
import { GIT_TIMEOUT_MS } from './git/runner';
import { REMOVAL_GIT_MS, REMOVAL_HASH_MS, REMOVAL_RECHECK_MS } from './sessions/remove-worktree';

it('allows a full worktree scan and the sequential Git reads before a separate removal wait', () => {
  const preview = COMMAND_BUDGETS_MS['session.worktree.preview'] ?? 0;
  const remove = COMMAND_BUDGETS_MS['session.worktree.remove'] ?? 0;
  expect(preview).toBeGreaterThan(REMOVAL_HASH_MS + REMOVAL_RECHECK_MS + 10 * GIT_TIMEOUT_MS);
  expect(remove).toBeGreaterThanOrEqual(preview + REMOVAL_GIT_MS);
});

it('names every git.* and scm.* command that runs git or gh, each past the default deadline', () => {
  const moved = Object.keys(REGISTRY.commands).filter((name) => /^(folder\.)?(git|scm)\./.test(name) && !name.startsWith('git.worktree.') && !name.endsWith('git.unwatch') /* no git call */);
  expect(moved.length).toBeGreaterThan(0);
  for (const name of moved) expect(COMMAND_BUDGETS_MS[name as CommandName] ?? 0, name).toBeGreaterThan(REQUEST_TIMEOUT_MS);
});
