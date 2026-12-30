import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeService, KEY, OLD, OLD_SHA, REF, type FakeService } from './service.fake';
import { answers, readActed, readThere, releaseThere, SERVICE_SCRIPT, serviceScript, type ServiceAct } from './service';

let host: FakeService;
afterEach(() => host.clean());
const act = async (what: ServiceAct, of: { ref: string; keys: string[] } = { ref: REF, keys: ['another-key', KEY] }, platform: 'linux' | 'darwin' = 'linux') => {
  const ran = await host.session().run({ script: serviceScript(platform, of, what) });
  return readActed(ran.stdout);
};

describe('what is there', () => {
  it('names the release that runs and the process it is, of a home with a space, and moves nothing', async () => {
    host = fakeService();
    host.release('0.26.0-ffffffffffff-content', 'f'.repeat(40), 120);
    host.makeCurrent('0.26.0-ffffffffffff-content');
    host.runs();
    const there = await readThere(host.session());
    expect(there).toMatchObject({ failed: null, key: KEY, current: '0.26.0-ffffffffffff-content', identity: { sha: OLD_SHA, order: 100 }, service: { is: 'runs', process: host.process(41), release: OLD, elsewhere: false }, facts: { ref: REF, unitProfile: host.profile, unitUnreadable: null } });
    expect(releaseThere(there)).toBe(OLD);
    expect(host.did()).toEqual([]);
    expect(host.asked()).toEqual([]);
  });
  it('never carries the key itself', async () => {
    host = fakeService();
    const ran = await host.session().run({ script: SERVICE_SCRIPT });
    expect(ran.stdout).toContain(`key=${KEY}`);
    expect(ran.stdout).not.toContain('SECRET');
  });
  it('tells a stopped one from one that ends again and again, and from none', async () => {
    host = fakeService();
    expect(await readThere(host.session())).toMatchObject({ service: { is: 'stopped', failing: false }, identity: { sha: OLD_SHA } });
    host.set('active', 'activating');
    host.set('sub', 'auto-restart');
    expect((await readThere(host.session())).service).toEqual({ is: 'stopped', failing: true });
    host.set('load', 'not-found');
    expect((await readThere(host.session())).service).toEqual({ is: 'none', why: 'no-service' });
  });
  it('knows its own release where the home is reached through a link', async () => {
    host = fakeService({ home: 'real' });
    const link = join(host.root, 'link');
    symlinkSync(host.home, link);
    host.runs();
    const there = await readThere(host.session(link));
    expect(there.service).toMatchObject({ is: 'runs', release: OLD, elsewhere: false });
  });
  it('says that what runs is none of ours', async () => {
    host = fakeService();
    host.runs(41, null);
    const there = await readThere(host.session());
    expect(there.service).toMatchObject({ is: 'runs', release: null, elsewhere: true });
    expect(releaseThere(there)).toBe('elsewhere');
  });
  it('a process without the system’s own name for it, or a system that doesn’t say, is not told as stopped', async () => {
    host = fakeService();
    host.runs();
    host.set('invocation', '');
    expect((await readThere(host.session())).service).toEqual({ is: 'untold' });
    host.set('pid', '');
    expect((await readThere(host.session())).service).toEqual({ is: 'untold' });
    host.set('pid', 0);
    host.set('active', '');
    expect((await readThere(host.session())).service).toEqual({ is: 'untold' });
    host.clean();
    host = fakeService({ os: 'Darwin' });
    host.runs();
    host.set('no-ps', '');
    expect((await readThere(host.session())).service).toEqual({ is: 'untold' });
  });
  it('reads a Mac by its own service manager', async () => {
    host = fakeService({ os: 'Darwin' });
    expect(await readThere(host.session())).toMatchObject({ key: KEY, facts: { ref: REF, unitProfile: host.profile }, service: { is: 'stopped', failing: false } });
    host.runs();
    expect((await readThere(host.session())).service).toEqual({ is: 'runs', process: host.process(41), release: null, elsewhere: false });
    host.set('load', 'no');
    expect((await readThere(host.session())).service).toEqual({ is: 'none', why: 'not-loaded' });
    rmSync(join(host.home, 'Library', 'LaunchAgents', 'dev.maws.mawsd.plist'));
    expect((await readThere(host.session())).service).toEqual({ is: 'none', why: 'no-service' });
  });
});

