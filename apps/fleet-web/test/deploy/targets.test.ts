// Fleet Web's deploy, before anything is written (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6;
// acceptance 13): a deployment's targets derived from the hub's committed configuration and the one site host the input
// names, and the guard that reads Access and refuses unless the site's host is guarded, its bypass is the manifest and
// the icons alone, the other deployment names it nowhere, and every target is the deployment's own. Access is the hub's
// own fake, set up by the hub's own plan; nothing reaches Cloudflare.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accessPlan, reconcileAccess, type CfApi } from '../../../desk-hub/deploy/access';
import { PRODUCTION_WORKER, readDeployConfig, STAGING_WORKER, type DeployConfig } from '../../../desk-hub/deploy/config';
import { parseJsonc } from '../../../desk-hub/deploy/deploy';
import { fakeAccessApi } from '../../../desk-hub/test/support/access-api';
import { guardFleetDeploy } from '../../deploy/guard';
import { fleetTargets, type FleetTargets } from '../../deploy/targets';

const app = join(import.meta.dirname, '../..');
const hubConfig = (name: string) => readDeployConfig(join(app, '../desk-hub/deploy', name));
const staging = hubConfig('staging.json');
const production = hubConfig('config.json');
/** A Worker's host under the hub's own `workers.dev` subdomain. */
const beside = (config: DeployConfig, worker: string) => config.host.replace(/^[^.]+/, worker);

