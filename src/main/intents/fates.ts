// RW6: what became of a message, read out of its command's own result. One reading for each command a message goes as,
// for a send answered now and for one its machine is asked about after a quit.
import { HOST_GONE, type IpcError } from '@shared/ipc/errors';
import type { CommandResult, CommandName } from '@shared/ipc/schema';
import type { IntentSend } from '@shared/ipc/schema/intent';
import type { WaitedWhy } from '@shared/sessions/waited';
import type { ControlResult, DeliveryKey, LaneADelivery, LaneASendOutput } from '@shared/ipc/schema/lane-a';
import { UNKNOWN_MEDIA, noAnswerWords, notSentWords, unknownWords, UNRECORDED_WORDS } from '@shared/intent/words';

export type Fate =
  /** The session has it. Its row, where the session named one. */
  | { is: 'landed'; messageUuid: string | null; queueId: string | null }
  /** The terminal confirmed the files. A separate caption, if any, needs its own hand-over. */
  | { is: 'media'; interrupted: boolean }
  /** A terminal has it. `key`: this Mac's, whose delivery is followed. */
  | { is: 'taken'; key?: DeliveryKey; hold?: LaneADelivery['hold'] }
  | { is: 'not-sent'; why: string; code: string | null }
  /** Nobody can say now. `key`: a terminal's of this Mac, whose stream may yet name its end. */
  | { is: 'unknown'; why: string; key?: DeliveryKey }
  /** One that waited: nothing of it went, and why (`back`: its machine can't take one that goes by itself). */
  | { is: 'waited'; why: WaitedWhy | 'back' }
  /** Its link closed for good before the machine said: the next link to the machine is asked. */
  | { is: 'later' };

type Issues = { unknown?: unknown; refusal?: unknown; uploads?: unknown };
const issuesOf = (error: IpcError): Issues => (typeof error.issues === 'object' && error.issues !== null ? (error.issues as Issues) : {});
/** The codes under which a link's end leaves an act: no word of its machine's. */
const LINK_CLOSED = 'closed';

/** An error's: whether it may have run (`unknown`), else nothing did. `machine`: another machine's name, null for this Mac. */
export function fateOfError(error: IpcError, machine: string | null): Fate {
  const { unknown, refusal, uploads } = issuesOf(error);
  if (unknown === LINK_CLOSED) return { is: 'later' };
  if (unknown !== undefined || (machine === null && error.code === 'timeout')) return { is: 'unknown', why: unknownWords(machine) };
  const code = uploads === 'refused' ? 'uploads-refused' : typeof refusal === 'string' ? refusal : null;
  if (machine !== null && (code === 'offline' || code === 'closed')) return { is: 'not-sent', why: noAnswerWords(machine), code };
  return { is: 'not-sent', why: code === 'unrecorded' ? UNRECORDED_WORDS : notSentWords(error.message), code };
}
/** Whether a host of this Mac may have run a command it gave no answer to. */
export const mayHaveRunHere = (error: IpcError): boolean => error.code === 'timeout' || issuesOf(error).unknown === HOST_GONE;

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function fateOfDelivery(output: Pick<LaneADelivery, 'state' | 'uuid' | 'reason' | 'code' | 'hold'> & { key: DeliveryKey | null }, machine: string | null): Fate {
  const key = output.key === null ? {} : { key: output.key };
  switch (output.state) {
    case 'entered':
      return { is: 'landed', messageUuid: output.uuid ?? null, queueId: null };
    case 'queued':
    case 'submitted':
      return { is: 'taken', ...key, ...(output.hold !== undefined && { hold: output.hold }) };
    case 'refused':
      return machine !== null && output.code === 'offline' ? { is: 'not-sent', why: noAnswerWords(machine), code: 'offline' } : { is: 'not-sent', why: notSentWords(output.reason ?? 'the terminal refused it'), code: output.code ?? null };
    case 'unconfirmed':
      if (output.code === 'handed-over') return { is: 'taken', ...key };
      return output.code === LINK_CLOSED ? { is: 'later' } : { is: 'unknown', why: unknownWords(machine), ...key };
  }
}
export { fateOfDelivery };

/** A message's fate from its command's result. */
export function fateOf(name: IntentSend, result: CommandResult<CommandName>, machine: string | null): Fate {
  if (!result.ok) return fateOfError(result.error, machine);
  if (name === 'laneA.send') return fateOfDelivery(result.value as LaneASendOutput, machine);
  if (name === 'laneA.command' || name === 'laneA.media') {
    const control = result.value as ControlResult;
    if (name === 'laneA.media') {
      if (control.state === 'done') return { is: 'media', interrupted: (control.result as { interrupted?: unknown } | null)?.interrupted === true };
      if (control.state === 'unknown') return { is: 'unknown', why: UNKNOWN_MEDIA };
    }
    if (control.state === 'done') return { is: 'landed', messageUuid: null, queueId: null };
    if (control.state === 'refused') return machine !== null && control.code === 'offline' ? { is: 'not-sent', why: noAnswerWords(machine), code: 'offline' } : { is: 'not-sent', why: notSentWords(control.message), code: control.code };
    return { is: 'unknown', why: unknownWords(machine) };
  }
  const value = (result.value ?? {}) as { messageUuid?: unknown; queueId?: unknown; disposition?: unknown };
  return value.disposition === 'queued' ? { is: 'landed', messageUuid: null, queueId: text(value.queueId) } : { is: 'landed', messageUuid: text(value.messageUuid), queueId: null };
}
