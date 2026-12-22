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
import { readFile } from 'node:fs/promises';
import * as z from 'zod';
import { AppSessionIdSchema, type AppSessionId } from '@shared/graph/ids';
import { PullRefSchema, pullKey, pullUrl, type PullRef } from '@shared/graph/pull-request';
import { atomicWriteFile } from '@shared/fs/atomic-write';
import type { PullTell } from '@shared/ipc/schema/pulls';
import type { SpineView } from '@shared/spine/view';
import { record, type Gh } from './gh';
import { nodesOf, rollupOf } from './parse';
import { tellQuery } from './queries';

export const EVERY_MS = 60_000;
export const APART_MS = 5 * 60_000;
export const CAP = 10;
const TRIES = 3; // of a session that will not start

const PendingSchema = z.strictObject({ checks: z.enum(['passed', 'failed']).nullable(), conflict: z.boolean(), comments: z.number().int().nonnegative() });
type Pending = z.infer<typeof PendingSchema>;
const NONE: Pending = { checks: null, conflict: false, comments: 0 };
// What was last seen of it. `head` and `checks` tell a finish from one seen before; `commentsAt`, the newest remark counted
const SeenSchema = z.strictObject({ head: z.string(), checks: z.enum(['failed', 'running', 'passed']).nullable(), conflict: z.boolean(), commentsAt: z.string() });
type Seen = z.infer<typeof SeenSchema>;
const KeptSchema = PullRefSchema.extend({
  appSessionId: AppSessionIdSchema,
  stopped: z.enum(['cap', 'session', 'over', 'delivery']).nullable(),
  seen: SeenSchema.nullable(), // null until it was read once: what stood before is no change
  pending: PendingSchema,
  unlooked: z.number().int().nonnegative(), // messages since the person last looked
  sentAt: z.string().nullable(),
  sending: z.boolean(), // a message went and its arrival is not yet known
}).strict();
type Kept = z.infer<typeof KeptSchema>;
const FileSchema = z.strictObject({ version: z.literal(1), tells: z.array(KeptSchema) });

