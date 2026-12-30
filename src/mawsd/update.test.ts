// `mawsd install --update` (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "Update"): what
// was confirmed on another Mac is compared on the machine, under the install lock and again directly before the flip.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UPDATE_LASTS_MS, UPDATE_ROOM_BYTES, type Confirmed } from '@shared/daemon/confirmed';
import type { MachineRef } from '@shared/machine/ref';
import { fakePack, fakeSha, packProgram } from '../../test/support/fake-pack';
import { FakeManagers } from '../../test/support/fake-units';
import { MemoryLock } from '../../test/support/memory-lock';
import { runCli, type CliDeps } from './cli';
import type { FileLock } from './file-lock';
import { installDaemon, wrapperPath, type InstallDeps } from './install';

const REF = 'r'.repeat(22) as MachineRef;
const KEY = 'key-of-the-machine';
const UNIT = 'mawsd.service';
const [OLD, NEW, THIRD] = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'] as const;
const ORDER = { [OLD]: 1, [NEW]: 2, [THIRD]: 3 };
const name = (commit: string) => `0.0.0-${commit}`;

let home: string;
let managers: FakeManagers;
let memory: MemoryLock;
let clock: number;
let free: number;
let runs: string | null; // the release whose files the unit's main process has open
const profile = () => join(home, '.config', 'MAWS');
const root = () => join(home, '.local/share/maws/mawsd');
const current = () => readlinkSync(join(root(), 'current')).replace('releases/', '');
const releases = () => readdirSync(join(root(), 'releases')).sort();
const pack = (commit: string) => packProgram(fakePack(join(home, 'packs', commit), commit, { identity: { order: ORDER[commit as typeof OLD] } }));
const deps = (over: Partial<InstallDeps> = {}): InstallDeps => ({
  platform: 'linux', home, env: {}, uid: 501, user: 'u', sleep: async () => {}, lock: memory.lock, now: () => clock, free: () => free,
  exeOf: () => (runs === null ? null : join(root(), 'releases', runs, 'runtime/bin/node')),
  run: (command, args, options) => {
    const ran = managers.run(command, args, options);
    if (command === 'systemctl' && ran.status === 0 && (args[1] === 'restart' || args[1] === 'enable' || args[1] === 'start')) start(current());
    return ran;
  },
  ...over,
});
function start(release: string | null): void {
  runs = release;
  if (release === null) managers.active.delete(UNIT);
  else managers.begin(UNIT);
}
const identity = (ref = REF, key = KEY) => {
  mkdirSync(join(profile(), 'mawsd', 'endpoint'), { recursive: true, mode: 0o700 });
  writeFileSync(join(profile(), 'machine.json'), JSON.stringify({ version: 1, ref, mintedAt: '2026-12-01T00:00:00.000Z' }));
  writeFileSync(join(profile(), 'mawsd', 'endpoint', 'machine-key.json'), JSON.stringify({ version: 1, keyId: key, jwk: { d: 'secret' }, created: '2026-12-01T00:00:00.000Z' }));
};
const confirmed = (over: Partial<Confirmed> = {}): Confirmed => ({ ref: REF, key: KEY, ran: name(OLD), asked: fakeSha(NEW), ...over });
const update = (over: Partial<Confirmed> = {}, commit: string = NEW, with_: Partial<InstallDeps> = {}) =>
  installDaemon({ profileDir: profile(), label: 'dev.maws.mawsd', program: pack(commit), ifNewer: true, unprivileged: true, confirmed: confirmed({ asked: fakeSha(commit), ...over }) }, deps(with_));
const refused = (reason: string, more: object = {}) => expect.objectContaining({ name: 'InstallRefusal', reason, ...more });

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'maws-up-'));
  managers = new FakeManagers();
  memory = new MemoryLock();
  clock = 1_000_000;
  free = 10 * UPDATE_ROOM_BYTES;
  runs = null;
  identity();
  await installDaemon({ profileDir: profile(), label: 'dev.maws.mawsd', program: pack(OLD) }, deps());
  managers.calls.length = 0;
});
afterEach(() => rmSync(home, { recursive: true, force: true }));
const untouched = () => {
  expect(current()).toBe(name(OLD));
  expect(releases()).toEqual([name(OLD)]);
  expect(managers.changes()).toEqual([]);
};

