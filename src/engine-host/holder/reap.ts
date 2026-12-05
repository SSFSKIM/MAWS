// O16 M5: the reap, the release of an idle session as a state machine over the gate (docs/doperpowers/plans/
// 2026-10-31-p5-o16-holder.md, M5 and Interfaces §F; holder design §3.2; D15, D17, D29, D70). One per row, made by the
// process table at the reservation. The idle release (`idle`, the role's clock: idle-release.ts) and the memory budget's
// (`budget`: process-table.ts) both end a process through it, so neither signals into a turn.
//
//   idle --due, verified empty, observer healthy--> arming (`arm` sent)
//   arming --armed--> armed, and the step at once
//   arming/armed --turn, a veto at the step, the observer unhealthy, no armed within the lease--> idle (`proceed` for a
//                  turn, `disarm`, the row's clock restarts; a budget reap's `releasing` clears)
//   armed --step: verified empty, lease confirmed live--> signalled (the session's reap)
//   idle --due, verified empty, observer absent (never seen on the process: owner Q1)--> signalled
//   idle --due, observer unhealthy--> idle (the row's work reads `observer_unhealthy`: held until heard again)
//   signalled --turn--> `stop`, state unchanged
//   signalled --SIGTERM due (idle only): no confirmed lease and none by a re-arm's armed within the lease, or a turn
//                  under way by the host's status--> idle (no SIGTERM; `disarm` when fenced, the row's clock restarts)
//   signalled --exit--> the row is released (the table's released set, as today)
//   signalled --end_session and SIGTERM ignored (idle only)--> term_ignored --> idle (`disarm`, the clock restarts; the
//                  row's work reads `reap_term_ignored` until the next Stop)
//
// The linearization point is the step: the row's status, the interest, a fresh read of the process tree and the gate's
// state are read in one synchronous step with the signal, so an event that landed before it is reflected and one after
// it meets `signalled`. Arming is asynchronous (the observer answers over a socket); its `armed` runs the step again at
// once. The lease is the host's own clock from the `arm` it sent: the host signals only within `LEASE_MS` less
// `LEASE_MARGIN_MS` of it, renewing the arm (the same fence, a fresh `armed` awaited) when the step comes later, and it
// renews the lease while the signal runs, so a turn the engine starts before it exits still meets the fence.
//
// D70: no signal goes into a fenced process, the step's end_session nor an idle reap's SIGTERM after its grace, without a
// confirmed live lease at that instant: the latest arm for the fence (first or renewal) answered by its own `armed` on
// the observer's present connection (gate.ts pairs answers to arms), and both of the host's clocks inside its send time
// plus the lease less the margin (the larger elapsed reading counts: a sleep jumps the wall clock forward, a step back
// leaves the monotonic one advancing, and either way the lease reads expired). Each renewal is awaited as the first arm
// is; at the SIGTERM with none confirmed, the reap re-arms and signals at that arm's `armed`, or withholds the SIGTERM.
// A lease proves the observer listening, not that no turn runs (one it admitted while its lease had lapsed), so the
// SIGTERM's last read, on every idle reap, fenced or not, is the host's own turn state (`turnUnderWay`, the step's
// predicate too): a turn under way withholds it. A budget reap's later rungs (its ladder's SIGTERM and SIGKILL) are a forced release by design: the memory bound holds
// even against an unresponsive observer.
import type { EngineSessionStatus } from '@shared/engine/status';
import { isIdleRow, turnUnderWay } from '../budget';
import type { GateChannel, ObserverState, TurnAnswer } from './gate';

export type { ObserverState } from './gate';
export type ReapState = 'idle' | 'arming' | 'armed' | 'signalled' | 'term_ignored';
export type ReapReason = 'idle' | 'budget';
export interface ReapView { state: ReapState; observer: ObserverState }

export const LEASE_MS = 10_000;
export const LEASE_MARGIN_MS = 1_000; // the host signals only within the lease less this, by its own clock
export const REAP_TERM_MS = 5_000; // an idle reap's wait for the exit after its one SIGTERM (session.ts `reap`)
const INTEREST_HELD = 'interest held'; // the veto `cancelled` names (M14: an attention-only hold keeps the row's clock)

