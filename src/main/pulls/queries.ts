// What MAWS asks GitHub, as documents of its own: names, numbers and texts travel as variables, never in a document. The
// parts that repeat (a list's repositories, a batch's pull requests) are aliased, so one that is refused leaves the rest
// of the answer whole. Every read carries what is left of the hour's allowance.
import type { PullRef } from '@shared/graph/pull-request';

const RATE = 'rateLimit { limit remaining resetAt }';

export const ownerOf = (repository: string): { owner: string; name: string } => {
  const [owner, name] = repository.split('/') as [string, string];
  return { owner, name };
};
export const variablesOf = ({ repository, number }: PullRef) => ({ ...ownerOf(repository), number });

// A repository's own answer about merging, for a row and for the view alike.
const REPOSITORY = `
fragment Merging on Repository { nameWithOwner isArchived viewerPermission viewerDefaultMergeMethod mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed }`;

const HEAD = `
fragment Head on PullRequest {
  number title state isDraft updatedAt author { login }
  headRefOid headRefName headRepository { nameWithOwner } isCrossRepository baseRefName baseRefOid
  mergeable mergeStateStatus reviewDecision
  autoMergeRequest { mergeMethod enabledAt } isMergeQueueEnabled isInMergeQueue mergeQueueEntry { position enqueuedAt }
  statusCheckRollup { state }
}`;

// What a branch's rules say of merging into it.
const RULES = `
fragment Rules on Ref {
  name refUpdateRule { requiresLinearHistory requiresConversationResolution }
  rules(first: 100) { pageInfo { hasNextPage } nodes { type parameters { ... on PullRequestParameters { allowedMergeMethods } } } }
}`;

// One request for every repository named; `after` carries on where a repository has more than a page.
export function listQuery(asked: readonly { repository: string; after: string | null }[], finished: boolean, first: number): { query: string; variables: Record<string, unknown> } {
  const variables: Record<string, unknown> = { first };
  const heads: string[] = ['$first: Int!'];
  const parts = asked.map(({ repository, after }, i) => {
    const { owner, name } = ownerOf(repository);
    Object.assign(variables, { [`o${i}`]: owner, [`n${i}`]: name, [`a${i}`]: after });
    heads.push(`$o${i}: String!, $n${i}: String!, $a${i}: String`);
    return `r${i}: repository(owner: $o${i}, name: $n${i}) {
    ...Merging
    defaultBranchRef { ...Rules }
    pullRequests(first: $first, after: $a${i}, states: [${finished ? 'MERGED, CLOSED' : 'OPEN'}], orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { ...Head reviewThreads(first: 50) { nodes { isResolved } } }
    }
  }`;
  });
  return { query: `query List(${heads.join(', ')}) {\n  ${RATE}\n  ${parts.join('\n  ')}\n}${REPOSITORY}${HEAD}${RULES}`, variables };
}

const CHECKS = `
fragment Check on StatusCheckRollupContext {
  ... on CheckRun { __typename id databaseId name status conclusion title startedAt detailsUrl isRequired(pullRequestNumber: $number) checkSuite { app { id slug } workflowRun { event workflow { name } } } }
  ... on StatusContext { __typename id context state description targetUrl createdAt isRequired(pullRequestNumber: $number) }
}`;
const CONTEXTS = 'pageInfo { hasNextPage endCursor } nodes { ...Check }';

// Which checks are required, for the rows of a list that turn on it.
export function requiredQuery(pulls: readonly PullRef[]): { query: string; variables: Record<string, unknown> } {
  const variables: Record<string, unknown> = {};
  const heads: string[] = [];
  const parts = pulls.map(({ repository, number }, i) => {
    const { owner, name } = ownerOf(repository);
    Object.assign(variables, { [`o${i}`]: owner, [`n${i}`]: name, [`p${i}`]: number });
    heads.push(`$o${i}: String!, $n${i}: String!, $p${i}: Int!`);
    return `r${i}: repository(owner: $o${i}, name: $n${i}) { pullRequest(number: $p${i}) { headRefOid statusCheckRollup { contexts(first: 100) {
      pageInfo { hasNextPage }
      nodes {
        ... on CheckRun { __typename name status conclusion startedAt isRequired(pullRequestNumber: $p${i}) checkSuite { app { id } workflowRun { event workflow { name } } } }
        ... on StatusContext { __typename context state isRequired(pullRequestNumber: $p${i}) }
      }
    } } } }`;
  });
  return { query: `query Required(${heads.join(', ')}) {\n  ${RATE}\n  ${parts.join('\n  ')}\n}`, variables };
}

