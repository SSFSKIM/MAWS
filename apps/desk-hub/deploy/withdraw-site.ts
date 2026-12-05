// `deployment withdraw-site <host>`: the one way a Fleet Web site's host leaves the hub's Access application
// (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6). A hub deploy adds a site's destination and never
// drops one (access.ts), since a site whose destination went while its domain still answered would stand with no Access
// in front. So this refuses while the host's name still resolves: the owner withdraws the Worker's custom domain first,
// then runs this, which reconciles the applications without the host (its destination and its bypass) and reads the
// result back. Nothing else is changed: every other site stays.
//
// Credentials as NAME=value lines on stdin or in the environment (deploy.ts, readSecrets): CF_ACCESS_SETUP_TOKEN.
import { lookup } from 'node:dns/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isSiteHost } from 'org-protocol';
import { accessPlan, cfApi, confirmSites, listedSites, reconcileAccess, type CfApi } from './access';
import { checkTarget, readDeployConfig, type DeployConfig } from './config';
import { readSecrets } from './deploy';

/** Whether a host's name resolves; throws where the answer is neither (a resolver that fails says nothing). */
export async function resolves(host: string): Promise<boolean> {
  try {
    await lookup(host, { all: true });
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') return false;
    throw new Error(`${host} could not be looked up (${code ?? String(error)}): refusing to withdraw it`, { cause: error });
  }
}

/** What a withdrawal reaches: Access, and the name's resolution. */
export type WithdrawIo = { api: CfApi; resolves: (host: string) => Promise<boolean> };

/**
 * Removes `host` from the deployment's guarded sites: refused, before Access is read, while its name resolves; a host
 * the application does not list is left as it is (`withdrawn: false`). Answers the sites still guarded.
 */
export async function withdrawSite(io: WithdrawIo, config: DeployConfig, host: string): Promise<{ withdrawn: boolean; guarded: string[] }> {
  checkTarget(config, 'change Access');
  if (host === config.host) throw new Error(`${host} is the hub's own host, not a site: refusing to withdraw it`);
  if (!isSiteHost(host)) throw new Error(`${JSON.stringify(host)} is not a host as a site is reached (lowercase, no scheme or port)`);
  if (await io.resolves(host)) throw new Error(`${host} still resolves: withdraw the Worker's custom domain first, then run this again; nothing was changed`);
  const listed = await listedSites(io.api, config.worker, config.host);
  if (!listed.includes(host)) return { withdrawn: false, guarded: listed };
  const guarded = listed.filter((site) => site !== host);
  const access = await reconcileAccess(io.api, accessPlan({ name: config.worker, host: config.host, ownerEmail: config.ownerEmail, sessionDuration: config.sessionDuration, guarded }));
  await confirmSites(io.api, access.apps[config.worker], { name: config.worker, host: config.host }, guarded, host);
  return { withdrawn: true, guarded };
}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { config: { type: 'string', multiple: true, default: [join(process.env.DESK_HUB_APP!, 'deploy', 'config.json')] } } });
  const configs = values.config!;
  if (configs.length > 1 || positionals.length !== 1) {
    console.error('usage: deployment withdraw-site <host> [--config deploy/<file>.json], one deployment and one host');
    return 2;
  }
  const config = readDeployConfig(configs[0]);
  const secrets = await readSecrets();
  if (!secrets.CF_ACCESS_SETUP_TOKEN) {
    console.error('CF_ACCESS_SETUP_TOKEN, in the environment or on stdin (deploy/README.md)');
    return 2;
  }
  try {
    const { withdrawn, guarded } = await withdrawSite({ api: cfApi(secrets.CF_ACCESS_SETUP_TOKEN, config.account), resolves }, config, positionals[0]);
    console.log(`${withdrawn ? `withdrew ${positionals[0]}` : `${positionals[0]} is not listed; nothing changed`}; ${config.worker} guards ${guarded.length > 0 ? guarded.join(', ') : 'no site'}`);
    return 0;
  } catch (error) {
    console.error(`withdraw-site: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}
