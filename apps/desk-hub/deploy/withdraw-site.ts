// `deployment withdraw-site <host>`: the one way a Fleet Web site's host leaves the hub's Access application
// (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6). A hub deploy adds a site's destination and never
// drops one (access.ts), since a site whose destination went while its domain still answered would stand with no Access
// in front. So this refuses while the host's name still resolves: the owner withdraws the Worker's custom domain first,
// then runs this, which reconciles the applications without the host (its destination and its bypass) and reads the
// result back. Nothing else is changed: every other site stays.
//
// Usage: `deployment withdraw-site <host> --deployment staging|production`; production asks at the terminal first.
// Credentials as NAME=value lines on stdin or in the environment (deploy.ts, readSecrets): CF_ACCESS_SETUP_TOKEN.
import { lookup } from 'node:dns/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isSiteHost } from 'org-protocol';
import { accessPlan, cfApi, confirmSites, listedSites, reconcileAccess, type CfApi } from './access';
import { checkTarget, checkTestTarget, readDeployConfig, type DeployConfig } from './config';
import { readSecrets } from './deploy';
import { openTerminal, type Terminal } from './terminal';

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

/** The deployments a withdrawal names, each its committed configuration. */
const DEPLOYMENTS: Record<string, string> = { staging: 'staging.json', production: 'config.json' };

/** What the command reaches; the suites pass fakes. */
export type WithdrawMainIo = {
  secrets: () => Promise<Record<string, string | undefined>>;
  terminal: () => Terminal;
  api: (token: string, account: string) => CfApi;
  resolves: (host: string) => Promise<boolean>;
  print?: (line: string) => void;
};

const DEFAULT_IO: WithdrawMainIo = { secrets: readSecrets, terminal: () => openTerminal(true), api: (token, account) => cfApi(token, account), resolves };

/** `withdraw-site <host> --deployment staging|production`: the deployment named, never defaulted, and its committed
 * configuration read by name (no path is taken). A production withdrawal waits for the host typed back at the terminal
 * (/dev/tty: a shell with none cannot give it), as Fleet Web's production deploy does. */
export async function main(argv: string[], io: WithdrawMainIo = DEFAULT_IO): Promise<number> {
  let deployment: string;
  let host: string;
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { deployment: { type: 'string', multiple: true } } });
    const named = values.deployment ?? [];
    if (named.length !== 1 || !Object.hasOwn(DEPLOYMENTS, named[0]) || positionals.length !== 1) throw new Error('one deployment and one host');
    [deployment, host] = [named[0], positionals[0]];
  } catch {
    console.error('usage: deployment withdraw-site <host> --deployment <staging|production>: one host, its deployment named');
    return 2;
  }
  const config = readDeployConfig(join(process.env.DESK_HUB_APP!, 'deploy', DEPLOYMENTS[deployment]));
  // Staging's configuration proves itself staging's (its Worker, host and org) before any credential, name or Access is read.
  if (deployment === 'staging') checkTestTarget(config, 'withdraw a site from staging');
  if (deployment === 'production') {
    const terminal = io.terminal();
    terminal.write(`Withdrawing ${host} from production's Access (${config.worker} and ${config.worker} public paths).\nType the host to go on: `);
    if ((await terminal.readLine()).trim() !== host) {
      console.error('not confirmed: nothing was changed');
      return 3;
    }
  }
  const secrets = await io.secrets();
  if (!secrets.CF_ACCESS_SETUP_TOKEN) {
    console.error('CF_ACCESS_SETUP_TOKEN, in the environment or on stdin (deploy/README.md)');
    return 2;
  }
  const print = io.print ?? console.log;
  try {
    const { withdrawn, guarded } = await withdrawSite({ api: io.api(secrets.CF_ACCESS_SETUP_TOKEN, config.account), resolves: io.resolves }, config, host);
    print(`${withdrawn ? `withdrew ${host}` : `${host} is not listed; nothing changed`}; ${config.worker} guards ${guarded.length > 0 ? guarded.join(', ') : 'no site'}`);
    return 0;
  } catch (error) {
    console.error(`withdraw-site: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}
