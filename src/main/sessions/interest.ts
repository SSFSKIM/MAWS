// Main's interest report (P5 O2 M2: docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M2 "Interest"; P5 §2 "Idle
// release"): the sessions this app holds open, which the engine host's idle release never stops. The set is what the
// inactive sweep keeps (P5 O3-C, D11: one set, `appInterest`, read by both): every project's session and agent tabs in
// `main.tabs` (src/main/layout/open-session-tabs.ts), with the sessions on screen (the spine's view's visible set). It goes out as `host.interest`, the whole set replacing the last, on every change
// (coalesced to one send per 250 ms) and at once at every engine-host streaming, since the host now serving (a restart,
// another supervisor) holds no set from this app until told. Nothing goes out while the host is not streaming; the
// engine host ends this client's set itself when its connection ends. perf-under-load M12
// (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Interfaces §G, DL-52): with `shown`, what the pages draw
// (on-screen.ts), for the engine host's release of a quiet follow; sent only to a mawsd of its minor, and the set holds
// every shown session. M14 (Design §3): with `attended`, what is drawn in the focused window, the only sessions a
// laptop's idle release holds for this app; sent beside `shown` only to a mawsd of its own minor.
import type { AppSessionId } from '@shared/graph/ids';
import { INTEREST_ATTENDED_MINOR, INTEREST_SHOWN_MINOR } from '@shared/ipc/schema/host'; // M12, M14
import type { WirePeer } from '@shared/ipc/wire'; // M12
import type { CommandInput, CommandResult } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import type { SpineView } from '@shared/spine/view';
import { sessionsInTabs } from '../layout/open-session-tabs';
import type { LayoutFileStore } from '../layout/store';

export const INTEREST_COALESCE_MS = 250;

// P5 O6: the tabs hold addresses; the engine host is this machine's, so the set is the local machine's bare ids.
export function interestSet(mainTabs: unknown, onScreen: Iterable<AppSessionId>, local: MachineRef): AppSessionId[] {
  return [...new Set([...sessionsInTabs(mainTabs, local), ...onScreen])].sort();
}

// P5 O3-C (D11): the app's interest, memoized: read again only after `main.tabs` is written or a session's visibility
// changes. The report sends it to `mawsd`, whose sweep keeps the union of every client's report (P5 O15 M2: the
// embedded shape, whose sweep read it in process, is gone). A tab is written at once when it opens but nothing before the layout hydrates, so a session on
// screen counts too: a tab opened in that window is the one on screen.
export interface AppInterest {
  set(): ReadonlySet<AppSessionId>;
  onChange(listener: () => void): () => void; // `main.tabs` written, or a session's visibility changed
  stop(): void;
}

export function appInterest(layout: Pick<LayoutFileStore, 'get' | 'onChange'>, view: Pick<SpineView, 'visibleSessions' | 'on'>, local: MachineRef): AppInterest {
  let memo: ReadonlySet<AppSessionId> | null = null;
  const onChange = (listener: () => void) => {
    const changed = () => {
      memo = null;
      listener();
    };
    const offs = [layout.onChange((key) => { if (key === 'main.tabs') changed(); }), view.on('visible', changed)];
    return () => offs.forEach((off) => off());
  };
  const stop = onChange(() => {}); // the memo's own, first, so no listener reads a stale set
  return { set: () => (memo ??= new Set(interestSet(layout.get('main.tabs'), view.visibleSessions(), local))), onChange, stop };
}

// M12 (M14's review): whether the mawsd that receives `host.interest` knows `shown`, by its own minor (its machine
// welcome). Not the engine-host link's welcome: the relay reflects the engine host's minor there, which an older mawsd
// relaying a newer engine host would wrongly vouch for. An older mawsd reads `sessions` alone and forwards that, so a
// list it is sent is dropped, never the set; none is sent before its welcome, and its welcome asks again (app.ts).
export function shownKnownBy(mawsd: Pick<WirePeer, 'minor'> | null): boolean {
  return mawsd !== null && mawsd.minor >= INTEREST_SHOWN_MINOR;
}

// M14: whether that mawsd knows `attended`, by the same rule. A mawsd that knows `shown` and not `attended` is sent
// `shown` alone, so the engine host holds this app's whole set from the idle release, as it does for an older client.
export function attendedKnownBy(mawsd: Pick<WirePeer, 'minor'> | null): boolean {
  return mawsd !== null && mawsd.minor >= INTEREST_ATTENDED_MINOR;
}

export interface InterestDeps {
  sessions(): Iterable<AppSessionId>; // the set now (the app's interest)
  onChange(listener: () => void): () => void; // `main.tabs` written, or a session's visibility changed
  streaming(): boolean;
  onStreaming(listener: () => void): () => void;
  dispatch(input: CommandInput<'host.interest'>): Promise<CommandResult<'host.interest'>>;
  shown?(): Iterable<AppSessionId>; // M12: what the pages draw now
  shownKnown?(): boolean; // M12: the mawsd that relays it reads `shown` (its minor)
  attended?(): Iterable<AppSessionId>; // M14: what the pages draw in the focused window now
  attendedKnown?(): boolean; // M14: the mawsd that relays it reads `attended` (its minor)
}

export function startInterest(deps: InterestDeps): () => void {
  let sent: string | null = null; // what the host now streaming last accepted (or is being sent), as JSON
  let last: CommandInput<'host.interest'> | null = null; // M12: what that was
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const sorted = (ids: Iterable<AppSessionId>) => [...new Set(ids)].sort();
  const inputNow = (): CommandInput<'host.interest'> => {
    const shown = deps.shown === undefined ? null : sorted(deps.shown());
    const attended = deps.attended === undefined ? null : sorted(deps.attended()); // M14
    const sessions = sorted([...deps.sessions(), ...(shown ?? []), ...(attended ?? [])]);
    if (shown === null || !deps.shownKnown?.()) return { sessions };
    return attended !== null && deps.attendedKnown?.() ? { sessions, shown, attended } : { sessions, shown };
  };
  // M12 (M14's review): a session that came on screen, or into attention (M14), since the last send is told at once,
  // never coalesced, since the host may be about to let its follow or its engine go
  const gained = (next: CommandInput<'host.interest'>): boolean => {
    const more = (now: readonly string[] | undefined, before: readonly string[] | undefined) => now !== undefined && now.some((id) => !(before ?? []).includes(id));
    return more(next.attended, last?.attended) || more(next.shown, last?.shown);
  };
  const send = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (stopped || !deps.streaming()) return;
    const input = inputNow();
    const key = JSON.stringify(input);
    if (key === sent) return;
    sent = key;
    last = input;
    const failed = (error: unknown) => {
      if (sent === key) sent = null; // sent again at the next change
      console.warn('[sessions] host.interest failed', error);
    };
    deps.dispatch(input).then((result) => {
      if (!result.ok) failed(result.error);
    }, failed);
  };
  const offs = [
    deps.onChange(() => {
      if ((deps.shown || deps.attended) && gained(inputNow())) return send(); // M12, M14: a gain of what is shown or attended
      timer ??= setTimeout(send, INTEREST_COALESCE_MS);
    }),
    deps.onStreaming(() => {
      sent = null;
      send();
    }),
  ];
  send();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    offs.forEach((off) => off());
  };
}
