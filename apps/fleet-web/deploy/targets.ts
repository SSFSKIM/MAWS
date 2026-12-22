// What a Fleet Web deploy acts on (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6), derived from one
// free input. The tool takes a deployment's name, reads the hub's own committed configuration for it (desk-hub's
// deploy/staging.json or config.json; no path is taken, so no altered copy can be passed), and the site's host from
// DESK_STORE_SITES, read as the hub's deploy reads it. Everything else follows: the account, the hub's Worker and
// origin, the two Workers' names (constants, beside the hub's), and the frame host, the frame Worker's name under the
// hub's own `workers.dev` subdomain. Fleet Web keeps no configuration of its own: fields that could be set apart could
// disagree, and a file naming staging's hub beside production's site would pass any check of the binding alone.
import { join, resolve } from 'node:path';
import { isSiteHost } from 'org-protocol';
import { checkTarget, readDeployConfig, type DeployConfig } from '../../desk-hub/deploy/config';

export type Deployment = 'staging' | 'production';
export const DEPLOYMENTS: readonly Deployment[] = ['staging', 'production'];

export type FleetTargets = {
  account: string;
  env: Deployment;
  hub: { worker: string; origin: string };
  /** host: the deploy input's one host. */
  site: { worker: string; host: string };
  /** host: derived from the hub's. */
  frames: { worker: string; host: string };
};

/** Fleet Web's directory, which the launcher (bin.ts) defines for the bundle it runs. */
export const FLEET_DIR = process.env.FLEET_WEB_APP ?? resolve(import.meta.dirname, '..');

/** The hub's committed configuration of each deployment. */
const HUB_CONFIGURATION: Record<Deployment, string> = { staging: 'staging.json', production: 'config.json' };

/** Each deployment's two Workers: the names each wrangler configuration's environment carries. */
export const FLEET_WORKERS: Record<Deployment, { site: string; frames: string }> = {
  production: { site: 'fleet-web', frames: 'fleet-frames' },
  staging: { site: 'fleet-web-staging', frames: 'fleet-frames-staging' },
};

const isDeployment = (value: unknown): value is Deployment => DEPLOYMENTS.includes(value as Deployment);

/** The hub's committed configuration of `deployment`. */
export function hubConfig(deployment: Deployment): DeployConfig {
  if (!isDeployment(deployment)) throw new Error(`${JSON.stringify(deployment)} is not a deployment: staging or production`);
  return readDeployConfig(join(FLEET_DIR, '..', 'desk-hub', 'deploy', HUB_CONFIGURATION[deployment]));
}

/** `deployment`'s targets for the site hosts the input names (DESK_STORE_SITES, as `storeSites` reads it): exactly one,
 * not a `workers.dev` name (every Worker of the account under `workers.dev` is one site, the frame host's). */
export function fleetTargets(deployment: Deployment, sites: string[]): FleetTargets {
  const config = hubConfig(deployment);
  checkTarget(config, 'deploy Fleet Web');
  if (sites.length !== 1) throw new Error(`DESK_STORE_SITES names ${sites.length === 0 ? 'no host' : `${sites.length} hosts`}; Fleet Web's deploy takes exactly one, the site's`);
  const [host] = sites;
  if (!isSiteHost(host)) throw new Error(`${JSON.stringify(host)} is not a host as the site is reached (lowercase, no scheme or port)`);
  if (host === 'workers.dev' || host.endsWith('.workers.dev')) throw new Error(`${host}: a workers.dev name is the same site as the frame host; the site's host is a name under the owner's domain`);
  if (!config.host.endsWith('.workers.dev')) throw new Error(`the hub's host ${config.host} is not a workers.dev name, under which the frame host is named`);
  const workers = FLEET_WORKERS[deployment];
  return {
    account: config.account,
    env: deployment,
    hub: { worker: config.worker, origin: `https://${config.host}` },
    site: { worker: workers.site, host },
    frames: { worker: workers.frames, host: `${workers.frames}${config.host.slice(config.host.indexOf('.'))}` },
  };
}
