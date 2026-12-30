// The host's search prefilter. This is one inventory of evidence per engine id, not
// per reader or query. It knows neither the search words nor what matched. A positive
// here never authorizes a send: check the few winners again after the index answers.
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { ENGINE_PLACES_ENDED_CAPABILITY } from '@shared/host/socket-protocol';
import type { SessionRanks } from './authorize';
import type { CallsContext } from './calls';
import type { EndpointServices } from './services';
import type { OwnershipRead } from './rl10/ownership';
import { mayReadEnded } from './whose-session';

type Dispatch = EndpointServices['dispatch'];
type Coverage = 'filling' | 'partial' | 'complete';
type Entry = { read?: OwnershipRead | null; until: number; otherStores?: boolean };
type Choice = { session: string; read: OwnershipRead };
type IndexRecord = { placement: { target: { session: string } } | null; texts: (string | null)[] };

export async function engineHolders(dispatch: Dispatch): Promise<Set<string> | null> {
  const rows = await dispatch('engine-host', 'engine.sessions', undefined);
  if (!rows.ok || !Array.isArray(rows.value)) return null;
  const held = new Set<string>();
  for (const row of rows.value) {
    if (row?.process === 'exited') continue;
    if (typeof row?.engineSessionId !== 'string' || !row.engineSessionId) return null;
    held.add(row.engineSessionId);
  }
  return held;
}

const mine = (read: OwnershipRead, session: string, ranks: SessionRanks, member: string) =>
  read.current() && ranks.current() && ranks.recorded?.(session) === false &&
  mayReadEnded(read.statement, member, name => ranks.theirsAlone?.(name) === true);

export class SearchOwners {
  readonly #entries = new Map<string, Entry>();
  #filling = false;
  #group = Promise.resolve();

  // The bulk socket permits one outstanding ask. Wait for the preceding one,
  // never reuse its evidence for a later send. Fill yields between groups.
  group(ctx: CallsContext, ids: string[]) {
    const answer = this.#group.then(() => ctx.ownerships?.(ids)).catch(() => null);
    this.#group = answer.then(() => {});
    return answer;
  }

  moved(session: string): void { this.#entries.delete(session); }

  #remember(ctx: CallsContext, id: string, entry: Entry, read: OwnershipRead): void {
    const held: OwnershipRead = {
      statement: read.statement,
      current: () => this.#entries.get(id)?.read === held && ctx.now() < entry.until && read.current(),
    };
    entry.read = held;
  }

  // A changed statement supersedes the old one without extending the inventory's
  // lifetime. A query that happened to match must not cause a visible refill.
  revise(ctx: CallsContext, id: string, previous: OwnershipRead, next: OwnershipRead): void {
    const entry = this.#entries.get(id);
    if (entry?.read === previous && previous.current() && next.current()) this.#remember(ctx, id, entry, next);
  }

