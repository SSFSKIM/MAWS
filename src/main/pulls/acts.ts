// What a person does to a pull request, sent to GitHub once (docs/doperpowers/specs/2026-12-22-pull-requests-design.md,
// Binding 1 to 3). Every act reads afresh what it rests on and says so where the pull request is no longer as it was
// shown. A merge carries the shown commit, which GitHub holds it to; a review cannot be held, so the commit it landed on
// is read from GitHub's own answer. A merge is sent only where GitHub's verdict for that commit is that it may be: the
// mutation itself would let an administrator past a rule, and MAWS never asks for that. An answer that never came is
// told as not known, after one more read, and nothing is sent again by itself.
//
// A question about one or several is frozen when it is asked, answers once, and ends each of its pull requests alone.
import { randomUUID } from 'node:crypto';
import { pullKey, type PullRef } from '@shared/graph/pull-request';
import type { MergeMethod, PullAct, PullOutcome, PullQuestion, PullReason, PullTrouble } from '@shared/ipc/schema/pulls';
import { record, type Gh, type GraphEnd } from './gh';
import { GITHUB_METHOD, methodsOf, missingOf, partialOf, reviewersOf, rollupOf, verdictOf } from './parse';
import { labelIdsQuery, MUTATIONS, STANDING_QUERY, THREAD_QUERY, variablesOf } from './queries';
import { pullIn } from './service';

export const QUESTION_MS = 10 * 60_000;
type Node = Record<string, unknown>;
type Shown = PullRef & { head: string; base: string };
type Merged = Shown & { method: MergeMethod; queue: boolean };
type Ending = Pick<PullOutcome, 'result'> & Partial<Pick<PullOutcome, 'reason' | 'detail' | 'commit' | 'effect'>>;
type Standing = { id: string; repository: Node; pull: Node; partial: boolean };
/** Told apart from a refusal by the question that runs several: these end the rest of it. */
const ENDS_ALL: ReadonlySet<PullTrouble['kind']> = new Set(['shell_unread', 'gh_missing', 'signed_out', 'offline', 'allowance']);

export interface PullActsDeps {
  gh: Pick<Gh, 'act'>;
  ended(pulls: readonly PullRef[]): void; // an act on them ended, or found them changed: what is held of them is old
  posted?(pull: PullRef, id: string | null, since: number): void; // words went up from here: GitHub's id of them, or null where its answer never came
  now?(): number;
}

export class QuestionGone extends Error {}

export class PullActs {
  private readonly now: () => number;
  private readonly questions = new Map<string, { question: PullQuestion; until: number }>();
  private readonly turns = new Map<string, Promise<unknown>>(); // one act at a time on one pull request

  constructor(private readonly deps: PullActsDeps) {
    this.now = deps.now ?? Date.now;
  }

  ask(question: PullQuestion): { token: string; expiresAt: string } {
    const now = this.now();
    for (const [token, { until }] of this.questions) if (until <= now) this.questions.delete(token);
    const pulls = [...new Map(question.pulls.map((pull) => [pullKey(pull), structuredClone(pull)])).values()];
    const token = randomUUID();
    const until = now + QUESTION_MS;
    this.questions.set(token, { question: { ...question, pulls } as PullQuestion, until });
    return { token, expiresAt: new Date(until).toISOString() };
  }

  async answer(token: string): Promise<PullOutcome[]> {
    const asked = this.questions.get(token);
    this.questions.delete(token);
    if (asked === undefined || asked.until <= this.now()) throw new QuestionGone('This question is no longer open. Ask again.');
    const { question } = asked;
    const outcomes: PullOutcome[] = [];
    const touched: PullRef[] = [];
    let stopped: PullTrouble | null = null;
    for (const pull of question.pulls) {
      if (stopped !== null) {
        outcomes.push(outcome(pull, { result: 'untried', reason: 'trouble', detail: stopped.detail }));
        continue;
      }
      const end = await this.inTurn(pull, () => (question.act === 'close' ? this.closeShown(pull) : this.merge(pull as Merged, question.act === 'arm')));
      if (!('trouble' in end)) touched.push(pull);
      if ('trouble' in end) {
        if (ENDS_ALL.has(end.trouble.kind)) stopped = end.trouble;
        outcomes.push(outcome(pull, ended(end)));
      } else outcomes.push(outcome(pull, end));
    }
    if (touched.length > 0) this.deps.ended(touched); // once for all of them, so the list is read once
    return outcomes;
  }

