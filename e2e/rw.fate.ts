// What became of a message (RW10 G7; docs/doperpowers/specs/2026-12-30-rw10-g7-message-fate-design.md, Acceptance), one
// journey between two machines on one host (`pnpm e2e:rw-fate`): the hub, both machines' endpoints and both sminos
// daemons with their uplinks are real, from the commits scripts/rw-fate.sh fetches; the engines are stood in for
// (e2e/support/rw/fate-session.mjs). No gate: what each step came to is written to test-results/rw-fate/account.md.
import { test } from '@playwright/test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { check, withCleanup } from '../test/support/rw/paired';
import { startLocalOrg } from './support/local-org';
import { REPO_ROOT } from './support/launch';
import { startProfileDaemon, type ProfileDaemon } from './support/profile-daemon';
import { isolated, scratchHome } from './support/rw/source';

type Recipient = { alias: string; step: string; why?: string; at?: string; machine?: string; ref?: string };
type Session = { id: string; name: string; process: ChildProcess | null };

const NEW = process.env.RW_SMINOS_ROOT!;
const OLD = process.env.RW_FATE_OLD_ROOT!;
const OUT = join(REPO_ROOT, 'test-results/rw-fate');

class Machine {
  daemon: ChildProcess | null = null;
  readonly cwd: string;
  readonly state: string;
  readonly env: Record<string, string>;
  source = NEW;
  constructor(readonly name: string, readonly mawsd: ProfileDaemon, home: string, root: string) {
    this.cwd = join(root, `${name}-work`);
    this.state = join(root, `${name}-st`);
    for (const dir of [this.cwd, this.state, join(this.state, 'bin')]) mkdirSync(dir, { recursive: true, mode: 0o700 });
    spawnSync('git', ['init', '-q'], { cwd: this.cwd });
    const tests = join(NEW, 'sminos/tests');
    spawnSync('ln', ['-s', join(tests, 'wake_engine.py'), join(this.state, 'bin/claude')]);
    this.env = {
      HOME: home, TMPDIR: this.state, SMINOS_HOME: mawsd.sminosHome, CLAUDE_CONFIG_DIR: mawsd.claudeConfigDir, MAWS_USER_DATA: mawsd.userData,
      DAEMON_HOST: name, SMINOS_RL10: join(mawsd.userData, 'mawsd/endpoint/rl10.json'), PATH: `${join(this.state, 'bin')}:${process.env.PATH}`,
      SMINOS_TASK: join(tests, 'task_standin.py'), SMINOS_DEVCLOUD: join(tests, 'devcloud_standin.py'), SMINOS_DERIVE_EVERY: '0',
      SMINOS_CHECKOUTS_DIR: root, WAKE_ENGINE_STATE: this.state, WAKE_ENGINE_MAX_LIFE: '900', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
      PYTHONDONTWRITEBYTECODE: '1',
    };
  }
  sminos(args: string[], as?: Session, input?: string, source = this.source) {
    const env = { ...this.env, ...(as && { CLAUDE_CODE_SESSION_ID: as.id }) };
    return spawnSync('python3', ['-B', join(source, 'sminos/skills/sminos/scripts/sminos.py'), ...args], { cwd: this.cwd, env, input: input ?? '', encoding: 'utf8', timeout: 60_000 });
  }
  must(args: string[], as?: Session, input?: string) {
    const ran = this.sminos(args, as, input);
    if (ran.status !== 0) throw new Error(`sminos ${args.join(' ')}: ${ran.status} ${ran.stderr}${ran.stdout}`);
    return ran.stdout;
  }
  up() {
    this.daemon = spawn('python3', ['-B', join(this.source, 'sminos/skills/sminos/scripts/sminos.py'), 'daemon', 'run'], { cwd: this.cwd, env: this.env, stdio: 'ignore', detached: true });
  }
  async down(signal: NodeJS.Signals = 'SIGTERM') {
    const child = this.daemon;
    this.daemon = null;
    if (!child?.pid) return;
    const gone = new Promise((resolve) => child.once('exit', resolve));
    try { process.kill(-child.pid, signal); } catch { /* it had ended */ }
    await Promise.race([gone, delay(15_000)]);
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* none left */ }
  }
  async open(name: string, was?: Session): Promise<Session> {
    const session: Session = was ?? { id: randomUUID(), name, process: null };
    session.process = spawn(process.execPath, [join(REPO_ROOT, 'e2e/support/rw/fate-session.mjs'), this.env.CLAUDE_CONFIG_DIR!, this.cwd, session.id, name, this.state], { cwd: this.cwd, stdio: ['ignore', 'pipe', 'inherit', 'ipc'], env: { PATH: process.env.PATH! } });
    await new Promise((resolve, reject) => { session.process!.stdout!.once('data', resolve); session.process!.once('exit', () => reject(new Error(`${name} did not start`))); });
    this.must(['record'], undefined, JSON.stringify({ hook_event_name: 'SessionStart', source: was ? 'resume' : 'startup', session_id: session.id, transcript_path: this.transcript(session), cwd: this.cwd }));
    return session;
  }
  async close(session: Session) {
    const child = session.process;
    session.process = null;
    if (!child || child.exitCode !== null) return;
    const gone = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await gone;
  }
  transcript(session: Session) { return join(this.env.CLAUDE_CONFIG_DIR!, 'projects', this.cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${session.id}.jsonl`); }
  hold(session: Session, on: boolean) {
    const path = join(this.state, `${session.id}.hold`);
    if (on) writeFileSync(path, ''); else rmSync(path, { force: true });
  }
  given(session: Session) { const path = join(this.state, `${session.id}.given`); return existsSync(path) ? readFileSync(path, 'utf8') : ''; }
  /** How often `text` stands in the session's conversation. */
  held(session: Session, text: string) { return readFileSync(this.transcript(session), 'utf8').split('\n').filter((line) => line.includes(text)).length; }
  fate(ref: string, as: Session): Recipient[] {
    const ran = this.sminos(['fate', ref, '--json'], as);
    if (ran.status !== 0) return [];
    return (JSON.parse(ran.stdout) as { messages: { to: Recipient[] }[] }).messages.flatMap((m) => m.to);
  }
  log(project: string) {
    const dir = join(this.env.SMINOS_HOME!, 'projects', project, 'log');
    return readdirSync(dir).flatMap((file) => readFileSync(join(dir, file), 'utf8').split('\n').filter(Boolean).map((line) => ({ line, event: JSON.parse(line) as { kind: string } })));
  }
}

const account: string[] = [];
const wrong: string[] = [];
function say(line: string) { account.push(line); console.log(`RW_FATE ${line}`); }

async function came(step: string, want: string, now: () => string, within = 60_000) {
  const began = performance.now();
  let got = now();
  while (got !== want && performance.now() - began < within) { await delay(250); got = now(); }
  const took = ((performance.now() - began) / 1000).toFixed(1);
  say(`| ${step} | ${want} | ${got === want ? 'as expected' : `**${got}**`} | ${took} s |`);
  if (got !== want) wrong.push(`${step}: wanted ${want}, got ${got}`);
}

const told = (to: Recipient[]) => to.map((r) => `${r.alias} ${r.step}${r.why ? `/${r.why}` : ''}`).join(', ');

test('RW10 G7: what became of a message', async () => {
  test.setTimeout(1_500_000);
  mkdirSync(OUT, { recursive: true });
  try {
    await isolated(async (root, input) => withCleanup(async (add) => {
      const hub = await startLocalOrg(root);
      add(() => hub.stop());
      async function machine(name: string) {
        const userData = join(root, name);
        mkdirSync(userData, { mode: 0o700 });
        const home = scratchHome(root, `${name}-home`);
        const mawsd = await startProfileDaemon({ userData, buildRoot: input.buildRoot, env: { ...home, MAWS_MACHINE_NAME: name } });
        add(async () => { await mawsd.stop(); });
        const ran = await hub.enroll(name, (code) => mawsd.cli(['enroll', '--name', name, '--wait', '60', '--json'], code + '\n'));
        check((JSON.parse(ran.stdout) as { enrollment: string }).enrollment === 'org-listed');
        const it = new Machine(name, mawsd, home.HOME, root);
        add(() => it.down());
        it.up();
        await came(`${name}: its daemon is enrolled`, 'yes', () => (existsSync(join(it.env.SMINOS_HOME!, 'daemon/identity.json')) ? 'yes' : 'no'));
        return it;
      }
      say('| step | expected | came | after |\n|---|---|---|---|');
      const here = await machine('here');
      const there = await machine('there');
      here.must(['project', 'init', '--name', 'fate', '--hub']);
      cpSync(join(here.cwd, '.smns'), join(there.cwd, '.smns'));
      const { project } = JSON.parse(readFileSync(join(here.cwd, '.smns'), 'utf8')) as { project: string };
      const sessions: [Machine, Session][] = [];
      add(async () => { for (const [m, s] of sessions) await m.close(s); });
      const open = async (m: Machine, name: string) => { const s = await m.open(name); sessions.push([m, s]); return s; };
      const writer = await open(here, 'writer');
      const reader = await open(there, 'reader');
      const others = Object.fromEntries(await Promise.all(['resting', 'ended', 'private'].map(async (n) => [n, await open(there, n)] as const))) as Record<string, Session>;
      const known = (m: Machine, as: Session, names: string[]) => { const ran = m.sminos(['list', '--project', 'fate', '--json', '--all'], as); return names.every((n) => ran.stdout.includes(`"${n}"`)) ? 'yes' : 'no'; };
      await came('here knows the sessions there', 'yes', () => known(here, writer, ['reader', 'resting', 'ended', 'private']), 90_000);
      await came('there knows the writer', 'yes', () => known(there, reader, ['writer']), 90_000);

      const texts: Record<string, string> = {};
      function send(text: string, ...to: string[]) {
        const out = JSON.parse(here.must(['say', ...to.flatMap((n) => ['--to', `@${n}`]), '--json', '-'], writer, text)) as { recipients: { status: string }[]; recorded: { ref: string; in: string }[]; notes: string[] };
        texts[text] = out.recipients.map((r) => r.status).join(' ; ') + (out.notes.length ? ` (${out.notes.join(' ')})` : '');
        return `fate/${out.recorded[0]!.ref}`;
      }
      const at = (ref: string) => told(here.fate(ref, writer));

      say('\n**At work, then read, then answered.**\n');
      there.hold(reader, true);
      const first = send('first-message', 'reader');
      say(`The tool said: ${texts['first-message']}\n`);
      await came('given to it', 'reader handed', () => at(first));
      there.hold(reader, false);
      await came('in its conversation', 'reader entered', () => at(first));
      say(`fate said: ${here.must(['fate', first], writer).trim().split('\n').at(-1)}\n`);
      there.must(['say', '--to', '@writer', 'the-answer'], reader);
      await came('it wrote back', 'reader answered', () => at(first));
      await came('in its conversation once', '1', () => String(there.held(reader, 'first-message')));

      say('\n**The other machine away.**\n');
      await there.down();
      const away = send('while-away', 'reader');
      await came('its daemon stopped', 'reader left', () => at(away));
      say(`fate said: ${here.must(['fate', away], writer).trim().split('\n').at(-1)}\n`);
      await here.down();
      there.up();
      await came('it arrives with the sender’s machine off', '1', () => String(there.held(reader, 'while-away')), 90_000);
      here.up();
      await came('the sender learns it on its return', 'reader entered', () => at(away), 90_000);

      say('\n**The link itself cut and restored: each endpoint restarted while a message is on its way.**\n');
      await there.mawsd.restart({ between: async () => { texts.cut = send('through-a-cut', 'reader'); await delay(3000); } });
      await came('the recipient’s endpoint restarted', 'reader entered', () => at(texts.cut!), 120_000);
      await here.mawsd.restart({ between: () => { texts.cut2 = send('from-behind-a-cut', 'reader'); } });
      await came('the sender’s endpoint restarted', 'reader entered', () => at(texts.cut2!), 120_000);
      await came('each once', '1 1', () => `${there.held(reader, 'through-a-cut')} ${there.held(reader, 'from-behind-a-cut')}`);

      say('\n**The recipient’s daemon killed at the hand-over.**\n');
      for (let i = 0; i < 5; i++) {
        const text = `killed-${i}`;
        there.hold(reader, true);
        const ref = send(text, 'reader');
        const until = performance.now() + 60_000;
        while (!there.given(reader).includes(text) && performance.now() < until) await delay(i % 2 ? 5 : 1);
        await there.down('SIGKILL');
        there.hold(reader, false);
        there.up();
        await came(`${text}: told as entered`, 'reader entered', () => at(ref), 90_000);
        await came(`${text}: once`, '1', () => String(there.held(reader, text)), 5000);
      }

      say('\n**One message to sessions in different states.**\n');
      await there.close(others.resting!);
      await there.close(others.ended!);
      await there.down();
      const many = send('to-many', 'reader', 'resting', 'ended', 'private');
      say(`The tool said: ${texts['to-many']}\n`);
      await came('before anything is known', 'reader left, resting left, ended left, private left', () => at(many));
      there.must(['access', 'private', 'private'], reader); // its owner's still, who is the sender's too: one member here
      there.must(['retire', 'ended'], reader);
      there.up();
      const only = (alias: string) => told(here.fate(many, writer).filter((r) => r.alias === alias));
      await came('there again: the one at work', 'reader entered', () => only('reader'), 90_000);
      await came('one its owner may still reach', 'private entered', () => only('private'));
      await came('a stopped one', 'resting held/mode', () => only('resting'), 90_000);
      await came('the ended one is told', 'ended undelivered/ended', () => only('ended'));
      await came('told unasked of both that did not arrive', 'yes', () => (here.given(writer).includes('was not delivered') && here.given(writer).includes('is held') ? 'yes' : 'no'));
      say(`fate said:\n\n\`\`\`\n${here.must(['fate', many], writer)}\`\`\`\n`);
      say(`What the sender was given unasked:\n\n\`\`\`\n${here.given(writer).split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { message: { content: string } }).message.content).filter((t) => t.includes('was not delivered') || t.includes('is held')).join('\n---\n')}\n\`\`\`\n`);

      say('\n**A machine that takes nothing.**\n');
      there.must(['daemon', 'policy', '--read-only', 'on']);
      await delay(3000);
      const refused = send('to-read-only', 'reader');
      await came('refused there', 'reader undelivered/read-only', () => at(refused), 90_000);
      there.must(['daemon', 'policy', '--read-only', 'off']);

      say('\n**A burst, and rest.**\n');
      const count = () => there.log(project).filter(({ event }) => event.kind === 'fate').length;
      const were = count();
      const burst = Array.from({ length: 40 }, (_, i) => send(`burst-${i}`, 'reader'));
      await came('all forty', 'reader entered', () => { const seen = new Set(burst.map(at)); return seen.size === 1 ? [...seen][0]! : [...seen].join('|'); }, 180_000);
      const events = there.log(project).filter(({ event }) => event.kind === 'fate').slice(were);
      say(`40 messages: ${events.length} reports, ${events.reduce((n, { line }) => n + line.length + 1, 0)} bytes\n`);
      await delay(5000);
      const size = (m: Machine) => m.log(project).reduce((n, { line }) => n + line.length, 0);
      const quiet = [size(here), size(there), statSync(join(here.env.SMINOS_HOME!, 'fates', `${writer.id}.json`)).mtimeMs].join(' ');
      await delay(30_000);
      await came('at rest nothing is written for 30 s', quiet, () => [size(here), size(there), statSync(join(here.env.SMINOS_HOME!, 'fates', `${writer.id}.json`)).mtimeMs].join(' '), 100);

      say('\n**The recipient’s machine on the sminos before this.**\n');
      await there.down();
      there.source = OLD;
      there.up();
      const older = send('to-an-older', 'reader');
      await came('it arrives there', '1', () => String(there.held(reader, 'to-an-older')), 90_000);
      await delay(5000);
      await came('and the sender is told only that it left', 'reader left', () => at(older));
      there.must(['say', '--to', '@writer', 'an-older-answer'], reader);
      await came('its answer reaches the sender', '1', () => String(here.held(writer, 'an-older-answer')), 90_000);
      say('\n**And the sender’s machine on it, the recipient’s current.**\n');
      await there.down();
      there.source = NEW;
      there.up();
      await here.down();
      here.source = OLD;
      here.up();
      here.must(['say', '--to', '@reader', 'from-an-older'], writer);
      await came('it arrives', '1', () => String(there.held(reader, 'from-an-older')), 90_000);
      there.must(['say', '--to', '@writer', 'to-an-older-sender'], reader);
      await came('an answer beside a report it cannot read arrives', '1', () => String(here.held(writer, 'to-an-older-sender')), 90_000);
    }));
  } catch (error) {
    wrong.push(`The journey ended here, the steps after it not made: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  } finally {
    writeFileSync(join(OUT, 'account.md'), `# What became of a message, ${process.platform}\n\nMAWS ${process.env.RW_MAWS_PIN}, sminos ${process.env.RW_SMINOS_PIN}, the older ${process.env.RW_SMINOS_OLD_PIN}\n\n${account.join('\n')}\n\n${wrong.length ? `Wrong:\n\n${wrong.map((w) => `- ${w}`).join('\n')}` : 'Every step as expected.'}\n`);
  }
  if (wrong.length) throw new Error(wrong.join('\n'));
});
