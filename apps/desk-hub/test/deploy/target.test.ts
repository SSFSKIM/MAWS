// The deploy tool names the Worker it acts on (O11 M2): every wrangler call carries `--name <config.worker>`, and a
// call whose target is not the config's Worker is refused before it runs. So a staging config can never reach the
// production Worker `desk-hub`, and production's config still deploys production as it did. Stubs only: wrangler and
// Cloudflare's API are fakes here, never the deployment.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDeployConfig, type DeployConfig } from '../../deploy/config.ts';
import { deployArgs, deployHub, workerWrangler, type WranglerRun } from '../../deploy/deploy.ts';

process.env.DESK_HUB_APP ??= join(import.meta.dirname, '../..');

/** Where a deploy's wrangler target lines go here: nowhere (`workerWrangler`'s own suite reads them). */
const silent = () => {};

const production = readDeployConfig(join(import.meta.dirname, '../../deploy/config.json'));
const staging = readDeployConfig(join(import.meta.dirname, '../../deploy/staging.json'));

/** A web build to deploy, so a run never touches apps/desk-web/dist. */
const assets = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-target-test-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  return dir;
})();

/** A fake wrangler: records each call, answers `secret list` with the secrets it is told the Worker holds. */
function fakeWrangler(holds: string[] = []) {
  const calls: Array<{ args: string[]; input?: string; env?: Record<string, string> }> = [];
  const run: WranglerRun = async (args, input, env) => {
    calls.push({ args, input, env });
    return args[0] === 'secret' && args[1] === 'list' ? JSON.stringify(holds.map((name) => ({ name, type: 'secret_text' }))) : 'ok';
  };
  return { run, calls };
}