  async act(act: PullAct): Promise<PullOutcome> {
    const end = await this.inTurn(act.pull, () => this.one(act));
    if (!('trouble' in end)) this.deps.ended([act.pull]);
    return outcome(act.pull, 'trouble' in end ? ended(end) : end);
  }

  /** Whether an act on it is under way, so what GitHub holds may be this Mac's own words before their id is known. */
  acting = (pull: PullRef): boolean => this.turns.has(pullKey(pull));

  // ---- one act -------------------------------------------------------------------------------------------------------

  private async one(act: PullAct): Promise<Ending | Stopped> {
    if (act.act === 'reply' || act.act === 'settle') {
      const thread = await this.deps.gh.act(THREAD_QUERY, { thread: act.thread });
      if (!thread.ok) return notSent(thread.trouble);
      // a thread is the page's word: only one that hangs on this pull request is written to
      const on = record(record(thread.data.node)?.pullRequest);
      const name = record(on?.repository)?.nameWithOwner;
      if (typeof name !== 'string' || typeof on?.number !== 'number' || pullKey({ repository: name, number: on.number }) !== pullKey(act.pull)) return { result: 'refused', reason: 'not_found' };
      if (act.act === 'reply') return this.post(act.pull, MUTATIONS.reply, { pullRequestReviewThreadId: act.thread, body: act.body }, (answer) => record(answer.comment)?.id);
      return this.send(act.settled ? MUTATIONS.settle : MUTATIONS.unsettle, { threadId: act.thread });
    }
    const standing = await this.standing(act.pull);
    if ('trouble' in standing) return notSent(standing.trouble);
    const { id, pull } = standing;
    switch (act.act) {
      case 'comment':
        return this.post(act.pull, MUTATIONS.comment, { subjectId: id, body: act.body }, (answer) => record(record(answer.commentEdge)?.node)?.id);
      case 'review':
        return this.review(act, standing);
      case 'edit': {
        const lines = (text: unknown) => (typeof text === 'string' ? text.replace(/\r\n/g, '\n') : '');
        if (lines(pull.title) !== lines(act.was.title) || lines(pull.body) !== lines(act.was.body)) return { result: 'skipped', reason: 'text_moved' };
        return this.send(MUTATIONS.update, { pullRequestId: id, title: act.title, body: act.body });
      }
      case 'base':
        return this.send(MUTATIONS.update, { pullRequestId: id, baseRefName: act.base });
      case 'labels':
        return this.labels(act, id);
      case 'reviewers': {
        // GitHub adds some, or takes the whole set: to take one off, all who are asked now must be known by name
        if (act.remove.length === 0) return this.send(MUTATIONS.reviewers, { pullRequestId: id, union: true, userLogins: act.add });
        const asked = reviewersOf(pull);
        if (record(pull.reviewRequests)?.totalCount !== asked.length) return { result: 'refused', reason: 'reviewers_unread' };
        const kept = asked.filter(({ name }) => !act.remove.includes(name));
        const of = (kind: string) => kept.filter((who) => who.kind === kind).map(({ name }) => name);
        return this.send(MUTATIONS.reviewers, {
          pullRequestId: id, union: false, userLogins: [...new Set([...of('person'), ...act.add])], teamSlugs: of('team'), botLogins: of('bot').map((name) => (name.endsWith('[bot]') ? name : `${name}[bot]`)),
        });
      }
      case 'draft':
        return this.send(act.draft ? MUTATIONS.unready : MUTATIONS.ready, { pullRequestId: id });
      case 'close':
        return pull.state === 'OPEN' ? this.send(MUTATIONS.close, { pullRequestId: id }) : { result: 'skipped', reason: 'not_open' };
      case 'reopen':
        return this.send(MUTATIONS.reopen, { pullRequestId: id });
      case 'disarm':
        return pull.isInMergeQueue === true ? this.send(MUTATIONS.dequeue, { id }) : this.send(MUTATIONS.disarm, { pullRequestId: id });
    }
  }

