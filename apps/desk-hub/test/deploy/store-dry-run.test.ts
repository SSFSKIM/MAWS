// What wrangler itself makes of the configuration the deploy tool writes (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md,
// M5): store-deploy.test.ts reads that file with a fake wrangler; here the package's own wrangler reads it, as a deploy
// hands it over, in a dry run, for each of the three stores a deployment can have. `deployHub` runs whole against a fake
// account; its `deploy` call goes to the real wrangler with `--dry-run --outdir` added, and its secret calls are answered
// here. A dry run resolves no account (wrangler 4.151's `mergeSharedConfigArgs`), and the child is sealed besides: a fake
// account id, no token (`wranglerEnv`), an empty home with no login, and every request it would make sent to a proxy on
// a closed loopback port, so a dry run that needed the network would fail here. A dry run computes no migrations: wrangler
// resolves them against the Worker's deployed migration tag, which only the account holds. What stands for them is
// wrangler's validation of the file, which warns of Durable Objects with no migrations.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import type { DeployConfig } from '../../deploy/config.ts';
import { deployHub, wranglerEnv, type WranglerRun } from '../../deploy/deploy.ts';

process.env.DESK_HUB_APP ??= join(import.meta.dirname, '../..');
const app = process.env.DESK_HUB_APP;
/** The wrangler the tool runs (deploy.ts's `wrangler`): the app's own package. */
const bin = join(dirname(createRequire(join(app, 'package.json')).resolve('wrangler/package.json')), 'bin', 'wrangler.js');

const scratch = mkdtempSync(join(tmpdir(), 'desk-store-dry-run-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const home = join(scratch, 'home');
mkdirSync(home);
/** A web build to deploy, as the deploy scripts pass one (`--assets`). */
const assets = join(scratch, 'assets');
mkdirSync(assets);
writeFileSync(join(assets, 'index.html'), '<!doctype html>');

/** A loopback port nothing listens on (the discard port): where every request of the child goes. */
const NOWHERE = 'http://127.0.0.1:9';
/** Added to the environment the tool gives wrangler: no login to find, and no way out. */
const SEALED = { HOME: home, XDG_CONFIG_HOME: home, HTTPS_PROXY: NOWHERE, HTTP_PROXY: NOWHERE, https_proxy: NOWHERE, http_proxy: NOWHERE, NO_PROXY: '', no_proxy: '' };
/** What wrangler prints on stderr for the proxy above, and nothing of the configuration's. */
const PROXY_NOTICE = 'Proxy environment variables detected';

/** A deployment of a Worker of its own, on a `.test` host, in a fake account. */
const deployment = (worker: string, store?: DeployConfig['store']): DeployConfig => ({
  account: 'account-test',
  worker,
  host: `${worker}.example.test`,
  ownerEmail: 'owner@example.test',
  sessionDuration: '720h',
  org: { id: 'org-test', name: 'Test org' },
  ...(store === undefined ? {} : { store }),
});

/** An account with no Access objects yet, which makes each one it is asked for, and reads back one it made by id (a
 * deploy reads the hub's application back after writing it). */
const account = (() => {
  const made = new Map<string, unknown>();
  let next = 0;
  return (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/client\/v4\/accounts\/[^/]+/, '');
    const ok = (result: unknown) => new Response(JSON.stringify({ success: true, result }));
    if (path === '/access/organizations') return ok({ auth_domain: 'team.example.test' });
    const id = path.split('/')[3];
    if ((init?.method ?? 'GET') === 'GET') return ok(id && made.has(id) ? made.get(id) : []);
    const record = { ...(JSON.parse(String(init!.body)) as object), id: `id-${++next}`, aud: `aud-${next}` };
    made.set(record.id, record);
    return ok(record);
  }) as typeof fetch;
})();

type DryRun = { file: string; code: number | null; stdout: string; stderr: string; outdir: string };

/** The real wrangler, from the app's directory, its stdout and stderr kept apart and without colour codes. */
function spawnWrangler(args: string[], env: Record<string, string>): Promise<Omit<DryRun, 'file' | 'outdir'>> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout: stripVTControlCharacters(stdout), stderr: stripVTControlCharacters(stderr) }));
  });
}

