// Main's interest report (P5 O2 M2: docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M2 "Interest"; P5 §2 "Idle
// release"): the sessions this app holds open, which the engine host's idle release never stops. The set is what the
// inactive sweep keeps (P5 O3-C, D11: one set, `appInterest`, read by both): every project's session and agent tabs in
// `main.tabs` (src/main/layout/open-session-tabs.ts), with the sessions on screen (the spine's view's visible set). It goes out as `host.interest`, the whole set replacing the last, on every change
// (coalesced to one send per 250 ms) and at once at every engine-host streaming, since the host now serving (a restart,
// another supervisor) holds no set from this app until told. Nothing goes out while the host is not streaming; the
// engine host ends this client's set itself when its connection ends. perf-under-load M14
// (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3, Interfaces §G): with what the pages draw
// (on-screen.ts): `shown`, and `attended`, what is drawn in the focused window, the only sessions a laptop's idle release
// holds for this app; sent only to a host of their minor, and the set holds every shown session.
import type { AppSessionId } from '@shared/graph/ids';
import { INTEREST_ATTENTION_MINOR } from '@shared/ipc/schema/host'; // M14
import type { WirePeer } from '@shared/ipc/wire'; // M14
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

// M14: whether the mawsd that receives `host.interest` knows `shown` and `attended`, by its own minor (its machine
// welcome). Not the engine-host link's welcome: the relay reflects the engine host's minor there, which an older mawsd
// relaying a newer engine host would wrongly vouch for. An older mawsd reads `sessions` alone and forwards that, so a
// list it is sent is dropped, never the set; none is sent before its welcome, and its welcome asks again (app.ts).
export function attentionKnownBy(mawsd: Pick<WirePeer, 'minor'> | null): boolean {
  return mawsd !== null && mawsd.minor >= INTEREST_ATTENTION_MINOR;
}

export interface InterestDeps {
  sessions(): Iterable<AppSessionId>; // the set now (the app's interest)
  onChange(listener: () => void): () => void; // `main.tabs` written, or a session's visibility changed
  streaming(): boolean;
  onStreaming(listener: () => void): () => void;
  dispatch(input: CommandInput<'host.interest'>): Promise<CommandResult<'host.interest'>>;
  onScreen?(): { shown: Iterable<AppSessionId>; attended: Iterable<AppSessionId> }; // M14: what the pages draw now
  attentionKnown?(): boolean; // M14: the host streaming now reads `shown` and `attended` (its minor)
}

export function startInterest(deps: InterestDeps): () => void {
  let sent: string | null = null; // the set the host now streaming last accepted (or is being sent), joined
  let last: CommandInput<'host.interest'> | null = null; // M14: what that was
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const inputNow = (): CommandInput<'host.interest'> => {
    const screen = deps.onScreen?.();
    const sorted = (ids: Iterable<AppSessionId>) => [...new Set(ids)].sort();
    const sessions = sorted([...deps.sessions(), ...(screen?.shown ?? []), ...(screen?.attended ?? [])]);
    return screen && deps.attentionKnown?.() ? { sessions, shown: sorted(screen.shown), attended: sorted(screen.attended) } : { sessions };
  };
  // M14: a session that came on screen, or into attention, since the last send: told at once, never coalesced, since
  // the host may be about to release it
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
      if (deps.onScreen && gained(inputNow())) return send(); // M14: a gain of attention or of what is shown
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
