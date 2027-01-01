// RW6: how a person's message reaches a session, and how the machine that ran it is asked what became of it. One way for a
// session of another machine (its link's acts, whose operations its endpoint claims in its ledgers), one for this Mac's
// (the same claims, made here: `host.op` for a session MAWS runs, `machine.op` for a terminal's), so both can be asked
// after a quit. The book (./book.ts) decides; nothing here does.
import { randomBytes } from 'node:crypto';
import { base64urlEncode, OP_HORIZON_S } from '../../../apps/org-protocol/src/index.ts';
import type { ClientRef } from '@shared/ipc/client';
import { ipcError } from '@shared/ipc/errors';
import type { CommandInput, CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import type { IntentSend } from '@shared/ipc/schema/intent';
import type { LaneADelivery } from '@shared/ipc/schema/lane-a';
import { failureWords, REMOTE_NEEDS, unsureWords } from '@shared/ipc/remote-unavailable';
import { STALE_STOP } from '@shared/ipc/schema/session';
import { TURN_ENDED } from '@shared/lane-a/presented';
import { CLEARED_WORDS, noAnswerWords, notSentWords, unknownWords, UNRECORDED_WORDS } from '@shared/intent/words';
import { addressOf, bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { controlOf, sendFate } from '../lane-a/remote-outcomes';
import { outcomeAsResult, unconfirmedStop } from '../lane-b/remote-outcomes';
import { WAITED_SENDS_CAPABILITY } from '@shared/sessions/waited';
import { isUndelivered, TERMINAL_WAKING_SEND, WAKING_SEND, wakingWords } from '@shared/sessions/waking'; // RW10 G2
import type { MainContext } from '../ipc/router';
import type { ActHandle } from '../machines/remote/acts';
import type { ActOutcome, RemoteLink } from '../machines/remote/link';
import type { ActRecord, Attempt, IntentBook, Reach, Way } from './book';
import { SWAP_MS } from '../machines/remote/timing';
import { fateOf, fateOfDelivery, fateOfError, mayHaveRunHere, type Fate } from './fates';
import { isPlain, type KeptOp } from './store';
import { fateOfWaited, WAITED_SEND } from './waits';

/** How long between questions of a message a terminal has: its machine may say later that it entered. */
const FOLLOW_EVERY_MS = [5_000, 15_000, 30_000, 60_000, 300_000] as const;
/** Between questions of a ledger of this Mac that can't answer now. */
const ASK_AGAIN_MS = [250, 1_000, 2_000, 5_000, 15_000] as const;
/** A claim refused because the session's launch had moved on is made again, after each of these, on what the session says then. */
const CONTEXT_WAITS_MS = [100, 500, 1_500, 3_000] as const;
const RESTARTING_WORDS = notSentWords('the session was restarting');

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.());
export const horizonOf = (op: { opCreated: string }) => Date.parse(op.opCreated) + OP_HORIZON_S * 1000;
const notSent = (why: string, code: string): { result: CommandResult<CommandName>; fate: Fate } => ({ result: { ok: false, error: ipcError('internal', why, { refusal: code }) }, fate: { is: 'not-sent', why, code } });
/** It was taken back, or could not be written down: the book said so already. */
const withdrawn = () => notSent(UNRECORDED_WORDS, 'unrecorded');
const isSend = (name: string): name is IntentSend => name === 'session.send' || name === 'session.steer' || name === 'laneA.send' || name === 'laneA.command';

// ---- Another machine's ----------------------------------------------------------------------------------------------------

const notAnswered = (why: string): string => `Not answered: ${why}`; // as a card's own refusals read (../lane-b/remote-outcomes.ts)

/** RW10 G2: a Send that starts its session: it went, as any send does, or its machine says why nothing did. */
function fateOfWaking(outcome: ActOutcome, machine: string): Fate {
  const said = outcome.state === 'done' && isUndelivered(outcome.result) ? outcome.result : null;
  if (said !== null) return { is: 'not-sent', why: notSentWords(wakingWords(said.why, machine, said.said)), code: said.why };
  return fateOf('session.send', outcomeAsResult(WAKING_SEND, machine, outcome), machine);
}

/** What an act's outcome says became of what it carried, whatever that was: a message, a Stop or an answer. */
export function fateOfAct(name: string, outcome: ActOutcome, machine: string): Fate {
  if (outcome.state === 'unknown' && outcome.reason === 'closed') return { is: 'later' };
  if (name === WAITED_SEND) return fateOfWaited(outcome, machine);
  if (name === WAKING_SEND) return fateOfWaking(outcome, machine);
  if (name === 'laneA.send' || name === TERMINAL_WAKING_SEND) return fateOfDelivery({ key: null, ...sendFate(outcome, machine) }, machine);
  if (name === 'laneA.command' || name === 'laneA.media') return fateOf(name, { ok: true, value: controlOf(outcome, machine, name === 'laneA.media' ? 'media' : 'command') } as CommandResult<CommandName>, machine);
  if (name === 'laneA.interrupt' || name === 'laneA.answer') {
    const answer = name === 'laneA.answer';
    const control = controlOf(outcome, machine, answer ? 'answer' : 'interrupt');
    if (control.state === 'done') return { is: 'landed', messageUuid: null, queueId: null };
    if (control.state === 'refused') {
      const ended = !answer && (control.code === 'context' || control.code === 'turn-ended'); // as its live caller says it (../lane-a/remote.ts, `interrupt`)
      return { is: 'not-sent', why: answer ? notAnswered(control.message) : ended ? failureWords('session.interrupt', TURN_ENDED(machine)) : control.message, code: control.code };
    }
    return { is: 'unknown', why: answer ? `It’s unclear whether ${machine} received your answer. Check the session before acting again.` : unsureWords('session.interrupt', machine, 'gone') };
  }
  const result = outcomeAsResult(name as CommandName, machine, outcome);
  if (isSend(name)) return fateOf(name, result, machine);
  if (result.ok) {
    const said = name === 'session.answer' ? (result.value as CommandOutput<'session.answer'>).outcome : 'delivered';
    if (said === 'delivered') return { is: 'landed', messageUuid: null, queueId: null };
    return { is: 'not-sent', why: notAnswered(said === 'not_pending' ? `${machine} was no longer waiting for it` : `the session on ${machine} couldn’t take it`), code: said };
  }
  const { unknown, refusal } = (result.error.issues ?? {}) as { unknown?: unknown; refusal?: unknown };
  // a bound Stop its engine host would not write: worded as its live caller hears it
  if (name === 'session.interrupt' && (refusal === 'context' || refusal === STALE_STOP)) return { is: 'not-sent', why: unconfirmedStop(machine, refusal).error.message, code: STALE_STOP };
  if (unknown !== undefined || refusal === 'answer-unconfirmed') return { is: 'unknown', why: result.error.message };
  return { is: 'not-sent', why: result.error.message, code: typeof refusal === 'string' ? refusal : null };
}

/** The record of a Stop or an answer to another machine, for the adapter that makes its act. */
export type RecordAct = (name: CommandName, machine: MachineRef, app: string, answered: { request: string; appearance: string | null } | null, client: ClientRef | null) => { hooks: ActRecord['hooks']; ended(outcome: ActOutcome, machine: string): void };
export const recordActs =
  (book: () => IntentBook): RecordAct =>
  (name, machine, app, answered, client) => {
    const kept = book().act(name, addressOf(machine, app), answered, client);
    return { hooks: kept.hooks, ended: (outcome, of) => kept.ended(fateOfAct(name, outcome, of)) };
  };

export interface RemoteWayDeps {
  remote(machine: MachineRef): RemoteLink | null;
  onRemote(listener: () => void): () => void;
  /** A machine's name as the roster last had it, for one with no link now. */
  nameOf(machine: MachineRef): string;
  /** Main's own route: the machine's adapter takes `attempt` from the context. */
  route(name: CommandName, input: unknown, ctx: MainContext): Promise<CommandResult<CommandName>>;
  /** The end of a send its adapter answered while the machine was still asked. */
  outcome(act: string): Promise<CommandResult<CommandName>>;
  /** The engine session `app` is live in on `machine`, as its adapter knows it. */
  conversation(machine: MachineRef, app: string): string | null;
  /** The name the machine states for the conversation now. */
  named(machine: MachineRef, app: string): string | null;
  /** A profile this app reaches by its own socket (a development's): no acts, so no ledger to ask. */
  linked(machine: MachineRef): boolean;
  now(): number;
}

/** A machine's link by turns: `null` while there is none, another one after a roster change. */
function followLink(deps: Pick<RemoteWayDeps, 'remote' | 'onRemote'>, machine: MachineRef, changed: () => void, lost?: () => void, slept?: () => void): () => void {
  let link: RemoteLink | null = null;
  let off = () => {};
  const look = () => {
    const now = deps.remote(machine);
    if (now === link) return;
    off();
    link = now;
    if (now === null) return void (off = () => {});
    const offs = [now.onState(() => changed()), now.onChannel((event) => {
      if (event === 'current') return changed();
      lost?.();
      setTimeout(changed, SWAP_MS).unref?.();
    }), ...(slept !== undefined && now.onTransferBreak ? [now.onTransferBreak(slept)] : [])];
    off = () => offs.forEach((each) => each());
  };
  look();
  const offRoster = deps.onRemote(() => {
    look();
    changed();
  });
  return () => {
    offRoster();
    off();
  };
}

/** Whether `machine` can be reached now, and each change of that. */
export function reachOf(deps: Pick<RemoteWayDeps, 'remote' | 'onRemote'>, machine: MachineRef): Reach {
  return { channel: () => (deps.remote(machine)?.peerCapabilities() ?? null) !== null, up: () => deps.remote(machine)?.state() === 'up', onChange: (listener, lost, slept) => followLink(deps, machine, listener, lost, slept), stood: (pressedAt) => deps.remote(machine)?.stoodSince?.(pressedAt) !== false };
}

/** The machine's link, or null at `until` with none that is alive (not `spent`, a closed one) by then. */
export function linkBy(deps: Pick<RemoteWayDeps, 'remote' | 'onRemote' | 'now'>, machine: MachineRef, until: number, spent: RemoteLink | null): Promise<RemoteLink | null> {
  return new Promise((resolve) => {
    const usable = () => {
      const link = deps.remote(machine);
      return link !== null && link !== spent ? link : null;
    };
    const found = usable();
    if (found !== null) return resolve(found);
    const done = (link: RemoteLink | null) => {
      clearTimeout(timer);
      off();
      resolve(link);
    };
    const timer = setTimeout(() => done(null), Math.max(0, Math.min(until - deps.now(), 2 ** 31 - 1)));
    timer.unref?.();
    const off = deps.onRemote(() => {
      const link = usable();
      if (link !== null) done(link);
    });
  });
}

export function remoteWay(deps: RemoteWayDeps, to: string): Way {
  const machine = machineOf(to);
  const app = bareOf(to);
  const name = deps.remote(machine)?.name ?? deps.nameOf(machine);
  const plain = deps.remote(machine) === null && deps.linked(machine);
  const reach = reachOf(deps, machine);

  async function ask(op: KeptOp, asking: (is: boolean) => void): Promise<Fate> {
    asking(true);
    for (let spent: RemoteLink | null = null; ; ) {
      const link = await linkBy(deps, machine, horizonOf(op), spent);
      if (link === null || op.executor === 'machine') return { is: 'unknown', why: unknownWords(name) };
      const fate = fateOfAct(op.name, await link.requery({ opId: op.opId, opCreated: op.opCreated, executor: op.executor, ledger: op.ledger }).outcome, link.name);
      if (fate.is !== 'later') return fate;
      spent = link;
    }
  }

  return {
    machine: name,
    reach: plain ? null : reach,
    conversation: () => deps.conversation(machine, app),
    named: () => deps.named(machine, app),
    ask,
    async sendWaited(waited, attempt) {
      const link = deps.remote(machine);
      if (link === null) return { is: 'waited', why: 'again' };
      const handle = link.act({ action: WAITED_SEND, args: { appSessionId: app, ...waited }, executor: 'engine-host', stepUp: 'never', atOnce: true, requires: WAITED_SENDS_CAPABILITY, ...attempt.hooks(WAITED_SEND) });
      attempt.made(handle);
      return fateOfWaited(await handle.outcome, link.name);
    },
    rememberWaited(conversation, display) {
      const action = 'session.history.append';
      deps.remote(machine)?.act({ action, args: { appSessionId: app, conversation, display, pastedContents: {} }, executor: 'machine', atOnce: true, stepUp: 'never', requires: REMOTE_NEEDS[action] });
    },
    async send(command, input, attempt, client) {
      if (plain && !(await attempt.out({ plain: true, name: command }))) return withdrawn();
      const fields = { ...(input as Record<string, unknown>), appSessionId: app };
      const acts: ActHandle[] = [];
      let result = await deps.route(command, fields, { client, target: machine, attempt: { ...attempt, made: (handle) => (acts.push(handle), attempt.made(handle)) } });
      const pending = result.ok ? undefined : (result.error.issues as { pending?: unknown } | undefined)?.pending;
      if (typeof pending === 'string') result = await deps.outcome(pending);
      const fate = fateOf(command, result, name);
      // a terminal's command says only that nobody can say: whether that is the machine's word or its link's end is the act's
      const ended = fate.is === 'unknown' ? await acts.at(-1)?.outcome : undefined;
      return { result, fate: ended?.state === 'unknown' && ended.reason === 'closed' ? { is: 'later' } : fate };
    },
    follow(op, heard) {
      if (isPlain(op)) return () => {}; // no ledger of its machine's knows it
      let over = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const later = (tries: number) => {
        timer = setTimeout(
          () =>
            void ask(op, () => {}).then((fate) => {
              if (over) return;
              heard(fate);
              if (fate.is === 'taken') later(tries + 1);
            }),
          FOLLOW_EVERY_MS[Math.min(tries, FOLLOW_EVERY_MS.length - 1)],
        );
        timer.unref?.();
      };
      later(0);
      return () => {
        over = true;
        clearTimeout(timer);
      };
    },
  };
}

// ---- This Mac's -----------------------------------------------------------------------------------------------------------

type Owner = 'engine-host' | 'machine';
export interface LocalWayDeps {
  /** Main's own route to this Mac's daemon, past the main-only refusal. */
  invoke<N extends CommandName>(name: N, input: CommandInput<N>, ctx: { client: ClientRef }): Promise<CommandResult<N>>;
  /** The session's launch and engine session, once its process is ready; null while it says neither. */
  context(app: string): { launchId: string; engineSessionId: string } | null;
  conversation(app: string): string | null;
  /** This Mac's terminals said something (`laneA.changed`): the fate of a delivery may be known. */
  onTerminals(listener: () => void): () => void;
  /** False where the acts are answered by a stand-in that keeps no ledger (launch mode scenario). */
  claims(): boolean;
  /** This process, for the questions no window asks. */
  main: ClientRef;
  now(): number;
}

/** What this Mac's ledgers are called, asked before a message needs it, so the send waits for no question. */
export class LedgerNames {
  readonly #names = new Map<Owner, string | null>();
  constructor(private readonly deps: Pick<LocalWayDeps, 'invoke' | 'main'>) {}

  of(owner: Owner): string | null {
    const known = this.#names.get(owner) ?? null;
    void this.#read(owner); // for the next one: a ledger begun anew has a new name, and the old name then proves nothing
    return known;
  }

  async #read(owner: Owner): Promise<void> {
    // an op of no one's: the ledger names itself in saying that it never came, and keeps nothing of the question
    const input = { opId: base64urlEncode(randomBytes(16)), opCreated: new Date().toISOString(), tombstoneIfAbsent: false };
    const answer = await this.deps.invoke(owner === 'engine-host' ? 'host.opQuery' : 'machine.opQuery', input, { client: this.deps.main }).catch(() => null);
    if (answer?.ok !== true) return;
    const { ledgerName } = answer.value as CommandOutput<'host.opQuery'>;
    this.#names.set(owner, ledgerName ?? null);
  }
}

