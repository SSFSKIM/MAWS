// The words of the pull request surfaces (docs/doperpowers/specs/2026-12-22-pull-requests-design.md; the approved
// drawing, mockups/pull-requests.html).
import type { MergeMethod, PullAccountState, PullOutcome, PullState, PullTell, PullTrouble } from '@shared/ipc/schema/pulls';

const sentence = (words: string): string => (/[.!?]$/.test(words) ? words : `${words}.`);
const some = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const nameOf = (pull: { repository: string; number: number }): string => `${pull.repository.slice(pull.repository.indexOf('/') + 1)} #${pull.number}`;
export const short = (oid: string): string => oid.slice(0, 7);

/** A row's mark: the pull request of its session that is open, or how many are. */
export const markWords = (pulls: readonly { repository: string; number: number }[], state: 'open' | 'draft'): string =>
  pulls.length === 1 ? `Pull request ${nameOf(pulls[0]!)}, ${state}` : `${pulls.length} open pull requests`;

const METHOD: Record<MergeMethod, string> = { merge: 'Merge', squash: 'Squash and merge', rebase: 'Rebase and merge' };

export const PULLS = {
  page: 'Pull requests',
  open: 'Open',
  finished: 'Finished',
  which: 'Which pull requests',
  search: 'Search',
  searchLabel: 'Search pull requests',
  refresh: 'Read again',
  groups: { ready: 'Ready to merge', settle: 'Something to settle', waiting: 'Checks running or draft', finished: 'Finished' },
  nothing: 'Nothing open.',
  nothingFinished: 'Nothing finished lately.',
  noMatch: 'No pull request matches.',
  noProjects: 'No project here is on GitHub.',
  reading: 'Reading GitHub…',
  more: (names: readonly string[]) => `${names.join(', ')}: more are open than are listed here.`,
  refused: (repository: string, detail: string) => `${repository} was not read. ${detail}`,
  state: { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' } satisfies Record<PullState, string>,
  select: (title: string) => `Select ${title}`,
  selected: (count: number) => `${count} selected`,
  mergeReady: 'Merge the ready ones',
  close: 'Close',
  cancel: 'Cancel',
  merge: 'Merge',
  goToSession: 'Go to session',
  why: {
    ready: 'Ready to merge',
    merged: 'Merged',
    closed: 'Closed',
    draft: 'Draft',
    queued: 'In the merge queue',
    armed: 'Merges when checks pass',
    partial: 'Not read whole',
    conflict: (base: string) => `Conflicts with ${base}`,
    behind: (base: string) => `Behind ${base}`,
    failing: 'Checks failing',
    optional: 'A check fails, not required',
    changes: 'Changes asked for',
    review: 'Waits for a review',
    computing: 'GitHub is checking',
    running: 'Checks running',
    unsettled: (count: number) => `${some(count, 'comment')} open`,
    blocked: 'Held by a rule',
    forbidden: 'You cannot merge here',
  },
} as const;

export const VIEW = {
  kind: 'Pull request',
  region: (name: string) => `Pull request ${name}`,
  close: 'Close',
  onGitHub: 'Open on GitHub',
  more: 'More',
  by: 'by',
  commit: 'commit',
  updated: (age: string) => (age === '' ? '' : `updated ${age}`),
  asOf: (time: string) => `As of ${time}.`,
  tryAgain: 'Try again',
  fresh: (count: number | null) => (count === null ? 'The commits were replaced since you opened this.' : `${some(count, 'new commit')} since you opened this.`),
  showThem: 'Show them',
  sendToSession: 'Send to session',
  read: 'Read',
  checks: {
    failed: (failed: number, all: number) => `${failed} of ${some(all, 'check')} failed`,
    notRequired: 'Not required, so it does not stop a merge.',
    running: 'Checks are running',
    done: (done: number, all: number) => `${done} of ${all} done`,
    passed: (all: number) => (all === 1 ? 'The check passes' : `All ${all} checks pass`),
    none: 'No checks',
    unread: 'Not every check could be read',
  },
  conflicts: {
    none: (base: string) => `No conflicts with ${base}`,
    some: (base: string) => `Conflicts with ${base}`,
    why: 'The same files changed there since.',
    computing: 'GitHub is still looking for conflicts',
  },
  behind: (base: string) => `Behind ${base}`,
  behindWhy: (base: string) => `${base} must be merged into it first.`,
  review: { required: 'Waits for a review', changes: 'A review asked for changes' },
  unsettled: (count: number) => `${some(count, 'comment')} not settled`,
  settleFree: 'It does not stop a merge.',
  settleFirst: 'They must be settled before a merge.',
  gate: {
    label: 'Can it be merged?',
    ready: (base: string) => `Ready to merge into ${base}.`,
    computing: 'GitHub is still working out whether this can be merged.',
    partial: 'A part of GitHub’s answer is missing, so it cannot be merged from here yet.',
    notReady: 'Not ready to merge.',
    held: 'A rule of this branch holds it back.',
    draft: 'A draft cannot be merged yet.',
    forbidden: 'You cannot merge in this repository.',
    armed: 'It merges by itself once its checks pass.',
    queued: (position: number | null) => (position === null ? 'It is in the merge queue.' : `It is number ${position} in the merge queue.`),
    later: (count: number) => `${some(count, 'commit')} came since.`,
    merged: (base: string) => `Merged into ${base}`,
    closed: 'Closed without merging',
    fresh: 'Look at the new commits first',
  },
  ways: 'Ways to merge',
  method: METHOD,
  arm: 'Merge when checks pass',
  queue: 'Add to the merge queue',
  callOff: 'Call it off',
  leaveQueue: 'Take it out',
  markReady: 'Mark ready',
  reopen: 'Reopen',
  tabs: { over: 'Overview', talk: 'Conversation', checks: 'Checks', files: 'Files' },
  tabsLabel: 'Parts of the pull request',
  noBody: 'No description.',
  noTalk: 'No comments yet.',
  noChecks: 'No checks ran on this commit.',
  olderTalk: 'Older comments are on GitHub.',
  someone: 'Someone',
  settled: 'Settled',
  outdated: 'On an older version',
  markSettled: 'Mark settled',
  unsettle: 'Open again',
  reply: 'Reply',
  showSettled: (path: string) => `Settled comment on ${path}`,
  at: (path: string, line: number | null) => (line === null ? path : `${path}, line ${line}`),
  moreReplies: (count: number) => `${some(count, 'more reply', 'more replies')} on GitHub`,
  verdicts: { approved: 'approved', changes: 'asked for changes', commented: 'commented', dismissed: 'was dismissed' },
  required: 'Required',
  checkState: { failed: 'Failed', running: 'Running', passed: 'Passed', skipped: 'Skipped' },
  log: 'Log',
  hideLog: 'Hide log',
  logOf: (name: string) => `Log of ${name}`,
  logCut: 'Its end. The rest is on GitHub.',
  details: 'Details',
  files: (count: number) => some(count, 'file'),
  openOne: 'Open one if you need to look at it.',
  filesMoved: 'These files belong to newer commits.',
  moreFiles: (count: number) => `and ${count} more on GitHub`,
  notDrawn: 'GitHub gives no lines for this file.',
  tooLong: 'This file’s changes are too long to show here.',
  wasPath: (path: string) => `was ${path}`,
  picture: (name: string) => (name === 'Picture' ? name : `Picture: ${name}`),
  pictureReading: 'Picture',
  say: 'Write about this pull request…',
  sayLabel: 'Write about this pull request',
  replyLabel: 'Reply',
  replyField: 'Write a reply…',
  post: 'Post on GitHub',
  posting: 'Posting',
  inBox: 'It is in the message box. Edit it, then send.',
  guess: 'Works on this branch',
  here: 'This tab’s session',
  noSession: 'No session',
} as const;

/** "What changes" (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md). */
export const ACCOUNT = {
  title: 'What changes',
  offer: 'A short account in plain words, written by Claude.',
  writing: 'Reading the change and writing. It goes on if you leave.',
  stop: 'Stop',
  again: 'Write it again',
  old: (oid: string) => `Out of date. It tells of commit ${short(oid)}, not the one shown.`,
  oldBase: (base: string) => `Out of date. It was compared with ${base}.`,
  oldFresh: 'Out of date. New commits arrived: show them to write it again.',
  failed: (why: string) => `Couldn’t write it. ${sentence(why)}`,
  missing: (why: string) => `This Mac writes it, and Claude Code is not ready here. ${sentence(why)}`,
  when: 'When',
  before: 'Before',
  now: 'Now',
  same: 'Stays the same:',
  by: (time: string) => `Written by a model from the description and the changed lines, ${time}. It can be wrong.`,
  descriptionCut: 'Only the start of the description was read.',
  unread: (count: number) => `Not read in full: ${some(count, 'file')}`,
  unreadMore: (count: number) => `and ${count} more`,
} as const;
export function accountTrouble({ why, detail }: NonNullable<PullAccountState['failed']>): string {
  switch (why) {
    case 'engine_missing': return `Claude Code is not ready on this Mac. ${detail ?? ''}`.trim();
    case 'relay': return `This Mac’s sessions go through ClaudeUsage, and it does not answer. ${detail ?? ''}`.trim();
    case 'github': return `GitHub was not read. ${detail ?? ''}`.trim();
    case 'moved': return 'New commits arrived meanwhile. Look at them first';
    case 'engine': return detail ?? 'Claude Code ended without an answer';
    case 'unreadable': return 'The model’s answer was not one that can be shown';
    case 'timeout': return 'No answer came within three minutes';
  }
}

export const MENU = {
  edit: 'Edit title and description…',
  labels: 'Labels…',
  reviewers: 'Reviewers…',
  base: 'Base branch…',
  review: 'Approve or request changes…',
  draft: 'Make it a draft',
  ready: 'Mark ready',
  worktree: 'Open in a new worktree',
  tell: 'Tell the session about changes',
  close: 'Close pull request',
  reopen: 'Reopen pull request',
  copyLink: 'Copy link',
  github: 'Open on GitHub',
} as const;

export const SHEET = {
  mergeTitle: (how: string, name: string, base: string) => `${how} ${name} into ${base}?`,
  mergeWhat: 'This merges commit',
  queueWhat: 'This puts it into the merge queue at commit',
  mergeWhich: ', the one shown here. If newer commits arrive first, nothing is merged.',
  queueWhich: ', the one shown here. If newer commits arrive first, it is not added.',
  unsettled: (count: number) => (count === 1 ? 'One comment is not settled.' : `${count} comments are not settled.`),
  failing: (names: readonly string[]) => `${names.join(', ')} ${names.length === 1 ? 'fails' : 'fail'}, and ${names.length === 1 ? 'is' : 'are'} not required.`,
  armTitle: (name: string, base: string) => `Merge ${name} into ${base} when its checks pass?`,
  armWhat: (how: string) => `${how}, by GitHub, as soon as every required check passes. It covers commits pushed later too, not only`,
  armQueueWhat: 'GitHub puts it into the merge queue as soon as every required check passes. It covers commits pushed later too, not only',
  armConfirm: 'Merge when checks pass',
  mergeSeveral: (count: number) => `Merge ${some(count, 'pull request')}?`,
  mergeSeveralWhat: 'Each is merged at the commit shown here. One that changed meanwhile is skipped.',
  left: (count: number) => `${count} of those selected ${count === 1 ? 'is' : 'are'} not ready and ${count === 1 ? 'stays' : 'stay'} as ${count === 1 ? 'it is' : 'they are'}.`,
  closeSeveral: (count: number) => `Close ${some(count, 'pull request')}?`,
  closeSeveralWhat: 'Nothing is merged. Each can be reopened.',
  into: (base: string) => `into ${base}`,
  queueFor: (base: string) => `${VIEW.queue} for ${base}`,
  results: 'What happened',
  done: 'Done',
  editTitle: 'Edit title and description',
  title: 'Title',
  description: 'Description',
  save: 'Save',
  labelsTitle: 'Labels',
  reviewersTitle: 'Reviewers',
  baseTitle: 'Base branch',
  find: 'Find',
  noChoice: 'Nothing found.',
  reviewTitle: (name: string) => `Review ${name}`,
  reviewWhat: 'It applies to commit',
  approve: 'Approve',
  changes: 'Request changes',
  comment: 'Comment',
  commentNeeded: 'Say what should change.',
  beside: 'The pull request opened',
  whichSession: 'Send to which session?',
  tellTitle: 'Tell which session about changes?',
  noSessions: 'No session matches.',
  trustTitle: 'Open this work here?',
  trustWhat: (from: string) => `It comes from ${from}. In a worktree here, its hooks and settings can run commands on this Mac. Open it only if you trust this work.`,
  trustCommit: 'Your answer is for commit',
  trust: 'Trust and open',
} as const;

const TROUBLE: Record<PullTrouble['kind'], (trouble: PullTrouble) => string> = {
  shell_unread: () => 'MAWS is still reading your shell’s settings. This shows once it has.',
  gh_missing: () => 'GitHub’s command-line tool, gh, is not installed on this Mac. Install it, then run gh auth login in a terminal.',
  signed_out: () => 'gh is not signed in to GitHub. Run gh auth login in a terminal.',
  no_access: ({ detail }) => `Your GitHub account cannot see this. ${detail}`,
  offline: () => 'GitHub could not be reached.',
  allowance: () => 'Reading rests, since little of this hour’s allowance on GitHub is left.',
  failed: ({ detail }) => `GitHub did not answer as expected. ${detail}`,
};
export const troubleWords = (trouble: PullTrouble): string => TROUBLE[trouble.kind](trouble);

/** What an act that did not end well says of itself; null for one that is done. */
export function outcomeWords({ result, reason, detail, commit }: PullOutcome): string | null {
  const said = detail === null ? '' : ` ${sentence(detail)}`;
  switch (reason) {
    case 'head_moved': return 'Nothing done: new commits arrived. Look at them first.';
    case 'base_moved': return 'Nothing done: its base branch changed. Look at it first.';
    case 'queue_moved': return 'Nothing done: how this branch takes merges has changed. Look at it again.';
    case 'reviewers_unread': return 'Nothing done: GitHub did not say who all is asked now, so nobody can be taken off from here.';
    case 'text_moved': return 'Not saved: someone else changed the words meanwhile.';
    case 'not_ready': return 'Not merged: GitHub no longer says it is ready.';
    case 'nothing_to_wait_for': return 'Nothing to wait for: no required check holds it back. Merge it now, or wait for the others.';
    case 'no_method': return 'Not merged: this branch does not allow that way of merging.';
    case 'not_open': return 'Nothing done: it is no longer open.';
    case 'mine': return 'GitHub does not take a review of your own pull request.';
    case 'landed_earlier': return `Your review landed on the previous commit${commit === null ? '' : `, ${short(commit)}`}. New commits arrived as it was sent.`;
    case 'not_found': return 'Nothing done: GitHub no longer has it.';
    case 'trouble': return result === 'untried' ? `Not tried.${said}` : `Nothing was sent.${said}`;
    case null:
      if (result === 'refused') return `GitHub refused it.${said}`;
      if (result === 'unknown') return 'GitHub did not say whether it went through. Look at it before you try again.';
      if (result === 'untried') return `Not tried.${said}`;
      return null;
  }
}

export const RESULT: Record<PullOutcome['result'], string> = { done: 'Done', refused: 'Refused', skipped: 'Skipped', unknown: 'Not known', untried: 'Not tried' };
export const EFFECT: Record<NonNullable<PullOutcome['effect']>, string> = { merged: 'Merged', queued: 'In the merge queue', armed: 'Merges when its checks pass' };
/** `queued`: those that went into the queue, which are not merged yet. */
export const bulkWords = (act: 'merge' | 'close', done: number, queued = 0): string =>
  [done > 0 ? `${some(done, 'pull request')} ${act === 'merge' ? 'merged' : 'closed'}.` : null, queued > 0 ? `${some(queued, 'pull request')} in the merge queue.` : null].filter((each) => each !== null).join(' ');

export const TOLD = {
  merged: (name: string, base: string) => `${name} merged into ${base}.`,
  queued: (name: string) => `${name} is in the merge queue.`,
  armed: 'It will merge by itself once the checks pass.',
  disarmed: 'It no longer merges by itself.',
  posted: 'Posted on GitHub.',
  settled: 'Settled on GitHub too.',
  closed: 'Closed. You can reopen it.',
  reopened: 'Open again.',
  saved: 'Saved on GitHub.',
  reviewed: { approve: 'Approved.', changes: 'Changes requested.' },
  copied: 'Link copied.',
  telling: (title: string) => `“${title}” is told when checks finish, a conflict appears or a comment arrives.`,
  notTelling: 'The session is no longer told.',
  archived: 'Its session is archived. Reopen it to send this.',
  reopenSession: 'Reopen',
  noFolder: 'This repository is not on this Mac.',
  worktreeFailed: (detail: string | null) => `The worktree was not made.${detail === null ? '' : ` ${sentence(detail)}`}`,
} as const;

export const STOPPED: Record<NonNullable<PullTell['stopped']>, string> = {
  cap: 'Stopped after ten messages nobody looked at.',
  session: 'Stopped: the session was stopped, completed or archived.',
  over: 'Stopped: the pull request is merged or closed.',
  delivery: 'Stopped: one message may not have arrived.',
};
