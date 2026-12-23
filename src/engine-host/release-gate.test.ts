// MAWS #974: the idle release asks sminos first. The engine stops on `release`'s exit 0 or 4, or with no call where the
// session loaded no sminos plugin; any other result keeps it running.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { callRelease, locateReleaseCli, type ReleaseAnswer } from '../services/sheet/release';
import { releaseGate, type ReleaseCause, type ReleaseTarget } from './release-gate';

const ID = '3f1c2a90-5b7e-4d21-9c3a-6e8f0a1b2c3d';
const target = (over: Partial<ReleaseTarget> = {}): ReleaseTarget => ({ appSessionId: 'app-1', engineSessionId: ID, sminosRoots: ['/plugins/sminos'], cwd: '/work/checkout', home: null, ...over });
const CLI = { path: '/bin/sminos', env: {} };

// `found`: the command the locator finds (null: none), or an error it throws
function gate(answer: ReleaseAnswer, found: { path: string; env: Record<string, string> } | null | Error = CLI, cause: ReleaseCause = 'idle') {
  const calls: string[] = [];
  const asked = releaseGate({
    locate: async () => {
      if (found instanceof Error) throw found;
      return found;
    },
    call: async (_cli, session, end) => (calls.push(`${session}${end ? ' --end' : ''}`), answer),
  });
  const ask = (t: ReleaseTarget) => asked(t, cause);
  return { mayStop: async (t: ReleaseTarget) => (await ask(t)).stop, ask, calls };
}

describe('the release gate', () => {
  it('stops on exit 0 (marked) and on exit 4 (no sminos record), after one `release <id>`', async () => {
    for (const answer of ['done', 'unknown'] as const) {
      const g = gate(answer);
      expect(await g.mayStop(target())).toBe(true);
      expect(g.calls).toEqual([ID]);
    }
  });

  it('keeps the session running on exit 1, on no answer (an older sminos, a timeout, a spawn failure)', async () => {
    for (const answer of ['refused', 'none'] as const) {
      const verdict = await gate(answer).ask(target());
      expect(verdict).toMatchObject({ stop: false, marked: false });
      expect(verdict.why).toContain('sminos');
    }
  });

  it('asks sminos wherever a command is found, whatever the plugin list says: an empty list describes this launch, not sminos’s record', async () => {
    for (const sminosRoots of [[], null, ['/plugins/sminos']]) {
      const refused = gate('refused');
      expect(await refused.mayStop(target({ sminosRoots }))).toBe(false);
      expect(refused.calls).toEqual([ID]);
      const unknown = gate('unknown');
      expect(await unknown.mayStop(target({ sminosRoots }))).toBe(true);
    }
  });

  it('with no command found: keeps a session that loaded sminos running; stops one that loaded none, or has not said', async () => {
    expect(await gate('done', null).mayStop(target())).toBe(false);
    for (const sminosRoots of [[], null]) {
      const g = gate('done', null);
      expect(await g.mayStop(target({ sminosRoots }))).toBe(true);
      expect(g.calls).toEqual([]);
    }
  });

  it('keeps it running where sminos could not be looked for (the locator failed), whatever the plugin list says', async () => {
    for (const sminosRoots of [null, [], ['/plugins/sminos']]) {
      const verdict = await gate('done', new Error('the registry could not be read')).ask(target({ sminosRoots }));
      expect(verdict).toMatchObject({ stop: false, why: 'sminos could not be looked for (the registry could not be read)' });
    }
  });

  it('keeps a session with no engine session id running where a command is found', async () => {
    const g = gate('done');
    expect(await g.mayStop(target({ engineSessionId: null }))).toBe(false);
    expect(g.calls).toEqual([]);
  });

  it('says whether sminos marked it: only exit 0 is a mark', async () => {
    expect((await gate('done').ask(target())).marked).toBe(true);
    for (const answer of ['unknown', 'refused', 'none'] as const) expect((await gate(answer).ask(target())).marked).toBe(false);
    expect((await gate('done', null).ask(target({ sminosRoots: [] }))).marked).toBe(false);
  });

  // MAWS #1131: a stop with no command found answers nothing, which an adopted engine whose home was not named needs
  it('says whether a command answered: exit 0, 1 or 4; not no command found, no answer, a failed lookup or no id to name', async () => {
    for (const answer of ['done', 'unknown', 'refused'] as const) expect((await gate(answer).ask(target())).answered).toBe(true);
    expect((await gate('none').ask(target())).answered).toBe(false);
    expect(await gate('done', null).ask(target({ sminosRoots: [] }))).toEqual({ stop: true, marked: false, answered: false, why: null });
    expect((await gate('done', new Error('unreadable')).ask(target())).answered).toBe(false);
    expect((await gate('done').ask(target({ engineSessionId: null }))).answered).toBe(false);
  });
});