  private async review(act: Extract<PullAct, { act: 'review' }>, { id, pull }: Standing): Promise<Ending | Stopped> {
    if (pull.state !== 'OPEN') return { result: 'skipped', reason: 'not_open' };
    if (pull.viewerDidAuthor === true) return { result: 'refused', reason: 'mine' };
    if (pull.headRefOid !== act.head) return { result: 'skipped', reason: 'head_moved' };
    const input = { pullRequestId: id, commitOID: act.head, event: act.verdict === 'approve' ? 'APPROVE' : 'REQUEST_CHANGES', body: act.body };
    let said: Node = {};
    const end = await this.post(act.pull, MUTATIONS.review, input, (answer) => record((said = answer).pullRequestReview)?.id);
    if ('trouble' in end || end.result !== 'done') return end;
    const review = record(said.pullRequestReview);
    const [commit, head] = [record(review?.commit)?.oid, record(review?.pullRequest)?.headRefOid];
    const on = typeof commit === 'string' ? commit : null;
    return typeof head === 'string' && head !== act.head ? { result: 'done', reason: 'landed_earlier', commit: on } : { result: 'done', commit: on };
  }

  private async labels(act: Extract<PullAct, { act: 'labels' }>, id: string): Promise<Ending | Stopped> {
    const names = [...new Set([...act.add, ...act.remove])];
    if (names.length === 0) return { result: 'done' };
    const { query, variables } = labelIdsQuery(act.pull.repository, names);
    const found = await this.deps.gh.act(query, variables);
    if (!found.ok) return notSent(found.trouble);
    const repository = record(found.data.repository);
    const idOf = (name: string) => record(repository?.[`l${names.indexOf(name)}`])?.id;
    const add = act.add.map(idOf);
    if (add.some((each) => typeof each !== 'string')) return { result: 'refused', reason: 'not_found' };
    const remove = act.remove.map(idOf).filter((each) => typeof each === 'string'); // one deleted since is off it already
    if (remove.length > 0) {
      const end = await this.send(MUTATIONS.removeLabels, { labelableId: id, labelIds: remove });
      if ('trouble' in end || end.result !== 'done') return end;
    }
    return add.length === 0 ? { result: 'done' } : this.send(MUTATIONS.addLabels, { labelableId: id, labelIds: add });
  }

  // ---- a question's acts ---------------------------------------------------------------------------------------------

  private async closeShown(shown: Shown): Promise<Ending | Stopped> {
    const standing = await this.standing(shown);
    if ('trouble' in standing) return notSent(standing.trouble);
    return moved(shown, standing.pull) ?? this.send(MUTATIONS.close, { pullRequestId: standing.id });
  }

  // `arm`: GitHub's own standing request, which covers what is pushed later. One whose checks all passed since the
  // question was put is merged now, at the shown commit; GitHub waits for required checks alone, so where none holds the
  // merge back there is nothing for it to wait for.
  private async merge(shown: Merged, arm: boolean): Promise<Ending | Stopped> {
    const standing = await this.standing(shown);
    if ('trouble' in standing) return notSent(standing.trouble);
    const { id, repository, pull, partial } = standing;
    const change = moved(shown, pull);
    if (change !== null) return change;
    const verdict = verdictOf(repository, pull, null, partial).state;
    const queue = pull.isMergeQueueEnabled === true;
    if (queue !== shown.queue) return { result: 'skipped', reason: 'queue_moved' };
    if (!queue && !methodsOf(repository, pull.baseRef).includes(shown.method)) return { result: 'refused', reason: 'no_method' };
    const input = { pullRequestId: id, expectedHeadOid: shown.head, ...(!queue && { mergeMethod: GITHUB_METHOD[shown.method] }) };
    if (arm && verdict !== 'ready') return partial ? { result: 'skipped', reason: 'not_ready' } : withEffect('armed', await this.send(MUTATIONS.arm, input));
    if (arm && rollupOf(pull) === 'running') return { result: 'refused', reason: 'nothing_to_wait_for' };
    if (verdict !== 'ready') return { result: 'skipped', reason: 'not_ready' };
    const end = await this.deps.gh.act(queue ? MUTATIONS.enqueue : MUTATIONS.merge, { input });
    const said = this.told(end, (answer) => {
      if (queue && record(answer.mergeQueueEntry) !== null) return { result: 'done', effect: 'queued' };
      return !queue && record(answer.pullRequest)?.state === 'MERGED' ? { result: 'done', effect: 'merged' } : { result: 'unknown' };
    });
    if ('trouble' in said || said.result !== 'unknown') return said;
    // it may have gone through: asked once more, and never sent again. Only what happened to the shown commit on the shown branch is this act's
    const after = await this.standing(shown);
    if (!('trouble' in after) && after.pull.headRefOid === shown.head && after.pull.baseRefName === shown.base) {
      if (after.pull.state === 'MERGED') return { result: 'done', effect: 'merged' };
      if (queue && after.pull.isInMergeQueue === true) return { result: 'done', effect: 'queued' };
    }
    return said;
  }

