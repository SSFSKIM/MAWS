// What a press on another machine's page would stop, and the press itself (behind `rl2.machine-restart`;
// docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md; the contract, src/shared/machine/restart.ts).
//
// Who may manage the machine is told what they may see, and nothing says that there is more: no count, no time, no
// `known: false` that comes of a session they can't see. A part that is well, one that rests and an older terminals' part
// that holds only what they aren't told of are one answer, so nobody learns from here that somebody works there.
//
// `start` is what was shown, as a word: the part's process or its stop, and where terminals would end, exactly those that
// were told. It is made under a key that goes with this process, so what is in it can't be read from it, and a press kept
// over a restart of `mawsd` is refused.
import { createHmac, randomBytes } from 'node:crypto';
import type { RestartArgs, RestartPart, RestartRefusal, Stops, StopsInput, StopsItem } from '@shared/machine/restart';
import type { HeldTerminal, MachineRenew } from '../mawsd/machine-renew';
import type { SessionRanks } from './authorize';
import type { EffectResult } from './endpoint-actions';
import type { HeldSession } from './record-policy';

export interface MachineRestartContext {
  customizing(): boolean;
  renew(): MachineRenew | null; // null: a mawsd that gives none, which has nothing to press
  /** The member's rights and standing now; what is asked of it once it isn't `current` is refused. */
  ranks(member: string): Promise<SessionRanks>;
  /** Why no act is taken from anyone now, as every act is refused for it. */
  closed(): 'read-only' | 'state-too-old' | null;
  /** The sessions sminos said it has, each with whether `endpoint.listings` lists it, and whether that is all of them. */
  sessions(): { held: readonly (HeldSession & { listed: boolean })[]; whole: boolean };
  /** The app session a terminal session's own terminals are under, where the loaded index knows. */
  appOf(engineSession: string): string | null;
  /** The engine session an app session runs as now, whose record alone says who may see what runs under it; null where two can't be told apart. */
  current(app: string): string | null;
  /** That index is loaded. */
  indexed(): boolean;
  /** The engine host's process that said it can't write down what is asked; null: none did, or another one has said since that it can. */
  chatsClosed(): { by: string | null } | null;
}
export type StopsResult = { ok: true; output: Stops; current: () => boolean } | { ok: false; code: string };
type Visible = { listed: Set<string>; viewed: Map<string, string>; placed: boolean; whole: boolean; stamp: string };
type Step = () => StopsResult | Promise<Step>;
type Terminal = Extract<StopsItem, { kind: 'terminal' }>;

/**
 * What there is to press: `ends`, whose terminals go, `unknown` those of a part that can't be asked. `older`: it can't be
 * handed over. `quiet`: it is handed over at a quiet moment, said also of one that rests by now, which nobody learns.
 */
type Fault = { id: string; ends: 'none' | 'told' | 'unknown'; older: boolean; quiet?: true };

const refused = (code: RestartRefusal | string): EffectResult => ({ ok: false, error: { code } });
const inOrder = (items: StopsItem[]): StopsItem[] => {
  const key = (item: StopsItem) => (item.kind === 'terminal' ? `${item.kind} ${item.ptyId}` : `${item.kind} ${item.session}`);
  return items.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)); // the order things came in tells of the others
};

export class MachineRestart {
  readonly #ctx: MachineRestartContext;
  readonly #key = randomBytes(32);
  readonly #out = new Set<RestartPart>();

  constructor(ctx: MachineRestartContext) {
    this.#ctx = ctx;
  }

