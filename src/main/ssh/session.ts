// An SSH session: one master per run, every command a channel through it (board ticket 934,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3, A10 to A16 and A33, Interfaces 4; the root spec
// docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// - The system client, never an SSH library (A10): the person's agent, keys, certificates, jump hosts and `Match` rules
//   work as in a terminal. The program, an optional `-F` (a test's), the spawner, the environment, the temporary root
//   and the helper's Node are injected; the module is Electron-free.
// - Opening: a private directory (0700) under the system temporary directory with short names, since a Unix socket
//   path is limited to about 104 bytes and ssh appends 17 characters to the control path while it connects; the askpass
//   helper and its socket in it (askpass.ts); ssh's version (`-V`, once, for the options it knows); ssh's evaluation of the master's own command (resolve.ts); then the
//   master, with the floor, SSH_ASKPASS and SSH_ASKPASS_REQUIRE=force and no terminal. ssh makes the control socket
//   only once it has signed in, so the socket's appearance is the master answering.
// - The opening owns every step it starts, and a stop (A33) lands between them: each step is awaited to its end, the
//   stop is looked for after each, and the evaluation and the master are ended and joined before the opening rejects.
//   Nothing is left: no process, no socket, no directory.
// - Questions: each helper's question is read for its kind and origin (prompts.ts) and handed to `ask` one at a time;
//   one that arrives while another is open waits its turn. A notice holds its turn until its helper goes, and is then
//   withdrawn. A password, passphrase or challenge whose text was already asked on this connection is asked `again`:
//   ssh repeats its question after a wrong answer and says nothing else. An answer goes to its helper and is not kept.
// - A cancel is the person's no to this connection, not to one way of signing in: the first question answered with
//   nothing (or a first contact answered `no`) ends the opening, `host-key-refused` for a first contact and `cancelled`
//   otherwise, though ssh would go on to another key or method. Questions still queued are not asked.
// - Once a password, passphrase or challenge has been answered, nothing ssh printed is kept as text beyond the words a
//   failure row matched (failures.ts): a server's banner can carry the answer back (A15).
// - Channels fail closed (args.ts). A channel that exits 255 may be the remote command's own 255 or the master gone:
//   the master is asked (`-O check`), and a master gone is `connection-lost`, also told to `onLost`.
// - Closing asks the master to exit (`-O exit`), then ends it, then removes the directory. The master's 255 after a
//   requested exit is not a loss.
import type { ChildProcess } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { channelArgs, controlArgs, masterArgs, renderRemoteCommand } from './args';
import { startAskpassServer, writeAskpass, type AskpassQuestion } from './askpass';
import { classifySshFailure } from './failures';
import { closed, collect, endProcess, exited, failure, feed, gather, hold, holdGroup, isSshFailure, killHeldNow, OUTPUT_LIMIT } from './process';
import { classifyPrompt } from './prompts';
import { evaluate, takesForkOption, type Evaluation } from './resolve';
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

const SECRET_KINDS = new Set<SshPrompt['kind']>(['password', 'passphrase', 'challenge']);

// Every session's private directory (its askpass helper and socket) until its dispose removed it.
const liveDirs = new Set<string>();

/**
 * At the app's exit, at once and synchronously: every ssh process of every session still open or opening (each master's,
 * evaluation's and `-V`'s process group, each channel and control request) gets SIGKILL, and every private directory is
 * removed. A quit's last step (lifecycle/shutdown.ts `last`), so no bound on a slow close can leave either behind (A33).
 */
export function endSshNow(): void {
  killHeldNow();
  for (const dir of liveDirs) rmSync(dir, { recursive: true, force: true });
  liveDirs.clear();
}

