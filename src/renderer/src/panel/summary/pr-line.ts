// The push-state row's PR line (E6 execution document, Design §6), pure: which state the row says from `scm.status`
// (trust, remotes, gh) and `scm.pr.state` (the PR and its checks), and a PR's state in words. gh is read from the newer
// of the two answers, since either can be the one asked last (a poll, a Refresh, a remount).
import type { ScmGhState, ScmPrState, ScmStatus } from '@shared/ipc/schema/scm';
import { SUMMARY_COPY } from '../copy';

// The gh line's ways out, the same in the row, the tool's header and the PR sheet: the install page, the sign-in command
// typed into a Terminal tool exactly (E6 M4's decision), and the inline links read as part of the sentence.
export const GH_INSTALL_URL = 'https://cli.github.com';
export const GH_SIGN_IN = 'gh auth login';
export const INLINE_LINK = 'rounded-sm text-accent outline-accent hover:underline focus-visible:outline-2';

export type GhUnsure = NonNullable<Extract<ScmGhState, { state: 'missing' }>['unsure']>;
export type PrLine =
  | { kind: 'hidden' } // nothing to say yet, or nothing to ask about (no remote; the first row hides on a detached head)
  | { kind: 'untrusted' }
  | { kind: 'gh_unsure'; why: GhUnsure } // whether it is there, or signed in, is not known yet
  | { kind: 'gh_missing' }
  | { kind: 'gh_unauthenticated'; detail: string }
  | { kind: 'no_pr'; branch: string }
  | { kind: 'pr'; number: number; url: string; details: string }
  | { kind: 'unavailable'; reason: string };

// A query's answer as the row holds it: its data when it has any, else its failure's message.
export interface Answer<T> {
  data?: T;
  error?: string;
}

const NOTHING_TO_ASK = new Set(['no_remote', 'not_repository', 'detached']);

// The PR state answered no earlier than scm.status (ties go to the PR state): its own trust and gh readings stand.
const current = (scm: ScmStatus, pr: ScmPrState | undefined): boolean => pr !== undefined && pr.checkedAt >= scm.checkedAt;
const newerGh = (scm: ScmStatus, pr: ScmPrState | undefined): ScmGhState => (pr && current(scm, pr) ? pr.gh : scm.gh);

export function prLine({ branch, scm, pr }: { branch: string; scm: Answer<ScmStatus>; pr: Answer<ScmPrState> }): PrLine {
  if (!scm.data) return scm.error === undefined ? { kind: 'hidden' } : { kind: 'unavailable', reason: scm.error };
  const answer = pr.data;
  if (!scm.data.trusted) return { kind: 'untrusted' };
  // trust withdrawn since scm.status was read; an older `untrusted` (trusted since) waits to be asked again (prStateBehind)
  if (answer?.error === 'untrusted') return current(scm.data, answer) ? { kind: 'untrusted' } : { kind: 'hidden' };
  if (scm.data.remotes.length === 0 || (answer?.error != null && NOTHING_TO_ASK.has(answer.error))) return { kind: 'hidden' };
  const gh = newerGh(scm.data, answer);
  if (gh.state === 'missing') return gh.unsure === undefined ? { kind: 'gh_missing' } : { kind: 'gh_unsure', why: gh.unsure };
  if (gh.state === 'unauthenticated') return { kind: 'gh_unauthenticated', detail: gh.detail };
  if (!answer) return pr.error === undefined ? { kind: 'hidden' } : { kind: 'unavailable', reason: pr.error };
  // gh is ready by the newer scm.status, and the older PR state still says it was not: it is asked again (prStateBehind)
  if (answer.error === 'gh_missing' || answer.error === 'gh_unauthenticated') return { kind: 'hidden' };
  if (answer.error !== null) return { kind: 'unavailable', reason: answer.error };
  if (answer.pr === null) return { kind: 'no_pr', branch: answer.branch ?? branch };
  return { kind: 'pr', number: answer.pr.number, url: answer.pr.url, details: prDetails(answer.pr) };
}

// The PR state was answered before scm.status, and said what scm.status no longer says: the folder was untrusted, or gh
// was not ready (a trust, an install or a sign-in happened in between). It is asked again rather than waiting for the
// next poll; the answer is newer than scm.status, so this asks once.
export function prStateBehind(scm: ScmStatus | undefined, pr: ScmPrState | undefined): boolean {
  if (scm === undefined || pr === undefined || current(scm, pr)) return false;
  return (scm.trusted && pr.error === 'untrusted') || (scm.gh.state === 'ready' && pr.gh.state !== 'ready');
}

// `Changes requested · 1 pending`: the state when it is not the normal one (Draft, Merged, Closed; the word cut, P44:
// an open PR says nothing), the review decision when it is one the owner acts on, and the checks counted by gh's buckets
// that carry news (P44: passed and skipped say nothing; P45: no checks, or checks that could not be read, say nothing).
// Empty when there is nothing to say: the card's row then reads the PR's number alone.
export function prDetails(pr: NonNullable<ScmPrState['pr']>): string {
  const words = SUMMARY_COPY.prState;
  const state = pr.state === 'MERGED' ? words.merged : pr.state === 'CLOSED' ? words.closed : pr.isDraft ? words.draft : undefined;
  const review = pr.reviewDecision === null ? undefined : SUMMARY_COPY.reviewDecision[pr.reviewDecision];
  return [state, review, checksText(pr.checks)].filter(Boolean).join(' · ');
}

const QUIET_BUCKETS: ReadonlySet<string> = new Set(['pass', 'skipping']);

function checksText({ summary, items }: NonNullable<ScmPrState['pr']>['checks']): string {
  if (summary === 'unknown') return '';
  return SUMMARY_COPY.checkBuckets
    .filter(([bucket]) => !QUIET_BUCKETS.has(bucket))
    .map(([bucket, word]) => [items.filter((item) => item.bucket === bucket).length, word] as const)
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(', ');
}
