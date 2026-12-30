// Remote lane A's outcomes in the port's types (P5 O9 M9, "Outcomes"): an act's `ActOutcome` (which never rejects) as a
// `ControlResult`, a send's fate, and a refusal's code in words. A `failed` reaches the device with its code alone (the
// endpoint keeps the whole outcome for the sender's `query`), so the words are made here from the code; the renderer may
// re-word by `code` (M3's `words.ts`). Also the link itself as a remote session's state shows it, with the reason, when
// there is one, that no control acts from this device ("Capabilities": a link down or refused disables every control).
import { failureWords, refusalWords as actRefusalWords } from '@shared/ipc/remote-unavailable';
import type { ControlResult, LaneADelivery, LaneALink } from '@shared/ipc/schema/lane-a';
import { isUndelivered, wakingWords } from '@shared/sessions/waking';
import type { RemoteView } from '@shared/ipc/schema/remote';
import { readOnlyWords, removedWords, silentWords } from '@shared/machine/condition';
import { cantOpenWords, endedWords, isStopped, keptWords } from '@shared/machine/view-words';
import type { ActOutcome, RemoteLink } from '../machines/remote/link';

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const refused = (code: string, message: string): ControlResult => ({ state: 'refused', code, message });

/** A refusal's code in words: the endpoint's, the link's or sminos's. */
export function refusalWords(code: string, machine: string, rpc?: string): string {
  if (rpc === 'send' && code === 'unsupported') return `${machine}’s sminos predates sends from MAWS: update sminos there`;
  switch (code) {
    case 'offline':
      return `${machine} didn’t answer within a minute; nothing ran`;
    case 'step-up-cancelled':
      return 'the confirmation was cancelled; nothing ran';
    case 'step-up':
      return 'it needed a confirmation that didn’t verify; nothing ran';
    case 'context':
      return 'the session restarted since it was shown; nothing ran';
    case 'gone':
      return `the session has ended or moved on ${machine}; nothing ran`;
    case 'unavailable':
      return `${machine} can’t reach this session’s bridge now; nothing ran`;
    case 'grade':
    case 'class':
      return 'you can’t do that on this session';
    case 'read-only':
      return `${readOnlyWords(machine)}, so it runs nothing sent from here`;
    case 'not-pending':
      return 'the request is no longer pending';
    case 'digest-mismatch':
      return 'the request changed since it was shown; nothing was decided';
    case 'moving':
      return 'the session is on its way to another machine, or there already; nothing was given to it here';
    case 'moved':
      return 'the session has moved; nothing was given to it here';
    case 'refused-delivery':
      return 'the session refused the message';
    case 'duplicate':
      return 'the terminal took it for an older message';
    case 'not-sent':
      return 'not sent: nothing ran, so it can be sent again';
    case 'busy':
      return `${machine} is busy; try again`;
    case 'unsupported':
      return 'this session can’t do that';
    default:
      return `refused by ${machine} (${code})`;
  }
}

/**
 * A control's refusal in words: an interrupt's as UC-7.5 says a Stop's on either lane (the UX wave, U9, Interfaces §3:
 * "Not stopped: <reason>"), every other control's as above.
 */
const controlWords = (code: string, machine: string, rpc?: string): string => (rpc === 'interrupt' ? (code === 'gone' || code === 'unavailable' ? failureWords('session.interrupt', refusalWords(code, machine)) : actRefusalWords('session.interrupt', machine, code)) : refusalWords(code, machine, rpc));

/** An act's outcome as the port's `ControlResult`. */
export function controlOf(outcome: ActOutcome, machine: string, rpc?: string): ControlResult {
  switch (outcome.state) {
    case 'done':
      return { state: 'done', result: outcome.result ?? null };
    case 'failed': {
      const code = record(outcome.error)?.code;
      return typeof code === 'string' ? refused(code, controlWords(code, machine, rpc)) : refused('failed', controlWords('failed', machine, rpc));
    }
    case 'refused':
      return refused(outcome.reason, controlWords(outcome.reason, machine, rpc));
    case 'not-sent':
      return refused('not-sent', controlWords('not-sent', machine, rpc));
    case 'unknown':
      return { state: 'unknown', why: outcome.reason === 'expired' ? 'expired' : 'gone' };
  }
}

/**
 * A send's fate from its act's outcome (Interfaces §E): entered, refused, or unconfirmed when nothing says it entered: with
 * RW6's `handed-over`, the terminal has it (sminos waited for the row past its bound); with none, nobody can say.
 */
export function sendFate(outcome: ActOutcome, machine: string): Pick<LaneADelivery, 'state' | 'uuid' | 'reason'> & { code?: string } {
  if (outcome.state === 'done') {
    if (isUndelivered(outcome.result)) {
      const { why, said } = outcome.result;
      return { state: 'refused', code: why, reason: wakingWords(why, machine, said) };
    }
    const result = record(outcome.result);
    if (result?.entered === true) return { state: 'entered', ...(typeof result.uuid === 'string' && { uuid: result.uuid }) };
    return { state: 'unconfirmed', code: 'handed-over' };
  }
  // `closed`: this app's link ended, no word of the machine's: the next link asks (src/main/intents/)
  if (outcome.state === 'unknown') return { state: 'unconfirmed', ...(outcome.reason === 'closed' && { code: 'closed' }), reason: `${machine} can’t say whether this arrived` };
  if (outcome.state === 'not-sent') return { state: 'refused', reason: `${machine} never got it`, code: 'not-sent' };
  const control = controlOf(outcome, machine, 'send') as Extract<ControlResult, { state: 'refused' }>;
  return { state: 'refused', reason: control.message, code: control.code };
}

/** The link as a remote session's state carries it: its state, who this device is there, and why no control acts, if so. */
export function linkView(link: Pick<RemoteLink, 'name' | 'state' | 'refusal' | 'carrier' | 'caps'>, view: RemoteView | null = null): LaneALink {
  const state = link.state();
  const refusal = link.refusal();
  const caps = link.caps();
  let reason: string | null = null;
  if (refusal === 'removed') reason = removedWords(link.name);
  else if (refusal !== null) reason = `${link.name} refused this device (${refusal})`;
  else if (state === 'down') reason = silentWords(link.name);
  else if (state === 'connecting') reason = `connecting to ${link.name}`;
  else if (caps === null) reason = `waiting for ${link.name} to say what this device may do`;
  else if (caps.clientClass === 'web-cards') reason = 'this device answers cards only';
  else if (view?.reason === 'access') reason = cantOpenWords(link.name);
  else if (view !== null && (isStopped(view) || view.reason === 'not-running')) reason = endedWords(view, link.name);
  else if (view !== null) reason = keptWords(view, link.name, true, false); // RW5
  return { state, refusal, carrier: link.carrier(), member: caps?.member ?? null, clientClass: caps?.clientClass ?? null, rights: [...(caps?.machine.grades ?? [])], reason };
}
