// `!` bash mode (charter §4.2; C3 execution document, Interfaces "Rewind, `!`, `#`", M4): `bash_command` runs the
// command in the engine and replays two `user` frames, `<bash-input>` and `<bash-stdout>…<bash-exit-code>`; the model
// sees none of it unless the host then writes a non-querying echo (`pass2/bash-context-alone` vs `bash-context-echoed`).
// The command is answered at the `bash_command` write; the echo follows the replayed output, carrying
// `<bash-input>${command}</bash-input>\n` plus the replayed stdout frame's content verbatim, with the engine's
// closed origin vocabulary on the wire (`human`); the normaliser marks its event `bash_echo` from the out row, and the
// empty `result` that follows is the echo receipt. No output within 30 s posts a warning notice and writes no echo.
// Ticket 733a (docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, Design 3): the output is a command's, so
// the echo carries each stream inside a pasted segment (`bashEcho`), its tag id the session's, read off the replayed
// output frame (`session_id`; four random digits where a frame carries none).
import { HostCommandError } from '@shared/host/runtime';
import { NotWritten } from './transport';
import { randomUUID } from 'node:crypto';
import { pastedTagId } from '@shared/composer/pasted-framing'; // ticket 733a
import { bashEcho } from '@shared/engine/host-prompts'; // UX wave U6e: the echo's one copy
import type { ContentBlock } from '@shared/graph/events';
import type { MessageUuid } from '@shared/graph/ids';
import type { StdinFrame } from '@shared/wire/frames';
import { bashPartOf } from './normalizer-support';
import type { EngineSession } from './session';

export const BASH_OUTPUT_TIMEOUT_MS = 30_000;

export interface BashModeDeps {
  cwd: () => string; // the session's working directory (system/init's canonical cwd once known)
  write: (frame: StdinFrame) => Promise<void>; // the process's OutboundWriter
  notice: (key: string, text: string) => void; // a `meta notice` row
  canWrite: () => boolean;
  log: (message: string) => void;
  outputTimeoutMs?: number;
}

interface Pending {
  uuid: MessageUuid;
  command: string;
  inputSeen: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

// C12: a command the engine is running, from its write until its output is replayed or the process exits. Apart from
// `Pending`, which is the echo's bookkeeping and gives up at the no-output warning: a warning is not completion.
interface Running {
  uuid: MessageUuid;
  command: string;
  inputSeen: boolean;
}

export class BashMode {
  private readonly pending: Pending[] = [];
  private readonly running: Running[] = []; // C12

  constructor(private readonly deps: BashModeDeps) {}

  // C12: a `!` command written whose output has not been replayed yet, the no-output warning notwithstanding (the
  // status's `busy`: the budget never releases a process with a command still running)
  get hasPending(): boolean {
    return this.running.length > 0;
  }

  // Writes `bash_command` and answers at the flush; the echo follows from `observe`.
  async run(command: string, expectedCwd?: string): Promise<{ commandUuid: MessageUuid }> {
    if (!this.deps.canWrite()) throw new Error('the session is not ready');
    const cwd = this.deps.cwd();
    if (expectedCwd !== undefined && expectedCwd !== cwd) throw new Error('The working folder changed. Check it before running the command.');
    const uuid = randomUUID() as MessageUuid;
    const entry: Pending = { uuid, command, inputSeen: false, timer: null };
    const live: Running = { uuid, command, inputSeen: false }; // C12
    this.pending.push(entry); // before the write: the replayed frames may be read while it is in flight
    this.running.push(live); // C12
    try {
      await this.deps.write({ type: 'bash_command', command, cwd, uuid });
    } catch (error) {
      this.drop(entry);
      this.finish(live);
      // A failed flush can follow a successful transport write (for example, the journal failed).
      if (expectedCwd !== undefined && !(error instanceof NotWritten)) throw new HostCommandError({ code: 'internal', message: 'It’s unclear whether the command ran', issues: { unknown: 'write' } });
      throw error;
    }
    if (this.pending.includes(entry) && entry.timer === null) {
      entry.timer = setTimeout(() => {
        if (!this.pending.includes(entry)) return;
        this.drop(entry);
        this.deps.notice(`bash:no_output:${uuid}`, `The ! command produced no output within ${Math.round((this.deps.outputTimeoutMs ?? BASH_OUTPUT_TIMEOUT_MS) / 1000)} s, so the model was not shown it.`);
      }, this.deps.outputTimeoutMs ?? BASH_OUTPUT_TIMEOUT_MS);
      (entry.timer as { unref?: () => void }).unref?.();
    }
    return { commandUuid: uuid };
  }

