// The staging runner and deploy (deploy/staging-run.sh, staging-deploy.sh; O11 M8): how they hand the owner's token over,
// what they keep out of their output, and what they undo however a run ends. Offline: every outside command is a stub.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const deploy = join(import.meta.dirname, '../../deploy');
const runner = join(deploy, 'staging-run.sh');
const scripts = ['staging-run.sh', 'staging-deploy.sh'].map((name) => ({ name, text: readFileSync(join(deploy, name), 'utf8') }));
const zsh = spawnSync('zsh', ['-c', 'true']).status === 0;

describe('the secret scan', () => {
  // A staging step whose run saw secrets (O13 M7's phone run, O10 M11's endpoint run) counts, afterwards, each file under
  // the run's paths holding anything its list names (the owner's token, which the step puts first, an enrollment code,
  // its token, a key): `secret_scan`, run here on its own over a run's files.
  it.skipIf(!zsh)('counts every file holding anything the list names, the token among it, and nothing else', () => {
    const text = scripts[0].text;
    const start = text.indexOf('\nsecret_scan() {\n');
    expect(start).toBeGreaterThan(0);
    const fn = text.slice(start + 1, text.indexOf('\n}\n', start) + 2);
    // A run's files: its log, its output directory holding a screenshot and `files`; and the run's list, `scan`.
    const holding = (scan: string, files: Record<string, string>) => {
      const dir = mkdtempSync(join(tmpdir(), 'staging-scan-'));
      const out = join(dir, 'out');
      mkdirSync(join(out, 'nested'), { recursive: true });
      writeFileSync(join(dir, 'run.log'), 'check exit 1\n');
      writeFileSync(join(out, '1-grid-project.png'), 'pixels');
      writeFileSync(join(dir, 'run.scan'), scan);
      for (const [name, body] of Object.entries(files)) writeFileSync(join(out, name), body);
      const run = spawnSync('zsh', ['-c', `${fn}\nsecret_scan ${dir}/run.scan ${out} ${dir}/run.log`], { encoding: 'utf8' });
      return run.stdout.trim();
    };
    const listed = 'smns-enroll-v1.code\nonce-token\norg-key\n';
    // An empty line in the list would match every file: none counted here.
    expect(holding(`${listed}\n`, {})).toBe('0');
    expect(holding(listed, { 'nested/error-context.md': '- text: smns-enroll-v1.code' })).toBe('1');
    expect(holding(listed, { 'a.txt': 'once-token', 'b.txt': 'key org-key', 'c.txt': 'nothing' })).toBe('2');
    expect(holding('', { 'cookie.txt': 'eyJtoken.synthetic' })).toBe('0');
    expect(holding(`eyJtoken.synthetic\n${listed}`, { 'cookie.txt': 'eyJtoken.synthetic' })).toBe('1');
  });
});

