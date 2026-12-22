// The deploy tool's part of the hosted store (docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md, M5; acceptance
// 13): a deployment's `store` decides what the wrangler configuration the tool deploys binds and sets. With "on" it binds
// the bucket `<worker>-store` and sets the switch and the sites, which the deploy is given (`DESK_STORE_SITES`); with
// "off" it binds the bucket and leaves the switch off; with neither it binds no bucket; with the store on and no sites
// the tool refuses before anything is changed. The configuration is written for each run, under a name of its own, so
// two runs at once each deploy their own. Stubs only: wrangler and Cloudflare's API are fakes, and the configurations
// name hosts under `.test`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeployConfig } from '../../deploy/config.ts';
import { deployHub, main, type WranglerRun } from '../../deploy/deploy.ts';

process.env.DESK_HUB_APP ??= join(import.meta.dirname, '../..');

/** Where a deploy's wrangler target lines go here: nowhere (`workerWrangler`'s own suite reads them). */
const silent = () => {};
const app = process.env.DESK_HUB_APP;

/** wrangler.jsonc as the tool reads it. */
const source = JSON.parse(readFileSync(join(app, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '')) as Record<string, unknown>;
const sourceVars = source.vars;
/** Everything of it but the bucket and the variables, which a deploy's configuration sets. */
const sourceRest = Object.fromEntries(Object.entries(source).filter(([key]) => key !== 'r2_buckets' && key !== 'vars'));

/** A deployment of a Worker of its own, on a `.test` host. */
const deployment = (worker: string, store?: unknown): DeployConfig => ({
  account: 'account-test',
  worker,
  host: `${worker}.example.test`,
  ownerEmail: 'owner@example.test',
  sessionDuration: '720h',
  org: { id: 'org-test', name: 'Test org' },
  ...(store === undefined ? {} : { store: store as DeployConfig['store'] }),
});

const SECRETS = { CF_ACCESS_SETUP_TOKEN: 'setup-token', CF_DESK_HUB_SERVICE_TOKENS: 'service-tokens' };

/** A web build to deploy, so a run never touches apps/desk-web/dist. */
const assets = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-store-deploy-test-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  return dir;
})();

/** An account with no Access objects yet, which makes each one it is asked for, and reads back one it made by id (a
 * deploy reads the hub's application back after writing it). */
