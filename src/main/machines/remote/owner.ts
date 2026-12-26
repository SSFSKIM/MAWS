// One owner above a machine's link (RW4, docs/doperpowers/specs/2026-12-24-rw4-remote-runtime-design.md, *One owner above
// the link*): what the app holds of that machine, in one record its consumers read rather than each keeping its own idea
// of the connection. The link (link.ts) says when a channel carries and when it ended; the acts keep their one owner
// (acts.ts), and nothing here ever sends one again.
//
// - The machine: its phase (`phase`, O-39's rule from the link's own words) and how many times it came up in this run.
// - A view: one open session, on whatever subscriptions it has had. Its state says whether what is drawn is known to be
//   the machine's now:
//     unknown      nothing of it was ever delivered here
//     last known   what was delivered; nothing vouches for it (`reason` says what went: the channel, the machine's own
//                  service, the subscription)
//     catching up  its subscription was answered and is not through yet
//     current      its stream's `ready` came: everything up to the point the machine named was delivered, but the parts
//                  `missing` names, which the machine couldn't read
//     unverified   the machine's endpoint sends no such mark (`rl2.ready-mark`): what it sends is drawn and acts as it did
//                  before views had a state, and nothing says it is current
//   (its shape and each reason: RemoteViewSchema, src/shared/ipc/schema/remote.ts)
//   A lost channel, a pause and an end move it at once, whatever the link still reports in its grace.
// - A retry: what a consumer asks again (a subscription ended, a read that failed). It waits on a backoff while the link
//   carries, on nothing while it doesn't, and runs at once when a channel becomes current or a probe is answered, its
//   backoff started over: no old timer decides when a view returns.
//
// The order at a channel is the link's (subs.ts): what is on screen and what may wait for a person first, everything else
// once those were served, failed or had their time (`turn`).
import type { LinkPhase } from '@shared/ipc/remote-unavailable';
import type { RemoteView, ViewReason } from '@shared/ipc/schema/remote';
import { phaseOf } from '@shared/machine/link-phase';
import { isStopped } from '@shared/machine/view-words';
import { REMOTE_ACT_PENDING_MS } from '@shared/machine/remote-pending';
import type { LinkState } from '../manager';
import { peerLists } from './capabilities';
import type { RemoteLink, Subscription, SubscribeRequest, SubscriptionSink } from './link';

const READY = 'rl2.ready-mark';
/** Ends that say the person may not see the session (any more). */
const NO_ACCESS: ReadonlySet<string> = new Set(['removed', 'grade']);

export interface View {
  state(): RemoteView;
  /** Its next subscription; what an earlier one still says moves nothing. */
  subscribe(request: SubscribeRequest, sink: SubscriptionSink): Subscription;
  /** The view is let go. */
  close(): void;
}

export interface Retry {
  readonly waiting: boolean;
  /** Runs `run` after the backoff's next step (doubling, up to `cap` where given), or at the next channel. */
  later(run: () => void, cap?: number): void;
  /** Runs `run` after `ms`, or at the next channel. */
  after(ms: number, run: () => void): void;
  /** The backoff starts over. */
  reset(): void;
  stop(): void;
}

export interface MachineOwner {
  readonly link: RemoteLink;
  phase(): LinkPhase;
  /** How often the link came up in this run. */
  ups(): number;
  /** Told at each move of the phase, the reconnecting minute's end included. */
  onPhase(listener: (phase: LinkPhase) => void): () => void;
  /** `first`: read at each channel, whether it is on screen. `changed`: its state may have moved (told after its sink was). */
  view(options: { first(): boolean; changed(): void }): View;
  retry(options: { backoffMs: readonly [number, number]; first?(): boolean }): Retry;
  /** When a read of a view may go: at once for one on screen, else after those. */
  turn(first: boolean): Promise<void>;
}

const owners = new WeakMap<RemoteLink, MachineOwner>();

/** The one owner of what `link` carries. */
export function ownerOf(link: RemoteLink): MachineOwner {
  let owner = owners.get(link);
  if (owner === undefined) owners.set(link, (owner = createOwner(link)));
  return owner;
}

