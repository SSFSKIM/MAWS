// X2 `git.*` (C4 execution document, Interfaces "X2 additions" and "Git service"; charter §4.5): main's read-only git
// service. Status, branches, diff and log for any directory inside a repository or linked worktree, and a ref-counted
// repository watcher that emits `git.changed` with the fresh status. Owner `machine` from P5 O3-E (below). Nothing here
// stages, commits, stashes, checks out, fetches or touches a worktree's existence (C10 and P1 own mutation).
import * as z from 'zod';
// C10 start
import { BranchChoiceSchema } from '../../sessions/intent';
import { BranchStatusSchema, CleanupRefusalSchema, WorktreeInfoSchema, WorktreeStatusSchema } from '../../sessions/worktree';
// C10 end
import type { CommandSpec } from './common';

// One entry of `git status --porcelain=v2`: `index` and `worktree` are the X and Y characters of the record's XY field
// (`.` for unchanged); an untracked file is `?` in both.
export const GitFileStatusSchema = z.strictObject({
  path: z.string(), // relative to repoRoot
  oldPath: z.string().nullable(), // the rename or copy source of a `2` record
  index: z.string(),
  worktree: z.string(),
  untracked: z.boolean(),
  // UX wave U6b-3a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md, Interfaces §A, R2): the entry is a
  // submodule in the work tree (porcelain v2's `sub` begins with S and the work tree's mode is a gitlink's); sent only when true
  submodule: z.literal(true).optional(),
  // UX wave U6b-3a, the ruling on its branch panel's findings (sweep 1, scalpel 3): what the work tree holds at the path
  // when it is no file or folder, from porcelain v2's work-tree mode: a symbolic link (120000), or nothing (000000); sent
  // only then, and never on an untracked entry, whose record carries no mode
  worktreeKind: z.enum(['link', 'none']).optional(),
});
export type GitFileStatus = z.infer<typeof GitFileStatusSchema>;

export const GitStatusSchema = z.strictObject({
  repoRoot: z.string(), // the worktree's top level (a linked worktree's own root, not the main repository's)
  gitDir: z.string(),
  commonDir: z.string(),
  isWorktree: z.boolean(), // a linked worktree: gitDir !== commonDir
  branch: z.string().nullable(), // null when HEAD is detached
  head: z.string(), // the commit HEAD names; '' in a repository with no commit yet
  upstream: z.string().nullable(),
  remoteUrl: z.string().nullable(), // the upstream remote's URL (`git remote get-url`), else `origin`'s (or the sole remote's) when no upstream is set; null for a local upstream or without a URL (C8's ask)
  ahead: z.number().int(),
  behind: z.number().int(),
  dirty: z.boolean(),
  files: z.array(GitFileStatusSchema),
  stashCount: z.number().int(),
  checkedAt: z.string(), // ISO time the status was read
});
export type GitStatus = z.infer<typeof GitStatusSchema>;

export const GitBranchesSchema = z.strictObject({
  current: z.string().nullable(),
  branches: z.array(z.strictObject({ name: z.string(), upstream: z.string().nullable(), isCurrent: z.boolean() })),
});
export type GitBranches = z.infer<typeof GitBranchesSchema>;

export const GitDiffScopeSchema = z.enum(['worktree', 'staged', 'all', 'untracked']); // E6: untracked needs `path` (an untracked file the status lists), refuses `base`
export type GitDiffScope = z.infer<typeof GitDiffScopeSchema>;
export const GitDiffInputSchema = z.strictObject({
  directory: z.string(),
  scope: GitDiffScopeSchema,
  base: z.string().optional(),
  path: z.string().optional(),
  context: z.number().int().min(0).max(20).optional(),
});
export type GitDiffInput = z.infer<typeof GitDiffInputSchema>;
export const GitDiffFileSchema = z.strictObject({
  path: z.string(),
  oldPath: z.string().nullable(),
  insertions: z.number().int(),
  deletions: z.number().int(),
  binary: z.boolean(),
});
export type GitDiffFile = z.infer<typeof GitDiffFileSchema>;
export const GitDiffSchema = z.strictObject({ patch: z.string(), files: z.array(GitDiffFileSchema) });
export type GitDiff = z.infer<typeof GitDiffSchema>;

