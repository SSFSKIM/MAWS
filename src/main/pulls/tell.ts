// "Tell the session about changes" (docs/doperpowers/specs/2026-12-22-pull-requests-design.md): for each pull request it
// was switched on for, one named session of this Mac gets a short message when the checks finish, a conflict appears or
// comments arrive, in MAWS's own words with a link and nothing a stranger wrote.
//
// It reads in the background for these pull requests alone, in one request, within the reads' allowance. A change is
// told once: what was seen is written down before a message goes, and a message whose arrival is not known ends the
// telling rather than being repeated. At most one goes in five minutes, holding what came together. A session held in a
// terminal, or whose queue is paused, is left alone and told later; one that was stopped, completed or archived is never
// reopened. After ten messages with nobody looking at the session or the pull request it stops, so a session that fixes
// and fails in a loop is cut off.
//
// Whose words are told: agents here post under the login of this Mac's `gh`, as the person does on github.com, so the
// login says nothing of who wrote. Left out are what was posted from MAWS itself, by the ids GitHub answered with, and
// what came under that login while the told session had a turn running, which is taken as its own. Every other comment is
// told, and one under that login is told as posted from the account, never as anyone's.
import { readFile } from 'node:fs/promises';
import * as z from 'zod';
import { AppSessionIdSchema, type AppSessionId } from '@shared/graph/ids';
import { PullRefSchema, pullKey, pullUrl, type PullRef } from '@shared/graph/pull-request';
import { atomicWriteFile } from '@shared/fs/atomic-write';
import { pullTell } from '@shared/engine/pull-tell';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { AcquireOutcome } from '@shared/sessions/setup';
import type { PullTell } from '@shared/ipc/schema/pulls';
import type { SpineView } from '@shared/spine/view';
import { record, type Gh, type GraphError } from './gh';
import { nodesOf, rollupOf } from './parse';
import { tellQuery } from './queries';

export const EVERY_MS = 60_000;
export const APART_MS = 5 * 60_000;
export const CAP = 10;
const TRIES = 3; // of a session that will not start

const PendingSchema = z.strictObject({ checks: z.enum(['passed', 'failed']).nullable(), conflict: z.boolean(), comments: z.number().int().nonnegative(), account: z.number().int().nonnegative() }); // `account`: those of the comments from this Mac's own GitHub account
type Pending = z.infer<typeof PendingSchema>;
const NONE: Pending = { checks: null, conflict: false, comments: 0, account: 0 };
// What was last seen of it. `head` and `checks` tell a finish from one seen before; `commentsAt`, the newest remark counted
// and `last`, the ids of that second's. `unread` and the other nulls: not read yet, so what is read first is no change
const SeenSchema = z.strictObject({ head: z.string(), checks: z.enum(['failed', 'running', 'passed', 'unread']).nullable(), conflict: z.boolean().nullable(), commentsAt: z.string().nullable(), last: z.array(z.string()) });
type Seen = z.infer<typeof SeenSchema>;
// When words from the account are taken as the told session's: a turn of it, `to` null while it runs
const SpanSchema = z.strictObject({ from: z.number(), to: z.number().nullable() });
const SLACK_MS = 5_000; // GitHub's clock beside this Mac's, and its whole seconds
const MOST = 200;
const KeptSchema = PullRefSchema.extend({
  appSessionId: AppSessionIdSchema,
  stopped: z.enum(['cap', 'session', 'over', 'delivery']).nullable(),
  seen: SeenSchema.nullable(), // null until it was read once: what stood before is no change
  pending: PendingSchema,
  own: z.array(z.string()).max(MOST), // GitHub's ids of what was posted from here
  turns: z.array(SpanSchema).max(MOST),
  unlooked: z.number().int().nonnegative(), // messages since the person last looked
  sentAt: z.string().nullable(),
  sending: z.boolean(), // a message went and its arrival is not yet known
}).strict();
type Kept = z.infer<typeof KeptSchema>;
const FileSchema = z.strictObject({ version: z.literal(1), tells: z.array(KeptSchema) });

export interface PullTellsDeps {
  file: string;
  gh: Pick<Gh, 'read'>;
  view: Pick<SpineView, 'unavailable' | 'record' | 'triage' | 'engineStatuses' | 'visibleSessions' | 'on'>;
  wake(appSessionId: AppSessionId): Promise<AcquireOutcome>; // brings the session up; where a prompt of the person's waits in it, it is refused and stays
  send(appSessionId: AppSessionId, text: string): Promise<boolean>; // false: whether it arrived is not known
  acting(pull: PullRef): boolean; // an act of the person's on it is under way
  changed(tells: PullTell[]): void;
  now?(): number;
}