describe("a deployment's targets", () => {
  it("are staging's own, from staging's committed configuration and the one site host", () => {
    expect(fleetTargets('staging', ['site.test'])).toEqual({
      account: staging.account,
      env: 'staging',
      hub: { worker: STAGING_WORKER, origin: `https://${staging.host}` },
      site: { worker: 'fleet-web-staging', host: 'site.test' },
      frames: { worker: 'fleet-frames-staging', host: beside(staging, 'fleet-frames-staging') },
    });
  });

  it("are production's own, from production's", () => {
    expect(fleetTargets('production', ['site.test'])).toEqual({
      account: production.account,
      env: 'production',
      hub: { worker: PRODUCTION_WORKER, origin: `https://${production.host}` },
      site: { worker: 'fleet-web', host: 'site.test' },
      frames: { worker: 'fleet-frames', host: beside(production, 'fleet-frames') },
    });
  });

  it('are refused for an input naming no host or two, for a workers.dev host (the frame host’s site), and for another deployment', () => {
    expect(() => fleetTargets('staging', [])).toThrow(/names no host; Fleet Web's deploy takes exactly one/);
    expect(() => fleetTargets('staging', ['site.test', 'other.test'])).toThrow(/names 2 hosts; Fleet Web's deploy takes exactly one/);
    expect(() => fleetTargets('staging', [beside(staging, 'fleet-web-staging')])).toThrow(/a workers\.dev name is the same site as the frame host/);
    expect(() => fleetTargets('staging', ['Site.test'])).toThrow(/not a host/);
    expect(() => fleetTargets('preview' as 'staging', ['site.test'])).toThrow(/staging or production/);
  });

  it("name the Workers each committed wrangler configuration's environment names, and the site's binding names the deployment's hub", () => {
    const read = (file: string) => parseJsonc(readFileSync(join(app, file), 'utf8')) as { env: Record<string, { name: string; services?: unknown }> };
    const [site, frames] = [read('wrangler.site.jsonc'), read('wrangler.frames.jsonc')];
    for (const env of ['staging', 'production'] as const) {
      const targets = fleetTargets(env, ['site.test']);
      expect(site.env[env].name).toBe(targets.site.worker);
      expect(site.env[env].services).toEqual([{ binding: 'HUB', service: targets.hub.worker }]);
      expect(frames.env[env].name).toBe(targets.frames.worker);
    }
  });
});

/** An account whose Access the two hubs' own deploys set up: staging's guarding `stagingSites`, production's `productionSites`. */
async function account(stagingSites: string[], productionSites: string[] = ['live.test']) {
  const access = fakeAccessApi();
  for (const [config, guarded] of [[staging, stagingSites], [production, productionSites]] as const) {
    await reconcileAccess(access.api, accessPlan({ name: config.worker, host: config.host, ownerEmail: config.ownerEmail, sessionDuration: config.sessionDuration, guarded }));
  }
  access.calls.length = 0;
  return access;
}

const appNamed = (access: ReturnType<typeof fakeAccessApi>, name: string) => [...access.apps.values()].find((a) => a.name === name)!;
/** Every call that would write. */
const writes = (access: ReturnType<typeof fakeAccessApi>) => access.calls.filter((call) => !call.startsWith('GET'));

describe('the guard', () => {
  const targets = fleetTargets('staging', ['site.test']);

  it("passes a staging site the staging hub's application lists, and only reads", async () => {
    const access = await account(['site.test']);
    await expect(guardFleetDeploy(targets, access.api)).resolves.toBeUndefined();
    expect(access.calls.length).toBeGreaterThan(0);
    expect(writes(access)).toEqual([]);
  });

  it("refuses when the hub's application does not list the site's host, and writes nothing", async () => {
    const access = await account([]);
    await expect(guardFleetDeploy(targets, access.api)).rejects.toThrow(/desk-hub-staging Access application does not list site\.test/);
    expect(writes(access)).toEqual([]);
  });

  it("refuses when the hub's application has no destination of the hub's own first", async () => {
    const access = await account(['site.test']);
    appNamed(access, STAGING_WORKER).destinations = [{ type: 'public', uri: 'site.test' }, { type: 'public', uri: staging.host }];
    await expect(guardFleetDeploy(targets, access.api)).rejects.toThrow(/lists site\.test first, not the hub's host/);
  });

  it("refuses when the bypass on the site's host is anything but the manifest and the icons", async () => {
    for (const [what, change] of [
      ['a path more', (uris: string[]) => [...uris, 'site.test/api/*']],
      ['the whole host', (uris: string[]) => [...uris, 'site.test']],
      ['no icons', (uris: string[]) => uris.filter((uri) => uri !== 'site.test/icons/*')],
      ['a wildcard over it', (uris: string[]) => [...uris, '*.test/x']],
    ] as const) {
      const access = await account(['site.test']);
      const bypass = appNamed(access, `${STAGING_WORKER} public paths`);
      bypass.destinations = change((bypass.destinations as Array<{ uri: string }>).map((d) => d.uri)).map((uri) => ({ type: 'public', uri }));
      await expect(guardFleetDeploy(targets, access.api), what).rejects.toThrow(/bypasses .* on site\.test, not exactly its manifest and icons/);
      expect(writes(access)).toEqual([]);
    }
  });

  it("refuses when the other deployment's applications name the host: staging never publishes at production's name", async () => {
    const access = await account(['site.test'], ['site.test']);
    await expect(guardFleetDeploy(targets, access.api)).rejects.toThrow(/desk-hub Access application names site\.test/);
    const prod = await account(['live.test'], ['live.test']);
    await expect(guardFleetDeploy(fleetTargets('production', ['live.test']), prod.api)).rejects.toThrow(/desk-hub-staging Access application names live\.test/);
  });

  it("refuses, on a staging run, each target that is not staging's own, reading nothing of Access", async () => {
    const forged: Array<[string, FleetTargets]> = [
      ['the account', { ...targets, account: 'another-account' }],
      ["the site's Worker", { ...targets, site: { ...targets.site, worker: 'fleet-web' } }],
      ["the frame host's Worker", { ...targets, frames: { ...targets.frames, worker: 'fleet-frames' } }],
      ['the frame host', { ...targets, frames: { ...targets.frames, host: beside(production, 'fleet-frames') } }],
      ["the hub's Worker as the site", { ...targets, site: { ...targets.site, worker: STAGING_WORKER } }],
      ["the hub's Worker as the frame host", { ...targets, frames: { ...targets.frames, worker: PRODUCTION_WORKER } }],
      ['the hub', { ...targets, hub: { worker: PRODUCTION_WORKER, origin: `https://${production.host}` } }],
      ["the site's host as a workers.dev name", { ...targets, site: { ...targets.site, host: beside(staging, 'fleet-web-staging') } }],
    ];
    for (const [what, target] of forged) {
      const access = await account(['site.test']);
      await expect(guardFleetDeploy(target, access.api), what).rejects.toThrow(/refusing to deploy/);
      expect(access.calls, what).toEqual([]);
    }
    // The site's host production's application lists: refused by what Access says, still with nothing written.
    const access = await account(['live.test'], ['live.test']);
    await expect(guardFleetDeploy(fleetTargets('staging', ['live.test']), access.api)).rejects.toThrow(/names live\.test/);
    expect(writes(access)).toEqual([]);
  });

  it('refuses when the account holds no application of the hub at all', async () => {
    const empty: CfApi = fakeAccessApi().api;
    await expect(guardFleetDeploy(targets, empty)).rejects.toThrow(/no Access application desk-hub-staging/);
  });
});