describe('the admin step', () => {
  // `staging-run.sh admin <args…>` (O13 M2): `deployment admin` against staging with the admin device's keys, the owner's
  // token on its stdin and nowhere else, its output filtered line by line into the step's log. Stubs stand for
  // cloudflared (a synthetic token) and pnpm (which records what it was given and prints what the command would).
  const token = `eyJ${'s'.repeat(20)}.synthetic`;
  const setup = (keys = true) => {
    const dir = mkdtempSync(join(tmpdir(), 'staging-admin-'));
    const device = join(dir, 'device');
    mkdirSync(device);
    if (keys) writeFileSync(join(device, 'keys.json'), '{}', { mode: 0o600 });
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'cloudflared'), `#!/bin/sh\nprintf '%s' '${token}'\n`, { mode: 0o755 });
    writeFileSync(
      join(bin, 'pnpm'),
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" > '${dir}/args'`,
        `cat > '${dir}/stdin'`,
        "echo 'head version 3, issued 2 days ago'",
        "echo 'a line naming a secret'",
        "echo 'devices listed'",
        'exit 0',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    // The secret-stream mode's launcher (O14 M2): its directory and arguments, the token it found in its environment,
    // its stdin copied to its stdout.
    writeFileSync(
      join(bin, 'node'),
      `#!/bin/sh\nprintf '%s\\n' "$(pwd)" "$@" > '${dir}/node-args'\nprintf '%s' "\${DESK_ACCESS_TOKEN-unset}" > '${dir}/env'\ntee '${dir}/stdin'\necho 'head version 3, issued 2 days ago' >&2\necho 'a line naming a secret' >&2\nexit 0\n`,
      { mode: 0o755 },
    );
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, DESK_STAGING_DIR: join(dir, 'state'), DESK_STAGING_DEVICE: device, DESK_STAGING_SECRETS: join(dir, 'secrets') };
    return { dir, device, env };
  };

  it.skipIf(!zsh)("runs the command on staging's config with the device's keys, the token on its stdin alone, the log filtered", () => {
    const { dir, device, env } = setup();
    const run = spawnSync('zsh', [runner, 'admin', 'devices'], { encoding: 'utf8', env });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const args = readFileSync(join(dir, 'args'), 'utf8').trim().split('\n');
    expect(args.slice(args.indexOf('deployment'))).toEqual(['deployment', 'admin', '--config', 'deploy/staging.json', '--keys', `${device}/keys.json`, 'devices']);
    expect(readFileSync(join(dir, 'stdin'), 'utf8')).toBe(`DESK_ACCESS_TOKEN=${token}\n`);
    expect(run.stdout).toContain('head version 3, issued 2 days ago');
    expect(run.stdout).not.toContain('secret');
    const logs = readdirSync(join(dir, 'state')).filter((name) => name.startsWith('admin-'));
    expect(logs).toHaveLength(1);
    const log = readFileSync(join(dir, 'state', logs[0]), 'utf8');
    expect(log).toBe('head version 3, issued 2 days ago\ndevices listed\n');
    expect(run.stdout + run.stderr + log).not.toContain(token);
  });

  it.skipIf(!zsh)('names the deployment and the keys itself: no option that would name others, no init, no keys, nothing run', () => {
    for (const extra of [['--user=owner@example.com'], ['--config', 'deploy/config.json']]) {
      const { dir, env } = setup();
      const run = spawnSync('zsh', [runner, 'admin', 'pair', '--class', 'web-cards', ...extra], { encoding: 'utf8', env });
      expect(run.status, extra.join(' ')).toBe(2);
      expect(run.stdout, extra.join(' ')).toMatch(/admin takes no --(user|config)/);
      expect(readdirSync(dir)).not.toContain('args');
    }
    const init = setup();
    const refused = spawnSync('zsh', [runner, 'admin', 'init'], { encoding: 'utf8', env: init.env });
    expect([refused.status, refused.stdout]).toEqual([2, expect.stringMatching(/run admin adopt: stop/)]);
    const none = setup(false);
    const missing = spawnSync('zsh', [runner, 'admin', 'devices'], { encoding: 'utf8', env: none.env });
    expect([missing.status, missing.stdout]).toEqual([2, expect.stringMatching(/no admin device keys at .*keys\.json/)]);
    expect(readdirSync(none.dir)).not.toContain('args');
  });

  it.skipIf(!zsh)('admin --pipe: the token in the environment, stdin and stdout byte for byte, stderr alone filtered and logged; other verbs refused', () => {
    const input = 'smns-provision-v1.eyJodWIiOiJ4In0\nno newline at the end';
    const create = ['delegation', 'create', '--label', 'devcloud', '--prefix', 'dc-', '--code-to-stdout'];
    const { dir, device, env } = setup();
    const run = spawnSync('zsh', [runner, 'admin', '--pipe', ...create], { encoding: 'utf8', env: env, input });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toBe(input);
    expect(readFileSync(join(dir, 'stdin'), 'utf8')).toBe(input);
    expect(readFileSync(join(dir, 'env'), 'utf8')).toBe(token);
    expect(readdirSync(dir)).not.toContain('args');
    const args = readFileSync(join(dir, 'node-args'), 'utf8').trim().split('\n');
    expect(args[0]).toMatch(/\/apps\/desk-hub$/);
    expect(args.slice(args.indexOf('deploy/bin.ts'))).toEqual(['deploy/bin.ts', 'admin', '--config', 'deploy/staging.json', '--keys', `${device}/keys.json`, ...create]);
    expect(run.stderr).toContain('head version 3, issued 2 days ago');
    expect(run.stderr).not.toContain('secret');
    const logs = readdirSync(join(dir, 'state')).filter((name) => name.startsWith('admin-delegation-pipe-'));
    expect(logs).toHaveLength(1);
    expect(readFileSync(join(dir, 'state', logs[0]), 'utf8')).toBe('head version 3, issued 2 days ago\n');
    expect(run.stdout + run.stderr + readFileSync(join(dir, 'state', logs[0]), 'utf8')).not.toContain(token);

    for (const refused of [['--pipe', 'devices'], ['--pipe', 'pair', '--class', 'web-cards'], create, ['code', 'strip-legacy']]) {
      const other = setup();
      const r = spawnSync('zsh', [runner, 'admin', ...refused], { encoding: 'utf8', env: other.env, input });
      expect(r.status, refused.join(' ')).toBe(2);
      expect(r.stdout + r.stderr, refused.join(' ')).toMatch(/admin --pipe is for delegation create and code strip-legacy alone|writes a secret code to stdout/);
      expect(readdirSync(other.dir), refused.join(' ')).not.toContain('args');
      expect(readdirSync(other.dir), refused.join(' ')).not.toContain('node-args');
    }
  });

  // Staging run 3 (tag 316ec0) lost every lane B line naming the session's launch: a base32 id can hold `eyj`, which a
  // JWT's prefix read case-insensitively matched.
  it.skipIf(!zsh)('drops a line naming a token, a secret or a bearer, or holding a JWT, and keeps one whose id holds `eyj`', () => {
    const filter = scripts[0].text.split('\n').find((l) => l.startsWith('filter()'))!;
    const lines = [
      'ok   2 lane B over the direct carrier: 2 answers (snapshot, replay), 1091 events, the 1091 the engine host numbered in launch bkeyjq2a each once',
      'DESK_ACCESS_TOKEN=abc',
      'a secret: x',
      'Authorization: Bearer abc',
      'cf: eyJhbGciOiJSUzI1NiJ9.e30.x',
      'wrangler target desk-hub-staging, token scope checked',
    ];
    const run = spawnSync('zsh', ['-c', `${filter}; filter`], { input: `${lines.join('\n')}\n`, encoding: 'utf8' });
    expect(run.stdout.split('\n').filter(Boolean)).toEqual([lines[0], lines[5]]);
  });
});