describe('whether it answers', () => {
  const clock = () => {
    let at = 0;
    return { now: () => at, sleep: async (ms: number) => void (at += ms) };
  };
  it.each<[number, string, 'answers' | 'silent' | 'untold']>([
    [0, '', 'answers'],
    [1, 'mawsd refused the hello (protocol; it speaks protocol 4, this command 3)', 'answers'],
    [2, 'this daemon has no endpoint module yet (P5 O10)', 'answers'],
    [3, 'the endpoint has not started', 'answers'],
    [1, 'keys failed: EIO', 'answers'],
    [1, 'daemon.endpoint failed: mawsd serves no daemon.endpoint', 'answers'],
    [3, 'mawsd is not running (no answer to the hello within 5 s)', 'silent'],
    [1, 'mawsd did not answer daemon.endpoint within 10 s', 'silent'],
    [1, 'mawsd closed the connection before it answered', 'silent'],
    [126, 'sh: mawsd: Permission denied', 'untold'],
    [127, 'exec: /home/dev/.local/share/maws/mawsd/current/runtime/bin/node: not found', 'untold'],
    [1, "Error: Cannot find module './cli.js'", 'untold'],
    [3, '', 'untold'],
    [139, '', 'untold'],
  ])('exit %i of its own command for its keys, “%s”: %s, and nothing else is asked', async (exit, says, is) => {
    host = fakeService();
    if (exit === 0) host.runs();
    else host.runs(41, OLD, exit, says);
    expect(await answers(host.session(), join(host.profile, 'mawsd', 'bin', 'mawsd'), clock())).toBe(is);
    expect(new Set(host.asked())).toEqual(new Set(['keys --json']));
  });
  it('waits for one that has just started', async () => {
    host = fakeService();
    host.runs(41, OLD, 3);
    const { now, sleep } = clock();
    let slept = 0;
    const later = async (ms: number) => {
      await sleep(ms);
      if (++slept === 3) rmSync(join(host.root, 'state', 'hangs'));
    };
    expect(await answers(host.session(), join(host.profile, 'mawsd', 'bin', 'mawsd'), { now, sleep: later })).toBe('answers');
  });
});

describe('the start', () => {
  it('starts one that is stopped, and none that runs', async () => {
    host = fakeService();
    expect(await act({ act: 'start' })).toBe('started');
    expect(await act({ act: 'start' })).toBe('runs');
    expect(host.did()).toEqual(['--user start mawsd.service']);
  });
  it('clears a failed one first, which the system would refuse to start', async () => {
    host = fakeService();
    host.set('active', 'failed');
    expect(await act({ act: 'start' })).toBe('started');
    expect(host.did()).toEqual(['--user reset-failed mawsd.service', '--user start mawsd.service']);
  });
  it.each<[string, (h: FakeService) => void, string]>([
    ['another machine is at the address', (h) => writeFileSync(join(h.profile, 'machine.json'), JSON.stringify({ ref: 'AnotherMachine00000000' })), 'another-ref'],
    ['the machine has another key', (h) => h.key('key-of-later'), 'another-key'],
    ['its key can’t be read', (h) => rmSync(join(h.profile, 'mawsd', 'endpoint', 'machine-key.json')), 'another-key'],
    ['the unit is another profile’s', (h) => h.set('environment', 'MAWS_USER_DATA=/srv/other'), 'other-profile'],
    ['the unit names two', (h) => h.set('environment', `"MAWS_USER_DATA=${h.profile}" MAWS_USER_DATA=/srv/other`), 'other-profile'],
    ['a drop-in is there', (h) => (mkdirSync(join(h.home, '.config', 'systemd', 'user', 'mawsd.service.d'), { recursive: true }), writeFileSync(join(h.home, '.config', 'systemd', 'user', 'mawsd.service.d', 'x.conf'), '')), 'other-profile'],
    ['another install holds the machine', (h) => h.set('taken', ''), 'busy'],
    ['there is no room for the lock', (h) => rmSync(h.mawsd, { recursive: true }), 'failed'],
  ])('starts nothing where %s', async (_name, make, said) => {
    host = fakeService();
    make(host);
    expect(await act({ act: 'start' })).toBe(said);
    expect(await act({ act: 'restart', process: host.process(41) })).toBe(said);
    expect(host.did()).toEqual([]);
  });
  it('a file the manager hasn’t read yet, as a killed update leaves it, bars nothing', async () => {
    host = fakeService();
    host.set('reload', 'yes');
    expect(await act({ act: 'start' })).toBe('started');
  });
  it('says what the system refused', async () => {
    host = fakeService();
    host.set('refuses', '');
    expect(await act({ act: 'start' })).toBe('failed');
  });
});