type Standing = 'open' | 'held' | 'gone'; // it may be told; not now; never again

export class PullTells {
  private readonly now: () => number;
  private tells = new Map<string, Kept>();
  private readonly tries = new Map<string, number>();
  private readonly ready: Promise<void>;
  private readonly offs: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly deps: PullTellsDeps) {
    this.now = deps.now ?? Date.now;
    this.ready = this.load();
    this.offs.push(
      deps.view.on('visible', (id, visible) => { if (visible) this.looked((tell) => tell.appSessionId === id); }),
      deps.view.on('engine', (id, status) => {
        this.turning(id, status);
        if (status?.exit?.reason === 'stop') this.endFor(id);
      }),
      deps.view.on('record', (id, kept) => { if (kept === null || kept.archived) this.endFor(id); }),
    );
  }

  async list(): Promise<PullTell[]> {
    await this.ready;
    return [...this.tells.values()].map(({ repository, number, appSessionId, stopped }) => ({ repository, number, appSessionId, stopped }));
  }

  /** Switches it on for one named session, or off. */
  async set(pull: PullRef, appSessionId: AppSessionId | null): Promise<PullTell[]> {
    await this.ready;
    const key = pullKey(pull);
    this.tries.delete(key);
    if (appSessionId === null) this.tells.delete(key);
    else {
      const known = this.deps.view.record(appSessionId);
      if (known === null || known.archived) throw new Error('This session cannot be told: it is not a session of this Mac, or it is archived.');
      this.tells.set(key, { ...pull, appSessionId, stopped: null, seen: null, pending: NONE, own: [], turns: [], unlooked: 0, sentAt: null, sending: false });
    }
    this.turningNow();
    await this.save();
    this.pace();
    if (appSessionId !== null) void this.round();
    return this.list();
  }

  /** The person looked at it in the app. */
  lookedAt(pull: PullRef): void {
    this.looked((tell) => pullKey(tell) === pullKey(pull));
  }

  /** Words of the person's went up from here; without GitHub's id of them, whatever came from the account meanwhile is taken as them. */
  posted(pull: PullRef, id: string | null, since: number): void {
    const tell = this.tells.get(pullKey(pull));
    if (tell === undefined) return;
    if (id !== null) tell.own = [...tell.own, id].slice(-MOST);
    else tell.turns = [{ from: since, to: this.now() }, ...tell.turns].slice(-MOST); // the running one, if any, stays last
    this.saveLater();
  }

  // The turns of the told sessions, by which words from the account are taken as theirs.
  private turning(id: AppSessionId, status: Pick<EngineSessionStatus, 'turn'> | null): void {
    let news = false;
    for (const tell of this.tells.values()) {
      if (tell.appSessionId !== id || tell.stopped !== null) continue;
      const from = status?.turn == null ? null : Date.parse(status.turn.startedAt);
      const running = tell.turns.at(-1)?.to === null ? tell.turns.at(-1)! : null;
      if ((running?.from ?? null) === from) continue;
      if (running !== null) running.to = this.now();
      if (from !== null && !Number.isNaN(from)) tell.turns = [...tell.turns, { from, to: null }].slice(-MOST);
      news = true;
    }
    if (news) this.saveLater();
  }

  private turningNow(): void {
    const statuses = this.deps.view.engineStatuses();
    for (const id of new Set(this.active().map(({ appSessionId }) => appSessionId))) this.turning(id, statuses.find((status) => status.appSessionId === id) ?? null);
  }

  private saveLater(): void {
    this.save().catch((error: unknown) => console.warn('[pulls] what a session is told could not be written down', error));
  }

  private looked(which: (tell: Kept) => boolean): void {
    const seen = this.active().filter((tell) => tell.unlooked > 0 && which(tell));
    for (const tell of seen) tell.unlooked = 0;
    if (seen.length > 0) this.saveLater();
  }

  private endFor(id: AppSessionId): void {
    const ended = [...this.tells.values()].filter((tell) => tell.appSessionId === id && tell.stopped === null);
    for (const tell of ended) tell.stopped = 'session';
    if (ended.length > 0) this.saveLater();
  }

  // Whether it is still what the person asked for: switched off, or on for another session, it is another one or none.
  private current = (tell: Kept): boolean => !this.closed && tell.stopped === null && this.tells.get(pullKey(tell)) === tell;

  private active = (): Kept[] => [...this.tells.values()].filter(({ stopped }) => stopped === null);

  // One round: read what they are now, note what changed, and tell what is due. Never two at once.
  round(): Promise<void> {
    this.running ??= this.go().catch((error: unknown) => console.warn('[pulls] telling sessions failed', error)).finally(() => { this.running = null; });
    return this.running;
  }

  private async go(): Promise<void> {
    await this.ready;
    const asked = this.active();
    if (asked.length === 0 || this.closed) return;
    this.turningNow();
    const { query, variables } = tellQuery(asked);
    const end = await this.deps.gh.read(query, variables);
    if (!end.ok) return; // what changed meanwhile is seen by the next read
    const viewer = record(end.data.viewer)?.login;
    asked.forEach((tell, i) => {
      const pull = record(record(end.data[`r${i}`])?.pullRequest);
      // while the person's own act is under way its words may be here before their id is: the next round sees both
      if (pull !== null && this.current(tell) && !this.deps.acting(tell)) note(tell, pull, typeof viewer === 'string' ? viewer : null, end.errors.filter(({ path }) => path[0] === `r${i}`));
    });
    await this.save();
    for (const tell of asked) if (this.current(tell)) await this.deliver(tell);
  }

  private standing(tell: Kept): Standing {
    const { view } = this.deps;
    if (view.unavailable() !== null) return 'held'; // nothing is known of any session yet
    const kept = view.record(tell.appSessionId);
    if (kept === null || kept.archived || view.triage(tell.appSessionId)?.state === 'completed') return 'gone';
    if (kept.holder.kind === 'terminal' || kept.holder.kind === 'background_job' || (kept.holder.kind === 'self' && kept.holder.contestedBy !== undefined)) return 'held';
    const engine = view.engineStatuses().find((status) => status.appSessionId === tell.appSessionId);
    if (engine?.exit?.reason === 'stop' || engine?.exit?.reason === 'archive') return 'gone';
    return engine !== undefined && (engine.queue.paused || engine.process === 'exiting' || engine.exit?.reason === 'crash') ? 'held' : 'open';
  }

  private async deliver(tell: Kept): Promise<void> {
    const now = this.now();
    const { pending, sentAt, unlooked } = tell;
    if ((pending.checks === null && !pending.conflict && pending.comments === 0)) return;
    if (tell.sentAt !== null && now - Date.parse(tell.sentAt) < APART_MS) return;
    const standing = this.standing(tell);
    if (standing === 'gone') return this.stop(tell, 'session');
    if (standing === 'held') return;
    if (this.deps.view.visibleSessions().includes(tell.appSessionId)) tell.unlooked = 0;
    if (tell.unlooked >= CAP) return this.stop(tell, 'cap');
    const key = pullKey(tell);
    const ready = await this.deps.wake(tell.appSessionId).catch(() => null);
    if (!this.current(tell)) return;
    if (ready?.status === 'refused' && ready.reason === 'busy') return; // a prompt of the person's waits there, or something of theirs is under way
    if (ready?.status !== 'ready') {
      // nothing went: it needs an answer of the person's, or it did not start. Asked again a few times, then left alone
      const tries = (this.tries.get(key) ?? 0) + 1;
      this.tries.set(key, tries);
      if (ready?.status === 'archived' || tries >= TRIES) await this.stop(tell, 'session');
      return;
    }
    this.tries.delete(key);
    if (this.standing(tell) !== 'open') return; // it was stopped or paused while it woke
    // written down before it goes: a message is never sent twice, whatever becomes of this process
    Object.assign(tell, { pending: NONE, sentAt: new Date(now).toISOString(), unlooked: tell.unlooked + 1, sending: true });
    await this.save();
    // what the person did while it was written down counts: nothing went yet, so it is taken back
    if (!this.current(tell) || this.standing(tell) !== 'open') {
      Object.assign(tell, { pending, sentAt, unlooked, sending: false });
      return void (await this.save());
    }
    const arrived = await this.deps.send(tell.appSessionId, words(tell, pending)).catch(() => false);
    if (this.closed) return; // the mark stands: whether it arrived is not known
    tell.sending = false;
    if (!arrived) return this.stop(tell, 'delivery');
    await this.save();
  }

  private stop(tell: Kept, why: NonNullable<Kept['stopped']>): Promise<void> {
    tell.stopped = why;
    return this.save();
  }

  private async load(): Promise<void> {
    try {
      const read = FileSchema.parse(JSON.parse(await readFile(this.deps.file, 'utf8')));
      this.tells = new Map(read.tells.map((tell) => [pullKey(tell), tell.sending ? { ...tell, sending: false, stopped: tell.stopped ?? 'delivery' } : tell]));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[pulls] which sessions are told could not be read; none is', error);
    }
    this.pace();
  }

  private save(): Promise<void> {
    const text = JSON.stringify({ version: 1, tells: [...this.tells.values()] });
    this.writing = this.writing.catch(() => {}).then(() => atomicWriteFile(this.deps.file, text));
    void this.list().then((tells) => this.deps.changed(tells));
    this.pace();
    return this.writing;
  }

  // The clock runs only while something is told.
  private pace(): void {
    const wanted = !this.closed && this.active().length > 0;
    if (wanted && this.timer === null) this.timer = setInterval(() => void this.round(), EVERY_MS);
    else if (!wanted && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const off of this.offs) off();
    this.pace();
    await this.writing.catch(() => {});
  }
}

