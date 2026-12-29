// The weekly successor's asking (P5 O8 M3, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M3's "The weekly
// successor"; Interfaces §K; the owner's Q6). Every endpoint stops remote actions on a head issued more than 30 days
// ago (RL §5.2's backstop), so a root re-signs the org state, unchanged, every week; once the app is a root, it does
// so here and the deployment admin's `refresh` can stop.
//
// - Due: this device may sign (a root, its keys marked, signing.json readable: the signer's `maySign`), no state is
//   pending, this Mac's hub sign-in holds (what it signed otherwise would only wait), and the held head was issued at
//   least WEEKLY_DUE_DAYS ago.
// - Asking: at a window's focus while due, if `lastAsked` is not within ASK_GAP_MS, the signer signs the no-change
//   successor. Its settle, the hub's chain and the checks come first, so the moment Touch ID would ask can be well after
//   the focus: the signer calls a gate right before it (`beforePrompt`), which asks only while a window is still in
//   front. The gate checks focus, writes `lastAsked` (before any prompt, so a crash never asks twice a day), and checks
//   focus again once the write lands, Touch ID following synchronously; focus lost during the write takes the date back.
//   An ask that never reached Touch ID (no window in front, or the signer ending before it) spends no day: the next
//   focus asks, a focus that came while that ask was ending included. A cancel at Touch ID ends it for the day; the
//   Org section's quiet line (`due`, `ageDays`) stays, with "Re-sign now" (`resign`), which signs at once.
// - Notifying: every WEEKLY_CHECK_MS, while due and no window is focused, if `lastNotified` is not within ASK_GAP_MS,
//   `lastNotified` is written first, then one notification. Touch ID is never asked from the timer: a fingerprint is
//   asked for only with a window in front.
// - Warning (board ticket 1331): what stands between a head past WEEKLY_DUE_DAYS and its renewal when no Touch ID will
//   settle it: the signing Mac's hub sign-in ended, a signed state still unsent an hour after a check saw it, or, whatever
//   the cause, HEAD_WARN_DAYS gone by. The sidebar draws it, and it takes the due notification's place. A Mac that
//   doesn't sign warns by age alone, and only once it has read the hub's head: the one it holds is otherwise no news.
//
// Both dates live in signing.json, written through the one signing store, so neither replaces the pending slot or a
// delivery's acknowledgement with an older snapshot. Electron-free: focus, the focused window and `notify` are injected.
import type { SignedOrgState } from '../../../apps/org-protocol/src/index.ts';
import { ORG_HEAD_BACKSTOP_DAYS, type OrgHeadWarning } from '@shared/ipc/schema/org';
import { headWarningText } from '@shared/org/head-warning';
import { noChangeEdit, type OrgSigner, type SignOutcome } from './signer';
import type { SigningFile, SigningStore } from './signing-store';
import { orgTiming, type OrgTiming } from './timing';

const DAY_MS = 86_400_000;

export interface Weekly {
  /** The weekly successor is due: the Org section's quiet line shows. */
  due(): boolean;
  /** The held head's age in whole days, or null with no head. */
  ageDays(): number | null;
  /** Why the held head won't be renewed by the weekly asking, and when the machines stop on it; null while nothing is wrong. */
  warning(): OrgHeadWarning | null;
  /** "Re-sign now": the no-change successor signed at once (Touch ID asks). */
  resign(): Promise<SignOutcome>;
  /** `due()`, `ageDays()` or `warning()` changed (read at each focus, each check and each change of the signer). */
  onChanged(listener: () => void): () => void;
  /** Stops asking and notifying. Resolves once an ask or a check in flight has ended. */
  close(): Promise<void>;
}

export type WeeklyDeps = {
  signer: Pick<OrgSigner, 'isRoot' | 'maySign' | 'pending' | 'sign' | 'onChanged'>;
  /** The hub to this Mac: `ended`, its sign-in is over (expired, or signed out) until the person signs in again;
   * `following`, the held head is the one the hub serves now; `away`, anything between (not reached, or refusing). */
  hub(): 'following' | 'away' | 'ended';
  /** The held head, or null while none is held. */
  head: () => SignedOrgState | null;
  store: SigningStore;
  /** An app window has focus. */
  focused(): boolean;
  /** An app window gained focus (main's `browser-window-focus`). */
  onFocus(listener: () => void): () => void;
  /** One system notification; a click brings the app to the front, whose focus may then ask. */
  notify(text: string): void;
  timing?: Partial<OrgTiming>;
  now?(): number;
  log(line: string): void;
};

