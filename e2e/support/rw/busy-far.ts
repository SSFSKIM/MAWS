// Same F7 SSH forwards and Linux daemon. X2 must run beside that daemon:
// even on a fast connection the Mac may not impersonate its disk, bridge,
// pid, or sminos. The extra SSH channel carries only fixture commands.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { AppHost } from '../../../test/support/rw/app-host';
import { attachProducer, rl10Pin, type Binding } from '../../../test/support/rw/x2';
import { REPO_ROOT } from '../launch';
import { q } from '../remote-folder';
import { farMachine } from './far-machine';
import type { Add } from './life-machine';

export async function linuxHost(config: string, add: Add) {
  const far = await farMachine(config);
  if (!far) throw new Error('missing Linux machine');
  add(async () => far.close());
  const { ground } = far;
  const { ssh, source } = JSON.parse(config) as { ssh: string[]; source: string };
  const { root, tree, node, sh, read } = ground;
  expect(sh('uname -s')).toBe('Linux');
  expect(sh('git -C ' + q(source) + ' rev-parse HEAD')).toBe(process.env.RW_SMINOS_PIN);
  expect(sh('git -C ' + q(source) + ' status --porcelain')).toBe('');
  const bin = join(root, 'rw-engine');
  const launcher = '#!/bin/sh\nexec ' + q(node) + ' --experimental-strip-types --no-warnings ' +
    q(join(tree, 'test/support/rw/app-engine.mjs')) + ' ' + q(root) + ' "$@"\n';
  sh(`printf %s ${q(launcher)} > ${q(bin)} && chmod 700 ${q(bin)}`);
  const env = {
    HOME: root, MAWS_E2E_ENGINE_BIN: bin, MAWS_MACHINE_ROLE: 'laptop', MAWS_E2E_ATTENTION_GRACE_MS: '0',
    MAWS_SMINOS_CLI: join(source, 'sminos/bin/sminos'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  };
  const host = await far.elsewhere({});
  let daemon: Awaited<ReturnType<typeof host.start>>;
  const elsewhere = { ...host, start: async (env: Record<string, string>) => (daemon = await host.start(env)) };
  let claudeConfigDir = '';
  const attach = async (binding: Binding, spawned?: Parameters<typeof attachProducer>[2]) => {
    if (!binding.rl10Path) throw new Error('X2 needs the remote endpoint');
    const endpoint = await rl10Pin(binding.endpoint, binding.rl10Path, daemon.request, path => ground.read(path)!);
    const expected = sh('cat ' + q(join(tree, 'out/rw-busy-build')));
    expect(expected).toBe(readFileSync(join(REPO_ROOT, 'out/rw-busy-build'), 'utf8').trim());
    // startRemoteScene checked this binary's digest in the machine welcome.
    // As in rl10Pin, attest the separate version + commit descriptor too.
    const child = spawn('ssh', [...ssh, `cd ${q(binding.userData)} && exec env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=${q(binding.sminosHome)} TMPDIR=${q(binding.userData)} PYTHONNOUSERSITE=1 python3 -B ${q(join(source, 'sminos/tests/rw2/producer.py'))}`]);
    const producer = await attachProducer(child, { ...binding, endpoint }, spawned);
    try {
      claudeConfigDir = binding.claudeConfigDir;
      const trust = JSON.stringify({ hasCompletedOnboarding: true, projects: { [producer.cwd]: { hasTrustDialogAccepted: true } } });
      sh(`printf %s ${q(trust)} > ${q(join(claudeConfigDir, '.claude.json'))}`);
      return producer;
    } catch (error) {
      await producer.close();
      throw error;
    }
  };
  const unavailable = () => { throw new Error('this play has no X1 host clock or long history'); };
  const appHost: AppHost = {
    async start(id, history) {
      if (history !== undefined || !claudeConfigDir) unavailable();
      sh(`cd ${q(root)}; printf %s ${q(claudeConfigDir)} >rw-profile; printf %s ${q(id)} >rw-starting`);
    },
    async trace(engine) {
      return (read(join(root, engine + '.trace')) ?? '').split('\n').slice(0, -1).map(line => JSON.parse(line));
    },
    arm: unavailable, reads: unavailable, stamp: unavailable, emit: unavailable,
  };
  return { elsewhere, env, appHost, ground, source, attach };
}