/** Deploys `config` with the store's sites `sites`; its one `deploy`, dry, as wrangler ran it. */
async function dryRun(config: DeployConfig, sites?: string): Promise<DryRun> {
  const outdir = mkdtempSync(join(scratch, 'out-'));
  const runs: DryRun[] = [];
  const run: WranglerRun = async (args, _input, env = {}) => {
    if (args[0] !== 'deploy') return args[1] === 'list' ? '[]' : '';
    const file = args[args.lastIndexOf('--config') + 1];
    const result = await spawnWrangler([...args, '--dry-run', '--outdir', outdir], wranglerEnv(process.env, { ...env, ...SEALED }));
    runs.push({ file, outdir, ...result });
    if (result.code !== 0) throw new Error(`wrangler deploy --dry-run exited ${result.code}\n${result.stdout}\n${result.stderr}`);
    return result.stdout;
  };
  const secrets = { CF_ACCESS_SETUP_TOKEN: 'setup-token', CF_DESK_HUB_SERVICE_TOKENS: 'service-tokens', ...(sites === undefined ? {} : { DESK_STORE_SITES: sites }) };
  await deployHub(config, secrets, { assets, quiet: true }, { wrangler: run, fetch: account, print: () => {} });
  expect(runs).toHaveLength(1);
  return runs[0];
}

/** A binding as wrangler lists it: `env.<name> (<value>)`, then its kind. */
const binding = (name: string, value: string, kind: string) => new RegExp(`env\\.${name} \\(${value.replace(/[.()"]/g, '\\$&')}\\)\\s+${kind}`);

/** What every mode shows: wrangler read the run's own file, bundled the Worker, bound its four Durable Objects, and had
 * nothing to warn of in the file, migrations included. */
function expectRead(run: DryRun, worker: string) {
  expect(basename(run.file)).toMatch(new RegExp(`^wrangler\\.deploy\\.${worker}\\.[0-9a-f]{16}\\.json$`));
  expect(run.stdout).toContain('--dry-run: exiting now.');
  expect(existsSync(join(run.outdir, 'worker.js'))).toBe(true);
  for (const [name, className] of [['PROJECT', 'Project'], ['MACHINE', 'Machine'], ['REGISTRY', 'Registry'], ['STORE', 'Store']]) {
    expect(run.stdout).toMatch(binding(name, className, 'Durable Object'));
  }
  expect(run.stderr.split('\n').filter((line) => line.trim() !== '' && !line.includes(PROXY_NOTICE))).toEqual([]);
}

describe('wrangler, given the configuration a deploy writes', () => {
  it('with the store on, binds the bucket and sets the switch and the sites', async () => {
    const run = await dryRun(deployment('hub-dry-on', 'on'), 'site.test, other.site.test');
    expectRead(run, 'hub-dry-on');
    expect(run.stdout).toMatch(binding('STORE_BYTES', 'hub-dry-on-store', 'R2 Bucket'));
    expect(run.stdout).toMatch(binding('STORE_ON', '"on"', 'Environment Variable'));
    expect(run.stdout).toMatch(binding('STORE_SITES', '"site.test,other.site.test"', 'Environment Variable'));
  }, 120_000);

  it('with the store off, binds the bucket and sets no switch', async () => {
    const run = await dryRun(deployment('hub-dry-off', 'off'));
    expectRead(run, 'hub-dry-off');
    expect(run.stdout).toMatch(binding('STORE_BYTES', 'hub-dry-off-store', 'R2 Bucket'));
    expect(run.stdout).not.toMatch(/env\.STORE_(ON|SITES)\b/);
  }, 120_000);

  it('with no store, binds no bucket and sets no switch', async () => {
    const run = await dryRun(deployment('hub-dry-none'));
    expectRead(run, 'hub-dry-none');
    expect(run.stdout).not.toMatch(/env\.STORE_(BYTES|ON|SITES)\b/);
  }, 120_000);
});
