// A stand-in for GitHub as `gh` answers it, for the pull requests' suites and app runs: it holds invented repositories
// and pull requests, answers the documents `src/main/pulls/queries.ts` asks by their operation, applies the acts, and
// refuses what GitHub refuses. Nothing here reaches a network.
//
// Run by itself (`node fake-github.ts <directory> …gh's arguments`, which an app run's `gh` does), it reads and writes
// `<directory>/state.json` and appends each call to `<directory>/calls.log`, one JSON line each.
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

type Json = Record<string, unknown>;

export const oid = (seed: string | number): string => String(seed).padEnd(40, '0').replace(/[^0-9a-f]/g, 'a').slice(0, 40);

export interface FakeCheck { name: string; state: 'SUCCESS' | 'FAILURE' | 'IN_PROGRESS' | 'SKIPPED' | 'CANCELLED'; required?: boolean; title?: string; workflow?: string; job?: number; startedAt?: string }
export interface FakeRemark { id: string; author: string; at: string; body: string }
export interface FakeThread { id: string; path: string; line: number | null; settled: boolean; outdated?: boolean; remarks: FakeRemark[] }
export interface FakeReview extends FakeRemark { state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED'; commit: string }
export interface FakeFile { path: string; was?: string; status?: string; additions: number; deletions: number; patch?: string }
export interface FakePull {
  number: number; title: string; body: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; draft: boolean; author: string;
  createdAt: string; updatedAt: string; mergedAt: string | null; mergedBy: string | null;
  head: string; ref: string; from: string | null; fork: boolean; commits: string[]; later: string[]; base: string; // `later`: those made after the rest
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'; standing: string; review: string | null;
  checks: FakeCheck[]; comments: FakeRemark[]; reviews: FakeReview[]; threads: FakeThread[]; files: FakeFile[];
  labels: string[]; reviewers: string[]; armed: string | null; queued: boolean;
}
export interface FakeRepository {
  permission: 'READ' | 'WRITE' | 'ADMIN'; methods: ('MERGE' | 'SQUASH' | 'REBASE')[]; first: 'MERGE' | 'SQUASH' | 'REBASE';
  auto: boolean; queue: boolean; refuse: string | null; // `refuse`: a branch rule's words to a merge
  labels: string[]; people: string[]; branches: string[]; pulls: FakePull[];
}
export interface FakeState {
  viewer: string;
  repositories: Record<string, FakeRepository>;
  rate: { limit: number; remaining: number; resetAt: string };
  mode: 'fine' | 'signed_out' | 'offline';
  lose: 'nothing' | 'answer' | 'request'; // the next act's: its answer, after it was done, or the whole of it
  push: string | null; // a commit that arrives between the next act's look and the act
  at: string; // the time an act is dated
  logs: Record<string, string>;
}

export const pull = (over: Partial<FakePull> & { number: number }): FakePull => {
  const head = over.head ?? oid(`c${over.number}`);
  return {
    title: `Change ${over.number}`, body: '', state: 'OPEN', draft: false, author: 'mika', createdAt: '2026-12-20T09:00:00Z', updatedAt: '2026-12-22T09:00:00Z',
    mergedAt: null, mergedBy: null, head, ref: `work-${over.number}`, from: null, fork: false, commits: [head], later: [], base: 'main', mergeable: 'MERGEABLE', standing: 'CLEAN', review: null,
    checks: [], comments: [], reviews: [], threads: [], files: [], labels: [], reviewers: [], armed: null, queued: false, ...over,
  };
};
export const repository = (pulls: FakePull[], over: Partial<FakeRepository> = {}): FakeRepository => ({
  permission: 'WRITE', methods: ['MERGE', 'SQUASH', 'REBASE'], first: 'SQUASH', auto: true, queue: false, refuse: null, labels: ['bug', 'design'], people: ['mika', 'ren', 'ola'], branches: ['main', 'next'], pulls, ...over,
});
export const github = (repositories: Record<string, FakeRepository>, over: Partial<FakeState> = {}): FakeState => ({
  viewer: 'mika', repositories, rate: { limit: 5000, remaining: 4900, resetAt: '2026-12-22T23:00:00Z' }, mode: 'fine', lose: 'nothing', push: null, at: '2026-12-22T10:00:00Z', logs: {}, ...over,
});

export interface FakeAnswer { code: number; stdout: string; stderr: string }
const fails = (stderr: string, code = 1, stdout = ''): FakeAnswer => ({ code, stdout, stderr });
const answers = (data: Json | null, errors: Json[] = []): FakeAnswer => ({ code: errors.length > 0 ? 1 : 0, stdout: JSON.stringify({ data, ...(errors.length > 0 && { errors }) }), stderr: errors.length > 0 ? `gh: ${String(errors[0]!.message)}\n` : '' });

const connection = (nodes: unknown[]) => ({ totalCount: nodes.length, pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null, startCursor: null }, nodes });

