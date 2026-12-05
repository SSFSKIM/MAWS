// The Access setup that fronts the deployed hub (the DC3 plan, M5): a hostname-level self-hosted application on the
// Worker's workers.dev host, admitting the owner and any service token, and a path-level application that bypasses
// Access for enrollment's redemption and the web app's manifest and icons. Its plan is pinned here, and its
// reconciliation against Cloudflare's API is run against a fake of that API: created once, updated in place after.
// Fleet Web's sites (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6; acceptance 13): a site's host is
// a further destination of the hub's application, with its own bypass of the manifest and the icons, added by a deploy
// whose input names it and kept by every deploy after, read back after each write, and removed only by `withdraw-site`
// once its name no longer resolves. Hosts end in `.test`; wrangler and the account are fakes.
import { describe, expect, it } from 'vitest';
import { accessPlan, reconcileAccess } from '../../deploy/access.ts';
import { fakeAccessAccount, fakeAccessApi as fakeApi, pagedAccessApi } from '../support/access-api.ts';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deployVars, readDeployConfig, type DeployConfig } from '../../deploy/config.ts';
import { deployHub, type WranglerRun } from '../../deploy/deploy.ts';
import { syncAccess } from '../../deploy/access-sync.ts';
import { withdrawSite } from '../../deploy/withdraw-site.ts';
import type { OrgStateView } from '../../src/protocol/identity.ts';

process.env.DESK_HUB_APP ??= join(import.meta.dirname, '../..');

const HOST = 'desk-hub.example.workers.dev';
const plan = accessPlan({ name: 'desk-hub', host: HOST, ownerEmail: 'owner@example.com', sessionDuration: '24h' });

describe('the Access plan', () => {
  const app = plan.apps.find((a) => a.name === 'desk-hub')!;
  const bypass = plan.apps.find((a) => a !== app)!;
  const policy = (name: string) => plan.policies.find((p) => p.name === name)!;

  it('guards the whole workers.dev host with one self-hosted application, not a path of it', () => {
    expect(app).toMatchObject({ type: 'self_hosted', domain: HOST, destinations: [{ type: 'public', uri: HOST }], session_duration: '24h' });
  });

  it('admits the owner by email and any service token, which the Registry then checks against what it enrolled', () => {
    expect(app.policies.map((p) => p.name)).toEqual(['desk-hub owner', 'desk-hub machines']);
    expect(policy('desk-hub owner')).toMatchObject({ decision: 'allow', include: [{ email: { email: 'owner@example.com' } }] });
    expect(policy('desk-hub machines')).toMatchObject({ decision: 'non_identity', include: [{ any_valid_service_token: {} }] });
    // A machine whose token fails gets a 401, not a redirect to a sign-in page it cannot follow.
    expect(app.service_auth_401_redirect).toBe(true);
  });

  it('bypasses Access for the redeem path, the manifest, and the icons, and nothing else', () => {
    expect(bypass.type).toBe('self_hosted');
    expect(bypass.destinations).toEqual([
      { type: 'public', uri: `${HOST}/machine/enroll` },
      { type: 'public', uri: `${HOST}/manifest.webmanifest` },
      { type: 'public', uri: `${HOST}/icons/*` },
    ]);
    expect(bypass.policies.map((p) => p.name)).toEqual(['desk-hub public paths']);
    expect(policy('desk-hub public paths')).toMatchObject({ decision: 'bypass', include: [{ everyone: {} }] });
  });
});