// MAWS #974: a session started for a message sminos holds, and not given it yet, is not stopped as idle under it
describe('the release gate and what sminos still holds', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'maws-release-held-'));
    mkdirSync(join(home, 'released'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  const list = (...sessions: string[]) =>
    writeFileSync(join(home, 'released', 'held.json'), JSON.stringify({ v: 1, held: sessions.map((session, i) => ({ session, project: 'p-1', key: `peer:${i + 1}`, kind: 'say', owed: '2026-12-23T16:21:46.300Z' })) }));
  const over = (cause: ReleaseCause = 'idle') => gate('done', { path: CLI.path, env: { SMINOS_HOME: home } }, cause);
  const OTHER = '9a1c2a90-5b7e-4d21-9c3a-6e8f0a1b2c3d';

  it('keeps a session sminos lists a message for, with no `release`, and says how many wait; its engine not having said what it loaded among them', async () => {
    list(ID);
    for (const sminosRoots of [['/plugins/sminos'], null]) {
      const g = over();
      expect(await g.ask(target({ sminosRoots }))).toEqual({ stop: false, marked: false, answered: false, why: 'sminos still holds 1 message for it', awaiting: true });
      expect(g.calls).toEqual([]);
    }
    list(ID, OTHER, ID);
    expect((await over().ask(target())).why).toBe('sminos still holds 2 messages for it');
  });

  it('asks as before where it lists none for the session, where the engine loaded no sminos, and where the listing is absent or cannot be read', async () => {
    const asks = async (t = target()) => {
      const g = over();
      expect(await g.mayStop(t)).toBe(true);
      expect(g.calls).toEqual([ID]);
    };
    await asks(); // no file
    list(OTHER);
    await asks();
    list(ID);
    await asks(target({ sminosRoots: [] }));
    writeFileSync(join(home, 'released', 'held.json'), '{"v":1,');
    await asks();
  });

  it('does not look for the budget, whose stop comes whatever the answer: it asks for the mark', async () => {
    list(ID);
    const g = over('budget');
    expect(await g.ask(target())).toMatchObject({ stop: true, marked: true });
    expect(g.calls).toEqual([ID]);
  });
});