describe('the staging deploy', () => {
  // `staging-deploy.sh` (O13 M4): the web build carries the label the deploy names with `--web`, as VITE_DESK_WEB_BUILD,
  // so the phone's channel handshake says which build it runs (`h1.build`, `desk-web/<label>`). Run from a copy in a
  // throwaway git checkout, with stubs for pnpm (recording the label it builds with and the deploy's arguments), curl and
  // sleep, and a synthetic secrets directory: nothing reaches staging.
  it.skipIf(!zsh)('builds desk-web with VITE_DESK_WEB_BUILD set to the --web label, and hands STORE_SITES over with the tokens when the file is there', () => {
    const root = mkdtempSync(join(tmpdir(), 'staging-deploy-'));
    const [bin, secrets, state, dir] = ['bin', 'secrets', 'state', 'maws'].map((name) => join(root, name));
    for (const d of [bin, secrets, join(dir, 'apps/desk-hub/deploy')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(secrets, 'CF_ACCESS_SETUP_TOKEN'), 'setup-SYNTHETIC\n');
    writeFileSync(join(secrets, 'CF_DESK_HUB_SERVICE_TOKENS'), 'service-SYNTHETIC\n');
    writeFileSync(
      join(bin, 'pnpm'),
      `#!/bin/sh
case "$*" in
  *"desk-web build"*) printf '%s\\n' "$VITE_DESK_WEB_BUILD" > '${root}/label'; mkdir -p apps/desk-web/dist && echo built > apps/desk-web/dist/index.html ;;
  *"deployment deploy"*) printf '%s\\n' "$@" > '${root}/deploy-args'; cat > '${root}/stdin'; echo 'wrangler target desk-hub-staging (config worker desk-hub-staging, account a): deploy' ;;
esac
exit 0
`,
      { mode: 0o755 },
    );
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    for (const name of ['staging-deploy.sh', 'staging.json']) writeFileSync(join(dir, 'apps/desk-hub/deploy', name), readFileSync(join(deploy, name)));
    writeFileSync(join(dir, '.gitignore'), 'apps/desk-web/dist/\n');
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
    for (const args of [['init', '-q', '-b', 'o13-m4'], ['add', '-A'], ['commit', '-q', '-m', 'one']]) expect(git(...args).status).toBe(0);
    const head = git('rev-parse', '--short=8', 'HEAD').stdout.trim();
    const deployed = () => {
      const run = spawnSync('zsh', [join(dir, 'apps/desk-hub/deploy/staging-deploy.sh')], {
        encoding: 'utf8',
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, LANG: 'C', DESK_STAGING_SECRETS: secrets, DESK_STAGING_DIR: state },
      });
      expect(run.status, run.stdout + run.stderr).toBe(0);
      return readFileSync(join(root, 'stdin'), 'utf8');
    };
    const tokens = 'CF_ACCESS_SETUP_TOKEN=setup-SYNTHETIC\nCF_DESK_HUB_SERVICE_TOKENS=service-SYNTHETIC\n';
    expect(deployed()).toBe(tokens);
    const label = `o13-m4.${head}`;
    expect(readFileSync(join(root, 'label'), 'utf8').trim()).toBe(label);
    const args = readFileSync(join(root, 'deploy-args'), 'utf8').trim().split('\n');
    expect(args[args.indexOf('--web') + 1]).toBe(label);
    writeFileSync(join(secrets, 'STORE_SITES'), 'none\n');
    expect(deployed()).toBe(`${tokens}DESK_STORE_SITES=none\n`);
    // An empty file is handed over empty, which the command refuses rather than read the environment's value.
    writeFileSync(join(secrets, 'STORE_SITES'), '');
    expect(deployed()).toBe(`${tokens}DESK_STORE_SITES=\n`);
  });
});