export const GitLogInputSchema = z.strictObject({ directory: z.string(), limit: z.number().int().min(1).max(500), path: z.string().optional() });
export type GitLogInput = z.infer<typeof GitLogInputSchema>;
export const GitCommitSchema = z.strictObject({
  sha: z.string(),
  shortSha: z.string(),
  author: z.string(),
  authoredAt: z.string(),
  subject: z.string(),
  parents: z.array(z.string()),
});
export type GitCommit = z.infer<typeof GitCommitSchema>;
export const GitLogSchema = z.strictObject({ commits: z.array(GitCommitSchema) });
export type GitLog = z.infer<typeof GitLogSchema>;

export const GitChangeReasonSchema = z.enum(['worktree', 'index', 'head', 'refs', 'initial']);
export type GitChangeReason = z.infer<typeof GitChangeReasonSchema>;
export const GitChangedSchema = z.strictObject({ repoRoot: z.string(), status: GitStatusSchema, reason: GitChangeReasonSchema });
export type GitChanged = z.infer<typeof GitChangedSchema>;

const DirectorySchema = z.strictObject({ directory: z.string() });

// perf-under-load M19 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §7a, DL-53): whether
// the holder is shown. A shown root is re-read on a timer; one only listed is not. Absent: shown, today's behaviour. The
// unwatch names it too, so the hold given back is one of its kind. Sent only to a peer of GIT_WATCH_SHOWN_MINOR or later.
export const GIT_WATCH_SHOWN_MINOR = 75;
const WatchSchema = z.strictObject({ directory: z.string(), shown: z.boolean().optional() });
export type GitWatchInput = z.infer<typeof WatchSchema>;

// UX wave U5b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, Interfaces §C): the three reads.
// `git.branchCommits` answers the default-branch base and the branch's commits since its merge base, `git.commitDiff`
// one commit against its first parent, `git.changesSince` the working tree against a commit with the new files' added
// lines counted. All three only read; a machine that serves them lists `GIT_READS_CAPABILITY`.
export const GIT_READS_CAPABILITY = 'rl2.git-reads';
export const UNTRACKED_COUNT_FILES = 200; // P5 sets it; the starting value
export const UNTRACKED_COUNT_BYTES = 1024 * 1024; // the per-file cap Review draws by
// A whole object id, SHA-1 or SHA-256: never an abbreviation, a ref name or anything git could read as an option
const FullHashSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

export const GitBranchCommitsInputSchema = z.strictObject({ directory: z.string(), limit: z.number().int().min(1).max(200) });
export type GitBranchCommitsInput = z.infer<typeof GitBranchCommitsInputSchema>;
export const GitBranchCommitSchema = z.strictObject({ ...GitCommitSchema.shape, pushed: z.boolean().nullable() });
export type GitBranchCommit = z.infer<typeof GitBranchCommitSchema>;
export const GitBranchCommitsSchema = z.strictObject({
  base: z.strictObject({ ref: z.string(), mergeBase: z.string() }).nullable(), // the default-branch rule; null when none is found
  upstream: z.string().nullable(), // as git.status names it
  commits: z.array(GitBranchCommitSchema), // <mergeBase>..HEAD, newest first, at most `limit`; with no base, the newest of HEAD
  counts: z.strictObject({ all: z.number().int().nonnegative(), notPushed: z.number().int().nonnegative().nullable(), pushed: z.number().int().nonnegative().nullable() }).nullable(), // of the whole range, whatever `limit` cut; a count is never below 0 (Decision Log 52)
  behind: z.number().int().nonnegative().nullable(), // commits the base ref holds that HEAD does not
});
export type GitBranchCommits = z.infer<typeof GitBranchCommitsSchema>;

