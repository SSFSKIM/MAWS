// One command deploys a deployment's two Workers (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6;
// acceptance 13): the frame host first, then the site with its custom domain, its two origins and Access's three values,
// then the site asked for `/` with no credentials, which must answer Access's redirect. A run the guard refuses makes no
// wrangler call and no API write. Wrangler, Access and the site are fakes here, and a stand-in app directory holds copies
// of the committed configurations and a build; `staging-deploy.sh` runs from a throwaway checkout with a stub pnpm; and
// the package's own wrangler reads each Worker's call in a dry run sealed from the network.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { accessPlan, cfApi, reconcileAccess } from '../../../desk-hub/deploy/access';
import { readDeployConfig } from '../../../desk-hub/deploy/config';
import { wranglerEnv, type WranglerRun } from '../../../desk-hub/deploy/deploy';
import { fakeAccessAccount } from '../../../desk-hub/test/support/access-api';
import { CONFIGURATIONS, deployFleet, fleetWrangler, main, type MainIo } from '../../deploy/deploy';
import { fleetTargets, type FleetTargets } from '../../deploy/targets';

const app = join(import.meta.dirname, '../..');
const staging = readDeployConfig(join(app, '../desk-hub/deploy/staging.json'));
const production = readDeployConfig(join(app, '../desk-hub/deploy/config.json'));
const ISSUER = 'https://team.example.test';
const targets = fleetTargets('staging', ['site.test']);

/** An app directory holding the committed configurations and a build of the page. */
function standInApp(build = true) {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-deploy-'));
  for (const file of Object.values(CONFIGURATIONS)) copyFileSync(join(app, file), join(dir, file));
  if (build) {
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist', 'index.html'), '<!doctype html>');
  }
  return dir;
}

/** An account whose staging hub's deploy guards `sites` and production's `productionSites`. */
async function account(sites: string[] = ['site.test'], productionSites: string[] = []) {
  const access = fakeAccessAccount('team.example.test');
  for (const [config, guarded] of [[staging, sites], [production, productionSites]] as const) {
    await reconcileAccess(access.api, accessPlan({ name: config.worker, host: config.host, ownerEmail: config.ownerEmail, sessionDuration: config.sessionDuration, guarded }));
  }
  access.calls.length = 0;
  return { ...access, cf: cfApi('setup-token', staging.account, access.fetcher), writes: () => access.calls.filter((call) => !call.startsWith('GET')) };
}

type Call = { args: string[]; env?: Record<string, string>; dir?: string };
function fakeWrangler() {
  const calls: Call[] = [];
  const run: WranglerRun = async (args, _input, env, dir) => (calls.push({ args, env, dir }), 'ok');
  return { run, calls };
}

/** The site as Access fronts it: `/` redirected to the team's sign-in, or what `answer` gives. */
function site(answer?: () => Response) {
  const asked: Array<{ url: string; init?: RequestInit }> = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    return answer?.() ?? new Response(null, { status: 302, headers: { Location: `${ISSUER}/cdn-cgi/access/login/site.test?kid=x` } });
  }) as typeof fetch;
  return { fetcher, asked };
}

const value = (args: string[], name: string) => args.find((arg) => arg.startsWith(`${name}:`))?.slice(name.length + 1);

