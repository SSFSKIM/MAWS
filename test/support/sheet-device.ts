// The suites' and the live rig's client of a machine's question sheet over a test device's sealed channel (the question
// sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P8): the view read page by page and held
// as a surface holds it (`takePage`), a lookup, a body, the list, a put as an act (sealed new, resealed under its
// operation id, or sent again as the same bytes), and a query of its operation. It counts what it sent, so a suite can
// say a device asked nothing. M3 adds its capability gate: it sends only where the endpoint's `h2` lists `rl2.sheet`.
import type { Action, Channel, ChannelMessage } from 'org-protocol';
import type { TestDevice } from '../../apps/org-protocol/test-support/test-device.ts';
import type { SheetLine } from '@shared/sheet/model';
import { takePage, type HeldPages, type SheetViewPage, type SheetViewWhole } from '@shared/sheet/view';

export type SheetCallAnswer = { ok: true; output: unknown } | { ok: false; code: string };
export type SheetAck = { state: 'accepted' } | { state: 'refused'; reason: string };
export type SheetQueried = { state: string; reason?: string; outcome?: unknown };

const WAIT_MS = 20_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class SheetDevice {
  readonly inbox: ChannelMessage[] = [];
  /** What this client sent: calls, acts and queries. */
  readonly sent = { calls: 0, acts: 0, queries: 0 };

  constructor(
    readonly device: TestDevice,
    readonly channel: Channel,
    readonly machine: string,
  ) {
    channel.onMessage((message) => void this.inbox.push(message));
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

  /** A call of the sheet, answered by its result: the output, or the refusal's code. */
  async call(name: string, input: unknown): Promise<SheetCallAnswer> {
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
  putAction(session: string, lines: readonly SheetLine[], fields: Partial<Pick<Action, 'opId' | 'opCreated' | 'session' | 'context' | 'requestDigest'>> = {}): Action {
    return this.device.action({ machine: this.machine, action: 'sheet.put', args: { session, lines }, ...fields });
  }

  /** Sends `action` as an act: its `ack`, and (accepted) a promise of its `done`'s outcome. */
  async act(action: Action): Promise<{ ack: SheetAck; done: Promise<unknown> | null }> {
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
  async put(session: string, lines: readonly SheetLine[]): Promise<{ action: Action; ack: SheetAck; outcome: unknown }> {
    const action = this.putAction(session, lines);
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
}