export const GitCommitDiffInputSchema = z.strictObject({
  directory: z.string(),
  commit: FullHashSchema,
  path: z.string().optional(),
  context: z.number().int().min(0).max(20).optional(),
  patch: z.boolean().optional(), // false: the commit and onHead alone, no diff read
});
export type GitCommitDiffInput = z.infer<typeof GitCommitDiffInputSchema>;
export const GitCommitDiffSchema = z.strictObject({ commit: GitCommitSchema, onHead: z.boolean(), patch: z.string(), files: z.array(GitDiffFileSchema) });
export type GitCommitDiff = z.infer<typeof GitCommitDiffSchema>;

export const GitChangesSinceInputSchema = z.strictObject({
  directory: z.string(),
  against: z.union([z.literal('HEAD'), FullHashSchema]),
  path: z.string().optional(),
  context: z.number().int().min(0).max(20).optional(),
});
export type GitChangesSinceInput = z.infer<typeof GitChangesSinceInputSchema>;
export const GitUntrackedCountSchema = z.strictObject({ path: z.string(), insertions: z.number().int().nullable(), binary: z.boolean() });
export type GitUntrackedCount = z.infer<typeof GitUntrackedCountSchema>;
export const GitChangesSinceSchema = z.strictObject({ patch: z.string(), files: z.array(GitDiffFileSchema), untracked: z.array(GitUntrackedCountSchema) });
export type GitChangesSince = z.infer<typeof GitChangesSinceSchema>;