describe('a staging deploy', () => {
  it('deploys the frame host and then the site, each under its environment, and asks the site for / with no credentials', async () => {
    const dir = standInApp();
    const access = await account();
    const wrangler = fakeWrangler();
    const lines: string[] = [];
    const fronted = site();
    await deployFleet(targets, { api: access.cf, wrangler: wrangler.run, fetch: fronted.fetcher, print: (line) => lines.push(line), dir });
    const [frames, page] = wrangler.calls;
    expect(wrangler.calls).toHaveLength(2);
    expect(frames.args).toEqual(['deploy', '--var', 'SITE_ORIGIN:https://site.test', '--env', 'staging', '--config', join(dir, CONFIGURATIONS.frames), '--env-file', '/dev/null']);
    // The site: its custom domain, the two origins, Access's three values, its environment; no --name, and no workers.dev
    // name of its own (a route or a domain).
    expect(page.args.slice(0, 3)).toEqual(['deploy', '--domain', 'site.test']);
    expect(page.args.slice(-6)).toEqual(['--env', 'staging', '--config', join(dir, CONFIGURATIONS.site), '--env-file', '/dev/null']);
    const main = (await access.cf.request<Array<{ name: string; aud: string }>>('GET', '/access/apps')).find((a) => a.name === staging.worker)!;
    expect({
      HUB_ORIGIN: value(page.args, 'HUB_ORIGIN'),
      FRAME_ORIGIN: value(page.args, 'FRAME_ORIGIN'),
      ACCESS_ISSUER: value(page.args, 'ACCESS_ISSUER'),
      ACCESS_AUD: value(page.args, 'ACCESS_AUD'),
      ACCESS_CERTS_URL: value(page.args, 'ACCESS_CERTS_URL'),
    }).toEqual({
      HUB_ORIGIN: `https://${staging.host}`,
      FRAME_ORIGIN: `https://${targets.frames.host}`,
      ACCESS_ISSUER: ISSUER,
      ACCESS_AUD: main.aud,
      ACCESS_CERTS_URL: `${ISSUER}/cdn-cgi/access/certs`,
    });
    for (const { args, env, dir: ran } of wrangler.calls) {
      expect(args).not.toContain('--name');
      expect(args.filter((arg, i) => ['--route', '--routes', '--domain', '--domains'].includes(args[i - 1] ?? '') && arg.endsWith('.workers.dev'))).toEqual([]);
      expect(env).toEqual({ CLOUDFLARE_ACCOUNT_ID: staging.account });
      expect(ran).toBe(dir);
    }
    expect(lines.filter((line) => line.startsWith('wrangler target '))).toEqual([
      `wrangler target fleet-frames-staging (config worker fleet-frames-staging, account ${staging.account}): deploy`,
      `wrangler target fleet-web-staging (config worker fleet-web-staging, account ${staging.account}): deploy`,
    ]);
    expect(fronted.asked).toEqual([{ url: 'https://site.test/', init: { redirect: 'manual' } }]);
    expect(access.writes()).toEqual([]);
  });

  it('reports a site Access does not guard: one that answers the page, or redirects elsewhere', async () => {
    for (const answer of [() => new Response('<!doctype html>', { status: 200 }), () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.test/' } })]) {
      const access = await account();
      await expect(deployFleet(targets, { api: access.cf, wrangler: fakeWrangler().run, fetch: site(answer).fetcher, print: () => {}, dir: standInApp() })).rejects.toThrow(/a site Access does not guard/);
    }
  });

  it('writes nothing when the guard refuses: no wrangler call, no API write, the site never asked', async () => {
    /** A bypass on the site's host widened by `extra`. */
    const widened = (extra: string) => (access: Awaited<ReturnType<typeof account>>) => {
      const bypass = [...access.apps.values()].find((a) => a.name === `${staging.worker} public paths`)!;
      bypass.destinations = [...(bypass.destinations as Array<{ uri: string }>), { type: 'public', uri: extra }];
    };
    const cases: Array<[string, FleetTargets, RegExp, string[], string[], ((access: Awaited<ReturnType<typeof account>>) => void)?]> = [
      ['a site the hub does not guard', targets, /does not list site\.test/, [], []],
      ['a bypass of more than the manifest and the icons', targets, /not exactly its manifest and icons/, ['site.test'], [], widened('site.test/api/*')],
      ['a bypass of the whole host', targets, /not exactly its manifest and icons/, ['site.test'], [], widened('site.test')],
      ['a wildcard bypass over the host', targets, /not exactly its manifest and icons/, ['site.test'], [], widened('*.test/*')],
      ['a host the other deployment lists', targets, /desk-hub Access application names site\.test/, ['site.test'], ['site.test']],
      ['another account', { ...targets, account: 'another-account' }, /account is another-account/, ['site.test'], []],
      ['a frame host of production', { ...targets, frames: { worker: 'fleet-frames', host: targets.frames.host.replace(/^[^.]+/, 'fleet-frames') } }, /environment staging names the Worker fleet-frames-staging, not fleet-frames/, ['site.test'], []],
    ];
    for (const [what, target, refused, sites, productionSites, change] of cases) {
      const access = await account(sites, productionSites);
      change?.(access);
      const wrangler = fakeWrangler();
      const fronted = site();
      await expect(deployFleet(target, { api: access.cf, wrangler: wrangler.run, fetch: fronted.fetcher, print: () => {}, dir: standInApp() }), what).rejects.toThrow(refused);
      expect(wrangler.calls, what).toEqual([]);
      expect(access.writes(), what).toEqual([]);
      expect(fronted.asked, what).toEqual([]);
    }
  });

  it('refuses before anything when there is no build of the page', async () => {
    const access = await account();
    const wrangler = fakeWrangler();
    await expect(deployFleet(targets, { api: access.cf, wrangler: wrangler.run, fetch: site().fetcher, print: () => {}, dir: standInApp(false) })).rejects.toThrow(/holds no build of the page/);
    expect(wrangler.calls).toEqual([]);
    expect(access.calls).toEqual([]);
  });
});

describe('the command', () => {
  /** What `main` reaches, all of it fake; `asked`, what the terminal was asked; `answer`, what the owner types. */
  async function io(answer = 'site.test', dir = standInApp()) {
    const access = await account();
    const wrangler = fakeWrangler();
    const asked: string[] = [];
    const made: MainIo = {
      secrets: async () => ({ CF_ACCESS_SETUP_TOKEN: 'setup-token', DESK_STORE_SITES: 'site.test' }),
      terminal: () => ({ write: (text) => void asked.push(text), readLine: async () => answer }),
      api: () => access.cf,
      wrangler: wrangler.run,
      fetch: site().fetcher,
      print: () => {},
      dir,
    };
    return { made, access, wrangler, asked };
  }

  it('takes a deployment by name and nothing else: no option can name a Worker, a host or a configuration', async () => {
    for (const argv of [[], ['preview'], ['staging', 'production'], ['staging', '--config', 'x.jsonc'], ['staging', '--name', 'fleet-web'], ['--site', 'x.test', 'staging']]) {
      const { made, wrangler, access } = await io();
      await expect(main(argv, made), argv.join(' ')).resolves.toBe(2);
      expect(wrangler.calls).toEqual([]);
      expect(access.calls).toEqual([]);
    }
  });

  it('deploys staging without asking at the terminal', async () => {
    const { made, wrangler, asked } = await io();
    await expect(main(['staging'], made)).resolves.toBe(0);
    expect(asked).toEqual([]);
    expect(wrangler.calls).toHaveLength(2);
  });

  it('asks at the terminal before production, and an answer other than the site’s host reads and writes nothing', async () => {
    const { made, wrangler, access, asked } = await io('yes');
    await expect(main(['production'], made)).resolves.toBe(3);
    expect(asked.join('')).toMatch(/production.*fleet-web.*site\.test/s);
    expect(wrangler.calls).toEqual([]);
    expect(access.calls).toEqual([]);
  });

  it('refuses an input naming two sites, before anything is read', async () => {
    const { made, access } = await io();
    made.secrets = async () => ({ CF_ACCESS_SETUP_TOKEN: 'setup-token', DESK_STORE_SITES: 'site.test,other.test' });
    await expect(main(['staging'], made)).rejects.toThrow(/names 2 hosts/);
    expect(access.calls).toEqual([]);
  });
});

describe('staging-deploy.sh', () => {
  const script = join(app, 'deploy', 'staging-deploy.sh');
  const zsh = spawnSync('zsh', ['-c', 'true']).status === 0;

  /** The secrets directory's default under $HOME, the data both staging scripts read. */
  const defaultDir = join(app, '../desk-hub/deploy/staging-secrets-dir');

  /** A throwaway checkout holding the script and the hub's data file naming the secrets directory's default, a stub
   * pnpm (recording the deploy's arguments and stdin, printing `targetLines`), and a synthetic secrets directory, at
   * `secretsAt` under the root when given (the variable then unset), else named by DESK_STAGING_SECRETS. */
  function checkout(targetLines: string, secretsAt?: (root: string) => string) {
    const root = mkdtempSync(join(tmpdir(), 'fleet-staging-deploy-'));
    const [bin, state, dir] = ['bin', 'state', 'maws'].map((name) => join(root, name));
    const secrets = secretsAt ? secretsAt(root) : join(root, 'secrets');
    for (const d of [bin, secrets, join(dir, 'apps/fleet-web/deploy'), join(dir, 'apps/desk-hub/deploy')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(dir, 'apps/desk-hub/deploy/staging-secrets-dir'), readFileSync(defaultDir));
    writeFileSync(join(secrets, 'CF_ACCESS_SETUP_TOKEN'), 'setup-SYNTHETIC\n');
    writeFileSync(join(secrets, 'STORE_SITES'), 'site.test\n');
    writeFileSync(
      join(bin, 'pnpm'),
      `#!/bin/sh
case "$*" in
  *"fleet-web build"*) mkdir -p apps/fleet-web/dist && echo built > apps/fleet-web/dist/index.html ;;
  *"fleet-web deployment"*) printf '%s\\n' "$@" > '${root}/deploy-args'; cat > '${root}/stdin'; printf '%s\\n' '${targetLines}' ;;
esac
exit 0
`,
      { mode: 0o755 },
    );
    writeFileSync(join(dir, 'apps/fleet-web/deploy/staging-deploy.sh'), readFileSync(script));
    writeFileSync(join(dir, '.gitignore'), 'apps/fleet-web/dist/\n*.log\n');
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    for (const args of [['init', '-q', '-b', 'fleet'], ['add', '-A'], ['commit', '-q', '-m', 'one']]) expect(git(...args).status).toBe(0);
    const run = (...args: string[]) =>
      spawnSync('zsh', [join(dir, 'apps/fleet-web/deploy/staging-deploy.sh'), ...args], {
        encoding: 'utf8',
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, LANG: 'C', DESK_STAGING_DIR: state, ...(secretsAt ? {} : { DESK_STAGING_SECRETS: secrets }) },
      });
    return { root, dir, run };
  }

  const both = ['fleet-frames-staging', 'fleet-web-staging'].map((w) => `wrangler target ${w} (config worker ${w}, account a): deploy`).join('\n');

  it.skipIf(!zsh)('names staging, hands the token and the site’s host over on stdin, and passes when both calls named staging’s Workers', () => {
    const { root, run } = checkout(both);
    const result = run();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(root, 'deploy-args'), 'utf8').trim().split('\n')).toEqual(['--filter', 'fleet-web', 'deployment', 'staging']);
    expect(readFileSync(join(root, 'stdin'), 'utf8')).toBe('CF_ACCESS_SETUP_TOKEN=setup-SYNTHETIC\nDESK_STORE_SITES=site.test\n');
    expect(result.stdout).not.toContain('setup-SYNTHETIC');
  });

  it.skipIf(!zsh)('with DESK_STAGING_SECRETS unset, reads the directory the hub’s data file names under $HOME, as the hub’s script does', () => {
    const relative = readFileSync(defaultDir, 'utf8').trim();
    expect(readFileSync(script, 'utf8')).not.toContain(relative);
    expect(readFileSync(join(app, '../desk-hub/deploy/staging-deploy.sh'), 'utf8')).toContain('S=${DESK_STAGING_SECRETS:-$HOME/$(<${0:A:h}/staging-secrets-dir)}');
    const { root, run } = checkout(both, (home) => join(home, relative));
    const result = run();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(root, 'stdin'), 'utf8')).toBe('CF_ACCESS_SETUP_TOKEN=setup-SYNTHETIC\nDESK_STORE_SITES=site.test\n');
  });

  it.skipIf(!zsh)('checks its checkout before it reads anything of the secrets directory', () => {
    const { root, dir, run } = checkout(both, (home) => join(home, 'unused'));
    // No default to read, and a tracked file changed: the checkout's refusal comes first.
    rmSync(join(dir, 'apps/desk-hub/deploy/staging-secrets-dir'));
    expect(run().status).toBe(3);
    expect(existsSync(join(root, 'deploy-args'))).toBe(false);
  });

  it.skipIf(!zsh)('builds only the reviewed tree: an untracked file the build could ship stops it, an ignored one does not', () => {
    for (const stray of ['apps/fleet-web/public/stray.js', 'apps/fleet-web/src/session/passkey.js', 'stray.txt']) {
      const { root, dir, run } = checkout(both);
      mkdirSync(dirname(join(dir, stray)), { recursive: true });
      writeFileSync(join(dir, stray), 'alert(1)\n');
      const result = run();
      expect(result.status, stray).toBe(3);
      expect(result.stdout, stray).toContain('untracked');
      expect(existsSync(join(root, 'deploy-args')), stray).toBe(false);
    }
    const { dir, run } = checkout(both);
    mkdirSync(join(dir, 'apps/fleet-web/dist'), { recursive: true });
    writeFileSync(join(dir, 'apps/fleet-web/dist/old.js'), '');
    writeFileSync(join(dir, 'debug.log'), '');
    expect(run().status).toBe(0);
  });

  it.skipIf(!zsh)('refuses an ignored file under public/, which the build copies and the upload serves', () => {
    const { root, dir, run } = checkout(both);
    mkdirSync(join(dir, 'apps/fleet-web/public/icons'), { recursive: true });
    writeFileSync(join(dir, 'apps/fleet-web/public/icons/debug.log'), 'a leftover\n');
    const result = run();
    expect(result.status).toBe(3);
    expect(result.stdout).toContain('apps/fleet-web/public/icons/debug.log');
    expect(existsSync(join(root, 'deploy-args'))).toBe(false);
  });

  it.skipIf(!zsh)('fails unless the calls were exactly the frame host’s and then the site’s', () => {
    const line = (w: string) => `wrangler target ${w} (config worker ${w}, account a): deploy`;
    for (const lines of [
      [...both.split('\n'), line('fleet-web')],
      [line('fleet-web-staging'), line('fleet-frames-staging')],
      [line('fleet-frames-staging')],
      [line('fleet-frames-staging'), line('fleet-web')],
    ]) {
      expect(checkout(lines.join('\n')).run().status, lines.join(' | ')).toBe(1);
    }
  });

  it.skipIf(!zsh)('takes no option, and runs nothing when given one', () => {
    const { root, run } = checkout(both);
    for (const option of ['--config', '--checkout', 'production']) {
      expect(run(option, 'x').status).toBe(2);
      expect(existsSync(join(root, 'deploy-args'))).toBe(false);
    }
  });
});

