// A fake `ssh` that plays one host for the SSH run's e2e scene (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M6, "The e2e scene"; the root spec docs/charter.md, parent
// pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). The app's own session module (src/main/ssh) drives it in
// place of /usr/bin/ssh, as M3's unit fake is driven (src/main/ssh/ssh.fake.ts), so everything the run does over SSH is
// the product's: the version, the evaluation, the master with its questions asked through $SSH_ASKPASS as ssh asks them,
// the channels through the control socket, the `-O` requests. Beside the program, in the directory FAKE_SSH_DIR names:
//
// - `host.json`, the host it plays: its evaluation (`-G`), its questions, the facts its probe answers, its mawsd (none,
//   or one whose status, keys and enroll answer as said), what an install answers, and holds that keep the run at a step;
// - `state.json`, what has changed on the host since (an install, an enrollment): written by this program;
// - `log.jsonl`, every argument list it was started with and every stdin a channel was given (an archive by its size
//   alone), which the spec reads to see where the enrollment code went.
//
// The questions: each `{ text, hint?, expect? }` is asked through $SSH_ASKPASS in turn; an answer other than `expect`
// (or a cancel) ends the master as ssh does, with `failWith` or "Permission denied" on stderr. The commands a channel
// runs are read as the run renders them (A16): `sh` with the probe on stdin, `'/bin/sh' '-c' '<script>' 'sh' <args>` for
// the upload and install, and `'<wrapper>' '<command>' …` for mawsd's own.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { setTimeout } from 'node:timers';

const dir = process.env.FAKE_SSH_DIR;
const argv = process.argv.slice(2);
const host = JSON.parse(readFileSync(join(dir, 'host.json'), 'utf8'));
const statePath = join(dir, 'state.json');
const readState = () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {});
const writeState = (patch) => writeFileSync(statePath, JSON.stringify({ ...readState(), ...patch }));
const log = (entry) => appendFileSync(join(dir, 'log.jsonl'), `${JSON.stringify({ pid: process.pid, ...entry })}\n`);
const opt = (flag) => {
  const at = argv.indexOf(flag);
  return at < 0 ? null : argv[at + 1];
};
const socket = opt('-S');
const hold = (ms) => new Promise((resolve) => setTimeout(resolve, ms ?? 0));
log({ argv });

function askpass(text, hint) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (hint === undefined) delete env.SSH_ASKPASS_PROMPT;
    else env.SSH_ASKPASS_PROMPT = hint;
    const child = spawn(process.env.SSH_ASKPASS, [text], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (data) => (out += data));
    child.on('close', (code) => resolve({ code, out: out.replace(/\n$/, '') }));
  });
}

async function master() {
  await hold(host.holds?.connecting);
  for (const question of host.questions ?? []) {
    const answer = await askpass(question.text, question.hint);
    log({ asked: question.text, answered: answer.code === 0 }); // never the answer itself
    if (answer.code !== 0 || (question.expect !== undefined && answer.out !== question.expect)) {
      process.stderr.write(question.failWith ?? 'Permission denied (publickey,password).\n');
      process.exit(255);
    }
  }
  if (host.master?.fail) {
    process.stderr.write(host.master.fail);
    process.exit(255);
  }
  const server = createServer((c) =>
    c.on('data', (data) => {
      if (String(data) === 'exit') {
        c.end('ok');
        rmSync(socket, { force: true });
        process.exit(255);
      }
      c.end('ok');
    }),
  );
  server.listen(socket);
}

function control() {
  const c = connect(socket);
  c.on('connect', () => c.write(opt('-O')));
  c.on('data', () => process.exit(0));
  c.on('error', () => {
    process.stderr.write(`Control socket connect(${socket}): No such file or directory\n`);
    process.exit(255);
  });
}

// The words of a command as the run renders them: each in single quotes, or the bare `sh` of the probe.
const words = (command) => [...command.matchAll(/'([^']*)'/g)].map((match) => match[1]);

