// The endpoint's policy cache (P5 O18 D7, docs/doperpowers/plans/2026-11-05-p5-o18-message-reach.md): what this machine
// knows of each session's audience, kept in `policy/cache.json` in the state directory.
//
// Remote sessions. Each entry comes from a verified `joined` or `state` snapshot of a session on another machine, as it
// arrives from the hub or as a rebuild reads it back from sminos's log: the machine that signed it (its ref), its
// audience (null: listed or org-wide), its `policyRev`, its signed `created` and its attested owners. The newest wins by
// `policyRev`, a tie by `created`, so streams arriving out of order settle on the newest, and a plain-writer snapshot of a
// higher rev clears the audience. An entry is bound to its machine as the hub's registry binds the session (D5): a
// snapshot from another machine is never taken. A rebuild restores the binding rather than choosing it, since every
// snapshot the log holds passed the hub's binding check; a session whose stored snapshots name two machines that no move
// joins (a log from before O18) is marked unbound, nothing taken from it, and the hub decides.
//
// A session moved (docs/doperpowers/plans/2026-12-27-session-transfer.md). A verified `moved` by the machine an entry is
// bound to binds it to the machine it names, its policy staying until that machine's own snapshot is newer. Writers'
// streams arrive in no order among themselves, live or in a rebuild's pages, so an entry keeps what it was told, each
// machine's newest snapshot and every move, and is settled from all of it (`settle`): from the machine it was first
// bound to along the moves, each by the machine the last one named and at a higher `home`. One told out of order counts
// once the rest is in, and a move by any other machine leads nowhere.
//
// This machine's own moves count once the hub has taken them. Each is kept as it is signed, or read back (`offer`), with
// where it stands in which log, until a `have` of the hub's covers that place (`answered`): taken, the session is
// another machine's from there on (`away`), its history here saying nothing until a move brings it back, when it starts
// anew; withheld, the move is forgotten, the session having stayed where it was.
//
// Local sessions. Their audiences come from their records (the `member` frames), never from here; what the cache keeps
// of them is their history by `policyRev`, which an `unlisted` notice's withdrawn set is checked against at signing.
//
// The rebuild. A project is `done` once its snapshots were read back whole (`snapshots?`, link.ts). A missing or
// unreadable file has none done, so every project sminos opens is read back once; a project done stays done, its later
// snapshots arriving live. One read back from a sminos that sends no `moved` (or by a build that asked for none) is read
// once more when one does: a session that moved meanwhile stands at the machine it left, or unbound, until then.
//
// The writes. The file is written whole, at once and before the change is told or signed by, for everything but one
// thing: a snapshot that says what its machine's last one said, only signed later, and settles nothing anew. A log taken in brings one with nearly
// every turn of a session, so these are gathered, written together within `GATHER_MS` or with the next change, and
// `flush`ed at stop. A process that dies before that leaves the same policy, under the earlier `created`. No more than
// that may wait: a done project is not read back and sminos has its events, so a policy, a machine or a move lost there
// stays lost until its session's next snapshot, after sminos was told it and uploads were signed by it.
import { join } from 'node:path';
import { readPrivateText, writeAtomic } from '../state/files';

/** An audience: the sorted member ids, or null for the whole org (listed, org-view or org-converse). */
export type Audience = string[] | null;

export type CachedPolicy = { machine: string; audience: Audience; policyRev: number; created: string; owners: string[] };
export type Snapshot = CachedPolicy & { session: string };
/** A `moved`, as its session's log tells it: machine `from` handed the session to `to`, its `home`th home. `project`, on this machine's own
 * alone: whose log it stands in, where what the session left here belongs. */
