// MAWS #974: the idle release asks sminos first. The engine stops on `release`'s exit 0 or 4, or with no call where the
// session loaded no sminos plugin; any other result keeps it running.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { callRelease, locateReleaseCli, type ReleaseAnswer } from '../services/sheet/release';
import { releaseGate, type ReleaseTarget } from './release-gate';

const ID = '3f1c2a90-5b7e-4d21-9c3a-6e8f0a1b2c3d';
const target = (over: Partial<ReleaseTarget> = {}): ReleaseTarget => ({ appSessionId: 'app-1', engineSessionId: ID, sminosRoots: ['/plugins/sminos'], ...over });
const CLI = { path: '/bin/sminos', env: {} };

function gate(answer: ReleaseAnswer | null) {
  const calls: string[] = [];
  const logs: string[] = [];
  const mayStop = releaseGate({
    locate: async () => (answer === null ? null : CLI),
    call: async (_cli, session, end) => (calls.push(`${session}${end ? ' --end' : ''}`), answer!),
    log: (line) => void logs.push(line),
  });
  return { mayStop, calls, logs };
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
      const g = gate(answer);
      expect(await g.mayStop(target())).toBe(false);
      expect(g.logs.join('\n')).toContain('kept running');
    }
  });

  it('keeps a session that loaded sminos running when no sminos command is found', async () => {
    const g = gate(null);
    expect(await g.mayStop(target())).toBe(false);
    expect(g.calls).toEqual([]);
  });

  it('stops a session that loaded no sminos plugin with no call, whether a command is found or not', async () => {
    for (const answer of [null, 'refused'] as const) {
      const g = gate(answer);
      expect(await g.mayStop(target({ sminosRoots: [] }))).toBe(true);
      expect(g.calls).toEqual([]);
    }
  });

  it('asks sminos where the engine has not said which plugins it loaded (no turn yet), and stops it where no sminos command is found', async () => {
    const g = gate('refused');
    expect(await g.mayStop(target({ sminosRoots: null }))).toBe(false);
    expect(g.calls).toEqual([ID]);
    const none = gate(null);
    expect(await none.mayStop(target({ sminosRoots: null }))).toBe(true);
    expect(none.logs).toEqual([]);
  });

  it('keeps a session that loaded sminos and has no engine session id running', async () => {
    const g = gate('done');
    expect(await g.mayStop(target({ engineSessionId: null }))).toBe(false);
    expect(g.calls).toEqual([]);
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
  });
});
