// X10. "Unavailable" is a decision of the machine. No answer is different: a reader can try the same offset again.
import type { MawsBridge } from '@shared/ipc/schema';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import { RESULT_BYTES, type ResultAnswer, type ResultRead, type ResultRef } from '@shared/ipc/schema/history';
import { doingOf } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import { useMachines } from '../../stores/machines';

/** Why no answer came, from the machine's state alone: main's own suites run this file, which have no window to ask. */
const silent = (machine: MachineRef, name: string): string => {
  const entry = useMachines.getState().machines.get(machine);
  return `${(entry === undefined ? null : doingOf(entry, Date.now()))?.words ?? `${name} doesn’t answer`}.`;
};

export class ResultError extends Error {
  constructor(message: string, readonly retry = false) {
    super(message);
  }
}

export async function readResult(client: Pick<MawsBridge, 'invoke'>, machine: MachineRef, ask: ResultRead, current: () => boolean = () => true): Promise<Extract<ResultAnswer, { is: 'part' }>> {
  const name = useMachines.getState().machines.get(machine)?.name ?? 'the other machine';
  for (let tries = 0; tries < 60; tries++) {
    if (!current()) throw new ResultError('This result isn’t available.');
    const answer = await client.invoke('history.result', ask, { machine });
    if (!answer.ok) {
      const refusal = (answer.error.issues as { refusal?: string } | null)?.refusal;
      if (refusal === 'not-offered' || answer.error.code === 'unknown_command') throw new ResultError(`Update MAWS on ${name} to read this result.`);
      if (answer.error.code === 'host_unavailable' || answer.error.code === 'timeout') throw new ResultError(silent(machine, name), true);
      throw new ResultError('This result isn’t available.');
    }
    const page = answer.value;
    switch (page.is) {
      case 'reading':
        await new Promise<void>(resolve => setTimeout(resolve, 250));
        break;
      case 'part':
        if (ask.version !== undefined && page.version !== ask.version) throw new ResultError('This result changed. Open it again.');
        if ((!ask.tail && page.offset !== ask.offset) || page.offset + page.length > page.bytes || page.truncated !== (page.offset + page.length < page.bytes) || (page.truncated && !page.length)) throw new ResultError('This result isn’t available.');
        return page;
      case 'gone': throw new ResultError('This result is no longer here.');
      case 'stale':
        // Local asks go straight to the host. The remote endpoint renews under its original binding.
        if (ask.branch && (ask.version || ask.item.is !== 'event' || ask.item.digest) && 'localMachine' in client && client.localMachine === machine) {
          ask = { ...ask, branch: undefined };
          break;
        }
        throw new ResultError('This result changed. Open it again.');
      case 'changed': throw new ResultError('This result changed. Open it again.');
      default: throw new ResultError('This result isn’t available.');
    }
  }
  throw new ResultError(`${name} is still reading this conversation.`, true);
}

// A single event is the engine's unit of replacement. Never install partial JSON or let an unrelated
// occurrence take the place of the reader's. Keep an interrupted prefix only while that reader lives.
export class EventReading {
  private readonly parts: string[] = [];
  private offset = 0;
  private version?: string;

  async read(client: Pick<MawsBridge, 'invoke'>, machine: MachineRef, ref: ResultRef, current: () => boolean): Promise<SessionEvent> {
    const unavailable = new ResultError('This result isn’t available.');
    for (;;) {
      const answer = await readResult(client, machine, { ...ref, offset: this.offset, version: this.version, length: RESULT_BYTES }, current);
      if (!current() || answer.bytes > 64 * 1024 ** 2 || new TextEncoder().encode(answer.content).length !== answer.length) throw unavailable;
      this.parts.push(answer.content);
      this.offset += answer.length;
      this.version = answer.version;
      if (!answer.truncated) break;
    }
    const event = SessionEventSchema.parse(JSON.parse(this.parts.join('')));
    if (event.sessionId !== ref.of.conversation || event.agentId !== (ref.agent ?? null)) throw unavailable;
    return event;
  }
}
