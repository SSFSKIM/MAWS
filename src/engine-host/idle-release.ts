// The idle release (P5 O2 M2: docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M2 "The release rule"; P5 §2 "Idle
// release"; E10's idle-row release re-keyed from "no client" to "no interest"). The process table holds one and feeds it
// every row's status; Supervision sets its policy and the clients' interest arrives through `host.interest`.
//
// A row is eligible when it is ready, the engine is not running or waiting, it holds no hard reason (budget.ts
// `isIdleRow`: background work of every kind, a session cron and unreadable work included), it is not kept, and no
// client holds interest in it. Its clock starts at the latest of: the moment it last became eligible by state, its
// interest's end, its keep mark's clearing, and the release's activation (the engine host's start, or, as E10 had it,
// the moment a client left). It is released (`stop('idle')`, a release like the budget's: kept in the released set and
// resumed from disk at its next use) when the clock reaches the idle time, read again in the same synchronous step as
// the stop, so no event can land between the verdict and the stop. Under an armed exit-when-idle interest is ignored,
// its clock starting at the arming, and the keep mark is honoured, so an old supervisor still serving can empty unless
// the owner kept a session. Interest is per holder (a client connection's ClientRef), each holder's last full set,
// ended for every session at once when the holder is gone. Due times compare Date.now(), and no timer waits longer than
// RECHECK_MS, so a due time a laptop slept past is met within a minute of its waking.
//
// O16 M5 (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M5 and Interfaces §F): a due row is handed to its reap
// (`release`, holder/reap.ts), which signals only once the row is verified empty and its observer's fence is armed (or
// none was ever seen on the process), re-reading this rule (`held`) in the step that signals. A reap that ends without
// a signal, or whose signal the engine ignored, restarts the row's clock (`restart`). The verdict is the reap's; the
// idle times are unchanged.
//
// P5 O17 M7 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §E; D20): the idle exception for a headless
// tab's hold. The hold is work to every other reader (budget.ts `holdsWork`), so the due check and the reap still refuse
// a held row; the clock alone reads `isIdleRowIgnoringBrowser`, so a session idle in every way but its hold starts its
// clock. At its due time such a row is neither dropped (which would restart its clock at the next `track`) nor handed to
// its reap: it waits, keeping its `since`, and the release asks once (`browserIdleDue`, which `mawsd` answers by closing
// the session's headless tabs). The waits are kept apart from the clocks, in a map that exists only while some row waits,
// so an ordinary row carries no browser state. A waiting row that has asked is out of `dueOf`, so no timer runs for it. The status change
// that clears the hold ends the wait at once and the next `fire` hands the row to its reap as any due row; a turn, interest
// or a Keep mark ends it as well and restarts or stops the clock as before. A fresh `mawsd` link's first snapshot
// (`browserSnapshotApplied`) has every waiting row ask again. Closed (a handover's freeze, the exit order), it asks nothing.
// The landing fix wave: before a due row starts to wait, browser work may settle what a dead producer held
// (`browserCheck`, once per `fire`), and the row is read again; one it settled is released at once.
//
// perf-under-load M14 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §3, DL-8, DL-16; Interfaces
// §G): on a laptop (`byAttention`) interest no longer holds a row. A holder that names its `attended` sessions holds
// only those: an attended row is never due, and attention never moves its clock; when attention ends the row is due at
// the later of its own due time and the end of attention plus ATTENTION_GRACE_MS, so the person never watches the
// session in front of them stop and looking does not buy another idle time. A holder that names none (an older client)
// keeps the rule above for its whole set. A server keeps its use of interest whatever a holder names. Each holder's
// `shown` set is kept for the fs service's release of a quiet follow (`shownUnion`; M12, DL-52), and holds no row; a
// holder that names none shows its whole set (an older client).
import type { AppSessionId } from '@shared/graph/ids';
import type { EngineSessionStatus } from '@shared/engine/status';
import type { ClientRef } from '@shared/ipc/client';
import { isIdleRow, isIdleRowIgnoringBrowser } from './budget'; // P5 O17 M7: isIdleRowIgnoringBrowser
import type { EngineSession } from './session';

export const RECHECK_MS = 60_000;
export const ATTENTION_GRACE_MS = 2 * 60_000; // perf-under-load M14 (DL-16)

// M14: the grace, which an end-to-end case shortens with MAWS_E2E_ATTENTION_GRACE_MS (a whole number of ms, read only
// under MAWS_E2E=1, as M8's browser override is), so it need not wait two minutes for a session to leave attention
export function attentionGraceMs(env: Record<string, string | undefined>): number {
  const value = env.MAWS_E2E === '1' ? env.MAWS_E2E_ATTENTION_GRACE_MS : undefined;
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : ATTENTION_GRACE_MS;
}

