// The live test's driver on the VM (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4,
// "The real host"; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
// test/live/ssh-add.live.test.ts bundles it, copies it to the VM over its session and runs it there with the installed
// release's Node, as the test account. It drives the VM's own OpenSSH client (a generation other than the Mac's) against
// the VM's own sshds on loopback, twice for each server: once plainly, with an askpass helper that records ssh's texts
// as they arrive, and once through the M3 module (src/main/ssh), recording each question as the module reads it. The
// servers: the system sshd (a first contact, then a key locked by a passphrase), and the two the live setup starts for
// the account (one asking a password, one a challenge through PAM). It reads its input as JSON on stdin and prints one
// JSON object. Everything it makes is under a scratch directory in the account's home, removed at its end, but for the
// locked key's line in ~/.ssh/authorized_keys, which this disposable account keeps.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openSshSession } from '../../../src/main/ssh';
import type { SshPrompt, SshTarget } from '../../../src/main/ssh';

type Input = { passphrase: string; password: string; passwordPort: number; challengePort: number };
type Server = 'key' | 'password' | 'challenge';

const input = JSON.parse(readFileSync(0, 'utf8')) as Input;
const root = mkdtempSync(join(homedir(), '.maws-live-'));
const path = (name: string) => join(root, name);
const env: NodeJS.ProcessEnv = { ...process.env };
delete env.SSH_AUTH_SOCK;
delete env.DISPLAY;

const port = (server: Server) => (server === 'key' ? 22 : server === 'password' ? input.passwordPort : input.challengePort);

function config(name: string): string {
  writeFileSync(path(name), ['Host *', `  IdentityFile ${path('locked')}`, '  IdentitiesOnly yes', '  IdentityAgent none', `  UserKnownHostsFile ${path(`${name}.known_hosts`)}`, `  GlobalKnownHostsFile ${path('none')}`, ''].join('\n'));
  return path(name);
}

// ssh run plainly under a helper that records each question (its SSH_ASKPASS_PROMPT and its text) and answers it. The
// helper is fixed text: where it logs and what it answers reach it as data, through its environment and two files.
function recorded(server: Server): Array<{ hint: string; text: string }> {
  const log = path(`${server}.asked`);
  const helper = path('recorder');
  writeFileSync(path('answer-passphrase'), `${input.passphrase}\n`, { mode: 0o600 });
  writeFileSync(path('answer-password'), `${input.password}\n`, { mode: 0o600 });
  writeFileSync(
    helper,
    [
      '#!/bin/sh',
      'printf "%s\\001%s\\002" "${SSH_ASKPASS_PROMPT-unset}" "$1" >> "$RECORD_LOG"',
      'case "$1" in',
      '  *"(yes/no"*) echo yes ;;',
      '  "Enter passphrase for key"*) cat "$RECORD_ANSWERS/answer-passphrase" ;;',
      '  *) cat "$RECORD_ANSWERS/answer-password" ;;',
      'esac',
      '',
    ].join('\n'),
  );
  chmodSync(helper, 0o700);
  writeFileSync(log, '');
  const ran = spawnSync('/usr/bin/ssh', ['-F', config(`plain-${server}`), '-o', 'BatchMode=no', '-T', '-p', String(port(server)), '--', 'probe@127.0.0.1', 'echo signed-in'], {
    env: { ...env, SSH_ASKPASS: helper, SSH_ASKPASS_REQUIRE: 'force', RECORD_LOG: log, RECORD_ANSWERS: root },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: 30_000,
  });
  if (ran.stdout.trim() !== 'signed-in') throw new Error(`plain ssh to ${server} did not sign in: ${ran.status} ${ran.stderr}`);
  return readFileSync(log, 'utf8')
    .split('\u0002')
    .filter(Boolean)
    .map((entry) => {
      const [hint, text] = entry.split('\u0001');
      return { hint: hint!, text: text! };
    });
}

// The same through the M3 module: each question as the module read it, and a command run through its channel.
async function throughModule(server: Server): Promise<{ prompts: SshPrompt[]; ran: string }> {
  const prompts: SshPrompt[] = [];
  const target: SshTarget = { kind: 'typed', user: 'probe', host: '127.0.0.1', port: port(server) };
  const session = await openSshSession(
    target,
    { program: '/usr/bin/ssh', configFile: config(`module-${server}`), spawn, env, node: process.execPath },
    async (prompt) => {
      prompts.push(prompt);
      if (prompt.kind === 'host-key') return 'yes';
      if (prompt.kind === 'passphrase') return input.passphrase;
      if (prompt.kind === 'password' || prompt.kind === 'challenge') return input.password;
      return null;
    },
    new AbortController().signal,
  );
  try {
    return { prompts, ran: (await session.run({ sh: 'echo signed-in' })).stdout.trim() };
  } finally {
    await session.close();
  }
}

async function main(): Promise<void> {
  const keygen = spawnSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', input.passphrase, '-C', 'maws-live', '-f', path('locked')]);
  if (keygen.status !== 0) throw new Error(`ssh-keygen: ${keygen.stderr}`);
  writeFileSync(path('none'), '');
  mkdirSync(join(homedir(), '.ssh'), { recursive: true, mode: 0o700 });
  appendFileSync(join(homedir(), '.ssh', 'authorized_keys'), readFileSync(path('locked.pub')), { mode: 0o600 });
  const version = spawnSync('/usr/bin/ssh', ['-V'], { encoding: 'utf8' }).stderr.trim();
  const out: Record<string, unknown> = { version, raw: {}, module: {} };
  for (const server of ['key', 'password', 'challenge'] as const) {
    (out.raw as Record<string, unknown>)[server] = recorded(server);
    (out.module as Record<string, unknown>)[server] = await throughModule(server);
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

main()
  .catch((error: unknown) => {
    process.stdout.write(`${JSON.stringify({ error: error instanceof Error ? error.stack : String(error) })}\n`);
    process.exitCode = 1;
  })
  .finally(() => rmSync(root, { recursive: true, force: true }));
