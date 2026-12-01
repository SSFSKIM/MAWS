// The suites' and the live rig's client of a machine's question sheet over a test device's sealed channel (the question
// sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P8): the view read page by page and held
// as a surface holds it (`takePage`), a lookup, a body, the list, a put as an act (sealed new, resealed under its
// operation id, or sent again as the same bytes), a query of its operation, and the machine's `sheet` feed. It counts
// what it sent, so a suite can say a device asked nothing. Its capability gate (M3) is the app's: a sheet call, a sheet
// act and the `sheet` feed's `sub` are sent only where the endpoint's `h2` listed `rl2.sheet` (`sheetOffered`, which
// C6.2's adapter asks), and answered `not-offered` here otherwise, with nothing sent; `regardless` sends them all the
// same, for the cases that show what the endpoint answers.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M2): a phone's device (one made
// with the hub's `origin`) seals each act with its passkey's assertion over the action's digest (`seal`); a put may carry
// its `bound`; a `cards` subscription is opened (`cards`) and its sheet part read as the page holds it (`part`: the latest
// cut all of whose pages arrived, through `takePage`), apart from the plane's card sets (`cardSets`); and the endpoint's
// pings are answered, so a channel a case holds idle is not closed under it.
import type { Action, Channel, ChannelMessage } from 'org-protocol';
import type { TestDevice } from '../../apps/org-protocol/test-support/test-device.ts';
import type { SheetBound } from '@shared/sheet/bound';
import type { SheetCardsBody } from '@shared/sheet/cards';
import type { SheetLine } from '@shared/sheet/model';
import { takePage, type HeldPages, type SheetViewPage, type SheetViewWhole } from '@shared/sheet/view';
import { sheetOffered } from '../../src/main/machines/remote/capabilities';

export type SheetCallAnswer = { ok: true; output: unknown } | { ok: false; code: string };
export type SheetAck = { state: 'accepted' } | { state: 'refused'; reason: string };
export type SheetQueried = { state: string; reason?: string; outcome?: unknown };
/** The `sheet` feed's answer to a `sub`: its `subbed`, or the `ended` that refused it. */
export type SheetSubbed = { t: 'subbed'; epoch: string; seq: number } | { t: 'ended'; reason: string };
type FeedMessage = ChannelMessage & { sub?: string; page?: number; last?: boolean; body?: unknown; reason?: string };