// Whether each is open, a draft or over, and nothing else of it.
export function statesQuery(pulls: readonly PullRef[]): { query: string; variables: Record<string, unknown> } {
  const variables: Record<string, unknown> = {};
  const heads: string[] = [];
  const parts = pulls.map(({ repository, number }, i) => {
    const { owner, name } = ownerOf(repository);
    Object.assign(variables, { [`o${i}`]: owner, [`n${i}`]: name, [`p${i}`]: number });
    heads.push(`$o${i}: String!, $n${i}: String!, $p${i}: Int!`);
    return `r${i}: repository(owner: $o${i}, name: $n${i}) { pullRequest(number: $p${i}) { state isDraft } }`;
  });
  return { query: `query States(${heads.join(', ')}) {\n  ${RATE}\n  ${parts.join('\n  ')}\n}`, variables };
}

const REMARK = 'id author { login } createdAt body url isMinimized';
const COMMENTS = `pageInfo { hasPreviousPage startCursor } nodes { ${REMARK} }`;
const THREADS = `pageInfo { hasNextPage endCursor } nodes {
        id isResolved isOutdated path line originalLine viewerCanResolve viewerCanUnresolve viewerCanReply
        comments(first: 50) { totalCount nodes { id author { login } createdAt body url } }
      }`;

const ONE = 'query One($owner: String!, $name: String!, $number: Int!)';
export const VIEW_QUERY = `${ONE} {
  ${RATE}
  repository(owner: $owner, name: $name) {
    ...Merging
    pullRequest(number: $number) {
      ...Head
      id body createdAt mergedAt mergedBy { login } viewerDidAuthor viewerCanUpdate changedFiles additions deletions
      commits(last: 100) { nodes { commit { oid committedDate } } }
      labels(first: 100) { nodes { name color } }
      reviewRequests(first: 100) { nodes { requestedReviewer { __typename ... on User { login } ... on Bot { login } ... on Mannequin { login } ... on Team { combinedSlug } } } }
      baseRef { ...Rules }
      checks: statusCheckRollup { contexts(first: 100) { ${CONTEXTS} } }
      comments(last: 100) { ${COMMENTS} }
      reviews(last: 100) { pageInfo { hasPreviousPage } nodes { id author { login } submittedAt createdAt body url state isMinimized commit { oid } } }
      reviewThreads(first: 100) { ${THREADS} }
    }
  }
}${REPOSITORY}${HEAD}${RULES}${CHECKS}`;

export const MORE_CHECKS_QUERY = `query MoreChecks($owner: String!, $name: String!, $number: Int!, $after: String!) {
  ${RATE}
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { headRefOid statusCheckRollup { contexts(first: 100, after: $after) { ${CONTEXTS} } } } }
}${CHECKS}`;

export const MORE_THREADS_QUERY = `query MoreThreads($owner: String!, $name: String!, $number: Int!, $after: String!) {
  ${RATE}
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100, after: $after) { ${THREADS} } } }
}`;

export const HEAD_QUERY = `${ONE} {
  ${RATE}
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { id state headRefOid baseRefName } }
}`;

// What an act rests on, read afresh before it: the verdict, the pull request's id, and whether a remark is its own.
export const STANDING_QUERY = `${ONE} {
  ${RATE}
  repository(owner: $owner, name: $name) {
    ...Merging
    pullRequest(number: $number) {
      ...Head
      id body viewerDidAuthor viewerCanUpdate
      baseRef { ...Rules }
      reviewRequests(first: 100) { totalCount nodes { requestedReviewer { __typename ... on User { login } ... on Bot { login } ... on Mannequin { login } ... on Team { combinedSlug } } } }
    }
  }
}${REPOSITORY}${HEAD}${RULES}`;

// What tells whether something happened to the pull requests a session is told of: no text of anyone's but a review's, whose
// empty one is only the frame of its remarks.
export function tellQuery(pulls: readonly PullRef[]): { query: string; variables: Record<string, unknown> } {
  const variables: Record<string, unknown> = {};
  const heads: string[] = [];
  const parts = pulls.map(({ repository, number }, i) => {
    const { owner, name } = ownerOf(repository);
    Object.assign(variables, { [`o${i}`]: owner, [`n${i}`]: name, [`p${i}`]: number });
    heads.push(`$o${i}: String!, $n${i}: String!, $p${i}: Int!`);
    return `r${i}: repository(owner: $o${i}, name: $n${i}) { pullRequest(number: $p${i}) {
      state headRefOid mergeable statusCheckRollup { state }
      comments(last: 30) { nodes { id author { login } createdAt publishedAt } }
      reviews(last: 30) { nodes { id author { login } createdAt submittedAt state body } }
      reviewThreads(last: 50) { nodes { comments(last: 10) { nodes { id author { login } createdAt publishedAt } } } }
    } }`;
  });
  return { query: `query Tell(${heads.join(', ')}) {\n  ${RATE}\n  viewer { login }\n  ${parts.join('\n  ')}\n}`, variables };
}

