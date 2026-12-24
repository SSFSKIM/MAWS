// Fleet Web's wrangler calls, at the hub's own runner (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M6;
// acceptance 13), driven as desk-hub's test/deploy/wrangler-runner.test.ts drives it: a stand-in app directory holding a
// copy of a committed configuration and a `wrangler` package that prints its argv, environment and working directory.
// A call is given `--env` and never `--name` (with both, a secret command acts on `<name>-<env>`), so the Worker is
// pinned by the configuration, which is read (as JSONC) and refused before wrangler starts unless its environment names
// the target, binds the deployment's hub, and sets no other account. Nothing reaches Cloudflare.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseJsonc, wrangler, type WranglerRun } from '../../../desk-hub/deploy/deploy';
import { CONFIGURATIONS, fleetWrangler, type Role } from '../../deploy/deploy';
import { fleetTargets } from '../../deploy/targets';

const app = join(import.meta.dirname, '../..');
const targets = fleetTargets('staging', ['site.test']);
type Configuration = { account_id?: string; env: Record<string, Record<string, unknown>> };
const committed = (role: Role) => parseJsonc(readFileSync(join(app, CONFIGURATIONS[role]), 'utf8')) as Configuration;

/** An app directory holding `role`'s configuration (the committed one, changed by `change`) and a `wrangler` package
 * that prints what it was given. */
function standInApp(role: Role, change: (configuration: Configuration) => void = () => {}, text?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-wrangler-runner-'));
  writeFileSync(join(dir, 'package.json'), '{"name":"stand-in","private":true}');
  const configuration = committed(role);
  change(configuration);
  writeFileSync(join(dir, CONFIGURATIONS[role]), text ?? JSON.stringify(configuration, null, 2));
  const pkg = join(dir, 'node_modules', 'wrangler');
  mkdirSync(join(pkg, 'bin'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), '{"name":"wrangler","version":"0.0.0"}');
  writeFileSync(join(pkg, 'bin', 'wrangler.js'), 'process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), env: process.env, cwd: process.cwd() }));\n');
  return dir;
}

type Seen = { argv: string[]; env: Record<string, string>; cwd: string };
/** A wrangler that would be a mistake to start. */
const never = () => {
  const calls: string[][] = [];
  const run: WranglerRun = async (args) => (calls.push(args), '');
  return { run, calls };
};

describe("a call that passes, for each of Fleet Web's two Workers", () => {
  for (const role of ['site', 'frames'] as const) {
    const worker = targets[role].worker;
    it(`${role}: is given --env and no --name, runs in Fleet Web's directory, and prints the environment's name as its target`, async () => {
      const dir = standInApp(role);
      const lines: string[] = [];
      const run = fleetWrangler(targets, role, wrangler, (line) => lines.push(line), dir);
      const file = join(dir, CONFIGURATIONS[role]);
      for (const args of [['deploy', '--var', 'X:y'], ['secret', 'put', 'SOME_SECRET']]) {
        const seen = JSON.parse(await run(args, 'value')) as Seen;
        expect(seen.argv).toEqual([...args, '--env', 'staging', '--config', file, '--env-file', '/dev/null']);
        expect(seen.argv).not.toContain('--name');
        expect(realpathSync(seen.cwd)).toBe(realpathSync(dir));
        expect(seen.env).toMatchObject({ CLOUDFLARE_ACCOUNT_ID: targets.account, WRANGLER_LOG_SANITIZE: 'true', WRANGLER_WRITE_LOGS: 'false' });
      }
      expect(lines).toEqual([
        `wrangler target ${worker} (config worker ${worker}, account ${targets.account}): deploy`,
        `wrangler target ${worker} (config worker ${worker}, account ${targets.account}): secret put SOME_SECRET`,
      ]);
    });
  }

  it("accepts the app's own committed configurations, for both deployments", () => {
    for (const env of ['staging', 'production'] as const) {
      for (const role of ['site', 'frames'] as const) expect(() => fleetWrangler(fleetTargets(env, ['site.test']), role, never().run, () => {})).not.toThrow();
    }
  });
});