const WAIT_MS = 20_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class SheetDevice {
  readonly inbox: ChannelMessage[] = [];
  /** What this client sent: calls, acts, queries and `sheet` subs. */
  readonly sent = { calls: 0, acts: 0, queries: 0, subs: 0 };
  /** Send the sheet's requests whatever the endpoint listed (a case that shows what the endpoint answers). */
  regardless = false;
  /** The endpoint's handshake messages as the carrier brought them (`h2`, each page), where the opener kept them. */
  handshake: Array<Record<string, unknown>> = [];

  constructor(
    readonly device: TestDevice,
    readonly channel: Channel,
    readonly machine: string,
    /** C6.3: a phone's device, the origin its assertions are made for; absent for a native device. */
    readonly origin?: string,
  ) {
    channel.onMessage((message) => {
      this.inbox.push(message);
      if (message.t === 'ping') void channel.send({ t: 'pong', at: (message as unknown as { at: number }).at } as ChannelMessage).catch(() => {});
    });
  }

  /** C6.3: an action as this device sends it: a phone's with its passkey's assertion, a native device's as it is. */
  seal(action: Action): Promise<Action> {
    return this.origin === undefined ? Promise.resolve(action) : this.device.webauthn(action, this.origin);
  }

  /** The first message from `from` on that `match` takes, within `ms`. */
  async next<T>(from: number, match: (m: ChannelMessage) => boolean, ms = WAIT_MS): Promise<T> {
    for (const until = Date.now() + ms; Date.now() < until; ) {
      const found = this.inbox.slice(from).find(match);
      if (found !== undefined) return found as unknown as T;
      await sleep(5);
    }
    throw new Error(`no answer within ${ms} ms`);
  }

  /** Whether the endpoint's `h2` listed `rl2.sheet` (or the client was told to send regardless). */
  get offered(): boolean {
    return this.regardless || sheetOffered(this.channel.peer.capabilities);
  }

  /** A call of the sheet, answered by its result: the output, or the refusal's code (`not-offered` here, unsent, where the endpoint did not list the sheet). */
  async call(name: string, input: unknown): Promise<SheetCallAnswer> {
    if (!this.offered) return { ok: false, code: 'not-offered' };
    const id = crypto.randomUUID();
    const from = this.inbox.length;
    this.sent.calls += 1;
    await this.channel.send({ t: 'call', id, name, input });
    const m = await this.next<{ ok: boolean; output?: unknown; error?: { code: string } }>(from, (x) => x.t === 'result' && (x as { id?: string }).id === id);
    return m.ok ? { ok: true, output: m.output } : { ok: false, code: m.error!.code };
  }

  view(session: string, page = 0): Promise<SheetCallAnswer> {
    return this.call('sheet.view', { session, page });
  }

  /**
   * Every page of the session's view, read from page 0 and held as a surface holds them (`takePage`): the whole once one
   * cut is held whole, or the refusal of the first page that was refused.
   */
  async whole(session: string): Promise<{ ok: true; whole: SheetViewWhole; reads: number } | { ok: false; code: string }> {
    let held: HeldPages = null;
    for (let page = 0, reads = 1; reads <= 64; reads += 1) {
      const answer = await this.view(session, page);
      if (!answer.ok) return answer;
      const read = answer.output as SheetViewPage;
      const taken = takePage(held, read);
      held = taken.held;
      if (taken.whole !== null) return { ok: true, whole: taken.whole, reads };
      page = held !== null && held.cut === read.cut ? page + 1 : 0;
    }
    throw new Error(`the view of ${session} never held still`);
  }

  lookup(session: string, keys: readonly string[] = [], ids: readonly string[] = []): Promise<SheetCallAnswer> {
    return this.call('sheet.lookup', { session, keys, ids });
  }

  body(session: string, of: unknown): Promise<SheetCallAnswer> {
    return this.call('sheet.body', { session, of });
  }

  list(): Promise<SheetCallAnswer> {
    return this.call('sheet.list', {});
  }

  /** A put's action, sealed new (its session in `args` alone, no context, as the `sheet` rule takes it). */
  putAction(session: string, lines: readonly SheetLine[], fields: Partial<Pick<Action, 'opId' | 'opCreated' | 'session' | 'context' | 'requestDigest'>> = {}, bound?: readonly SheetBound[]): Action {
    return this.device.action({ machine: this.machine, action: 'sheet.put', args: { session, lines, ...(bound === undefined ? {} : { bound }) }, ...fields });
  }

  /** Sends `action` as an act: its `ack`, and (accepted) a promise of its `done`'s outcome; `not-offered` here, unsent, where the endpoint did not list the sheet. */
  async act(action: Action): Promise<{ ack: SheetAck; done: Promise<unknown> | null }> {
    if (!this.offered) return { ack: { state: 'refused', reason: 'not-offered' }, done: null };
    const from = this.inbox.length;
    this.sent.acts += 1;
    await this.channel.send({ t: 'act', action });
    const ack = await this.next<{ state: string; reason?: string }>(from, (x) => x.t === 'ack' && (x as { opId?: string }).opId === action.opId);
    const state: SheetAck = ack.state === 'accepted' ? { state: 'accepted' } : { state: 'refused', reason: ack.reason ?? '' };
    const done = state.state === 'accepted' ? this.next<{ outcome: unknown }>(from, (x) => x.t === 'done' && (x as { opId?: string }).opId === action.opId).then((m) => m.outcome) : null;
    done?.catch(() => {}); // a suite that never awaits it (the world stopped first) leaves no unhandled rejection
    return { ack: state, done };
  }

  /** A put, sealed new: its `ack`, and its `done`'s outcome when accepted. */
  async put(session: string, lines: readonly SheetLine[], bound?: readonly SheetBound[]): Promise<{ action: Action; ack: SheetAck; outcome: unknown }> {
    const action = await this.seal(this.putAction(session, lines, {}, bound));
    const { ack, done } = await this.act(action);
    return { action, ack, outcome: done === null ? null : await done };
  }

  /** A query of an operation this device sent to the machine's services. */
  async query(action: Pick<Action, 'opId' | 'opCreated'>): Promise<SheetQueried> {
    const from = this.inbox.length;
    this.sent.queries += 1;
    await this.channel.send({ t: 'query', opId: action.opId, opCreated: action.opCreated, executor: 'machine' } as ChannelMessage);
    const m = await this.next<SheetQueried>(from, (x) => x.t === 'queried' && (x as { opId?: string }).opId === action.opId);
    return { state: m.state, ...(m.reason === undefined ? {} : { reason: m.reason }), ...(m.outcome === undefined ? {} : { outcome: m.outcome }) };
  }

  /** The machine's `sheet` feed subscribed as `sub` with `credit`: its `subbed`, or its refusal (`not-offered` here, unsent, where the endpoint did not list the sheet). */
  async subscribe(sub = 'sheet', credit = 4 * 1024 * 1024): Promise<SheetSubbed> {
    if (!this.offered) return { t: 'ended', reason: 'not-offered' };
    const from = this.inbox.length;
    this.sent.subs += 1;
    await this.channel.send({ t: 'sub', sub, feed: 'sheet', cursor: null, credit } as ChannelMessage);
    const m = await this.next<FeedMessage & { epoch?: string; seq?: number }>(from, (x) => (x.t === 'subbed' || x.t === 'ended') && (x as FeedMessage).sub === sub);
    return m.t === 'subbed' ? { t: 'subbed', epoch: m.epoch!, seq: m.seq! } : { t: 'ended', reason: m.reason ?? '' };
  }

  /** More credit on the feed `sub`. */
  async credit(sub: string, bytes: number): Promise<void> {
    await this.channel.send({ t: 'credit', sub, bytes } as ChannelMessage);
  }

  /** The feed's messages so far, from `from`. */
  feed(sub = 'sheet', from = 0): FeedMessage[] {
    return (this.inbox.slice(from) as FeedMessage[]).filter((m) => m.sub === sub);
  }

  /** Every whole snapshot of the feed so far, its pages joined and read: `{sessions}`. */
  snapshots(sub = 'sheet'): Array<{ sessions: Array<Record<string, unknown>> }> {
    const out: Array<{ sessions: Array<Record<string, unknown>> }> = [];
    let text = '';
    for (const m of this.feed(sub).filter((x) => x.t === 'snap')) {
      if (m.page === 0) text = '';
      text += m.body as string;
      if (m.last === true) out.push(JSON.parse(text) as { sessions: Array<Record<string, unknown>> });
    }
    return out;
  }

  /** C6.3: a `cards` subscription of `session` as `sub` with `credit`: its `subbed`, or the `ended` that refused it. */
  async cards(sub: string, session: { lane: 'A' | 'B'; id: string }, credit = 1024 * 1024): Promise<SheetSubbed> {
    const from = this.inbox.length;
    await this.channel.send({ t: 'sub', sub, session, view: 'cards', cursor: null, credit } as ChannelMessage);
    const m = await this.next<FeedMessage & { epoch?: string; seq?: number }>(from, (x) => (x.t === 'subbed' || x.t === 'ended') && (x as FeedMessage).sub === sub);
    return m.t === 'subbed' ? { t: 'subbed', epoch: m.epoch!, seq: m.seq! } : { t: 'ended', reason: m.reason ?? '' };
  }

  /** C6.3: every whole snapshot `sub` carried so far, its pages joined and read, in order. */
  bodies(sub: string): unknown[] {
    const out: unknown[] = [];
    let text = '';
    for (const m of this.feed(sub).filter((x) => x.t === 'snap')) {
      if (m.page === 0) text = '';
      text += m.body as string;
      if (m.last === true) out.push(JSON.parse(text));
    }
    return out;
  }

  /** C6.3: the sheet part's messages on a `cards` subscription, in order (a body with a `sheet` field). */
  parts(sub: string): SheetCardsBody[] {
    return this.bodies(sub).filter((body): body is SheetCardsBody => typeof body === 'object' && body !== null && 'sheet' in body);
  }

  /** C6.3: the plane's card sets on a `cards` subscription, in order (every other body). */
  cardSets(sub: string): unknown[] {
    return this.bodies(sub).filter((body) => !(typeof body === 'object' && body !== null && 'sheet' in body));
  }

  /**
   * C6.3: the part as the page holds it: the latest cut every page of which arrived (`takePage`), whether the latest
   * message said `unavailable` (after that cut), and the latest page's `unreadable`.
   */
  part(sub: string): { whole: SheetViewWhole | null; unavailable: boolean; unreadable: boolean; wholes: number } {
    let held: HeldPages = null;
    let whole: SheetViewWhole | null = null;
    let unavailable = false;
    let unreadable = false;
    let wholes = 0;
    for (const body of this.parts(sub)) {
      if (body.sheet.state === 'unavailable') {
        unavailable = true;
        continue;
      }
      unreadable = body.sheet.unreadable;
      const taken = takePage(held, body.sheet.page);
      held = taken.held;
      if (taken.whole !== null) {
        whole = taken.whole;
        unavailable = false;
        wholes += 1;
      }
    }
    return { whole, unavailable, unreadable, wholes };
  }

  /** The feed's changes so far: `{session, summary}`. */
  changes(sub = 'sheet'): Array<{ session: string; summary: Record<string, unknown> | null }> {
    return this.feed(sub)
      .filter((m) => m.t === 'ev')
      .map((m) => m.body as { session: string; summary: Record<string, unknown> | null });
  }

  /** The reason the feed ended, or null while it goes on. */
  ended(sub = 'sheet'): string | null {
    return this.feed(sub).find((m) => m.t === 'ended')?.reason ?? null;
  }
}