// `idleMs` null is never; `active` false holds every row (E10's connected client, kept only as the one condition
// Supervision may still set: RELEASE_WHILE_CONNECTED); `ignoreInterest` while exit-when-idle is armed; `byAttention` on
// a laptop (perf-under-load M14): a holder that names its attended sessions holds only those.
export interface IdleReleasePolicy { idleMs: number | null; active: boolean; ignoreInterest?: boolean; byAttention?: boolean }

// perf-under-load M14 (Interfaces §G): what a holder says beside its set; each absent list keeps today's reading.
export interface InterestAttention { shown?: readonly AppSessionId[]; attended?: readonly AppSessionId[] }

// A holder's last report: its set, and its shown and attended sets, null where it named none
interface Holding { sessions: ReadonlySet<AppSessionId>; shown: ReadonlySet<AppSessionId> | null; attended: ReadonlySet<AppSessionId> | null }

export interface IdleReleaseDeps {
  current(session: EngineSession): EngineSessionStatus | null; // the session's status while it is its id's row, else null
  stateful(): ReadonlySet<string>;
  log(line: string): void;
  interestChanged?(): void; // a holder's set replaced or ended (the supervisor's quiet reads `interested`)
  release(session: EngineSession): boolean; // O16 M5: the row's reap, due as `idle`; M14: true when that reap is now under way
  browserIdleDue?(appSessionId: AppSessionId): void; // P5 O17 M7: a due row held by its headless tab alone, once per wait
  browserCheck?(): void; // P5 O17 M7 landing fix wave: a due row is about to wait on its hold; a dead producer's holds may settle first
  graceMs?: number; // M14: the attention's grace (attentionGraceMs of the host's environment unless given)
  prestart?(appSessionId: AppSessionId): boolean; // M14 (the panel's F1): a New chat's hidden row, held by any set its tab is in (prestart D9)
}

interface RowClock { appSessionId: AppSessionId; since: number | null; kept: boolean; keptClearedAt: number | null }

export class IdleRelease {
  private policy: { idleMs: number | null; activeSince: number | null; ignoreInterest: boolean; byAttention: boolean } = { idleMs: null, activeSince: null, ignoreInterest: false, byAttention: false };
  private readonly rows = new Map<EngineSession, RowClock>(); // live rows, with when each became eligible by state
  private readonly holders = new Map<string, Holding>(); // each holder's last report
  private readonly interestEnded = new Map<AppSessionId, number>(); // when each session last left the held set
  private readonly openEnded = new Map<AppSessionId, number>(); // M14: when a tracked prestart's id last left every set, kept while its row is
  private readonly attentionEnded = new Map<AppSessionId, number>(); // M14: when each session last left the attended set
  private readonly handed = new WeakMap<EngineSession, RowClock>(); // M14: the clock of each row whose reap is under way (track keeps it)
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  // P5 O17 M7: the rows due and held by their headless tab alone, each with whether its `browserIdleDue` was told for
  // this wait; null while no row waits
  private waits: Map<EngineSession, boolean> | null = null;

  private readonly graceMs: number; // M14

  constructor(private readonly deps: IdleReleaseDeps) {
    this.graceMs = deps.graceMs ?? attentionGraceMs(process.env);
  }

  // An activation keeps its start across a new idle time; arming exit-when-idle ends every held interest at once.
  setPolicy(policy: IdleReleasePolicy): void {
    const now = Date.now();
    const ignoreInterest = policy.ignoreInterest ?? false;
    if (ignoreInterest && !this.policy.ignoreInterest) for (const id of this.union()) this.interestEnded.set(id, now);
    const before = this.holds();
    this.policy = { idleMs: policy.idleMs, activeSince: policy.active ? (this.policy.activeSince ?? now) : null, ignoreInterest, byAttention: policy.byAttention ?? false };
    this.noteEnds(before, this.holds(), now);
    this.schedule();
  }

  // `host.interest`: the holder's full set, replacing its previous one. A holder seen for the first time is followed to
  // its end (at once for one already gone), which ends its whole set. M14: with what it shows and attends, if it says.
  setInterest(holder: ClientRef, sessions: readonly AppSessionId[], attention: InterestAttention = {}): void {
    const fresh = !this.holders.has(holder.id);
    const set = (list: readonly AppSessionId[] | undefined) => (list === undefined ? null : new Set(list));
    this.replaceInterest(holder.id, { sessions: new Set(sessions), shown: set(attention.shown), attended: set(attention.attended) });
    if (fresh) holder.onGone(() => this.replaceInterest(holder.id, null));
  }