  // ---- parts ---------------------------------------------------------------------------------------------------------

  private async standing(pull: PullRef): Promise<Standing | { trouble: PullTrouble }> {
    const found = pullIn(await this.deps.gh.act(STANDING_QUERY, variablesOf(pull)));
    if ('trouble' in found) return found;
    if (typeof found.pull.id !== 'string') return { trouble: { kind: 'failed', detail: 'GitHub answered something MAWS cannot read', until: null } };
    return { id: found.pull.id, repository: found.repository, pull: found.pull, partial: partialOf(missingOf(found.pull, found.errors, { checks: false, threads: false })) };
  }

  private async send(mutation: string, input: Record<string, unknown>): Promise<Ending | Stopped> {
    return this.told(await this.deps.gh.act(mutation, { input }), () => ({ result: 'done' }));
  }

  // Words of the person's, and what GitHub calls them, so they are not told as news of someone's.
  private async post(pull: PullRef, mutation: string, input: Record<string, unknown>, idOf: (answer: Node) => unknown): Promise<Ending | Stopped> {
    const since = this.now();
    let id: unknown = null;
    const end = this.told(await this.deps.gh.act(mutation, { input }), (answer) => {
      id = idOf(answer);
      return { result: typeof id === 'string' ? 'done' : 'unknown' };
    });
    if (!('trouble' in end) && (end.result === 'done' || end.result === 'unknown')) this.deps.posted?.(pull, typeof id === 'string' ? id : null, since);
    return end;
  }

  // A mutation's end: done, refused in GitHub's words, or not known. GitHub's error stands at the mutation itself where it
  // refused; one inside its answer says only that a part of what was done could not be told.
  private told(end: GraphEnd, done: (answer: Node) => Ending): Ending | Stopped {
    if (!end.ok && end.sent === 'no') return notSent(end.trouble);
    if (!end.ok) return { result: 'unknown', detail: end.trouble.detail };
    const answer = record(Object.values(end.data).find((value) => record(value) !== null));
    if (answer !== null) return done(answer);
    const refusal = end.errors[0];
    if (refusal !== undefined && refusal.path.length > 1) return { result: 'unknown', detail: refusal.message };
    if (refusal !== undefined) return /head (?:branch was modified|sha|ref oid|commit)/i.test(refusal.message) ? { result: 'skipped', reason: 'head_moved', detail: refusal.message } : { result: 'refused', detail: refusal.message };
    return { result: 'unknown' };
  }

  private inTurn(pull: PullRef, run: () => Promise<Ending | Stopped>): Promise<Ending | Stopped> {
    const key = pullKey(pull);
    const next = (this.turns.get(key) ?? Promise.resolve()).then(run, run);
    const kept = next.catch(() => {}).finally(() => { if (this.turns.get(key) === kept) this.turns.delete(key); });
    this.turns.set(key, kept);
    return next;
  }
}

// Nothing was sent, and why.
interface Stopped { trouble: PullTrouble }
const notSent = (trouble: PullTrouble): Stopped => ({ trouble });
const withEffect = (effect: 'armed', end: Ending | Stopped): Ending | Stopped => ('trouble' in end || end.result !== 'done' ? end : { ...end, effect });
const ended = ({ trouble }: Stopped): Ending => ({ result: 'refused', reason: 'trouble', detail: trouble.detail });

// How a pull request is no longer the one a question showed; null while it is.
function moved(shown: Shown, pull: Node): Ending | null {
  if (pull.state !== 'OPEN') return { result: 'skipped', reason: 'not_open' };
  if (pull.headRefOid !== shown.head) return { result: 'skipped', reason: 'head_moved' };
  if (pull.baseRefName !== shown.base) return { result: 'skipped', reason: 'base_moved' };
  return null;
}

const outcome = ({ repository, number }: PullRef, { result, reason = null, detail = null, commit = null, effect = null }: Ending): PullOutcome => ({ repository, number, result, reason: reason as PullReason | null, detail, commit, effect });
