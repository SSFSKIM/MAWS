// Fleet Web's deploy, before anything is written (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6;
// acceptance 13): a deployment's targets derived from the hub's committed configuration and the one site host the input
// names, and the guard's refusal of a target that is not the deployment's own; what it refuses of Access is
// deploy.test.ts's. Access is the hub's own fake, set up by the hub's own plan; nothing reaches Cloudflare.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accessPlan, reconcileAccess } from '../../../desk-hub/deploy/access';
import { PRODUCTION_WORKER, readDeployConfig, STAGING_WORKER, type DeployConfig } from '../../../desk-hub/deploy/config';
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

  it("refuses when the hub's application has no destination of the hub's own first", async () => {
    const access = await account(['site.test']);
    appNamed(access, STAGING_WORKER).destinations = [{ type: 'public', uri: 'site.test' }, { type: 'public', uri: staging.host }];
    await expect(guardFleetDeploy(targets, access.api)).rejects.toThrow(/lists site\.test first, not the hub's host/);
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
});
