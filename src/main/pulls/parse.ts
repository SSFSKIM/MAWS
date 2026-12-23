// GitHub's answers read into what the page shows. The verdict is GitHub's word for the head it names: `mergeStateStatus`
// and `mergeable`, the login's own standing in the repository, and which of the checks are required. Nothing here
// decides that a pull request may be merged; it only tells which of GitHub's words said so or said why not, and where
// a part of the answer is missing it says that instead.
import { REPOSITORY_NAME, type PullRef } from '@shared/graph/pull-request';
import type { MergeMethod, PullCheck, PullRemark, PullRow, PullState, PullTalk, PullVerdict, PullView } from '@shared/ipc/schema/pulls';
import { record, type GraphError } from './gh';

type Node = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const words = (value: unknown): string | null => text(value)?.trim() || null;
const count = (value: unknown): number => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0);
export const nodesOf = (connection: unknown): Node[] => {
  const nodes = record(connection)?.nodes;
  return Array.isArray(nodes) ? nodes.map(record).filter((node) => node !== null) : [];
};
const pageOf = (connection: unknown): Node => record(record(connection)?.pageInfo) ?? {};
const login = (actor: unknown): string | null => text(record(actor)?.login);
const nameOf = (repository: unknown): string | null => {
  const name = text(record(repository)?.nameWithOwner);
  return name !== null && REPOSITORY_NAME.test(name) ? name : null;
};
const isOid = (value: unknown): value is string => typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

const METHODS = { MERGE: 'merge', SQUASH: 'squash', REBASE: 'rebase' } as const satisfies Record<string, MergeMethod>;
export const GITHUB_METHOD = { merge: 'MERGE', squash: 'SQUASH', rebase: 'REBASE' } as const satisfies Record<MergeMethod, string>;
const methodOf = (value: unknown): MergeMethod | null => METHODS[value as keyof typeof METHODS] ?? null;
const MAY_MERGE = new Set(['WRITE', 'MAINTAIN', 'ADMIN']);

export function stateOf(pull: Node): PullState | null {
  if (pull.state === 'MERGED') return 'merged';
  if (pull.state === 'CLOSED') return 'closed';
  if (pull.state !== 'OPEN') return null;
  return pull.isDraft === true ? 'draft' : 'open';
}

// The ways of merging the repository allows, less those the base branch's rules leave out, GitHub's first choice first.
export function methodsOf(repository: Node, baseRef: unknown): MergeMethod[] {
  let allowed: MergeMethod[] = [];
  if (repository.mergeCommitAllowed === true) allowed.push('merge');
  if (repository.squashMergeAllowed === true) allowed.push('squash');
  if (repository.rebaseMergeAllowed === true) allowed.push('rebase');
  const base = record(baseRef);
  const rules = nodesOf(base?.rules);
  if (record(base?.refUpdateRule)?.requiresLinearHistory === true || rules.some((rule) => rule.type === 'REQUIRED_LINEAR_HISTORY')) allowed = allowed.filter((method) => method !== 'merge');
  for (const rule of rules) {
    const only = record(rule.parameters)?.allowedMergeMethods;
    if (Array.isArray(only)) allowed = allowed.filter((method) => only.includes(GITHUB_METHOD[method]));
  }
  const first = methodOf(repository.viewerDefaultMergeMethod);
  return first !== null && allowed.includes(first) ? [first, ...allowed.filter((method) => method !== first)] : allowed;
}

// ---- checks -----------------------------------------------------------------------------------------------------------

const PASSED = new Set(['SUCCESS']);
const LEFT_OUT = new Set(['NEUTRAL', 'SKIPPED']);

function checkState(node: Node): PullCheck['state'] {
  if (node.__typename === 'StatusContext') return node.state === 'SUCCESS' ? 'passed' : node.state === 'PENDING' || node.state === 'EXPECTED' ? 'running' : 'failed';
  if (node.status !== 'COMPLETED') return 'running';
  const conclusion = text(node.conclusion) ?? '';
  return PASSED.has(conclusion) ? 'passed' : LEFT_OUT.has(conclusion) ? 'skipped' : 'failed';
}

const ENDS: Record<string, string> = { CANCELLED: 'Cancelled', TIMED_OUT: 'Timed out', ACTION_REQUIRED: 'Waits for someone on GitHub', STALE: 'Out of date', STARTUP_FAILURE: 'Could not start' };