  // An inbound frame (already journaled): the engine's replayed `<bash-input>` and `<bash-stdout>` frames, in order.
  // C12: the output also ends the command's run, whether or not the echo still waits for it.
  observe(frame: unknown): void {
    const f = frame as { type?: unknown; parent_tool_use_id?: unknown; session_id?: unknown; message?: { content?: unknown } };
    if (f.type !== 'user' || (typeof f.parent_tool_use_id === 'string' && f.parent_tool_use_id.length > 0) || (this.pending.length === 0 && this.running.length === 0)) return;
    const content = f.message?.content;
    if (typeof content !== 'string' && !Array.isArray(content)) return;
    const part = bashPartOf(content as string | ContentBlock[]);
    if (part?.part === 'input') {
      const entry = this.pending.find((p) => !p.inputSeen && p.command === part.command) ?? this.pending.find((p) => !p.inputSeen);
      if (entry) entry.inputSeen = true;
      const live = this.running.find((r) => !r.inputSeen && r.command === part.command) ?? this.running.find((r) => !r.inputSeen); // C12
      if (live) live.inputSeen = true;
    } else if (part?.part === 'output') {
      const live = this.running.find((r) => r.inputSeen) ?? this.running[0]; // C12
      if (live) this.finish(live);
      const entry = this.pending.find((p) => p.inputSeen);
      if (entry) this.echo(entry, content as string, typeof f.session_id === 'string' ? f.session_id : null);
    }
  }

  // P5 O16 M3 (Interfaces §D; D24): one row of a launch's journal, folded by an adopter: a `bash_command` the old manager
  // wrote is running again until its output is read, and the output the journal holds ends it. Nothing is written: the
  // echo needs a ready session, which a fold never is, so the old manager's own echo row stands.
  restore(row: { direction: string; frame: unknown }): void {
    const f = (row.frame ?? {}) as { type?: unknown; command?: unknown; uuid?: unknown };
    if (row.direction === 'out' && f.type === 'bash_command' && typeof f.command === 'string' && typeof f.uuid === 'string') {
      this.pending.push({ uuid: f.uuid as MessageUuid, command: f.command, inputSeen: false, timer: null });
      this.running.push({ uuid: f.uuid as MessageUuid, command: f.command, inputSeen: false });
    } else if (row.direction === 'in') this.observe(f);
  }

  processExited(): void {
    for (const entry of [...this.pending]) this.drop(entry);
    this.running.length = 0; // C12: an exited process runs nothing
  }

  // C12
  private finish(live: Running): void {
    const index = this.running.indexOf(live);
    if (index >= 0) this.running.splice(index, 1);
  }

  private echo(entry: Pending, stdout: string, sessionId: string | null): void {
    this.drop(entry);
    if (!this.deps.canWrite()) return;
    const frame: StdinFrame = {
      type: 'user', uuid: randomUUID(), shouldQuery: false, parent_tool_use_id: null, origin: { kind: 'human' },
      message: { role: 'user', content: bashEcho(entry.command, stdout, pastedTagId(sessionId)) },
    };
    this.deps.write(frame).catch((error: unknown) => this.deps.log(`! echo for ${entry.uuid} not written: ${error instanceof Error ? error.message : String(error)}`));
  }

  private drop(entry: Pending): void {
    if (entry.timer) clearTimeout(entry.timer);
    const index = this.pending.indexOf(entry);
    if (index >= 0) this.pending.splice(index, 1);
  }
}

// `session.bash`: the X2 handler's entry point.
export function bashCommand(session: EngineSession, command: string): Promise<{ commandUuid: MessageUuid }> {
  return session.bash(command);
}
