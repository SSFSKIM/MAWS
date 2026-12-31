// The hosted store's engine on the machine (docs/doperpowers/plans/2026-12-03-hosted-store-h2-machine.md, M1, and its
// Interfaces' table of the link): the part of the endpoint that knows no kind. It exists only where a kind was given
// (`EndpointOptions.store`); with none, nothing of it is built and the endpoint's hello, frames and calls are today's.
//
// The link, for the whole engine:
//   off    a welcome that lists `store`: `store-ready` is sent (ready); one that does not: nothing (off)
//   ready  a `store-ask`: the link, `sites` and the enrollment it is under are taken, every kind's pass is forced, the
//          org's state is read (named)
//   named  a `store-ask` of the same link: `sites` taken, `lists` forces every pass; of another link: as an end, then as
//          ready's; the org's state read afresh on the link and caught up: fresh
//   any    the link ended: the epoch rises, the link, `sites` and fresh are cleared, list numbers start again (off)
// A named link carries the enrollment it was named under (`enrollment()`, listed or not), and every call of it is made
// with that hub, credential and ref. Every look at the link reads the enrollment written, with no await: another one
// ends the link at once, as `enrollmentChanged` does (the endpoint tells the engine in the same step it writes one, and
// this is the engine's own guard); the same one not listed now (`target()` null: a demotion) pauses it, no call made and
// the link kept, and the passes and the sweep go on from where they were once it is listed again.
// No call is made in off or ready. Lists, records and files go in named, fresh or not: they are the machine's own
// records and prove nothing of a member. The presses call and every door wait for fresh: a sweep (road.ts) is asked for
// when the state becomes fresh on a link, by a `store-ask` that says `presses`, when sminos has linked, when a kind that
// could not judge a press reads again, and by its own retry. It asks for none while sminos is not linked.
//
// What is kept across a restart is each kind's last finished list with its stamp, its holes and the backoff of a pass
// that keeps failing (`store-synced.json`, sync.ts says why; losing it costs one read), and what this machine answered of
// each press (`store-answered.json`, answered.ts; losing it loses the verdicts still owed, and nothing else).
import { RL1_CAPABILITIES, type StoreAskFrame, type StoreReadyFrame } from 'org-protocol';
import type { HubDeps } from '../hub-http';
import type { HubTarget } from '../hub-link';
import type { PressCheckContext } from '../press-check';
import type { EndpointState, StoreAnsweredFile, StoreOf, StoreSyncedFile } from '../state/store';
import { AnswerBook } from './answered';
import type { StoreKind } from './kind';
import { PressRoad } from './road';
import { KindSync, type KindKept, type PassFlags } from './sync';
import { backoffMs, jittered, STORE_TIMING, type StoreTiming } from './timing';

export type StoreEngineDeps = {
  kinds: readonly StoreKind[];
  /** The enrollment's hub, credential and ref, as HubLink's, while it is listed; null otherwise. */
  target(): HubTarget | null;
  /** The same of the enrollment written, listed or not: what a link is named under. */
  enrollment(): HubTarget | null;
  http: HubDeps;
  /** HubLink.send. */
  send(frame: StoreReadyFrame): boolean;
  /** A read of the org's state begun after the call; true: it caught up with the head the hub served. */
  readOrg(): Promise<boolean>;
  /** The policy's read-only setting. */
  readOnly(): boolean;
  /** Whether sminos's link to the endpoint is whole, without which no press is asked for (road.ts). Absent: always. */
  linked?(): boolean;
  /**
   * `store-synced.json`: read, the file for the enrollment held now (its `kinds` empty where nothing is held for it; null
   * while none is held); written whole, under the `of` it was read with (refused, thrown, once that is not the
   * enrollment held).
   */
  synced: { read(): StoreSyncedFile | null; write(next: StoreSyncedFile): void };
  /** The press check's context, one object for the engine's life (its `link` is this engine's `link()`). */
  check: PressCheckContext;
  /** `store-answered.json`, as `synced` is: the file for the enrollment held now, written whole under its `of`. */
  answered: { read(): StoreAnsweredFile | null; write(next: StoreAnsweredFile): void };
  /** A private directory for a press's fetched files (EndpointState.subdirectory). */
  scratch(): string;
  /** EndpointServices.hold, while a pass or a sweep runs. */
  hold(reason: string): () => void;
  now(): number;
  log(line: string): void;
  timing?: Partial<StoreTiming>;
};