describe('wrangler, given each call a deploy makes', () => {
  // The package's own wrangler, in a dry run (no account is resolved, wrangler 4.151's `mergeSharedConfigArgs`), sealed
  // as desk-hub's store-dry-run.test.ts seals it: an empty home with no login, a fake account, and every request sent to
  // a closed loopback port. The site's call is given the fixture's assets in place of a build.
  const scratch = mkdtempSync(join(tmpdir(), 'fleet-dry-run-'));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));
  const home = join(scratch, 'home');
  mkdirSync(home);
  const NOWHERE = 'http://127.0.0.1:9';
  const SEALED = { HOME: home, XDG_CONFIG_HOME: home, HTTPS_PROXY: NOWHERE, HTTP_PROXY: NOWHERE, https_proxy: NOWHERE, http_proxy: NOWHERE, NO_PROXY: '', no_proxy: '' };
  const bin = join(dirname(createRequire(join(app, 'package.json')).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  const dry = (extra: string[]): WranglerRun => (args, _input, env = {}, dir = app) =>
    new Promise((resolve, reject) => {
      const outdir = mkdtempSync(join(scratch, 'out-'));
      const child = spawn(process.execPath, [bin, ...args, ...extra, '--dry-run', '--outdir', outdir], { cwd: dir, env: wranglerEnv(process.env, { ...env, ...SEALED }), stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString()));
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve(stripVTControlCharacters(out)) : reject(new Error(`wrangler exited ${code}\n${stripVTControlCharacters(out)}`))));
    });
  const binding = (name: string, value: string, kind: string) => new RegExp(`env\\.${name} \\(${value.replace(/[.()"/:]/g, '\\$&')}\\)\\s+${kind}`);

  // A variable given on the command line is listed with its value hidden.
  it("reads the frame host's call: its environment, and the site's origin", async () => {
    const out = await fleetWrangler(targets, 'frames', dry([]), () => {})(['deploy', '--var', 'SITE_ORIGIN:https://site.test']);
    expect(out).toContain('--dry-run: exiting now.');
    expect(out).toMatch(binding('SITE_ORIGIN', '"(hidden)"', 'Environment Variable'));
  }, 120_000);

  it("reads the site's call: the hub's binding, the assets, and the five variables", async () => {
    const run = fleetWrangler(targets, 'site', dry(['--assets', join(app, 'test/fixtures/site')]), () => {});
    const out = await run(['deploy', '--domain', 'site.test', '--var', `HUB_ORIGIN:https://${staging.host}`, '--var', `FRAME_ORIGIN:https://${targets.frames.host}`, '--var', `ACCESS_ISSUER:${ISSUER}`, '--var', 'ACCESS_AUD:aud', '--var', `ACCESS_CERTS_URL:${ISSUER}/cdn-cgi/access/certs`]);
    expect(out).toContain('--dry-run: exiting now.');
    expect(out).toMatch(binding('HUB', staging.worker, 'Worker'));
    expect(out).toMatch(/env\.ASSETS\s+Assets/);
    for (const name of ['HUB_ORIGIN', 'FRAME_ORIGIN', 'ACCESS_ISSUER', 'ACCESS_AUD', 'ACCESS_CERTS_URL']) expect(out).toMatch(binding(name, '"(hidden)"', 'Environment Variable'));
  }, 120_000);
});