// C7 start: the composer's `@` file source (C7 execution document, Interfaces "X2 additions"): the files under
// `directory` (`git ls-files --cached --others --exclude-standard`, or a bounded walk outside a repository), fuzzy-
// filtered by `query` and ranked, relative to `directory`; refused for a directory no session or project names.
export const LsFilesInputSchema = z.strictObject({ directory: z.string(), query: z.string().max(256), limit: z.number().int().positive().max(200) });
export type LsFilesInput = z.infer<typeof LsFilesInputSchema>;
export const LsFilesSchema = z.strictObject({ paths: z.array(z.string()), truncated: z.boolean(), source: z.enum(['git', 'walk']) });
export type LsFiles = z.infer<typeof LsFilesSchema>;
const c7Commands = {
  'git.lsFiles': { input: LsFilesInputSchema, output: LsFilesSchema, owner: 'machine' },
} as const satisfies Record<`git.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// C7 end
// C10 start: the worktree service (C10 execution document, Interfaces "Worktrees"; charter §4.5). Every git mutation MAWS
// makes is one of these, in C10's own module (src/main/git/worktrees.ts), beside C4's read-only service. Owner main. The
// cleanup ladder's four operations are separate: archive is `session.archive` per id, then `remove` (the checkout, with
// the identity the dialog captured as `expect`) and `deleteBranch` (with its head as `expect`), each answering a
// refusal rather than acting when the fresh read disagrees.
const RepoRootSchema = z.strictObject({ repoRoot: z.string() });
// `toplevel` (2026-11-06): git's own top level at the path asked (`rev-parse --show-toplevel`, a `core.worktree`'s work tree
// included), which the endpoint's home-root rule reads with no work-tree scan; absent from an older build's answer
export const GitWorktreeListSchema = z.strictObject({ repoRoot: z.string(), commonDir: z.string(), worktrees: z.array(WorktreeInfoSchema), toplevel: z.string().optional() });
export type GitWorktreeList = z.infer<typeof GitWorktreeListSchema>;
export const GitWorktreeAddInputSchema = z.strictObject({ repoRoot: z.string(), name: z.string(), branch: BranchChoiceSchema });
export type GitWorktreeAddInput = z.infer<typeof GitWorktreeAddInputSchema>;
export const GitWorktreeRemoveInputSchema = z.strictObject({
  repoRoot: z.string(),
  path: z.string(),
  expect: z.strictObject({ branch: z.string().nullable(), head: z.string() }),
  discard: z.boolean(), // `worktree remove --force`: the dialog's acknowledged discard of uncommitted changes
});
export type GitWorktreeRemoveInput = z.infer<typeof GitWorktreeRemoveInputSchema>;
export const GitWorktreeRemovedSchema = z.union([z.strictObject({ removed: z.literal(true), prunedOnly: z.boolean() }), CleanupRefusalSchema]);
export type GitWorktreeRemoved = z.infer<typeof GitWorktreeRemovedSchema>;
export const GitWorktreeDeleteBranchInputSchema = z.strictObject({
  repoRoot: z.string(),
  branch: z.string(),
  expect: z.strictObject({ head: z.string() }),
  acknowledgeUnmerged: z.boolean(),
});
export type GitWorktreeDeleteBranchInput = z.infer<typeof GitWorktreeDeleteBranchInputSchema>;
export const GitBranchDeletedSchema = z.union([z.strictObject({ deleted: z.literal(true), wasMerged: z.boolean() }), CleanupRefusalSchema]);
export type GitBranchDeleted = z.infer<typeof GitBranchDeletedSchema>;

const c10Commands = {
  'git.worktree.list': { input: RepoRootSchema, output: GitWorktreeListSchema, owner: 'machine' },
  'git.worktree.status': { input: z.strictObject({ repoRoot: z.string(), path: z.string() }), output: WorktreeStatusSchema.nullable(), owner: 'machine' }, // null: not listed
  'git.worktree.branch': { input: z.strictObject({ repoRoot: z.string(), branch: z.string() }), output: BranchStatusSchema.nullable(), owner: 'machine' }, // null: no such local branch
  'git.worktree.add': { input: GitWorktreeAddInputSchema, output: WorktreeInfoSchema, owner: 'machine' },
  'git.worktree.remove': { input: GitWorktreeRemoveInputSchema, output: GitWorktreeRemovedSchema, owner: 'machine' },
  'git.worktree.deleteBranch': { input: GitWorktreeDeleteBranchInputSchema, output: GitBranchDeletedSchema, owner: 'machine' },
} as const satisfies Record<`git.worktree.${string}`, CommandSpec<z.ZodType, z.ZodType>>;
// C10 end

// P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §C): the read service's commands and
// C7's `git.lsFiles` are `machine`-owned, as the worktree service's are since O3-D: `mawsd` serves them with the spine on
// the daemon shape.
export const commands = {
  'git.status': { input: DirectorySchema, output: GitStatusSchema, owner: 'machine' },
  'git.branches': { input: DirectorySchema, output: GitBranchesSchema, owner: 'machine' },
  'git.diff': { input: GitDiffInputSchema, output: GitDiffSchema, owner: 'machine' },
  'git.log': { input: GitLogInputSchema, output: GitLogSchema, owner: 'machine' },
  // UX wave U5b-2 (Interfaces §C): the branch read, the commit read and the working-tree read
  'git.branchCommits': { input: GitBranchCommitsInputSchema, output: GitBranchCommitsSchema, owner: 'machine' },
  'git.commitDiff': { input: GitCommitDiffInputSchema, output: GitCommitDiffSchema, owner: 'machine' },
  'git.changesSince': { input: GitChangesSinceInputSchema, output: GitChangesSinceSchema, owner: 'machine' },
  'git.watch': { input: WatchSchema, output: GitStatusSchema, owner: 'machine' }, // idempotent; ref-counted per repoRoot
  'git.unwatch': { input: WatchSchema, output: z.void(), owner: 'machine' },
  ...c7Commands, // C7
  ...c10Commands, // C10
} as const satisfies Record<`git.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  'git.changed': GitChangedSchema,
} as const satisfies Record<`git.${string}`, z.ZodType>;