// ---- what changed -----------------------------------------------------------------------------------------------------

function note(tell: Kept, pull: Record<string, unknown>, viewer: string | null, errors: readonly GraphError[]): void {
  // a part that was not read changes nothing of what is known of it: the next read tells
  const unread = (...parts: string[]) => parts.some((part) => (part !== 'statusCheckRollup' && record(pull[part]) === null) || errors.some(({ path }) => path.includes(part)));
  if (pull.state === 'MERGED' || pull.state === 'CLOSED') {
    tell.stopped = 'over';
    return;
  }
  const { seen } = tell;
  const [silent, blind] = [unread('comments', 'reviews', 'reviewThreads'), unread('statusCheckRollup')];
  const said = silent ? [] : [...nodesOf(pull.comments), ...nodesOf(pull.reviews), ...nodesOf(pull.reviewThreads).flatMap((thread) => nodesOf(thread.comments))];
  const at = (node: Record<string, unknown>) => String(node.submittedAt ?? node.publishedAt ?? node.createdAt ?? ''); // a review's remarks were written before they were published
  const id = (node: Record<string, unknown>) => String(node.id ?? '');
  const newest = silent ? (seen?.commentsAt ?? null) : said.reduce((last, node) => (at(node) > last ? at(node) : last), seen?.commentsAt ?? '');
  const head = String(pull.headRefOid ?? '');
  const now: Seen = {
    // a result stands with the commit it was read of
    head: blind ? (seen?.head ?? head) : head,
    checks: blind ? (seen === null ? 'unread' : seen.checks) : rollupOf(pull),
    // while GitHub works it out nothing is known to have changed
    conflict: pull.mergeable === 'CONFLICTING' ? true : pull.mergeable === 'MERGEABLE' ? false : (seen?.conflict ?? null),
    commentsAt: newest,
    last: [...new Set([...(newest === seen?.commentsAt ? seen.last : []), ...said.filter((node) => at(node) === newest).map(id)])].slice(-MOST),
  };
  tell.seen = now;
  if (seen === null) return;
  const finished = seen.checks !== 'unread' && (now.checks === 'passed' || now.checks === 'failed') && (now.head !== seen.head || now.checks !== seen.checks);
  const fromAccount = (node: Record<string, unknown>) => viewer !== null && record(node.author)?.login === viewer;
  const inTurn = (time: number) => tell.turns.some(({ from, to }) => time >= from - SLACK_MS && (to === null || time <= to + SLACK_MS));
  const { commentsAt } = seen;
  const news = commentsAt === null ? [] : said.filter((node) =>
    (at(node) > commentsAt || (at(node) === commentsAt && !seen.last.includes(id(node))))
    && !tell.own.includes(id(node))
    && !(fromAccount(node) && inTurn(Date.parse(at(node))))
    && (node.state !== 'COMMENTED' || String(node.body ?? '').trim() !== '')); // an empty review is only the frame of its remarks
  tell.pending = {
    // a new run under way, or a newer commit, takes back a finish that was not told yet
    checks: finished ? (now.checks as 'passed' | 'failed') : now.checks === 'running' || head !== seen.head ? null : tell.pending.checks,
    conflict: now.conflict === true && (tell.pending.conflict || seen.conflict === false),
    comments: tell.pending.comments + news.length,
    account: tell.pending.account + news.filter(fromAccount).length,
  };
}

export function words(pull: PullRef, { checks, conflict, comments, account }: Pending): string {
  const from = account === 0 ? '' : `, ${account === comments ? '' : `${account} of them `}posted from the GitHub account this Mac is signed in to`;
  const said = [
    checks === 'passed' ? 'its checks finished and all passed' : checks === 'failed' ? 'its checks finished and some failed' : null,
    conflict ? 'it now conflicts with its base branch' : null,
    comments > 0 ? `${comments === 1 ? 'a comment arrived' : `${comments} comments arrived`}${from}` : null,
  ].filter((each) => each !== null);
  const list = said.length === 1 ? said[0]! : `${said.slice(0, -1).join(', ')} and ${said.at(-1)!}`;
  return pullTell(`${pull.repository}#${pull.number}`, pullUrl(pull), list);
}
