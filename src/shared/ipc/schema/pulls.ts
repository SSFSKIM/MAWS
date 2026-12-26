// X2 `pulls.*` (docs/doperpowers/specs/2026-12-22-pull-requests-design.md): GitHub's pull requests read and acted on
// through this Mac's `gh`, owned by main. Every command is a typed operation on a repository and a number: the page
// passes no query, no path and no flag, and what a person writes crosses as text alone. All of them, reading included,
// are answered only for a live page of the app's own window (src/main/files/open-file.ts, `APP_PAGE_ONLY`).
//
// What GitHub said is never guessed at: `verdict.state` is its own answer for the commit it names, and an answer of which
// a part could not be read says so in `missing` and is never `ready`.
import * as z from 'zod';
import { AppSessionIdSchema, ProjectIdSchema } from '../../graph/ids';
import { PullNumberSchema, PullRefSchema, RepositoryNameSchema } from '../../graph/pull-request';
import type { CommandSpec } from './common';

const main = <I extends z.ZodType, O extends z.ZodType>(input: I, output: O) => ({ input, output, owner: 'main' as const });

export const OidSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
// GraphQL's opaque id of a remark or a thread, read from GitHub and handed back as a variable
const NodeIdSchema = z.string().regex(/^[A-Za-z0-9_=+/-]{1,200}$/);
const LoginSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}(?:\[bot\])?$/);
const BranchSchema = z.string().min(1).max(255).regex(/^[^\p{Cc}\s]+$/u);
const TextSchema = z.string().max(65_536); // GitHub's own bound on a body

// Why a read gave no fresh answer. `detail` is gh's or GitHub's own sentence; `until`, when an allowance returns.
export const PullTroubleSchema = z.strictObject({
  kind: z.enum(['shell_unread', 'gh_missing', 'signed_out', 'no_access', 'offline', 'allowance', 'failed']),
  detail: z.string(),
  until: z.string().nullable(),
});
export type PullTrouble = z.infer<typeof PullTroubleSchema>;

// Every read's answer: the last value GitHub gave, when it gave it, and what stood in the way of a newer one.
const readOf = <T extends z.ZodType>(value: T) => z.strictObject({ value: value.nullable(), readAt: z.string().nullable(), trouble: PullTroubleSchema.nullable() });

export const PullStateSchema = z.enum(['open', 'draft', 'merged', 'closed']);
export type PullState = z.infer<typeof PullStateSchema>;
export const MergeMethodSchema = z.enum(['merge', 'squash', 'rebase']);
export type MergeMethod = z.infer<typeof MergeMethodSchema>;

// `ready`: GitHub would merge this commit now. Everything else is not offered a merge. `computing`: GitHub is still
// working it out. `forbidden`: the login cannot merge in this repository. `partial`: part of the answer was not read.
// `waiting`: merged when its checks pass, or in the queue.
export const PullVerdictSchema = z.strictObject({
  state: z.enum(['ready', 'computing', 'conflict', 'behind', 'blocked', 'draft', 'forbidden', 'partial', 'merged', 'closed']),
  failing: z.array(z.string()), // the required checks that failed
  running: z.array(z.string()), // the required checks still out
  optional: z.array(z.string()), // failing, and not required: they do not block
  review: z.enum(['required', 'changes']).nullable(), // what a review still asks
});
export type PullVerdict = z.infer<typeof PullVerdictSchema>;

const HeadSchema = z.strictObject({ oid: OidSchema, ref: z.string(), repository: RepositoryNameSchema.nullable(), fork: z.boolean() });
const WaitingSchema = z.strictObject({ kind: z.enum(['armed', 'queued']), method: MergeMethodSchema.nullable(), at: z.string().nullable(), position: z.number().int().nullable(), later: z.number().int().nonnegative().nullable() /* an armed one's: the commits made since */ });

export const PullRowSchema = z.strictObject({
  repository: RepositoryNameSchema,
  number: PullNumberSchema,
  title: z.string(),
  state: PullStateSchema,
  author: z.string().nullable(),
  updatedAt: z.string(),
  head: HeadSchema,
  base: z.string(),
  verdict: PullVerdictSchema,
  checks: z.enum(['failed', 'running', 'passed']).nullable(), // GitHub's one word for them all; null: none
  unsettled: z.number().int().nonnegative(),
  waiting: WaitingSchema.nullable(),
  method: MergeMethodSchema.nullable(), // the one GitHub would offer first here; null: none is allowed
  queue: z.boolean(), // the base branch merges through a queue
});
export type PullRow = z.infer<typeof PullRowSchema>;