describe('what was confirmed is what is there', () => {
  it('flips and restarts once', async () => {
    await expect(update()).resolves.toMatchObject({ change: 'updated', release: { release: name(NEW), previous: name(OLD), flipped: true } });
    expect(managers.changes()).toEqual([`systemctl --user restart ${UNIT}`]);
    expect(runs).toBe(name(NEW));
  });
  it('a machine whose MAWS isn’t running is told by its current release, and started on the new one', async () => {
    start(null);
    await expect(update()).resolves.toMatchObject({ release: { release: name(NEW), flipped: true } });
    expect(managers.changes()).toEqual([`systemctl --user enable --now ${UNIT}`]);
  });
});

describe('another one is refused `changed`, with nothing touched', () => {
  it.each([
    ['another ref', { ref: 'x'.repeat(22) as MachineRef }, 'ref'],
    ['the same ref under another key', { key: 'another' }, 'key'],
    ['another build that runs', { ran: name(THIRD) }, 'build'],
    ['a build where none was', { ran: null }, 'build'],
  ] as const)('%s', async (_, over, what) => {
    await expect(update(over)).rejects.toEqual(refused('changed', { what }));
    untouched();
  });
  it('a machine with no key, or none that can be read, is not the one', async () => {
    writeFileSync(join(profile(), 'mawsd', 'endpoint', 'machine-key.json'), '{');
    await expect(update()).rejects.toEqual(refused('changed', { what: 'key' }));
    rmSync(join(profile(), 'mawsd', 'endpoint', 'machine-key.json'));
    await expect(update()).rejects.toEqual(refused('changed', { what: 'key' }));
    untouched();
  });
  it('knows its own release by its real path, where the home is reached through a link', async () => {
    const real = join(realpathSync(root()), 'releases', name(OLD), 'runtime/bin/node');
    const link = `${home}-link`;
    symlinkSync(home, link);
    home = link;
    try {
      const { release } = await update({}, NEW, { exeOf: () => real });
      expect(release).toMatchObject({ flipped: true, previous: name(OLD) });
    } finally {
      home = realpathSync(link);
      rmSync(link);
    }
  });
  it('a process that runs from no release of ours is another build', async () => {
    await expect(update({}, NEW, { exeOf: () => '/usr/bin/node' })).rejects.toEqual(refused('changed', { what: 'build' }));
    untouched();
  });
  it.each(['ref', 'key', 'build'] as const)('the %s that changes while the release is copied: looked at again directly before the flip', async (what) => {
    // the room is asked for after the copy, in the step of the flip
    const during = () => (what === 'ref' ? identity('y'.repeat(22) as MachineRef) : what === 'key' ? identity(REF, 'new-key') : start(name(THIRD)), free);
    await expect(update({}, NEW, { free: during })).rejects.toEqual(refused('changed', { what }));
    untouched();
  });
  it('the key that changes while the lock is waited for', async () => {
    const lock: FileLock = async () => (identity(REF, 'new-key'), () => {});
    await expect(update({}, NEW, { lock })).rejects.toEqual(refused('changed', { what: 'key' }));
    untouched();
  });
});

describe('two people', () => {
  it('two updates to one build at once: the service restarts once, and the second is told it is up to date', async () => {
    const [first, second] = await Promise.all([update(), update()]);
    expect(first).toMatchObject({ change: 'updated', release: { flipped: true } });
    expect(second).toMatchObject({ change: 'unchanged', release: { release: name(NEW), flipped: false } });
    expect(managers.changes()).toEqual([`systemctl --user restart ${UNIT}`]);
  });
  it('two updates to different builds: the second is refused, the first runs', async () => {
    const [first, second] = await Promise.allSettled([update(), update({}, THIRD)]);
    expect(first.status).toBe('fulfilled');
    expect(second).toEqual({ status: 'rejected', reason: refused('changed', { what: 'build' }) });
    expect(current()).toBe(name(NEW));
  });
});