/** A fake of the account's Access API, already holding production's Access objects (as their names). */
function fakeAccount() {
  const policies = new Map<string, Record<string, unknown>>();
  const apps = new Map<string, Record<string, unknown>>();
  let next = 0;
  const prodId = (name: string) => `prod-${name.replaceAll(' ', '-')}`;
  for (const name of ['desk-hub owner', 'desk-hub machines', 'desk-hub public paths']) policies.set(prodId(name), { id: prodId(name), name, include: [{ prod: {} }] });
  for (const name of ['desk-hub', 'desk-hub public paths']) apps.set(prodId(name), { id: prodId(name), name, aud: `aud-${name}` });
  const before = JSON.stringify([...policies.values(), ...apps.values()]);
  const calls: string[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace(/^\/client\/v4\/accounts\/[^/]+/, '');
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${path}`);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    const ok = (result: unknown) => new Response(JSON.stringify({ success: true, result }));
    if (path === '/access/organizations') return ok({ auth_domain: 'team.cloudflareaccess.com' });
    const table = path.startsWith('/access/policies') ? policies : path.startsWith('/access/apps') ? apps : undefined;
    const id = path.split('/')[3];
    if (table && method === 'GET' && !id) return ok([...table.values()]);
    if (table && method === 'GET' && id && table.has(id)) return ok(table.get(id));
    if (table && method === 'POST' && !id) {
      const record = { ...body, id: `id-${++next}`, ...(table === apps ? { aud: `aud-${next}` } : {}) };
      table.set(record.id, record);
      return ok(record);
    }
    if (table && method === 'PUT' && id && table.has(id)) {
      table.set(id, { ...table.get(id), ...body, id });
      return ok(table.get(id));
    }
    return new Response(JSON.stringify({ success: false, errors: [{ code: 0, message: `unexpected ${method} ${path}` }] }), { status: 400 });
  }) as typeof fetch;
  const production = () => JSON.stringify([...policies.values(), ...apps.values()].filter((r) => String(r.id).startsWith('prod-')));
  return { fetcher, calls, policies, apps, unchanged: () => production() === before };
}

/** What the guard appends to every call of a deploy: the Worker, the configuration the run wrote by path, and no .env. */
const pinned = (worker: string, file: string) => ['--name', worker, '--config', file, '--env-file', '/dev/null'];
/** The configuration a call names, which a deploy writes for its run beside wrangler.jsonc (store-deploy.test.ts). */
const configOf = (args: string[]) => args[args.indexOf('--config') + 1];

// DESK_STORE_SITES: a deployment whose configuration turns the store on is refused without it (deploy.ts, `storeDeploy`);
// one with no `store` reads it not at all, so these runs hold whatever the two configurations say.
const SECRETS = { CF_ACCESS_SETUP_TOKEN: 'setup-token', CF_DESK_HUB_SERVICE_TOKENS: 'service-tokens', DESK_STORE_SITES: 'none' };

/** The `--name` a wrangler argv carries: what wrangler takes as the Worker. */
const named = (args: string[]) => args[args.lastIndexOf('--name') + 1];

describe('deploying with the staging configuration', () => {
  it('names desk-hub-staging on every wrangler call, and never desk-hub', async () => {
    const wrangler = fakeWrangler();
    const account = fakeAccount();
    await deployHub(staging, SECRETS, { assets, quiet: true }, { wrangler: wrangler.run, fetch: account.fetcher, print: silent });
    expect(wrangler.calls.map((c) => c.args.slice(0, 2).join(' '))).toEqual(['deploy --assets', 'secret list', 'secret put', 'secret put']);
    for (const { args, env } of wrangler.calls) {
      expect(args.filter((a) => a === '--name')).toHaveLength(1);
      expect(named(args)).toBe('desk-hub-staging');
      expect(env).toEqual({ CLOUDFLARE_ACCOUNT_ID: staging.account });
    }
    expect(wrangler.calls[0].args).toContain('ORG_ID:staging-ssfskim2');
  });

  it("leaves production's Access objects as they were, and makes staging's own", async () => {
    const account = fakeAccount();
    await deployHub(staging, SECRETS, { assets, quiet: true }, { wrangler: fakeWrangler().run, fetch: account.fetcher, print: silent });
    expect(account.unchanged()).toBe(true);
    expect(account.calls.filter((c) => c.includes('/prod-'))).toEqual([]);
    const made = [...account.apps.values(), ...account.policies.values()].filter((r) => !String(r.id).startsWith('prod-')).map((r) => r.name);
    expect(made.sort()).toEqual(['desk-hub-staging', 'desk-hub-staging machines', 'desk-hub-staging owner', 'desk-hub-staging public paths', 'desk-hub-staging public paths'].sort());
  });
});

describe("deploying with production's configuration", () => {
  it('puts a missing secret on desk-hub alone, its value on stdin, and leaves one it holds', async () => {
    const wrangler = fakeWrangler(['VAPID_KEY']);
    await deployHub(production, SECRETS, { assets, quiet: true }, { wrangler: wrangler.run, fetch: fakeAccount().fetcher, print: silent });
    // The VAPID key it holds is never put again: the push subscriptions are bound to it.
    expect(wrangler.calls).toHaveLength(3);
    expect(wrangler.calls[2]).toMatchObject({ args: ['secret', 'put', 'CF_API_TOKEN', ...pinned('desk-hub', configOf(wrangler.calls[0].args))], input: 'service-tokens' });
  });
});

describe('the target guard', () => {
  const mismatched: DeployConfig = { ...staging, worker: 'desk-hub' };

  it('refuses a config whose Worker is not the one its host names, before Access or wrangler is touched', async () => {
    const wrangler = fakeWrangler();
    const account = fakeAccount();
    await expect(deployHub(mismatched, SECRETS, { assets, quiet: true }, { wrangler: wrangler.run, fetch: account.fetcher, print: silent })).rejects.toThrow(
      /desk-hub-staging\.opencognita-platform\.workers\.dev is not the Worker desk-hub's/,
    );
    expect(wrangler.calls).toEqual([]);
    expect(account.calls).toEqual([]);
  });

  it('prints the target it checked for each call, and no value', async () => {
    const lines: string[] = [];
    const wrangler = fakeWrangler();
    const run = workerWrangler(staging, wrangler.run, (line) => lines.push(line));
    await run(['secret', 'put', 'CF_API_TOKEN'], 'service-tokens');
    await run(['deploy', '--var', 'ORG_ID:staging-ssfskim2']);
    expect(lines).toEqual([
      `wrangler target desk-hub-staging (config worker desk-hub-staging, account ${staging.account}): secret put CF_API_TOKEN`,
      `wrangler target desk-hub-staging (config worker desk-hub-staging, account ${staging.account}): deploy`,
    ]);
  });
});

describe('the options of a command that deploys', () => {
  it('refuses a second --config, which would silently win over the first', () => {
    expect(() => deployArgs(['--config', 'deploy/staging.json', '--config', 'deploy/config.json'])).toThrow(/--config given 2 times/);
  });
});