function checkNode({ name, state, required = false, title, workflow = 'CI', job, startedAt = '2026-12-22T08:00:00Z' }: FakeCheck, i: number): Json {
  const done = state !== 'IN_PROGRESS';
  return {
    __typename: 'CheckRun', id: `CR_${name.replace(/\W/g, '')}${i}`, databaseId: job ?? 9000 + i, name, status: done ? 'COMPLETED' : 'IN_PROGRESS', conclusion: done ? state : null, title: title ?? null,
    startedAt, detailsUrl: `https://github.com/harbor/atlas/actions/runs/1/job/${job ?? 9000 + i}`, isRequired: required, checkSuite: { app: { slug: 'github-actions' }, workflowRun: { event: 'pull_request', workflow: { name: workflow } } },
  };
}
const rollup = (checks: FakeCheck[]): string | null =>
  checks.length === 0 ? null : checks.some(({ state }) => state === 'FAILURE' || state === 'CANCELLED') ? 'FAILURE' : checks.some(({ state }) => state === 'IN_PROGRESS') ? 'PENDING' : 'SUCCESS';
const remark = ({ id, author, at, body }: FakeRemark, url: string): Json => ({ id, author: { login: author }, createdAt: at, body, url: `${url}#${id}`, isMinimized: false });

function pullNode(state: FakeState, name: string, repo: FakeRepository, one: FakePull): Json {
  const url = `https://github.com/${name}/pull/${one.number}`;
  return {
    id: `PR_${name.replace('/', '_')}_${one.number}`, number: one.number, title: one.title, body: one.body, state: one.state, isDraft: one.draft, author: { login: one.author },
    createdAt: one.createdAt, updatedAt: one.updatedAt, mergedAt: one.mergedAt, mergedBy: one.mergedBy === null ? null : { login: one.mergedBy },
    headRefOid: one.head, headRefName: one.ref, headRepository: { nameWithOwner: one.from ?? name }, isCrossRepository: one.fork, baseRefName: one.base,
    mergeable: one.mergeable, mergeStateStatus: one.draft ? 'DRAFT' : one.standing, reviewDecision: one.review,
    autoMergeRequest: one.armed === null ? null : { mergeMethod: one.armed, enabledAt: state.at }, isMergeQueueEnabled: repo.queue, isInMergeQueue: one.queued, mergeQueueEntry: one.queued ? { position: 1, enqueuedAt: state.at } : null,
    statusCheckRollup: one.checks.length === 0 ? null : { state: rollup(one.checks), contexts: connection(one.checks.map(checkNode)) },
    checks: one.checks.length === 0 ? null : { contexts: connection(one.checks.map(checkNode)) },
    viewerDidAuthor: one.author === state.viewer, viewerCanUpdate: repo.permission !== 'READ' || one.author === state.viewer,
    changedFiles: one.files.length, additions: one.files.reduce((sum, file) => sum + file.additions, 0), deletions: one.files.reduce((sum, file) => sum + file.deletions, 0),
    commits: { nodes: one.commits.map((commit) => ({ commit: { oid: commit, committedDate: one.later.includes(commit) ? one.updatedAt : one.createdAt } })) },
    labels: { nodes: one.labels.map((label) => ({ name: label, color: 'c5def5' })) },
    reviewRequests: { nodes: one.reviewers.map((login) => ({ requestedReviewer: { __typename: 'User', login } })) },
    baseRef: { refUpdateRule: null, rules: { nodes: [] } },
    comments: connection(one.comments.map((comment) => remark(comment, url))),
    reviews: connection(one.reviews.map((review) => ({ ...remark(review, url), submittedAt: review.at, state: review.state, commit: { oid: review.commit } }))),
    reviewThreads: connection(one.threads.map((thread) => ({
      id: thread.id, isResolved: thread.settled, isOutdated: thread.outdated === true, path: thread.path, line: thread.line, originalLine: thread.line, viewerCanResolve: !thread.settled, viewerCanUnresolve: thread.settled, viewerCanReply: true,
      comments: { totalCount: thread.remarks.length, nodes: thread.remarks.map((each) => remark(each, url)) },
    }))),
  };
}
const repositoryNode = (name: string, repo: FakeRepository): Json => ({
  nameWithOwner: name, isArchived: false, viewerPermission: repo.permission, viewerDefaultMergeMethod: repo.first, autoMergeAllowed: repo.auto,
  mergeCommitAllowed: repo.methods.includes('MERGE'), squashMergeAllowed: repo.methods.includes('SQUASH'), rebaseMergeAllowed: repo.methods.includes('REBASE'),
});
const notFound = (path: string[], what: string): Json => ({ type: 'NOT_FOUND', path, message: `Could not resolve to a Repository with the name '${what}'.` });
const find = (state: FakeState, owner: unknown, name: unknown) => {
  const full = Object.keys(state.repositories).find((each) => each.toLowerCase() === `${String(owner)}/${String(name)}`.toLowerCase());
  return full === undefined ? null : { name: full, repo: state.repositories[full]! };
};