describe('broken off, and completed by the next', () => {
  // what a kill between the flip and the restart leaves
  const flipped = async () => {
    cpSync(join(home, 'packs', NEW, name(NEW)), join(root(), 'releases', name(NEW)), { recursive: true });
    rmSync(join(root(), 'current'));
    (await import('node:fs')).symlinkSync(join('releases', name(NEW)), join(root(), 'current'));
  };
  it('it lies there and the old one runs: restarted onto it', async () => {
    pack(NEW);
    await flipped();
    await expect(update()).resolves.toMatchObject({ change: 'updated', release: { release: name(NEW), flipped: false } });
    expect(managers.changes()).toEqual([`systemctl --user restart ${UNIT}`]);
  });
  it('its restart fails with the old one stopped: what is started then is the new one, so it is done', async () => {
    pack(NEW);
    await flipped();
    const run: InstallDeps['run'] = (command, args, options) => {
      if (args[1] !== 'restart') return deps().run(command, args, options);
      start(null);
      return { status: 1, stdout: '', stderr: 'Job for mawsd.service failed' };
    };
    await expect(update({}, NEW, { run })).resolves.toMatchObject({ change: 'updated', release: { release: name(NEW), flipped: false } });
    expect(runs).toBe(name(NEW));
    expect(managers.changes()).toEqual([`systemctl --user start ${UNIT}`]);
  });
  it('it lies there and nothing runs: started', async () => {
    pack(NEW);
    await flipped();
    start(null);
    await expect(update()).resolves.toMatchObject({ change: 'loaded', release: { release: name(NEW) } });
    expect(managers.changes()).toEqual([`systemctl --user enable --now ${UNIT}`]);
  });
  it('from the release that lies there itself, with nothing copied', async () => {
    pack(NEW);
    await flipped();
    const program = packProgram(join(root(), 'current'));
    await expect(installDaemon({ profileDir: profile(), label: 'dev.maws.mawsd', program, ifNewer: true, unprivileged: true, confirmed: confirmed() }, deps())).resolves.toMatchObject({ change: 'updated' });
    expect(runs).toBe(name(NEW));
  });
  it.each<[string, () => void, string]>([
    ['the room went', () => void (free = 0), 'no-room'],
    ['its key is another', () => identity(REF, 'another'), 'changed'],
    ['another build was started', () => start(name(THIRD)), 'changed'],
    ['its unit is another profile’s', () => void (managers.unitLines = 'user_manager=yes\nunit_load=loaded\nunit_environment=MAWS_USER_DATA=/srv/other\n'), 'other-profile'],
  ])('goes through the last look too: %s after the first', async (_, meanwhile, reason) => {
    pack(NEW);
    pack(THIRD);
    await flipped();
    let asked = 0;
    const run: InstallDeps['run'] = (command, args, options) => {
      if (command === 'sh' && (asked += 1) === 1) meanwhile(); // the unit is read between the two looks
      return deps().run(command, args, options);
    };
    await expect(update({}, NEW, { run })).rejects.toEqual(refused(reason));
    expect(managers.changes()).toEqual([]);
    expect(current()).toBe(name(NEW));
  });
  it('that somebody else started meanwhile is up to date', async () => {
    pack(NEW);
    await flipped();
    const run: InstallDeps['run'] = (command, args, options) => (command === 'sh' && start(name(NEW)), deps().run(command, args, options));
    await expect(update({}, NEW, { run })).resolves.toMatchObject({ change: 'unchanged' });
    expect(managers.changes()).toEqual([]);
  });
  it('its own unit file written and not yet read by the manager: read again, then judged as ever', async () => {
    const line = 'unit_unreadable=NeedDaemonReload yes (its files changed since they were loaded)';
    const facts = (more: string) => `user_manager=yes\nunit_load=loaded\nunit_environment=MAWS_USER_DATA=${profile()}\n${more}\n`;
    managers.unitLines = facts(line);
    const run: InstallDeps['run'] = (command, args, options) => {
      if (command === 'systemctl' && args[1] === 'daemon-reload') managers.unitLines = facts('');
      return deps().run(command, args, options);
    };
    await expect(update({}, NEW, { run })).resolves.toMatchObject({ change: 'updated' });
    // one that isn't ours stays unread
    managers.unitLines = facts(line);
    managers.calls.length = 0;
    writeFileSync(join(home, '.config/systemd/user', UNIT), '[Service]\nExecStart=/opt/other\n');
    await expect(update({ ran: name(NEW) }, THIRD, { run })).rejects.toEqual(refused('other-profile'));
    expect(managers.changes()).toEqual([]);
  });
});