export interface ReapDeps {
  gate: GateChannel; // the row's channel
  current(): EngineSessionStatus | null; // the row's status while it is its id's row
  stateful(): ReadonlySet<string>;
  interest(): boolean; // for `idle`: a client's interest holds the row, or the release is off
  descendants(): number | 'unreadable'; // a fresh read of the work under the engine
  // The session's signal path; `mayTerm`, an idle reap's, is the SIGTERM's gate (D70): true when it may go in now, false
  // when it may not (`withheld`: the reap has ended and no SIGTERM was sent).
  reap(reason: ReapReason, mayTerm: () => Promise<boolean>): Promise<'exited' | 'ignored' | 'withheld'>;
  now(): number; // the wall clock
  monotonic?(): number; // performance.now() unless a test gives one
  log(line: string): void;
  cancelled(reason: ReapReason, vetoedByInterest: boolean): void; // the reap ended without a signal: the row's clock restarts, the budget's `releasing` clears; M14: whether interest's veto ended it
  ignored(reason: ReapReason): void; // the engine ignored the reap: the row's clock restarts, the budget's `releasing` clears
  changed(view: ReapView): void; // the session's status carries it
  leaseMs?: number;
  leaseMarginMs?: number;
}

// Verified empty (Interfaces §F): idle by E10's rule (no hard reason: no turn, no non-ambient task, no pending request,
// no queue, no held peer message, no stateful server; budget.ts `holdsWork`), the work known with no cron listed, and
// nothing under the engine but its registered infrastructure, read now.
export function isVerifiedEmpty(status: EngineSessionStatus, stateful: ReadonlySet<string>, descendants: number | 'unreadable'): boolean {
  return isIdleRow(status, stateful) && (status.work === undefined || (status.work.unknown === null && status.work.crons.length === 0)) && descendants === 0;
}

export class Reap {
  private current: ReapState = 'idle';
  private reason: ReapReason = 'idle';
  private told: string | null | undefined = undefined; // the engine session sminos was asked about (MAWS #974); undefined: none
  private fence = 0;
  private armSentAt = 0; // the latest arm's send, by both clocks
  private armSentMono = 0;
  private latestArm: number | null = null; // its id from the gate
  private confirming: ((confirmed: boolean) => void) | null = null; // the SIGTERM awaiting a re-arm's armed
  private fenced = false; // the signal went in under a fence (an observer was seen)
  private armTimer: ReturnType<typeof setTimeout> | null = null;
  private renewTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly leaseMs: number;
  private readonly marginMs: number;
  private readonly monotonic: () => number;
  private lastView = '';

  constructor(private readonly label: string, private readonly deps: ReapDeps) {
    this.leaseMs = deps.leaseMs ?? LEASE_MS;
    this.marginMs = deps.leaseMarginMs ?? LEASE_MARGIN_MS;
    this.monotonic = deps.monotonic ?? (() => performance.now());
    deps.gate.listen({
      armed: (fence, arm) => this.armed(fence, arm),
      turn: (fence) => this.turn(fence),
      health: (state) => this.health(state),
    });
  }

  get state(): ReapState {
    return this.current;
  }

  get observer(): ObserverState {
    return this.deps.gate.observer;
  }

  // The row's clock ran out (`idle`), or the budget picked it (`budget`). True when this request is the reap now under
  // way (armed or signalled); false when another was already under way (it keeps its own reason) or the row was held at
  // once, so the budget marks a row releasing only for a reap that carries its request. MAWS #974: `told`, the engine
  // session sminos was asked to hold for (`sminos release`); every read of the row, the step's included, holds a row that
  // runs another (a /clear between the arm and its `armed`: the new one is unmarked), so its clock starts again.
  due(reason: ReapReason, told?: string | null): boolean {
    if (this.current !== 'idle' || this.disposed) return false; // a reap under way
    this.reason = reason;
    this.told = told;
    const veto = this.veto();
    if (veto !== null) {
      this.end(`${reason} reap of ${this.label} held: ${veto}`, false, veto === INTEREST_HELD);
      return false;
    }
    if (this.observer === 'absent') this.signal();
    else this.arm();
    return true;
  }

  // From outside (an explicit stop, say): a reap not yet signalled ends, disarmed.
  cancel(why: string): void {
    if (this.current === 'arming' || this.current === 'armed') this.end(`${this.reason} reap of ${this.label} cancelled: ${why}`);
  }

  // The row exited or left the table; a SIGTERM awaiting confirmation is withheld.
  dispose(): void {
    this.disposed = true;
    this.clearTimers();
    const confirming = this.confirming;
    this.confirming = null;
    confirming?.(false);
  }

  private arm(): void {
    this.fence += 1;
    this.sendArm();
    this.deps.log(`${this.reason} reap of ${this.label}: arming fence ${this.fence}`);
  }

  private sendArm(): void {
    this.clearTimers();
    this.armNow();
    this.set('arming');
    this.armTimer = setTimeout(() => {
      if (this.current === 'arming') this.end(`${this.reason} reap of ${this.label}: no armed for fence ${this.fence} within the lease`);
    }, this.leaseMs);
    (this.armTimer as { unref?: () => void }).unref?.();
  }