function query(state: FakeState, document: string, variables: Json): FakeAnswer {
  const operation = /^query (\w+)/.exec(document)![1]!;
  const rateLimit = { cost: 1, ...state.rate };
  if (operation === 'List' || operation === 'Required' || operation === 'Tell') {
    const data: Json = { rateLimit, viewer: { login: state.viewer } };
    const errors: Json[] = [];
    for (let i = 0; `o${i}` in variables; i += 1) {
      const found = find(state, variables[`o${i}`], variables[`n${i}`]);
      data[`r${i}`] = null;
      if (found === null) {
        errors.push(notFound([`r${i}`], `${String(variables[`o${i}`])}/${String(variables[`n${i}`])}`));
        continue;
      }
      const { name, repo } = found;
      if (operation !== 'List') {
        data[`r${i}`] = { pullRequest: pullNode(state, name, repo, repo.pulls.find(({ number }) => number === variables[`p${i}`])!) };
        continue;
      }
      const open = document.includes('states: [OPEN]');
      const first = Number(variables.first);
      const all = repo.pulls.filter((one) => (one.state === 'OPEN') === open).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const from = Number(variables[`a${i}`] ?? 0);
      data[`r${i}`] = { ...repositoryNode(name, repo), pullRequests: { pageInfo: { hasNextPage: all.length > from + first, endCursor: String(from + first) }, nodes: all.slice(from, from + first).map((one) => pullNode(state, name, repo, one)) } };
    }
    return answers(data, errors);
  }
  if (operation === 'Thread') {
    for (const [name, repo] of Object.entries(state.repositories))
      for (const one of repo.pulls) {
        const thread = one.threads.find(({ id }) => id === variables.thread);
        if (thread !== undefined) return answers({ rateLimit, node: { isResolved: thread.settled, pullRequest: { number: one.number, repository: { nameWithOwner: name } } } });
      }
    return answers({ rateLimit, node: null }, [{ type: 'NOT_FOUND', path: ['node'], message: 'Could not resolve to a node with that id.' }]);
  }
  const found = find(state, variables.owner, variables.name);
  if (found === null) return answers({ rateLimit, repository: null }, [notFound(['repository'], `${String(variables.owner)}/${String(variables.name)}`)]);
  const { name, repo } = found;
  const like = (list: string[]) => list.filter((each) => each.toLowerCase().includes(String(variables.like).toLowerCase()));
  if (operation === 'Labels') return answers({ rateLimit, repository: { labels: { nodes: like(repo.labels).map((label) => ({ id: `LA_${label}`, name: label, color: 'c5def5', description: null })) } } });
  if (operation === 'Reviewers') return answers({ rateLimit, repository: { assignableUsers: { nodes: like(repo.people).map((login) => ({ login, name: null })) } } });
  if (operation === 'Bases') return answers({ rateLimit, repository: { refs: { nodes: like(repo.branches).map((branch) => ({ name: branch })) } } });
  if (operation === 'LabelIds') return answers({ repository: Object.fromEntries(Object.entries(variables).filter(([key]) => /^l\d+$/.test(key)).map(([key, label]) => [key, repo.labels.includes(String(label)) ? { id: `LA_${String(label)}` } : null])) });
  const one = repo.pulls.find(({ number }) => number === variables.number);
  if (one === undefined) return answers({ rateLimit, repository: { ...repositoryNode(name, repo), pullRequest: null } }, [{ type: 'NOT_FOUND', path: ['repository', 'pullRequest'], message: `Could not resolve to a PullRequest with the number of ${String(variables.number)}.` }]);
  return answers({ rateLimit, repository: { ...repositoryNode(name, repo), pullRequest: pullNode(state, name, repo, one) } });
}