describe('it ends or it never will', () => {
  it('and it began when the machine began to wait for the last piece, whatever the unpacking took', async () => {
    let up = 5_000;
    const spent = (s: number, over: Partial<InstallDeps> = {}) =>
      installDaemon({ profileDir: profile(), label: 'dev.maws.mawsd', program: pack(NEW), ifNewer: true, unprivileged: true, confirmed: confirmed(), since: up - s }, deps({ uptime: () => up, ...over }));
    await expect(spent(UPDATE_LASTS_MS / 1_000 + 1)).rejects.toEqual(refused('late'));
    untouched();
    const waits: FileLock = async () => ((up += 200), () => {});
    await expect(spent(UPDATE_LASTS_MS / 1_000 - 100, { lock: waits })).rejects.toEqual(refused('late'));
    untouched();
    // its own running alone counts, read anew at each look: neither a clock that is set, nor a word that is gone by the second
    await expect(spent(UPDATE_LASTS_MS / 1_000 - 100, { free: () => ((up += 60), free) })).rejects.toEqual(refused('late'));
    untouched();
    for (const lost of [null, Number.NaN, 3]) {
      let told: number | null = 5_000;
      await expect(spent(100, { uptime: () => told, free: () => ((told = lost), free) })).rejects.toEqual(refused('late'));
      untouched();
      up = 5_000;
    }
    up = 100; // the machine was started anew: what it waited then is nothing to go by
    await expect(spent(-50)).rejects.toEqual(refused('late'));
    up = 5_000;
    const set: FileLock = async () => ((clock += 2 * UPDATE_LASTS_MS), () => {}); // the clock is set forward meanwhile
    await expect(spent(100, { lock: set })).resolves.toMatchObject({ change: 'updated' });
  });
  it('nothing is flipped once ten minutes have passed since it began, the wait for the lock and the copy included', async () => {
    const waits: FileLock = async () => ((clock += UPDATE_LASTS_MS + 1), () => {});
    await expect(update({}, NEW, { lock: waits })).rejects.toEqual(refused('late'));
    untouched();
    const copies = () => ((clock += UPDATE_LASTS_MS + 1), free);
    await expect(update({}, NEW, { free: copies })).rejects.toEqual(refused('late'));
    untouched();
    const justInTime = () => ((clock += UPDATE_LASTS_MS / 2 - 1_000), free); // asked for two directories
    await expect(update({}, NEW, { free: justInTime })).resolves.toMatchObject({ change: 'updated' });
  });
});

