// `deployment withdraw-site` as a command (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6's review):
// it names its deployment explicitly, `--deployment staging|production`, with no default and no configuration path, and
// a production withdrawal waits for the host typed back at the terminal, as Fleet Web's production deploy does. What a
// withdrawal does to Access is access.test.ts's. Access, the name's resolution and the terminal are fakes here.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accessPlan, reconcileAccess } from '../../deploy/access.ts';
import { readDeployConfig } from '../../deploy/config.ts';
import { main, type WithdrawMainIo } from '../../deploy/withdraw-site.ts';
import { fakeAccessApi } from '../support/access-api.ts';

process.env.DESK_HUB_APP ??= join(import.meta.dirname, '../..');
const configOf = (name: string) => readDeployConfig(join(import.meta.dirname, '../../deploy', name));

/** Access where both deployments' hubs guard `site.test`, a name that no longer resolves, and a terminal answering
 * `answer`. */
async function io(answer = 'site.test') {
  const access = fakeAccessApi();
  for (const config of [configOf('staging.json'), configOf('config.json')]) {
    await reconcileAccess(access.api, accessPlan({ name: config.worker, host: config.host, ownerEmail: config.ownerEmail, sessionDuration: config.sessionDuration, guarded: ['site.test'] }));
  }
  access.calls.length = 0;
  const asked: string[] = [];
  const made: WithdrawMainIo = {
    secrets: async () => ({ CF_ACCESS_SETUP_TOKEN: 'setup-token' }),
    terminal: () => ({ write: (text) => void asked.push(text), readLine: async () => answer }),
    api: () => access.api,
    resolves: async () => false,
    print: () => {},
  };
  return { made, access, asked };
}
const writes = (access: ReturnType<typeof fakeAccessApi>) => access.calls.filter((call) => !call.startsWith('GET'));

describe('withdraw-site, the command', () => {
  it('names its deployment explicitly: no default, no configuration path, one host', async () => {
    for (const argv of [['site.test'], ['site.test', '--config', 'deploy/staging.json'], ['site.test', '--deployment', 'preview'], ['--deployment', 'staging'], ['a.test', 'b.test', '--deployment', 'staging'], ['site.test', '--deployment', 'staging', '--deployment', 'production']]) {
      const { made, access } = await io();
      await expect(main(argv, made), argv.join(' ')).resolves.toBe(2);
      expect(access.calls, argv.join(' ')).toEqual([]);
    }
  });

  it('withdraws on staging without asking at the terminal', async () => {
    const { made, access, asked } = await io();
    await expect(main(['site.test', '--deployment', 'staging'], made)).resolves.toBe(0);
    expect(asked).toEqual([]);
    expect(writes(access).length).toBeGreaterThan(0);
  });

  it('asks at the terminal before production: an answer other than the host reads and writes nothing', async () => {
    const { made, access, asked } = await io('yes');
    await expect(main(['site.test', '--deployment', 'production'], made)).resolves.toBe(3);
    expect(asked.join('')).toMatch(/site\.test.*production.*desk-hub/s);
    expect(access.calls).toEqual([]);
  });

  it('withdraws on production once the host is typed back', async () => {
    const { made, access } = await io('site.test');
    await expect(main(['site.test', '--deployment', 'production'], made)).resolves.toBe(0);
    expect(writes(access).length).toBeGreaterThan(0);
  });
});
