// `pnpm --filter fleet-web deployment <staging|production>`: deploys a deployment's two Workers
// (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6; deploy/README.md). In order, writing nothing until
// each step before it has passed:
//   0. the deployment's targets (targets.ts), from its name and the site's host, and for production the owner's word at
//      the terminal; a build of the page; each Worker's committed configuration, checked by the hub's own runner;
//   1. the guard (guard.ts), which reads Access and refuses unless the site's host is guarded and every target is the
//      deployment's own;
//   2. the frame host's Worker, given the site's origin, so the site never names a frame host that does not answer;
//   3. the site's Worker, on its custom domain (wrangler's `--domain`), given the two origins and Access's issuer,
//      audience and certificates address;
//   4. the site asked for `/` with no credentials, which must answer Access's redirect.
//
// Credentials come from the environment or as NAME=value lines on stdin (desk-hub's deploy.ts, readSecrets):
//   CF_ACCESS_SETUP_TOKEN   reads Access (the hub's deploy's own setup token)
//   DESK_STORE_SITES        the site's host, exactly one, as the hub's deploy reads it
// Wrangler's own login (`wrangler login`) does the upload and makes the custom domain.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { cfApi, type CfApi } from '../../desk-hub/deploy/access';
import { PRODUCTION_WORKER, STAGING_WORKER } from '../../desk-hub/deploy/config';
import { readSecrets, storeSites, targetedWrangler, wrangler, type WranglerRun } from '../../desk-hub/deploy/deploy';
import { openTerminal, type Terminal } from '../../desk-hub/deploy/terminal';
import { accessValues, guardFleetDeploy } from './guard';
import { DEPLOYMENTS, FLEET_DIR, fleetTargets, type Deployment, type FleetTargets } from './targets';

export type Role = 'site' | 'frames';

/** Each Worker's committed configuration, in Fleet Web's directory, with one environment a deployment. */
export const CONFIGURATIONS: Record<Role, string> = { site: 'wrangler.site.jsonc', frames: 'wrangler.frames.jsonc' };

const HUB_WORKERS = [PRODUCTION_WORKER, STAGING_WORKER];

type Section = { name?: string; services?: Array<{ binding?: string; service?: string }>; workers_dev?: unknown; preview_urls?: unknown; route?: unknown; routes?: unknown };

/** What a role's configuration must say in the deployment's environment, beyond the runner's own checks (its name, its
 * account): no hub's Worker; no route of its own, there or at the top (wrangler adds `--domain` to configured routes,
 * never replaces them); no preview URLs; the site bound to the deployment's hub as HUB and on no workers.dev name; the
 * frame host bound to nothing. A reason to refuse, or null. */
function roleProblem(targets: FleetTargets, role: Role) {
  return (configuration: Record<string, unknown>): string | null => {
    const top = configuration as Section;
    const env = (configuration.env as Record<string, Section>)[targets.env];
    if (HUB_WORKERS.includes(env.name ?? '')) return `${env.name} is a hub's Worker, not Fleet Web's`;
    for (const [where, section] of [[`its environment ${targets.env}`, env], ['its top level', top]] as const) {
      for (const key of ['route', 'routes'] as const) if (section[key] !== undefined) return `the ${role} routes nothing of its own, and it sets ${key} at ${where}`;
    }
    if ((env.preview_urls ?? top.preview_urls) !== false) return `the ${role} takes no preview URLs, and its environment ${targets.env} does not set preview_urls false`;
    const services = env.services ?? [];
    if (role === 'frames') return services.length > 0 ? `the frame host binds no service, and its environment ${targets.env} binds ${services.map((s) => s.service).join(', ')}` : null;
    const hub = services.filter((s) => s.binding === 'HUB');
    if (hub.length !== 1 || hub[0].service !== targets.hub.worker) return `its environment ${targets.env} binds HUB to ${hub.map((s) => s.service).join(', ') || 'nothing'}, not the deployment's hub ${targets.hub.worker}`;
    const others = services.filter((s) => s.binding !== 'HUB');
    if (others.length > 0) return `its environment ${targets.env} binds ${others.map((s) => s.binding).join(', ')} beside HUB`;
    if ((env.workers_dev ?? top.workers_dev) !== false) return `the site takes no workers.dev name, and its environment ${targets.env} does not set workers_dev false`;
    return null;
  };
}

/** The hub's runner, held to one of Fleet Web's Workers: that role's committed configuration in `dir`, the
 * deployment's environment (`--env`, never `--name`), and the role's own checks. Throws before wrangler starts. */
export function fleetWrangler(targets: FleetTargets, role: Role, run: WranglerRun = wrangler, print: (line: string) => void = console.log, dir: string = FLEET_DIR) {
  return targetedWrangler({ worker: targets[role].worker, account: targets.account, dir, config: join(dir, CONFIGURATIONS[role]), env: targets.env, expect: roleProblem(targets, role) }, run, print);
}