describe('a restart that takes the service manager long', () => {
  const RESTART = `systemctl --user restart ${UNIT}`;
  it('is waited for as long as it may stop one that hangs, and start the next', async () => {
    await update();
    expect(managers.bounds.get(RESTART)).toBeGreaterThanOrEqual(180_000);
    start(null);
    await update({ ran: name(NEW) }, THIRD);
    expect(managers.bounds.get(`systemctl --user enable --now ${UNIT}`)).toBeGreaterThanOrEqual(180_000);
  });
  it('and is under way still: nothing is put back beneath it, and that is what it says', async () => {
    managers.script(RESTART, { status: null });
    managers.jobs.set(UNIT, 77);
    await expect(update()).rejects.toMatchObject({ name: 'UnderWayError' });
    expect(current()).toBe(name(NEW));
    expect(managers.changes()).toEqual([RESTART]);
  });
  // the client of the service manager ends with `status`, and `meanwhile` is what became of the service by then
  const ends = (status: number | null, meanwhile: () => void): Partial<InstallDeps> => ({
    run: (command, args, options) => {
      if ([command, ...args].join(' ') !== RESTART) return deps().run(command, args, options);
      managers.run(command, args, options); // recorded
      meanwhile();
      return { status, stdout: '', stderr: 'Job for mawsd.service failed' };
    },
  });
  it('and ended as the wait for it did: it is done, by another process that runs', async () => {
    await expect(update({}, NEW, ends(null, () => start(current())))).resolves.toMatchObject({ change: 'updated' });
    expect(current()).toBe(name(NEW));
  });
  it('and whose client was ended before it asked: the process of before runs on, so nothing was restarted', async () => {
    const [pid, release] = [managers.pids.get(UNIT)!, runs];
    const undone = () => (managers.pids.set(UNIT, pid), void (runs = release));
    await expect(update({}, NEW, ends(null, undone))).rejects.toMatchObject({ name: 'UnitError' });
    expect(current()).toBe(name(OLD));
    expect(managers.changes()).toEqual([RESTART]);
  });

  describe('that failed with the old one stopped already', () => {
    const START = `systemctl --user start ${UNIT}`;
    const stopped = () => start(null);
    it('the old one is started again, on its own release, and that it runs is looked at after a while', async () => {
      const slept: number[] = [];
      await expect(update({}, NEW, { ...ends(1, stopped), sleep: async (ms) => void slept.push(ms) })).rejects.toMatchObject({ name: 'UnitError', message: expect.stringContaining('Job for mawsd.service failed') });
      expect([current(), runs]).toEqual([name(OLD), name(OLD)]);
      expect(managers.changes()).toEqual([RESTART, START]);
      expect(slept.reduce((all, ms) => all + ms, 0)).toBeGreaterThanOrEqual(1_000);
    });
    it('and doesn’t start: MAWS doesn’t run there', async () => {
      managers.script(START, { status: 1, stderr: 'no' });
      await expect(update({}, NEW, ends(1, stopped))).rejects.toMatchObject({ name: 'NotRunningError' });
      expect(current()).toBe(name(OLD));
    });
    it.each<[string, (looks: number) => void, string]>([
      ['ends: MAWS doesn’t run there', () => start(null), 'NotRunningError'],
      ['ends, and the next one stays: the old one runs', (looks) => looks === 1 && start(name(OLD)), 'UnitError'],
      ['ends each time: nobody can say yet', () => start(name(OLD)), 'UnderWayError'],
    ])('and starts and %s', async (_, meanwhile, says) => {
      let looks = 0;
      await expect(update({}, NEW, { ...ends(1, stopped), sleep: async () => meanwhile((looks += 1)) })).rejects.toMatchObject({ name: says });
    });
    it('and whose start takes long too: nobody can say yet', async () => {
      managers.script(START, { status: null });
      const run: InstallDeps['run'] = (command, args, options) => (args[1] === 'start' && managers.jobs.set(UNIT, 78), ends(1, stopped).run!(command, args, options));
      await expect(update({}, NEW, { run })).rejects.toMatchObject({ name: 'UnderWayError' });
    });
    it('and what runs can’t be told: it isn’t said', async () => {
      const run: InstallDeps['run'] = (command, args, options) => {
        if (args.includes('MainPID') && managers.calls.includes(RESTART)) return { status: 1, stdout: '', stderr: 'Failed to connect to bus' };
        return ends(1, stopped).run!(command, args, options);
      };
      await expect(update({}, NEW, { run })).rejects.toMatchObject({ name: 'UnderWayError' });
    });
  });
  it('one that didn’t run before and doesn’t start: MAWS doesn’t run there, and nobody starts the old one', async () => {
    start(null);
    managers.script(`systemctl --user enable --now ${UNIT}`, { status: 1, stderr: 'Job for mawsd.service failed' });
    await expect(update()).rejects.toMatchObject({ name: 'NotRunningError' });
    expect(current()).toBe(name(OLD));
    expect(managers.changes()).toEqual([`systemctl --user enable --now ${UNIT}`]);
  });
  it('that the manager refused is put back, as ever', async () => {
    managers.script(RESTART, { status: 1, stderr: 'Job for mawsd.service failed' });
    await expect(update()).rejects.toMatchObject({ name: 'UnitError' });
    expect(current()).toBe(name(OLD));
  });
});

describe('a full disk', () => {
  it('too little left beside the copy: the old build runs on, and the copy is gone', async () => {
    free = UPDATE_ROOM_BYTES - 1;
    await expect(update()).rejects.toEqual(refused('no-room'));
    untouched();
    expect(readdirSync(join(root(), 'releases'))).toEqual([name(OLD)]);
  });
  it.skipIf(process.getuid?.() === 0).each([['no room is left', () => UPDATE_ROOM_BYTES - 1, refused('no-room')], ['there is room', () => UPDATE_ROOM_BYTES, expect.objectContaining({ message: expect.stringMatching(/EACCES|EPERM|permission/i) })]])('a copy that failed, and %s: told by the room, for Node says EIO of a full disk', async (_, left, error) => {
    const program = pack(NEW);
    writeFileSync(join(home, 'packs', NEW, name(NEW), 'zz-unreadable'), '', { mode: 0 }); // what a copy fails on
    let staged = false;
    const free = () => ((staged ||= readdirSync(join(root(), 'releases')).some((each) => each.startsWith('.'))), left());
    await expect(installDaemon({ profileDir: profile(), label: 'dev.maws.mawsd', program, ifNewer: true, unprivileged: true, confirmed: confirmed() }, deps({ free }))).rejects.toEqual(error);
    expect(staged).toBe(true); // asked before what was copied goes, and gives its room back
    untouched();
    expect(readdirSync(join(root(), 'releases'))).toEqual([name(OLD)]);
  });
});