/** `store-synced.json` as the engine reads and writes it, in the state directory `state` gives (null: none open). */
export function syncedIn(state: () => EndpointState | null): StoreEngineDeps['synced'] {
  return {
    read: () => {
      const held = state();
      const of = held?.storeOf() ?? null;
      return held === null || of === null ? null : { v: 1, of, kinds: held.storeSynced(of) ?? {} };
    },
    write: (next) => state()?.setStoreSynced(next.of, next.kinds),
  };
}

/** `store-answered.json` as the engine reads and writes it, in the state directory `state` gives (null: none open). */
export function answeredIn(state: () => EndpointState | null): StoreEngineDeps['answered'] {
  return {
    read: () => {
      const held = state();
      const of = held?.storeOf() ?? null;
      return held === null || of === null ? null : { v: 1, of, presses: held.storeAnswered(of) ?? {} };
    },
    write: (next) => {
      const held = state();
      if (held === null) throw new Error('no state directory is open');
      held.setStoreAnswered(next.of, next.presses);
    },
  };
}

/** `owed`: the reasons of the passes a pause cut off, asked for again when it ends. */
type Named = { at: 'named'; link: number; sites: readonly string[]; fresh: boolean; enrollment: HubTarget | null; paused: boolean; owed: PassFlags };
type LinkState = { at: 'off' } | { at: 'ready' } | Named | { at: 'stopped' };

/** The same enrollment as the store's calls see it: its hub, its machine and its credentials (or none on either side). */
const sameTarget = (a: HubTarget | null, b: HubTarget | null) =>
  a === null || b === null
    ? a === b
    : a.hub === b.hub && a.ref === b.ref && a.credentials.clientId === b.credentials.clientId && a.credentials.clientSecret === b.credentials.clientSecret;

export class StoreEngine {
  readonly #deps: StoreEngineDeps;
  readonly #timing: StoreTiming;
  readonly #syncs = new Map<string, KindSync>();
  readonly #book: AnswerBook;
  readonly #road: PressRoad;
  #state: LinkState = { at: 'off' };
  /** Rises at every end and every link named: a call's result is dropped once it has moved. */
  #epoch = 0;
  /** The link's list numbers, one for every list of every kind. */
  #lists = 0;
  #loaded = false;
  /** The enrollment what is kept was read under; null: none is held, and nothing is written. */
  #of: StoreOf | null = null;
  #unwatch: Array<() => void> = [];
  #poll: ReturnType<typeof setInterval> | null = null;
  #orgTimer: ReturnType<typeof setTimeout> | null = null;
  #orgTries = 0;
  #writeFailed = false;
  #oddAsk = false;
  /** By kind, the site its records were last seen to show on: under which enrollment, and when. */
  readonly #shownOn = new Map<string, { site: string; of: HubTarget; at: number }>();

