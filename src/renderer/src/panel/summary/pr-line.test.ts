// The push-state row's PR line (E6 execution document, Design §6): which of its states the summary shows, from
// `scm.status` (trust, remotes, gh) and `scm.pr.state` (the PR and its checks), and the words of a PR's state.
import { describe, expect, it } from 'vitest';
import type { ScmCheck, ScmGhState, ScmPrState, ScmStatus } from '@shared/ipc/schema/scm';
import { prDetails, prLine, prStateBehind } from './pr-line';

const EARLY = '2026-10-06T10:00:00.000Z';
const LATE = '2026-10-06T10:05:00.000Z';
const READY: ScmGhState = { state: 'ready', path: '/bin/gh', version: 'gh version 2.97.0' };
const SIGNED_OUT: ScmGhState = { state: 'unauthenticated', path: '/bin/gh', version: 'gh version 2.97.0', detail: 'You are not logged into any GitHub hosts' };

const scmStatus = (over: Partial<ScmStatus> = {}): ScmStatus => ({
  directory: '/repo', repository: true, trusted: true, trustKey: '/repo', remotes: [{ name: 'origin', url: 'https://github.com/o/r.git' }],
  defaultRemote: 'origin', defaultBase: 'main', gh: READY, checkedAt: EARLY, ...over,
});
const check = (bucket: ScmCheck['bucket'], name = bucket): ScmCheck => ({ name, bucket, state: bucket.toUpperCase(), link: null, workflow: null });
type Pr = NonNullable<ScmPrState['pr']>;
const pr = (over: Partial<Pr> = {}): Pr => ({
  number: 12, url: 'https://github.com/o/r/pull/12', title: 'Panel PR', state: 'OPEN', isDraft: false, reviewDecision: null, baseRefName: 'main',
  headRefName: 'feature', mergeStateStatus: 'CLEAN', checks: { summary: 'pending', items: [check('pass'), check('pass'), check('pass'), check('pending')] }, ...over,
});
const prState = (over: Partial<ScmPrState> = {}): ScmPrState => ({ checkedAt: EARLY, branch: 'feature', gh: READY, pr: pr(), error: null, ...over });

const line = (scm: { data?: ScmStatus; error?: string }, answer: { data?: ScmPrState; error?: string } = {}) => prLine({ branch: 'feature', scm, pr: answer });

describe('the push-state row’s PR line', () => {
  it('asks for trust before anything else, also when the PR state was read before trust was withdrawn', () => {
    expect(line({ data: scmStatus({ trusted: false, gh: { state: 'missing' } }) }, { data: prState() })).toEqual({ kind: 'untrusted' });
    expect(line({ data: scmStatus() }, { data: prState({ pr: null, error: 'untrusted' }) })).toEqual({ kind: 'untrusted' });
  });

  it('reads gh from the newer of the two answers', () => {
    // signed in since scm.status was read: the newer PR state's PR shows
    expect(line({ data: scmStatus({ gh: SIGNED_OUT, checkedAt: EARLY }) }, { data: prState({ checkedAt: LATE }) })).toMatchObject({ kind: 'pr', number: 12 });
    // signed out since: the newer PR state's gh decides
    expect(line({ data: scmStatus({ checkedAt: EARLY }) }, { data: prState({ checkedAt: LATE, gh: SIGNED_OUT, pr: null, error: 'gh_unauthenticated' }) })).toEqual({ kind: 'gh_unauthenticated', detail: SIGNED_OUT.detail });
    expect(line({ data: scmStatus({ checkedAt: EARLY }) }, { data: prState({ checkedAt: LATE, gh: { state: 'missing' }, pr: null, error: 'gh_missing' }) })).toEqual({ kind: 'gh_missing' });
  });

  it('waits, and asks the PR state again, when scm.status found gh ready after the PR state found it not', () => {
    const scm = scmStatus({ checkedAt: LATE });
    const stale = prState({ checkedAt: EARLY, gh: SIGNED_OUT, pr: null, error: 'gh_unauthenticated' });
    expect(line({ data: scm }, { data: stale })).toEqual({ kind: 'hidden' });
    expect(prStateBehind(scm, stale)).toBe(true);
    expect(prStateBehind(scm, { ...stale, checkedAt: LATE })).toBe(false); // asked again: it answered later than scm.status
    expect(prStateBehind(scmStatus({ checkedAt: LATE, gh: SIGNED_OUT }), stale)).toBe(false);
    expect(prStateBehind(scm, prState())).toBe(false);
    expect(prStateBehind(scm, undefined)).toBe(false);
  });
});

describe('a PR’s state in words', () => {
  // the word cut (P44): an open PR says no state, and passed and skipped checks say nothing
  it('names a state other than open, the review decision and the checks that carry news', () => {
    expect(prDetails(pr())).toBe('1 pending');
    expect(prDetails(pr({ isDraft: true }))).toBe('Draft · 1 pending');
    expect(prDetails(pr({ state: 'MERGED', checks: { summary: 'pass', items: [check('pass')] } }))).toBe('Merged');
    expect(prDetails(pr({ state: 'CLOSED', isDraft: true }))).toBe('Closed · 1 pending');
    expect(prDetails(pr({ reviewDecision: 'CHANGES_REQUESTED' }))).toBe('Changes requested · 1 pending');
    expect(prDetails(pr({ reviewDecision: 'APPROVED' }))).toBe('Approved · 1 pending');
    expect(prDetails(pr({ reviewDecision: 'REVIEW_REQUIRED' }))).toBe('1 pending');
  });

  // P45: no checks, or checks that could not be read, say nothing
  it('counts the failed, cancelled and pending buckets in one order, and says nothing without checks to report', () => {
    const all = [check('skipping'), check('pending'), check('cancel'), check('fail'), check('fail'), check('pass')];
    expect(prDetails(pr({ checks: { summary: 'fail', items: all } }))).toBe('2 failed, 1 cancelled, 1 pending');
    expect(prDetails(pr({ checks: { summary: 'pass', items: [check('pass'), check('skipping')] } }))).toBe('');
    expect(prDetails(pr({ checks: { summary: 'none', items: [] } }))).toBe('');
    expect(prDetails(pr({ checks: { summary: 'unknown', items: [] } }))).toBe('');
  });
});