describe('the restart', () => {
  it('restarts the process that was seen, once: another one is left alone', async () => {
    host = fakeService();
    host.runs();
    const seen: ServiceAct = { act: 'restart', process: host.process(41) };
    expect(await act(seen)).toBe('started');
    expect(await act(seen)).toBe('another');
    expect(host.did()).toEqual(['--user restart mawsd.service']);
  });
  it('leaves one alone that has stopped since', async () => {
    host = fakeService();
    expect(await act({ act: 'restart', process: host.process(41) })).toBe('another');
    expect(host.did()).toEqual([]);
  });
  it('on a Mac is launchd’s own, by the same rules', async () => {
    host = fakeService({ os: 'Darwin' });
    host.runs();
    const seen: ServiceAct = { act: 'restart', process: host.process(41) };
    const of = { ref: REF, keys: [KEY] };
    expect(await act({ act: 'start' }, of, 'darwin')).toBe('runs');
    expect(await act(seen, { ref: REF, keys: ['another-key'] }, 'darwin')).toBe('another-key');
    expect(await act(seen, of, 'darwin')).toBe('started');
    expect(await act(seen, of, 'darwin')).toBe('another');
    expect(host.did()).toEqual([expect.stringMatching(/^kickstart -k gui\/\d+\/dev\.maws\.mawsd$/)]);
  });
});

describe('what is another by the time the lock is held', () => {
  const both = (['Linux', 'Darwin'] as const).flatMap((os) => (['start', 'restart'] as const).map((what) => [os, what] as const));
  const press = (os: 'Linux' | 'Darwin', what: 'start' | 'restart') => act(what === 'start' ? { act: 'start' } : { act: 'restart', process: host.process(41) }, undefined, os === 'Linux' ? 'linux' : 'darwin');
  it.each(both)('%s, a %s: another machine, or another key', async (os, what) => {
    for (const [then, said] of [[(h: FakeService) => `printf '{"ref":"AnotherMachine00000000"}' >'${h.profile}/machine.json'`, 'another-ref'], [(h: FakeService) => `printf '{"keyId":"key-of-later"}' >'${h.profile}/mawsd/endpoint/machine-key.json'`, 'another-key']] as const) {
      host = fakeService({ os });
      if (what === 'restart') host.runs();
      host.set('meanwhile', then(host));
      expect(await press(os, what)).toBe(said);
      expect(host.did()).toEqual([]);
      if (said === 'another-ref') host.clean();
    }
  });
  it.each([['Linux'], ['Darwin']] as const)('%s: the process that another press restarted meanwhile is left alone', async (os) => {
    host = fakeService({ os });
    host.runs();
    host.set('meanwhile', `echo 42 >"$S/pid"; printf '%032x' 42 >"$S/invocation"; mkdir -p "$S/proc/42"; cp "$S/environ" "$S/proc/42/environ"`);
    expect(await press(os, 'restart')).toBe('another');
    expect(host.did()).toEqual([]);
  });
  it.each([['Linux'], ['Darwin']] as const)('%s: of two presses at once one restarts it', async (os) => {
    host = fakeService({ os });
    host.runs();
    expect((await Promise.all([press(os, 'restart'), press(os, 'restart')])).sort()).toEqual(['another', 'started']);
    expect(host.did()).toHaveLength(1);
  });
  it('a Mac whose service another holds is busy, and one with another profile by then is left alone', async () => {
    host = fakeService({ os: 'Darwin' });
    host.set('taken', '');
    expect(await press('Darwin', 'start')).toBe('busy');
    rmSync(join(host.root, 'state', 'taken'));
    host.set('meanwhile', 'echo /Users/other >"$S/environment"');
    expect(await press('Darwin', 'start')).toBe('other-profile');
    expect(host.did()).toEqual([]);
  });
});

describe('the script', () => {
  const of = { ref: REF, keys: [KEY] };
  it.each<[string, () => string]>([
    ['a ref', () => serviceScript('linux', { ref: 'x; touch /tmp/x', keys: [KEY] }, { act: 'start' })],
    ['a key', () => serviceScript('linux', { ref: REF, keys: [KEY, '*'] }, { act: 'start' })],
    ['no key', () => serviceScript('linux', { ref: REF, keys: [] }, { act: 'start' })],
    ['a process', () => serviceScript('linux', of, { act: 'restart', process: '$(id)' })],
    ['a Mac’s process on Linux', () => serviceScript('linux', of, { act: 'restart', process: '41@Wed' })],
  ])('is not made of %s that isn’t one', (_what, make) => expect(make).toThrow());
  it('has no line that ends a process', () => {
    for (const platform of ['linux', 'darwin'] as const) for (const what of [{ act: 'start' }, { act: 'restart', process: platform === 'linux' ? 'a'.repeat(32) : '1@x' }] as ServiceAct[]) expect(serviceScript(platform, of, what)).not.toMatch(/\bp?kill(all)?\b|bootout|\bstop\b/);
  });
});