const refusal = (field: string, message: string): FakeAnswer => answers({ [field]: null }, [{ type: 'UNPROCESSABLE', path: [field], message }]);

function mutate(state: FakeState, document: string, variables: Json): FakeAnswer {
  const field = /\{ (\w+)\(input/.exec(document)![1]!;
  const input = variables.input as Json;
  const all = Object.entries(state.repositories).flatMap(([name, repo]) => repo.pulls.map((one) => ({ name, repo, one })));
  const idOf = (name: string, one: FakePull) => `PR_${name.replace('/', '_')}_${one.number}`;
  const id = input.pullRequestId ?? input.subjectId ?? input.labelableId ?? input.id;
  const thread = input.pullRequestReviewThreadId ?? input.threadId;
  const on = all.find(({ name, one }) => (thread !== undefined ? one.threads.some((each) => each.id === thread) : idOf(name, one) === id));
  if (on === undefined) return refusal(field, 'Could not resolve to a node with that id.');
  const { repo, one } = on;
  if (state.push !== null) {
    one.head = state.push;
    one.commits.push(state.push);
    state.push = null;
  }
  const next = () => String(one.comments.length + one.threads.length + one.reviews.length + 1);
  const done = (answer: Json = { clientMutationId: null }) => {
    one.updatedAt = state.at;
    return answers({ [field]: answer });
  };
  switch (field) {
    case 'mergePullRequest':
    case 'enqueuePullRequest':
      if (input.expectedHeadOid !== one.head) return refusal(field, 'Head branch was modified. Review and try the merge again.');
      if (repo.refuse !== null) return refusal(field, repo.refuse);
      if (one.standing !== 'CLEAN' && one.standing !== 'UNSTABLE' && one.standing !== 'HAS_HOOKS') return refusal(field, 'Pull request is not mergeable');
      if (field === 'enqueuePullRequest') one.queued = true;
      else Object.assign(one, { state: 'MERGED', mergedAt: state.at, mergedBy: state.viewer });
      return done({ pullRequest: { state: one.state }, mergeQueueEntry: { position: 1 } });
    case 'enablePullRequestAutoMerge':
      if (!repo.auto) return refusal(field, 'Pull request Auto merge is not allowed for this repository');
      if (one.standing === 'CLEAN') return refusal(field, 'Pull request Pull request is in clean status');
      one.armed = String(input.mergeMethod);
      return done({ pullRequest: { state: one.state } });
    case 'disablePullRequestAutoMerge':
      one.armed = null;
      return done({ pullRequest: { state: one.state } });
    case 'dequeuePullRequest':
      one.queued = false;
      return done();
    case 'addComment':
      one.comments.push({ id: `IC_${next()}`, author: state.viewer, at: state.at, body: String(input.body) });
      return done({ commentEdge: { node: { id: one.comments.at(-1)!.id } } });
    case 'addPullRequestReviewThreadReply': {
      const to = one.threads.find((each) => each.id === thread)!;
      to.remarks.push({ id: `RC_${next()}`, author: state.viewer, at: state.at, body: String(input.body) });
      return done({ comment: { id: to.remarks.at(-1)!.id } });
    }
    case 'resolveReviewThread':
    case 'unresolveReviewThread': {
      const to = one.threads.find((each) => each.id === thread)!;
      to.settled = field === 'resolveReviewThread';
      return done({ thread: { isResolved: to.settled } });
    }
    case 'addPullRequestReview': {
      if (one.author === state.viewer) return refusal(field, 'Can not approve your own pull request');
      const review: FakeReview = { id: `RV_${next()}`, author: state.viewer, at: state.at, body: String(input.body), state: input.event === 'APPROVE' ? 'APPROVED' : 'CHANGES_REQUESTED', commit: String(input.commitOID) };
      one.reviews.push(review);
      one.review = review.state;
      return done({ pullRequestReview: { id: review.id, state: review.state, commit: { oid: review.commit }, pullRequest: { headRefOid: one.head } } });
    }
    case 'updatePullRequest':
      if (typeof input.title === 'string') one.title = input.title;
      if (typeof input.body === 'string') one.body = input.body;
      if (typeof input.baseRefName === 'string') one.base = input.baseRefName;
      return done({ pullRequest: { id } });
    case 'addLabelsToLabelable':
      one.labels = [...new Set([...one.labels, ...(input.labelIds as string[]).map((label) => label.slice(3))])];
      return done();
    case 'removeLabelsFromLabelable':
      one.labels = one.labels.filter((label) => !(input.labelIds as string[]).includes(`LA_${label}`));
      return done();
    case 'requestReviewsByLogin':
      one.reviewers = input.userLogins as string[];
      return done();
    case 'markPullRequestReadyForReview':
    case 'convertPullRequestToDraft':
      one.draft = field === 'convertPullRequestToDraft';
      return done({ pullRequest: { isDraft: one.draft } });
    case 'closePullRequest':
      one.state = 'CLOSED';
      return done({ pullRequest: { state: one.state } });
    case 'reopenPullRequest':
      one.state = 'OPEN';
      return done({ pullRequest: { state: one.state } });
    default:
      return refusal(field, `the stand-in knows no ${field}`);
  }
}

/** What `gh` would answer; an act changes `state`. */
export function answer(state: FakeState, argv: readonly string[], input: string): FakeAnswer {
  if (argv[0] === '--version') return { code: 0, stdout: 'gh version 2.97.0 (stand-in)\n', stderr: '' };
  if (argv[0] !== 'api') return fails(`the stand-in gh knows no ${argv.join(' ')}\n`);
  if (state.mode === 'signed_out') return fails('To get started with GitHub CLI, please run:  gh auth login\n', 4);
  if (state.mode === 'offline') return fails('error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n');
  if (argv[1] === 'graphql') {
    const asked = JSON.parse(input) as { query: string; variables: Json };
    if (asked.query.startsWith('query')) return query(state, asked.query, asked.variables);
    const { lose } = state;
    state.lose = 'nothing';
    if (lose === 'request') return fails('gh: Something went wrong while executing your query. (HTTP 502)\n');
    const said = mutate(state, asked.query, asked.variables);
    return lose === 'answer' ? fails('gh: Something went wrong while executing your query. (HTTP 502)\n') : said;
  }
  const path = argv.find((each) => each.startsWith('repos/')) ?? '';
  const files = /^repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/files\?per_page=100&page=(\d+)$/.exec(path);
  if (files !== null) {
    const found = find(state, files[1], files[2]);
    const one = found?.repo.pulls.find(({ number }) => number === Number(files[3]));
    if (one === undefined) return fails('gh: Not Found (HTTP 404)\n', 1, JSON.stringify({ message: 'Not Found', status: '404' }));
    const from = (Number(files[4]) - 1) * 100;
    return { code: 0, stdout: JSON.stringify(one.files.slice(from, from + 100).map((file) => ({ filename: file.path, previous_filename: file.was, status: file.status ?? 'modified', additions: file.additions, deletions: file.deletions, patch: file.patch }))), stderr: '' };
  }
  const log = /^repos\/[^/]+\/[^/]+\/actions\/jobs\/(\d+)\/logs$/.exec(path);
  const text = log === null ? undefined : state.logs[log[1]!];
  if (text?.includes('\u001B') === true && !argv.includes('--allow-escape-sequences')) return fails('the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway\n');
  return text === undefined ? fails('gh: Not Found (HTTP 404)\n', 1, JSON.stringify({ message: 'Not Found', status: '404' })) : { code: 0, stdout: text, stderr: '' };
}

/** The executable `gh` of an app run: this file, run by the `node` named, over a directory's state. */
export const ghScript = (node: string, file: string, directory: string): string => `#!/bin/sh\nexec '${node}' --experimental-strip-types --disable-warning=ExperimentalWarning '${file}' '${directory}' "$@"\n`;

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [directory, ...argv] = process.argv.slice(2) as [string, ...string[]];
  const input = argv.includes('--input') ? readFileSync(0, 'utf8') : '';
  const lock = join(directory, 'lock');
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      pause(5);
    }
  }
  try {
    const file = join(directory, 'state.json');
    const state = JSON.parse(readFileSync(file, 'utf8')) as FakeState;
    const said = answer(state, argv, input);
    writeFileSync(file, JSON.stringify(state));
    appendFileSync(join(directory, 'calls.log'), `${JSON.stringify({ argv, input })}\n`);
    process.stdout.write(said.stdout);
    process.stderr.write(said.stderr);
    process.exitCode = said.code;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