  // Every status of a row's own process: its eligibility by state and its keep mark, each change stamped.
  track(session: EngineSession, status: EngineSessionStatus | null): void {
    if (status === null || status.process === 'exited') {
      if (status !== null) {
        this.interestEnded.delete(status.appSessionId); // a later launch's eligibility comes after it
        this.attentionEnded.delete(status.appSessionId); // M14: as is its attention
      }
      const id = status?.appSessionId ?? this.rows.get(session)?.appSessionId;
      if (id !== undefined) this.openEnded.delete(id); // M14: a prestart's close goes with its row
      this.endWait(session);
      this.handed.delete(session);
      if (this.rows.delete(session)) this.schedule();
      return;
    }
    // M14: a row whose reap is under way is out of `rows`; its clock goes on in `handed`, read back by `restart`
    const handed = this.handed.get(session);
    const prev = handed ?? this.rows.get(session);
    const now = Date.now();
    const eligible = isIdleRowIgnoringBrowser(status, this.deps.stateful()); // P5 O17 M7: the clock sets the hold aside
    const kept = status.kept === true;
    // P5 O17 M7: a wait lasts while the row is held by its hold alone; ended before the equality return, since the
    // hold's clearing changes none of the clock's fields
    const waitEnded = this.waits?.has(session) === true && !(eligible && !kept && !isIdleRow(status, this.deps.stateful()));
    if (waitEnded) this.endWait(session);
    const next: RowClock = {
      appSessionId: status.appSessionId,
      since: eligible ? (prev?.since ?? now) : null,
      kept,
      keptClearedAt: prev?.kept === true && !kept ? now : (prev?.keptClearedAt ?? null),
    };
    if (!waitEnded && prev && prev.since === next.since && prev.kept === next.kept && prev.keptClearedAt === next.keptClearedAt) return;
    if (handed !== undefined) return void this.handed.set(session, next);
    this.rows.set(session, next);
    this.schedule();
  }

  close(): void {
    this.closed = true;
    this.schedule();
  }

  // Every session some holder holds interest in now.
  interestUnion(): ReadonlySet<AppSessionId> {
    return this.union();
  }

  // M14: every session some holder shows now; a holder that named no shown set shows its whole set.
  shownUnion(): ReadonlySet<AppSessionId> {
    const all = new Set<AppSessionId>();
    for (const holding of this.holders.values()) for (const id of holding.shown ?? holding.sessions) all.add(id);
    return all;
  }

  // O16 M5: whether the rule holds the session now, the reap's step reading it again: the release off, or interest held
  // (unless exit-when-idle ignores it). The keep mark and the row's state are the reap's own reads. M14: on a laptop the
  // interest that holds is a whole set that names no attended one, and the attended sessions.
  held(appSessionId: AppSessionId): boolean {
    if (this.closed) return true; // P5 O16 M3b fix wave 1: closed (a handover, the exit order): nothing is released
    const { idleMs, activeSince, ignoreInterest } = this.policy;
    if (idleMs === null || activeSince === null || ignoreInterest) return idleMs === null || activeSince === null;
    return this.holds().whole.has(appSessionId) || this.heldByAttention(appSessionId);
  }

  // M14: whether attention alone holds the session now: attended, or inside the grace since its attention ended (so the
  // reap's step, reading `held`, never stops a session inside its grace), and held by no whole set.
  private heldByAttention(appSessionId: AppSessionId): boolean {
    if (!this.policy.byAttention || this.policy.ignoreInterest) return false;
    const { whole, attended } = this.holds();
    if (whole.has(appSessionId)) return false;
    const ended = this.attentionEnded.get(appSessionId);
    return attended.has(appSessionId) || (ended !== undefined && Date.now() < ended + this.graceMs);
  }

  // O16 M5: the row's reap ended without a release: its clock starts again now, if its state still makes it eligible.
  // M14: a reap vetoed by interest (`interest`) while attention alone held its row keeps the clock, as `track` kept it
  // through the reap (so a Keep set and cleared meanwhile stands): attention defers a row and never restarts it, so it is
  // due again at the grace's end once attention ends (dueOf), not an idle time later. Any other end starts it again.
  restart(session: EngineSession, cause: 'interest' | 'other' = 'other'): void {
    const handed = this.handed.get(session);
    this.handed.delete(session);
    const status = this.deps.current(session);
    if (status === null || status.process === 'exited' || this.closed) return;
    const eligible = isIdleRowIgnoringBrowser(status, this.deps.stateful()); // P5 O17 M7: the clock's own read
    const keep = cause === 'interest' && eligible && status.kept !== true && handed?.since != null && this.heldByAttention(status.appSessionId);
    this.endWait(session);
    this.rows.set(session, keep ? handed! : { appSessionId: status.appSessionId, since: eligible ? Date.now() : null, kept: status.kept === true, keptClearedAt: null });
    this.schedule();
  }

