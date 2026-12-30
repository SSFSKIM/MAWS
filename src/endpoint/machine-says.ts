// What this machine says of itself (X12, behind `rl2.machine-says`; docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md):
// the `machine` feed, whose every event is the whole statement, and `machine.check`, which looks first where the caller
// may have it looked. Both are admitted for any member, and each statement is cut for its reader here.
//
// The cut is made as an answer goes. What a cut rests on (the head, its certificates, the grants, the policy) is taken with
// it (`stamp`), and a statement whose ground moved before it was sent is dropped and cut again, so nothing made under older
// rights leaves. A feed says what is another than it last said, and nothing where only something moved that its reader
// isn't told; an event of the parts wakes no reading of a session, since nothing here comes from one.
import { randomBytes } from 'node:crypto';
import type { Right } from 'org-protocol';
import { NEEDS, saidOf, type MachineFacts, type MachineMay, type MachineSays, type PartSays } from '@shared/machine/says';
import type { MachineParts, PartsNow } from '../mawsd/machine-parts';
import type { RemoteChannel } from './channels';
import type { Subscription } from './subscriptions';

/** How long sminos may be away, as it is while it takes an update, before that is said. */
export const SMINOS_BACK_MS = 30_000;

export interface MachineSaysContext {
  parts(): MachineParts | null; // null: a mawsd that gives none
  /** The member's rights as they are granted now, and whether they are one of the machine's own owners. */
  rights(member: string): Promise<{ rights: readonly Right[]; owner: boolean }>;
  /** What a cut rests on, by identity. */
  stamp(): readonly unknown[];
  /** Why no act is taken from anyone now. */
  closed(): 'read-only' | 'org-old' | null;
  /** When `closed` turns by age alone; null: it doesn't. */
  turnsAt(): number | null;
  /** sminos on its link; null while there is none. */
  sminos(): { version: string | null; can: readonly string[] } | null;
  /** The engine host said that it can't write down what is asked of it, and none has said since that it can. */
  chatsClosed(): boolean;
  coverageChanged?(): void;
  now(): number;
  log(line: string): void;
}
type Open = { sub: Subscription; seq: number; reads: number; said: string | null; stands: boolean };
export type SaysResult = { ok: true; output: { says: MachineSays } };
type Step = () => SaysResult | Promise<Step>;

const RIGHTS_NONE: MachineMay = { chat: false, terminal: false, folder: false, manage: false };
const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((each, i) => each === b[i]);

export class MachineSaysFeeds {
  readonly #ctx: MachineSaysContext;
  readonly #start = randomBytes(9).toString('base64url');
  readonly #open = new Map<Subscription, Open>();
  #sminos: PartSays | null = null; // as it was last said while it was away for less than its grace
  #everLinked = false;
  #away: ReturnType<typeof setTimeout> | null = null;
  #turn: ReturnType<typeof setTimeout> | null = null;
  #off: (() => void) | null = null;
  #mark = { start: randomBytes(9).toString('base64url'), at: 0, mono: 0 };
  #goneAt = 0;
  #ground: readonly unknown[] | null = null;

  constructor(ctx: MachineSaysContext) {
    this.#ctx = ctx;
  }

