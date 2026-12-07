// The VM scene's script under P5 O18 M6's parametrization (deploy/vm/scene.sh, setup.sh, teardown.sh, check.sh), run
// here as bash on its refusals: every reach verb's words are refused before anything runs (no verb registered, no
// sminos started), as are the reach verbs on O10's scene and the operator's pty path anywhere but a reach scene.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const vm = join(import.meta.dirname, '../../deploy/vm');
const scene = join(vm, 'scene.sh');
const bash = (args: string[], env: NodeJS.ProcessEnv = {}) => spawnSync('bash', args, { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
const SID = '0f3e8a52-7c1d-4b9e-9a61-2d4f6b8c0e13';

describe('the reach verbs’ words', () => {
  const refused = (args: string[], message: RegExp) => {
    const run = bash([scene, ...args]);
    expect(run.status, args.join(' ')).toBe(1);
    expect(run.stdout, args.join(' ')).toMatch(message);
    expect(run.stdout, args.join(' ')).not.toMatch(/cannot register/);
  };

  it('are refused before anything runs when they are not of their shape', () => {
    refused(['--scene', 'a1', 'as-session', 'nope', 'list-org'], /a session id/);
    refused(['--scene', 'a1', 'as-session', SID, 'say', 'tok1', 'S#short'], /a tag <alias>\[:<short>\], not S#short/);
    refused(['--scene', 'a1', 'as-session', SID, 'say', 'tok1'], /say <token> <tag>/);
    refused(['--scene', 'a1', 'as-session', SID, 'shell', 'id'], /say\|access\|share\|spawn\|list-org\|find/);
    refused(['--scene', 'a1', 'operator', 'access', SID, 'owner'], /access <member> <private\|listed/);
    refused(['--scene', 'a1', 'operator', 'share', SID, 'b;rm', 'list'], /share <member> <person>/);
    refused(['--scene', 'b1', 'forge-say', SID, SID, 'Bad_Alias', 'tok1'], /forge-say <writer session>/);
    refused(['--scene', 'b1', 'grep-home', 'tok1', '--after', 'yesterday'], /grep-home <token>/);
    refused(['--scene', 'b1', 'log-files', 'extra'], /takes no words/);
    refused(['--scene', 'a1', 'archive-ls', 'a b'], /not a token/);
    refused(['--scene', 'b1', 'archive-evidence', 'extra'], /takes no words/);
  });

  it('are a reach scene’s alone: O10’s scene refuses each, the operator’s pty path first among them', () => {
    for (const verb of [['operator', 'access', SID, 'listed'], ['as-session', SID, 'list-org'], ['forge-say', SID, SID, 'x', 'tok1'], ['log-files'], ['mawsd-freeze'], ['archive-evidence']]) refused(verb, /a reach scene's verb/);
  });
});

describe('setup.sh and teardown.sh', () => {
  it('are bash, and check.sh too', () => {
    for (const f of ['scene.sh', 'setup.sh', 'teardown.sh', 'check.sh']) expect(bash(['-n', join(vm, f)]).status, f).toBe(0);
  });

  it('take O10’s path unless their composer says RUN=o18, and refuse a reach setup the composer did not give its ids', () => {
    const o10 = bash([join(vm, 'setup.sh')], { STAGE: '/nonexistent' });
    expect(o10.status).toBe(2);
    expect(o10.stdout).toMatch(/setup: BASE and COMMIT are the composer's/);
    const reach = bash([join(vm, 'setup.sh')], { RUN: 'o18', STAGE: '/nonexistent', COMMIT: 'x' });
    expect(reach.status).toBe(2);
    expect(reach.stdout).toMatch(/COMMIT, BUNDLE_SHA256, SMINOS_NEW and SMINOS_OLD are the composer's/);
  });
});