  // MAWS #974: whether the row's reap (or the ask before it, process-table.ts `idleDue`) is still under way for this
  // release: neither its exit nor a `restart` has ended it
  handing(session: EngineSession): boolean {
    return this.handed.has(session);
  }

  // MAWS #974: after the ask before its reap, the row's due time read again from its clock as `track` kept it (a turn
  // meanwhile moved it, a raised idle time, attention): still due now (true), or back on the clock as it stands (false)
  stillDue(session: EngineSession): boolean {
    const clock = this.handed.get(session);
    if (clock === undefined) return false;
    const due = this.dueOf(session, clock, this.holds());
    if (due !== null && due <= Date.now()) return true;
    this.handed.delete(session);
    this.rows.set(session, clock);
    this.schedule();
    return false;
  }

  // P5 O17 M7: a fresh `mawsd` link applied its first snapshot: every row still waiting asks again, at the next check
  browserSnapshotApplied(): void {
    if (this.waits === null) return;
    for (const session of this.waits.keys()) this.waits.set(session, false);
    this.schedule();
  }

  // P5 O17 M7 landing fix wave: whether the session's row waits on its hold now (browser work's kept notice is sent only then)
  browserWaiting(appSessionId: AppSessionId): boolean {
    if (this.closed) return false; // a handover's freeze, the exit order: a frozen host asks nothing (D20)
    for (const session of this.waits?.keys() ?? []) if (this.rows.get(session)?.appSessionId === appSessionId) return true;
    return false;
  }

  private endWait(session: EngineSession): void {
    if (this.waits?.delete(session) && this.waits.size === 0) this.waits = null;
  }

  // Whether any holder holds interest in any session.
  interested(): boolean {
    for (const holding of this.holders.values()) if (holding.sessions.size > 0) return true;
    return false;
  }

  private replaceInterest(holderId: string, next: Holding | null): void {
    const before = this.holds();
    if (next === null) this.holders.delete(holderId);
    else this.holders.set(holderId, next);
    const after = this.holds();
    this.noteEnds(before, after, Date.now());
    // P5 O17 M7: interest ends a row's wait (unless exit-when-idle ignores it); its end restarts the clock as before.
    // M14: the interest that holds a row (holds())
    if (!this.policy.ignoreInterest && this.waits !== null) for (const session of [...this.waits.keys()]) if (heldBy(after, this.rows.get(session)!.appSessionId)) this.endWait(session);
    this.schedule();
    this.deps.interestChanged?.();
  }

  private union(): Set<AppSessionId> {
    const all = new Set<AppSessionId>();
    for (const holding of this.holders.values()) for (const id of holding.sessions) all.add(id);
    return all;
  }

  // M14: what holds rows now: `whole`, the sets whose holder named no attended one (every set, off a laptop), whose end
  // restarts a row's clock; `attended`, the attended sessions of the others, whose end defers a row by the grace.
  private holds(): Holds {
    if (!this.policy.byAttention) {
      const all = this.union();
      return { whole: all, attended: new Set(), open: all };
    }
    const whole = new Set<AppSessionId>();
    const attended = new Set<AppSessionId>();
    for (const holding of this.holders.values()) {
      if (holding.attended === null) for (const id of holding.sessions) whole.add(id);
      else for (const id of holding.attended) attended.add(id);
    }
    return { whole, attended, open: this.union() };
  }

  // A session that left a hold is stamped with when: a whole set's end as interest's, an attended set's as attention's.
  private noteEnds(before: Holds, after: Holds, now: number): void {
    for (const id of before.whole) if (!after.whole.has(id)) this.interestEnded.set(id, now);
    for (const id of before.attended) if (!after.attended.has(id)) this.attentionEnded.set(id, now);
    // M14: only a tracked prestart's close is kept (its clock reads it); any other tab leaves nothing behind
    const closed = [...before.open].filter((id) => !after.open.has(id) && this.deps.prestart?.(id) === true);
    if (closed.length === 0) return;
    const tracked = new Set([...this.rows.values()].map((clock) => clock.appSessionId));
    for (const id of closed) if (tracked.has(id)) this.openEnded.set(id, now);
  }

