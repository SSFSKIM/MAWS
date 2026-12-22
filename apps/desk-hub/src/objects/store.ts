// The hosted store's object for one machine (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M1): a `Store`
// on SQLite, named `<org>:store:<ref>` (`storeObjectName`), keyed as the relay's object is because a list's fence is the
// relay's connection number, which is counted for the ref. It keeps the machine's copy (store-copy.ts decides each step)
// and runs the bucket's part: the Worker streams a file to and from the bucket under `storeBytesKey`, and this object
// says whether it may, and deletes what no copy names any more.
//
// Every entry first applies what the clock has made due (`StoreCopy.due`), so an answer never depends on the alarm
// having run; the alarm does the bucket's part alone: files a day unnamed, a silent machine's files, and a purge.
// Off is not idle: the switch (env.ts's `storeConfig`) closes the routes, and this object keeps its alarm and deletes
// on time wherever the bucket is bound.
//
// Three orders are closed by rule, since the bucket is written and emptied outside this object's step:
//   - an upload has a bound: the Worker ends one fifteen minutes after its leave (store-routes.ts);
//   - a file being deleted is not held: a step marks it leaving, the bucket deletes it, a step removes its row, and
//     anything that meets a leaving row, or a deletion of the file still in flight, waits for it first (`settle`); the
//     bytes of an upload the object refused to confirm are deleted here too, under the same wait (`discard`);
//   - a purge's last look comes after the last upload could end: from its first step nothing is admitted or taken
//     (each call checks in the step that commits it), its objects are listed one last time no sooner than
//     `PURGE_WAIT_MS` after it began, and an upload admitted before it is never confirmed after it (its admission is
//     the file row's, which the purge deleted).
//
// A member's side (M2): the index, records, a stream, a file's leave and a read mark, each for the `StoreCaller` the
// Registry answered for the request, which this object trusts as the objects trust the Worker's headers. After a step
// that changed what some member can read, it tells the Registry for whom (`storeChanged`), once and never again: a feed
// frame is a hint, and a page reads again when it connects.
//
// The inbox (M3, store-inbox.ts): a member's upload and press, its fate and its cancel; the machine's presses page, the
// file a press brings, and its answers. A press recorded nudges the machine (`relayStoreAsk`) and tells its member.
//
// Notices (M4, store-notices.ts): a step that shows a record with a notice the hub has not seen writes it down, and once
// its kind has a baseline hands it to the Registry in the same `storeChanged` call, which pushes it. The call follows
// the step's writes (the output gate) and is never made again, so a notice is pushed at most once, across a restart and
// a lost answer alike.
//
// The count (H5, docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS14): what waits on a member in this
// copy, summed from what the `task` and `question` lists' statuses say (`waiting`), which the Registry asks when it
// plans a push and for a member's read of their own count. A relay asks `reads` before its welcome says `store-waits`.
import { DurableObject } from 'cloudflare:workers';
import {
  answerRef,
  type Hex64,
  type MemberId,
  type Press,
  type PressChecked,
  type StoreAnswersAnswer,
  type StoreAnswersCall,
  type StoreBytesAnswer,
  type StoreIndex,
  type StoreList,
  type StoreListAnswer,
  type StoreMark,
  type StoreMarkCall,
  type StorePressesAnswer,
  type StorePressesCall,
  type StorePressView,
  type StoreRecordsAnswer,
  type StoreRecordsCall,
  type StoreRecordsRead,
  type StoreRecordsReadAnswer,
  type StoreStreamRead,
} from 'org-protocol';
import type { Env } from '../env';
import { described } from './project';
import { relayObjectName } from './relay';
import { lacksMethod } from './retry';
import { StoreCopy, storeBytesKey, type Answer, type CopyView, type StoreCaller } from './store-copy';
import { StoreInbox, type InboxView } from './store-inbox';
import { WAITING_KINDS } from './store-push';
import { PURGE_WAIT_MS } from './store-times';

export { storeBytesKey, storeObjectName, type Answer, type StoreCaller } from './store-copy';

/** What a Store reads beyond H0's shapes: a status's `waits` and a notice's `alias` (H5). */
export const STORE_READS: readonly string[] = ['waits'];

