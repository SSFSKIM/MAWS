// P5 O18 M6's live acceptance of message reach (deploy/reach-acceptance.ts, the reach scenes of endpoint-machine.ts):
// never production, and the operator's pty path, which widens a session's reach, refused for any hub but staging's and
// any machine outside the run's own scenes, before anything reaches the VM.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCTION_HOST, STAGING_HOST, STAGING_ORG } from '../../deploy/config.ts';
import { operatorRefusal, VmMachine, type ReachSceneName } from '../../deploy/endpoint-machine.ts';
import { reachMode } from '../../deploy/reach-acceptance.ts';

const staging = { worker: 'desk-hub-staging', host: STAGING_HOST };
const SID = '0f3e8a52-7c1d-4b9e-9a61-2d4f6b8c0e13';

/** A stand-in for devcloud: records each script it is handed, answers `reply`'s lines between the step markers. */
function standin(reply = '@@BEGIN\nok\n@@END 0\n'): { bin: string; scripts: () => string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'reach-devcloud-'));
  const bin = join(dir, 'devcloud');
  writeFileSync(bin, `#!/usr/bin/env node\nconst fs = require('node:fs');\nconst n = fs.readdirSync(${JSON.stringify(dir)}).filter((f) => f.startsWith('call-')).length;\nfs.writeFileSync(${JSON.stringify(dir)} + '/call-' + n, fs.readFileSync(0, 'utf8'));\nprocess.stdout.write(${JSON.stringify(reply)});\n`);
  chmodSync(bin, 0o755);
  return {
    bin,
    scripts: () =>
      readdirSync(dir)
        .filter((f) => f.startsWith('call-'))
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
        .map((f) => readFileSync(join(dir, f), 'utf8')),
  };
}
const scratch = () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'reach-scratch-')), 'steps');
  mkdirSync(dir, { mode: 0o700 });
  return dir;
};

describe('the command line’s mode', () => {
  it('runs on staging with the admin device’s keys, and never on production', () => {
    expect(reachMode({ 'device-keys': '/k.json' }, staging)).toEqual({ mode: 'staging' });
    expect(reachMode({}, staging)).toEqual({ refused: expect.stringMatching(/--device-keys/) });
    expect(reachMode({ 'device-keys': '/k.json' }, { worker: 'desk-hub', host: PRODUCTION_HOST })).toEqual({ refused: expect.stringMatching(/names production/) });
    expect(reachMode({ 'device-keys': '/k.json', production: true }, staging)).toEqual({ refused: expect.stringMatching(/staging alone/) });
    expect(reachMode({ 'vm-setup': true, production: true }, null)).toEqual({ refused: expect.stringMatching(/staging alone/) });
  });
});

describe('the operator’s pty path', () => {
  const run = { hub: { host: STAGING_HOST, org: STAGING_ORG }, scenes: ['a1', 'a2', 'b1'] };
  const change = { access: { member: SID, level: 'listed' } } as const;

  it('is refused for any hub but staging’s, by host and by org, before anything reaches the VM', async () => {
    for (const hub of [
      { host: PRODUCTION_HOST, org: 'ssfskim' },
      { host: PRODUCTION_HOST, org: STAGING_ORG },
      { host: STAGING_HOST, org: 'ssfskim' },
      { host: '127.0.0.1:8787', org: STAGING_ORG },
    ]) {
      expect(operatorRefusal(hub, 'a1', run.scenes), JSON.stringify(hub)).toMatch(/widens at staging .* alone/);
      const fake = standin();
      const vm = new VmMachine({ devcloud: fake.bin, vm: 'vm1' }, scratch(), { directUrl: 'ws://vm1:47841', scene: 'a1' });
      await expect(vm.operator(change, { ...run, hub })).rejects.toThrow(/widens at staging/);
      expect(fake.scripts()).toEqual([]);
    }
  });

  it('is refused for a machine outside the run’s own scenes: another scene, or one of none (O10’s, production’s)', async () => {
    expect(operatorRefusal(run.hub, 'a3', run.scenes)).toMatch(/the run's own scenes' alone .* not the scene a3/);
    expect(operatorRefusal(run.hub, null, run.scenes)).toMatch(/not a machine of no scene/);
    for (const options of [{ scene: 'a3' as ReachSceneName }, {}]) {
      const fake = standin();
      const vm = new VmMachine({ devcloud: fake.bin, vm: 'vm1' }, scratch(), { directUrl: 'ws://vm1:47841', ...options });
      await expect(vm.operator(change, run)).rejects.toThrow(/the run's own scenes' alone/);
      expect(fake.scripts()).toEqual([]);
    }
  });
});