describe('reconciling the plan with the account', () => {
  it('creates the policies and applications once, the apps naming the policies by id, and returns the AUD', async () => {
    const { api, policies, apps } = fakeApi();
    const result = await reconcileAccess(api, plan);
    expect(policies.size).toBe(3);
    expect(apps.size).toBe(2);
    const main = [...apps.values()].find((a) => a.name === 'desk-hub')!;
    expect(result.aud).toBe(main.aud);
    const ids = (main.policies as Array<{ id: string; precedence: number }>).map((p) => [policies.get(p.id)!.name, p.precedence]);
    expect(ids).toEqual([
      ['desk-hub owner', 1],
      ['desk-hub machines', 2],
    ]);
  });

  it('updates in place on a second run: no duplicates, the same AUD', async () => {
    const { api, policies, apps, calls } = fakeApi();
    const first = await reconcileAccess(api, plan);
    calls.length = 0;
    const second = await reconcileAccess(api, plan);
    expect(second.aud).toBe(first.aud);
    expect(policies.size).toBe(3);
    expect(apps.size).toBe(2);
    expect(calls.filter((c) => c.startsWith('POST'))).toEqual([]);
  });

  it('creates the people policy with the owner alone, and never rewrites an existing one’s list (access-sync owns it)', async () => {
    const { api, policies, calls } = fakeApi();
    await reconcileAccess(api, plan);
    const people = () => [...policies.values()].find((p) => p.name === 'desk-hub owner')!;
    expect(people().include).toEqual([{ email: { email: 'owner@example.com' } }]);
    // access-sync admitted a second member; a deploy, even one naming another owner, leaves the list as it is.
    people().include = [{ email: { email: 'owner@example.com' } }, { email: { email: 'member@example.com' } }];
    calls.length = 0;
    await reconcileAccess(api, accessPlan({ name: 'desk-hub', host: HOST, ownerEmail: 'other@example.com', sessionDuration: '24h' }));
    expect(people().include).toEqual([{ email: { email: 'owner@example.com' } }, { email: { email: 'member@example.com' } }]);
    expect(calls).not.toContain(`PUT /access/policies/${String(people().id)}`);
  });
});

describe('finding the account’s records by name', () => {
  it('searches every page: policies and applications past the first page are kept or updated, never made twice', async () => {
    const others = Array.from({ length: 45 }, (_, i) => `other ${i}`);
    const access = pagedAccessApi([...others, ...plan.policies.map((p) => p.name)], [...others, ...plan.apps.map((a) => a.name)]);
    await reconcileAccess(access.api, plan);
    expect(access.calls.filter((c) => c.startsWith('POST'))).toEqual([]);
    expect(access.policies.find((p) => p.name === 'desk-hub owner')!.include).toEqual([{ email: { email: 'old@example.com' } }]);
    expect(access.calls.filter((c) => c.startsWith('PUT')).sort()).toEqual(['PUT /access/apps/apps-45', 'PUT /access/apps/apps-46', 'PUT /access/policies/policies-46', 'PUT /access/policies/policies-47']);
  });
});

describe('the deploy configuration', () => {
  it('sets every variable the Worker declares, so with its two secrets it is configured and not answering 503', () => {
    const vars = deployVars(
      { account: 'acct', worker: 'desk-hub', host: HOST, ownerEmail: 'owner@example.com', sessionDuration: '24h', org: { id: 'o', name: 'Org' } },
      { issuer: 'https://team.cloudflareaccess.com', aud: 'aud-tag' },
    );
    expect(vars).toMatchObject({
      ORG_ADMIN_EMAIL: 'owner@example.com',
      ACCESS_ISSUER: 'https://team.cloudflareaccess.com',
      ACCESS_CERTS_URL: 'https://team.cloudflareaccess.com/cdn-cgi/access/certs',
      CF_API_URL: 'https://api.cloudflare.com/client/v4',
    });
    // Every variable the Worker declares (its secrets apart), each set: the Worker answers 503 while one is empty.
    const declared = JSON.parse(readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '')).vars as Record<string, string>;
    expect(Object.keys(vars).sort()).toEqual(Object.keys(declared).sort());
    expect(Object.values(vars).every((value) => value !== '')).toBe(true);
  });
});

