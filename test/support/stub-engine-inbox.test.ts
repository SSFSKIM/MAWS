// MAWS #974: the stub engine's peer inbox (stub-engine.ts `--stub-inbox`), the receiving end the e2e's stand-in sminos
// delivers a held event to: a record naming the session and its socket while it runs, each line written to the socket
// kept with the session it reached.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildStubEngine, writeStubEngine } from './stub-engine-bin';

const SESSION = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
let dir: string;
let bundle: string;
beforeAll(() => {
  dir = mkdtempSync('/tmp/ms-'); // short: the socket lives under it
  bundle = buildStubEngine(join(dir, 'bundle'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const until = async (check: () => boolean, what: string, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

it('keeps a record of its inbox while it runs, and each line delivered there with the session it reached', { timeout: 30_000 }, async () => {
  const inbox = join(dir, 'inbox');
  const bin = writeStubEngine(join(dir, 'claude'), bundle, { fixture: 'spikes/protocol-probe/fixtures/reads.jsonl', inbox });
  const engine = spawn(bin, ['--session-id', SESSION], { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  engine.stderr!.on('data', (chunk: Buffer) => void (stderr += chunk.toString()));
  try {
    const records = () => (existsSync(join(inbox, 'sessions')) ? readdirSync(join(inbox, 'sessions')) : []);
    await until(() => records().length === 1, `the record (stderr: ${stderr})`);
    const record = JSON.parse(readFileSync(join(inbox, 'sessions', records()[0]!), 'utf8')) as { pid: number; sessionId: string; messagingSocketPath: string };
    expect(record).toMatchObject({ sessionId: SESSION, messagingSocketPath: expect.stringMatching(/^uds:/) });
    await new Promise<void>((resolve, reject) => {
      const socket = createConnection(record.messagingSocketPath.slice(4), () => socket.end(`${JSON.stringify({ key: 'peer/w:4', kind: 'say' })}\n`, resolve));
      socket.on('error', reject);
    });
    const received = join(inbox, 'received.jsonl');
    // appendFileSync creates the file before it writes the line: wait for the whole line, not the file.
    await until(() => existsSync(received) && readFileSync(received, 'utf8').endsWith('\n'), 'the delivery');
    expect(readFileSync(received, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as unknown)).toEqual([{ session: SESSION, frame: { key: 'peer/w:4', kind: 'say' } }]);
  } finally {
    engine.stdin!.end(); // the engine ends with its input
    await new Promise((resolve) => engine.once('exit', resolve));
  }
  expect(readdirSync(join(inbox, 'sessions')), 'its record gone with it').toEqual([]);
});
