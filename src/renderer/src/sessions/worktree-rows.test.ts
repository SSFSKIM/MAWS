import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SetupIntent } from '@shared/sessions/intent';
import type { WorktreeInfo, WorktreeStatus } from '@shared/sessions/worktree';
import { claimOf, CLAIM_WORDS, worktreeRows, type Claim } from './worktree-rows';

const ROOT = '/private/tmp/maws-c12-repo';
const at = (name: string) => `${ROOT}/.claude/worktrees/${name}`;
const id = (s: string) => s as AppSessionId;

function info(path: string, over: Partial<WorktreeInfo> = {}): WorktreeInfo {
  return { repoRoot: ROOT, path, branch: `worktree-${path.split('/').at(-1)}`, head: 'a'.repeat(40), isMain: false, locked: false, prunable: false, managed: true, ...over };
}
const EMPTY = { self: 0, foreign: 0, unbound: 0, idle: 0, archived: 0, idleAppSessionIds: [], liveAppSessionIds: [] };
function status(i: WorktreeInfo, over: Partial<Omit<WorktreeStatus, keyof WorktreeInfo>> = {}): WorktreeStatus {
  return { ...i, dirty: { tracked: 0, untracked: 0 }, occupancy: EMPTY, state: 'clean', ...over };
}
function intent(appSessionId: string, over: Partial<SetupIntent> = {}): SetupIntent {
  return {
    appSessionId: id(appSessionId), projectId: null, createdAt: 't', updatedAt: 't', kind: 'create', source: null,
    location: { kind: 'directory', path: ROOT }, additionalDirectories: [], model: null, effort: null, permissionMode: null,
    gateway: 'gateway', trust: 'unanswered', trustKey: null, message: null, draft: null,
    progress: { engineSessionId: null, worktree: null, trustRecorded: false, bootstrap: null, launch: null, send: null, lastFailure: null },
    ...over,
  };
}
const progressAt = (path: string): SetupIntent['progress'] => ({ ...intent('x').progress, worktree: { path, branch: 'worktree-b', head: 'b'.repeat(40), createdHere: true } });
const rows = (list: WorktreeInfo[], statuses: WorktreeStatus[], claims: Claim[] = []) =>
  worktreeRows(list, new Map(statuses.map((s) => [s.path, s])), claims);

describe('Worktrees… rows', () => {
  const bound = info(at('bound'));

  describe('claimed checkouts are busy with the reason and cannot be removed, whatever their status says', () => {
    it('an in-flight setup’s progress.worktree', () => {
      const claims = [{ intent: intent('a', { location: { kind: 'newWorktree', repoRoot: ROOT, name: 'bound', branch: { kind: 'new', name: 'worktree-bound', base: 'HEAD' } }, progress: progressAt(at('bound')) }), starting: true }];
      expect(rows([bound], [status(bound)], claims)[0]).toMatchObject({ state: 'busy', stateLabel: 'busy', claim: CLAIM_WORDS.settingUp, removable: false });
    });

    it('a retained intent keeping a failed attempt’s checkout', () => {
      const claims = [{ intent: intent('c', { progress: progressAt(at('bound')) }), starting: false }];
      expect(rows([bound], [status(bound)], claims)[0]).toMatchObject({ state: 'busy', claim: CLAIM_WORDS.kept, removable: false });
    });
  });

  it('compares paths as git spells them, normalised (NFC, no trailing separator), in a repository under /private/tmp', () => {
    const nfd = `${ROOT}/.claude/worktrees/café`;
    const claims: Claim[] = [
      { intent: intent('a', { location: { kind: 'existingWorktree', repoRoot: ROOT, path: `${at('bound')}/` } }), starting: false },
      { intent: intent('b', { location: { kind: 'existingWorktree', repoRoot: ROOT, path: nfd } }), starting: false },
    ];
    expect(claimOf(at('bound'), claims)).toBe(CLAIM_WORDS.unstartedTab);
    expect(claimOf(`${ROOT}/.claude/worktrees/café`, claims)).toBe(CLAIM_WORDS.unstartedTab);
    expect(claimOf(at('dirty'), claims)).toBeNull();
    expect(claimOf(ROOT, claims)).toBeNull(); // the main checkout is not claimed by a location in a worktree below it
  });
});