describe('the Access plan with a guarded site', () => {
  const guarded = accessPlan({ name: 'desk-hub', host: HOST, ownerEmail: 'owner@example.com', sessionDuration: '24h', guarded: ['site.test'] });
  const app = guarded.apps.find((a) => a.name === 'desk-hub')!;
  const bypass = guarded.apps.find((a) => a !== app)!;

  it("lists the hub's host first and then the site's, so the application's domain and audience stay the hub's", () => {
    expect(app.domain).toBe(HOST);
    expect(app.destinations).toEqual([
      { type: 'public', uri: HOST },
      { type: 'public', uri: 'site.test' },
    ]);
  });

  it("bypasses the site's manifest and icons and nothing else there; enrollment's path stays on the hub's host alone", () => {
    expect(bypass.domain).toBe(`${HOST}/machine/enroll`);
    expect(bypass.destinations.map((d) => d.uri)).toEqual([`${HOST}/machine/enroll`, `${HOST}/manifest.webmanifest`, `${HOST}/icons/*`, 'site.test/manifest.webmanifest', 'site.test/icons/*']);
  });

  it('names a host once, and never the hub’s own host as a site', () => {
    const twice = accessPlan({ name: 'desk-hub', host: HOST, ownerEmail: 'owner@example.com', sessionDuration: '24h', guarded: ['site.test', HOST, 'site.test'] });
    expect(twice).toEqual(guarded);
  });

  it('with nothing guarded is byte for byte the plan of before', () => {
    expect(JSON.stringify(accessPlan({ name: 'desk-hub', host: HOST, ownerEmail: 'owner@example.com', sessionDuration: '24h', guarded: [] }))).toBe(JSON.stringify(plan));
  });
});

/** A hub deployment of a Worker of its own, on a `.test` host. */
const hub = (store?: DeployConfig['store']): DeployConfig => ({
  account: 'account-test',
  worker: 'hub-sites',
  host: 'hub-sites.example.test',
  ownerEmail: 'owner@example.test',
  sessionDuration: '720h',
  org: { id: 'org-test', name: 'Test org' },
  ...(store === undefined ? {} : { store }),
});

const SECRETS = { CF_ACCESS_SETUP_TOKEN: 'setup-token', CF_DESK_HUB_SERVICE_TOKENS: 'service-tokens' };
const assets = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-access-sites-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
  return dir;
})();

/** A wrangler that records its calls; the Worker already holds both secrets. */
function fakeWrangler() {
  const calls: string[][] = [];
  const run: WranglerRun = async (args) => {
    calls.push(args);
    return args[0] === 'secret' && args[1] === 'list' ? JSON.stringify([{ name: 'CF_API_TOKEN' }, { name: 'VAPID_KEY' }]) : 'ok';
  };
  return { run, calls };
}

type Account = ReturnType<typeof fakeAccessAccount>;
const deploy = (account: Account, config: DeployConfig, sites?: string, wrangler = fakeWrangler()) =>
  deployHub(config, { ...SECRETS, ...(sites === undefined ? {} : { DESK_STORE_SITES: sites }) }, { assets, quiet: true }, { wrangler: wrangler.run, fetch: account.fetcher, print: () => {} });
const appNamed = (account: Account, name: string) => [...account.apps.values()].find((a) => a.name === name)!;
const uris = (account: Account, name: string) => (appNamed(account, name).destinations as Array<{ uri: string }>).map((d) => d.uri);
/** Everything the account holds, to compare one run's result with the next. */
const held = (account: Account) => JSON.stringify([[...account.policies.entries()], [...account.apps.entries()]]);