const ProjectRepositoriesSchema = z.strictObject({ projectId: ProjectIdSchema, repositories: z.array(RepositoryNameSchema) });
export const PullListSchema = z.strictObject({
  rows: z.array(PullRowSchema),
  repositories: z.array(RepositoryNameSchema), // those asked
  refused: z.array(z.strictObject({ repository: RepositoryNameSchema, detail: z.string() })),
  more: z.array(RepositoryNameSchema), // with pull requests past the bound, not read
  // a local project's repositories on GitHub, its own and what it was forked from: a session's branch is matched on them
  projects: z.array(ProjectRepositoriesSchema),
});
export type PullList = z.infer<typeof PullListSchema>;

export const PullStandSchema = PullRefSchema.extend({ state: PullStateSchema }).strict();
export type PullStand = z.infer<typeof PullStandSchema>;

export const PullCheckSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  group: z.string().nullable(), // the workflow
  state: z.enum(['failed', 'running', 'passed', 'skipped']),
  required: z.boolean(),
  summary: z.string().nullable(),
  url: z.string().nullable(),
  job: z.number().int().positive().nullable(), // the Actions job whose log can be read
});
export type PullCheck = z.infer<typeof PullCheckSchema>;

const RemarkSchema = z.strictObject({ id: z.string(), author: z.string().nullable(), at: z.string(), body: z.string(), url: z.string().nullable() });
export type PullRemark = z.infer<typeof RemarkSchema>;
export const PullTalkSchema = z.discriminatedUnion('kind', [
  RemarkSchema.extend({ kind: z.literal('comment') }).strict(),
  RemarkSchema.extend({ kind: z.literal('review'), verdict: z.enum(['approved', 'changes', 'commented', 'dismissed']), commit: OidSchema.nullable() }).strict(),
  z.strictObject({
    kind: z.literal('thread'), id: z.string(), at: z.string(), path: z.string(), line: z.number().int().nullable(),
    settled: z.boolean(), outdated: z.boolean(), canSettle: z.boolean(), canReply: z.boolean(), remarks: z.array(RemarkSchema), more: z.number().int().nonnegative(),
  }),
]);
export type PullTalk = z.infer<typeof PullTalkSchema>;

export const PullViewSchema = z.strictObject({
  repository: RepositoryNameSchema,
  number: PullNumberSchema,
  title: z.string(),
  body: z.string(),
  state: PullStateSchema,
  author: z.string().nullable(),
  mine: z.boolean(), // the login opened it: GitHub refuses its approval
  createdAt: z.string(),
  updatedAt: z.string(),
  merged: z.strictObject({ at: z.string(), by: z.string().nullable() }).nullable(),
  head: HeadSchema,
  commits: z.array(OidSchema), // the newest hundred, oldest first
  base: z.string(),
  baseOid: OidSchema.nullable(), // where that branch stood
  verdict: PullVerdictSchema,
  conflicts: z.enum(['none', 'some', 'computing']),
  checks: z.array(PullCheckSchema),
  talk: z.array(PullTalkSchema), // in order
  unsettled: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  labels: z.array(z.strictObject({ name: z.string(), color: z.string().regex(/^[0-9a-fA-F]{6}$/) })),
  reviewers: z.array(z.strictObject({ name: z.string(), kind: z.enum(['person', 'team', 'bot']) })),
  methods: z.array(MergeMethodSchema), // those the repository and its branch allow, GitHub's first choice first
  settleFirst: z.boolean(), // the branch asks that every remark on a line be settled before a merge
  canArm: z.boolean(), // "merge when checks pass" is allowed here
  queue: z.boolean(), // the base branch merges through a queue
  waiting: WaitingSchema.nullable(),
  can: z.strictObject({ merge: z.boolean(), edit: z.boolean() }),
  missing: z.array(z.enum(['checks', 'threads', 'comments', 'details'])), // what could not be read whole; older comments alone leave the verdict standing
});
export type PullView = z.infer<typeof PullViewSchema>;

export const PullFileSchema = z.strictObject({
  path: z.string(),
  was: z.string().nullable(),
  kind: z.enum(['added', 'modified', 'deleted', 'renamed']),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  drawn: z.boolean(), // GitHub gave its lines; false for a binary and for a file too large
});
export type PullFile = z.infer<typeof PullFileSchema>;

// Every act's end. `skipped`: the pull request is not as it was shown, so nothing was sent. `unknown`: GitHub's answer
// never came, and what was read after does not tell. `untried`: an earlier end of the same question stopped the rest.
// `reason` is MAWS's; `detail` is GitHub's own sentence.
export const PullReasonSchema = z.enum([
  'head_moved', 'base_moved', 'queue_moved', 'text_moved', 'not_ready', 'nothing_to_wait_for', 'no_method', 'not_open', 'mine', 'landed_earlier', 'reviewers_unread', 'trouble', 'not_found',
]);
export type PullReason = z.infer<typeof PullReasonSchema>;
export const PullOutcomeSchema = z.strictObject({
  repository: RepositoryNameSchema,
  number: PullNumberSchema,
  result: z.enum(['done', 'refused', 'skipped', 'unknown', 'untried']),
  reason: PullReasonSchema.nullable(),
  detail: z.string().nullable(),
  commit: OidSchema.nullable(), // a review's: the commit it landed on
  effect: z.enum(['merged', 'queued', 'armed']).nullable(), // what became of one that was to be merged, by GitHub's word after it
});
export type PullOutcome = z.infer<typeof PullOutcomeSchema>;

