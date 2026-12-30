// The endpoint's own actions (O10 M7; RL4, RL §4.7, §5.2, §6.3), run under its own ledger, `<stateDir>/ops.jsonl`
// (the shared op ledger's format, Interfaces §H). Both take effect inside the endpoint's process, so claim and effect
// never cross a process boundary:
//   - `endpoint.grant {grant}`: a signed grant, kept by the ledger's rule (grants.ts), the devices' `caps` refreshed;
//   - `endpoint.state {states, transitions}`: an admin's delivery of a signed state (RL §5.2's direct revocation),
//     `done` only after the new head is on disk (the org view adopts, then answers).
// Their authority is their own signatures (M5 grades them none), so the binding a query checks is the sender's member
// with the machine as its target.
//
// P5 O7 M3: `forward.open {port}`, graded `shell` on the machine (the offer table's row; authorization held its args to a
// port), opens a forward of the machine's loopback port for the sending device (forwards.ts) and answers `{forward,
// port}`, which a `tcp` stream names. The forward is held by the channel the act came on, and by the channel of any
// reseal the ledger answers while the forward is kept, so a device that reconnects within the window keeps it.
//
// P5 O12 M11 (with the architect, 2026-11-01): the ledger opens with `orphanAtOpen`. The grant and the state are
// idempotent (a grant kept twice is kept once; a delivered state already adopted adopts nothing), so a claim the last
// process left unfinished answers a query `expired`, the outcome nobody can say any more, with no read-back, and a new
// act under its id stays `in-progress`, never run again; a device that wants the effect seals a new operation.
// `forward.open`'s forwards live in this process's memory, so one its last process left unfinished is gone with it: an
// orphan answered `expired` leaves the device to open a fresh forward, as a forward past its window does (P5 O7 M3).
//
// P5 O17 M9a (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §K; R2): `machine.browserControl
// {appSessionId, epoch}`, graded `approve` on the session (the offer table's row; authorization asked a non-owner's step-up
// and held its args to the two fields), grants control of the session's agent tabs for that epoch: its effect reads the
// session's inventory from `mawsd`'s route (`EndpointServices.browser`) and answers `{appSessionId, epoch}` while the epoch
// is the session's now, else `engine-changed` (a handover minted another). The grant is its done op: a controlling
// `browser.screencast` open names it (streams.ts reads it back through `query`), so it is idempotent (the same binding
// gives the same grant, and nothing is held), and it dies with its epoch, a restarted `mawsd` minting new ones: a done op
// still held after a restart validates nothing then. An orphan answers `expired`, as every act here does.
//
// RW11 H5 (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md): `machine.restart {part, start, chats?}`,
// `machine-admin` with its step-up: a part of the machine started, handed over or asked to exit, if it stands as the
// `start` says it was shown (machine-restart.ts). It isn't idempotent, so it is never run a second time: one its process
// ended under answers `expired`, and whether it was done is read from what the machine says of itself.
// RW10 G11 (docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md): `machine.customize {key, items}`, a member
// owner's list of changes to the machine's setup, with its step-up (customize.ts). An orphan of it is no `expired` one
// where its own file says how far it came. Its args, which name what is changed, are kept nowhere.
// `machine.customizePart` is what its skills' and instructions' bytes come in before it (customize-files.ts).
//
// `machine.browserControl`'s claim has a null target, as the other acts': a query by the same member reads it whatever their standing on the
// session, which tells them only of their own act.
import type { Action } from 'org-protocol';
import { TerminalMedia, type MediaPart } from './media';
import { OpLedger, type OpAnswer, type OpQueryAnswer } from '@shared/host/op-ledger';
import { MACHINE_CUSTOMIZE_ACT, type CustomizeArgs } from '@shared/customized/act';
import { MACHINE_CUSTOMIZE_PART, type CustomizePartArgs } from '@shared/customized/act-files';
import { MACHINE_RESTART_ACT, type RestartArgs } from '@shared/machine/restart';
import type { RemoteChannel } from './channels';
import type { Customizer } from './customize';