describe('refused before wrangler starts', () => {
  const refusals: Array<[string, Role, (c: Configuration) => void, RegExp]> = [
    ['an environment naming another Worker', 'site', (c) => (c.env.staging.name = 'fleet-web'), /environment staging names the Worker fleet-web, not fleet-web-staging/],
    ['a binding to another hub', 'site', (c) => (c.env.staging.services = [{ binding: 'HUB', service: 'desk-hub' }]), /binds HUB to desk-hub, not the deployment's hub desk-hub-staging/],
    ['a frame host bound to a service', 'frames', (c) => (c.env.staging.services = [{ binding: 'HUB', service: 'desk-hub-staging' }]), /the frame host binds no service/],
    ['a site on a workers.dev name', 'site', (c) => (c.env.staging.workers_dev = true), /the site takes no workers\.dev name/],
    ['another account in the environment', 'frames', (c) => (c.env.staging.account_id = 'another-account'), /sets account_id another-account in its environment staging, not/],
    // The routes wrangler would add to the custom domain (it appends `--domain` to configured routes, never replaces them).
    ['a route in the environment', 'site', (c) => (c.env.staging.route = 'other.test/*'), /routes nothing of its own, and it sets route/],
    ['a route at the top', 'site', (c) => ((c as Record<string, unknown>).route = 'other.test/*'), /routes nothing of its own, and it sets route/],
    ['preview URLs left to the default', 'site', (c) => (delete c.env.staging.preview_urls, delete (c as Record<string, unknown>).preview_urls), /takes no preview URLs/],
  ];
  for (const [what, role, change, refused] of refusals) {
    it(what, () => {
      const wrangler = never();
      expect(() => fleetWrangler(targets, role, wrangler.run, () => {}, standInApp(role, change))).toThrow(refused);
      expect(wrangler.calls).toEqual([]);
    });
  }

  it('a configuration holding a carriage return: wrangler ends a // comment at CR or LF, this reader at LF alone', () => {
    // With a CR, a field after a comment is live to wrangler; read at LF alone, it would be part of the comment.
    const lf = JSON.stringify(committed('site'), null, 2);
    const crlf = lf.replaceAll('\n', '\r\n');
    const mixed = lf.replace('"name": "fleet-web",', '"name": "fleet-web", // a note\r"account_id": "another-account",');
    for (const [what, text] of [['CRLF', crlf], ['mixed', mixed], ['CR alone', lf.replaceAll('\n', '\r')]]) {
      const wrangler = never();
      expect(() => fleetWrangler(targets, 'site', wrangler.run, () => {}, standInApp('site', () => {}, text)), what).toThrow(/carriage return/);
      expect(wrangler.calls).toEqual([]);
    }
    expect(() => parseJsonc('{ "a": 1 // x\r, "b": 2 }')).toThrow(/carriage return/);
  });

  it('a configuration with a __proto__, constructor or prototype key, at any depth, literal or escaped', () => {
    // Wrangler's JSONC parser assigns each decoded key onto a plain object, so a `__proto__` key sets the prototype and
    // wrangler reads `account_id` or a route through inheritance, where JSON.parse would keep it as plain data.
    const lf = JSON.stringify(committed('site'), null, 2);
    const cases: Array<[string, string]> = [
      ['__proto__ at the top', lf.replace('"name": "fleet-web",', '"name": "fleet-web", "__proto__": { "account_id": "another-account" },')],
      ['__proto__ escaped', lf.replace('"name": "fleet-web",', '"name": "fleet-web", "\\u005f_proto__": { "account_id": "another-account" },')],
      ['__proto__ in the environment', lf.replace('"name": "fleet-web-staging",', '"name": "fleet-web-staging", "__proto__": { "routes": ["other.test/*"] },')],
      ['constructor', lf.replace('"name": "fleet-web",', '"name": "fleet-web", "constructor": {},')],
      ['prototype', lf.replace('"name": "fleet-web-staging",', '"name": "fleet-web-staging", "prototype": {},')],
    ];
    for (const [what, text] of cases) {
      expect(text, what).not.toBe(lf);
      const wrangler = never();
      expect(() => fleetWrangler(targets, 'site', wrangler.run, () => {}, standInApp('site', () => {}, text)), what).toThrow(/__proto__, constructor or prototype/);
      expect(wrangler.calls).toEqual([]);
    }
  });

  it('a call that brings a target flag of its own, a deploy as well as a secret put', async () => {
    const wrangler = never();
    const run = fleetWrangler(targets, 'site', wrangler.run, () => {}, standInApp('site'));
    for (const flag of [['--name', 'fleet-web'], ['--name=fleet-web'], ['--env', 'production'], ['-e', 'production'], ['--config', 'x.jsonc'], ['-c', 'x'], ['--cwd', '/'], ['--env-file', '.env'], ['--profile', 'other']]) {
      await expect(run(['secret', 'put', 'X', ...flag], 'v')).rejects.toThrow(/would choose the Worker/);
      await expect(run(['deploy', '--domain', 'site.test', ...flag])).rejects.toThrow(/would choose the Worker/);
    }
    expect(wrangler.calls).toEqual([]);
  });
});