/** Each check once: of one app's runs of one name in one workflow for one event, the one that started last, as `gh` counts them. */
export function checksOf(nodes: readonly Node[]): PullCheck[] {
  const latest = new Map<string, { node: Node; at: string }>();
  for (const node of nodes) {
    const run = record(record(node.checkSuite)?.workflowRun);
    const name = text(node.__typename === 'StatusContext' ? node.context : node.name);
    if (name === null) continue;
    const key = JSON.stringify([node.__typename, name, record(record(node.checkSuite)?.app)?.id ?? null, record(run?.workflow)?.name ?? null, run?.event ?? null]);
    const at = text(node.startedAt) ?? text(node.createdAt) ?? '';
    const kept = latest.get(key);
    if (kept === undefined || at >= kept.at) latest.set(key, { node, at });
  }
  return [...latest.values()].map(({ node }) => {
    const suite = record(node.checkSuite);
    const actions = text(record(suite?.app)?.slug) === 'github-actions';
    const status = node.__typename === 'StatusContext';
    return {
      id: text(node.id) ?? '',
      name: text(status ? node.context : node.name) ?? '',
      group: text(record(record(suite?.workflowRun)?.workflow)?.name),
      state: checkState(node),
      required: node.isRequired === true,
      summary: words(status ? node.description : node.title) ?? ENDS[text(node.conclusion) ?? ''] ?? null,
      url: webUrl(status ? node.targetUrl : node.detailsUrl),
      job: actions && typeof node.databaseId === 'number' && node.databaseId > 0 && node.status === 'COMPLETED' ? node.databaseId : null,
    };
  });
}

// A link a check names is a stranger's: only a web address is one.
function webUrl(value: unknown): string | null {
  const url = text(value);
  return url !== null && /^https?:\/\//i.test(url) ? url : null;
}

export const rollupOf = (pull: Node): PullRow['checks'] => {
  const state = record(pull.statusCheckRollup)?.state;
  if (state === 'SUCCESS') return 'passed';
  if (state === 'FAILURE' || state === 'ERROR') return 'failed';
  return state === 'PENDING' || state === 'EXPECTED' ? 'running' : null;
};

// ---- the verdict -----------------------------------------------------------------------------------------------------

export function verdictOf(repository: Node, pull: Node, checks: readonly Pick<PullCheck, 'name' | 'state' | 'required'>[] | null, partial: boolean): PullVerdict {
  const named = (state: PullCheck['state'], required: boolean) => (checks ?? []).filter((check) => check.state === state && check.required === required).map(({ name }) => name);
  const review = pull.reviewDecision === 'CHANGES_REQUESTED' ? 'changes' : pull.reviewDecision === 'REVIEW_REQUIRED' ? 'required' : null;
  const verdict = (state: PullVerdict['state']): PullVerdict => ({ state, failing: named('failed', true), running: named('running', true), optional: named('failed', false), review });
  if (pull.state === 'MERGED') return verdict('merged');
  if (pull.state === 'CLOSED') return verdict('closed');
  if (partial) return verdict('partial');
  if (pull.isDraft === true || pull.mergeStateStatus === 'DRAFT') return verdict('draft');
  if (pull.mergeable === 'CONFLICTING' || pull.mergeStateStatus === 'DIRTY') return verdict('conflict');
  if (repository.isArchived === true || !MAY_MERGE.has(text(repository.viewerPermission) ?? '')) return verdict('forbidden');
  if (pull.mergeable !== 'MERGEABLE') return verdict('computing');
  switch (pull.mergeStateStatus) {
    case 'CLEAN':
    case 'HAS_HOOKS':
    case 'UNSTABLE':
      return verdict('ready');
    case 'BEHIND':
      return verdict('behind');
    case 'BLOCKED':
      return verdict('blocked');
    default:
      return verdict('computing');
  }
}

