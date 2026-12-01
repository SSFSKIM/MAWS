// A fake `ssh` for the session's tests on every platform (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, "Under a fake ssh program"; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7). A script the test writes, run as the program: it records every argument list and
// every stdin it is given, answers `-G` with the scenario's evaluation, asks the scenario's questions by running
// $SSH_ASKPASS itself as ssh does, serves `-O` requests and channels on the control socket the way a master does, and
// can fail, hang or die on cue. Test-only: nothing in the product imports it.
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type FakeQuestion =
  | { text: string; hint?: string; expect?: string; failWith?: string; echo?: boolean } // asked in turn; an answer other than `expect` fails the master with `failWith`; `echo` writes the answer to stderr, as a server's banner could
  | { parallel: string[] } // asked at once, each answered in its own time
  | { notice: string; forMs: number }; // a notice's helper, killed after `forMs` as ssh kills it

export type FakeScenario = {
  evaluation: string; // what `-G` prints
  evaluationExit?: number;
  evaluationStderr?: string;
  evaluationHang?: boolean; // `-G` never answers, and ignores SIGTERM
  version?: string; // what `-V` prints to stderr; OpenSSH_10.5p1's line by default
  versionExit?: number; // how `-V` exits; 0 by default
  versionHang?: boolean; // `-V` never answers, and ignores SIGTERM
  questions?: FakeQuestion[];
  master?: { fail?: string; hang?: boolean; dieAfterMs?: number; proxy?: boolean }; // `proxy`: a child that ignores SIGTERM and holds the master's stderr
  channels?: Record<string, { stdout?: string; stderr?: string; code: number; holdMs?: number }>; // by the command string; otherwise stdin is echoed, exit 0
};

const SOURCE = `
const fs = require('node:fs');
const net = require('node:net');
const cp = require('node:child_process');
const argv = process.argv.slice(2);
const scenario = JSON.parse(fs.readFileSync(process.env.FAKE_SSH_SCENARIO, 'utf8'));
const log = (entry) => fs.appendFileSync(process.env.FAKE_SSH_LOG, JSON.stringify({ pid: process.pid, ...entry }) + '\\n');
const opt = (flag) => { const i = argv.indexOf(flag); return i < 0 ? null : argv[i + 1]; };
const socket = opt('-S');
log({ argv });

function askpass(text, hint) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (hint === undefined) delete env.SSH_ASKPASS_PROMPT; else env.SSH_ASKPASS_PROMPT = hint;
    const child = cp.spawn(process.env.SSH_ASKPASS, [text], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out: out.replace(/\\n$/, '') }));
  });
}

async function master() {
  const m = scenario.master || {};
  if (m.proxy) {
    const proxy = cp.spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1 << 30)"], { stdio: ['ignore', 'ignore', 'inherit'] });
    log({ proxy: proxy.pid });
    await new Promise((r) => setTimeout(r, 200)); // its handler is in place
  }
  for (const q of scenario.questions || []) {
    if (q.parallel) {
      const answers = await Promise.all(q.parallel.map((text) => askpass(text)));
      log({ answered: answers });
      continue;
    }
    if (q.notice !== undefined) {
      const env = { ...process.env, SSH_ASKPASS_PROMPT: 'none' };
      const child = cp.spawn(process.env.SSH_ASKPASS, [q.notice], { env, stdio: 'ignore' });
      await new Promise((r) => setTimeout(r, q.forMs));
      child.kill('SIGTERM');
      continue;
    }
    const answer = await askpass(q.text, q.hint);
    log({ asked: q.text, answer });
    if (q.echo) process.stderr.write('Banner from the server: ' + answer.out + '\\n');
    if (q.expect !== undefined && (answer.code !== 0 || answer.out !== q.expect)) {
      process.stderr.write(q.failWith || 'Permission denied (publickey).\\n');
      process.exit(255);
    }
  }
  if (m.fail) { process.stderr.write(m.fail); process.exit(255); }
  if (m.hang) { setInterval(() => {}, 1 << 30); return; }
  const server = net.createServer((c) => c.on('data', (d) => {
    if (String(d) === 'exit') { log({ request: 'exit' }); c.end('ok'); fs.rmSync(socket, { force: true }); process.exit(255); }
    c.end('ok');
  }));
  server.listen(socket);
  if (m.dieAfterMs !== undefined) setTimeout(() => process.kill(process.pid, 'SIGKILL'), m.dieAfterMs);
}

function control() {
  const c = net.connect(socket);
  c.on('connect', () => c.write(opt('-O')));
  c.on('data', () => process.exit(0));
  c.on('error', () => { process.stderr.write('Control socket connect(' + socket + '): No such file or directory\\n'); process.exit(255); });
}

function channel() {
  const command = argv[argv.length - 1];
  const c = net.connect(socket);
  c.on('error', () => { log({ refused: command }); process.stderr.write('Connection closed by UNKNOWN port 65535\\n'); process.exit(255); });
  c.on('connect', () => {
    c.end('check');
    const chunks = [];
    process.stdin.on('data', (d) => chunks.push(d));
    process.stdin.on('end', () => {
      const stdin = Buffer.concat(chunks).toString('utf8');
      log({ command, stdin });
      const reply = (scenario.channels || {})[command] || { stdout: stdin, code: 0 };
      setTimeout(() => {
        if (reply.stdout) process.stdout.write(reply.stdout);
        if (reply.stderr) process.stderr.write(reply.stderr);
        process.exitCode = reply.code;
      }, reply.holdMs || 0);
    });
  });
}

if (argv.includes('-V')) {
  if (scenario.versionHang) { process.on('SIGTERM', () => {}); setInterval(() => {}, 1 << 30); return; }
  process.stderr.write(scenario.version === undefined ? 'OpenSSH_10.5p1, LibreSSL 3.3.6\\n' : scenario.version);
  process.exit(scenario.versionExit || 0);
} else if (argv.includes('-G')) {
  if (scenario.evaluationHang) { process.on('SIGTERM', () => {}); setInterval(() => {}, 1 << 30); return; }
  process.stdout.write(scenario.evaluation);
  if (scenario.evaluationStderr) process.stderr.write(scenario.evaluationStderr);
  process.exit(scenario.evaluationExit || 0);
} else if (argv.includes('-O')) control();
else if (argv.includes('-M')) master();
else channel();
`;

/** Writes the fake into `dir` and answers its path; its scenario and log are named by FAKE_SSH_SCENARIO and FAKE_SSH_LOG. */
export function writeFakeSsh(dir: string, scenario: FakeScenario): { program: string; env: NodeJS.ProcessEnv; log: string } {
  const program = join(dir, 'ssh');
  const scenarioPath = join(dir, 'scenario.json');
  const log = join(dir, 'log.jsonl');
  writeFileSync(program, `#!${process.execPath}\n${SOURCE}`);
  chmodSync(program, 0o700);
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  writeFileSync(log, '');
  return { program, log, env: { FAKE_SSH_SCENARIO: scenarioPath, FAKE_SSH_LOG: log } };
}
