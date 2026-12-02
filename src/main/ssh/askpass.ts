// The askpass helper: how ssh's questions reach MAWS (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, A12; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// The master runs with SSH_ASKPASS naming a `/bin/sh` wrapper (0700) in the run's private directory, which runs a small
// JavaScript file beside it under this app's own binary as Node (ELECTRON_RUN_AS_NODE=1, as mawsd's wrapper does).
// Written at run time, the helper stays out of the bundle and its guards, and runs the same under a test's plain Node.
// It connects to the socket `q` beside it, sends one line `{text, hint}` (the question, and SSH_ASKPASS_PROMPT), and
// prints the answer it is sent; with no answer, or with the socket gone, it exits 1, which ssh reads as a refusal. A
// question is "gone" when its helper's connection closes: ssh ends a notice's helper by killing it.
import { chmod, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';

export type AskpassQuestion = { text: string; hint: string | null };

export const HELPER_SOURCE = `'use strict';
const net = require('node:net');
const path = require('node:path');
let answered = false;
let buffer = '';
const socket = net.connect(path.join(__dirname, 'q'));
socket.on('connect', () => {
  const hint = process.env.SSH_ASKPASS_PROMPT;
  socket.write(JSON.stringify({ text: process.argv[2] || '', hint: hint === undefined ? null : hint }) + '\\n');
});
socket.on('data', (chunk) => {
  buffer += chunk;
  const end = buffer.indexOf('\\n');
  if (end < 0 || answered) return;
  answered = true;
  let answer = null;
  try { answer = JSON.parse(buffer.slice(0, end)).answer; } catch {}
  socket.destroy();
  if (typeof answer !== 'string') process.exit(1);
  process.stdout.write(answer + '\\n', () => process.exit(0));
});
socket.on('error', () => process.exit(1));
socket.on('close', () => { if (!answered) process.exit(1); });
`;

const shellQuoted = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

/** Writes the helper into the run's directory and answers the wrapper's path, SSH_ASKPASS's value. */
export async function writeAskpass(dir: string, node: string): Promise<string> {
  const script = join(dir, 'a.cjs');
  const wrapper = join(dir, 'askpass');
  await writeFile(script, HELPER_SOURCE, { mode: 0o600 });
  await writeFile(wrapper, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shellQuoted(node)} ${shellQuoted(script)} "$@"\n`, { mode: 0o700 });
  await chmod(wrapper, 0o700); // whatever the umask
  return wrapper;
}

const MAX_QUESTION_BYTES = 64 * 1024;

/**
 * Listens on the helper's socket. Each question is handed over with `reply`, which writes the answer to that helper
 * alone, and `gone`, which aborts when the helper's connection closes.
 */
export async function startAskpassServer(
  path: string,
  onQuestion: (question: AskpassQuestion, reply: (answer: string | null) => void, gone: AbortSignal) => void,
): Promise<{ close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    const gone = new AbortController();
    socket.on('close', () => {
      sockets.delete(socket);
      gone.abort();
    });
    socket.on('error', () => socket.destroy());
    let buffer = '';
    let asked = false;
    socket.on('data', (chunk: Buffer) => {
      if (asked) return;
      buffer += chunk.toString('utf8');
      const end = buffer.indexOf('\n');
      if (end < 0) {
        if (buffer.length > MAX_QUESTION_BYTES) socket.destroy();
        return;
      }
      asked = true;
      const question = readQuestion(buffer.slice(0, end));
      if (question === null) return void socket.destroy();
      const reply = (answer: string | null) => {
        if (!socket.destroyed) socket.end(`${JSON.stringify({ answer })}\n`);
      };
      onQuestion(question, reply, gone.signal);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return {
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

function readQuestion(line: string): AskpassQuestion | null {
  try {
    const value = JSON.parse(line) as { text?: unknown; hint?: unknown };
    if (typeof value.text !== 'string' || (value.hint !== null && typeof value.hint !== 'string')) return null;
    return { text: value.text, hint: value.hint };
  } catch {
    return null;
  }
}