  // Even an older sminos handles only one background ask at a time; an interactive
  // read need never queue behind the rest. The bulk lane does not share that queue.
  async #fill(ctx: CallsContext, group: boolean): Promise<void> {
    if (this.#filling) return;
    this.#filling = true;
    try {
      const pending = [...this.#entries].filter(([, entry]) => entry.read === undefined);
      const width = group ? 1000 : 1;
      for (let i = 0; i < pending.length; i += width) {
        await yieldTurn();
        if (!ctx.searchOwners?.()) break;
        const batch = pending.slice(i, i + width).filter(([id, entry]) => this.#entries.get(id) === entry);
        if (!batch.length) continue;
        const ids = batch.map(([id]) => id);
        const result = group ? await this.group(ctx, ids) : null;
        const single = !group ? await ctx.ownership?.(ids[0]!, false).catch(() => null) : null;
        for (const [id, entry] of batch) {
          const read = result?.held.get(id) ?? single;
          if (read) this.#remember(ctx, id, entry, read);
          else entry.read = null;
          entry.otherStores = result?.otherStores ?? !group;
          entry.until = ctx.now() + (entry.read ? 60_000 : 5000);
        }
      }
    } finally { this.#filling = false; }
  }

  async narrow(ctx: CallsContext, rows: ReadonlyMap<string, IndexRecord>, ranks: SessionRanks, member: string, dispatch: Dispatch): Promise<EndedScope> {
    const mode = ctx.searchOwners?.();
    const scope = new EndedScope(ctx, member, this);
    if (!mode || !ctx.engineHostOffers(ENGINE_PLACES_ENDED_CAPABILITY) || !ctx.watchEngine || ctx.records.settling?.()) return scope;
    const now = ctx.now();
    const candidates = new Map<string, string>();
    for (const [app, { placement, texts }] of rows) {
      const id = placement?.target.session;
      // A continued row can still describe its predecessor. Its rights are
      // X8's, never conferred by this inventory on the row's new session.
      if (id && texts.includes(id) && ranks.recorded?.(id) === false) candidates.set(app, id);
    }
    const wanted = new Set(candidates.values());
    for (const [id, entry] of this.#entries) {
      if (!wanted.has(id) || entry.until <= now || entry.read?.current() === false) this.#entries.delete(id);
    }
    // P6: say whether unnamed history can be covered, not whether any exists.
    // No batch means there is no statement about other configuration folders.
    scope.coverage = candidates.size > 0 && mode === 'many' && ranks.theirsAlone?.() ? 'complete' : 'partial';
    let filling = false;
    for (const [app, session] of candidates) {
      let entry = this.#entries.get(session);
      if (!entry) this.#entries.set(session, entry = { until: Infinity });
      const read = entry.read;
      if (read === undefined) { filling = true; continue; }
      if (!read || entry.otherStores || read.statement.standing === 'unknown' || read.statement.record === 'unread') scope.coverage = 'partial';
      if (read && mine(read, session, ranks, member)) scope.choices.set(app, { session, read });
    }
    if (filling) {
      scope.coverage = 'filling';
      void this.#fill(ctx, mode === 'many');
    }
    await scope.prepare(ranks, dispatch);
    return scope;
  }
}

// Held from the narrowing read through the synchronous send step.
export class EndedScope {
  readonly choices = new Map<string, Choice>();
  coverage: Coverage = 'partial';
  #stop?: () => void;
  #moved = false;
  #parked = false;
  #confirmed = new Map<string, OwnershipRead>();
  #last?: SessionRanks;

  constructor(private readonly ctx: CallsContext, private readonly member: string, private readonly owners: SearchOwners) {}

  async prepare(ranks: SessionRanks, dispatch: Dispatch): Promise<void> {
    if (!this.choices.size) return;
    const watching = new Set([...this.choices.values()].map(({ session }) => session));
    this.#stop = this.ctx.watchEngine?.(watching, () => { this.#moved = true; });
    this.#parked = this.ctx.engineParked?.() === true;
    const running = this.#parked ? new Set<string>() : await engineHolders(dispatch).catch(() => null);
    for (const [app, { session, read }] of this.choices) {
      if (!running || this.#moved || running.has(session) || !mine(read, session, ranks, this.member)) {
        this.choices.delete(app);
        this.coverage = 'partial';
      }
    }
  }

  close(): void { this.#stop?.(); }

  // The single-read link starts its 240 ms deadline at enqueue, not when
  // sminos receives the ask. An unanswered check already spoils this page.
  async #singles(ids: string[]) {
    const fresh = new Map<string, OwnershipRead>();
    for (const id of ids) {
      const read = await this.ctx.ownership?.(id, true);
      if (!read) break;
      fresh.set(id, read);
    }
    return fresh;
  }

  async confirm(apps: string[], dispatch: Dispatch): Promise<void> {
    const pending = new Map<string, Choice>();
    for (const app of apps) {
      const choice = this.choices.get(app);
      if (choice) pending.set(app, choice);
    }
    if (!pending.size) return;
    // Each of the few winners gets its own fresh statement, never the inventory
    // read. Read as a group where offered so the last answer isn't a queue of 50.
    const ids = [...new Set([...pending.values()].map(({ session }) => session))];
    const fresh = ids.length > 1 && this.ctx.searchOwners?.() === 'many'
      ? (await this.owners.group(this.ctx, ids))?.held
      : await this.#singles(ids);
    const [running, ranks] = await Promise.all([this.ctx.engineParked?.() ? new Set<string>() : engineHolders(dispatch), this.ctx.ranks(this.member, true)]);
    this.#last = ranks;
    if (!running || [...this.choices.values()].some(({ session }) => running.has(session))) this.#moved = true;
    for (const [app, { session, read }] of pending) {
      const next = fresh?.get(session);
      if (next && JSON.stringify(next.statement) === JSON.stringify(read.statement)) {
        this.#confirmed.set(app, next);
      } else {
        this.#moved = true;
        if (next) this.owners.revise(this.ctx, session, read, next);
      }
    }
  }

  stands(ranks: SessionRanks, bound: (app: string, session: string) => boolean): boolean {
    if (!this.choices.size) return true; // no engine watch or parked snapshot was needed
    if (this.#moved || this.#parked !== (this.ctx.engineParked?.() === true) ||
        this.ctx.records.settling?.() || !this.ctx.engineHostOffers(ENGINE_PLACES_ENDED_CAPABILITY)) return false;
    for (const [app, { session, read }] of this.choices) {
      if (!bound(app, session) || !mine(read, session, ranks, this.member)) return false;
      const last = this.#confirmed.get(app);
      if (last && (!this.#last || !mine(last, session, this.#last, this.member))) return false;
    }
    return true;
  }

  confirmed(app: string, session: string): boolean {
    return this.choices.get(app)?.session === session && this.#confirmed.has(app);
  }
}