export function startWeekly(deps: WeeklyDeps): Weekly {
  const timing = orgTiming(deps.timing);
  const now = deps.now ?? Date.now;
  const log = (line: string) => deps.log(`weekly: ${line}`);
  const listeners = new Set<() => void>();
  let closed = false;
  let asking = false;

  function ageMs(): number | null {
    const head = deps.head();
    return head === null ? null : now() - Date.parse(head.state.issued);
  }

  function due(): boolean {
    const age = ageMs();
    return age !== null && age >= timing.WEEKLY_DUE_DAYS * DAY_MS && deps.signer.maySign() && deps.signer.pending() === null && deps.hub() !== 'ended';
  }

  /** The pending state two checks in a row found, by its hash: a state on its way is sent within seconds, not an hour. */
  let seen: string | null = null;
  let stuck: string | null = null;

  function warning(): OrgHeadWarning | null {
    const head = deps.head();
    const age = ageMs();
    if (head === null || age === null || age < timing.WEEKLY_DUE_DAYS * DAY_MS) return null;
    const said = (why: OrgHeadWarning['why']): OrgHeadWarning => ({ why, stops: new Date(Date.parse(head.state.issued) + ORG_HEAD_BACKSTOP_DAYS * DAY_MS).toISOString() });
    const old = age >= timing.HEAD_WARN_DAYS * DAY_MS;
    const hub = deps.hub();
    if (!deps.signer.isRoot()) return old && hub === 'following' ? said('elsewhere') : null;
    if (hub === 'ended') return said('sign-in');
    const slot = deps.signer.pending();
    if (slot !== null && slot.hash === stuck) return said('unsent');
    return old ? said('unsigned') : null;
  }

  function ageDays(): number | null {
    const age = ageMs();
    return age === null ? null : Math.floor(age / DAY_MS);
  }

  let shown = '';
  function changed(): void {
    const next = JSON.stringify([due(), ageDays(), warning()]);
    if (next === shown) return;
    const first = shown === '';
    shown = next;
    if (first) return;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        log(`a listener failed: ${(error as Error).message}`);
      }
    }
  }

  const within = (last: string | null, at: number): boolean => last !== null && Math.abs(at - Date.parse(last)) < timing.ASK_GAP_MS;

  /** Writes `field` = now unless it is within ASK_GAP_MS, in one store update: what it wrote and what it replaced, or null. */
  function claim(field: 'lastAsked' | 'lastNotified'): Promise<{ at: string; was: string | null } | null> {
    const at = now();
    return deps.store.update((file: SigningFile) => {
      const was = file[field];
      if (within(was, at)) return { next: file, value: null };
      file[field] = new Date(at).toISOString();
      return { next: file, value: { at: file[field]!, was } };
    });
  }

  /** The day given back: `lastAsked` as it was, unless something wrote it since. */
  function unclaim(claimed: { at: string; was: string | null }): Promise<void> {
    return deps.store.update((file: SigningFile) => {
      if (file.lastAsked === claimed.at) file.lastAsked = claimed.was;
      return { next: file, value: undefined };
    });
  }

  /** The signer's gate, right before Touch ID: a window still in front, and `lastAsked` written while it is. */
  async function gate(): Promise<boolean> {
    // `due` again: the signer's own reads since the focus may have found the hub sign-in over.
    if (closed || !deps.focused() || !due()) return false;
    const claimed = await claim('lastAsked');
    if (claimed === null) return false;
    // Touch ID follows synchronously, so nothing can take the focus between this check and the prompt.
    if (!closed && deps.focused() && due()) return true;
    // Closed meanwhile: nothing more is written, and the day stays claimed, as after a crash.
    if (!closed) await unclaim(claimed);
    return false;
  }

  /** A focus came while an ask was in flight: answered once that ask ends, if a window is still in front. */
  let focusedAgain = false;

  async function ask(): Promise<void> {
    changed();
    if (asking) {
      focusedAgain = true;
      return;
    }
    if (closed || !due()) return;
    const file = deps.store.get();
    if (file === 'damaged' || within(file.lastAsked, now())) return;
    asking = true;
    focusedAgain = false;
    try {
      let prompted = false;
      const outcome = await deps.signer.sign(noChangeEdit(), { beforePrompt: async () => (prompted = await gate()) });
      if (outcome.ok) log(`the weekly successor signed: version ${outcome.version}`);
      else log(prompted ? `the weekly successor was not signed (${outcome.reason}); asked again tomorrow` : `the weekly successor was not asked (${('detail' in outcome ? outcome.detail : undefined) ?? outcome.reason}); asked at the next focus`);
    } catch (error) {
      log(`asking failed: ${(error as Error).message}`);
    } finally {
      asking = false;
      changed();
    }
    // An ask that never reached Touch ID ends only once its date is taken back, so a focus that came meanwhile is the
    // next focus, and asks; after a prompt, the day is spent and it asks nothing.
    if (focusedAgain && !closed && deps.focused()) return ask();
  }

  async function check(): Promise<void> {
    const slot = deps.signer.pending()?.hash ?? null;
    stuck = slot === seen ? slot : null;
    seen = slot;
    changed();
    if (closed || deps.focused()) return;
    const warned = warning();
    if (warned === null && !due()) return;
    try {
      if ((await claim('lastNotified')) === null || closed) return;
      deps.notify(warned !== null ? headWarningText(warned, now()) : `The org state is ${ageDays()} days old. MAWS will ask for Touch ID when you next open it.`);
    } catch (error) {
      log(`the notification failed: ${(error as Error).message}`);
    }
  }

  /** The asks and checks in flight, which `close` joins. */
  const inFlight = new Set<Promise<void>>();
  const track = (work: Promise<void>): void => {
    inFlight.add(work);
    const done = () => void inFlight.delete(work);
    work.then(done, (error: unknown) => {
      done();
      log(`an ask or a check failed: ${(error as Error).message}`);
    });
  };

  changed();
  const offFocus = deps.onFocus(() => track(ask()));
  const offSigner = deps.signer.onChanged(changed);
  const timer = setInterval(() => track(check()), timing.WEEKLY_CHECK_MS);
  timer.unref?.();

  return {
    due,
    ageDays,
    warning,
    resign: () => deps.signer.sign(noChangeEdit()),
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close() {
      closed = true;
      clearInterval(timer);
      offFocus();
      offSigner();
      listeners.clear();
      return Promise.allSettled(inFlight).then(() => undefined);
    },
  };
}
