// The Task Board's barrier (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §14, M5 steps 6 and 7),
// in front of a recording stand-in for the real command: a `task act` is held until the barrier's file exists, each
// held act leaves a line the live run counts, and everything else, the readers and the locator's probe, passes at once
// with its arguments, its standard input and its exit as they were.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const BARRIER = resolve(__dirname, 'sminos-board-barrier.sh');
const scratch: string[] = [];
const children: ChildProcess[] = [];
// every barrier a case started, reaped whether its assertions held or not, before its directory goes
afterEach(async () => {
  await Promise.all(children.splice(0).map((child) => (child.exitCode !== null || child.signalCode !== null ? undefined : new Promise<void>((done) => {
    child.once('exit', () => done());
    child.kill('SIGKILL');
  }))));
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tracked = <T extends ChildProcess>(child: T): T => {
  children.push(child);
  return child;
};

/** A scratch directory with a stand-in `sminos` that records its arguments and standard input, then exits 7. */
function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-barrier-'));
  scratch.push(dir);
  const real = join(dir, 'sminos');
  writeFileSync(real, `#!/bin/sh\nprintf '%s\\n' "$*" >>"${dir}/args"\ncat >>"${dir}/stdin"\necho answered\nexit 7\n`);
  chmodSync(real, 0o755);
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', SMINOS_REAL: real, SMINOS_BARRIER: join(dir, 'open') };
  const read = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
  return { dir, env, read, open: () => writeFileSync(env.SMINOS_BARRIER, '') };
}

const until = async (what: string, check: () => boolean, ms = 5_000) => {
  for (const end = Date.now() + ms; !check(); await new Promise((wake) => setTimeout(wake, 20))) if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
};

describe('the board’s barrier', () => {
  it('holds a `task act` until its file exists, then hands the real command the act’s arguments and input byte for byte', async () => {
    const { env, read, open } = rig();
    const line = '{"v":1,"key":"k","act":"comment","task":"t1","text":"café — 2.0","wake":null}\n';
    const child = tracked(spawn(BARRIER, ['task', 'act'], { env, stdio: ['pipe', 'pipe', 'pipe'] }));
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => void (out += chunk.toString()));
    const exited = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
    child.stdin.end(line);
    await until('the act counted as held', () => read('open.held').split('\n').filter(Boolean).length === 1);
    await new Promise((wake) => setTimeout(wake, 300));
    expect(read('args')).toBe(''); // still held: the real command has not run
    open();
    expect(await exited).toBe(7);
    expect(read('args')).toBe('task act\n');
    expect(read('stdin')).toBe(line);
    expect(out).toBe('answered\n');
    expect(read('open.held').trim()).toBe(String(child.pid));
  });

  it('counts each held act, so two in flight are known to be held before either is released', async () => {
    const { env, read, open } = rig();
    const children = [0, 1].map(() => tracked(spawn(BARRIER, ['task', 'act'], { env, stdio: ['pipe', 'ignore', 'ignore'] })));
    const exited = children.map((child) => new Promise<number | null>((done) => child.once('exit', (code) => done(code))));
    for (const child of children) child.stdin!.end('{}\n');
    await until('both acts held', () => read('open.held').split('\n').filter(Boolean).length === 2);
    expect(read('args')).toBe('');
    open();
    expect(await Promise.all(exited)).toEqual([7, 7]);
    expect(read('args')).toBe('task act\ntask act\n');
  });

  it.each([
    ['the board’s reader', ['task', 'list', '--json']],
    ['one task', ['task', 'show', 't1', '--json']],
    ['the locator’s probe', ['sheet', 'show', '--session', '00000000-0000-4000-8000-000000000000']],
    ['a sheet’s door', ['sheet', 'put']],
  ])('passes %s at once, with its arguments, input and exit', (_what, args) => {
    const { env, read } = rig();
    const ran = spawnSync(BARRIER, args, { env, input: 'in', encoding: 'utf8', timeout: 5_000 });
    expect(ran.status).toBe(7);
    expect(ran.stdout).toBe('answered\n');
    expect(read('args')).toBe(`${args.join(' ')}\n`);
    expect(read('stdin')).toBe('in');
    expect(read('open.held')).toBe('');
  });

  it('gives up a hold that is never released, past SMINOS_BARRIER_MAX, running nothing', () => {
    const { env, read } = rig();
    const ran = spawnSync(BARRIER, ['task', 'act'], { env: { ...env, SMINOS_BARRIER_MAX: '1' }, input: '{}\n', encoding: 'utf8', timeout: 10_000 });
    expect(ran.status).toBe(75);
    expect(ran.stderr).toMatch(/held past 1 s with no release; nothing was run/);
    expect(read('args')).toBe('');
    expect(read('open.held').split('\n').filter(Boolean)).toHaveLength(1);
  });

  it('records the environment it was run with, for every call, owner-only, each call’s replacing the last', () => {
    const { dir, env } = rig();
    const record = join(dir, 'door-env');
    for (const mark of ['first', 'second']) {
      const ran = spawnSync(BARRIER, ['task', 'list', '--json'], { env: { ...env, SMINOS_ENV_RECORD: record, MARK: mark }, input: '', encoding: 'utf8', timeout: 5_000 });
      expect(ran.status).toBe(7);
    }
    const pairs = readFileSync(record, 'utf8').split('\0').filter(Boolean);
    expect(pairs).toContain('MARK=second');
    expect(pairs).not.toContain('MARK=first');
    expect(pairs).toContain(`SMINOS_REAL=${env.SMINOS_REAL}`);
    expect(statSync(record).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir).filter((name) => name.startsWith('door-env.'))).toEqual([]); // no partial file left
  });

  // The Task Board's B3 M5 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, steps 3, 6 and 7): what the
  // door was handed, each call's lines in a file of its own, so the run counts the app's acts and the waker's `tell`s
  it('records each `task act`’s input in a file of its own, owner-only, hands the real command the same bytes, and keeps its answer beside it', () => {
    const { dir, env, read } = rig();
    const record = join(dir, 'door-acts');
    const lines = ['{"v":1,"key":"a","act":"tell","task":"t1","session":"s","keys":["t1.1"]}\n', '{"v":1,"key":"b","act":"done","task":"t2","revision":1,"text":"café","wake":true}\n'];
    for (const line of lines) {
      const ran = spawnSync(BARRIER, ['task', 'act'], { env: { ...env, SMINOS_BARRIER: '', SMINOS_ACT_RECORD: record }, input: line, encoding: 'utf8', timeout: 5_000 });
      expect(ran.status).toBe(7);
      expect(ran.stdout).toBe('answered\n');
    }
    expect(read('stdin')).toBe(lines.join(''));
    const all = readdirSync(dir).filter((name) => name.startsWith('door-acts.'));
    const files = all.filter((name) => /^door-acts\.[0-9]+\.[0-9]+$/.test(name));
    expect(files, 'one file a call, by its second and its pid').toHaveLength(2);
    expect(all.sort(), 'and its answer beside it; no partial file left').toEqual([...files, ...files.map((name) => `${name}.answer`)].sort());
    expect(files.map((name) => readFileSync(join(dir, name), 'utf8')).sort()).toEqual([...lines].sort());
    for (const name of files) expect(readFileSync(join(dir, `${name}.answer`), 'utf8')).toBe('answered\n');
    for (const name of all) expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
  });

  it('records no reader’s input, and nothing without SMINOS_ACT_RECORD', () => {
    const { dir, env } = rig();
    const record = join(dir, 'door-acts');
    expect(spawnSync(BARRIER, ['task', 'waiting', '--json'], { env: { ...env, SMINOS_BARRIER: '', SMINOS_ACT_RECORD: record }, input: 'in', encoding: 'utf8', timeout: 5_000 }).status).toBe(7);
    expect(spawnSync(BARRIER, ['task', 'act'], { env: { ...env, SMINOS_BARRIER: '' }, input: '{}\n', encoding: 'utf8', timeout: 5_000 }).status).toBe(7);
    expect(readdirSync(dir).filter((name) => name.startsWith('door-acts'))).toEqual([]);
  });

  it('holds an act before it records it, so a held act is recorded once it is released', async () => {
    const { dir, env, read, open } = rig();
    const record = join(dir, 'door-acts');
    const child = tracked(spawn(BARRIER, ['task', 'act'], { env: { ...env, SMINOS_ACT_RECORD: record }, stdio: ['pipe', 'ignore', 'ignore'] }));
    const exited = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
    child.stdin!.end('{"act":"done"}\n');
    await until('the act held', () => read('open.held').split('\n').filter(Boolean).length === 1);
    expect(readdirSync(dir).filter((name) => name.startsWith('door-acts'))).toEqual([]);
    open();
    expect(await exited).toBe(7);
    expect(readdirSync(dir).filter((name) => /^door-acts\.[0-9]+\.[0-9]+$/.test(name))).toEqual([expect.stringMatching(new RegExp(`^door-acts\\.[0-9]+\\.${child.pid}$`))]);
  });

  it('holds nothing without SMINOS_BARRIER', () => {
    const { env, read } = rig();
    const ran = spawnSync(BARRIER, ['task', 'act'], { env: { ...env, SMINOS_BARRIER: '' }, input: '{}\n', encoding: 'utf8', timeout: 5_000 });
    expect(ran.status).toBe(7);
    expect(read('args')).toBe('task act\n');
    expect(read('open.held')).toBe('');
  });
});
