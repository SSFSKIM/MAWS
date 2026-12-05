// `deployment withdraw-site` as a command (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6's review):
// it names its deployment explicitly, `--deployment staging|production`, with no default and no configuration path, and
// a production withdrawal waits for the host typed back at the terminal, as Fleet Web's production deploy does. What a
// withdrawal does to Access is access.test.ts's. Access, the name's resolution and the terminal are fakes here.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accessPlan, reconcileAccess } from '../../deploy/access.ts';
import { readDeployConfig } from '../../deploy/config.ts';
import { main, type WithdrawMainIo } from '../../deploy/withdraw-site.ts';
import { fakeAccessApi } from '../support/access-api.ts';

process.env.DESK_HUB_APP ??= join(import.meta.dirname, '../..');
const configOf = (name: string) => readDeployConfig(join(import.meta.dirname, '../../deploy', name));
const appIdOf = (access: ReturnType<typeof fakeAccessApi>, name: string) => String([...access.apps.values()].find((a) => a.name === name)!.id);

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
    for (const argv of [['site.test'], ['site.test', '--config', 'deploy/staging.json'], ['site.test', '--deployment', 'preview'], ['site.test', '--deployment', 'constructor'], ['site.test', '--deployment', '__proto__'], ['--deployment', 'staging'], ['a.test', 'b.test', '--deployment', 'staging'], ['site.test', '--deployment', 'staging', '--deployment', 'production']]) {
      const { made, access } = await io();
      await expect(main(argv, made), argv.join(' ')).resolves.toBe(2);
      expect(access.calls, argv.join(' ')).toEqual([]);
    }
  });

  it("withdraws on staging without asking at the terminal, writing staging's applications and none of production's", async () => {
    const { made, access, asked } = await io();
    const staging = configOf('staging.json').worker;
    const production = configOf('config.json').worker;
    const ids = [appIdOf(access, staging), appIdOf(access, `${staging} public paths`)];
    const theirs = [appIdOf(access, production), appIdOf(access, `${production} public paths`)];
    await expect(main(['site.test', '--deployment', 'staging'], made)).resolves.toBe(0);
    expect(asked).toEqual([]);
    const apps = writes(access).filter((call) => call.includes('/access/apps/'));
    expect(apps.sort()).toEqual(ids.map((id) => `PUT /access/apps/${id}`).sort());
    expect(writes(access).filter((call) => theirs.some((id) => call.endsWith(`/${id}`)))).toEqual([]);
  });

  it("refuses a staging configuration that names production's Worker and host, before reading credentials, DNS or Access", async () => {
    const app = mkdtempSync(join(tmpdir(), 'desk-withdraw-swapped-'));
    mkdirSync(join(app, 'deploy'));
    writeFileSync(join(app, 'deploy', 'staging.json'), readFileSync(join(import.meta.dirname, '../../deploy/config.json')));
    const saved = process.env.DESK_HUB_APP;
    process.env.DESK_HUB_APP = app;
    try {
      const { made, access } = await io();
      const read: string[] = [];
      made.secrets = async () => (read.push('secrets'), { CF_ACCESS_SETUP_TOKEN: 'setup-token' });
      made.resolves = async () => (read.push('dns'), false);
      await expect(main(['site.test', '--deployment', 'staging'], made)).rejects.toThrow(/production's Worker desk-hub/);
      expect(read).toEqual([]);
      expect(access.calls).toEqual([]);
    } finally {
      process.env.DESK_HUB_APP = saved;
    }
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