describe('the command', () => {
  const cli = async (args: string[], commit = NEW) => {
    let out = '';
    const program = pack(commit);
    const full: CliDeps = {
      ...deps(), out: (text) => void (out += text), err: () => {}, cwd: home, now: () => clock, build: 'b', self: program, installLock: memory.lock,
      stdin: { isTTY: false, read: async () => '', prompt: async () => '' },
    };
    const code = await runCli(['--profile', profile(), '--label', 'dev.maws.mawsd', 'install', '--json', '--unprivileged', '--if-newer', ...args], full);
    return { code, said: out === '' ? null : (JSON.parse(out) as Record<string, unknown>) };
  };
  it('answers what it did, what it didn’t and why, as values', async () => {
    expect(await cli(['--update', JSON.stringify(confirmed({ key: 'other' }))])).toMatchObject({ code: 1, said: { ok: false, reason: 'changed', what: 'key' } });
    expect(await cli(['--update', JSON.stringify(confirmed({ ran: name(THIRD) }))])).toMatchObject({ code: 1, said: { ok: false, reason: 'changed', what: 'build', there: name(OLD) } });
    managers.script(`systemctl --user restart ${UNIT}`, { status: null });
    managers.jobs.set(UNIT, 77);
    expect(await cli(['--update', JSON.stringify(confirmed())])).toMatchObject({ code: 1, said: { ok: false, reason: 'under-way' } });
    managers.jobs.clear();
    start(null);
    managers.script(`systemctl --user enable --now ${UNIT}`, { status: 1 });
    expect(await cli(['--update', JSON.stringify(confirmed())])).toMatchObject({ code: 1, said: { ok: false, reason: 'not-running' } });
    start(name(OLD));
    expect(await cli(['--update', JSON.stringify(confirmed())])).toMatchObject({ code: 0, said: { ok: true, change: 'same', unit: { change: 'updated' } } });
    expect(await cli(['--update', JSON.stringify(confirmed())])).toMatchObject({ code: 0, said: { ok: true, change: 'same', unit: { change: 'unchanged' } } });
  });
  it('takes since when the machine waits, in seconds of its own running', async () => {
    const up = Number(existsSync('/proc/uptime') ? Number.parseInt(readFileSync('/proc/uptime', 'utf8'), 10) : 0);
    expect(await cli(['--update', JSON.stringify(confirmed()), '--since', 'soon'])).toMatchObject({ code: 1, said: null });
    if (up > 2 * (UPDATE_LASTS_MS / 1_000)) expect(await cli(['--update', JSON.stringify(confirmed()), '--since', String(up - 700)])).toMatchObject({ code: 1, said: { reason: 'late' } });
    untouched();
  });
  it('takes nothing that isn’t what was confirmed, nor a build that isn’t the one it brings', async () => {
    expect(await cli(['--update', '{"ref":"x"}'])).toMatchObject({ code: 1, said: null });
    expect(await cli(['--update', JSON.stringify(confirmed({ asked: fakeSha(THIRD) }))])).toMatchObject({ code: 1, said: { ok: false, reason: 'failed' } });
    untouched();
  });
  it('a disk that filled up in the middle is told as that', async () => {
    const full = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    const throws = { ...deps(), free: () => { throw full; } };
    await expect(update({}, NEW, throws)).rejects.toEqual(refused('no-room'));
    untouched();
  });
});

it('the wrapper names the release directory’s current, as before', async () => {
  await update();
  expect(readFileSync(wrapperPath(profile()), 'utf8')).toContain(`exec '${root()}/current/runtime/bin/node'`);
  expect(existsSync(join(root(), 'install.lock'))).toBe(false); // the test's own lock
});