describe('curl and the owner’s token', () => {
  // Each curl call as the scripts write it, from `curl` to the end of its command (a pipe, a closing parenthesis).
  const calls = scripts.flatMap(({ name, text }) =>
    text
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('#'))
      .flatMap((l) => [...l.matchAll(/\bcurl\b[^|)]*/g)].map((m) => ({ name, call: m[0].trim() }))),
  );

  it('ignores the user’s curl configuration (~/.curlrc), which could print or keep the token: -q first, everywhere', () => {
    expect(calls.length).toBeGreaterThan(0);
    for (const { name, call } of calls) expect(call, `${name}: ${call}`).toMatch(/^curl -q /);
  });
});

describe('the phone step', () => {
  // `staging-run.sh phone <n>` (P5 O13 M7): the live suite with the owner's token in its environment alone, its sink
  // behind a quick tunnel tried three times, then its cleanup pass, production's build compared and the log scanned for
  // the token. Stubs stand for cloudflared (a synthetic token; a tunnel that fails), curl (production's
  // build header) and pnpm (recording each run's arguments and environment, and printing a line holding the token).
  const token = `eyJ${'p'.repeat(20)}.synthetic`;
  // `api`: cloudflared's own request for a quick tunnel fails, the runner's to the quick-tunnel API answers, and
  // cloudflared runs on the credentials it wrote (the stub records the file's mode and whether it holds the secret).
  const apiSecret = `qt${'s'.repeat(24)}.synthetic`; // low-entropy, assembled here: no committed line reads as a key
  const setup = (tunnel: 'fails' | 'api', hang = false) => {
    const dir = mkdtempSync(join(tmpdir(), 'staging-phone-'));
    const device = join(dir, 'device');
    mkdirSync(device);
    writeFileSync(join(device, 'keys.json'), '{}', { mode: 0o600 });
    writeFileSync(join(device, 'keys.json.org.json'), '{}', { mode: 0o600 });
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    // The runner's five seconds between two tunnel tries pass at once; every other wait is real.
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n[ "$1" = 5 ] && exit 0\nexec /bin/sleep "$@"\n', { mode: 0o755 });
    writeFileSync(
      join(bin, 'cloudflared'),
      [
        '#!/bin/sh',
        `if [ "$1" = access ]; then printf '%s' '${token}'; exit 0; fi`,
        `case " $* " in *' --credentials-file '*) f=$(printf '%s\\n' "$@" | sed -n '/^--credentials-file$/{n;p;}'); echo api >> '${dir}/tunnels'; python3 -I -c 'import os, sys; print(oct(os.stat(sys.argv[1]).st_mode & 0o777)[2:])' "$f" > '${dir}/creds-mode'; grep -c '${apiSecret}' "$f" > '${dir}/creds-secret'; echo 'INF Registered tunnel connection'; exec sleep 30;; esac`,
        `echo try >> '${dir}/tunnels'`,
        "echo 'ERR failed to request quick Tunnel'; exit 1",
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    const answer = JSON.stringify({ success: true, result: { id: '0f0e0d0c-0b0a-4908-8706-050403020100', name: 'qt-x', hostname: 'spike-host-one.trycloudflare.com', account_tag: 'acct0123', secret: apiSecret } });
    writeFileSync(
      join(bin, 'curl'),
      `#!/bin/sh\ncase "$*" in *api.trycloudflare.com/tunnel*) ${tunnel === 'api' ? `printf '%s' '${answer}'` : "printf 'upstream request timeout'"}; exit 0;; esac\ncat > /dev/null\nprintf 'X-Desk-Build: hub@0123abcd web@master.0123abcd\\r\\n'\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, 'pnpm'),
      [
        '#!/bin/sh',
        `n=$(ls '${dir}' | grep -c '^run-.*-args$')`,
        `printf '%s\\n' "$@" > '${dir}/run-'$n'-args'`,
        `env | grep '^DESK_' | sort > '${dir}/run-'$n'-env'`,
        // The suite that hangs: its process stays until a signal reaches it (a run's endpoint waiting on staging).
        ...(hang ? [`[ "$DESK_STAGING_PHONE" = 1 ] && { echo $$ > '${dir}/hung.pid'; exec sleep 40; }`] : []),
        'echo "PASS registration"',
        'echo "a line holding $DESK_ACCESS_TOKEN"',
        'echo "cleanup: nothing of the run is current"',
        'exit 0',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, DESK_STAGING_DIR: join(dir, 'state'), DESK_STAGING_DEVICE: device, DESK_STAGING_SECRETS: join(dir, 'secrets') };
    return { dir, device, env };
  };
  const envOf = (dir: string, run: number) => Object.fromEntries(readFileSync(join(dir, `run-${run}-env`), 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

  it.skipIf(!zsh)('runs the suite with the token in its environment alone, says NOT SHOWN’s reason after three tunnel tries, then its cleanup pass', () => {
    const { dir, device, env } = setup('fails');
    const run = spawnSync('zsh', [runner, 'phone', 'r1', '--rehearse', '--lane-b'], { encoding: 'utf8', env });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(readFileSync(join(dir, 'tunnels'), 'utf8')).toBe('try\ntry\ntry\n');
    expect(run.stdout).toMatch(/the quick-tunnel API gave no tunnel/);
    const args = readFileSync(join(dir, 'run-0-args'), 'utf8').trim().split('\n');
    expect(args.slice(args.indexOf('exec'))).toEqual(['exec', 'vitest', 'run', '--project', 'node', 'test/endpoint/staging-phone.live.test.ts']);
    expect(envOf(dir, 0)).toMatchObject({
      DESK_ACCESS_TOKEN: token,
      DESK_STAGING_PHONE: '1',
      DESK_STAGING_PHONE_RUN: 'r1',
      DESK_STAGING_PHONE_MODE: 'rehearse',
      DESK_STAGING_PHONE_LANE_B: 'required',
      DESK_STAGING_PHONE_NO_SINK: 'tunnel: the quick tunnel did not come up in 3 tries, nor through the quick-tunnel API',
      DESK_STAGING_ADMIN_KEYS: `${device}/keys.json`,
    });
    expect(envOf(dir, 1)).toMatchObject({ DESK_ACCESS_TOKEN: token, DESK_STAGING_PHONE: 'cleanup', DESK_STAGING_PHONE_RUN: 'r1' });
    for (const n of [0, 1]) expect(readFileSync(join(dir, `run-${n}-args`), 'utf8')).not.toContain(token);
    const logs = readdirSync(join(dir, 'state')).filter((name) => name.startsWith('phone-r1-'));
    expect(logs).toHaveLength(1);
    const log = readFileSync(join(dir, 'state', logs[0]), 'utf8');
    expect(log).toContain('PASS registration');
    expect(log).toContain('production untouched: X-Desk-Build: hub@0123abcd');
    expect(log).toContain('files holding the Access token or a secret the run handled: 0');
    expect(run.stdout + run.stderr + log).not.toContain(token);
    // The run's list of handled secrets and the endpoint's profile, handed to the suite and removed with the run.
    const state = join(dir, 'state');
    expect(envOf(dir, 0)).toMatchObject({ DESK_STAGING_PHONE_SCAN: `${state}/phone-r1.scan`, DESK_STAGING_PHONE_PROFILE: `${state}/phone-r1.profile` });
    expect(existsSync(join(state, 'phone-r1.scan')) || existsSync(join(state, 'phone-r1.profile'))).toBe(false);
  });

  it.skipIf(!zsh)('stops a suite still running when the runner is sent TERM, then runs its cleanup pass at once', async () => {
    const { dir, env } = setup('fails', true);
    const started = Date.now();
    const child = spawn('zsh', [runner, 'phone', 'r4', '--rehearse'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (out += d.toString()));
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    for (let i = 0; i < 400 && !existsSync(join(dir, 'hung.pid')); i++) await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(join(dir, 'hung.pid')), out).toBe(true);
    const hung = Number(readFileSync(join(dir, 'hung.pid'), 'utf8'));
    const termed = Date.now();
    child.kill('SIGTERM');
    const code = await exited;
    // Within a bounded wait of the signal, not after the suite's own 40 s.
    expect(Date.now() - termed, out).toBeLessThan(15_000);
    expect(code, out).not.toBe(0);
    const alive = (() => {
      try {
        process.kill(hung, 0);
        return true;
      } catch {
        return false;
      }
    })();
    expect(alive, `the suite's process ${hung}`).toBe(false);
    expect(envOf(dir, 1)).toMatchObject({ DESK_STAGING_PHONE: 'cleanup', DESK_STAGING_PHONE_RUN: 'r4' });
    expect(out).toMatch(/the suite stopped/);
    expect(out).toContain('production untouched');
    expect(Date.now() - started).toBeLessThan(40_000);
  }, 60_000);

  it.skipIf(!zsh)('falls back to the quick-tunnel API after three tries: cloudflared run on its credentials, the file 0600 and gone after, its secret never printed', () => {
    const { dir, env } = setup('api');
    const run = spawnSync('zsh', [runner, 'phone', 'r5', '--rehearse'], { encoding: 'utf8', env, timeout: 90_000 });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(readFileSync(join(dir, 'tunnels'), 'utf8')).toBe('try\ntry\ntry\napi\n');
    expect(readFileSync(join(dir, 'creds-mode'), 'utf8').trim()).toBe('600');
    expect(readFileSync(join(dir, 'creds-secret'), 'utf8').trim()).toBe('1');
    expect(envOf(dir, 0)).toMatchObject({ DESK_STAGING_PHONE_SINK: 'https://spike-host-one.trycloudflare.com/staging-run', DESK_STAGING_PHONE_SINK_PORT: '18744' });
    expect(envOf(dir, 0).DESK_STAGING_PHONE_NO_SINK).toBeUndefined();
    expect(run.stdout).toMatch(/push sink: https:\/\/spike-host-one\.trycloudflare\.com -> 127\.0\.0\.1:18744 \(through the quick-tunnel API\)/);
    expect(run.stdout).toMatch(/tunnel stopped: pid \d+ at .*, process gone/);
    const state = join(dir, 'state');
    expect(readdirSync(state).filter((name) => name.includes('tunnel') && name.endsWith('.json'))).toEqual([]);
    const logs = readdirSync(state).filter((name) => name.endsWith('.log'));
    for (const log of logs) expect(readFileSync(join(state, log), 'utf8'), log).not.toContain(apiSecret);
    expect(run.stdout + run.stderr).not.toContain(apiSecret);
    expect(run.stdout).toContain('files holding the Access token or a secret the run handled: 0');
  }, 120_000);
});

describe('the endpoint step', () => {
  // `staging-run.sh endpoint [args…]` (P5 O10 M11): `deployment endpoint-acceptance` on staging's config with the admin
  // device's keys, the token on its stdin alone, the run's secrets listed for the search after it, its hub deploy this
  // script's own `deploy` step; production's build compared before and after. Stubs stand for cloudflared (a synthetic
  // token), curl (production's build header) and pnpm (recording its arguments and stdin, printing a line holding a
  // secret it listed and one holding the token).
  const token = `eyJ${'e'.repeat(20)}.synthetic`;
  const setup = (leak = false) => {
    const dir = mkdtempSync(join(tmpdir(), 'staging-endpoint-'));
    const device = join(dir, 'device');
    mkdirSync(device);
    writeFileSync(join(device, 'keys.json'), '{}', { mode: 0o600 });
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'cloudflared'), `#!/bin/sh\nprintf '%s' '${token}'\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\ncat > /dev/null\nprintf 'X-Desk-Build: hub@0123abcd web@master.0123abcd\\r\\n'\n`, { mode: 0o755 });
    writeFileSync(
      join(bin, 'pnpm'),
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" > '${dir}/args'`,
        `cat > '${dir}/stdin'`,
        'scan=$(printf "%s\\n" "$@" | sed -n "/^--scan$/{n;p;}")',
        '[ -n "$scan" ] && echo smns-enroll-v2.synthetic-endpoint-code >> "$scan"',
        ...(leak ? ['echo "code smns-enroll-v2.synthetic-endpoint-code"'] : []),
        'echo "PASS 9"',
        "echo 'a line naming a secret'",
        'exit 0',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, DESK_STAGING_DIR: join(dir, 'state'), DESK_STAGING_DEVICE: device, DESK_STAGING_SECRETS: join(dir, 'secrets') };
    return { dir, device, env };
  };

  it.skipIf(!zsh)('runs the acceptance on staging with the device’s keys and its own deploy step, the token on stdin alone, production compared', () => {
    const { dir, device, env } = setup();
    const run = spawnSync('zsh', [runner, 'endpoint', '--items', '9'], { encoding: 'utf8', env, timeout: 60_000 });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const args = readFileSync(join(dir, 'args'), 'utf8').trim().split('\n');
    const state = join(dir, 'state');
    expect(args.slice(args.indexOf('deployment'))).toEqual([
      'deployment', 'endpoint-acceptance', '--config', 'deploy/staging.json', '--device-keys', `${device}/keys.json`, '--scan', join(state, 'endpoint.scan'), '--hub-deploy', runner, '--items', '9',
    ]);
    expect(readFileSync(join(dir, 'stdin'), 'utf8')).toBe(`DESK_ACCESS_TOKEN=${token}\n`);
    expect(run.stdout).toContain('PASS 9');
    expect(run.stdout).not.toContain('a line naming a secret');
    // Production's build header is all it compares: it says so, and claims no more.
    expect(run.stdout).toContain('production build unchanged: X-Desk-Build: hub@0123abcd web@master.0123abcd');
    expect(run.stdout).not.toContain('production untouched');
    expect(run.stdout).toContain('files holding the Access token or a secret the run handled: 0');
    expect(existsSync(join(state, 'endpoint.scan'))).toBe(false);
    expect(run.stdout + run.stderr).not.toContain(token);
  });

  it.skipIf(!zsh)('fails a run that printed a secret it handled, however its items went', () => {
    const { env } = setup(true);
    const run = spawnSync('zsh', [runner, 'endpoint'], { encoding: 'utf8', env, timeout: 60_000 });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('files holding the Access token or a secret the run handled: 1');
  });
});
