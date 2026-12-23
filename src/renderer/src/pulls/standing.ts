// What a pull request says at a glance: where the list puts it, and the one thing in its way. Whether it can be merged is
// GitHub's verdict and nothing here adds to it: a failing check that is not required, or a remark that is not settled,
// moves a row to "Something to settle" and leaves its merge offered in the view.
import type { PullRow, PullView } from '@shared/ipc/schema/pulls';
import { PULLS } from './copy';

export type Tone = 'good' | 'warn' | 'bad' | 'quiet' | 'info';
export type Group = 'ready' | 'settle' | 'waiting' | 'finished';
export interface Standing { group: Group; words: string; tone: Tone }

type Read = Pick<PullRow, 'state' | 'verdict' | 'checks' | 'unsettled' | 'waiting' | 'base'>;

export function standingOf(row: Read): Standing {
  const W = PULLS.why;
  const { verdict, checks, unsettled, waiting } = row;
  if (row.state === 'merged') return { group: 'finished', words: W.merged, tone: 'info' };
  if (row.state === 'closed') return { group: 'finished', words: W.closed, tone: 'quiet' };
  const settle = (words: string, tone: Tone = 'warn'): Standing => ({ group: 'settle', words, tone });
  const wait = (words: string): Standing => ({ group: 'waiting', words, tone: 'quiet' });
  if (row.state === 'draft') return wait(W.draft);
  if (waiting?.kind === 'queued') return wait(W.queued);
  if (verdict.state === 'partial') return settle(W.partial);
  if (verdict.state === 'conflict') return settle(W.conflict(row.base));
  if (verdict.failing.length > 0 || (verdict.state !== 'ready' && checks === 'failed')) return settle(W.failing, 'bad');
  if (verdict.review === 'changes') return settle(W.changes);
  if (waiting?.kind === 'armed') return wait(W.armed);
  if (verdict.state === 'computing') return wait(W.computing);
  if (checks === 'running' || verdict.running.length > 0) return wait(W.running);
  if (verdict.state === 'behind') return settle(W.behind(row.base));
  if (verdict.review === 'required') return settle(W.review);
  if (unsettled > 0) return settle(W.unsettled(unsettled));
  if (verdict.state === 'blocked') return settle(W.blocked);
  if (checks === 'failed') return settle(W.optional);
  if (verdict.state === 'forbidden') return settle(W.forbidden);
  return { group: 'ready', words: W.ready, tone: 'good' };
}

/** Of the checks: how many of each, and the failed ones first as the view lists them. */
export function countChecks(checks: PullView['checks']): { failed: PullView['checks']; running: number; done: number } {
  const failed = checks.filter(({ state }) => state === 'failed').sort((a, b) => Number(b.required) - Number(a.required));
  const running = checks.filter(({ state }) => state === 'running').length;
  return { failed, running, done: checks.length - running };
}

/** "Merge when checks pass" is GitHub's to keep: it needs a rule that holds the merge back now. */
export const canArm = ({ canArm: allowed, verdict, waiting, state }: PullView): boolean => allowed && state === 'open' && waiting === null && (verdict.state === 'blocked' || verdict.state === 'behind');