/** What a deploy reaches: Access (read only), wrangler, the site; where the target lines go; Fleet Web's directory. */
export type FleetIo = { api: CfApi; wrangler: WranglerRun; fetch: typeof fetch; print?: (line: string) => void; dir?: string };

/** Steps 0 (the build and the configurations) to 4 for `targets`. */
export async function deployFleet(targets: FleetTargets, io: FleetIo): Promise<void> {
  const dir = io.dir ?? FLEET_DIR;
  const print = io.print ?? console.log;
  if (!existsSync(join(dir, 'dist', 'index.html'))) throw new Error(`${join(dir, 'dist')} holds no build of the page (pnpm --filter fleet-web build): nothing was deployed`);
  const frames = fleetWrangler(targets, 'frames', io.wrangler, print, dir);
  const site = fleetWrangler(targets, 'site', io.wrangler, print, dir);
  await guardFleetDeploy(targets, io.api);
  const access = await accessValues(io.api, targets.hub.worker);
  const siteOrigin = `https://${targets.site.host}`;

  print(await frames(['deploy', '--var', `SITE_ORIGIN:${siteOrigin}`]));
  const vars = { HUB_ORIGIN: targets.hub.origin, FRAME_ORIGIN: `https://${targets.frames.host}`, ACCESS_ISSUER: access.issuer, ACCESS_AUD: access.aud, ACCESS_CERTS_URL: access.certsUrl };
  print(await site(['deploy', '--domain', targets.site.host, ...Object.entries(vars).flatMap(([name, value]) => ['--var', `${name}:${value}`])]));
  print(`deployed ${targets.frames.worker} at https://${targets.frames.host} and ${targets.site.worker} at ${siteOrigin}`);

  // 4. Access in front of the site: `/` with no credentials is Access's redirect to the team's sign-in.
  let answer: Response;
  try {
    answer = await io.fetch(`${siteOrigin}/`, { redirect: 'manual' });
  } catch (error) {
    throw new Error(`${siteOrigin}/ could not be asked (${error instanceof Error ? error.message : String(error)}), so Access's guard of it is not confirmed: a new custom domain can take minutes to answer; run the deploy again`, { cause: error });
  }
  const location = answer.headers.get('location');
  const toAccess = answer.status >= 300 && answer.status < 400 && location !== null && URL.canParse(location, siteOrigin) && new URL(location, siteOrigin).origin === new URL(access.issuer).origin;
  if (!toAccess) throw new Error(`${siteOrigin}/ answers ${answer.status}${location ? ` to ${location}` : ''}, not Access's sign-in at ${access.issuer}: a site Access does not guard`);
  print(`${siteOrigin}/ answers Access's sign-in: the site is guarded`);
}

/** What the command reaches; the suites pass fakes. */
export type MainIo = {
  secrets: () => Promise<Record<string, string | undefined>>;
  terminal: () => Terminal;
  api: (token: string, account: string) => CfApi;
  wrangler: WranglerRun;
  fetch: typeof fetch;
  print?: (line: string) => void;
  dir?: string;
};

const DEFAULT_IO: MainIo = { secrets: readSecrets, terminal: () => openTerminal(true), api: (token, account) => cfApi(token, account), wrangler, fetch };

/** Production waits for the owner's word at the terminal (/dev/tty: a shell with none, an agent's, cannot give it): the
 * site's host typed back. */
async function ownerConfirms(targets: FleetTargets, terminal: Terminal): Promise<boolean> {
  terminal.write(`Deploying Fleet Web to production: ${targets.frames.worker} at https://${targets.frames.host}, then ${targets.site.worker} at https://${targets.site.host}, behind ${targets.hub.worker}.\nType the site's host to go on: `);
  return (await terminal.readLine()).trim() === targets.site.host;
}

export async function main(argv: string[], io: MainIo = DEFAULT_IO): Promise<number> {
  let deployment: Deployment;
  try {
    const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
    if (positionals.length !== 1 || !DEPLOYMENTS.includes(positionals[0] as Deployment)) throw new Error('one deployment');
    deployment = positionals[0] as Deployment;
  } catch {
    console.error('usage: deployment <staging|production>, and nothing else: the targets come from the hub\'s committed configuration and DESK_STORE_SITES (deploy/README.md)');
    return 2;
  }
  const secrets = await io.secrets();
  if (!secrets.CF_ACCESS_SETUP_TOKEN) {
    console.error('CF_ACCESS_SETUP_TOKEN and DESK_STORE_SITES, in the environment or on stdin (deploy/README.md)');
    return 2;
  }
  const targets = fleetTargets(deployment, storeSites(secrets.DESK_STORE_SITES));
  if (deployment === 'production' && !(await ownerConfirms(targets, io.terminal()))) {
    console.error('not confirmed: nothing was deployed');
    return 3;
  }
  await deployFleet(targets, { api: io.api(secrets.CF_ACCESS_SETUP_TOKEN, targets.account), wrangler: io.wrangler, fetch: io.fetch, print: io.print, dir: io.dir });
  return 0;
}