/** What an effect answers: the command's own answer, as the engine host's ledger keeps one. */
export type EffectResult = { ok: true; value: unknown } | { ok: false; error: { code: string; message?: string } };

export type EndpointActionsContext = {
  /** The state directory, once started. */
  stateDir(): string;
  /** A grant's intake (grants.ts's `acceptGrant`), and the `caps` it may change. */
  grant(value: unknown): Promise<EffectResult>;
  /** A delivered state adopted (on disk, then applied). */
  deliver(states: unknown, transitions: unknown): Promise<EffectResult>;
  /** A forward of the machine's `port` opened for the device (P5 O7 M3), answering `{forward, port}`. */
  openForward(who: { member: string; device: string }, port: number): Promise<EffectResult>;
  /** The device's forward `forward`, held by `channel` while it is kept (an answered reseal's channel too). */
  holdForward(device: string, forward: string, channel: RemoteChannel): void;
  /** P5 O17 M9a: the session's agent-browser inventory now (`EndpointServices.browser.inventory`), its epoch the grant's test. */
  browserInventory(appSessionId: string): { epoch: string; state: 'ready' | 'unavailable' };
  /** RW11 H5: a part of the machine restarted for the member (machine-restart.ts). */
  restart(member: string, args: RestartArgs): Promise<EffectResult>;
  /** RW10 G11: a list of changes to the machine's setup (customize.ts). */
  customizer: Pick<Customizer, 'settle' | 'run' | 'kept' | 'standing' | 'files'>;
  now(): number;
  log(line: string): void;
};

export const OWN_ACTIONS: ReadonlySet<string> = new Set(['endpoint.mediaPart', 'endpoint.grant', 'endpoint.state', 'forward.open', 'machine.browserControl', MACHINE_RESTART_ACT, MACHINE_CUSTOMIZE_ACT, MACHINE_CUSTOMIZE_PART]);

export class EndpointActions {
  #ledger: OpLedger | null = null;
  readonly media = new TerminalMedia();

  constructor(private readonly ctx: EndpointActionsContext) {}