export type MoveTold = { from: string; to: string; home: number; project?: string };
type Policy = Omit<CachedPolicy, 'machine'>;
/** A `moved` of this machine's own the hub has not answered for yet: its session, its place in the log, and the policy it was signed with (null: none held). */
export type Offer = { session: string; move: MoveTold; policy: Policy | null; project: string; writer: string; seq: number; hash: string };
/**
 * What an entry was told (see the header): `root`, the machine whose snapshot first arrived for it, null for none; `seen`,
 * each machine's newest snapshot; `read`, the machines whose snapshots a rebuild read, and this one where the hub took a
 * move of its own; `moves`. `bound`: what it settles to,
 * null for unbound, `policy` null while no machine of its chain has said one. `sealed`: found unbound by a build that
 * kept nothing of why, so only a rebuild tells it anything.
 */
type Entry = { root: string | null; seen: Map<string, Policy>; read: Set<string>; moves: MoveTold[]; bound: { machine: string; policy: Policy | null; through: ReadonlySet<string> } | null; sealed?: true };
/** An entry on disk: its policy, or `unbound`, as before a session could move, with what it was told where that is more. */
type StoredEntry = (CachedPolicy | { unbound: true }) & { root?: string | null; seen?: Record<string, Policy>; read?: string[]; moves?: MoveTold[] };

const FILE = 'cache.json';
/** The longest a gathered write waits (see the header). */
export const GATHER_MS = 5_000;
/** The local revisions kept per session, newest first; an `unlisted` notice needs only the one before its own. */
export const HISTORY = 16;

/** `moved`: the projects read back with their moves. `offers`: this machine's moves not answered for yet. */
type Stored = { v: 1; done: string[]; moved?: string[]; offers?: Offer[]; sessions: Record<string, StoredEntry>; local: Record<string, Array<[number, Audience]>> };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isAudienceValue = (v: unknown): v is Audience => v === null || (Array.isArray(v) && v.every((m) => typeof m === 'string'));
const isRev = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

const isText = (v: unknown): v is string => typeof v === 'string';
const isPolicy = (v: unknown): v is Policy => isObject(v) && isAudienceValue(v.audience) && isRev(v.policyRev) && isText(v.created) && Array.isArray(v.owners) && v.owners.every(isText);
const isMoveTold = (v: unknown): v is MoveTold => isObject(v) && isText(v.from) && isText(v.to) && isRev(v.home) && v.home > 0 && (v.project === undefined || isText(v.project));
const isOffer = (v: unknown): v is Offer => isObject(v) && isText(v.session) && isMoveTold(v.move) && (v.policy === null || isPolicy(v.policy)) && isText(v.project) && isText(v.writer) && isRev(v.seq) && isText(v.hash);
/** Whether `a` says what `b` says, whenever each was signed. */
const samePolicy = (a: Policy, b: Policy) => a.policyRev === b.policyRev && JSON.stringify([a.audience, a.owners]) === JSON.stringify([b.audience, b.owners]);
const policyOf = ({ audience, policyRev, created, owners }: Policy): Policy => ({ audience, policyRev, created, owners: [...owners] });

/** An entry read from the file, or null for none; one that holds only its policy was told that machine's snapshot alone. */
function readEntry(v: unknown): Entry | null {
  if (!isObject(v)) return null;
  const { machine } = v;
  const bound = isText(machine) && isPolicy(v) ? { machine, policy: policyOf(v) } : null;
  if (bound === null && v.unbound !== true) return null;
  const { root, seen, read, moves } = v as Partial<Record<keyof StoredEntry, unknown>>;
  if (isObject(seen) && Object.values(seen).every(isPolicy) && Array.isArray(read) && read.every(isText) && Array.isArray(moves) && moves.every(isMoveTold) && (root === null || isText(root))) {
    return settle({ root, seen: new Map(Object.entries(seen as Record<string, Policy>)), read: new Set(read), moves, bound: null });
  }
  if (bound === null) return { root: null, seen: new Map(), read: new Set(), moves: [], bound: null, sealed: true };
  return settle({ root: bound.machine, seen: new Map([[bound.machine, bound.policy]]), read: new Set(), moves: [], bound: null });
}

