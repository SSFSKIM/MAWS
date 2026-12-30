// The spine's commands that run past a host request's default deadline keep a budget of their own (./command-budgets.ts):
// one left out would have main answer `timeout` for a commit mawsd then finishes, inviting a retry.
import { expect, it } from 'vitest';
import { REQUEST_TIMEOUT_MS } from '@shared/host/host-supervisor';
import { REGISTRY } from '@shared/ipc/registry';
import type { CommandName } from '@shared/ipc/schema';
import { COMMAND_BUDGETS_MS } from './command-budgets';

it('names every git.* and scm.* command that runs git or gh, each past the default deadline', () => {
  const moved = Object.keys(REGISTRY.commands).filter((name) => /^(folder\.)?(git|scm)\./.test(name) && !name.startsWith('git.worktree.') && !name.endsWith('git.unwatch') /* no git call */);
  expect(moved.length).toBeGreaterThan(0);
  for (const name of moved) expect(COMMAND_BUDGETS_MS[name as CommandName] ?? 0, name).toBeGreaterThan(REQUEST_TIMEOUT_MS);
});