export interface PullTellsDeps {
  file: string;
  gh: Pick<Gh, 'read'>;
  view: Pick<SpineView, 'record' | 'triage' | 'engineStatuses' | 'visibleSessions' | 'on' | 'acquire'>;
  send(appSessionId: AppSessionId, text: string): Promise<boolean>; // false: whether it arrived is not known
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
      deps.view.on('engine', (id, status) => { if (status?.exit?.reason === 'stop') this.endFor(id); }),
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
      this.tells.set(key, { ...pull, appSessionId, stopped: null, seen: null, pending: NONE, unlooked: 0, sentAt: null, sending: false });
    }
    await this.save();
    this.pace();
    if (appSessionId !== null) void this.round();
    return this.list();
  }

  /** The person looked at it in the app. */
  lookedAt(pull: PullRef): void {
    this.looked((tell) => pullKey(tell) === pullKey(pull));
  }

  private looked(which: (tell: Kept) => boolean): void {
    for (const tell of this.tells.values()) if (tell.unlooked > 0 && tell.stopped === null && which(tell)) tell.unlooked = 0;
  }

  private endFor(id: AppSessionId): void {
    const ended = [...this.tells.values()].filter((tell) => tell.appSessionId === id && tell.stopped === null);
    for (const tell of ended) tell.stopped = 'session';
    if (ended.length > 0) this.save().catch((error: unknown) => console.warn('[pulls] an end could not be written down', error));
  }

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
    const { query, variables } = tellQuery(asked);
    const end = await this.deps.gh.read(query, variables);
    if (!end.ok) return; // what changed meanwhile is seen by the next read
    const viewer = record(end.data.viewer)?.login;
    asked.forEach((tell, i) => {
      const pull = record(record(end.data[`r${i}`])?.pullRequest);
      if (pull !== null && tell.stopped === null) note(tell, pull, typeof viewer === 'string' ? viewer : null);
    });
    await this.save();
    for (const tell of asked) if (!this.closed) await this.deliver(tell);
  }

  private standing(tell: Kept): Standing {
    const { view } = this.deps;
    const kept = view.record(tell.appSessionId);
    if (kept === null || kept.archived || view.triage(tell.appSessionId)?.state === 'completed') return 'gone';
    if (kept.holder.kind === 'terminal' || kept.holder.kind === 'background_job' || (kept.holder.kind === 'self' && kept.holder.contestedBy !== undefined)) return 'held';
    const engine = view.engineStatuses().find((status) => status.appSessionId === tell.appSessionId);
    if (engine?.exit?.reason === 'stop' || engine?.exit?.reason === 'archive') return 'gone';
    return engine !== undefined && (engine.queue.paused || engine.process === 'exiting' || engine.exit?.reason === 'crash') ? 'held' : 'open';
  }

  private async deliver(tell: Kept): Promise<void> {
    const now = this.now();
    const { pending } = tell;
    if (tell.stopped !== null || (pending.checks === null && !pending.conflict && pending.comments === 0)) return;
    if (tell.sentAt !== null && now - Date.parse(tell.sentAt) < APART_MS) return;
    const standing = this.standing(tell);
    if (standing === 'gone') return this.stop(tell, 'session');
    if (standing === 'held') return;
    if (this.deps.view.visibleSessions().includes(tell.appSessionId)) tell.unlooked = 0;
    if (tell.unlooked >= CAP) return this.stop(tell, 'cap');
    const key = pullKey(tell);
    const ready = await this.deps.view.acquire(tell.appSessionId, 'peer').catch(() => null);
    if (this.closed || tell.stopped !== null) return;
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
    const arrived = await this.deps.send(tell.appSessionId, words(tell, pending)).catch(() => false);
    if (this.closed) return;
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

function note(tell: Kept, pull: Record<string, unknown>, viewer: string | null): void {
  if (pull.state === 'MERGED' || pull.state === 'CLOSED') {
    tell.stopped = 'over';
    return;
  }
  const { seen } = tell;
  const said = [...nodesOf(pull.comments), ...nodesOf(pull.reviews), ...nodesOf(pull.reviewThreads).flatMap((thread) => nodesOf(thread.comments))];
  const at = (node: Record<string, unknown>) => String(node.submittedAt ?? node.createdAt ?? '');
  const newest = said.reduce((last, node) => (at(node) > last ? at(node) : last), seen?.commentsAt ?? '');
  const head = String(pull.headRefOid ?? '');
  const now: Seen = {
    head,
    checks: rollupOf(pull),
    // while GitHub works it out nothing is known to have changed
    conflict: pull.mergeable === 'CONFLICTING' ? true : pull.mergeable === 'MERGEABLE' ? false : (seen?.conflict ?? false),
    commentsAt: newest,
  };
  tell.seen = now;
  if (seen === null) return;
  const finished = (now.checks === 'passed' || now.checks === 'failed') && (now.head !== seen.head || now.checks !== seen.checks);
  // the person's own words are theirs to know, and the login is what GitHub tells them by
  const others = said.filter((node) => at(node) > seen.commentsAt && record(node.author)?.login !== viewer && (node.state === undefined || node.state !== 'COMMENTED' || String(node.body ?? '').trim() !== ''));
  tell.pending = {
    // a new run under way takes back a finish that was not told yet
    checks: finished ? (now.checks as 'passed' | 'failed') : now.checks === 'running' ? null : tell.pending.checks,
    conflict: now.conflict && (tell.pending.conflict || !seen.conflict),
    comments: tell.pending.comments + others.length,
  };
}

export function words(pull: PullRef, { checks, conflict, comments }: Pending): string {
  const said = [
    checks === 'passed' ? 'its checks finished and all passed' : checks === 'failed' ? 'its checks finished and some failed' : null,
    conflict ? 'it now conflicts with its base branch' : null,
    comments > 0 ? (comments === 1 ? 'a comment arrived' : `${comments} comments arrived`) : null,
  ].filter((each) => each !== null);
  const list = said.length === 1 ? said[0]! : `${said.slice(0, -1).join(', ')} and ${said.at(-1)!}`;
  return `Pull request ${pull.repository}#${pull.number} (${pullUrl(pull)}): ${list}. MAWS sends this because the person asked it to tell this session about changes.`;
}
