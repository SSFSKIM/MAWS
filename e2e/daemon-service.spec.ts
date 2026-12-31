// What another Mac does over SSH for a machine that is a Mac (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-
// update-design.md, "A silent machine that is linked over SSH"), against the real launchd: the look tells a service that
// runs, hangs, was stopped, ends each time, isn't loaded and isn't there apart, and Start and Restart act once, also when
// two people press at once. The scripts are the product's own (src/main/upkeep/), run by /bin/sh with a bare environment as
// an SSH login gives them; ssh itself is not in it.
//
// They name the service by its one fixed label, so this installs the build's `mawsd` as the account's own, with the default
// profile. It is therefore for a Mac that has never had MAWS: CI alone, never the mini's home instance, and refused where
// the account has a profile, a unit or a `mawsd` already. That label takes a packaged build alone, so this is a part of
// `pnpm e2e:daemon-unit:packaged` (the hosted packaged job), on the app that names. The group's sweep knows only the e2e labels, so what is made here is removed here.
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { lookAt, type LookFor } from '../src/main/upkeep/look';
import { ACT_MS, readActed, serviceScript, type ServiceAct } from '../src/main/upkeep/service';
import { localSession } from '../src/main/ssh-add/session.fake';
import { ciRefusal, homeInstanceRefusal, OWNER_UNIT_LABEL } from './support/daemon-unit-guard.mjs';
import { REPO_ROOT } from './support/launch';
import { killScratchProcesses } from './support/processes';
import { packagedProgram } from './support/unit-daemon';

const ON = process.env.MAWS_DAEMON_UNIT_E2E === '1';
test.skip(!ON, 'runs under pnpm e2e:daemon-unit:packaged (MAWS_DAEMON_UNIT_E2E=1), in CI only');
test.skip(process.platform !== 'darwin', 'launchd is macOS’s');

const HOME = homedir();
const TARGET = `gui/${process.getuid?.() ?? -1}/${OWNER_UNIT_LABEL}`;
const PROFILE = join(HOME, 'Library', 'Application Support', 'MAWS');
const PLIST = join(HOME, 'Library', 'LaunchAgents', `${OWNER_UNIT_LABEL}.plist`);
const LINKS = ['mawsd', 'maws'].map((name) => join(HOME, '.local', 'bin', name));
const PACKAGED = process.env.MAWS_RENDER_HOST_EXECUTABLE ? resolve(REPO_ROOT, process.env.MAWS_RENDER_HOST_EXECUTABLE) : null;
test.skip(PACKAGED === null, 'pnpm e2e:daemon-unit:packaged names the packaged binary (MAWS_RENDER_HOST_EXECUTABLE)');

const launchctl = (...args: string[]) => spawnSync('launchctl', args, { encoding: 'utf8' });
const there = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
/** launchd's own words for the job; `runs`: how often it has started it. */
function job(): { pid: number | null; runs: number } | null {
  const printed = launchctl('print', TARGET);
  if (printed.status !== 0) return null;
  const number = (line: RegExp) => { const read = line.exec(printed.stdout); return read === null ? null : Number(read[1]); };
  return { pid: number(/^\s*pid = (\d+)$/m), runs: number(/^\s*runs = (\d+)$/m) ?? -1 };
}

test.beforeAll(() => {
  const refusal = ciRefusal(process.env) ?? homeInstanceRefusal(process.env, launchctl('print', TARGET).status === 0);
  if (refusal !== null) throw new Error(refusal);
  const has = [PROFILE, PLIST, ...LINKS].filter(there);
  if (has.length > 0) throw new Error(`refused: this account has had MAWS (${has.join(', ')}); nothing was touched`);
});