/** An entry for the file (`StoredEntry`): a build before moves reads its policy and passes over the rest. */
function stored(entry: Entry): StoredEntry {
  const policy = entry.bound?.policy ?? null;
  const head = policy === null ? { unbound: true as const } : { machine: entry.bound!.machine, ...policy };
  if (entry.sealed || (policy !== null && entry.seen.size === 1 && entry.read.size === 0 && entry.moves.length === 0)) return head;
  return { ...head, root: entry.root, seen: Object.fromEntries(entry.seen), read: [...entry.read], moves: entry.moves };
}

/** The machine the moves lead to from `root`, and every machine on the way. */
function follow(root: string, moves: readonly MoveTold[]): { machine: string; through: ReadonlySet<string> } {
  const through = new Set([root]);
  let machine = root;
  let home = 0;
  for (;;) {
    const next = moves.filter((m) => m.from === machine && m.home > home).sort((a, b) => a.home - b.home)[0];
    if (next === undefined) return { machine, through };
    ({ to: machine, home } = next);
    through.add(machine);
  }
}

/**
 * `entry` with what it was told settled. Every machine it has a snapshot of by right, the one first bound (`root`) and
 * those a rebuild read, must lie on one chain of moves, which starts at one of them (a rebuild reads them in any order);
 * else it is unbound. It is bound where that chain leads. Its policy is the newest any machine on the way said, from the
 * root on where it has one: what a machine before that said is no word on a session first met later.
 */
function settle(entry: Entry): Entry {
  entry.bound = null;
  const told = [...(entry.root === null ? [] : [entry.root]), ...[...entry.read].sort()];
  for (const start of told) {
    const { machine, through } = follow(start, entry.moves);
    if (!told.every((m) => through.has(m))) continue;
    let policy: Policy | null = null;
    for (const m of entry.root === null ? through : follow(entry.root, entry.moves).through) {
      const said = entry.seen.get(m);
      if (said !== undefined && (policy === null || newer(said, policy))) policy = said;
    }
    entry.bound = { machine, policy, through };
    return entry;
  }
  return entry;
}

/** Whether `a` is newer than `b`: a higher `policyRev`, or the same and a later `created`. */
export const newer = (a: { policyRev: number; created: string }, b: { policyRev: number; created: string }) => a.policyRev > b.policyRev || (a.policyRev === b.policyRev && a.created > b.created);

/** Adds `move` to what `entry` was told, one of each machine and home (the hub takes no second). Whether it was news. */
function tellMove(entry: Entry, { from, to, home, project }: MoveTold): boolean {
  if (entry.moves.some((m) => m.from === from && m.home === home)) return false;
  entry.moves = [...entry.moves, { from, to, home, ...(project === undefined ? {} : { project }) }];
  return true;
}

export class PolicyCache {
  readonly #dir: (() => string) | null;
  readonly #log: (line: string) => void;
  readonly #own: () => string | null;
  #loaded = false;
  readonly #entries = new Map<string, Entry>();
  readonly #done = new Set<string>();
  readonly #moved = new Set<string>();
  #offers: Offer[] = [];
  readonly #local = new Map<string, Map<number, Audience>>();
  /** The gathered write to come, null for none; once `#stopped`, nothing is gathered. */
  #gathered: ReturnType<typeof setTimeout> | null = null;
  #stopped = false;

  /**
   * `dir` gives `policy/` (made private on first use); null holds the cache in memory only (a suite's). `own` gives this
   * machine's ref, null while it has none.
   */
  constructor(dir: (() => string) | null, log: (line: string) => void, own: () => string | null = () => null) {
    this.#dir = dir;
    this.#log = log;
    this.#own = own;
  }

  /** A remote session's policy, or null: unknown, unbound (its log names two machines), or moved to this machine. */
  get(session: string): CachedPolicy | null {
    const bound = this.#load().get(session)?.bound ?? null;
    return bound === null || bound.policy === null || bound.machine === this.#own() ? null : { machine: bound.machine, ...bound.policy };
  }

  /** Whether the cache holds a bound policy for `session`. */
  confirmed(session: string): boolean {
    return this.get(session) !== null;
  }