/** How soon the alarm tries the bucket again after a failure, and the next page of a purge. */
const RETRY_MS = 60_000;
const NEXT_PAGE_MS = 1_000;
/** The bucket deletes at most this many keys a call. */
const DELETE_MAX = 1000;

function note(line: Record<string, unknown>): void {
  console.log(JSON.stringify({ desk: 'store', ...line }));
}

export class Store extends DurableObject<Env> {
  protected readonly copy: StoreCopy;
  protected readonly inbox: StoreInbox;
  /** Each file's deletion from the bucket while it is in flight in this instance. */
  private readonly deleting = new Map<string, Promise<void>>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.copy = new StoreCopy(ctx.storage);
    this.inbox = new StoreInbox(ctx.storage);
  }

  /** The store's clock: every deadline is read against it (the suites' Store moves it). */
  protected now(): number {
    return Date.now();
  }

  /** The bucket, where it is bound (the suites' Store wraps it to hold or fail a call). */
  protected bucket(): R2Bucket | undefined {
    return this.env.STORE_BYTES;
  }

  /** The relay's present connection for this machine: the link a list must name (the suites' Store holds its answer). */
  protected async relayLink(): Promise<number | null> {
    const { org, ref } = this.where();
    try {
      return await this.env.MACHINE.get(this.env.MACHINE.idFromName(relayObjectName(org, ref))).relayStoreLink();
    } catch (error) {
      // A relay on the code before the store holds no connection that said `store-ready`.
      if (lacksMethod(error, 'relayStoreLink')) return null;
      throw error;
    }
  }

  /** The org and ref this object is named for (`storeObjectName`): every caller, the alarm included, reaches it by name. */
  private where(): { org: string; ref: string } {
    const name = this.ctx.id.name;
    if (name === undefined) throw new Error('a Store is reached by its name');
    const at = name.indexOf(':store:');
    return { org: name.slice(0, at), ref: name.slice(at + ':store:'.length) };
  }

  private key(sha256: Hex64): string {
    const { org, ref } = this.where();
    return storeBytesKey(org, ref, sha256);
  }

  private get purging(): number | undefined {
    return this.ctx.storage.kv.get<number>('purging');
  }

  /** The answer to a call a purge fences out: the machine's copy is being removed. */
  private static readonly PURGING = { ok: false as const, error: 'not-found' };

  /**
   * What the clock has made due by `now`, in the order of the due times: at each of the inbox's due times in turn, the
   * copy's steps due before it, then the inbox's (at one moment the inbox's go first: its presses end before the copy's
   * silence takes what the machine held). So a file that a record's lapse and a press's end both stop naming is unnamed
   * from the later of the two. The copy's own steps keep their order within one call. Every entry runs it first.
   */
  protected applyDue(now: number): void {
    for (let at = -Infinity; ; ) {
      const next = this.inbox.nextDue();
      // A step leaves nothing due at its own time; `next <= at` would be one that did, and is not stepped again.
      if (next === null || next > now || next <= at) break;
      at = next;
      this.copy.due(at - 1);
      this.inbox.due(at);
    }
    this.inbox.due(now);
    this.copy.due(now);
  }

  /** The start of a call of the machine's: what is due applied, then its silence restarted. */
  private enter(now: number): void {
    this.applyDue(now);
    this.copy.hear(now);
  }

  /**
   * Tells the Registry what the steps since the last call changed, for whom, and what they announce, once: a call that
   * fails is logged and not made again (a feed frame is a hint, and a notice whose call failed may have been pushed).
   * Not awaited by the caller's answer.
   */
  private tell(): void {
    const changed = this.copy.takeChanges();
    const presses = this.inbox.takeChanges();
    const notices = this.copy.takeNotices();
    if (changed.length === 0 && presses.length === 0 && notices.length === 0) return;
    const { org, ref } = this.where();
    const registry = this.env.REGISTRY.get(this.env.REGISTRY.idFromName(org));
    // `privates`: read by a Registry on the code before, which throws without it, and this call's notices, written down as
    // announced already, would be lost for good. It can go once every hub's Registry is on this code (one deploy later).
    void registry.storeChanged(ref, { changed, presses, notices, privates: [] }).catch((error: unknown) => {
      note({ event: 'changed-failed', notices: notices.length, error: lacksMethod(error, 'storeChanged') ? 'hub-updating' : described(error) });
    });
  }

  // ---- The machine's side --------------------------------------------------------------------------------------

  /**
   * What this object's code reads beyond H0's shapes (`STORE_READS`): a relay lists `store-waits` in its welcome only
   * where this answers `waits` and the Worker that routed the connection said it reads them too. A Store of before lacks
   * the method, which is no.
   */
  async reads(): Promise<string[]> {
    return [...STORE_READS];
  }

  /** What the relay's `store-ask` says: `lists` when no list is held at all (`store-ask` asks for them), `presses` when one
   * waits or is handed. */
  async holds(): Promise<{ lists: boolean; presses: boolean }> {
    const now = this.now();
    this.enter(now);
    this.tell();
    const holds = { lists: this.copy.holdsList(), presses: this.inbox.holdsOpen() };
    await this.schedule();
    return holds;
  }

  /** A list: its link checked against the relay's present connection first, then the step (`StoreCopy.takeList`). */
  async takeList(list: StoreList): Promise<Answer<StoreListAnswer>> {
    if (this.purging !== undefined) return Store.PURGING;
    const link = await this.relayLink();
    if (this.purging !== undefined) return Store.PURGING;
    const now = this.now();
    this.enter(now);
    const answer = link === list.link ? this.copy.takeList(list, now) : { ok: false as const, error: 'stale-link', message: 'the list names no live link of this machine that said store-ready' };
    if (answer.ok) note({ event: 'list', kind: list.kind, link: list.link, list: list.list, entries: list.form === 'whole' ? list.entries.length : list.streams.length, want: answer.value.want.length });
    this.tell();
    await this.schedule();
    return answer;
  }

  /** A records call: a file it names that is being deleted is deleted first, so a record that names it lacks it. */
  async takeRecords(call: StoreRecordsCall): Promise<Answer<StoreRecordsAnswer>> {
    if (this.purging !== undefined) return Store.PURGING;
    await this.settle(call.records.flatMap((r) => r.envelope.bytes.map((b) => b.sha256)));
    if (this.purging !== undefined) return Store.PURGING;
    const now = this.now();
    this.enter(now);
    const answer = this.copy.takeRecords(call, now);
    this.tell();
    await this.schedule();
    return answer;
  }

  /** An upload's leave (`StoreCopy.admit`): the bucket's key the Worker writes the bytes under, and the admission it
   * hands back to `bytesHeld`. */
  async admitBytes(sha256: Hex64, length: number | null): Promise<Answer<{ key: string; admission: string }>> {
    const removing = { ok: false as const, error: 'not-wanted', message: 'the machine’s copy is being removed' };
    if (this.purging !== undefined) return removing;
    await this.settle([sha256]);
    if (this.purging !== undefined) return removing;
    const now = this.now();
    this.enter(now);
    const admitted = this.copy.admit(sha256, length);
    this.tell();
    await this.schedule();
    return admitted.ok ? { ok: true, value: { key: this.key(sha256), admission: admitted.value.admission } } : admitted;
  }

  /**
   * The bucket holds the bytes the Worker wrote for `admission`. `not-wanted` where they are being deleted or were
   * admitted under a file row that is gone (`StoreCopy.held`): this object then deletes what was written, before it
   * answers, where nothing else names the key (`discard`).
   */
  async bytesHeld(sha256: Hex64, size: number, admission: string): Promise<Answer<StoreBytesAnswer>> {
    const now = this.now();
    this.enter(now);
    const held = this.purging === undefined && this.copy.held(sha256, size, admission, now);
    this.tell();
    if (!held) await this.discard(sha256);
    await this.schedule();
    return held ? { ok: true, value: { v: 1, sha256, size } } : { ok: false, error: 'not-wanted', message: 'the file is being removed' };
  }

  /**
   * The machine left the org (the Registry's judgement, a day on): every object under its prefix goes from the bucket,
   * a thousand a pass, and once a last look after `PURGE_WAIT_MS` finds none, everything this object stores. Nothing is
   * admitted from the first step. Answers once the purge is begun; the alarm finishes it.
   */
  async purge(): Promise<void> {
    if (this.purging === undefined) {
      this.ctx.storage.kv.put('purging', this.now());
      note({ event: 'purge-begun' });
    }
    await this.setAlarmAt(this.now());
  }

  // ---- A member's side (M2) ------------------------------------------------------------------------------------
  //
  // Each first applies what is due, as every entry does; a purge under way serves nothing, as a machine that left is
  // served to no one.

  /** The start of a member's call: what is due applied, and false while a purge is under way. */
  private enterRead(): boolean {
    if (this.purging !== undefined) return false;
    this.applyDue(this.now());
    this.tell();
    return true;
  }

  private static readonly GONE = { ok: false as const, error: 'not-found' };

  /** The member's index of this machine (`StoreCopy.index`). */
  async index(caller: StoreCaller): Promise<Answer<StoreIndex>> {
    if (!this.enterRead()) return Store.GONE;
    return { ok: true, value: { ...this.copy.index(caller, this.where().ref), presses: this.inbox.summaries(caller.member) } };
  }

  /** Records by id, those the member may read (`StoreCopy.read`). */
  async read(caller: StoreCaller, call: StoreRecordsRead): Promise<Answer<StoreRecordsReadAnswer>> {
    if (!this.enterRead()) return Store.GONE;
    return { ok: true, value: this.copy.read(caller, call) };
  }

  /** A stream's records above `after` (`StoreCopy.readStream`). */
  async readStream(caller: StoreCaller, at: { kind: string; project: string; writer: string; after: number }): Promise<Answer<StoreStreamRead>> {
    if (!this.enterRead()) return Store.GONE;
    return this.copy.readStream(caller, at);
  }

  /** A file's leave to be read, through a record that names it and the member may read: its bucket key, size and type. */
  async file(caller: StoreCaller, at: { kind: string; record: string; sha256: Hex64 }): Promise<Answer<{ key: string; size: number; type: string }>> {
    if (!this.enterRead()) return Store.GONE;
    const found = this.copy.file(caller, at);
    return found.ok ? { ok: true, value: { key: this.key(at.sha256), ...found.value } } : found;
  }

  /**
   * What waits on each of `callers` in this machine's copy, in their order (`StoreCopy.waiting`, over `WAITING_KINDS`);
   * null for one whose count cannot be told. A copy being purged holds nothing for anyone.
   */
  async waiting(callers: ReadonlyArray<Pick<StoreCaller, 'member' | 'owns'>>): Promise<Array<number | null>> {
    if (!this.enterRead()) return callers.map(() => 0);
    return callers.map((caller) => this.copy.waiting(caller, WAITING_KINDS));
  }

  /** Raises the member's read mark of a stream (`StoreCopy.mark`). */
  async mark(caller: StoreCaller, call: StoreMarkCall): Promise<Answer<StoreMark>> {
    if (!this.enterRead()) return Store.GONE;
    return this.copy.mark(caller, call);
  }

  // ---- The inbox (M3) -------------------------------------------------------------------------------------------

  /** A member's upload's leave (`StoreInbox.admitUpload`): the bucket's key and the admission `uploadHeld` takes. A file
   * being deleted is deleted first, as for a machine's upload. */
  async admitUpload(member: MemberId, sha256: Hex64, length: number | null): Promise<Answer<{ key: string; admission: string }>> {
    if (this.purging !== undefined) return Store.GONE;
    await this.settle([sha256]);
    if (!this.enterRead()) return Store.GONE;
    const admitted = this.inbox.admitUpload(member, sha256, length, this.now());
    this.tell();
    await this.schedule();
    return admitted.ok ? { ok: true, value: { key: this.key(sha256), admission: admitted.value.admission } } : admitted;
  }

  /** The member's bytes are in the bucket for `admission` (`StoreCopy.held`, which also shows any copy of the machine's
   * that waited for them); a press of theirs may now bring the file. `not-wanted`, and what was written deleted, as for
   * a machine's upload; and `not-wanted` too where the member's upload is no longer admitted (`StoreInbox.admitted`),
   * the file's row and its day left as they are. */
  async uploadHeld(member: MemberId, sha256: Hex64, size: number, admission: string): Promise<Answer<StoreBytesAnswer>> {
    const now = this.now();
    this.applyDue(now);
    const held = this.purging === undefined && this.inbox.admitted(member, sha256) && this.copy.held(sha256, size, admission, now);
    if (held) this.inbox.uploaded(member, sha256, now);
    this.tell();
    if (!held) await this.discard(sha256);
    await this.schedule();
    return held ? { ok: true, value: { v: 1, sha256, size } } : { ok: false, error: 'not-wanted', message: 'the file is being removed, or the upload is no longer admitted: send it again' };
  }

  /**
   * A press the Registry admitted for `caller` with its verdict (`StoreInbox.take`), recorded at the store's clock. A
   * press recorded nudges the machine for its presses, then tells its member; the same press again changes nothing.
   */
  async takePress(caller: StoreCaller, press: Press, verdict: PressChecked): Promise<Answer<{ view: StorePressView; made: boolean }>> {
    if (!this.enterRead()) return Store.GONE;
    const taken = this.inbox.take(caller, press, verdict, this.now());
    if (taken.ok && taken.value.made) {
      note({ event: 'press', key: press.key, files: press.bytes.length });
      await this.nudge();
    }
    this.tell();
    await this.schedule();
    return taken;
  }

  /** A press's view, for its member alone, with its lines while it is open where `lines` asks (`StoreInbox.fate`). */
  async fate(member: MemberId, key: string, lines = false): Promise<Answer<StorePressView>> {
    if (!this.enterRead()) return Store.GONE;
    return this.inbox.fate(member, key, lines);
  }

  /** The member's cancel of a waiting press (`StoreInbox.cancel`). */
  async cancel(member: MemberId, key: string): Promise<Answer<StorePressView>> {
    if (!this.enterRead()) return Store.GONE;
    const cancelled = this.inbox.cancel(member, key, this.now());
    this.tell();
    await this.schedule();
    return cancelled;
  }

  /** One page of the machine's presses, each waiting one made handed as it is given (`StoreInbox.hand`). */
  async handPresses(call: StorePressesCall): Promise<StorePressesAnswer> {
    if (this.purging !== undefined) return { v: 1, presses: [], more: false };
    this.enter(this.now());
    const page = this.inbox.hand(call);
    if (page.presses.length > 0) note({ event: 'presses', given: page.presses.length, more: page.more });
    this.tell();
    await this.schedule();
    return page;
  }

  /** A file a waiting or handed press brings, for the machine to fetch: its bucket key and size. */
  async pressFile(sha256: Hex64): Promise<Answer<{ key: string; size: number }>> {
    if (this.purging !== undefined) return Store.GONE;
    this.enter(this.now());
    const found = this.inbox.file(sha256);
    this.tell();
    await this.schedule();
    return found.ok ? { ok: true, value: { key: this.key(sha256), size: found.value.size } } : found;
  }

  /** The machine's answers, each part disposed of once (`StoreInbox.answer`). */
  async takeAnswers(call: StoreAnswersCall): Promise<StoreAnswersAnswer> {
    if (this.purging !== undefined) return { v: 1, confirmed: [], gone: call.answers.map(answerRef) };
    const now = this.now();
    this.enter(now);
    const answered = this.inbox.answer(call, now);
    note({ event: 'answers', confirmed: answered.confirmed.length, gone: answered.gone.length });
    this.tell();
    await this.schedule();
    return answered;
  }

  /** One more `store-ask` to the machine, for its presses: a failure is logged, and the machine's slow pass and its
   * next link cover it. */
  private async nudge(): Promise<void> {
    const { org, ref } = this.where();
    try {
      await this.env.MACHINE.get(this.env.MACHINE.idFromName(relayObjectName(org, ref))).relayStoreAsk({ lists: false, presses: true });
    } catch (error) {
      note({ event: 'nudge-failed', error: lacksMethod(error, 'relayStoreAsk') ? 'hub-updating' : described(error) });
    }
  }

  // ---- The clock's part ----------------------------------------------------------------------------------------

  async alarm(): Promise<void> {
    const now = this.now();
    try {
      if (this.purging !== undefined) return await this.purgePass(now);
      this.applyDue(now);
      this.tell();
      await this.settle(this.copy.collect(now));
    } catch (error) {
      note({ event: 'alarm-failed', error: described(error) });
      await this.setAlarmAt(now + RETRY_MS);
      return;
    }
    await this.schedule();
  }

  /** One pass of a purge: a page of the prefix deleted, or, after the wait, the last look and then everything stored. */
  private async purgePass(now: number): Promise<void> {
    const bucket = this.bucket();
    const { org, ref } = this.where();
    if (bucket) {
      const page = await bucket.list({ prefix: `${org}/${ref}/`, limit: DELETE_MAX });
      if (page.objects.length > 0) {
        await bucket.delete(page.objects.map((o) => o.key));
        note({ event: 'purge-page', deleted: page.objects.length });
        return this.setAlarmAt(now + NEXT_PAGE_MS);
      }
    }
    const began = this.purging!;
    if (now < began + PURGE_WAIT_MS) return this.setAlarmAt(began + PURGE_WAIT_MS);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.copy.migrate();
    this.inbox.migrate();
    note({ event: 'purged' });
  }

  /**
   * Deletes from the bucket the bytes of every leaving file among `shas`, then their rows, and waits for any deletion
   * of one of `shas` already in flight rather than racing it: a delete that lands after a new upload's write would take
   * the new bytes. Without a bucket bound the rows stay leaving: nothing can delete their bytes, and nothing admits them.
   */
  private async settle(shas: readonly string[]): Promise<void> {
    const bucket = this.bucket();
    if (!bucket) return;
    const unique = [...new Set(shas)];
    const waits = unique.flatMap((sha) => this.deleting.get(sha) ?? []);
    const fresh = this.copy.leaving(unique).filter((sha) => !this.deleting.has(sha));
    for (let at = 0; at < fresh.length; at += DELETE_MAX) {
      const chunk = fresh.slice(at, at + DELETE_MAX);
      waits.push(this.deleteBytes(bucket, chunk, () => this.copy.left(chunk)));
    }
    if (waits.length === 0) return;
    await Promise.all(waits);
    if (fresh.length > 0) note({ event: 'files-deleted', count: fresh.length });
  }

  /**
   * Deletes the bytes of an upload this object refused to confirm. One whose row is arriving or held is left: the key is
   * that row's, written or to be written by another upload of the same bytes, and the collector deletes it once no copy
   * names the file. During a purge they are deleted at once, and the purge's last look takes them if that fails. Else
   * the duty is written down first as a leaving row (`StoreCopy.owe`), with the alarm set for it, so `settle` deletes
   * them under the same per-file wait as any deletion, and a failure leaves the row for the alarm to try again.
   */
  private async discard(sha: Hex64): Promise<void> {
    const bucket = this.bucket();
    if (!bucket) return;
    const state = this.copy.fileState(sha);
    if (this.purging === undefined && (state === 'arriving' || state === 'held')) return;
    if (this.purging === undefined) {
      // The duty and the alarm that retries it are stored before the bucket is reached: a reset during a failing delete
      // still leaves the alarm set. The deletion below is the first try; the alarm is the retry, after the same wait.
      this.copy.owe(sha);
      await this.setAlarmAt(this.now() + RETRY_MS);
    }
    try {
      if (this.purging === undefined) await this.settle([sha]);
      else await (this.deleting.get(sha) ?? this.deleteBytes(bucket, [sha], () => {}));
    } catch (error) {
      note({ event: 'discard-failed', error: described(error) });
    }
  }

  /** One bucket deletion of `shas`, registered in flight until it ends; `then` runs once the bucket has deleted them. */
  private deleteBytes(bucket: R2Bucket, shas: string[], then: () => void): Promise<void> {
    const deletion = (async () => {
      try {
        await bucket.delete(shas.map((sha) => this.key(sha)));
        then();
      } finally {
        for (const sha of shas) this.deleting.delete(sha);
      }
    })();
    for (const sha of shas) this.deleting.set(sha, deletion);
    return deletion;
  }

  /** The alarm at the soonest due time, or none. */
  private async schedule(): Promise<void> {
    if (this.purging !== undefined) return;
    const due = [this.copy.nextDue(this.now(), this.bucket() !== undefined), this.inbox.nextDue()].filter((t) => t !== null);
    const at = due.length === 0 ? null : Math.min(...due);
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.setAlarmAt(at);
  }

  /** Sets the alarm at `at` on the store's clock, which the runtime's alarm reads on its own. */
  private async setAlarmAt(at: number): Promise<void> {
    const real = Date.now() + Math.max(0, at - this.now());
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > real || current <= Date.now()) await this.ctx.storage.setAlarm(real);
  }

  /** What the copy holds and shows (the suites' seam). */
  protected viewCopy(): CopyView & InboxView & { purging: number | null } {
    return { ...this.copy.view(), ...this.inbox.view(), purging: this.purging ?? null };
  }
}