test('packaged: a Mac’s service over SSH: the look tells launchd’s states apart, and Start and Restart act once when two press', async () => {
  test.setTimeout(420_000);
  expect(existsSync(PACKAGED!), `MAWS_RENDER_HOST_EXECUTABLE exists: ${PACKAGED} (pnpm build:app)`).toBe(true);
  const program = packagedProgram(PACKAGED!);
  const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.MAWS_USER_DATA;
  delete env.MAWS_MAWSD_LABEL;
  const cli = (...args: string[]) => {
    const ran = spawnSync(program.runtime, [program.entry, ...args], { encoding: 'utf8', env, timeout: 60_000 });
    expect(ran.status, `mawsd ${args.join(' ')}: ${ran.stdout}${ran.stderr}`).toBe(0);
  };
  const session = localSession({ HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', SHELL: '/bin/zsh' });
  const clock = { now: Date.now, sleep: (ms: number) => new Promise<void>((done) => setTimeout(done, ms)) };
  const pids = new Set<number>();
  const settles = async (message: string, holds: (now: NonNullable<ReturnType<typeof job>>) => boolean) => {
    await expect.poll(() => { const now = job(); return now !== null && holds(now); }, { timeout: 60_000, message }).toBe(true);
    const now = job()!;
    if (now.pid !== null) pids.add(now.pid);
    return now;
  };
  let leftover: unknown = null;
  try {
    cli('install');
    const first = await settles('launchd starts mawsd at load', ({ pid }) => pid !== null);
    const identity = join(PROFILE, 'machine.json');
    await expect.poll(() => existsSync(identity), { timeout: 30_000, message: 'mawsd names its machine' }).toBe(true);
    // the key a machine of an org has, with its ledger (a mawsd moves a key without one aside); nothing here enrolls
    const keyFile = join(PROFILE, 'mawsd', 'endpoint', 'machine-key.json');
    if (!existsSync(keyFile)) {
      mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
      const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
      writeFileSync(keyFile, JSON.stringify({ version: 1, keyId: 'e2e-key-of-this-mac', jwk, created: new Date().toISOString() }), { mode: 0o600 });
      writeFileSync(join(dirname(keyFile), 'grants.json'), JSON.stringify({ version: 1, heldKeys: [], grants: {}, highWater: {} }), { mode: 0o600 });
    }
    const asked: LookFor = {
      ref: (JSON.parse(readFileSync(identity, 'utf8')) as { ref: string }).ref,
      keys: ['another-key-of-it', (JSON.parse(readFileSync(keyFile, 'utf8')) as { keyId: string }).keyId],
      app: null,
    };
    const look = () => lookAt(session, asked, clock);
    const press = async (act: ServiceAct, who: Pick<LookFor, 'ref' | 'keys'> = asked) => {
      const ran = await session.run({ script: serviceScript('darwin', who, act) }, { timeoutMs: ACT_MS });
      return readActed(ran.stdout) ?? `nothing: exit ${ran.code} ${ran.stderr}`;
    };

    // it runs and answers: nothing to press, and a start changes nothing
    const well = await look();
    expect(well).toMatchObject({ found: { is: 'runs' }, press: null, platform: 'darwin' });
    expect(well.process).toMatch(new RegExp(`^${first.pid}@`));
    expect(await press({ act: 'start' })).toBe('runs');
    expect(job()).toEqual(first);

    // it hangs: named as such, and the lines for another machine, key or process leave it alone
    process.kill(first.pid!, 'SIGSTOP');
    const hung = await look();
    expect(hung).toMatchObject({ found: { is: 'no-answer' }, press: 'restart', process: well.process });
    const restart: ServiceAct = { act: 'restart', process: hung.process! };
    expect(await press(restart, { ...asked, ref: 'AnotherMachineRef00000' })).toBe('another-ref');
    expect(await press(restart, { ...asked, keys: ['another-key-of-it'] })).toBe('another-key');
    expect(await press({ act: 'restart', process: `${first.pid}@Mon_Jan__1_00_00_00_2001` })).toBe('another');
    expect(job()).toEqual(first);

    // two press Restart at once: one restart (the other waited, or gave up waiting)
    const restarts = await Promise.all([press(restart), press(restart)]);
    expect(restarts.filter((did) => did === 'started'), restarts.join(', ')).toHaveLength(1);
    expect(restarts.filter((did) => did === 'another' || did === 'busy'), restarts.join(', ')).toHaveLength(1);
    const second = await settles('the restart gives another mawsd', ({ pid }) => pid !== null && pid !== first.pid);
    expect(await press(restart), 'a line said again finds another process').toBe('another');
    expect((await look()).found).toEqual({ is: 'runs' });
    expect(job()).toEqual(second);
    expect(second.runs).toBe(first.runs + 1);

    // it was stopped, and launchd leaves it: two press Start at once, one start
    expect(launchctl('kill', 'SIGTERM', TARGET).status).toBe(0);
    await settles('a mawsd told to end stays ended', ({ pid }) => pid === null);
    expect(await look()).toMatchObject({ found: { is: 'stopped', failing: false }, press: 'start', process: null });
    expect(await press(restart), 'no restart of one that is gone').toBe('another');
    const starts = await Promise.all([press({ act: 'start' }), press({ act: 'start' })]);
    expect(starts, starts.join(', ')).toContain('started');
    expect(starts.every((did) => did === 'started' || did === 'runs'), starts.join(', ')).toBe(true);
    const third = await settles('the start gives a mawsd', ({ pid }) => pid !== null);
    expect((await look()).found).toEqual({ is: 'runs' });
    expect(job()).toEqual(third);
    expect(third.runs).toBe(second.runs + 1);

    // loaded no more, its file still there: nothing to press
    launchctl('bootout', TARGET);
    await expect.poll(job, { timeout: 15_000, message: 'booted out' }).toBeNull();
    expect(await look()).toMatchObject({ found: { is: 'untold', why: 'not-loaded' }, press: null });

    // it ends each time it is started
    const fails = spawnSync('plutil', ['-replace', 'ProgramArguments', '-json', '["/bin/sh","-c","exit 3"]', PLIST], { encoding: 'utf8' });
    expect(fails.status, fails.stderr).toBe(0);
    await expect.poll(() => launchctl('bootstrap', TARGET.slice(0, TARGET.lastIndexOf('/')), PLIST).status, { timeout: 15_000, message: 'loaded again' }).toBe(0);
    await settles('it ended', ({ pid, runs }) => pid === null && runs > 0);
    expect(await look()).toMatchObject({ found: { is: 'stopped', failing: true }, press: 'start' });

    // no service at all
    cli('uninstall');
    expect(await look()).toMatchObject({ found: { is: 'untold', why: 'no-service' }, press: null });
  } finally {
    console.log(launchctl('print', TARGET).stdout); // what launchd said last, for a run that failed
    launchctl('bootout', TARGET);
    await killScratchProcesses(PROFILE, pids).catch((error: unknown) => (leftover = error));
    for (const path of [PLIST, ...LINKS, PROFILE]) rmSync(path, { recursive: true, force: true });
  }
  if (leftover !== null) throw leftover;
});
