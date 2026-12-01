// An SSH session: one master per run, every command a channel through it (board ticket 934,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3, A10 to A16 and A33, Interfaces 4; the root spec
// docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// - The system client, never an SSH library (A10): the person's agent, keys, certificates, jump hosts and `Match` rules
//   work as in a terminal. The program, an optional `-F` (a test's), the spawner, the environment, the temporary root
//   and the helper's Node are injected; the module is Electron-free.
// - Opening: a private directory (0700) under the system temporary directory with short names, since a Unix socket
//   path is limited to about 104 bytes and ssh appends 17 characters to the control path while it connects; the askpass
//   helper and its socket in it (askpass.ts); ssh's evaluation of the master's own command (resolve.ts); then the
//   master, with the floor, SSH_ASKPASS and SSH_ASKPASS_REQUIRE=force and no terminal. ssh makes the control socket
//   only once it has signed in, so the socket's appearance is the master answering.
// - Questions: each helper's question is read for its kind and origin (prompts.ts) and handed to `ask` one at a time;
//   one that arrives while another is open waits its turn. A notice holds its turn until its helper goes, and is then
//   withdrawn. A password, passphrase or challenge whose text was already asked on this connection is asked `again`:
//   ssh repeats its question after a wrong answer and says nothing else. An answer goes to its helper and is not kept.
// - A stop (the signal) at any moment of the opening ends every process, closes the helper's socket, withdraws an open
//   question and removes the directory before the opening rejects `cancelled` (A33).
// - Channels fail closed (args.ts). A channel that exits 255 may be the remote command's own 255 or the master gone:
//   the master is asked (`-O check`), and a master gone is `connection-lost`, also told to `onLost`.
// - Closing asks the master to exit (`-O exit`), then ends it, then removes the directory. The master's 255 after a
//   requested exit is not a loss.
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Writable } from 'node:stream';
import { channelArgs, controlArgs, masterArgs, renderRemoteCommand } from './args';
import { startAskpassServer, writeAskpass, type AskpassQuestion } from './askpass';
import { classifySshFailure } from './failures';
import { closed, collect, endProcess, exited, failure, gather, isSshFailure } from './process';
import { classifyPrompt } from './prompts';
import { evaluate, type Evaluation } from './resolve';
import type { SshAsk, SshDeps, SshFailure, SshPrompt, SshSession, SshTarget } from './types';

/** The product's client (A10): a fixed path, not the first `ssh` on a PATH. */
export const SSH_PROGRAM = '/usr/bin/ssh';

const SOCKET_POLL_MS = 25;
const EXIT_WAIT_MS = 3_000;

/** A command that outlived its `timeoutMs`; it was ended, and the session stands. */
export class SshTimeout extends Error {
  constructor(readonly timeoutMs: number) {
    super(`the command did not finish within ${timeoutMs} ms`);
    this.name = 'SshTimeout';
  }
}

/** The app's environment, with SSH_AUTH_SOCK from the login shell's when the app has none (a Dock launch). */
export function sshEnvironment(appEnv: NodeJS.ProcessEnv, loginEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (appEnv.SSH_AUTH_SOCK || !loginEnv.SSH_AUTH_SOCK) return { ...appEnv };
  return { ...appEnv, SSH_AUTH_SOCK: loginEnv.SSH_AUTH_SOCK };
}

const REPEATABLE = new Set<SshPrompt['kind']>(['password', 'passphrase', 'challenge']);