export function waitingOf(pull: Node): PullRow['waiting'] {
  const entry = record(pull.mergeQueueEntry);
  if (pull.isInMergeQueue === true) return { kind: 'queued', method: null, at: text(entry?.enqueuedAt), position: typeof entry?.position === 'number' ? entry.position : null, later: null };
  const armed = record(pull.autoMergeRequest);
  if (armed === null) return null;
  const at = text(armed.enabledAt);
  const made = nodesOf(pull.commits).map((node) => Date.parse(text(record(node.commit)?.committedDate) ?? ''));
  return { kind: 'armed', method: methodOf(armed.mergeMethod), at, position: null, later: at === null || pull.commits === undefined ? null : made.filter((when) => when > Date.parse(at)).length };
}

function headOf(pull: Node): PullRow['head'] | null {
  const ref = text(pull.headRefName);
  if (!isOid(pull.headRefOid) || ref === null) return null;
  return { oid: pull.headRefOid, ref, repository: nameOf(pull.headRepository), fork: pull.isCrossRepository === true };
}

const unsettledOf = (threads: readonly Node[]): number => threads.filter((thread) => thread.isResolved === false).length;

/** A row of the list; null for an answer that names no pull request MAWS can show. */
export function rowOf(repository: Node, pull: Node, partial: boolean): PullRow | null {
  const [name, state, head] = [nameOf(repository), stateOf(pull), headOf(pull)];
  if (name === null || state === null || head === null || typeof pull.number !== 'number') return null;
  // the list reads the rules of a repository's default branch alone: on another the first way may turn out not to be allowed, and
  // the merge then says so
  const main = record(repository.defaultBranchRef);
  const base = pull.baseRef ?? (main !== null && main.name === pull.baseRefName ? main : null);
  return {
    repository: name,
    number: pull.number,
    title: text(pull.title) ?? '',
    state,
    author: login(pull.author),
    updatedAt: text(pull.updatedAt) ?? '',
    head,
    base: text(pull.baseRefName) ?? '',
    verdict: verdictOf(repository, pull, null, partial),
    checks: rollupOf(pull),
    unsettled: unsettledOf(nodesOf(pull.reviewThreads)),
    waiting: waitingOf(pull),
    method: methodsOf(repository, base)[0] ?? null,
    queue: pull.isMergeQueueEnabled === true,
  };
}

// ---- one pull request ------------------------------------------------------------------------------------------------

const REVIEWS: Record<string, 'approved' | 'changes' | 'commented' | 'dismissed'> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', COMMENTED: 'commented', DISMISSED: 'dismissed' };

const remarkOf = (node: Node): PullRemark => ({ id: text(node.id) ?? '', author: login(node.author), at: text(node.submittedAt) ?? text(node.createdAt) ?? '', body: text(node.body) ?? '', url: webUrl(node.url) });

function talkOf(pull: Node, threads: readonly Node[]): PullTalk[] {
  const talk: PullTalk[] = [];
  for (const node of nodesOf(pull.comments)) if (node.isMinimized !== true) talk.push({ kind: 'comment', ...remarkOf(node) });
  for (const node of nodesOf(pull.reviews)) {
    const verdict = REVIEWS[text(node.state) ?? ''];
    if (verdict === undefined || node.isMinimized === true) continue; // a pending one is the login's own, unsent
    const remark = remarkOf(node);
    if (verdict === 'commented' && remark.body.trim() === '') continue; // its remarks on lines are threads of their own
    const commit = record(node.commit)?.oid;
    talk.push({ kind: 'review', ...remark, verdict, commit: isOid(commit) ? commit : null });
  }
  for (const node of threads) {
    const comments = nodesOf(node.comments);
    if (comments.length === 0) continue;
    const settled = node.isResolved === true;
    const line = node.line ?? node.originalLine;
    talk.push({
      kind: 'thread', id: text(node.id) ?? '', at: text(comments[0]!.createdAt) ?? '', path: text(node.path) ?? '', line: typeof line === 'number' ? line : null,
      settled, outdated: node.isOutdated === true, canSettle: (settled ? node.viewerCanUnresolve : node.viewerCanResolve) === true, canReply: node.viewerCanReply === true,
      remarks: comments.map(remarkOf), more: Math.max(0, count(record(node.comments)?.totalCount) - comments.length),
    });
  }
  return talk.sort((a, b) => a.at.localeCompare(b.at));
}