  constructor(deps: StoreEngineDeps) {
    this.#deps = deps;
    this.#timing = { ...STORE_TIMING, ...deps.timing };
    for (const kind of deps.kinds) {
      if (this.#syncs.has(kind.name)) throw new Error(`the store was given two kinds named ${kind.name}`);
      // a kind that takes files must say what its door first answered, read before a press's files are fetched: else a
      // press its door applied and the engine did not record, handed again with its file gone, would end `file-missing`
      if (kind.stage !== undefined && kind.known === undefined) throw new Error(`the store's ${kind.name} kind takes files and cannot say what its door first answered (\`stage\` with no \`known\`)`);
      this.#syncs.set(
        kind.name,
        new KindSync({
          kind,
          timing: this.#timing,
          http: deps.http,
          target: () => this.#named()?.enrollment ?? null,
          readOnly: () => deps.readOnly(),
          hold: (reason) => deps.hold(reason),
          now: () => deps.now(),
          log: (line) => deps.log(line),
          link: () => {
            const named = this.#named();
            return named === null ? null : { epoch: this.#epoch, link: named.link };
          },
          nextList: () => ++this.#lists,
          staleLink: (epoch) => this.#staleLink(epoch),
          saved: () => this.#save(),
          stampMoved: () => void this.#road.verdicts(kind.name).catch(() => {}),
          readable: () => this.#road.readable(kind.name),
        }),
      );
    }
    this.#book = new AnswerBook({ read: () => deps.answered.read(), write: (next) => deps.answered.write(next), now: () => deps.now(), keepMs: this.#timing.keepMs, log: (line) => deps.log(line) });
    this.#road = new PressRoad({
      kinds: new Map(deps.kinds.map((kind) => [kind.name, kind])),
      check: deps.check,
      book: this.#book,
      http: deps.http,
      link: () => {
        const named = this.#named();
        return named === null ? null : { epoch: this.#epoch, fresh: named.fresh, target: named.enrollment };
      },
      linked: () => deps.linked?.() ?? true,
      scratch: () => deps.scratch(),
      hold: (reason) => deps.hold(reason),
      log: (line) => deps.log(line),
      timing: this.#timing,
    });
  }