type Ran = { result: CommandResult<CommandName> };
const ranOf = (result: unknown): Ran => {
  const kept = result as { ok: true; value?: unknown } | { ok: false; error: ReturnType<typeof ipcError> };
  return { result: (kept.ok ? { ok: true, value: kept.value } : kept) as CommandResult<CommandName> };
};

export function localWay(deps: LocalWayDeps, ledgers: LedgerNames, to: string): Way {
  const app = isAddress(to) ? bareOf(to) : to;
  const lost = (): Fate => ({ is: 'unknown', why: unknownWords(null) });

  async function ask(op: KeptOp, asking: (is: boolean) => void): Promise<Fate> {
    const answer = await answerOf(op, asking);
    return answer === 'never' ? { is: 'not-sent', why: noAnswerWords('the session’s host'), code: 'not-sent' } : answer === 'unknown' ? lost() : isSend(op.name) ? fateOf(op.name, answer.result, null) : lost();
  }

  /** The operation's own ledger, asked until it says. */
  async function answerOf(op: KeptOp, asking: (is: boolean) => void): Promise<Ran | 'never' | 'unknown'> {
    const query = op.executor === 'machine' ? 'machine.opQuery' : 'host.opQuery';
    for (let tries = 0; deps.now() < horizonOf(op); tries += 1) {
      if (tries === 1) asking(true); // the first answer is a moment's: nothing to say of it
      const asked = await deps.invoke(query, { opId: op.opId, opCreated: op.opCreated, tombstoneIfAbsent: true }, { client: deps.main });
      const answer = asked.ok ? (asked.value as CommandOutput<'host.opQuery'>) : null;
      if (answer?.state === 'done') return ranOf(answer.outcome);
      if (answer?.state === 'not-received') return answer.ledgerName !== undefined && answer.ledgerName === op.ledger ? 'never' : 'unknown';
      if (answer?.state === 'expired' || (answer?.state === 'in-progress' && answer.ledger !== undefined)) return 'unknown';
      await wait(ASK_AGAIN_MS[Math.min(tries, ASK_AGAIN_MS.length - 1)]);
    }
    return 'unknown';
  }

  async function plainly(name: IntentSend, input: unknown, attempt: Attempt, client: ClientRef) {
    if (!(await attempt.out({ plain: true, name }))) return withdrawn();
    const result = (await deps.invoke(name, input as never, { client })) as CommandResult<CommandName>;
    return { result, fate: fateOf(name, result, null) };
  }

  return {
    machine: null,
    reach: null,
    conversation: () => deps.conversation(app),
    named: () => null, // nothing states this Mac's
    ask,
    async send(name, input, attempt, client) {
      const owner: Owner = name.startsWith('laneA.') ? 'machine' : 'engine-host';
      // a terminal's: its driver takes it into that conversation alone, for main hears of a /clear there too late
      const fields = { ...(input as Record<string, unknown>), appSessionId: app, ...(owner === 'machine' && attempt.conversation !== null && { conversation: attempt.conversation }) };
      let refused: string | null = null; // the engine session of a claim its host refused, the launch it named gone
      for (let tries = 0; deps.claims() && attempt.open(); tries += 1) {
        const context = deps.context(app);
        if (owner === 'engine-host' && context === null) {
          if (refused === null) break; // no engine id yet: nothing to hold the claim to
          if (tries >= CONTEXT_WAITS_MS.length) return notSent(RESTARTING_WORDS, 'restarting');
          await wait(CONTEXT_WAITS_MS[tries]!);
          continue;
        }
        // where the press named no conversation, its first claim did
        if (refused !== null && context !== null && context.engineSessionId !== refused) return notSent(CLEARED_WORDS, 'cleared');
        const op = { opId: base64urlEncode(randomBytes(16)), opCreated: new Date(deps.now()).toISOString(), executor: owner, ledger: ledgers.of(owner), name } satisfies KeptOp;
        if (!(await attempt.out(op))) return withdrawn();
        const claim = { member: 'local', device: 'app', fingerprint: op.opId };
        const claimed = await (owner === 'machine'
          ? deps.invoke('machine.op', { opId: op.opId, opCreated: op.opCreated, claim, name, input: fields }, { client })
          : deps.invoke('host.op', { opId: op.opId, opCreated: op.opCreated, ...claim, name, input: fields, context: context! }, { client }));
        const answer = claimed.ok ? (claimed.value as CommandOutput<'host.op'>) : null;
        if (answer?.state === 'done' && answer.ledger === undefined) {
          const { result } = ranOf(answer.result);
          return { result, fate: fateOf(name, result, null) };
        }
        if (answer?.state === 'refused') {
          // from here it goes under a claim or not at all: a plain send names no engine session, and may meet another
          if (answer.reason === 'context' && tries < CONTEXT_WAITS_MS.length) {
            refused ??= context?.engineSessionId ?? null;
            await wait(CONTEXT_WAITS_MS[tries]!);
            continue;
          }
          if (answer.reason === 'context' || refused !== null) return notSent(RESTARTING_WORDS, 'restarting');
          break; // its ledger is closed, or an older daemon's knows no such claim: nothing ran
        }
        if (!claimed.ok && !mayHaveRunHere(claimed.error)) {
          if (claimed.error.code === 'unknown_command' && refused === null) break;
          return { result: claimed as CommandResult<CommandName>, fate: fateOfError(claimed.error, null) };
        }
        // it may have run: its ledger says, however long that takes
        const ran = answer?.ledger !== undefined ? 'unknown' /* it ran, and what came of it could not be written down */ : await answerOf(op, () => {});
        if (typeof ran !== 'string') return { result: ran.result, fate: fateOf(name, ran.result, null) };
        const why = ran === 'never' ? noAnswerWords('the session’s host') : unknownWords(null);
        return { result: { ok: false, error: ipcError('timeout', why, ran === 'never' ? undefined : { unknown: 'lost' }) }, fate: ran === 'never' ? { is: 'not-sent', why, code: 'not-sent' } : lost() };
      }
      if (!attempt.open()) return withdrawn();
      return plainly(name, fields, attempt, client);
    },
    follow({ key }, heard) {
      if (key === undefined) return () => {};
      let over = false;
      let asking = false;
      let again = false;
      const look = async (): Promise<void> => {
        if (asking) return void (again = true);
        asking = true;
        do {
          again = false;
          const answer = await deps.invoke('laneA.fate', { key }, { client: deps.main });
          if (over) return;
          if (!answer.ok) break; // the daemon is away, or predates the question: its next word asks again
          const delivery = answer.value as LaneADelivery | null;
          const fate: Fate = delivery === null ? lost() : fateOfDelivery(delivery, null);
          heard(fate, delivery === null);
          if (delivery === null || fate.is === 'landed' || fate.is === 'not-sent') return; // "nobody can say" may yet be answered by the terminal
        } while (again);
        asking = false;
      };
      const off = deps.onTerminals(() => void look());
      void look();
      return () => {
        over = true;
        off();
      };
    },
  };
}

/** The way to a session's address, as a window names it. */
export const wayTo = (local: MachineRef, remote: RemoteWayDeps, here: LocalWayDeps, ledgers: LedgerNames) => (to: string): Way =>
  isAddress(to) && machineOf(to) !== local ? remoteWay(remote, to) : localWay(here, ledgers, to);
