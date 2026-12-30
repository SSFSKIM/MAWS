// Sessions for M4's tests (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4; the root
// spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). Test-only: nothing in the
// product imports it.
//
// - `scriptedSession`: answers each command from a function of its rendered text, and records every command and stdin.
// - `localSession`: runs each command on this machine with /bin/sh, rendered exactly as ssh would send it, so a test
//   drives the real probe script, the real upload's tar and a stand-in pack's program in a scratch home.
import { spawn } from 'node:child_process';
import { renderRemoteCommand } from '../ssh/args';
import type { RemoteCommand, SshSession } from '../ssh';

export type Ran = { command: string; stdin: string | null; bytes: number; timeoutMs?: number };
type Answer = { code: number; stdout?: string; stderr?: string } | Error | { failure: unknown };

const RESOLVED: SshSession['resolved'] = { hostname: 'build-box', user: 'dev', port: 22, proxyJump: null, floor: 'ask', keepsHostKeys: true };

async function drain(input: Uint8Array | string | AsyncIterable<Uint8Array> | undefined, onProgress?: (bytes: number) => void, onChunk?: (chunk: Buffer) => void): Promise<Buffer> {
  if (input === undefined) return Buffer.alloc(0);
  if (typeof input === 'string' || input instanceof Uint8Array) {
    const whole = Buffer.from(input as Uint8Array);
    onChunk?.(whole);
    return whole;
  }
  const chunks: Buffer[] = [];
  let sent = 0;
  for await (const chunk of input) {
    chunks.push(Buffer.from(chunk));
    onChunk?.(Buffer.from(chunk));
    sent += chunk.byteLength;
    onProgress?.(sent);
  }
  return Buffer.concat(chunks);
}

export function scriptedSession(answer: (command: string, stdin: Buffer) => Answer | Promise<Answer>): SshSession & { ran: Ran[] } {
  const ran: Ran[] = [];
  return {
    ran,
    resolved: RESOLVED,
    async run(command: RemoteCommand, options = {}) {
      const rendered = renderRemoteCommand(command);
      const stdin = rendered.stdin !== null ? Buffer.from(rendered.stdin) : await drain(options.stdin, options.onProgress);
      ran.push({ command: rendered.command, stdin: rendered.stdin ?? (options.stdin === undefined ? null : stdin.toString('latin1')), bytes: stdin.length, ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }) });
      const reply = await answer(rendered.command, stdin);
      if (reply instanceof Error) throw reply;
      if ('failure' in reply) throw reply.failure;
      return { code: reply.code, stdout: reply.stdout ?? '', stderr: reply.stderr ?? '' };
    },
    onLost() {},
    async close() {},
  };
}

export function localSession(env: NodeJS.ProcessEnv): SshSession & { ran: Ran[] } {
  const ran: Ran[] = [];
  return {
    ran,
    resolved: RESOLVED,
    async run(command: RemoteCommand, options = {}) {
      const rendered = renderRemoteCommand(command);
      const child = spawn('/bin/sh', ['-c', rendered.command], { env, stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
      child.stdin.on('error', () => undefined);
      const closed = new Promise<number>((resolve) => child.on('close', (exit) => resolve(exit ?? 255)));
      const said: Ran = { command: rendered.command, stdin: rendered.stdin ?? (options.stdin === undefined ? null : ''), bytes: 0 };
      ran.push(said);
      // as ssh carries it: every piece leaves as it is given, and a stream that fails in the middle ends the command there
      let failed: { error: unknown } | null = null;
      try {
        await drain(rendered.stdin ?? options.stdin, (sent) => ((said.bytes = sent), options.onProgress?.(sent)), (chunk) => {
          child.stdin.write(chunk);
          if (rendered.stdin === null) said.stdin += chunk.toString('latin1');
        });
      } catch (error) {
        failed = { error };
      }
      child.stdin.end();
      const code = await closed;
      if (failed !== null) throw failed.error;
      return { code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') };
    },
    onLost() {},
    async close() {},
  };
}