const ShownSchema = PullRefSchema.extend({ head: OidSchema, base: BranchSchema }).strict();
const ComparedSchema = ShownSchema.extend({ baseOid: OidSchema.nullable() }).strict(); // the two ends of what is compared
// `queue`: the question said it goes into the merge queue; where the branch has one no more, or has one now, nothing is done
const MergedSchema = ShownSchema.extend({ method: MergeMethodSchema, queue: z.boolean() }).strict();
// A question about one or several, frozen as asked: what the person is told is what is run, once.
export const PullQuestionSchema = z.discriminatedUnion('act', [
  z.strictObject({ act: z.literal('merge'), pulls: z.array(MergedSchema).min(1).max(50) }),
  z.strictObject({ act: z.literal('close'), pulls: z.array(ShownSchema).min(1).max(50) }),
  z.strictObject({ act: z.literal('arm'), pulls: z.array(MergedSchema).length(1) }),
]);
export type PullQuestion = z.infer<typeof PullQuestionSchema>;

const pull = PullRefSchema;
// Everything a person's one press does at once.
export const PullActSchema = z.discriminatedUnion('act', [
  z.strictObject({ act: z.literal('comment'), pull, body: TextSchema.min(1) }),
  z.strictObject({ act: z.literal('reply'), pull, thread: NodeIdSchema, body: TextSchema.min(1) }),
  z.strictObject({ act: z.literal('settle'), pull, thread: NodeIdSchema, settled: z.boolean() }),
  z.strictObject({ act: z.literal('review'), pull, head: OidSchema, verdict: z.enum(['approve', 'changes']), body: TextSchema }),
  // `was`: the words that were edited, so another's edit meanwhile is not written over
  z.strictObject({ act: z.literal('edit'), pull, was: z.strictObject({ title: z.string(), body: z.string() }), title: z.string().trim().min(1).max(256), body: TextSchema }),
  z.strictObject({ act: z.literal('labels'), pull, add: z.array(z.string().min(1).max(100)).max(100), remove: z.array(z.string().min(1).max(100)).max(100) }),
  z.strictObject({ act: z.literal('reviewers'), pull, add: z.array(LoginSchema).max(50), remove: z.array(z.string().min(1).max(200)).max(50) }),
  z.strictObject({ act: z.literal('base'), pull, base: BranchSchema }),
  z.strictObject({ act: z.literal('draft'), pull, draft: z.boolean() }),
  z.strictObject({ act: z.literal('close'), pull }),
  z.strictObject({ act: z.literal('reopen'), pull }),
  z.strictObject({ act: z.literal('disarm'), pull }),
]);
export type PullAct = z.infer<typeof PullActSchema>;

export const PullChoiceSchema = z.strictObject({ name: z.string(), note: z.string().nullable(), color: z.string().nullable() });
export type PullChoice = z.infer<typeof PullChoiceSchema>;

// "Tell the session about changes", agreed to for one named session of this Mac. `stopped`: why it no longer does.
export const PullTellSchema = PullRefSchema.extend({
  appSessionId: AppSessionIdSchema,
  stopped: z.enum(['cap', 'session', 'over', 'delivery']).nullable(),
}).strict();
export type PullTell = z.infer<typeof PullTellSchema>;

// "What changes" (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md): a short account of a pull request for
// someone who does not read code, written by a model when the person presses. Every word of it may be a stranger's, by way
// of the model: it is drawn as text and nothing else, and bounded here.
const Words = (most: number) => z.string().min(1).max(most);
export const PullAccountSchema = z.strictObject({
  head: OidSchema, // the commit it tells of
  base: BranchSchema,
  at: z.string(),
  sentence: Words(600),
  scenes: z.array(z.strictObject({ when: Words(400), before: Words(400).nullable() /* a new thing has none */, now: Words(400) })).max(5),
  same: Words(400).nullable(), // what stays as it was, where that matters
  unread: z.strictObject({ description: z.boolean(), files: z.array(z.string().max(300)).max(20), more: z.number().int().nonnegative() }), // MAWS's own count of what the model was not given whole
});
export type PullAccount = z.infer<typeof PullAccountSchema>;
export const PullAccountStateSchema = z.strictObject({
  account: PullAccountSchema.nullable(), // the last one written, of whichever commit
  writing: z.strictObject({ head: OidSchema }).nullable(),
  failed: z.strictObject({
    head: OidSchema,
    why: z.enum(['engine_missing', 'relay', 'github', 'moved', 'engine', 'unreadable', 'timeout']),
    detail: z.string().max(400).nullable(), // GitHub's or the engine's own sentence
  }).nullable(),
  missing: z.string().max(400).nullable(), // why no engine is ready on this Mac, which writes it
});
export type PullAccountState = z.infer<typeof PullAccountStateSchema>;