export async function openSshSession(target: SshTarget, deps: SshDeps, ask: SshAsk, signal: AbortSignal): Promise<SshSession> {
  if (signal.aborted) throw failure('cancelled', '');
  const { spawn } = deps;
  const dir = await mkdtemp(join(deps.tmpDir ?? tmpdir(), 'maws-ssh-'));
  const socket = join(dir, 'm');
  const groups = new Set<ChildProcess>(); // detached children, each its own process group
  const channels = new Set<ChildProcess>();
  const questions = new Set<AbortController>(); // the questions open now
  let evaluation: Evaluation | null = null;
  let cancelled: SshPrompt['kind'] | null = null;
  const asked = new Set<string>();
  let turn = Promise.resolve();
  let server: { close(): Promise<void> } | null = null;
  let master: ChildProcess | null = null;
  let masterErr: { text(): string } = { text: () => '' };
  let closing = false;
  let lost: SshFailure | null = null;
  const lostListeners: Array<(failure: SshFailure) => void> = [];

  const masterEnv: NodeJS.ProcessEnv = { ...deps.env, SSH_ASKPASS: join(dir, 'askpass'), SSH_ASKPASS_REQUIRE: 'force' };

  async function relay(question: AskpassQuestion, reply: (answer: string | null) => void, gone: AbortSignal): Promise<void> {
    if (gone.aborted || evaluation === null) return reply(null);
    const again = asked.has(question.text);
    const prompt = classifyPrompt({ ...question, again }, { destination: { names: evaluation.names, port: evaluation.resolved.port }, keepsHostKeys: evaluation.resolved.keepsHostKeys });
    if (REPEATABLE.has(prompt.kind)) asked.add(question.text);
    const withdrawn = new AbortController();
    const withdraw = () => withdrawn.abort();
    gone.addEventListener('abort', withdraw, { once: true });
    questions.add(withdrawn);
    const isWithdrawn = new Promise<undefined>((resolve) => withdrawn.signal.addEventListener('abort', () => resolve(undefined), { once: true }));
    try {
      if (prompt.kind === 'notice') {
        void ask(prompt, withdrawn.signal).catch(() => undefined);
        await isWithdrawn;
        return;
      }
      let answer: string | null | undefined;
      try {
        answer = await Promise.race([ask(prompt, withdrawn.signal), isWithdrawn]);
      } catch {
        answer = null; // a relay that throws refuses
      }
      if (answer === undefined) return; // withdrawn: the helper or the opening went away first
      if (answer === null) cancelled = prompt.kind;
      reply(answer);
    } finally {
      gone.removeEventListener('abort', withdraw);
      questions.delete(withdrawn);
    }
  }

  function start(args: string[], env: NodeJS.ProcessEnv, stdio: Array<'ignore' | 'pipe'>, group: boolean): ChildProcess {
    const child = spawn(deps.program, args, { env, stdio: stdio as ['ignore' | 'pipe', 'ignore' | 'pipe', 'ignore' | 'pipe'], detached: group });
    child.on('error', () => undefined); // reported through collect() or the exit it leads to
    if (group) groups.add(child);
    return child;
  }

  async function dispose(): Promise<void> {
    for (const question of questions) question.abort();
    await Promise.all([...channels].map((child) => endProcess(child, false)));
    await Promise.all([...groups].map((child) => endProcess(child, true)));
    await server?.close();
    await rm(dir, { recursive: true, force: true });
  }

  function markLost(failureSeen: SshFailure): void {
    if (lost !== null || closing) return;
    lost = failureSeen;
    for (const listener of lostListeners) listener(failureSeen);
  }

  async function masterAlive(): Promise<boolean> {
    if (master === null || exited(master)) return false;
    const check = start(controlArgs(target, socket, 'check'), deps.env, ['ignore', 'ignore', 'ignore'], false);
    const { code } = await collect(check);
    return code === 0 && !exited(master);
  }

  // The opening, raced against the stop.
  let stopOpening: (reason: SshFailure) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => (stopOpening = reject));
  stopped.catch(() => undefined);
  const onAbort = () => stopOpening(failure('cancelled', ''));
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    await Promise.race([
      (async () => {
        server = await startAskpassServer(join(dir, 'q'), (question, reply, gone) => {
          turn = turn.then(() => relay(question, reply, gone)).catch(() => reply(null));
        });
        await writeAskpass(dir, deps.node ?? process.execPath);
      })(),
      stopped,
    ]);
    evaluation = await Promise.race([evaluate(target, deps, socket, masterEnv, signal), stopped]);
    const opened = evaluation;
    master = start(masterArgs(target, { socket, configFile: deps.configFile ?? null }, opened.resolved.floor), masterEnv, ['ignore', 'ignore', 'pipe'], true);
    masterErr = gather(master.stderr);
    const child = master;
    await Promise.race([
      new Promise<void>((resolve, reject) => {
        const poll = setInterval(() => {
          if (existsSync(socket)) {
            clearInterval(poll);
            resolve();
          }
        }, SOCKET_POLL_MS);
        void closed(child).then(() => {
          clearInterval(poll);
          reject(classifySshFailure(masterErr.text(), cancelled));
        });
      }),
      stopped,
    ]);
  } catch (error) {
    signal.removeEventListener('abort', onAbort);
    await dispose();
    throw signal.aborted ? failure('cancelled', '') : isSshFailure(error) ? error : failure('connection-lost', String(error));
  }
  signal.removeEventListener('abort', onAbort);

  const opened = evaluation;
  const masterChild = master;
  void closed(masterChild).then(() => markLost(failure('connection-lost', classifySshFailure(masterErr.text(), null).technical)));

  let closingDone: Promise<void> | null = null;

  return {
    resolved: opened.resolved,

    async run(command, options = {}) {
      if (lost !== null) throw lost;
      if (closing) throw failure('connection-lost', 'the session is closed');
      const rendered = renderRemoteCommand(command);
      if (rendered.stdin !== null && options.stdin !== undefined) throw new Error('a script sent to sh on stdin carries no other stdin (A16)');
      const child = start(channelArgs(target, socket, rendered.command), deps.env, ['pipe', 'pipe', 'pipe'], false);
      channels.add(child);
      const result = collect(child);
      let feedFailure: { error: unknown } | null = null;
      feed(child.stdin!, rendered.stdin ?? options.stdin, options.onProgress).catch((error: unknown) => {
        feedFailure = { error };
        void endProcess(child, false);
      });
      let timedOut = false;
      const timer = options.timeoutMs === undefined ? null : setTimeout(() => ((timedOut = true), void endProcess(child, false)), options.timeoutMs);
      const { code, stdout, stderr, error } = await result;
      if (timer !== null) clearTimeout(timer);
      channels.delete(child);
      if (timedOut) throw new SshTimeout(options.timeoutMs!);
      if (feedFailure !== null) throw (feedFailure as { error: unknown }).error;
      if (error !== null) throw failure('connection-lost', error.message);
      if (code === null || code === 255) {
        if (code === 255 && !closing && (await masterAlive())) return { code, stdout, stderr };
        const gone = failure('connection-lost', classifySshFailure(stderr, null).technical);
        markLost(gone);
        throw lost ?? gone;
      }
      return { code, stdout, stderr };
    },

    onLost(listener) {
      lostListeners.push(listener);
      if (lost !== null) {
        const seen = lost;
        queueMicrotask(() => listener(seen));
      }
    },

    close() {
      closingDone ??= (async () => {
        closing = true;
        if (!exited(masterChild)) {
          const request = start(controlArgs(target, socket, 'exit'), deps.env, ['ignore', 'ignore', 'ignore'], false);
          await Promise.race([closed(request).then(() => closed(masterChild)), new Promise((resolve) => setTimeout(resolve, EXIT_WAIT_MS))]);
          await endProcess(request, false);
        }
        await dispose();
      })();
      return closingDone;
    },
  };
}

// Writes a channel's stdin and ends it. A child that went away first ends the feeding (an iterator is returned); a
// source that fails rejects, with stdin cut rather than ended, so the command is not handed a whole-looking input.
async function feed(stdin: Writable, input: Uint8Array | string | AsyncIterable<Uint8Array> | undefined, onProgress?: (bytes: number) => void): Promise<void> {
  stdin.on('error', () => undefined); // EPIPE: the command ended without reading it all
  let sent = 0;
  const source: AsyncIterable<Uint8Array> | Iterable<Uint8Array> =
    input === undefined ? [] : typeof input === 'string' ? [Buffer.from(input)] : input instanceof Uint8Array ? [input] : input;
  try {
    for await (const chunk of source) {
      if (stdin.destroyed) break;
      if (!stdin.write(chunk)) {
        await new Promise<void>((resolve) => {
          stdin.once('drain', resolve);
          stdin.once('close', resolve);
        });
      }
      if (stdin.destroyed) break;
      sent += chunk.byteLength;
      onProgress?.(sent);
    }
  } catch (error) {
    stdin.destroy();
    throw error;
  }
  if (!stdin.destroyed) stdin.end();
}
