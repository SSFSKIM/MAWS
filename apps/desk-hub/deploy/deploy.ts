// `deployment deploy`: puts the hub on the owner's account behind Access, in an order that never leaves it reachable
// unguarded — Access's applications and policies first, then the Worker with its variables, then its two secrets (until
// both are in, the Worker answers 503 to everything). Every step is idempotent: a second run updates Access in place,
// redeploys the Worker, and puts a secret only when the Worker lacks it, so the VAPID key that push subscriptions are
// bound to survives every later deploy.
//
// Tokens come from the environment, never an argument or a file of the repository:
//   CF_ACCESS_SETUP_TOKEN       Access: apps and policies edit, service tokens edit, organizations read
//   CF_DESK_HUB_SERVICE_TOKENS  service tokens edit only; becomes the Worker's CF_API_TOKEN secret
// and so do the hosted site's hosts, for a deployment whose configuration has the store on:
//   DESK_STORE_SITES            a comma list of hosts, or `none`; becomes the Worker's STORE_SITES
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { isSiteHost, STORE_SITES_MAX } from 'org-protocol';
import { generateVapidKey } from '../src/push/web-push';
import { accessPlan, cfApi, confirmSites, guardedSites, listedSites, reconcileAccess, refuseOtherDeployment } from './access';
import { checkTarget, deployVars, otherDeploymentWorker, readDeployConfig, storeBucket, type DeployConfig } from './config';

/** The app's directory, which bin.ts defines for the bundle it runs (read when used, so a suite can set it). */
const appDir = () => process.env.DESK_HUB_APP!;

/**
 * Credentials the commands take: from the environment, or as `NAME=value` lines on stdin (so they reach no process's
 * arguments). A command reads stdin only when it is not a terminal. A line on stdin wins over the environment, an empty
 * one too: an input given empty is empty, never the environment's value (a deploy script that read an empty file must
 * not deploy what the shell happened to hold).
 */
export async function readSecrets(): Promise<Record<string, string | undefined>> {
  const out: Record<string, string | undefined> = {};
  for (const name of SECRET_NAMES) out[name] = process.env[name] || undefined;
  if (process.stdin.isTTY) return out;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  for (const line of Buffer.concat(chunks).toString('utf8').split('\n')) {
    const at = line.indexOf('=');
    const name = line.slice(0, at);
    if (at > 0 && SECRET_NAMES.includes(name)) out[name] = line.slice(at + 1).trim();
  }
  return out;
}

/** The setup token, the hub's service-token API token, a person's Access token (`cloudflared access token`), an
 * enrolled machine's service token (`access-sync` reads the org state as a machine), and the hosted site's hosts (no
 * secret, but a deploy input kept out of the repository as they are). */
export const SECRET_NAMES = ['CF_ACCESS_SETUP_TOKEN', 'CF_DESK_HUB_SERVICE_TOKENS', 'DESK_ACCESS_TOKEN', 'DESK_MACHINE_CLIENT_ID', 'DESK_MACHINE_CLIENT_SECRET', 'DESK_STORE_SITES'];

/** A wrangler call: its stdout, `input` written to its stdin, `env` added to its environment, run in `dir` (the app's
 * directory unless given) with the wrangler package `dir` resolves. */
export type WranglerRun = (args: string[], input?: string, env?: Record<string, string>, dir?: string) => Promise<string>;

/** What wrangler inherits from the tool's environment: what locates the system, the login and the network. Wrangler
 * reads much else from its environment (wrangler 4.151): WRANGLER_CI_OVERRIDE_NAME renames the Worker outright,
 * CLOUDFLARE_ENV picks a config section, CLOUDFLARE_ACCOUNT_ID / _API_TOKEN / _API_BASE_URL and WRANGLER_API_ENVIRONMENT
 * another account, credential or API, WRANGLER_LOG_* where and how its logs go; none of it is passed on. */
const INHERITED_ENV = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM', 'XDG_CONFIG_HOME', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS'];

/** Wrangler's environment: the allow-listed part of `inherited`, then `set`, then what is never left to either. A
 * `secret put` carries a credential in its request, so logs stay sanitized and none is written to disk. */
