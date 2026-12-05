// Before any wrangler call, Fleet Web's deploy reads, and never writes (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-
// fleet-web.md, M6). It refuses unless:
//   1. every target is the deployment's own, derived again from the hub's committed configuration (`fleetTargets`), no
//      Worker of Fleet Web's is a hub's, and, on staging, the hub's configuration passes `checkTestTarget`;
//   2. the hub's `<worker>` Access application lists the site's exact host, after the hub's own;
//   3. its `<worker> public paths` application bypasses, on that host, the manifest and the icons and nothing else;
//   4. the other deployment's applications name that host nowhere, so staging never publishes at production's name, nor
//      production at staging's.
// So a site is never published at a name Access does not guard: the hub's deploy lists the host first (desk-hub's
// deploy/access.ts), with the same setup token this reads Access with.
import { destinationsOf, listAll, SITE_PUBLIC_PATHS, type CfApi } from '../../desk-hub/deploy/access';
import { checkTestTarget, PRODUCTION_WORKER, STAGING_WORKER } from '../../desk-hub/deploy/config';
import { FLEET_WORKERS, fleetTargets, hubConfig, type FleetTargets } from './targets';

/** The hubs' Workers, which no target of Fleet Web's may be. */
const HUB_WORKERS = [PRODUCTION_WORKER, STAGING_WORKER];

type App = { id: string; name: string; aud?: string; destinations?: Array<{ uri?: string }> };

/** Whether a destination (`host[/path]`, its host perhaps a `*` wildcard) is on `host`. A wildcard is read widely: a
 * guard that is wrong here refuses, and never lets through. */
export function isOn(uri: string, host: string): boolean {
  const on = uri.split('/')[0];
  if (!on.includes('*')) return on === host;
  const escape = (part: string) => part.replace(/[.+?^$()|[\]\\{}]/g, '\\$&');
  return new RegExp('^' + on.split('*').map(escape).join('.*') + '$').test(host);
}

/** The account's applications, and one by name read whole (by id). */
async function applications(api: CfApi) {
  const apps = await listAll<App>(api, '/access/apps');
  return async (name: string): Promise<App | null> => {
    const found = apps.find((app) => app.name === name);
    return found ? api.request<App>('GET', `/access/apps/${found.id}`) : null;
  };
}

/** The targets' every field against the deployment's own; throws naming the first that differs. */
function checkOwn(targets: FleetTargets): void {
  for (const worker of [targets.site.worker, targets.frames.worker]) {
    if (HUB_WORKERS.includes(worker)) throw new Error(`the target ${worker} is a hub's Worker, not Fleet Web's: refusing to deploy`);
  }
  if (!(targets.env in FLEET_WORKERS)) throw new Error(`${JSON.stringify(targets.env)} is not a deployment: refusing to deploy`);
  let own: FleetTargets;
  try {
    own = fleetTargets(targets.env, [targets.site.host]);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}: refusing to deploy`, { cause: error });
  }
  const fields: Array<[string, unknown, unknown]> = [
    ['account', targets.account, own.account],
    ["hub's Worker", targets.hub.worker, own.hub.worker],
    ["hub's origin", targets.hub.origin, own.hub.origin],
    ["site's Worker", targets.site.worker, own.site.worker],
    ["frame host's Worker", targets.frames.worker, own.frames.worker],
    ['frame host', targets.frames.host, own.frames.host],
  ];
  for (const [field, given, wanted] of fields) {
    if (given !== wanted) throw new Error(`the target's ${field} is ${String(given)}, not the ${targets.env} deployment's ${String(wanted)}: refusing to deploy`);
  }
}

export async function guardFleetDeploy(targets: FleetTargets, access: CfApi): Promise<void> {
  // 1. The targets, before Access is read.
  checkOwn(targets);
  const config = hubConfig(targets.env);
  if (targets.env === 'staging') checkTestTarget(config, 'deploy Fleet Web to staging');
  const host = targets.site.host;
  const app = await applications(access);

  // 2. The hub's application guards the host, after the hub's own.
  const main = await app(config.worker);
  if (!main) throw new Error(`the account holds no Access application ${config.worker}: deploy the hub first, with DESK_STORE_SITES naming ${host}; nothing was written`);
  const guarded = destinationsOf(main);
  if (guarded[0] !== config.host) throw new Error(`the ${config.worker} Access application lists ${guarded[0] ?? 'nothing'} first, not the hub's host ${config.host}; nothing was written`);
  if (!guarded.slice(1).includes(host)) throw new Error(`the ${config.worker} Access application does not list ${host}: deploy the hub with DESK_STORE_SITES naming it first; nothing was written`);

  // 3. Its bypass on that host is the manifest and the icons, exactly.
  const bypass = await app(`${config.worker} public paths`);
  const onHost = bypass ? destinationsOf(bypass).filter((uri) => isOn(uri, host)) : [];
  const wanted = SITE_PUBLIC_PATHS.map((path) => `${host}${path}`);
  if (onHost.length !== wanted.length || !wanted.every((uri) => onHost.includes(uri))) {
    throw new Error(`the ${config.worker} public paths application bypasses ${onHost.length > 0 ? onHost.join(', ') : 'nothing'} on ${host}, not exactly its manifest and icons; nothing was written`);
  }

  // 4. The other deployment names it nowhere.
  const other = hubConfig(targets.env === 'staging' ? 'production' : 'staging');
  for (const name of [other.worker, `${other.worker} public paths`]) {
    const found = await app(name);
    if (found && destinationsOf(found).some((uri) => isOn(uri, host))) throw new Error(`the ${name} Access application names ${host}, the other deployment's: refusing to deploy; nothing was written`);
  }
}

/** What the site verifies an Access assertion with, read as the hub's deploy reads it: the team's issuer, the hub
 * application's audience, the certificates' address. */
export async function accessValues(api: CfApi, worker: string): Promise<{ issuer: string; aud: string; certsUrl: string }> {
  const organization = await api.request<{ auth_domain?: string }>('GET', '/access/organizations');
  if (!organization.auth_domain) throw new Error('the account has no Zero Trust organization');
  const main = await (await applications(api))(worker);
  if (!main?.aud) throw new Error(`the Access application ${worker} has no audience`);
  const issuer = `https://${organization.auth_domain}`;
  return { issuer, aud: main.aud, certsUrl: `${issuer}/cdn-cgi/access/certs` };
}
