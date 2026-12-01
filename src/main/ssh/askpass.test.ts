// The askpass helper and its socket (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3,
// A12; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): run as ssh
// runs it, with the question as its argument and the hint in SSH_ASKPASS_PROMPT.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HELPER_SOURCE, startAskpassServer, writeAskpass, type AskpassQuestion } from './askpass';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function helperRun(wrapper: string, text: string, hint: string | null) {
  const env = { ...process.env, ...(hint === null ? {} : { SSH_ASKPASS_PROMPT: hint }) };
  if (hint === null) delete env.SSH_ASKPASS_PROMPT;
  const child = spawn(wrapper, [text], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
  const done = new Promise<{ code: number | null; stdout: string }>((resolve) => child.on('close', (code) => resolve({ code, stdout })));
  return { child, done };
}

async function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'maws-ap-'));
  dirs.push(dir);
  const questions: Array<{ question: AskpassQuestion; reply: (answer: string | null) => void; gone: AbortSignal }> = [];
  const arrived: Array<() => void> = [];
  const server = await startAskpassServer(join(dir, 'q'), (question, reply, gone) => {
    questions.push({ question, reply, gone });
    arrived.shift()?.();
  });
  const wrapper = await writeAskpass(dir, process.execPath);
  const next = (n: number) => (questions.length >= n ? Promise.resolve() : new Promise<void>((resolve) => arrived.push(resolve)));
  return { dir, server, wrapper, questions, next };
}

describe('the askpass helper (A12)', () => {
  it('is two private files that need nothing but Node', async () => {
    const { wrapper, server, dir } = await rig();
    expect(statSync(wrapper).mode & 0o777).toBe(0o700);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(HELPER_SOURCE.match(/require\('([^']+)'\)/g)).toEqual(["require('node:net')", "require('node:path')"]);
    await server.close();
  });

  it('carries the question and the hint to the socket, and prints the answer it is sent', async () => {
    const { wrapper, server, questions, next } = await rig();
    const run = helperRun(wrapper, "dev@192.0.2.10's password: ", null);
    await next(1);
    expect(questions[0]!.question).toEqual({ text: "dev@192.0.2.10's password: ", hint: null });
    questions[0]!.reply('correct horse');
    expect(await run.done).toEqual({ code: 0, stdout: 'correct horse\n' });

    const confirm = helperRun(wrapper, 'Allow use of key?', 'confirm');
    await next(2);
    expect(questions[1]!.question).toEqual({ text: 'Allow use of key?', hint: 'confirm' });
    questions[1]!.reply('yes');
    expect(await confirm.done).toEqual({ code: 0, stdout: 'yes\n' });
    await server.close();
  });

  it('exits 1 with no answer, which ssh reads as a refusal, and when the socket goes away', async () => {
    const { wrapper, server, questions, next } = await rig();
    const refused = helperRun(wrapper, 'Verification code: ', null);
    await next(1);
    questions[0]!.reply(null);
    expect(await refused.done).toEqual({ code: 1, stdout: '' });

    const orphaned = helperRun(wrapper, 'Verification code: ', null);
    await next(2);
    await server.close();
    expect(await orphaned.done).toEqual({ code: 1, stdout: '' });
  });

  it('says a question is gone when its helper is (a notice ssh ends by killing it)', async () => {
    const { wrapper, server, questions, next } = await rig();
    const notice = helperRun(wrapper, 'Confirm user presence for key ED25519-SK', 'none');
    await next(1);
    expect(questions[0]!.gone.aborted).toBe(false);
    const gone = new Promise((resolve) => questions[0]!.gone.addEventListener('abort', resolve));
    notice.child.kill('SIGTERM');
    await gone;
    expect(questions[0]!.gone.aborted).toBe(true);
    await server.close();
  });
});