  /** `machine.stops`: made in the step its answer goes in, on rights that stand then. */
  async stops(member: string, input: StopsInput): Promise<Step> {
    const ranks = await this.#ctx.ranks(member);
    const may = () => ranks.holdsRight('machine-admin');
    const renew = this.#ctx.renew();
    const held = may() && ranks.holdsRight('shell') ? ((await renew?.terminals()) ?? null) : null;
    return () => {
      if (!ranks.current()) return this.stops(member, input);
      if (!may()) return { ok: false, code: 'grade' };
      const closed = this.#ctx.closed();
      if (closed !== null) return { ok: false, code: closed };
      // Only member owners may hear about setup, even when another manager can restart this machine.
      if (input.of !== 'terminals' && ranks.ownsItself?.() && this.#ctx.customizing()) return { ok: false, code: 'setup-running' };
      const visible = this.#visible(ranks);
      const output = this.#answer(input, ranks, renew, held, visible);
      // The ranks' stamp covers grants, not session records or their placement. The paced link may wait
      // even after making the answer: compare who could be named again before its first byte goes.
      const current = () => may() && this.#ctx.closed() === null && this.#visible(ranks).stamp === visible.stamp;
      return { ok: true, output, current };
    };
  }

  /**
   * `machine.restart`, decided and stepped up already: what was shown is looked at again, and the part pressed in the same
   * step. A word is compared before anything stands still for it, so one that nobody was given holds up nobody.
   */
  async restart(member: string, { part, start, chats }: RestartArgs): Promise<EffectResult> {
    const renew = this.#ctx.renew();
    if (renew === null) return refused('changed');
    const busy = () => this.#out.has(part) || renew.renewing(part);
    if (busy()) return refused('busy');
    const shown = (held: readonly HeldTerminal[] | null, ranks: SessionRanks): boolean => {
      const fault = this.#fault(part, renew);
      if (fault === null) return false;
      if (fault.ends !== 'told') return this.#word(part, fault, []) === start;
      const told = held === null ? [] : this.#told(held, ranks, chats);
      return told.length > 0 && this.#word(part, fault, told) === start;
    };
    let ranks = await this.#standing(member);
    let no = this.#refusal(ranks);
    if (no !== null) return refused(no);
    let held: HeldTerminal[] | null = null;
    if (this.#fault(part, renew)?.ends === 'told' && ranks.holdsRight('shell')) {
      held = await renew.terminals();
      ranks = await this.#standing(member);
      no = this.#refusal(ranks);
      if (no !== null) return refused(no);
    }
    const fault = this.#fault(part, renew);
    if (fault === null || !shown(held, ranks)) return refused('changed');
    if (busy()) return refused('busy');
    if (part === 'chats' && ranks.ownsItself?.() && this.#ctx.customizing()) return refused('setup-running');
    this.#out.add(part);
    try {
      if (part === 'chats') {
        const why = fault.older ? 'older' : renew.room();
        return why !== null ? refused(why) : this.#pressed(await renew.chats());
      }
      return this.#pressed(
        await renew.endTerminals(fault.id, async (now) => {
          const last = await this.#standing(member);
          return () => this.#refusal(last) === null && shown(now, last);
        }),
      );
    } finally {
      this.#out.delete(part);
    }
  }

  #visible(ranks: SessionRanks): Visible {
    const { held, whole } = this.#ctx.sessions();
    const listed = held.filter((each) => each.listed && this.#holds(ranks, each, 'list'));
    const viewed = this.#viewed(ranks);
    const placed = this.#ctx.indexed() || !held.some((each) => each.target.lane === 'A' && this.#holds(ranks, each, 'view'));
    const stamp = JSON.stringify([whole, placed, listed.map(({ listingId, target }) => [listingId, target]), [...viewed].map(([app, id]) => [app, id, this.#ctx.current(app)])]);
    return { listed: new Set(listed.map((each) => each.listingId!)), viewed, placed, whole, stamp };
  }

  #answer({ of, chats }: StopsInput, ranks: SessionRanks, renew: MachineRenew | null, held: HeldTerminal[] | null, { listed, viewed, placed, whole }: Visible): Stops {
    const terminals = held === null ? [] : this.#told(held, ranks, chats, viewed);
    const known = held !== null && placed;
    const sessions = [...listed].map((session): StopsItem => ({ kind: 'session', session }));
    if (of === 'update') {
      const open = new Set(renew?.pages() ?? []);
      const pages = [...viewed].flatMap(([app, session]): StopsItem[] => (open.has(app) ? [{ kind: 'page', session }] : []));
      return { can: 'yes', stops: inOrder(pages), goesOn: inOrder([...sessions, ...terminals]), known: { stops: whole, goesOn: whole && known } };
    }
    const fault = renew === null ? null : this.#fault(of, renew);
    if (fault === null || renew === null || (fault.ends === 'told' && terminals.length === 0)) {
      return { can: 'nothing', stops: [], goesOn: [], known: { stops: of === 'chats' || (whole && known), goesOn: true } };
    }
    const asked = renew.renewing(of) && { asked: true as const }; // a page that waits for it learns here that it was given up
    if (of === 'terminals') {
      const stops = fault.ends === 'told' ? terminals : [];
      return { can: 'yes', start: this.#word(of, fault, stops), ...asked, stops: inOrder(stops), goesOn: inOrder(sessions), known: { stops: fault.ends === 'none' || (fault.ends === 'told' && whole && placed), goesOn: whole } };
    }
    const why = fault.older ? 'older' : renew.room();
    return { can: why ?? 'yes', ...(why === null && { start: this.#word(of, fault, []) }), ...asked, ...(fault.quiet && { quiet: true }), stops: [], goesOn: inOrder([...sessions, ...terminals]), known: { stops: true, goesOn: whole && known } };
  }

  /**
   * What a press would mend. One whose place is held is tried again by itself, and another build's engine host is never
   * ended from here. A chats' part that said it can't write is known by its process, and is the same one once it rests:
   * whether it does is nobody's to know. Of the one after it nothing is known until it has said whether it can.
   */
  #fault(part: RestartPart, renew: MachineRenew): Fault | null {
    const stands = renew.stands(part);
    if (stands.is === 'stopped') return { id: stands.id, ends: 'none', older: false };
    if (part === 'terminals') {
      if (stands.is === 'refuses') return { id: stands.id, ends: 'unknown', older: false };
      return stands.is === 'runs' && stands.otherBuild ? { id: stands.id, ends: 'told', older: false } : null;
    }
    const closed = this.#ctx.chatsClosed();
    if (closed === null || closed.by === null || (stands.is === 'runs' ? stands.id !== closed.by : stands.is !== 'rests')) return null;
    return { id: `closed ${closed.by}`, ends: 'none', older: stands.is === 'runs' && !stands.handsOver, quiet: true };
  }

  /** The terminals the member is told of: those of a session they may view, and of the chats they named, under the right to terminals. */
  #told(held: readonly HeldTerminal[], ranks: SessionRanks, chats: readonly string[] | undefined, viewed = this.#viewed(ranks)): Terminal[] {
    if (!ranks.holdsRight('shell')) return [];
    return held.flatMap(({ ptyId, appSessionId, chat, cwd }): Terminal[] => {
      if (appSessionId === null) return chat !== null && chats?.includes(chat) === true ? [{ kind: 'terminal', ptyId, chat, cwd }] : [];
      const session = viewed.get(appSessionId);
      return session === undefined ? [] : [{ kind: 'terminal', ptyId, session, cwd }];
    });
  }

  /** The app sessions whose terminals and pages the member may be told of, each with the id it is listed by. */
  #viewed(ranks: SessionRanks): Map<string, string> {
    const viewed = new Map<string, string>();
    for (const each of this.#ctx.sessions().held) {
      const app = each.target.lane === 'B' ? each.listingId : this.#ctx.appOf(each.target.session);
      if (app === null || each.listingId === null || this.#ctx.current(app) !== each.target.session) continue;
      if (this.#holds(ranks, each, 'view')) viewed.set(app, each.listingId);
    }
    return viewed;
  }

  #holds(ranks: SessionRanks, { target }: HeldSession, grade: 'list' | 'view'): boolean {
    return ranks.holds(target.lane === 'A' ? { target } : { target }, grade); // each lane's own placement, which the union isn't
  }

  #word(part: RestartPart, fault: Fault, terminals: readonly Terminal[]): string {
    return createHmac('sha256', this.#key).update(JSON.stringify([part, fault.ends, fault.id, terminals.map((each) => each.ptyId).sort()])).digest('base64url');
  }

  async #standing(member: string): Promise<SessionRanks> {
    for (;;) {
      const ranks = await this.#ctx.ranks(member);
      if (ranks.current()) return ranks;
    }
  }

  #refusal(ranks: SessionRanks): string | null {
    if (!ranks.current()) return 'changed';
    return ranks.holdsRight('machine-admin') ? this.#ctx.closed() : 'grade';
  }

  #pressed(answer: Awaited<ReturnType<MachineRenew['chats']>>): EffectResult {
    return answer === 'taken' ? { ok: true, value: { taken: true } } : refused(answer === 'nothing' ? 'changed' : answer);
  }
}