  /** The kinds' watches and the slow pass. */
  start(): void {
    if (this.#state.at === 'stopped' || this.#poll !== null) return;
    this.#load();
    for (const kind of this.#deps.kinds) {
      const sync = this.#syncs.get(kind.name)!;
      try {
        this.#unwatch.push(kind.watch(() => sync.request()));
      } catch {
        this.#deps.log(`endpoint: the store's ${kind.name} watch did not start; its slow pass stands in`);
      }
    }
    this.#poll = setInterval(() => this.#each((sync) => sync.request()), this.#timing.pollMs);
    this.#poll.unref?.();
  }

  /** A connection was welcomed: `store-ready` to a hub that keeps a store. */
  welcomed(capabilities: readonly string[]): void {
    if (this.#state.at === 'stopped') return;
    if (this.#state.at !== 'off') this.ended();
    if (!capabilities.includes(RL1_CAPABILITIES.store)) return;
    if (this.#deps.send({ t: 'store-ready' })) this.#state = { at: 'ready' };
  }

  /** The hub's `store-ask`, already held to `isStoreAsk`. */
  asked(frame: StoreAskFrame): void {
    this.#named(); // a link named under an enrollment no longer written ends first
    const state = this.#state;
    if (state.at === 'off' || state.at === 'stopped') {
      if (!this.#oddAsk) this.#deps.log('endpoint: the hub sent `store-ask` to a connection that has not said it is ready; ignored');
      this.#oddAsk = true;
      return;
    }
    if (state.at === 'named' && state.link === frame.link) {
      state.sites = frame.sites;
      if (frame.lists) this.#passes({ forced: true, lists: true });
      if (frame.presses && state.fresh) this.#road.request();
      return;
    }
    if (state.at === 'named') this.#end('ready');
    this.#load();
    this.#epoch += 1;
    this.#state = { at: 'named', link: frame.link, sites: frame.sites, fresh: false, enrollment: this.#deps.enrollment(), paused: false, owed: {} };
    this.#passes({ forced: true, lists: frame.lists });
    this.#readOrg(this.#epoch);
  }

  /** The connection ended. */
  ended(): void {
    if (this.#state.at === 'stopped') return;
    this.#end('off');
  }

  /** sminos's link is whole again: the presses that waited for it are swept now. */
  sminosLinked(): void {
    if (this.#state.at === 'named') this.#road.doorsBack();
  }

  /** The policy changed: a list whose status says what the read-only setting is now, with no read. */
  policyChanged(): void {
    if (this.#state.at === 'named') this.#each((sync) => sync.request());
  }

  /** The enrollment changed (an `enroll --replace`, an unenrolment): as an end, and everything held in memory dropped. */
  enrollmentChanged(): void {
    if (this.#state.at === 'stopped') return;
    this.#end('off');
    for (const sync of this.#syncs.values()) sync.load(undefined);
    this.#book.drop();
    this.#loaded = false;
    this.#of = null;
    this.#writeFailed = false;
  }

  /** Whether `kind` is synced on the present link: a list of it sent on this link was answered, and said it is on. */
  syncs(kind: string): boolean {
    return this.#named() !== null && this.#syncs.get(kind)?.syncsOn(this.#epoch) === true;
  }

  /** The link named and the org's state read afresh on it (M3's presses wait for it); null while no link is named. */
  link(): { epoch: number; fresh: boolean; sites: readonly string[] } | null {
    const state = this.#named();
    return state === null ? null : { epoch: this.#epoch, fresh: state.fresh, sites: state.sites };
  }

  /**
   * `link()` as a look that changes nothing, for what may make no store call (the hosted store's H5, MS13: an answer to
   * `press?`): the named link where the enrollment written is the one it was named under and is listed now, else null.
   * It ends nothing, pauses nothing and resumes nothing, so it asks no pass and no sweep; a paused link it finds listed
   * again answers as `link()` would once it resumed, and is left for the engine's own next look to resume.
   */
  peekLink(): { epoch: number; fresh: boolean; sites: readonly string[] } | null {
    const state = this.#state;
    if (state.at !== 'named' || !sameTarget(this.#deps.enrollment(), state.enrollment) || this.#deps.target() === null) return null;
    return { epoch: this.#epoch, fresh: state.fresh, sites: state.sites };
  }

  /**
   * The host of the site on which `kind`'s records show, null where they show on none (docs/doperpowers/specs/2026-12-31-
   * hosted-page-whole-design.md, section 1): the first the hub names on the link, while the last list of the kind said it
   * is on. A link lost, or named again with the kind's list not answered yet, leaves the site standing for `siteMs` from
   * the loss (`#end` looks before it lets the link go), so a link that drops for a moment moves nothing; the kind said
   * off, a site the hub no longer names, another enrollment and one not listed (the hub serves no machine its org
   * removed) end it at once. A look as `peekLink` is: it calls nothing.
   */
  site(kind: string): string | null {
    const enrollment = this.#deps.target();
    const link = this.peekLink();
    const on = link === null ? null : (this.#syncs.get(kind)?.saidOn(this.#epoch) ?? null);
    const named = link?.sites[0];
    if (on === true && named !== undefined && enrollment !== null) {
      this.#shownOn.set(kind, { site: named, of: enrollment, at: this.#deps.now() });
      return named;
    }
    const held = this.#shownOn.get(kind);
    if (held === undefined) return null;
    const stands = on !== false && (link === null || link.sites.includes(held.site)) && enrollment !== null && sameTarget(enrollment, held.of) && this.#deps.now() - held.at < this.#timing.siteMs;
    if (!stands) this.#shownOn.delete(kind);
    return stands ? held.site : null;
  }

  /**
   * The named link, while the enrollment written is the one it was named under and is listed. Another enrollment ends the
   * link now, as `enrollmentChanged`; the same one not listed pauses it. Either way null is answered, and every look at
   * the link goes through here, so no call starts after. A pause that ends asks the passes and the sweep again.
   */
  #named(): Named | null {
    const state = this.#state;
    if (state.at !== 'named') return null;
    if (!sameTarget(this.#deps.enrollment(), state.enrollment)) {
      this.#deps.log('endpoint: the store\'s link was named under an enrollment no longer written; it ends, and what was held of it is dropped');
      this.enrollmentChanged();
      return null;
    }
    if (this.#deps.target() === null) {
      if (!state.paused) {
        this.#deps.log('endpoint: the store\'s link waits: its enrollment is not listed now');
        // a pass already asked for, forced, may meet the pause before it reads anything: it is owed as one
        state.owed = { forced: true, lists: state.owed.lists === true };
      }
      state.paused = true;
      return null;
    }
    if (state.paused) {
      state.paused = false;
      const epoch = this.#epoch;
      const owed = state.owed;
      state.owed = {};
      // asked once this look is answered: a pass or a sweep the pause cut off is not re-armed by itself, and a pass the
      // hub asked to be forced (`lists`) while it lasted is forced still
      queueMicrotask(() => {
        if (epoch !== this.#epoch || this.#state.at !== 'named') return;
        this.#each((sync) => sync.request(owed));
        if (this.#state.fresh) this.#road.request();
      });
    }
    return state;
  }

  /** Every kind's pass asked for with `flags`; on a paused link, its reasons are kept to be asked for when it resumes. */
  #passes(flags: PassFlags): void {
    const state = this.#state;
    if (state.at === 'named' && this.#named() === null && this.#state === state && state.paused) {
      state.owed = { forced: state.owed.forced === true || flags.forced === true, lists: state.owed.lists === true || flags.lists === true };
    }
    this.#each((sync) => sync.request(flags));
  }

  async stop(): Promise<void> {
    this.#end('stopped');
    for (const off of this.#unwatch.splice(0)) off();
    if (this.#poll !== null) clearInterval(this.#poll);
    this.#poll = null;
    for (const sync of this.#syncs.values()) sync.stop();
    this.#road.stop();
  }

  #end(next: 'off' | 'ready' | 'stopped'): void {
    for (const kind of this.#syncs.keys()) this.site(kind); // each site as the link leaves it, its time from now
    this.#epoch += 1;
    this.#lists = 0;
    this.#orgTries = 0;
    if (this.#orgTimer !== null) clearTimeout(this.#orgTimer);
    this.#orgTimer = null;
    for (const sync of this.#syncs.values()) sync.linkEnded();
    this.#road.linkEnded();
    this.#state = { at: next };
  }

  /** The hub said a list's link is not its present one: back to ready until a `store-ask` names a link. */
  #staleLink(epoch: number): void {
    if (epoch !== this.#epoch || this.#state.at !== 'named') return;
    this.#end('ready');
  }

  #each(run: (sync: KindSync) => void): void {
    for (const sync of this.#syncs.values()) run(sync);
  }

  /** The org's state read afresh on the link of `epoch`, again from `orgRetry` until it caught up. */
  #readOrg(epoch: number): void {
    const again = () => {
      if (epoch !== this.#epoch) return;
      this.#orgTries += 1;
      this.#orgTimer = setTimeout(() => {
        this.#orgTimer = null;
        this.#readOrg(epoch);
      }, jittered(backoffMs(this.#timing.orgRetry, this.#orgTries)));
      this.#orgTimer.unref?.();
    };
    this.#deps.readOrg().then(
      (caughtUp) => {
        const state = this.#state;
        if (epoch !== this.#epoch || state.at !== 'named') return;
        if (!caughtUp) return again();
        state.fresh = true;
        this.#road.request();
      },
      () => again(),
    );
  }

  /** What is kept, read once an enrollment is held (again after it changes). */
  #load(): void {
    if (this.#loaded && this.#of !== null) return;
    this.#loaded = true;
    let held: StoreSyncedFile | null = null;
    try {
      held = this.#deps.synced.read();
    } catch (error) {
      this.#deps.log(`endpoint: store-synced.json could not be read (${(error as Error).message}); nothing is held`);
    }
    this.#of = held?.of ?? null;
    for (const [name, sync] of this.#syncs) sync.load(held?.kinds[name]);
    this.#book.load();
  }

  #save(): void {
    if (this.#of === null) return;
    const kinds: Record<string, KindKept> = {};
    for (const [name, sync] of this.#syncs) kinds[name] = sync.kept();
    try {
      this.#deps.synced.write({ v: 1, of: this.#of, kinds });
      this.#writeFailed = false;
    } catch (error) {
      if (!this.#writeFailed) this.#deps.log(`endpoint: store-synced.json could not be written (${(error as Error).message}); what the sync holds is kept in memory`);
      this.#writeFailed = true;
    }
  }
}

export type { PassFlags };