  /** The ledger read and compacted (the endpoint's start). */
  open(): void {
    this.#ledger = OpLedger.open(this.ctx.stateDir(), 'ops.jsonl', { now: this.ctx.now, log: (line) => this.ctx.log(`endpoint: ${line}`), orphanAtOpen: true });
    this.ctx.customizer.settle(this.#ledger);
  }

  /** RW10 G11: what an answer of `action` rests on, asked in the step it is sent; null where it is its sender's whatever they are by now. */
  async told(action: string, member: string): Promise<(() => boolean | null) | null> {
    return action === MACHINE_CUSTOMIZE_ACT ? this.ctx.customizer.standing(member) : null;
  }

  /** Why its ledger answers nothing until mawsd restarts, or null (the status shows it). */
  get closed(): string | null {
    return this.#ledger?.closed ?? null;
  }

  /** RW6: its ledger's name; null before the start and while it is closed. */
  get ledgerName(): string | null {
    return this.#ledger?.name ?? null;
  }

  /**
   * Runs `action` once under the ledger: a known opId answers what the ledger holds and runs nothing. `channel`: the one
   * it came on, which holds the forward a `forward.open` names.
   */
  async run(action: Action, who: { member: string; device: string }, fingerprint: string, channel?: RemoteChannel): Promise<OpAnswer & { ledger?: string }> {
    const ledger = this.#ledger;
    if (ledger === null || !OWN_ACTIONS.has(action.action)) return { state: 'refused', reason: 'unavailable' };
    const begun = ledger.begin(action.opId, action.opCreated, { member: who.member, device: who.device, fingerprint, target: null, name: action.action }, () => null);
    let answer: OpAnswer & { ledger?: string };
    if (begun.kind === 'answered') answer = begun.answer;
    else {
      const result = await this.#effect(action, who);
      // RW6: a result that could not be kept is not `done` (actions.ts tells it `unwritten`)
      const kept = ledger.finish(action.opId, result);
      answer = kept ? { state: 'done', result } : { state: 'in-progress', ledger: ledger.closed ?? 'write-failed' };
      if (kept && action.action === MACHINE_CUSTOMIZE_ACT) this.ctx.customizer.kept(action.opId);
    }
    if (action.action === 'forward.open' && channel !== undefined && answer.state === 'done') {
      const forward = forwardOf(answer.result);
      if (forward !== null) this.ctx.holdForward(who.device, forward, channel);
    }
    return answer;
  }

  /**
   * RL4's query of one of its own operations; an absent id is tombstoned before `not-received` is said, unless the asker
   * only reads a binding (a stream's admission, P5 O7 M3), which leaves the ledger as it is.
   */
  query(opId: string, opCreated: string, tombstoneIfAbsent = true): OpQueryAnswer {
    return this.#ledger?.query(opId, opCreated, tombstoneIfAbsent) ?? { state: 'unavailable' };
  }

  async #effect(action: Action, who: { member: string; device: string }): Promise<EffectResult> {
    try {
      if (action.action === 'endpoint.mediaPart') return { ok: true, value: this.media.prefix(who, action.args as MediaPart) };
      if (action.action === 'endpoint.grant') return await this.ctx.grant(action.args.grant);
      if (action.action === 'forward.open') return await this.ctx.openForward(who, action.args.port as number);
      if (action.action === 'machine.browserControl') return this.#browserControl(action.args.appSessionId as string, action.args.epoch as string);
      if (action.action === MACHINE_RESTART_ACT) return await this.ctx.restart(who.member, action.args as RestartArgs);
      if (action.action === MACHINE_CUSTOMIZE_ACT) return await this.ctx.customizer.run(action.opId, who.member, action.args as CustomizeArgs, who.device);
      if (action.action === MACHINE_CUSTOMIZE_PART) return { ok: true, value: this.ctx.customizer.files.take(who, action.args as CustomizePartArgs) };
      return await this.ctx.deliver(action.args.states, action.args.transitions);
    } catch (error) {
      return { ok: false, error: { code: 'internal', message: (error as Error).message } };
    }
  }

  /** P5 O17 M9a: control of the session's agent tabs for `epoch`, granted while it is the session's epoch now. */
  #browserControl(appSessionId: string, epoch: string): EffectResult {
    const inventory = this.ctx.browserInventory(appSessionId);
    if (inventory.epoch !== epoch) return { ok: false, error: { code: 'engine-changed', message: "the session's tab engine changed: read its inventory again" } };
    if (inventory.state !== 'ready') return { ok: false, error: { code: 'unavailable', message: "the session's agent browser is unavailable" } };
    return { ok: true, value: { appSessionId, epoch } };
  }
}

/** P5 O17 M9a: the session and epoch a kept `machine.browserControl` result grants control of, or null (a failed one). */
export function browserGrantOf(result: unknown): { appSessionId: string; epoch: string } | null {
  if (typeof result !== 'object' || result === null || (result as { ok?: unknown }).ok !== true) return null;
  const value = (result as { value?: unknown }).value;
  if (typeof value !== 'object' || value === null) return null;
  const { appSessionId, epoch } = value as { appSessionId?: unknown; epoch?: unknown };
  return typeof appSessionId === 'string' && typeof epoch === 'string' ? { appSessionId, epoch } : null;
}

/** The forward a kept `forward.open` result names, or null (a failed one). */
export function forwardOf(result: unknown): string | null {
  if (typeof result !== 'object' || result === null || (result as { ok?: unknown }).ok !== true) return null;
  const value = (result as { value?: unknown }).value;
  const forward = typeof value === 'object' && value !== null ? (value as { forward?: unknown }).forward : undefined;
  return typeof forward === 'string' && forward !== '' ? forward : null;
}