export function wranglerEnv(inherited: Record<string, string | undefined>, set: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of INHERITED_ENV) if (inherited[name] !== undefined) env[name] = inherited[name]!;
  return { ...env, ...set, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_SANITIZE: 'true', WRANGLER_WRITE_LOGS: 'false' };
}

/** Runs wrangler from `dir` (the app's directory unless given), resolved from there, in `wranglerEnv`. */
export const wrangler: WranglerRun = (args, input, env, dir = appDir()) => {
  return new Promise((resolve, reject) => {
    const bin = join(dirname(createRequire(join(dir, 'package.json')).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
    const child = spawn(process.execPath, [bin, ...args], {
      cwd: dir,
      stdio: ['pipe', 'pipe', 'inherit'],
      env: wranglerEnv(process.env, env),
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.stdin.end(input ?? '');
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`wrangler ${args[0]} ${args[1] ?? ''} exited ${code}`))));
  });
};

/** The flags with which a wrangler call would choose its Worker, configuration or login itself: its name, an
 * environment (which suffixes a secret command's name), another wrangler config, directory or .env file, another auth
 * profile. */
const TARGET_FLAGS = ['--name', '--env', '-e', '--config', '-c', '--cwd', '--env-file', '--profile'];

/** A build tool's redirect, beside wrangler.jsonc, which hands wrangler another configuration. */
const DEPLOY_REDIRECT = join('.wrangler', 'deploy', 'config.json');

/**
 * JSONC as wrangler reads it: JSON with `//` and `/* *\/` comments anywhere outside a string, and a trailing comma
 * before a closing bracket. A string is kept whole, so a `//` in a URL is text. Throws where the rest is not JSON, and for
 * any carriage return: wrangler ends a `//` comment at CR or LF and this reader at LF alone, so with a CR a field could
 * be live to wrangler and commented out here; and for a `__proto__`, `constructor` or `prototype` key at any depth.
 */
export function parseJsonc(text: string): unknown {
  if (text.includes('\r')) throw new SyntaxError('it holds a carriage return (wrangler ends a // comment there, this reader does not): save it with LF line endings');
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new SyntaxError('an unclosed /* comment');
      i = end + 1;
      out += ' ';
    } else if (c === ',' && /^\s*[\]}]/.test(text.slice(i + 1).replace(/^(\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/, ' '))) {
      // A trailing comma, comments between it and the bracket included: dropped.
    } else out += c;
  }
  return JSON.parse(out, (key, value: unknown) => {
    if (UNSAFE_KEYS.has(key)) throw new SyntaxError(`it holds a key ${JSON.stringify(key)}: wrangler's own parser would read it as an object's __proto__, constructor or prototype, not as data`);
    return value;
  });
}

/** Keys wrangler's JSONC parser assigns onto plain objects, where `__proto__` sets the prototype (so a field read through
 * it would be live to wrangler and absent here); `constructor` and `prototype` are refused beside it. Matched decoded,
 * so an escaped spelling (`"\u005f_proto__"`) is the same key. */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** A wrangler configuration, read as JSONC; throws for anything that is not a JSON object. */