  /** From the endpoint's start: the parts followed, and sminos given its time to come. */
  begin(): void {
    this.#off = this.#ctx.parts()?.onChange(() => this.moved()) ?? null;
    this.sminosLinked(this.#ctx.sminos() !== null);
  }

  stop(): void {
    this.#off?.();
    this.#off = null;
    if (this.#away !== null) clearTimeout(this.#away);
    if (this.#turn !== null) clearTimeout(this.#turn);
    this.#open.clear();
  }

  open(sub: Subscription): void {
    const open: Open = { sub, seq: 0, reads: 0, said: null, stands: false };
    if (this.#open.size === 0) this.#ground = this.#ctx.stamp(); // what nobody listened to isn't news to whoever comes
    this.#open.set(sub, open);
    void this.#say(open);
    this.#age();
  }

  close(sub: Subscription): void {
    this.#open.delete(sub);
    if (this.#open.size === 0 && this.#turn !== null) {
      clearTimeout(this.#turn);
      this.#turn = null;
    }
  }

  /** A disk check from before a connection is no evidence of absence after it goes. */
  noSminos(): boolean {
    const found = this.#ctx.parts()?.now().sminos;
    return found?.installed === false && (!this.#everLinked || Date.parse(found.looked ?? '') >= this.#goneAt);
  }

  /** Something a statement says, or a right to be told it, may be another. */
  moved(): void {
    this.#ctx.coverageChanged?.();
    for (const open of this.#open.values()) void this.#say(open);
  }

  /** The same where it may be a session's record alone that changed: nothing is held or cut for one, or its time would show. */
  recordOrHeadMoved(): void {
    if (this.#ground === null || !same(this.#ctx.stamp(), this.#ground)) this.accessMoved();
  }

  /** The head, a grant or the policy moved: nothing goes on a feed until it was cut again. */
  accessMoved(): void {
    this.#ground = this.#ctx.stamp();
    for (const open of this.#open.values()) if (open.stands) open.sub.hold();
    this.moved();
    this.#age();
  }

  /** sminos's link opened or ended. One that comes back able to do something else is told at once. */
  sminosLinked(linked: boolean): void {
    if (linked) {
      this.#everLinked = true;
      this.#goneAt = Infinity; // no earlier look can vouch for absence on the next loss
      if (this.#away !== null) clearTimeout(this.#away);
      this.#away = null;
      this.#sminos = null;
      return this.moved();
    }
    if (this.#away !== null) return;
    this.#goneAt = this.#ctx.now();
    this.#sminos ??= this.#lastSminos ?? { is: 'unknown' };
    this.#away = setTimeout(() => this.sminosGiveUp(), SMINOS_BACK_MS);
    this.#away.unref?.();
  }

  /** Its time to come is over. Whether it is here at all is on the disk, and asks nobody. */
  sminosGiveUp(): void {
    if (this.#away !== null) clearTimeout(this.#away);
    this.#away = null;
    void (this.#ctx.parts()?.sminosHere(this.#goneAt) ?? Promise.resolve()).catch(() => {}).then(() => {
      if (this.#ctx.sminos() !== null || this.#away !== null) return; // it came meanwhile, or has gone again
      this.#sminos = null;
      this.moved();
    });
  }

  /** `machine.check`: a look first, for who may start a chat here now; everyone else hears what is known. */
  async check(channel: Pick<RemoteChannel, 'member' | 'closed'>): Promise<Step> {
    const { member } = channel;
    const parts = this.#ctx.parts();
    // asked again as the look is about to start: the right of the device that asked, and what that right rests on
    const may = async () => {
      const { says, stamp } = await this.#cut(member);
      return says.may.chat && !channel.closed ? () => !channel.closed && this.#ctx.closed() === null && same(stamp, this.#ctx.stamp()) : null;
    };
    if (parts !== null && (await may()) !== null) await parts.check(may);
    return this.#step(member);
  }

  async #step(member: string): Promise<Step> {
    const { says, stamp } = await this.#cut(member);
    return () => (same(stamp, this.#ctx.stamp()) ? { ok: true, output: { says } } : this.#step(member));
  }

  async #say(open: Open): Promise<void> {
    const n = ++open.reads;
    const cut = await this.#cut(open.sub.channel.member).catch((error: unknown) => {
      this.#ctx.log(`endpoint: the machine’s statement could not be made: ${(error as Error).message}`);
      return null;
    });
    if (n !== open.reads || this.#open.get(open.sub) !== open || open.sub.ended) return;
    if (cut === null) return void open.sub.end('unavailable');
    if (!open.stands) {
      open.stands = true;
      open.sub.subbed('snapshot', { epoch: `machine:${this.#start}`, seq: 0 });
    }
    const said = saidOf(cut.says);
    if (said !== open.said) {
      open.said = said;
      const seq = ++open.seq;
      open.sub.ev(
        { epoch: `machine:${this.#start}`, seq },
        cut.says,
        () => open.seq === seq && same(cut.stamp, this.#ctx.stamp()),
        () => {
          if (open.seq !== seq) return; // a newer one is behind it
          open.said = null; // it never went
          void this.#say(open);
        },
      );
    }
    open.sub.unhold();
  }

  async #cut(member: string): Promise<{ says: MachineSays; stamp: readonly unknown[] }> {
    for (;;) {
      const stamp = this.#ctx.stamp();
      const { rights, owner } = await this.#ctx.rights(member);
      if (!same(stamp, this.#ctx.stamp())) continue;
      const mark = this.#marked();
      if (!owner && rights.length === 0) return { stamp, says: { mark, may: RIGHTS_NONE } };
      const closed = this.#ctx.closed();
      const has = (right: Right) => closed === null && rights.includes(right);
      // a folder is read there also where nothing may be changed
      const may: MachineMay = { chat: has('spawn'), terminal: has('shell'), folder: owner, manage: has('machine-admin'), ...(closed !== null && { closed }) };
      const now = this.#ctx.parts()?.now() ?? null;
      return { stamp, says: { mark, may, facts: now === null ? { parts: {}, needs: NEEDS } : this.#facts(now) } };
    }
  }

  /**
   * When a statement was made, later than every one made before it: this machine's time, and between two of its
   * milliseconds, or after a small step back, what passed since. A larger step back begins the marks anew. It counts nothing.
   */
  #marked(): MachineSays['mark'] {
    const [at, mono, was] = [this.#ctx.now(), performance.now(), this.#mark];
    if (at < was.at - 1_000) this.#mark = { start: randomBytes(9).toString('base64url'), at, mono };
    else this.#mark = { start: was.start, at: at > was.at ? at : was.at + Math.max(mono - was.mono, 0.001), mono };
    return { start: this.#mark.start, at: this.#mark.at };
  }

  #facts({ platform, maws, chats, terminals, claude, sminos }: PartsNow): MachineFacts {
    return {
      platform,
      parts: { maws: { is: 'ok', ...maws }, chats: chats.is !== 'down' && this.#ctx.chatsClosed() ? { is: 'down', why: 'record' } : chats, terminals, claude, sminos: this.#sminosSays(sminos) },
      needs: NEEDS,
    };
  }

  #lastSminos: PartSays | null = null;
  #sminosSays({ installed, running, version, looked }: PartsNow['sminos']): PartSays {
    const linked = this.#ctx.sminos();
    if (linked !== null) return (this.#lastSminos = { is: 'ok', ...(linked.version !== null && { version: linked.version }), can: linked.can });
    // Give a bridge time to connect, not an installation we just found missing or stopped.
    // A dropped link keeps its last word: the look may predate the connection.
    const absent = installed === false || (installed === true && running === false);
    if (this.#sminos !== null && (this.#everLinked || !absent)) return this.#sminos;
    const found = { ...(version !== null && { version }), ...(looked !== undefined && { looked }) };
    if (installed === false) return { is: 'missing', ...found };
    return running === false ? { is: 'down', why: 'not-running', ...found } : { is: 'down', why: 'not-connected', ...(version !== null && { version }) };
  }

  /** The one change no event tells: the org's state here grew too old to act on. */
  #age(): void {
    if (this.#turn !== null) clearTimeout(this.#turn);
    this.#turn = null;
    const at = this.#open.size === 0 ? null : this.#ctx.turnsAt();
    if (at === null || at < this.#ctx.now()) return;
    this.#turn = setTimeout(() => {
      this.moved();
      this.#age();
    }, Math.min(at - this.#ctx.now() + 1_000, 2 ** 31 - 1));
    this.#turn.unref?.();
  }
}