  /** Every remote session with a bound policy. */
  policies(): Array<[string, CachedPolicy]> {
    return [...this.#load().keys()].flatMap((session) => {
      const policy = this.get(session);
      return policy === null ? [] : [[session, policy] as [string, CachedPolicy]];
    });
  }

  /**
   * A verified snapshot of a remote session: taken when it is newer than the entry held and from its bound machine;
   * whether the entry moved. `rebuild`: read back from the log, where a second machine no move joins leaves it unbound.
   */
  take(snapshot: Snapshot, rebuild = false): boolean {
    const { session, machine } = snapshot;
    return this.#tell(session, rebuild, (entry) => {
      const held = entry.seen.get(machine);
      const news = held === undefined || newer(snapshot, held);
      const first = !rebuild && entry.root === null && entry.read.size === 0;
      const reads = rebuild && !entry.read.has(machine);
      if (first) entry.root = machine;
      if (news) entry.seen.set(machine, policyOf(snapshot));
      if (reads) entry.read.add(machine);
      if (news && held !== undefined && samePolicy(held, snapshot) && !reads && !first) return 'later';
      return news || reads || first;
    });
  }

  /**
   * A verified `moved` of a session by another machine; whether the entry moved. `rebuild` as `take`'s. One that arrives
   * and brings the session back to this machine ends what the history here says of it: another machine moved its policy.
   */
  move(session: string, move: MoveTold, rebuild = false): boolean {
    const was = this.away(session);
    const moved = this.#tell(session, rebuild, (entry) => tellMove(entry, move));
    if (!rebuild && was && !this.away(session)) this.forgetLocal(session);
    return moved;
  }

  /** This machine's own `moved` kept until the hub answers for it (see the header), the latest told of its place; one it
   * answered for already is no news. */
  offer(offer: Offer): void {
    const entry = this.#load().get(offer.session);
    if (entry?.moves.some((m) => m.from === offer.move.from && m.home === offer.move.home && m.to === offer.move.to)) return;
    const held = this.#offers.find((o) => o.project === offer.project && o.writer === offer.writer && o.seq === offer.seq);
    if (JSON.stringify(held) === JSON.stringify(offer)) return;
    this.#offers = [...this.#offers.filter((o) => o !== held), offer];
    this.#save();
  }

  /**
   * What the hub's `have` says of each move offered in `project`: `of` answers whether it took the one offered,
   * holds something else at its place (a tombstone, another event), or says nothing of it yet. One taken binds its session where it leads, whatever the entry was first bound
   * to: the hub's binding was this machine's. The sessions it moved.
   */
  answered(project: string, of: (offer: Offer) => 'taken' | 'withheld' | null): string[] {
    this.#load();
    const told = this.#offers.filter((o) => o.project === project).flatMap((offer) => ((verdict) => (verdict === null ? [] : [{ offer, verdict }]))(of(offer)));
    if (told.length === 0) return [];
    const moved = told.filter(({ offer: { session, move, policy, project }, verdict }) => verdict === 'taken' && this.#left(session, { ...move, project }, policy)).map(({ offer }) => offer.session);
    // After what they tell: each of those is written as it is told, with every offer not yet settled still beside it.
    this.#offers = this.#offers.filter((o) => !told.some(({ offer }) => offer === o));
    this.#save();
    return moved;
  }

  #left(session: string, move: MoveTold, policy: Policy | null): boolean {
    return this.#tell(session, true, (entry) => {
      const held = entry.seen.get(move.from);
      const news = policy !== null && (held === undefined || newer(policy, held));
      if (news) entry.seen.set(move.from, policyOf(policy));
      const tells = tellMove(entry, move);
      const joins = (a: string, b: string) => follow(a, entry.moves).through.has(b);
      const strays = entry.root !== null && !joins(entry.root, move.from) && !joins(move.from, entry.root);
      if (strays) entry.root = null;
      const reads = !entry.read.has(move.from);
      entry.read.add(move.from);
      return news || tells || strays || reads;
    });
  }

  /** Whether this machine gave the session away and it has not come back. */
  away(session: string): boolean {
    const own = this.#own();
    const bound = this.#load().get(session)?.bound ?? null;
    return own !== null && bound !== null && bound.machine !== own && bound.through.has(own);
  }

  /**
   * What stays here of a session this machine gave away: the project it left in, and the owners it had, those of them the
   * newest policy known still names; null for any other session, and where no such owner is known.
   */
  given(session: string): { owners: string[]; project: string } | null {
    if (!this.away(session)) return null;
    const own = this.#own()!;
    const { seen, moves, bound } = this.#load().get(session)!;
    const { project } = moves.filter((m) => m.from === own).sort((a, b) => b.home - a.home)[0] ?? {};
    const now = bound?.policy?.owners ?? [];
    const owners = (seen.get(own)?.owners ?? []).filter((owner) => now.includes(owner));
    return owners.length === 0 || project === undefined ? null : { owners, project };
  }

  /**
   * Tells the session's entry something and settles it; whether what it says changed. `tell` answers whether it was news,
   * `later` for what may be gathered (see the header).
   */
  #tell(session: string, rebuild: boolean, tell: (entry: Entry) => boolean | 'later'): boolean {
    const entries = this.#load();
    const entry: Entry = entries.get(session) ?? { root: null, seen: new Map(), read: new Set(), moves: [], bound: null };
    if (entry.sealed && !rebuild) return false;
    const said = (e: Entry) => JSON.stringify(e.bound === null ? null : [e.bound.machine, e.bound.policy]);
    const before = said(entry);
    const was = entry.bound;
    const news = tell(entry);
    if (news === false) return false;
    delete entry.sealed;
    settle(entry);
    entries.set(session, entry);
    if (was !== null && entry.bound === null) this.#log(`endpoint: the log holds snapshots of session ${session.slice(0, 64)} from two machines: the policy cache leaves it unbound, and the hub decides`);
    const now = entry.bound;
    // The later word can settle a tie between two machines anew: then what the entry says has changed after all.
    const stands = now === null ? was === null : was !== null && now.machine === was.machine && now.policy !== null && was.policy !== null && samePolicy(now.policy, was.policy);
    if (news === 'later' && stands) this.#gather();
    else this.#save();
    return said(entry) !== before;
  }

  /** Whether `project`'s snapshots were read back whole. */
  done(project: string): boolean {
    this.#load();
    return this.#done.has(project);
  }

  /** `project`'s snapshots read back whole, `moves` with its `moved` events: kept, so it is not read back again for them. */
  markDone(project: string, moves = false): void {
    this.#load();
    if (this.#done.has(project) && (!moves || this.#moved.has(project))) return;
    this.#done.add(project);
    if (moves) this.#moved.add(project);
    this.#save();
  }

  /** Whether `project` was read back with its moves (see the header). */
  doneWithMoves(project: string): boolean {
    this.#load();
    return this.#moved.has(project);
  }

  /**
   * A local session's audience at `policyRev`, as its record stood (the newest computed for that rev); nothing of one
   * this machine gave away, whose record outlives the move by a moment.
   */
  remember(session: string, policyRev: number, audience: Audience): void {
    this.#load();
    if (this.away(session)) return;
    let revs = this.#local.get(session);
    if (revs === undefined) this.#local.set(session, (revs = new Map()));
    if (revs.has(policyRev) && JSON.stringify(revs.get(policyRev)) === JSON.stringify(audience)) return;
    revs.set(policyRev, audience);
    for (const rev of [...revs.keys()].sort((a, b) => b - a).slice(HISTORY)) revs.delete(rev);
    this.#save();
  }

  /** A local session's audience at the newest rev before `policyRev`, or undefined when the cache holds none, or the
   * session is another machine's now. */
  before(session: string, policyRev: number): { policyRev: number; audience: Audience } | undefined {
    if (this.away(session)) return undefined;
    const revs = this.#local.get(session);
    if (revs === undefined) return undefined;
    const earlier = [...revs.keys()].filter((rev) => rev < policyRev).sort((a, b) => b - a)[0];
    return earlier === undefined ? undefined : { policyRev: earlier, audience: revs.get(earlier) ?? null };
  }

  /**
   * Ticket 851 (R4-6): a local session's history dropped, kept for a member the endpoint processed before it heard the
   * session was a prestart's hidden pin, which keeps no audience until its commit.
   */
  forgetLocal(session: string): void {
    this.#load();
    if (this.#local.delete(session)) this.#save();
  }

  /** Writes what is gathered now. */
  flush(): void {
    if (this.#gathered !== null) this.#save();
  }

  /** The endpoint stops: what is gathered is written, and nothing is gathered after. */
  stop(): void {
    this.#stopped = true;
    this.flush();
  }

  /** Drops what was read: the state directory's records were moved aside, and the file is read anew. */
  forget(): void {
    this.flush(); // the file stays where it is, so it holds all that was known
    this.#loaded = false;
    this.#entries.clear();
    this.#done.clear();
    this.#moved.clear();
    this.#offers = [];
    this.#local.clear();
  }

  #load(): Map<string, Entry> {
    if (this.#loaded) return this.#entries;
    this.#loaded = true;
    if (this.#dir === null) return this.#entries;
    let text: string | null = null;
    try {
      text = readPrivateText(join(this.#dir(), FILE));
    } catch (error) {
      this.#log(`endpoint: the policy cache could not be read (${(error as Error).message}); it is rebuilt from the log`);
    }
    if (text === null) return this.#entries;
    let read: unknown;
    try {
      read = JSON.parse(text);
    } catch {
      this.#log('endpoint: the policy cache is not JSON; it is rebuilt from the log');
      return this.#entries;
    }
    if (!isObject(read) || read.v !== 1 || !Array.isArray(read.done) || !isObject(read.sessions) || !isObject(read.local)) {
      this.#log('endpoint: the policy cache is not one this endpoint reads; it is rebuilt from the log');
      return this.#entries;
    }
    for (const [session, kept] of Object.entries(read.sessions)) {
      const entry = readEntry(kept);
      if (entry !== null) this.#entries.set(session, entry);
    }
    for (const project of read.done) if (typeof project === 'string') this.#done.add(project);
    for (const project of Array.isArray(read.moved) ? read.moved : []) if (typeof project === 'string') this.#moved.add(project);
    this.#offers = (Array.isArray(read.offers) ? read.offers : []).filter(isOffer);
    for (const [session, revs] of Object.entries(read.local)) {
      if (!Array.isArray(revs)) continue;
      const held = new Map<number, Audience>();
      for (const pair of revs) if (Array.isArray(pair) && isRev(pair[0]) && isAudienceValue(pair[1])) held.set(pair[0], pair[1]);
      this.#local.set(session, held);
    }
    return this.#entries;
  }

  /** The file written within `GATHER_MS`, with whatever else changed by then. */
  #gather(): void {
    if (this.#stopped) return this.#save();
    if (this.#dir === null || this.#gathered !== null) return;
    this.#gathered = setTimeout(() => this.#save(), GATHER_MS);
    this.#gathered.unref();
  }

  #save(): void {
    if (this.#gathered !== null) clearTimeout(this.#gathered);
    this.#gathered = null;
    if (this.#dir === null) return;
    const file: Stored = {
      v: 1,
      done: [...this.#done],
      ...(this.#moved.size === 0 ? {} : { moved: [...this.#moved] }),
      ...(this.#offers.length === 0 ? {} : { offers: this.#offers }),
      sessions: Object.fromEntries([...this.#entries].map(([session, entry]) => [session, stored(entry)])),
      local: Object.fromEntries([...this.#local].map(([session, revs]) => [session, [...revs]])),
    };
    try {
      writeAtomic(this.#dir(), FILE, JSON.stringify(file));
    } catch (error) {
      // Held in memory meanwhile, and written whole with the next change.
      this.#log(`endpoint: the policy cache could not be written: ${(error as Error).message}`);
    }
  }
}