const readWranglerJsonc = (path: string): Record<string, unknown> => {
  const parsed = parseJsonc(readFileSync(path, 'utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${path} is not a JSON object`);
  return parsed as Record<string, unknown>;
};

/** The store's part of a deploy: the bucket a configuration with `store` binds, and the variables `on` sets. */
export type StoreDeploy = { bucket: string | null; vars: Record<string, string> };

/**
 * The store's part of a deploy, from the configuration and `DESK_STORE_SITES` (a comma list of hosts, or `none`).
 * Throws, so before anything is changed, for a `store` that is neither `on` nor `off`, and for `on` without the sites
 * or with sites the hub would not take (`storeConfig` in src/env.ts would leave the store off, signing every browser
 * out): each host lowercase and exact (`isSiteHost`), none twice, at most `STORE_SITES_MAX`. The sites are read only
 * where the store is on.
 */
export function storeDeploy(config: DeployConfig, sites: string | undefined): StoreDeploy {
  const store: unknown = config.store;
  if (store === undefined) return { bucket: null, vars: {} };
  if (store !== 'on' && store !== 'off') throw new Error(`the config's store is ${JSON.stringify(store)}, not "on" or "off": refusing to deploy`);
  if (store === 'off') return { bucket: storeBucket(config), vars: {} };
  return { bucket: storeBucket(config), vars: { STORE_ON: 'on', STORE_SITES: storeSites(sites).join(',') } };
}

/** `DESK_STORE_SITES` read as a deploy reads it (`storeDeploy`): the hosts, none for `none`; throws for an input
 * missing or empty, or for hosts the hub would not take. Fleet Web's deploy reads its site's host so too. */
export function storeSites(sites: string | undefined): string[] {
  if (sites === undefined || sites.trim() === '') throw new Error("the config turns the store on and DESK_STORE_SITES is not given, or given empty (the hosted site's hosts, or none): refusing to deploy");
  const hosts = sites.trim() === 'none' ? [] : sites.split(',').map((host) => host.trim());
  const refused = hosts.filter((host) => !isSiteHost(host));
  if (refused.length > 0) throw new Error(`DESK_STORE_SITES holds ${refused.map((host) => JSON.stringify(host)).join(', ')}, not a host as the site is reached (lowercase, no scheme or port): refusing to deploy`);
  if (new Set(hosts).size !== hosts.length || hosts.length > STORE_SITES_MAX) throw new Error(`DESK_STORE_SITES names a host twice or more than ${STORE_SITES_MAX}: refusing to deploy`);
  return hosts;
}

/**
 * Writes the wrangler configuration one run deploys: wrangler.jsonc, with `r2_buckets` binding the deployment's bucket
 * where the configuration has `store` and removed where it has none, and the store's variables beside its own. It is
 * written beside wrangler.jsonc, so the paths it holds resolve as that file's do, under a name no other run shares
 * (`wrangler.deploy.<worker>.<random>.json`, ignored by git): two runs at once, for two deployments, each deploy their
 * own. wrangler.jsonc's own binding names a bucket no account holds, so a deploy made any other way fails. Answers the
 * file's path; the run deletes it when it ends.
 */
export function writeRunConfig(config: DeployConfig, store: StoreDeploy): string {
  const source = readWranglerJsonc(join(appDir(), 'wrangler.jsonc'));
  const written: Record<string, unknown> = { ...source, vars: { ...(source.vars as Record<string, string> | undefined), ...store.vars } };
  if (store.bucket === null) delete written.r2_buckets;
  else written.r2_buckets = [{ binding: 'STORE_BYTES', bucket_name: store.bucket }];
  const path = join(appDir(), `wrangler.deploy.${config.worker}.${randomBytes(8).toString('hex')}.json`);
  writeFileSync(path, `${JSON.stringify(written, null, 2)}\n`, { flag: 'wx' });
  return path;
}

/** What a wrangler call is held to (`targetedWrangler`). */
export type WranglerTarget = {
  /** The Worker every call must act on. */
  worker: string;
  /** The account, given as CLOUDFLARE_ACCOUNT_ID; a configuration that sets another is refused. */
  account: string;
  /** The working directory: where wrangler is resolved from and runs, and where a deploy redirect is looked for. */
  dir: string;
  /** The wrangler configuration, by path, which every call names. */
  config: string;
  /** The configuration's environment for this deployment. With it, every call is given `--env` and no `--name`, and
   * the environment must carry a `name` of its own, equal to `worker`; without it, `--name`. */
  env?: string;
  /** A further check of the configuration as read: a reason to refuse, or null. */
  expect?: (configuration: Record<string, unknown>) => string | null;
};

/**
 * The runner's core: wrangler, held to one Worker and account. Every call is given its Worker (`--env <env>`, or
 * `--name <worker>` where there is no environment, never both: wrangler's secret commands and `tail` name their script
 * `<name>-<env>` when given both), the configuration by path, an empty .env (`--env-file /dev/null`: wrangler otherwise
 * loads .env and .env.local from its directory into its environment) and, through `wranglerEnv`, the account and
 * nothing inherited that could name another. Refused, before anything runs:
 * - a configuration that cannot be read, or that sets another `account_id` at its top or in the environment (wrangler
 *   prefers it to CLOUDFLARE_ACCOUNT_ID, and an environment's overrides the top's);
 * - a deploy redirect in `dir`, which would hand wrangler another configuration;
 * - an environment with no `name` of its own (wrangler would fall back to `<top-level name>-<env>`) or another Worker's;
 * - whatever `expect` refuses;
 * - a call bringing its own target flag.
 * Each call prints the target it checked.
 */
export function targetedWrangler(target: WranglerTarget, run: WranglerRun = wrangler, print: (line: string) => void = console.log) {
  const { worker, account, dir, config: file, env } = target;
  let configuration: Record<string, unknown>;
  try {
    configuration = readWranglerJsonc(file);
  } catch (error) {
    throw new Error(`${file} cannot be read as a wrangler configuration (${error instanceof Error ? error.message : String(error)}): refusing to deploy`, { cause: error });
  }
  const section = env === undefined ? undefined : (configuration.env as Record<string, unknown> | undefined)?.[env];
  if (env !== undefined && (section === null || typeof section !== 'object' || Array.isArray(section))) throw new Error(`${file} has no environment ${env}: refusing to deploy`);
  const { account_id: top } = configuration as { account_id?: unknown };
  if (top !== undefined && top !== account) throw new Error(`${file} sets account_id ${String(top)}, not ${account}: refusing to deploy`);
  const inEnv = (section as { account_id?: unknown } | undefined)?.account_id;
  if (inEnv !== undefined && inEnv !== account) throw new Error(`${file} sets account_id ${String(inEnv)} in its environment ${env}, not ${account}: refusing to deploy`);
  if (existsSync(join(dir, DEPLOY_REDIRECT))) throw new Error(`${join(dir, DEPLOY_REDIRECT)} would redirect wrangler to another configuration: refusing to deploy`);
  if (env !== undefined) {
    const { name } = section as { name?: unknown };
    if (typeof name !== 'string' || name === '') throw new Error(`${file} gives its environment ${env} no name of its own, so wrangler would derive one: refusing to deploy`);
    if (name !== worker) throw new Error(`${file}'s environment ${env} names the Worker ${name}, not ${worker}: refusing to deploy`);
  }
  const problem = target.expect?.(configuration);
  if (problem) throw new Error(`${file}: ${problem}: refusing to deploy`);
  return (args: string[], input?: string): Promise<string> => {
    const chooser = args.find((arg) => TARGET_FLAGS.includes(arg.split('=')[0]));
    if (chooser) return Promise.reject(new Error(`wrangler ${args[0]}: ${chooser} would choose the Worker; the config names it (${worker})`));
    const named = [...args, ...(env === undefined ? ['--name', worker] : ['--env', env]), '--config', file, '--env-file', '/dev/null'];
    // The Worker wrangler will act on: the one --name gives, or the environment's own name, checked above.
    const acted = env === undefined ? named[named.lastIndexOf('--name') + 1] : worker;
    if (acted !== worker) return Promise.reject(new Error(`wrangler ${args[0]} would act on ${acted}, not ${worker}`));
    print(`wrangler target ${acted} (config worker ${worker}, account ${account}): ${args.slice(0, args[0] === 'secret' ? 3 : 1).join(' ')}`);
    return run(named, input, { CLOUDFLARE_ACCOUNT_ID: account }, dir);
  };
}

/**
 * The hub's form of the runner (`targetedWrangler`), held to the config's Worker and account: every call is given
 * `--name <config.worker>` and the wrangler configuration `file` by path (wrangler.jsonc unless given: a deploy gives
 * the one it wrote, `writeRunConfig`), from the app's directory. Refused first, a config whose Worker is not the one its
 * host names (`<worker>.<subdomain>.workers.dev`), which would deploy one Worker under another's Access. Without this a
 * staging config pushes its variables onto the Worker wrangler.jsonc names, the production `desk-hub`.
 */
export function workerWrangler(config: DeployConfig, run: WranglerRun = wrangler, print: (line: string) => void = console.log, file: string = join(appDir(), 'wrangler.jsonc')) {
  checkTarget(config, 'deploy');
  return targetedWrangler({ worker: config.worker, account: config.account, dir: appDir(), config: file }, run, print);
}

export type DeployOptions = {
  accessOnly?: boolean;
  putApiToken?: boolean;
  assets?: string;
  /** What the web build is, for the build's name (`smns-erb-web@0fa05392`, say). */
  web?: string;
  /** Appended to the build's name: a redeploy that must be a new version of the code says why. */
  buildSuffix?: string;
  quiet?: boolean;
};

/** The build's name, which every Worker answer carries as `X-Desk-Build`: the hub's commit (`+dirty` when its tree
 * differs from it), and the web build's when one is named. */
export function buildName(options: DeployOptions): string {
  const git = (...args: string[]) => execFileSync('git', ['-C', appDir(), ...args], { encoding: 'utf8' }).trim();
  const dirty = git('status', '--porcelain', '--', '.') !== '';
  return [`hub@${git('rev-parse', '--short=8', 'HEAD')}${dirty ? '+dirty' : ''}`, options.web && `web@${options.web}`, options.buildSuffix].filter(Boolean).join(' ');
}

/** Parses the options every command that deploys shares: the config, the org, the web build. */
export function deployArgs(argv: string[], extra: ParseArgsOptionsConfig = {}) {
  const parsed = parseArgs({
    args: argv,
    options: {
      config: { type: 'string', multiple: true, default: [join(appDir(), 'deploy', 'config.json')] },
      'org-id': { type: 'string' },
      'org-name': { type: 'string' },
      assets: { type: 'string' },
      web: { type: 'string' },
      ...extra,
    },
  }).values as Record<string, string | string[] | boolean | undefined>;
  // parseArgs keeps the last of a repeated option; a deploy names its deployment once.
  const configs = parsed.config as string[];
  if (configs.length > 1) throw new Error(`--config given ${configs.length} times (${configs.join(', ')}): name one deployment`);
  const values = { ...parsed, config: configs[0] } as Record<string, string | boolean | undefined>;
  const config = readDeployConfig(values.config as string);
  if (values['org-id']) config.org.id = values['org-id'] as string;
  if (values['org-name']) config.org.name = values['org-name'] as string;
  return { config, values };
}

export async function main(argv: string[]): Promise<number> {
  const { config, values } = deployArgs(argv, {
    'access-only': { type: 'boolean', default: false },
    'put-api-token': { type: 'boolean', default: false },
  });
  const secrets = await readSecrets();
  if (!secrets.CF_ACCESS_SETUP_TOKEN || (!values['access-only'] && !secrets.CF_DESK_HUB_SERVICE_TOKENS)) {
    console.error('CF_ACCESS_SETUP_TOKEN and CF_DESK_HUB_SERVICE_TOKENS, in the environment or on stdin (deploy/README.md)');
    return 2;
  }
  await deployHub(config, secrets, {
    accessOnly: values['access-only'] as boolean,
    putApiToken: values['put-api-token'] as boolean,
    assets: values.assets as string | undefined,
    web: values.web as string | undefined,
  });
  return 0;
}

/** What `deployHub` reaches the account through: wrangler and Cloudflare's API (suites pass fakes), and where each
 * wrangler call's target line goes (the console unless given). */
export type DeployIo = { wrangler: WranglerRun; fetch: typeof fetch; print?: (line: string) => void };

/** The target check and the store's, then Access, then the Worker, then its missing secrets. */
export async function deployHub(
  config: DeployConfig,
  secrets: Record<string, string | undefined>,
  options: DeployOptions = {},
  io: DeployIo = { wrangler, fetch },
): Promise<void> {
  // 0. The Worker every wrangler call will act on, and the store's part, checked before anything is changed; then the
  // wrangler configuration this run deploys, which every wrangler call of the run names and which goes with the run.
  checkTarget(config, 'deploy');
  const store = storeDeploy(config, secrets.DESK_STORE_SITES);
  const sites = store.vars.STORE_SITES ? store.vars.STORE_SITES.split(',') : [];
  const file = writeRunConfig(config, store);
  try {
    await deploySteps(config, secrets, options, io, workerWrangler(config, io.wrangler, io.print, file), sites);
  } finally {
    rmSync(file, { force: true });
  }
}

/** Access, the Worker and its secrets, every wrangler call through `worker`; `sites`, the hosts the input names. */
async function deploySteps(config: DeployConfig, secrets: Record<string, string | undefined>, options: DeployOptions, io: DeployIo, worker: ReturnType<typeof workerWrangler>, sites: string[]): Promise<void> {
  const log = options.quiet ? () => {} : console.log;
  // 1. Access, before anything is deployed behind it.
  const api = cfApi(secrets.CF_ACCESS_SETUP_TOKEN!, config.account, io.fetch);
  const organization = await api.request<{ auth_domain?: string }>('GET', '/access/organizations');
  if (!organization.auth_domain) throw new Error('the account has no Zero Trust organization: finish its onboarding first');
  const issuer = `https://${organization.auth_domain}`;
  // The sites Access guards: every one the application already lists, and those the input names (access.ts).
  const guarded = guardedSites(await listedSites(api, config.worker, config.host), sites);
  // None of them the other deployment's: staging handed production's STORE_SITES (or the reverse) writes nothing.
  const other = otherDeploymentWorker(config.worker);
  if (guarded.length > 0 && other !== null) await refuseOtherDeployment(api, other, guarded);
  const access = await reconcileAccess(
    api,
    accessPlan({ name: config.worker, host: config.host, ownerEmail: config.ownerEmail, sessionDuration: config.sessionDuration, guarded }),
  );
  if (guarded.length > 0) await confirmSites(api, access.apps[config.worker], { name: config.worker, host: config.host }, guarded);
  log(`Access: applications ${Object.keys(access.apps).join(', ')} in place; team ${issuer}; AUD ${access.aud}${guarded.length > 0 ? `; guarding ${guarded.join(', ')}` : ''}`);
  if (options.accessOnly) return;

  // 2. The Worker, with its variables on the command line (wrangler.jsonc's stay empty), and the web app's build:
  // apps/desk-web/dist as wrangler.jsonc names it, or a build made elsewhere (--assets).
  if (!options.assets) mkdirSync(join(appDir(), '..', 'desk-web', 'dist'), { recursive: true });
  else if (!existsSync(join(options.assets, 'index.html'))) throw new Error(`${options.assets} holds no web build (no index.html)`);
  const vars = deployVars(config, { issuer, aud: access.aud });
  const assets = options.assets ? ['--assets', options.assets] : [];
  const build = buildName(options);
  log(await worker(['deploy', ...assets, '--define', `DESK_BUILD:${JSON.stringify(build)}`, ...Object.entries(vars).flatMap(([name, value]) => ['--var', `${name}:${value}`])]));
  log(`deployed ${config.worker} to https://${config.host} (org ${config.org.id}), build "${build}"`);

  // 3. Its secrets, each put only when missing (CF_API_TOKEN again with --put-api-token, to rotate it).
  const present = new Set((JSON.parse(await worker(['secret', 'list', '--format', 'json'])) as Array<{ name: string }>).map((s) => s.name));
  if (!present.has('CF_API_TOKEN') || options.putApiToken) {
    if (!secrets.CF_DESK_HUB_SERVICE_TOKENS) throw new Error('CF_DESK_HUB_SERVICE_TOKENS is needed to put CF_API_TOKEN');
    await worker(['secret', 'put', 'CF_API_TOKEN'], secrets.CF_DESK_HUB_SERVICE_TOKENS);
    log('put CF_API_TOKEN');
  }
  if (!present.has('VAPID_KEY')) {
    await worker(['secret', 'put', 'VAPID_KEY'], await generateVapidKey());
    log('put VAPID_KEY (generated; never written anywhere else)');
  }
}