// A thread named by the page is answered only where it hangs on the pull request the page names.
export const THREAD_QUERY = `query Thread($thread: ID!) {
  ${RATE}
  node(id: $thread) { ... on PullRequestReviewThread { isResolved pullRequest { number repository { nameWithOwner } } } }
}`;

export const LABELS_QUERY = `query Labels($owner: String!, $name: String!, $like: String!) {
  ${RATE}
  repository(owner: $owner, name: $name) { labels(first: 100, query: $like, orderBy: { field: NAME, direction: ASC }) { nodes { id name color description } } }
}`;
export const REVIEWERS_QUERY = `query Reviewers($owner: String!, $name: String!, $like: String!) {
  ${RATE}
  repository(owner: $owner, name: $name) { assignableUsers(first: 100, query: $like) { nodes { login name } } }
}`;
export const BASES_QUERY = `query Bases($owner: String!, $name: String!, $like: String!) {
  ${RATE}
  repository(owner: $owner, name: $name) { refs(refPrefix: "refs/heads/", first: 100, query: $like, orderBy: { field: ALPHABETICAL, direction: ASC }) { nodes { name } } }
}`;

export function labelIdsQuery(repository: string, names: readonly string[]): { query: string; variables: Record<string, unknown> } {
  const variables: Record<string, unknown> = ownerOf(repository);
  names.forEach((name, i) => (variables[`l${i}`] = name));
  return {
    query: `query LabelIds($owner: String!, $name: String!${names.map((_, i) => `, $l${i}: String!`).join('')}) { repository(owner: $owner, name: $name) { ${names.map((_, i) => `l${i}: label(name: $l${i}) { id }`).join(' ')} } }`,
    variables,
  };
}

const mutation = (field: string, type: string, answer: string) => `mutation Act($input: ${type}!) { ${field}(input: $input) { ${answer} } }`;
export const MUTATIONS = {
  merge: mutation('mergePullRequest', 'MergePullRequestInput', 'pullRequest { state }'),
  arm: mutation('enablePullRequestAutoMerge', 'EnablePullRequestAutoMergeInput', 'pullRequest { state }'),
  disarm: mutation('disablePullRequestAutoMerge', 'DisablePullRequestAutoMergeInput', 'pullRequest { state }'),
  enqueue: mutation('enqueuePullRequest', 'EnqueuePullRequestInput', 'mergeQueueEntry { position }'),
  dequeue: mutation('dequeuePullRequest', 'DequeuePullRequestInput', 'clientMutationId'),
  comment: mutation('addComment', 'AddCommentInput', 'commentEdge { node { id } }'),
  reply: mutation('addPullRequestReviewThreadReply', 'AddPullRequestReviewThreadReplyInput', 'comment { id }'),
  settle: mutation('resolveReviewThread', 'ResolveReviewThreadInput', 'thread { isResolved }'),
  unsettle: mutation('unresolveReviewThread', 'UnresolveReviewThreadInput', 'thread { isResolved }'),
  review: mutation('addPullRequestReview', 'AddPullRequestReviewInput', 'pullRequestReview { id state commit { oid } pullRequest { headRefOid } }'),
  update: mutation('updatePullRequest', 'UpdatePullRequestInput', 'pullRequest { id }'),
  addLabels: mutation('addLabelsToLabelable', 'AddLabelsToLabelableInput', 'clientMutationId'),
  removeLabels: mutation('removeLabelsFromLabelable', 'RemoveLabelsFromLabelableInput', 'clientMutationId'),
  reviewers: mutation('requestReviewsByLogin', 'RequestReviewsByLoginInput', 'clientMutationId'),
  ready: mutation('markPullRequestReadyForReview', 'MarkPullRequestReadyForReviewInput', 'pullRequest { isDraft }'),
  unready: mutation('convertPullRequestToDraft', 'ConvertPullRequestToDraftInput', 'pullRequest { isDraft }'),
  close: mutation('closePullRequest', 'ClosePullRequestInput', 'pullRequest { state }'),
  reopen: mutation('reopenPullRequest', 'ReopenPullRequestInput', 'pullRequest { state }'),
} as const;