  // When a row's clock runs out, or null while it is held (not eligible by state, kept, interest held, attended) or the
  // release is off. M14: an attention that ended defers it to the grace's end, without moving its clock.
  private dueOf(session: EngineSession, clock: RowClock, holds: Holds): number | null {
    const { idleMs, activeSince, ignoreInterest } = this.policy;
    if (idleMs === null || activeSince === null || clock.since === null || clock.kept) return null;
    if (this.waits?.get(session) === true) return null; // P5 O17 M7: it waits for its hold to clear, with no timer
    // M14 (the panel's F1): a New chat's hidden row is held while its tab is open, focused or not (prestart D9), and its
    // clock runs from the tab's close; a tab has no record to attend
    const prestart = this.deps.prestart?.(clock.appSessionId) === true;
    if (!ignoreInterest && (heldBy(holds, clock.appSessionId) || (prestart && holds.open.has(clock.appSessionId)))) return null;
    const closed = prestart ? (this.openEnded.get(clock.appSessionId) ?? -Infinity) : -Infinity;
    const due = Math.max(clock.since, this.interestEnded.get(clock.appSessionId) ?? -Infinity, closed, clock.keptClearedAt ?? -Infinity, activeSince) + idleMs;
    const attentionEnded = ignoreInterest ? undefined : this.attentionEnded.get(clock.appSessionId);
    return attentionEnded === undefined ? due : Math.max(due, attentionEnded + this.graceMs);
  }

  private schedule(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.closed) return;
    const holds = this.holds();
    const dues = [...this.rows].map(([session, clock]) => this.dueOf(session, clock, holds)).filter((due): due is number => due !== null);
    if (dues.length === 0) return;
    const wait = Math.min(Math.max(0, Math.min(...dues) - Date.now()), RECHECK_MS);
    this.timer = setTimeout(() => this.fire(), wait);
    (this.timer as { unref?: () => void }).unref?.();
  }

  // The timer fired: every row whose clock has run out is read again and, still eligible, handed to its reap as `idle`
  // in the same synchronous step as the read (O16 M5: the reap's own step is the release's linearization point).
  private fire(): void {
    this.timer = null;
    const now = Date.now();
    const holds = this.holds();
    // P5 O17 M7: held by its headless tab alone (the landing fix wave: read before and after the check)
    const heldByTabAlone = (status: EngineSessionStatus | null): boolean => status !== null && status.kept !== true && !isIdleRow(status, this.deps.stateful()) && isIdleRowIgnoringBrowser(status, this.deps.stateful());
    let checked = false;
    for (const [session, clock] of [...this.rows]) {
      const due = this.dueOf(session, clock, holds);
      if (due === null || now < due) continue;
      let status = this.deps.current(session);
      // P5 O17 M7 landing fix wave: a dead producer's holds settled first (once per fire), and the row read again
      if (heldByTabAlone(status) && !checked) {
        checked = true;
        this.deps.browserCheck?.();
        status = this.deps.current(session);
      }
      // P5 O17 M7: it waits, its clock kept, and asks once for this wait
      if (status !== null && heldByTabAlone(status)) {
        const asked = this.waits?.get(session) === true;
        (this.waits ??= new Map()).set(session, true);
        if (!asked) {
          this.deps.log(`idle release of ${status.appSessionId}: due, held by its headless browser work alone; its tabs are asked to close`);
          this.deps.browserIdleDue?.(status.appSessionId);
        }
        continue;
      }
      this.endWait(session);
      if (status === null || !isIdleRow(status, this.deps.stateful()) || status.kept === true) {
        this.rows.delete(session);
        continue;
      }
      this.rows.delete(session);
      this.handed.set(session, clock); // M14: kept while its reap is under way (track, restart)
      const { idleMs, ignoreInterest } = this.policy;
      this.deps.log(`idle release of ${status.appSessionId}: idle for ${idleMs} ms with no interest held${this.policy.byAttention ? ' and not attended' : ''}${ignoreInterest ? ' (exit-when-idle armed: interest ignored)' : ''}`);
      if (!this.deps.release(session)) this.handed.delete(session); // O16 M5; M14: no reap under way, as before, nothing kept
    }
    this.schedule();
  }
}

interface Holds { whole: ReadonlySet<AppSessionId>; attended: ReadonlySet<AppSessionId>; open: ReadonlySet<AppSessionId> /* every set's ids */ }

const heldBy = (holds: Holds, id: AppSessionId): boolean => holds.whole.has(id) || holds.attended.has(id);
