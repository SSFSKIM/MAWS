// The Task Board's MAWS-app live run (test/support/board-app-live.ts; docs/doperpowers/plans/2026-11-29-task-board-b3-
// maws-app.md, M5's Decisions), what keeps it from the account's own engine configuration, relay and spend: the engine
// MAWS launches inside the scratch (run here, over a stand-in engine). And what of a log may go into a public gate's
// evidence.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { engineWrapper, publicText } from './board-app-live';

describe('the engine MAWS launches', () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** A scratch with the wrapper over a stand-in engine that prints its environment's keys of interest and its arguments. */
  function rig() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'b3l-wrapper-')));
    roots.push(root);
    const want = { engine: join(root, 'engine'), root, home: join(root, 'home'), config: join(root, 'home/.claude'), sminosHome: join(root, 's'), model: 'haiku', relay: 'http://127.0.0.1:47001', tellMods: [join(root, 'mods/maws-tell'), join(root, 'link/mods/maws-tell')], shell: join(root, 'shell'), bin: join(root, 'bin') };
    mkdirSync(join(root, 'work'));
    writeFileSync(want.engine, '#!/bin/sh\necho "home=$HOME sminos=$SMINOS_HOME hooks=$CLAUDE_CODE_ENABLE_FUNCTION_HOOKS model=$ANTHROPIC_MODEL sub=$CLAUDE_CODE_SUBAGENT_MODEL"\necho "args=$*"\n');
    chmodSync(want.engine, 0o755);
    const wrapper = join(root, 'wrapper');
    writeFileSync(wrapper, engineWrapper(want), { mode: 0o755 });
    const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: want.home, CLAUDE_CONFIG_DIR: want.config, ANTHROPIC_BASE_URL: want.relay };
    const launch = (args: string[], over: Record<string, string> = {}, cwd = join(root, 'work')) => spawnSync(wrapper, args, { cwd, env: { ...env, ...over }, encoding: 'utf8', timeout: 5_000 });
    return { root, want, launch };
  }
  const SESSION = ['-p', '--output-format', 'stream-json', '--input-format', 'stream-json', '--resume', 'abc'];

  it('runs a session’s launch inside the scratch: the sminos home set, function hooks on, the run’s model pinned for subagents', () => {
    const { want, launch } = rig();
    const ran = launch([...SESSION, '--model', 'haiku']);
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    expect(ran.stdout).toBe(`home=${want.home} sminos=${want.sminosHome} hooks=1 model=haiku sub=haiku\nargs=${[...SESSION, '--model', 'haiku'].join(' ')}\n`);
    expect(launch([...SESSION, '--model=claude-haiku-5-5']).status, 'an id that names the run’s model').toBe(0);
    expect(launch(SESSION, { SMINOS_HOME: want.sminosHome }).status, 'the scratch’s sminos home, named by MAWS').toBe(0);
  });

  it.each([
    ['a model that is not the run’s, as one word', [...SESSION, '--model=opus'], {}, /a model that is not the run's/],
    ['a sminos plugin as a --plugin-dir', [...SESSION, '--plugin-dir=/tmp/dp/plugins/sminos'], {}, /a --plugin-dir that is not MAWS's tell mod/],
    ['another base URL', SESSION, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8641' }, /ANTHROPIC_BASE_URL is not the run's model stand-in/],
    ['another configuration', SESSION, { CLAUDE_CONFIG_DIR: '/home/someone/.claude' }, /CLAUDE_CONFIG_DIR is not the scratch's/],
  ])('refuses a session’s launch with %s, running nothing', (_what, args, over, why) => {
    const { launch } = rig();
    const ran = launch(args, over);
    expect(ran.status).toBe(64);
    expect(ran.stdout).toBe('');
    expect(ran.stderr).toMatch(why);
  });

  // round 8: the scratch's `claude` ran anything that was no stream-json launch, a headless `-p` that sminos's forks
  // start with the stand-in's variables stripped among them
  it.each([
    ['a headless prompt', ['-p', 'Summarise the session']],
    ['a fork of a session', ['-p', '--resume', 'abc', '--fork-session', '--safe-mode']],
    ['an interactive session', []],
    ['a log-in', ['auth', 'login']],
  ])('refuses %s, running nothing', (_what, args) => {
    const { launch } = rig();
    const ran = launch(args);
    expect(ran.status).toBe(64);
    expect(ran.stdout).toBe('');
    expect(ran.stderr).toMatch(/refuses this launch/);
  });
});

describe('evidence a public repository’s gate uploads', () => {
  it('names no secret, no home and no version of the software installed on the runner', () => {
    const text = 'engine 2.1.312 at /Users/someone/.local/bin/claude, relay http://127.0.0.1:8641, token sk-secret-long and sk-secret; at 2026-11-30T10:00:00.000Z';
    expect(publicText(text, { secrets: ['sk-secret', 'sk-secret-long'], homes: ['/Users/someone'] })).toBe('engine [version] at [home]/.local/bin/claude, relay http://[version]:8641, token [redacted] and [redacted]; at 2026-11-30T10:00:00.000Z');
    expect(publicText('nothing to hide', { secrets: [''], homes: [] })).toBe('nothing to hide');
  });
});