export async function openSshSession(target: SshTarget, deps: SshDeps, ask: SshAsk, signal: AbortSignal): Promise<SshSession> {
  const { spawn } = deps;
  const groups = new Set<ChildProcess>(); // detached children, each its own process group
  const channels = new Set<ChildProcess>();
  const questions = new Set<AbortController>(); // the questions open now
  const asked = new Set<string>();
  let dir: string | null = null;
  let evaluation: Evaluation | null = null;
  let answered = false; // a password, passphrase or challenge was answered on this connection
  let turn = Promise.resolve();
  let server: { close(): Promise<void> } | null = null;
  let master: ChildProcess | undefined; // set once the master is started
  let masterErr: { text(): string } = { text: () => '' };
  let closing = false;
  let lost: SshFailure | null = null;
  const lostListeners: Array<(failure: SshFailure) => void> = [];

  // Every stop of the opening, the caller's or a cancelled question's; the first one rules.
  const stopper = new AbortController();
  let stopReason: SshFailure | null = null;
  const stop = (reason: SshFailure) => {
    if (stopReason !== null) return;
    stopReason = reason;
    stopper.abort();
  };
  const onAbort = () => stop(failure('cancelled', ''));
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  const checkpoint = () => {
    if (stopReason !== null) throw stopReason;
  };
  const masterFailure = (stderr: string, child: ChildProcess) => classifySshFailure(stderr, null, answered ? { code: child.exitCode } : null);

  async function relay(question: AskpassQuestion, reply: (answer: string | null) => void, gone: AbortSignal): Promise<void> {
    if (gone.aborted || evaluation === null || stopReason !== null) return reply(null);
    const again = asked.has(question.text);
    const prompt = classifyPrompt({ ...question, again }, { destination: { names: evaluation.names, port: evaluation.resolved.port }, keepsHostKeys: evaluation.resolved.keepsHostKeys });
    if (SECRET_KINDS.has(prompt.kind)) asked.add(question.text);
    const withdrawn = new AbortController();
    const withdraw = () => withdrawn.abort();
    gone.addEventListener('abort', withdraw, { once: true });
    questions.add(withdrawn);
    const isWithdrawn = new Promise<undefined>((resolve) => withdrawn.signal.addEventListener('abort', () => resolve(undefined), { once: true }));
    try {
      if (prompt.kind === 'notice') {
        // a notice is never answered; its Cancel (null) ends the opening, so a security key touched afterwards signs
        // in nothing. It stays until its helper goes (ssh ends it once the key was touched).
        void ask(prompt, withdrawn.signal).then(
          (answer) => answer === null && !withdrawn.signal.aborted && stop(failure('cancelled', '')),
          () => undefined,
        );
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
      if (answer === null || (prompt.kind === 'host-key' && answer.trim().toLowerCase() === 'no')) {
        stop(failure(prompt.kind === 'host-key' ? 'host-key-refused' : 'cancelled', ''));
        return reply(null);
      }
      if (SECRET_KINDS.has(prompt.kind)) answered = true;
      reply(answer);
    } finally {
      gone.removeEventListener('abort', withdraw);
      questions.delete(withdrawn);
    }
  }

  function start(args: string[], env: NodeJS.ProcessEnv, stdio: Array<'ignore' | 'pipe'>, group: boolean): ChildProcess {
    const child = spawn(deps.program, args, { env, stdio: stdio as ['ignore' | 'pipe', 'ignore' | 'pipe', 'ignore' | 'pipe'], detached: group });
    child.on('error', () => undefined); // reported through collect() or the exit it leads to
    if (group) {
      groups.add(child);
      holdGroup(child); // what ssh started in its group (a ProxyCommand) goes with it, however it ends
    } else hold(child);
    return child;
  }

  async function dispose(): Promise<void> {
    for (const question of questions) question.abort();
    await Promise.all([...channels].map((child) => endProcess(child, false)));
    await Promise.all([...groups].map((child) => endProcess(child, true)));
    await server?.close();
    if (dir !== null) {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
      liveDirs.delete(dir);
    }
  }

  function markLost(failureSeen: SshFailure): void {
    if (lost !== null || closing) return;
    lost = failureSeen;
    for (const listener of lostListeners) listener(failureSeen);
  }

  try {
    checkpoint();
    try {
      dir = await mkdtemp(join(deps.tmpDir ?? tmpdir(), 'maws-ssh-'));
      liveDirs.add(dir);
    } catch (error) {
      throw failure('connection-lost', `the run's private directory could not be made: ${(error as Error).message}`);
    }
    checkpoint();
    const runDir = dir;
    const masterEnv: NodeJS.ProcessEnv = { ...deps.env, SSH_ASKPASS: join(runDir, 'askpass'), SSH_ASKPASS_REQUIRE: 'force' };
    server = await startAskpassServer(join(runDir, 'q'), (question, reply, gone) => {
      turn = turn.then(() => relay(question, reply, gone)).catch(() => reply(null));
    });
    checkpoint();
    await writeAskpass(runDir, deps.node ?? process.execPath);
    checkpoint();
    const socket = join(runDir, 'm');
    const forkAfterAuthentication = await takesForkOption(deps, masterEnv, stopper.signal);
    checkpoint();
    const place = { socket, configFile: deps.configFile ?? null, forkAfterAuthentication }; // one place for both lists
    evaluation = await evaluate(target, deps, place, masterEnv, stopper.signal);
    checkpoint();
    const child = start(masterArgs(target, place, evaluation.check), masterEnv, ['ignore', 'ignore', 'pipe'], true);
    master = child;
    masterErr = gather(child.stderr, 'tail');
    await new Promise<void>((resolve, reject) => {
      const poll = setInterval(() => {
        if (existsSync(socket)) finish(resolve);
      }, SOCKET_POLL_MS);
      const onStop = () => finish(() => reject(stopReason));
      const finish = (then: () => void) => {
        clearInterval(poll);
        stopper.signal.removeEventListener('abort', onStop);
        then();
      };
      stopper.signal.addEventListener('abort', onStop, { once: true });
      void closed(child).then(() => finish(() => reject(masterFailure(masterErr.text(), child))));
    });
    checkpoint();
  } catch (error) {
    signal.removeEventListener('abort', onAbort);
    await dispose();
    throw stopReason ?? (isSshFailure(error) ? error : failure('connection-lost', String(error)));
  }
  signal.removeEventListener('abort', onAbort);

  const opened = evaluation;
  const masterChild = master!;
  const socket = join(dir, 'm');
  void closed(masterChild).then(() => markLost(failure('connection-lost', masterFailure(masterErr.text(), masterChild).technical)));

  async function masterAlive(): Promise<boolean> {
    if (exited(masterChild)) return false;
    const check = start(controlArgs(target, socket, 'check'), deps.env, ['ignore', 'ignore', 'ignore'], false);
    const { code } = await collect(check);
    return code === 0 && !exited(masterChild);
  }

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
      const fed: { failure: { error: unknown } | null } = { failure: null };
      feed(child.stdin!, rendered.stdin ?? options.stdin, options.onProgress).catch((error: unknown) => {
        fed.failure = { error };
        void endProcess(child, false);
      });
      let timedOut = false;
      const timer = options.timeoutMs === undefined ? null : setTimeout(() => ((timedOut = true), void endProcess(child, false)), options.timeoutMs);
      const { code, stdout, stdoutClipped, stderr, error } = await result;
      if (timer !== null) clearTimeout(timer);
      channels.delete(child);
      if (timedOut) throw new SshTimeout(options.timeoutMs!);
      if (fed.failure !== null) throw fed.failure.error;
      if (error !== null) throw failure('connection-lost', error.message);
      if (code === null || (code === 255 && (closing || !(await masterAlive())))) {
        const gone = failure('connection-lost', classifySshFailure(stderr, null).technical);
        markLost(gone);
        throw lost ?? gone;
      }
      if (stdoutClipped) throw new Error(`the command printed more than ${OUTPUT_LIMIT} bytes`);
      return { code, stdout, stderr }; // a 255 here is the command's own: the master lives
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