export function reviewersOf(pull: Node): PullView['reviewers'] {
  return nodesOf(pull.reviewRequests).flatMap((request): PullView['reviewers'] => {
    const who = record(request.requestedReviewer);
    const team = text(who?.combinedSlug);
    if (team !== null) return [{ name: team, kind: 'team' }];
    const name = login(who);
    return name === null ? [] : [{ name, kind: who?.__typename === 'Bot' ? 'bot' : 'person' }];
  });
}

/** The parts of a pull request's answer that did not come: by GitHub's errors, or a page that was not read. */
export function missingOf(pull: Node, errors: readonly GraphError[], unread: { checks: boolean; threads: boolean }): PullView['missing'] {
  const at = (...names: string[]) => errors.some(({ path }) => path.some((step) => names.includes(String(step))));
  const missing = new Set<PullView['missing'][number]>();
  if (unread.checks || at('checks', 'statusCheckRollup')) missing.add('checks');
  if (unread.threads || at('reviewThreads')) missing.add('threads');
  if (at('comments', 'reviews') || pageOf(pull.comments).hasPreviousPage === true || pageOf(pull.reviews).hasPreviousPage === true) missing.add('comments');
  // the rules of its base count: an unread one is no permission
  const rules = record(record(pull.baseRef)?.rules);
  if (at('mergeable', 'mergeStateStatus', 'reviewDecision', 'headRefOid', 'commits', 'body', 'baseRef', 'isMergeQueueEnabled', 'viewerPermission', 'mergeCommitAllowed', 'squashMergeAllowed', 'rebaseMergeAllowed') || pageOf(rules).hasNextPage === true) missing.add('details');
  return [...missing];
}

/** Whether what is missing is a part of the gate: older comments are not. */
export const partialOf = (missing: PullView['missing']): boolean => missing.some((part) => part !== 'comments');

export interface ViewParts { repository: Node; pull: Node; contexts: readonly Node[]; threads: readonly Node[]; missing: PullView['missing'] }

export function viewOf({ repository, pull, contexts, threads, missing }: ViewParts): PullView | null {
  const partial = partialOf(missing);
  const row = rowOf(repository, pull, partial);
  if (row === null) return null;
  const checks = checksOf(contexts);
  const mergedAt = text(pull.mergedAt);
  const methods = methodsOf(repository, pull.baseRef);
  return {
    repository: row.repository, number: row.number, title: row.title, body: text(pull.body) ?? '', state: row.state, author: row.author,
    mine: pull.viewerDidAuthor === true, createdAt: text(pull.createdAt) ?? '', updatedAt: row.updatedAt,
    merged: row.state === 'merged' && mergedAt !== null ? { at: mergedAt, by: login(pull.mergedBy) } : null,
    head: row.head,
    commits: nodesOf(pull.commits).flatMap((node) => { const oid = record(node.commit)?.oid; return isOid(oid) ? [oid] : []; }),
    base: row.base,
    baseOid: isOid(pull.baseRefOid) ? pull.baseRefOid : null,
    verdict: verdictOf(repository, pull, checks, partial),
    conflicts: pull.mergeable === 'CONFLICTING' || pull.mergeStateStatus === 'DIRTY' ? 'some' : pull.mergeable === 'MERGEABLE' ? 'none' : 'computing',
    checks,
    talk: talkOf(pull, threads),
    unsettled: unsettledOf(threads),
    files: count(pull.changedFiles), additions: count(pull.additions), deletions: count(pull.deletions),
    labels: nodesOf(pull.labels).flatMap((label) => { const [name, color] = [text(label.name), text(label.color)]; return name !== null && color !== null && /^[0-9a-fA-F]{6}$/.test(color) ? [{ name, color }] : []; }),
    reviewers: reviewersOf(pull),
    methods,
    settleFirst: record(record(pull.baseRef)?.refUpdateRule)?.requiresConversationResolution === true,
    canArm: repository.autoMergeAllowed === true || pull.isMergeQueueEnabled === true,
    queue: row.queue,
    waiting: row.waiting,
    can: { merge: MAY_MERGE.has(text(repository.viewerPermission) ?? '') && repository.isArchived !== true, edit: pull.viewerCanUpdate === true },
    missing,
  };
}

export const refOf = (repository: Node, pull: Node): PullRef | null => {
  const name = nameOf(repository);
  return name === null || typeof pull.number !== 'number' ? null : { repository: name, number: pull.number };
};
export { pageOf };