function fakeAccount() {
  const calls: string[] = [];
  const made = new Map<string, unknown>();
  let next = 0;
  const fetcher = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/client\/v4\/accounts\/[^/]+/, '');
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${path}`);
    const ok = (result: unknown) => new Response(JSON.stringify({ success: true, result }));
    if (path === '/access/organizations') return ok({ auth_domain: 'team.example.test' });
    const id = path.split('/')[3];
    if (method === 'GET' && id && made.has(id)) return ok(made.get(id));
    if (method === 'GET') return ok([]);
    if (method === 'POST') {
      const record = { ...(JSON.parse(String(init!.body)) as object), id: `id-${++next}`, aud: `aud-${next}` };
      made.set(record.id, record);
      return ok(record);
    }
    return new Response(JSON.stringify({ success: false, errors: [{ code: 0, message: `unexpected ${method} ${path}` }] }), { status: 400 });
  }) as typeof fetch;
  return { fetcher, calls };
}

type Call = { args: string[]; file: string; config: Record<string, unknown> };

/** A fake wrangler that reads the configuration each call names, at the moment of the call. `deploy` runs `during`. */
function fakeWrangler(during: (call: Call) => Promise<void> = async () => {}) {
  const calls: Call[] = [];
  const run: WranglerRun = async (args) => {
    const file = args[args.indexOf('--config') + 1];
    const call = { args, file, config: JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> };
    calls.push(call);
    if (args[0] === 'deploy') await during(call);
    return args[0] === 'secret' && args[1] === 'list' ? '[]' : 'ok';
  };
  return { run, calls };
}

/** Deploys `config` with fakes; the wrangler calls it made. */
async function deployed(config: DeployConfig, sites?: string, wrangler = fakeWrangler()): Promise<Call[]> {
  await deployHub(config, { ...SECRETS, ...(sites === undefined ? {} : { DESK_STORE_SITES: sites }) }, { assets, quiet: true }, { wrangler: wrangler.run, fetch: fakeAccount().fetcher, print: silent });
  return wrangler.calls;
}

/** The run configurations of `worker` left in the app's directory. */
const leftOf = (worker: string) => readdirSync(app).filter((name) => name.startsWith(`wrangler.deploy.${worker}.`));

describe('the configuration a deploy writes', () => {
  it('with the store on, binds the bucket named for the Worker and sets the switch and the sites, and is named by every call of the run', async () => {
    const calls = await deployed(deployment('hub-on', 'on'), 'site.test, other.site.test');
    expect(calls.map((c) => c.args.slice(0, 2).join(' '))).toEqual(['deploy --assets', 'secret list', 'secret put', 'secret put']);
    const [file] = new Set(calls.map((c) => c.file));
    expect(calls.every((c) => c.file === file)).toBe(true);
    expect(calls[0].config).toEqual({
      ...sourceRest,
      r2_buckets: [{ binding: 'STORE_BYTES', bucket_name: 'hub-on-store' }],
      vars: { ...(sourceVars as object), STORE_ON: 'on', STORE_SITES: 'site.test,other.site.test' },
    });
    // Beside wrangler.jsonc, so the paths it holds resolve as that file's; under a name of the run's own, which git
    // ignores; and gone once the run ends.
    expect(dirname(file)).toBe(app);
    expect(basename(file)).toMatch(/^wrangler\.deploy\.hub-on\.[0-9a-f]{16}\.json$/);
    expect(spawnSync('git', ['-C', app, 'check-ignore', '-q', basename(file)]).status).toBe(0);
    expect(existsSync(file)).toBe(false);
  });

  it('with the store off, binds the bucket and leaves the switch off', async () => {
    const [deploy] = await deployed(deployment('hub-off', 'off'), 'site.test');
    expect(deploy.config).toEqual({ ...sourceRest, r2_buckets: [{ binding: 'STORE_BYTES', bucket_name: 'hub-off-store' }], vars: sourceVars });
  });

  it('with no store, binds no bucket', async () => {
    const [deploy] = await deployed(deployment('hub-none'));
    expect(deploy.config).toEqual({ ...sourceRest, vars: sourceVars });
  });

  it('with the store on and no hosts at all, sets the sites empty: only a native device presses', async () => {
    const [deploy] = await deployed(deployment('hub-nosite', 'on'), 'none');
    expect(deploy.config.vars).toEqual({ ...(sourceVars as object), STORE_ON: 'on', STORE_SITES: '' });
  });

  it('is deleted when the run fails', async () => {
    const failing: WranglerRun = async (args) => {
      if (args[0] === 'deploy') throw new Error('wrangler deploy exited 1');
      return '[]';
    };
    await expect(deployHub(deployment('hub-fails', 'on'), { ...SECRETS, DESK_STORE_SITES: 'site.test' }, { assets, quiet: true }, { wrangler: failing, fetch: fakeAccount().fetcher, print: silent })).rejects.toThrow(/exited 1/);
    expect(leftOf('hub-fails')).toEqual([]);
  });
});

describe('a deploy with the store on', () => {
  it('refuses before Access or the Worker is touched when it is given no sites, or sites the hub would not take', async () => {
    const cases: Array<[string | undefined, RegExp]> = [
      [undefined, /DESK_STORE_SITES is not given, or given empty/],
      ['', /DESK_STORE_SITES is not given, or given empty/],
      ['Site.test', /"Site\.test", not a host/],
      ['https://site.test', /not a host/],
      ['site.test:443', /not a host/],
      ['site.test,', /"", not a host/],
      ['site.test,site.test', /a host twice or more than 8/],
      [Array.from({ length: 9 }, (_, i) => `s${i}.test`).join(','), /a host twice or more than 8/],
    ];
    for (const [sites, refused] of cases) {
      const wrangler = fakeWrangler();
      const account = fakeAccount();
      const secrets = { ...SECRETS, ...(sites === undefined ? {} : { DESK_STORE_SITES: sites }) };
      await expect(deployHub(deployment('hub-refused', 'on'), secrets, { assets, quiet: true }, { wrangler: wrangler.run, fetch: account.fetcher, print: silent }), String(sites)).rejects.toThrow(refused);
      expect(wrangler.calls, String(sites)).toEqual([]);
      expect(account.calls, String(sites)).toEqual([]);
    }
    expect(leftOf('hub-refused')).toEqual([]);
  });

  it('is refused for a store that is neither on nor off', async () => {
    const account = fakeAccount();
    await expect(deployHub(deployment('hub-other', 'yes'), { ...SECRETS, DESK_STORE_SITES: 'site.test' }, { assets, quiet: true }, { wrangler: fakeWrangler().run, fetch: account.fetcher, print: silent })).rejects.toThrow(/store is "yes", not "on" or "off"/);
    expect(account.calls).toEqual([]);
  });
});

describe('two runs at once, for two deployments', () => {
  it('each deploy the configuration written for its own, though both were written before either deployed', async () => {
    let arrived = 0;
    let both!: () => void;
    const met = new Promise<void>((resolve) => (both = resolve));
    // Each run's deploy waits until the other's has begun: both configurations are on disk together, and each is read
    // again after the other was written.
    const reread: Record<string, Record<string, unknown>> = {};
    const during = async (call: Call) => {
      if (++arrived === 2) both();
      await met;
      reread[call.args[call.args.lastIndexOf('--name') + 1]] = JSON.parse(readFileSync(call.file, 'utf8')) as Record<string, unknown>;
    };
    const [on, off] = await Promise.all([deployed(deployment('hub-first', 'on'), 'site.test', fakeWrangler(during)), deployed(deployment('hub-second', 'off'), undefined, fakeWrangler(during))]);
    expect(on[0].file).not.toBe(off[0].file);
    for (const config of [on[0].config, reread['hub-first']]) {
      expect(config.r2_buckets).toEqual([{ binding: 'STORE_BYTES', bucket_name: 'hub-first-store' }]);
      expect(config.vars).toMatchObject({ STORE_ON: 'on', STORE_SITES: 'site.test' });
    }
    for (const config of [off[0].config, reread['hub-second']]) {
      expect(config.r2_buckets).toEqual([{ binding: 'STORE_BYTES', bucket_name: 'hub-second-store' }]);
      expect(config.vars).toEqual(sourceVars);
    }
    expect([...leftOf('hub-first'), ...leftOf('hub-second')]).toEqual([]);
  });
});

describe('the sites as the command reads them', () => {
  // `deployment deploy` itself (`main`): its inputs read from the environment and stdin as the deploy scripts hand them
  // over, the configuration a file of the run's own. Nothing reaches the account: a refusal comes before Access, and a
  // deploy let through meets the suites' network guard at its first Access call.
  const stdin = Object.getOwnPropertyDescriptor(process, 'stdin')!;
  const fed = (text: string) => Object.defineProperty(process, 'stdin', { value: Readable.from([Buffer.from(text)]), configurable: true });
  afterEach(() => {
    Object.defineProperty(process, 'stdin', stdin);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const configFile = () => {
    const path = join(mkdtempSync(join(tmpdir(), 'desk-store-deploy-config-')), 'config.json');
    writeFileSync(path, JSON.stringify(deployment('hub-stdin', 'on')));
    return path;
  };
  const tokens = 'CF_ACCESS_SETUP_TOKEN=setup-token\nCF_DESK_HUB_SERVICE_TOKENS=service-tokens\n';

  it('takes a DESK_STORE_SITES line given empty as empty, never the environment’s value, and refuses it', async () => {
    vi.stubEnv('DESK_STORE_SITES', 'elsewhere.test');
    const fetched = vi.spyOn(globalThis, 'fetch');
    fed(`${tokens}DESK_STORE_SITES=\n`);
    await expect(main(['--config', configFile()])).rejects.toThrow(/DESK_STORE_SITES is not given, or given empty/);
    expect(fetched).not.toHaveBeenCalled();
    expect(leftOf('hub-stdin')).toEqual([]);
  });

  it('falls back to the environment only when stdin gives no line for it', async () => {
    vi.stubEnv('DESK_STORE_SITES', 'site.test');
    fed(tokens);
    // Past the store's check: the run reaches Access, which the suites' guard refuses.
    await expect(main(['--config', configFile()])).rejects.toThrow(/no network in tests/);
    vi.stubEnv('DESK_STORE_SITES', '');
    fed(tokens);
    await expect(main(['--config', configFile()])).rejects.toThrow(/DESK_STORE_SITES is not given, or given empty/);
    expect(leftOf('hub-stdin')).toEqual([]);
  });
});