describe('the release call', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'maws-release-call-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  // a stand-in `sminos` that records its arguments and the variables that matter, and exits with the code given
  const stub = (code: number) => {
    const path = join(dir, 'sminos');
    writeFileSync(path, `#!/bin/sh\necho "$@|$SMINOS_HOME|\${CLAUDE_CODE_SESSION_ID:-none}" >> "${join(dir, 'calls')}"\nexit ${code}\n`);
    chmodSync(path, 0o755);
    return path;
  };

  it('runs the named command with no shell, under the reader’s home and without the session variable', async () => {
    const path = stub(0);
    const home = join(dir, 'home');
    const cli = await locateReleaseCli({ env: { MAWS_SMINOS_CLI: path, SMINOS_HOME: home }, shell: { PATH: '/usr/bin:/bin', CLAUDE_CODE_SESSION_ID: 'x' }, configHome: dir, underTest: false });
    expect(cli?.path).toBe(path);
    expect(await callRelease(cli!, ID, false)).toBe('done');
    expect(await callRelease(cli!, ID, true)).toBe('done');
    expect(readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n')).toEqual([`release ${ID}|${home}|none`, `release ${ID} --end|${home}|none`]);
  });

  it('reads 4, 1 and any other exit, and a command that does not start', async () => {
    const cli = (code: number) => ({ path: stub(code), env: { PATH: '/usr/bin:/bin' } });
    expect(await callRelease(cli(4), ID, false)).toBe('unknown');
    expect(await callRelease(cli(1), ID, true)).toBe('refused');
    expect(await callRelease(cli(2), ID, false)).toBe('none');
    expect(await callRelease({ path: join(dir, 'missing'), env: {} }, ID, false)).toBe('none');
  });

  it('finds no command where none is named and none is installed', async () => {
    expect(await locateReleaseCli({ env: { SMINOS_HOME: join(dir, 'home') }, shell: {}, configHome: dir, underTest: true })).toBeNull();
    expect(await locateReleaseCli({ env: { SMINOS_HOME: join(dir, 'home') }, shell: {}, configHome: dir, underTest: false, roots: [join(dir, 'gone')], cwd: dir })).toBeNull();
  });

  // an installation's `bin/sminos` under `dir`
  const installed = (name: string) => {
    const root = join(dir, name);
    mkdirSync(join(root, 'bin'), { recursive: true });
    writeFileSync(join(root, 'bin', 'sminos'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'bin', 'sminos'), 0o755);
    return root;
  };
  const registry = (records: object[]) => {
    mkdirSync(join(dir, 'plugins'), { recursive: true });
    writeFileSync(join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'sminos@market': records } }));
  };
  const find = (over: { roots?: string[] | null; cwd?: string | null; home?: string | null } = {}) => locateReleaseCli({ env: { SMINOS_HOME: join(dir, 'home') }, shell: {}, configHome: dir, underTest: false, systemRoot: dir, ...over });

  // the settings at a directory, as the engine reads them there (`<dir>/.claude/settings.json`, `settings.local.json`)
  const settingsAt = (at: string, name: 'settings.json' | 'settings.local.json', enabledPlugins: Record<string, unknown>) => {
    mkdirSync(join(at, '.claude'), { recursive: true });
    writeFileSync(join(at, '.claude', name), JSON.stringify({ enabledPlugins }));
  };

  it('finds sminos wherever the engine could have loaded it: the session’s own plugin root first, then the user’s, then a project’s or a local installation over the session’s directory', async () => {
    const own = installed('own');
    const user = installed('user');
    const project = installed('project');
    expect((await find({ roots: [own], cwd: join(dir, 'repo') }))?.path).toBe(join(own, 'bin', 'sminos'));
    registry([{ scope: 'project', installPath: project, projectPath: join(dir, 'repo') }]);
    settingsAt(join(dir, 'repo', 'sub'), 'settings.json', { 'sminos@market': true });
    expect((await find({ roots: null, cwd: join(dir, 'repo', 'sub') }))?.path).toBe(join(project, 'bin', 'sminos'));
    settingsAt(join(dir, 'elsewhere'), 'settings.json', { 'sminos@market': true });
    expect(await find({ roots: null, cwd: join(dir, 'elsewhere') }), 'another project’s installation is not this session’s').toBeNull();
    registry([{ scope: 'local', installPath: project, projectPath: join(dir, 'repo') }, { scope: 'user', installPath: user }]);
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'sminos@market': true } }));
    expect((await find({ roots: [], cwd: join(dir, 'repo') }))?.path, 'the user’s enabled installation before a project’s').toBe(join(user, 'bin', 'sminos'));
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: {} }));
    expect((await find({ roots: [], cwd: join(dir, 'elsewhere') }))?.path, 'a user installation the session’s directory enables').toBe(join(user, 'bin', 'sminos'));
  });

  // the L4 panel's scalpel-3#1: the registry's fallback runs only an installation the engine would have loaded for the
  // session's directory, enabled in the settings it reads there; a disabled one is project code nobody turned on
  it('never runs an installation the session’s directory does not enable: a project’s its settings leave off or turn off, any enabled nowhere', async () => {
    const project = installed('project');
    const user = installed('user');
    const repo = join(dir, 'repo');
    registry([{ scope: 'project', installPath: project, projectPath: repo }]);
    expect(await find({ roots: null, cwd: repo }), 'a project’s installation its settings do not enable').toBeNull();
    settingsAt(repo, 'settings.json', { 'sminos@market': false });
    expect(await find({ roots: null, cwd: repo }), 'one its settings disable').toBeNull();
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'sminos@market': true } }));
    expect(await find({ roots: null, cwd: repo }), 'the project’s `false` over the user’s `true`').toBeNull();
    settingsAt(repo, 'settings.local.json', { 'sminos@market': true });
    expect((await find({ roots: null, cwd: repo }))?.path, 'the local settings over the project’s').toBe(join(project, 'bin', 'sminos'));
    rmSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: {} }));
    registry([{ scope: 'local', installPath: project, projectPath: repo }, { scope: 'user', installPath: user }]);
    expect(await find({ roots: null, cwd: repo }), 'installations enabled nowhere').toBeNull();
    settingsAt(repo, 'settings.json', { 'sminos@market': ['>=1.81.0'] });
    expect((await find({ roots: null, cwd: repo }))?.path, 'a list of versions turns it on, as the engine reads it').toBe(join(project, 'bin', 'sminos'));
    writeFileSync(join(repo, '.claude', 'settings.json'), '{');
    expect(await find({ roots: null, cwd: repo }), 'a settings file that is not JSON sets nothing').toBeNull();
    rmSync(join(repo, '.claude', 'settings.json'));
    mkdirSync(join(repo, '.claude', 'settings.json'));
    await expect(find({ roots: null, cwd: repo }), 'one that cannot be read: sminos could not be looked for').rejects.toThrow();
  });

  it('a failed lookup is no “not installed”: a name that is not a full path, or a registry it cannot read, rejects unless another scope finds sminos', async () => {
    const user = installed('user');
    registry([{ scope: 'user', installPath: user }]);
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'sminos@market': true } }));
    expect((await find({ env: { MAWS_SMINOS_CLI: 'sminos', SMINOS_HOME: join(dir, 'home') } } as never))?.path, 'the other scopes after a name it cannot run').toBe(join(user, 'bin', 'sminos'));
    rmSync(join(dir, 'plugins'), { recursive: true });
    await expect(find({ env: { MAWS_SMINOS_CLI: 'sminos', SMINOS_HOME: join(dir, 'home') } } as never)).rejects.toThrow(/full path/);
    mkdirSync(join(dir, 'plugins', 'installed_plugins.json'), { recursive: true }); // unreadable as a file
    await expect(find({ roots: [], cwd: dir })).rejects.toThrow();
    rmSync(join(dir, 'plugins'), { recursive: true });
    mkdirSync(join(dir, 'plugins'));
    writeFileSync(join(dir, 'plugins', 'installed_plugins.json'), '{');
    await expect(find({ roots: [], cwd: dir })).rejects.toThrow();
  });

  // the confirming review's D: the settings are project-controlled files, read bounded, as a regular file and without
  // blocking; one that is not is sminos not looked for (the session kept running), never a lookup left pending
  it('reads the settings only as regular files within a bound: a FIFO or an oversized file is a failed lookup, at once', async () => {
    const project = installed('project');
    const repo = join(dir, 'repo');
    registry([{ scope: 'project', installPath: project, projectPath: repo }]);
    mkdirSync(join(repo, '.claude'), { recursive: true });
    execFileSync('mkfifo', [join(repo, '.claude', 'settings.json')]);
    const fifo = await Promise.race([find({ roots: null, cwd: repo }).then(() => 'found', () => 'rejected'), new Promise((resolve) => setTimeout(() => resolve('waited'), 1_000))]);
    expect(fifo, 'a FIFO').toBe('rejected');
    rmSync(join(repo, '.claude', 'settings.json'));
    writeFileSync(join(repo, '.claude', 'settings.json'), `{"enabledPlugins":{"sminos@market":true}}${' '.repeat(1024 * 1024)}`);
    await expect(find({ roots: null, cwd: repo }), 'past the bound').rejects.toThrow();
    rmSync(join(repo, '.claude', 'settings.json'));
    writeFileSync(join(dir, 'dotfiles-settings.json'), JSON.stringify({ enabledPlugins: { 'sminos@market': true } }));
    symlinkSync(join(dir, 'dotfiles-settings.json'), join(repo, '.claude', 'settings.json'));
    expect((await find({ roots: null, cwd: repo }))?.path, 'a link to a regular file is read, as the engine reads it').toBe(join(project, 'bin', 'sminos'));
  });

  // the confirming review's E: a `__proto__` member of `enabledPlugins` (JSON.parse makes it an own key) enables nothing
  it('reads only a plugin’s own entry in `enabledPlugins`: a `__proto__` member enables nothing', async () => {
    const project = installed('project');
    const repo = join(dir, 'repo');
    registry([{ scope: 'project', installPath: project, projectPath: repo }]);
    mkdirSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(join(repo, '.claude', 'settings.json'), '{"enabledPlugins":{"__proto__":{"sminos@market":true}}}');
    expect(await find({ roots: null, cwd: repo })).toBeNull();
  });

  it('runs the command under the home the engine registered in, where the caller names one', async () => {
    const own = installed('own');
    const cli = await find({ roots: [own], home: '/scratch/registered' } as never);
    expect(cli?.env.SMINOS_HOME).toBe('/scratch/registered');
  });
});