  // An arm for the fence, first or renewal: the lease runs from its send, and only its own `armed` confirms it.
  private armNow(): void {
    this.armSentAt = this.deps.now();
    this.armSentMono = this.monotonic();
    this.latestArm = this.deps.gate.arm(this.fence, this.leaseMs);
  }

  // What is left of the latest arm's lease less its margin, by the clock that has run further since its send.
  private leaseLeft(): number {
    return this.leaseMs - this.marginMs - Math.max(this.deps.now() - this.armSentAt, this.monotonic() - this.armSentMono);
  }

  // A confirmed live lease (D70).
  private confirmed(): boolean {
    return this.latestArm !== null && this.deps.gate.acknowledged(this.latestArm) && this.leaseLeft() > 0;
  }

  private armed(fence: number, arm: number): void {
    if (fence !== this.fence || arm !== this.latestArm) return; // an earlier arm's answer confirms no later one
    if (this.current === 'arming') {
      if (this.armTimer !== null) clearTimeout(this.armTimer);
      this.armTimer = null;
      this.set('armed');
      this.step();
    } else if (this.confirming !== null && this.confirmed()) {
      const confirming = this.confirming;
      this.confirming = null;
      confirming(true);
    }
  }

  // The linearization point: everything read again, the signal in the same synchronous step.
  private step(): void {
    const veto = this.veto() ?? (this.observer === 'healthy' ? null : `the observer is ${this.observer}`);
    if (veto !== null) return this.end(`${this.reason} reap of ${this.label} cancelled at the step: ${veto}`, false, veto === INTEREST_HELD);
    if (!this.confirmed()) return this.sendArm(); // renewed before any signal
    this.signal();
  }

  private signal(): void {
    this.clearTimers();
    this.set('signalled');
    this.fenced = this.observer !== 'absent';
    if (this.fenced) this.renewLater();
    this.deps.log(`${this.reason} reap of ${this.label}: signalled${this.fenced ? ` (fence ${this.fence})` : ' (no observer was ever seen on the process)'}`);
    this.deps.reap(this.reason, () => this.mayTerm()).then(
      (outcome) => this.settled(outcome),
      (error: unknown) => {
        this.deps.log(`${this.reason} reap of ${this.label} failed: ${error instanceof Error ? error.message : String(error)}`);
        this.settled('ignored');
      },
    );
  }

  // O16 panel wave 1 (sweep#2): each renewal is due at the lease in force less the margin, the first against the arm
  // the step signalled under, not a whole lease from the signal, so the fence never lapses while it runs. D70: a
  // renewal is confirmed only by its own `armed`; one the SIGTERM awaits that has none by then withholds the SIGTERM.
  private renewLater(): void {
    this.renewTimer = setTimeout(() => {
      this.renewTimer = null;
      if (this.confirming !== null) return this.withhold(`no armed for fence ${this.fence}'s re-arm within the lease`);
      this.armNow();
      this.renewLater();
    }, Math.max(0, this.leaseLeft()));
    (this.renewTimer as { unref?: () => void }).unref?.();
  }

  // The SIGTERM's gate (D70), at its instant: a fenced row's confirmed live lease (`confirm`), then the host's own turn
  // state and (an idle reap's; perf-under-load M14, MAWS #974) the engine session sminos was told of and interest, read
  // last: the end_session cannot be recalled, but a session looked at again since, or one a /clear moved on to an
  // unmarked engine session, is not sent the fallback. Its answer reaches the session's kill within the same task, so no
  // frame lands between.
  private mayTerm(): Promise<boolean> {
    const lease = this.fenced ? this.confirm() : Promise.resolve(!this.disposed && this.current === 'signalled');
    return lease.then((ok) => {
      if (!ok) return false;
      const status = this.deps.current();
      if (status === null || turnUnderWay(status)) {
        this.withhold(status === null ? 'the row is gone' : 'a turn is under way by the host\'s own status');
        return false;
      }
      const moved = this.reason === 'idle' ? this.movedOn(status) : null; // a budget reap's later rungs are forced
      if (moved !== null) {
        this.withhold(moved);
        return false;
      }
      if (this.reason === 'idle' && this.deps.interest()) {
        this.withhold(INTEREST_HELD, true);
        return false;
      }
      return true;
    });
  }