function createOwner(link: RemoteLink): MachineOwner {
  let state: LinkState = link.state();
  let since = Date.now();
  let ups = state === 'up' ? 1 : 0;
  const phaseNow = () => phaseOf({ state, since: new Date(since).toISOString(), generation: ups, refusal: link.refusal() ?? undefined }, Date.now());
  let phase = phaseNow();
  let minute: ReturnType<typeof setTimeout> | null = null;
  const phaseListeners = new Set<(phase: LinkPhase) => void>();
  const views = new Set<{ lost(): void; listed(): void }>();
  const retries = new Set<{ first(): boolean; readonly waiting: object | null; wake(): void }>();

  function moved(): void {
    if (minute !== null) clearTimeout(minute);
    minute = null;
    const next = phaseNow();
    if (next === 'reconnecting') {
      minute = setTimeout(moved, Math.max(0, since + REMOTE_ACT_PENDING_MS - Date.now()));
      minute.unref?.();
    }
    if (next === phase) return;
    phase = next;
    for (const listener of [...phaseListeners]) listener(next);
  }

  /** Everything waiting runs now, what is on screen first; the rest in its turn. */
  function wake(): void {
    const waiting = [...retries].filter((retry) => retry.waiting !== null);
    const shown = waiting.filter((retry) => retry.first());
    // Each by the wait it stands in now: one that went meanwhile, and waits again, is on its own backoff.
    const rest = waiting.filter((retry) => !shown.includes(retry)).map((retry) => ({ retry, wait: retry.waiting }));
    for (const retry of shown) retry.wake();
    if (rest.length === 0) return;
    const run = () => rest.forEach(({ retry, wait }) => void (retry.waiting === wait && retry.wake()));
    if (link.turn === undefined) run();
    else void link.turn(false).then(run);
  }

  link.onState((next) => {
    if (next !== state) {
      state = next;
      since = Date.now();
      if (next === 'up') {
        ups += 1;
        wake();
      }
    }
    moved();
  });
  link.onChannel((event) => {
    if (event === 'current') {
      for (const view of [...views]) view.listed();
      return wake();
    }
    for (const view of [...views]) view.lost();
  });
  link.onProbed(wake); // the link proved healthy with no change of state: what failed on the way is asked again

  return {
    link,
    phase: phaseNow,
    ups: () => ups,
    onPhase(listener) {
      phaseListeners.add(listener);
      return () => void phaseListeners.delete(listener);
    },
    turn: (first) => (first ? undefined : link.turn?.(false)) ?? Promise.resolve(),

    view({ first, changed }) {
      let held = false; // something of it was delivered here
      let mine: object | null = null; // the latest subscription's
      let verifies = peerLists(link, READY);
      let now: RemoteView = { state: 'unknown', reason: null, missing: [], verifies };
      const lastKnown = (reason: ViewReason | null): RemoteView => ({ state: held ? 'last-known' : 'unknown', reason, missing: [], verifies });
      /** Whether this channel's machine says when a view is current; with none current, as the last one's did. */
      const judge = () => {
        if (link.peerCapabilities() !== null) verifies = peerLists(link, READY);
      };
      /** The subscription that vouched for the view is let go by this app: nothing does until the next one answers. */
      const letGo = () => {
        if (now.state === 'unknown' || now.state === 'last-known') return;
        now = lastKnown(null);
        changed();
      };
      const answering = (): RemoteView => {
        judge();
        return { state: verifies ? 'catching-up' : 'unverified', reason: null, missing: [], verifies };
      };
      const entry = {
        lost() {
          if (now.state === 'unknown' || now.state === 'last-known') return;
          now = lastKnown('route');
          changed();
        },
        listed() {
          judge();
          if (now.verifies === verifies) return;
          now = { ...now, verifies };
          changed();
        },
      };
      views.add(entry);
      return {
        state: () => now,
        subscribe(request, sink) {
          const token = {};
          mine = token;
          /** What `tell` says after the state moved, both of the latest subscription alone. */
          const move = (next: RemoteView, tell: () => void) => {
            if (mine === token) now = next;
            tell();
            if (mine === token) changed();
          };
          letGo();
          let stopped = false; // it was, and the state that starts it again is still on its way
          const sub = link.subscribe(
            request,
            {
              subbed(mode, at) {
                // A machine that had stopped the view vouches for it again only with the state it starts from
                stopped = mode === 'snapshot' && isStopped(now);
                move(stopped ? now : answering(), () => sink.subbed(mode, at));
              },
              snapshot(at, value) {
                if (mine === token) held = true;
                if (!stopped) return sink.snapshot(at, value);
                stopped = false;
                move(answering(), () => sink.snapshot(at, value));
              },
              event(at, body) {
                if (mine === token) held = true;
                sink.event(at, body);
              },
              ready(at, missing) {
                move({ state: 'current', reason: null, missing: [...missing], verifies: true }, () => sink.ready?.(at, missing));
              },
              paused(reason) {
                judge();
                move(lastKnown(reason === 'offline' ? 'route' : 'service'), () => sink.paused(reason));
              },
              resumed() {
                move(answering(), () => sink.resumed());
              },
              ended(reason, why) {
                judge();
                move(lastKnown(NO_ACCESS.has(reason) ? 'access' : reason === 'closed' ? 'route' : (why ?? 'ended')), () => sink.ended(reason, why));
              },
            },
            { first },
          );
          return {
            ...sub,
            close() {
              sub.close();
              if (mine === token) letGo();
            },
          };
        },
        close() {
          mine = null;
          views.delete(entry);
        },
      };
    },

    retry({ backoffMs, first = () => false }) {
      let ms = backoffMs[0];
      let timer: ReturnType<typeof setTimeout> | null = null;
      let run: (() => void) | null = null;
      let standing: object | null = null; // the wait `run` stands in
      const clear = () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
      };
      const go = () => {
        clear();
        const next = run;
        run = standing = null;
        retries.delete(entry);
        next?.();
      };
      const wait = (delay: number, next: () => void) => {
        clear();
        run = next;
        standing = {};
        retries.add(entry);
        // With no channel to come back on, nothing is polled: the next one runs it.
        if (link.state() === 'up') timer = setTimeout(go, delay);
      };
      const entry = {
        first,
        get waiting() {
          return standing;
        },
        wake() {
          if (run === null) return;
          ms = backoffMs[0];
          go();
        },
      };
      return {
        get waiting() {
          return run !== null;
        },
        later(next, cap = backoffMs[1]) {
          const delay = Math.min(ms, cap);
          ms = Math.min(delay * 2, cap);
          wait(delay, next);
        },
        after: (delay, next) => wait(delay, next),
        reset: () => void (ms = backoffMs[0]),
        stop() {
          clear();
          run = standing = null;
          retries.delete(entry);
        },
      };
    },
  };
}