export const commands = {
  // The open pull requests, or those finished last, of every project's repository. `also`: the repositories of projects
  // on other machines, which this Mac has no folder to read them from. `again`: the person asked, whatever is held.
  'pulls.list': main(z.strictObject({ finished: z.boolean(), also: z.array(RepositoryNameSchema).max(100), again: z.boolean() }), readOf(PullListSchema)),
  // What each of these stands at, for the marks on their sessions' rows; one GitHub gave no answer for is left out
  'pulls.states': main(z.strictObject({ pulls: z.array(PullRefSchema).max(1_000) }), readOf(z.array(PullStandSchema))),
  // The list's `projects` alone, from their folders: nothing is asked of GitHub
  'pulls.projects': main(z.strictObject({}), z.strictObject({ projects: z.array(ProjectRepositoriesSchema) })),
  'pulls.read': main(PullRefSchema.extend({ again: z.boolean() }).strict(), readOf(PullViewSchema)),
  // The files as of `head` against `base`; `moved`: the pull request has another of either now, and its files are not these
  'pulls.files': main(ComparedSchema, readOf(z.strictObject({ files: z.array(PullFileSchema), more: z.number().int().nonnegative(), moved: z.boolean() }))),
  'pulls.patch': main(ComparedSchema.extend({ path: z.string().min(1).max(4096) }).strict(), z.strictObject({ patch: z.string().nullable() })),
  // The end of one Actions job's log, its colours and times taken out
  'pulls.log': main(PullRefSchema.extend({ job: z.number().int().positive() }).strict(), readOf(z.strictObject({ text: z.string(), cut: z.boolean() }))),
  // A picture in a remark, by the network door's own rule for them; null for any it does not name, which is drawn as a link
  'pulls.picture': main(z.strictObject({ url: z.string().max(2048) }), z.strictObject({ dataUrl: z.string().nullable() })),
  'pulls.choices': main(z.strictObject({ pull, of: z.enum(['labels', 'reviewers', 'bases']), like: z.string().max(100) }), readOf(z.array(PullChoiceSchema))),
  'pulls.ask': main(PullQuestionSchema, z.strictObject({ token: z.string(), expiresAt: z.string() })),
  'pulls.answer': main(z.strictObject({ token: z.uuid() }), z.strictObject({ outcomes: z.array(PullOutcomeSchema) })),
  'pulls.act': main(PullActSchema, PullOutcomeSchema),
  'pulls.tells': main(z.strictObject({}), z.strictObject({ tells: z.array(PullTellSchema) })),
  'pulls.tell': main(z.strictObject({ pull, appSessionId: AppSessionIdSchema.nullable() }), z.strictObject({ tells: z.array(PullTellSchema) })),
  // The shown commit in a worktree of its own, where the page opens a new session. `trusted`: the person answered, for
  // this work, that its hooks and settings may run
  'pulls.worktree': main(PullRefSchema.extend({ head: OidSchema, trusted: z.boolean() }).strict(), z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('opened'), projectId: ProjectIdSchema, repoRoot: z.string(), path: z.string() }),
    z.strictObject({ status: z.literal('ask'), from: z.string() }), // from a fork: whose
    z.strictObject({ status: z.literal('refused'), reason: z.enum(['no_folder', 'head_moved', 'trouble']), detail: z.string().nullable() }),
  ])),
  // The account kept of it and what is under way; `pulls.writeAccount` begins one, a single model call, of the commit
  // shown, and answers at once: `pulls.accountChanged` says when to read again
  'pulls.account': main(PullRefSchema, PullAccountStateSchema),
  'pulls.writeAccount': main(ComparedSchema, PullAccountStateSchema),
  'pulls.stopAccount': main(PullRefSchema, PullAccountStateSchema),
} as const satisfies Record<`pulls.${string}`, CommandSpec<z.ZodType, z.ZodType>>;

export const events = {
  // What is held of these is no longer what GitHub has (null: of any): a surface that shows one reads it again
  'pulls.changed': z.strictObject({ pulls: z.array(PullRefSchema).nullable() }),
  'pulls.tellChanged': z.strictObject({ tells: z.array(PullTellSchema) }),
  'pulls.accountChanged': PullRefSchema,
} as const satisfies Record<`pulls.${string}`, z.ZodType>;