  // A fenced row's lease at the SIGTERM: true while confirmed; otherwise a re-arm now, true at its `armed` within the
  // lease less its margin, and false (the reap ended, the fence disarmed) when none comes or there is nothing to arm.
  private confirm(): Promise<boolean> {
    if (this.disposed || this.current !== 'signalled') return Promise.resolve(false);
    if (this.confirmed()) return Promise.resolve(true);
    this.clearTimers();
    this.armNow();
    if (this.latestArm === null) {
      this.withhold('no observer connection to re-arm on');
      return Promise.resolve(false);
    }
    this.deps.log(`${this.reason} reap of ${this.label}: the SIGTERM is due with fence ${this.fence}'s lease unconfirmed; re-armed`);
    this.renewLater();
    return new Promise((resolve) => (this.confirming = resolve));
  }

  // The SIGTERM withheld: the reap ends with no signal, its fence (if any) disarmed, the row's clock restarted (an
  // unhealthy observer's row is held by its unknown work as at any due).
  private withhold(why: string, vetoedByInterest = false): void {
    const confirming = this.confirming;
    this.confirming = null;
    this.clearTimers();
    if (this.fenced) this.deps.gate.disarm(this.fence);
    this.deps.log(`${this.reason} reap of ${this.label}: no SIGTERM: ${why}${this.observer === 'unhealthy' ? '; the observer is unhealthy' : ''}`);
    this.set('idle');
    this.deps.cancelled(this.reason, vetoedByInterest);
    confirming?.(false);
  }

  private settled(outcome: 'exited' | 'ignored' | 'withheld'): void {
    if (this.current !== 'signalled') return; // a withheld SIGTERM ended the reap already
    this.clearTimers();
    if (this.disposed || outcome !== 'ignored') return;
    this.set('term_ignored');
    if (this.fenced) this.deps.gate.disarm(this.fence);
    this.deps.log(`${this.reason} reap of ${this.label}: the engine ignored it; the session goes on`);
    this.set('idle');
    this.deps.ignored(this.reason);
  }

  private turn(fence: number): TurnAnswer {
    if (this.disposed || fence !== this.fence) return 'proceed'; // P5 O16 M3b fix wave 1: a disposed reap fences nothing
    if (this.current === 'signalled') return 'stop';
    if (this.current === 'arming' || this.current === 'armed') this.end(`${this.reason} reap of ${this.label} cancelled: a turn started under fence ${fence}`, true);
    return 'proceed';
  }

  private health(state: ObserverState): void {
    if (state === 'unhealthy' && (this.current === 'arming' || this.current === 'armed')) this.end(`${this.reason} reap of ${this.label} cancelled: the observer went silent or away`);
    else this.publish();
  }

  // A reap that ends without a signal: disarmed (when anything was armed), idle, the row's clock restarted. A turn's
  // cancel writes its `disarm` after the turn's `proceed`, which the gate writes once this returns.
  private end(line: string, afterAnswer = false, vetoedByInterest = false): void {
    const armed = this.current === 'arming' || this.current === 'armed';
    this.clearTimers();
    if (armed) {
      const fence = this.fence;
      if (afterAnswer) queueMicrotask(() => this.deps.gate.disarm(fence));
      else this.deps.gate.disarm(fence);
    }
    this.deps.log(line);
    this.set('idle');
    this.deps.cancelled(this.reason, vetoedByInterest);
  }

  private veto(): string | null {
    const status = this.deps.current();
    if (status === null) return 'the row is gone';
    const moved = this.movedOn(status);
    if (moved !== null) return moved;
    if (this.observer === 'unhealthy') return 'the observer seen on the process is silent or away';
    if (this.reason === 'idle' && status.kept === true) return 'kept running';
    if (this.reason === 'idle' && this.deps.interest()) return INTEREST_HELD;
    const descendants = status.pid === null ? 0 : this.deps.descendants();
    if (!isVerifiedEmpty(status, this.deps.stateful(), descendants)) {
      if (descendants === 'unreadable') return 'the process tree under the engine cannot be read';
      return descendants === 0 ? 'its work is not verified empty' : `${descendants} process${descendants === 1 ? '' : 'es'} of its work under the engine`;
    }
    return null;
  }

  // MAWS #974: the row runs an engine session other than the one sminos was told of, or null
  private movedOn(status: EngineSessionStatus): string | null {
    return this.told === undefined || status.engineSessionId === this.told ? null : `it moved on from engine session ${this.told}`;
  }

  private set(state: ReapState): void {
    this.current = state;
    this.publish();
  }

  private publish(): void {
    const view = { state: this.current, observer: this.observer };
    const key = `${view.state}:${view.observer}`;
    if (key === this.lastView) return;
    this.lastView = key;
    this.deps.changed(view);
  }

  private clearTimers(): void {
    if (this.armTimer !== null) clearTimeout(this.armTimer);
    if (this.renewTimer !== null) clearTimeout(this.renewTimer);
    this.armTimer = null;
    this.renewTimer = null;
  }
}