describe("a hub deploy and its sites' destinations", () => {
  it('adds the site its input names, after the hub’s host, with the site’s bypass', async () => {
    const account = fakeAccessAccount();
    await deploy(account, hub('on'), 'site.test');
    expect(uris(account, 'hub-sites')).toEqual(['hub-sites.example.test', 'site.test']);
    expect(uris(account, 'hub-sites public paths').filter((uri) => uri.startsWith('site.test'))).toEqual(['site.test/manifest.webmanifest', 'site.test/icons/*']);
  });

  it('keeps a listed site’s destination when its input names no site, with the store off, and with no store', async () => {
    const account = fakeAccessAccount();
    await deploy(account, hub('on'), 'site.test');
    const listed = held(account);
    for (const [config, sites] of [[hub('on'), 'none'], [hub('off'), undefined], [hub(), undefined]] as const) {
      await deploy(account, config, sites);
      expect(held(account), `${config.store} ${sites}`).toBe(listed);
    }
  });

  it('adds a second site beside a listed one, the listed one first', async () => {
    const account = fakeAccessAccount();
    await deploy(account, hub('on'), 'site.test');
    await deploy(account, hub('on'), 'other.test');
    expect(uris(account, 'hub-sites')).toEqual(['hub-sites.example.test', 'site.test', 'other.test']);
  });

  it('run twice, changes nothing the second time', async () => {
    const account = fakeAccessAccount();
    await deploy(account, hub('on'), 'site.test');
    const first = held(account);
    account.calls.length = 0;
    await deploy(account, hub('on'), 'site.test');
    expect(held(account)).toBe(first);
    expect(account.calls.filter((c) => c.startsWith('POST'))).toEqual([]);
  });

  // A write that did not take (here, overwritten between this deploy's write and its read): caught. The race of two
  // deploys, where the one that ran last wrote the older list itself, is not, and is a limit accepted.
  it('fails, before the Worker is deployed, when its read-back misses a guarded host', async () => {
    const account = fakeAccessAccount();
    await deploy(account, hub('on'), 'site.test');
    const id = String(appNamed(account, 'hub-sites').id);
    // Another writer puts the older list back after this deploy's write and before its read.
    const api = account.api.request.bind(account.api);
    account.api.request = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      const result = await api<T>(method, path, body);
      if (method === 'PUT' && path === `/access/apps/${id}`) account.apps.get(id)!.destinations = [{ type: 'public', uri: 'hub-sites.example.test' }, { type: 'public', uri: 'site.test' }];
      return result;
    };
    const wrangler = fakeWrangler();
    await expect(deploy(account, hub('on'), 'other.test', wrangler)).rejects.toThrow(/hub-sites application without other\.test/);
    expect(wrangler.calls).toEqual([]);
  });
});

describe('access-sync beside a guarded site', () => {
  const config = hub('on');
  const view = { head: { state: { members: [{ id: '0'.repeat(32), email: 'owner@example.test', role: 'admin', devices: [] }] }, sigs: [] }, transitions: [], certificates: { certs: [], retirements: [] } } as unknown as OrgStateView;

  it('run twice, changes nothing the second time, and leaves the applications as the deploy made them', async () => {
    const account = fakeAccessAccount();
    await deploy(account, config, 'site.test');
    const apps = JSON.stringify([...account.apps.entries()]);
    await syncAccess(account.api, config, view);
    const first = held(account);
    await syncAccess(account.api, config, view);
    expect(held(account)).toBe(first);
    expect(JSON.stringify([...account.apps.entries()])).toBe(apps);
  });
});