/** The probe's `key=value` lines, from the host's facts and what has changed since. */
function probeLines(state) {
  const facts = host.facts;
  const home = facts.home ?? '/home/dev';
  const darwin = facts.os === 'Darwin';
  const profile = darwin ? `${home}/Library/Application Support/MAWS` : `${home}/.config/MAWS`;
  const mawsd = state.mawsd ?? host.mawsd ?? null;
  const lines = [`os=${facts.os}`, `arch=${facts.arch}`, `user=${facts.user ?? 'dev'}`, `home=${home}`, 'home_writable=yes', `free_kb=${facts.freeKb ?? 50_000_000}`, `profile=${profile}`];
  if (mawsd !== null) lines.push(`wrapper=${profile}/mawsd/bin/mawsd`, `identity_ref=${mawsd.ref}`);
  lines.push(`claude=${facts.claude === false ? 'no' : 'yes'}`);
  if (!darwin) {
    lines.push(`libc=${facts.libc ?? 'glibc 2.35'}`, 'user_manager=yes', 'unit_load=not-found', 'linger=yes');
    const installed = mawsd?.installed ?? null;
    if (installed === null) lines.push('installed=none');
    else lines.push('installed=link', `installed_identity=${JSON.stringify(installed)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** What a channel answers: `{ stdout, stderr, code }`. */
async function answer(command, stdin) {
  const state = readState();
  const mawsd = state.mawsd ?? host.mawsd ?? null;
  if (command === 'sh') {
    await hold(host.holds?.checking);
    return { stdout: probeLines(state), stderr: '', code: 0 };
  }
  const [program, verb, ...rest] = words(command);
  if (program === '/bin/sh') {
    // the upload and install (A27): the archive was read whole; the install answers as the host says
    await hold(host.holds?.installing);
    const release = rest[rest.findLastIndex((word) => /\/mawsd\/upload\/[0-9a-f]+$/.test(word)) + 1]; // `… <root> <dir> <release> <profile> …`
    const install = host.install ?? { ok: true, change: 'installed' };
    if (install.ok === false) return { stdout: `${JSON.stringify(install)}\n`, stderr: 'maws-upload-unpacked\n', code: 1 };
    const commit = /-([0-9a-f]{7,40})-[0-9A-Za-z]+$/.exec(release)?.[1] ?? null;
    const ref = mawsd?.ref ?? host.ref;
    const facts = host.facts;
    const wrapper = `${facts.home ?? '/home/dev'}/.config/MAWS/mawsd/bin/mawsd`;
    writeState({ mawsd: { ...(mawsd ?? { ref, keys: { enrollment: 'none', name: null, org: null, ref, delegated: false, keyId: null } }), ref, running: true, commit, installed: { sha: host.packSha, order: host.packOrder ?? null } } });
    return { stdout: `${JSON.stringify({ ok: true, change: install.change, release: { release, previous: null, flipped: true, pruned: [] }, unit: { name: 'mawsd.service', change: 'loaded', file: '' }, wrapper, ref })}\n`, stderr: 'maws-upload-unpacked\n', code: 0 };
  }
  if (mawsd === null) return { stdout: '', stderr: `sh: ${program}: not found\n`, code: 127 };
  if (verb === 'status') return mawsd.running === false ? { stdout: `${JSON.stringify({ running: false, machine: mawsd.ref })}\n`, stderr: '', code: 3 } : { stdout: `${JSON.stringify({ running: true, build: { commit: mawsd.commit }, machine: mawsd.ref })}\n`, stderr: '', code: 0 };
  if (verb === 'keys') return { stdout: `${JSON.stringify(mawsd.keys)}\n`, stderr: '', code: 0 };
  if (verb === 'enroll') {
    await hold(host.holds?.enrolling);
    const name = rest[rest.indexOf('--name') + 1];
    const code = stdin.trim();
    const keys = { enrollment: 'hub-confirmed', name, org: host.org ?? null, ref: mawsd.ref, delegated: false, keyId: host.keyId };
    writeState({ mawsd: { ...mawsd, keys } });
    if (host.echo === true) {
      // a machine that writes the code back everywhere it can: its stdout, its stderr and the fields of its JSON
      return { stdout: `${JSON.stringify({ ...keys, name: code, org: code })}\n${code}\n`, stderr: `enrolled with the hub but not yet listed ${code}\n`, code: 4 };
    }
    return { stdout: `${JSON.stringify(keys)}\n`, stderr: 'enrolled with the hub but not yet listed\n', code: 4 };
  }
  if (verb === 'endpoint') return { stdout: '{"ok":true}\n', stderr: '', code: 0 };
  return { stdout: '', stderr: `mawsd: unknown command ${verb}\n`, code: 2 };
}

function channel() {
  const command = argv.at(-1);
  const c = connect(socket);
  c.on('error', () => {
    log({ refused: command });
    process.stderr.write('Connection closed by UNKNOWN port 65535\n');
    process.exit(255);
  });
  c.on('connect', () => {
    c.end('check');
    const chunks = [];
    process.stdin.on('data', (data) => chunks.push(data));
    process.stdin.on('end', () => {
      const bytes = Buffer.concat(chunks);
      const binary = words(command)[0] === '/bin/sh';
      log(binary ? { command, stdinBytes: bytes.length } : { command, stdin: bytes.toString('utf8') });
      void answer(command, bytes.toString('utf8')).then((reply) => {
        process.stdout.write(reply.stdout);
        process.stderr.write(reply.stderr);
        process.exitCode = reply.code;
      });
    });
  });
}

if (argv.includes('-V')) {
  process.stderr.write('OpenSSH_10.5p1, LibreSSL 3.3.6\n');
  process.exit(0);
} else if (argv.includes('-G')) {
  process.stdout.write(host.evaluation);
  process.exit(0);
} else if (argv.includes('-O')) control();
else if (argv.includes('-M')) master();
else channel();