describe('withdrawing a site', () => {
  const config = hub('on');
  const resolving = (answer: boolean) => {
    const asked: string[] = [];
    return { asked, resolves: async (host: string) => (asked.push(host), answer) };
  };

  it('is refused while the host’s name still resolves, and nothing of Access is read or written', async () => {
    const account = fakeAccessAccount();
    await deploy(account, config, 'site.test');
    const before = held(account);
    account.calls.length = 0;
    const dns = resolving(true);
    await expect(withdrawSite({ api: account.api, resolves: dns.resolves }, config, 'site.test')).rejects.toThrow(/site\.test still resolves: withdraw the Worker's custom domain first/);
    expect(dns.asked).toEqual(['site.test']);
    expect(account.calls).toEqual([]);
    expect(held(account)).toBe(before);
  });

  it('once it no longer resolves, removes its destination and its bypass, keeps every other site, and reads the result back', async () => {
    const account = fakeAccessAccount();
    await deploy(account, config, 'site.test');
    await deploy(account, config, 'other.test');
    await expect(withdrawSite({ api: account.api, resolves: resolving(false).resolves }, config, 'site.test')).resolves.toEqual({ withdrawn: true, guarded: ['other.test'] });
    expect(uris(account, 'hub-sites')).toEqual(['hub-sites.example.test', 'other.test']);
    expect(uris(account, 'hub-sites public paths')).toEqual(['hub-sites.example.test/machine/enroll', 'hub-sites.example.test/manifest.webmanifest', 'hub-sites.example.test/icons/*', 'other.test/manifest.webmanifest', 'other.test/icons/*']);
    // And a hub deploy after it does not bring it back.
    await deploy(account, config, 'none');
    expect(uris(account, 'hub-sites')).toEqual(['hub-sites.example.test', 'other.test']);
  });

  it('writes nothing for a host the application does not list, and refuses the hub’s own host', async () => {
    const account = fakeAccessAccount();
    await deploy(account, config, 'site.test');
    account.calls.length = 0;
    await expect(withdrawSite({ api: account.api, resolves: resolving(false).resolves }, config, 'gone.test')).resolves.toEqual({ withdrawn: false, guarded: ['site.test'] });
    expect(account.calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
    await expect(withdrawSite({ api: account.api, resolves: resolving(false).resolves }, config, config.host)).rejects.toThrow(/the hub's own host/);
  });
});

describe("a hub deploy and the other deployment's sites", () => {
  // Staging pointed at production's STORE_SITES (or production at staging's) would write Access naming the other
  // deployment's site host: refused before any write, by the check Fleet Web's guard runs too.
  const staging = readDeployConfig(join(import.meta.dirname, '../../deploy/staging.json'));
  const production = readDeployConfig(join(import.meta.dirname, '../../deploy/config.json'));
  /** An account where `config`'s own deploy (store on) guards `sites`. */
  const guarding = async (account: Account, config: DeployConfig, sites: string[]) =>
    reconcileAccess(account.api, accessPlan({ name: config.worker, host: config.host, ownerEmail: config.ownerEmail, sessionDuration: config.sessionDuration, guarded: sites }));

  for (const [self, other] of [[staging, production], [production, staging]] as const) {
    it(`refuses ${self.worker}'s deploy naming a host ${other.worker}'s applications list, writing nothing`, async () => {
      const account = fakeAccessAccount();
      await guarding(account, other, ['live.test']);
      for (const [what, name] of [['the application', other.worker], ['its bypass alone', `${other.worker} public paths`]] as const) {
        if (what === 'its bypass alone') {
          const main = [...account.apps.values()].find((a) => a.name === other.worker)!;
          main.destinations = [{ type: 'public', uri: other.host }];
        }
        account.calls.length = 0;
        const wrangler = fakeWrangler();
        await expect(deploy(account, { ...self, store: 'on' }, 'live.test', wrangler), what).rejects.toThrow(new RegExp(`the ${name} Access application names live\\.test`));
        expect(account.calls.filter((c) => !c.startsWith('GET')), what).toEqual([]);
        expect(wrangler.calls, what).toEqual([]);
      }
    });
  }

  it('refuses a host the other deployment lists though only the application already lists it, the input naming none', async () => {
    const account = fakeAccessAccount();
    await guarding(account, staging, ['live.test']);
    await guarding(account, production, ['live.test']);
    account.calls.length = 0;
    await expect(deploy(account, { ...staging, store: 'on' }, 'none')).rejects.toThrow(/the desk-hub Access application names live\.test/);
    expect(account.calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
  });

  it('deploys a site of its own beside the other deployment’s, and reads nothing of the other without a site', async () => {
    const account = fakeAccessAccount();
    await guarding(account, production, ['live.test']);
    await deploy(account, { ...staging, store: 'on' }, 'trial.test');
    expect(uris(account, staging.worker)).toEqual([staging.host, 'trial.test']);
    const other = String([...account.apps.values()].find((a) => a.name === production.worker)!.id);
    account.calls.length = 0;
    await withdrawSite({ api: account.api, resolves: async () => false }, staging, 'trial.test');
    account.calls.length = 0;
    await deploy(account, { ...staging, store: 'on' }, 'none');
    expect(account.calls.filter((c) => c.endsWith(`/${other}`))).toEqual([]);
  });
});
