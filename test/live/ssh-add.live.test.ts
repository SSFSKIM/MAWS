// Add machine over SSH, M4's real host (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4 "The real host" and "The two packs of the update proof", Acceptance 6 and this Mac's half of 12; the root spec
// docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// A Linux VM with systemd, and on it a second account made for this test (a home that never saw MAWS), given
// passwordless sudo on purpose so that "no sudo was started" is proven where sudo would have worked. It runs under plain
// Node on a Mac, from the Mac's /usr/bin/ssh through src/main/ssh, and proves with the packs published for the branch:
// the facts of the fresh account; the install of a published pack, with Acceptance 6's observations; a second install
// that copies nothing; the VM's own OpenSSH client (another generation) driven through the M3 module against the VM's
// sshds on loopback, its texts recorded and read against M3's prompt fixtures; a password and a challenge through PAM
// asked of the Mac's client, under the right kind and origin; an update over an older pack and the refusals of A27 on a
// lineage the test states; and, read as the VM's own account, no sudo by the test account in the journal.
//
// It skips itself unless MAWS_SSH_ADD_LIVE=1, and is run alone, by its path:
//
//   MAWS_LIVE=1 MAWS_SSH_ADD_LIVE=1 MAWS_SSH_ADD_LIVE_HOST=sshadd-probe MAWS_SSH_ADD_LIVE_CONFIG=<scratch>/ssh_config \
//     ./node_modules/.bin/vitest run --project live test/live/ssh-add.live.test.ts
//
// The scratch directory holding the config holds `live.json` too, which nothing in the repository names:
//   { "knownHosts": the config's UserKnownHostsFile, emptied at the start so the first contact is asked;
//     "fingerprint": the VM's ED25519 host key's SHA256 fingerprint, read out of band;
//     "admin": an alias of the config for the VM's own account, which reads the journal;
//     "address": the VM's address, for the password and challenge servers' typed targets;
//     "password": the test account's password; "passwordPort", "challengePort": the two sshds the setup started;
//     "packs": { "older": <full sha>, "newer": <full sha> }, two commits whose packs were published by `packs/` pushes;
//     "out": a directory for what the run records }
// The commits' committer times are read from this checkout. The setup (Concrete Steps, and the M4 report) makes the
// account, its key, its password, its sudo, and the two sshds.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openSshSession, SSH_PROGRAM, type SshPrompt, type SshSession, type SshTarget } from '../../src/main/ssh';
import { classifyPrompt } from '../../src/main/ssh/prompts';
import { installMawsd, isMachineFailure, orderBuilds, PACKS_BASE, packSource, probeMachine, PROBE_SCRIPT, refuseMachine, remoteCommand, type FetchedPack, type MachineFacts, type Manifest } from '../../src/main/ssh-add';
import { lineagePack } from './support/ssh-add-lineage';

const LIVE = process.env.MAWS_SSH_ADD_LIVE === '1';
const HOST = process.env.MAWS_SSH_ADD_LIVE_HOST ?? '';
const CONFIG = process.env.MAWS_SSH_ADD_LIVE_CONFIG ?? '';

type Settings = {
  knownHosts: string;
  fingerprint: string;
  admin: string;
  address: string;
  password: string;
  passwordPort: number;
  challengePort: number;
  packs: { older: string; newer: string };
  out: string;
};

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..', '..');
const committedAt = (sha: string) => new Date(Number(spawnSync('git', ['show', '-s', '--format=%ct', sha], { cwd: ROOT, encoding: 'utf8' }).stdout.trim()) * 1000).toISOString();
const short = (sha: string) => spawnSync('git', ['rev-parse', '--short=8', sha], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();

describe.skipIf(!LIVE)('Add machine over SSH on a real host (M4)', { timeout: 600_000 }, () => {
  let settings: Settings;
  let scratch = '';
  let probe: SshSession;
  let admin: SshSession;
  let since = 0;
  const asked: SshPrompt[] = [];
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.SSH_AUTH_SOCK;

  const deps = () => ({ program: SSH_PROGRAM, configFile: CONFIG, spawn, env });
  const record = (name: string, value: unknown) => writeFileSync(join(settings.out, name), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
  // Trusts the VM's host key only with the fingerprint read out of band; answers the password from the settings.
  const answering =
    (password: () => string | null = () => settings.password) =>
    async (prompt: SshPrompt): Promise<string | null> => {
      asked.push(prompt);
      if (prompt.kind === 'host-key') return prompt.fingerprint === settings.fingerprint ? 'yes' : null;
      if (prompt.kind === 'password' || prompt.kind === 'challenge') return password();
      return null;
    };
  const open = (target: SshTarget, ask = answering()) => openSshSession(target, deps(), ask, new AbortController().signal);
  const sh = async (session: SshSession, script: string, args: string[] = []) => {
    const ran = await session.run(remoteCommand({ sh: script, args }), { timeoutMs: 60_000 });
    return { ...ran, stdout: ran.stdout.trim() };
  };

  // The packs as published, fetched as the app fetches its own (a pack source per build, the production base).
  async function published(sha: string, cacheDir: string): Promise<FetchedPack & { manifest: Manifest }> {
    const source = packSource({ base: PACKS_BASE, fetch: globalThis.fetch, build: { sha, order: null, committedAt: committedAt(sha) }, cacheDir });
    const fetched = await source.fetch('x64');
    return { ...fetched, manifest: await source.manifest() };
  }

  beforeAll(async () => {
    expect(HOST, 'MAWS_SSH_ADD_LIVE_HOST').not.toBe('');
    settings = JSON.parse(readFileSync(join(dirname(CONFIG), 'live.json'), 'utf8')) as Settings;
    mkdirSync(settings.out, { recursive: true });
    scratch = mkdtempSync(join(tmpdir(), 'maws-ssh-add-live-'));
    writeFileSync(settings.knownHosts, '');
    admin = await open({ kind: 'alias', alias: settings.admin });
    // The control: sudo would have worked for the account, and the journal query sees it when it does. The audit's
    // start is taken after it, and before the account's own session opens.
    const before = Number((await sh(admin, 'date +%s')).stdout);
    expect((await sh(admin, 'sudo -n -u probe sudo -n true && echo yes')).stdout).toBe('yes');
    await new Promise((resolve) => setTimeout(resolve, 2_000)); // the journal's seconds
    expect(await sudoLines(before)).toBeGreaterThan(0);
    since = Number((await sh(admin, 'sleep 1; date +%s')).stdout);
    probe = await open({ kind: 'alias', alias: HOST });
  });

  afterAll(async () => {
    await probe?.close();
    await admin?.close();
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  // sudo's own lines naming the account (`probe : … COMMAND=…`, and PAM's `… by probe(uid=…)`), since a second. A
  // journalctl that fails fails the count: only grep's own "no line" (exit 1) reads as none.
  async function sudoLines(from: number): Promise<number> {
    const ran = await sh(admin, ['lines=$(sudo -n journalctl _COMM=sudo --since "@$1" --no-pager -o cat) || exit 3', 'printf "%s\\n" "$lines" | grep -cE "^ *probe : |by probe\\(uid="', '[ $? -le 1 ]'].join('; '), [String(from)]); // one line (A16)
    expect(ran.code, `the journal could not be read: ${ran.stderr}`).toBe(0);
    return Number(ran.stdout);
  }

  it('the first contact asked with the VM’s real fingerprint, and ssh wrote known_hosts', () => {
    // the admin's session opened first; the account's, on the same host, found the key kept
    expect(asked[0]).toMatchObject({ kind: 'host-key', origin: { kind: 'host', destination: true }, fingerprint: settings.fingerprint, kept: true });
    expect(readFileSync(settings.knownHosts, 'utf8')).not.toBe('');
  });

  let facts: MachineFacts;
  let newer: FetchedPack & { manifest: Manifest };
  let older: FetchedPack & { manifest: Manifest };

  it('reads the facts of a fresh account', async () => {
    record('probe-fresh.txt', (await probe.run({ script: PROBE_SCRIPT })).stdout);
    facts = await probeMachine(probe);
    record('facts-fresh.json', facts);
    expect(facts).toMatchObject({ os: 'Linux', arch: 'x86_64', user: 'probe', home: '/home/probe', homeWritable: true, userManager: true, linger: false, unitProfile: null, unitRunningProfile: null, unitUnreadable: null, profile: '/home/probe/.config/MAWS', wrapper: null, ref: null, installed: { state: 'absent' }, status: null, keys: null });
    expect(facts.libc).toMatchObject({ kind: 'glibc' });
    expect(facts.freeBytes).toBeGreaterThan(1_000_000_000);
    newer = await published(settings.packs.newer, join(scratch, 'cache-newer'));
    older = await published(settings.packs.older, join(scratch, 'cache-older'));
    expect(asked.filter((prompt) => prompt.kind === 'host-key')).toHaveLength(1);
    expect(refuseMachine(facts, newer.pack)).toBeNull();
  });

  const releaseLink = () => sh(probe, 'readlink "$1"', [`${facts.home}/.local/share/maws/mawsd/current`]);
  // Every entry of the releases directory, the release's files included, with its inode, size and modification time.
  const releases = () => sh(probe, 'cd "$1" && find . -printf "%i %s %T@ %p\\n" | sort -k4', [`${facts.home}/.local/share/maws/mawsd/releases`]);

  it('installs the published pack with no sudo: current, an active unit, lingering, and no upload left (Acceptance 6)', async () => {
    const phases = new Set<string>();
    // Whether this account may turn lingering on for itself (polkit's set-self-linger, for an SSH session) is the VM's:
    // where it may not, the install ends `linger`, with the account named and `current` put back, and once lingering is
    // on (the admin's `loginctl enable-linger`, the command the sheet gives) the next run completes it.
    let done = await installMawsd(probe, facts, newer, (progress) => phases.add(progress.phase)).catch((failure: unknown) => failure);
    record('linger.json', { selfLinger: !(isMachineFailure(done) && done.reason === 'linger'), first: done });
    if (isMachineFailure(done) && done.reason === 'linger') {
      expect(done.values).toEqual({ user: 'probe' });
      expect((await sh(probe, 'readlink "$1" || echo none', [`${facts.home}/.local/share/maws/mawsd/current`])).stdout).toBe('none');
      expect((await sh(admin, 'sudo -n loginctl enable-linger probe && echo on')).stdout).toBe('on');
      done = await installMawsd(probe, facts, newer, () => undefined);
    }
    expect(done).toEqual({ change: 'installed', release: newer.pack.release, leftover: null });
    expect([...phases]).toEqual(['copy', 'install']);
    expect((await releaseLink()).stdout).toBe(`releases/${newer.pack.release}`);
    expect(newer.pack.release).toContain(`-${short(settings.packs.newer)}-`);
    expect((await sh(probe, 'systemctl --user is-active mawsd.service')).stdout).toBe('active');
    expect((await sh(probe, 'loginctl show-user "$(id -un)" --property=Linger --value')).stdout).toBe('yes');
    expect((await sh(probe, 'ls -A "$1" 2>/dev/null | wc -l', [`${facts.home}/.local/share/maws/mawsd/upload`])).stdout).toBe('0');
    const after = await probeMachine(probe);
    record('facts-installed.json', after);
    expect(after.installed).toEqual({ state: 'identified', identity: { sha: settings.packs.newer, order: null } });
    expect(after.status).toMatchObject({ running: true, commit: short(settings.packs.newer) });
    expect(after.keys).toMatchObject({ enrollment: 'none', delegated: false });
    expect(orderBuilds({ sha: settings.packs.newer, order: null }, after.installed)).toBe('same');
    facts = after;
  });

  it('a second install copies no release: every file of the release as it was, and the run ends the same', async () => {
    const before = await releases();
    expect(before.stdout.split('\n').length).toBeGreaterThan(100);
    expect(await installMawsd(probe, facts, newer, () => undefined)).toEqual({ change: 'same', release: newer.pack.release, leftover: null });
    expect((await releases()).stdout).toBe(before.stdout);
    expect((await releaseLink()).stdout).toBe(`releases/${newer.pack.release}`);
  });

  it('refuses a unit with a drop-in: written and not reloaded, loaded while its daemon still runs under the default, after it stops, and with an EnvironmentFile (A20)', async () => {
    expect(facts).toMatchObject({ unitProfile: facts.profile, unitRunningProfile: facts.profile, unitUnreadable: null });
    const dropIn = `${facts.home}/.config/systemd/user/mawsd.service.d`;
    const envFile = `${facts.home}/.config/maws-live.env`;
    await sh(probe, 'mkdir -p "$1" && printf "[Service]\\nEnvironment=MAWS_USER_DATA=/srv/elsewhere/\\n" > "$1/zz-live.conf"', [dropIn]);
    try {
      const edited = await probeMachine(probe); // a first drop-in directory, on disk and not loaded: the install's reload would apply it
      expect(edited.unitUnreadable).toContain(`${dropIn}/zz-live.conf`); // the on-disk check, whatever NeedDaemonReload says
      expect(refuseMachine(edited, newer.pack)).toMatchObject({ reason: 'other-profile' });
      record('facts-drop-in-unloaded.json', edited);
      await sh(probe, 'systemctl --user daemon-reload');
      const running = await probeMachine(probe); // the daemon runs as it started; a restart would bring it up elsewhere
      expect(running).toMatchObject({ unitRunningProfile: facts.profile, unitProfile: '/srv/elsewhere', unitUnreadable: expect.stringContaining('zz-live.conf') });
      expect(refuseMachine(running, newer.pack)).toMatchObject({ reason: 'other-profile' });
      expect(refuseMachine({ ...running, unitUnreadable: null }, newer.pack)).toMatchObject({ reason: 'other-profile', values: { profile: '/srv/elsewhere' } }); // and by its profile alone
      record('facts-drop-in-running.json', running);
      await sh(probe, 'systemctl --user stop mawsd.service');
      const stopped = await probeMachine(probe);
      expect(stopped).toMatchObject({ unitRunningProfile: null, unitProfile: '/srv/elsewhere' });
      expect(refuseMachine(stopped, newer.pack)).toMatchObject({ reason: 'other-profile' });
      expect(refuseMachine({ ...stopped, unitUnreadable: null }, newer.pack)).toMatchObject({ reason: 'other-profile', values: { profile: '/srv/elsewhere' } });
      record('facts-drop-in.json', stopped);
      await sh(probe, 'printf "[Service]\\nEnvironmentFile=%s\\n" "$2" > "$1/zz-live.conf" && printf "MAWS_USER_DATA=%s\\n" "$3" > "$2" && systemctl --user daemon-reload', [dropIn, envFile, facts.profile]);
      const filed = await probeMachine(probe); // even one that names the default: MAWS's unit has none, and none is read
      expect(filed.unitUnreadable).toContain('maws-live.env');
      expect(filed.unitUnreadable).toContain('zz-live.conf');
      expect(refuseMachine(filed, newer.pack)).toMatchObject({ reason: 'other-profile', technical: expect.stringContaining('EnvironmentFile') });
      record('facts-env-file.json', filed);
    } finally {
      await sh(probe, 'rm -rf "$1" "$2" && systemctl --user daemon-reload && systemctl --user start mawsd.service', [dropIn, envFile]);
    }
    let back = await probeMachine(probe);
    for (let tries = 0; back.status?.running !== true && tries < 30; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      back = await probeMachine(probe);
    }
    expect(back).toMatchObject({ unitProfile: facts.profile, unitRunningProfile: facts.profile, unitUnreadable: null, status: { running: true } });
  });

  it('the VM’s own OpenSSH client asks through the M3 module, with texts M3’s fixtures read the same', async () => {
    const bundled = await build({ entryPoints: [join(ROOT, 'test/live/support/ssh-add-vm-driver.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node22', write: false });
    const driver = `${facts.home}/maws-live-driver.cjs`;
    expect((await probe.run(remoteCommand({ sh: 'umask 077; cat > "$1"', args: [driver] }), { stdin: bundled.outputFiles[0]!.contents })).code).toBe(0);
    const input = JSON.stringify({ passphrase: 'pass phrase', password: settings.password, passwordPort: settings.passwordPort, challengePort: settings.challengePort });
    const ran = await probe.run(remoteCommand({ program: `${facts.home}/.local/share/maws/mawsd/current/runtime/bin/node`, args: [driver] }), { stdin: input, timeoutMs: 180_000 });
    const out = JSON.parse(ran.stdout.trim().split('\n').pop()!) as {
      error?: string;
      version: string;
      raw: Record<'key' | 'password' | 'challenge', Array<{ hint: string; text: string }>>;
      module: Record<'key' | 'password' | 'challenge', { prompts: SshPrompt[]; ran: string }>;
    };
    record('vm-client.json', out);
    expect(out.error, out.error).toBeUndefined();
    expect(out.version).toMatch(/^OpenSSH_/);
    expect(out.version).not.toMatch(/OpenSSH_10\.5/); // another generation than the Mac's

    const loopback = (port: number) => ({ destination: { names: ['127.0.0.1'], port }, keepsHostKeys: true });
    const ports = { key: 22, password: settings.passwordPort, challenge: settings.challengePort };
    for (const server of ['key', 'password', 'challenge'] as const) {
      expect(out.module[server].ran).toBe('signed-in');
      // what M3 reads of each recorded text on this Mac is what the module read of it on the VM
      const read = out.raw[server].map(({ hint, text }) => classifyPrompt({ text, hint: hint === 'unset' ? null : hint, again: false }, loopback(ports[server])));
      expect(read.map((prompt) => prompt.kind)).toEqual(out.module[server].prompts.map((prompt) => prompt.kind));
      expect(out.raw[server].every(({ hint }) => hint === 'unset')).toBe(true);
    }
    expect(out.module.key.prompts.map((prompt) => prompt.kind)).toEqual(['host-key', 'passphrase']);
    expect(out.module.key.prompts[0]).toMatchObject({ origin: { kind: 'host', host: '127.0.0.1', destination: true }, fingerprint: settings.fingerprint, kept: true });
    expect(out.module.password.prompts.map((prompt) => prompt.kind)).toEqual(['host-key', 'password']);
    expect(out.module.password.prompts[1]).toMatchObject({ origin: { kind: 'host', host: '127.0.0.1', destination: true } });
    expect(out.module.challenge.prompts.map((prompt) => prompt.kind)).toEqual(['host-key', 'challenge']);
    expect(out.module.challenge.prompts[1]).toMatchObject({ origin: { kind: 'host', host: '127.0.0.1', destination: true } });
    expect(out.raw.challenge.at(-1)!.text).toMatch(/^\(probe@127\.0\.0\.1\) /); // A13's envelope, from this generation too
    await sh(probe, 'rm -f "$1"', [driver]);
  });

  it('a password and a challenge through PAM reach the Mac’s callback under the right kind and origin, and sign in (A13)', async () => {
    for (const [port, kind] of [
      [settings.passwordPort, 'password'],
      [settings.challengePort, 'challenge'],
    ] as const) {
      const seen: SshPrompt[] = [];
      const answers = ['not the password', settings.password];
      const session = await open({ kind: 'typed', user: 'probe', host: settings.address, port }, async (prompt) => {
        seen.push(prompt);
        if (prompt.kind === 'host-key') return prompt.fingerprint === settings.fingerprint ? 'yes' : null;
        return answers.shift() ?? null;
      });
      try {
        expect((await sh(session, 'id -un')).stdout).toBe('probe');
      } finally {
        await session.close();
      }
      record(`mac-${kind}.json`, seen);
      const questions = seen.filter((prompt) => prompt.kind !== 'host-key');
      expect(questions.map((prompt) => prompt.kind)).toEqual([kind, kind]);
      expect(questions[0]).toMatchObject({ origin: { kind: 'host', host: settings.address, destination: true }, again: false });
      expect(questions[1]).toMatchObject({ again: true }); // the wrong answer was refused, and ssh asked the same again
      if (questions[0]!.kind === 'challenge') expect(questions[0]!.text).not.toMatch(/^\(/); // the envelope read off, the server's own text left
    }
  });

  it('updates over an older pack, and refuses what it cannot replace, on a stated lineage (A27, A35)', async () => {
    const first = await lineagePack({ published: older, manifest: older.manifest, order: 1, scratch });
    const second = await lineagePack({ published: newer, manifest: newer.manifest, order: 2, scratch });
    // a clean slate: the as-published release of the newer commit shares the lineage copy's name, and a release is never
    // rewritten
    await sh(probe, 'systemctl --user stop mawsd.service; rm -rf "$1/current" "$1/releases"', [`${facts.home}/.local/share/maws/mawsd`]);
    let there = await probeMachine(probe);
    expect(there.installed).toEqual({ state: 'absent' });

    expect(await installMawsd(probe, there, first, () => undefined)).toMatchObject({ change: 'installed' });
    there = await probeMachine(probe);
    expect(there.installed).toEqual({ state: 'identified', identity: { sha: settings.packs.older, order: 1 } });
    expect(orderBuilds({ sha: settings.packs.newer, order: 2 }, there.installed)).toBe('older');

    // the newer commit's pack as published has no order: incomparable, refused on the machine, nothing changed
    await expect(installMawsd(probe, there, newer, () => undefined)).rejects.toMatchObject({ reason: 'incomparable' });
    expect((await releaseLink()).stdout).toBe(`releases/${first.pack.release}`);
    expect(orderBuilds({ sha: settings.packs.newer, order: null }, there.installed)).toBe('incomparable');

    expect(await installMawsd(probe, there, second, () => undefined)).toEqual({ change: 'replaced', release: second.pack.release, leftover: null });
    there = await probeMachine(probe);
    expect(there.installed).toEqual({ state: 'identified', identity: { sha: settings.packs.newer, order: 2 } });
    expect(there.status).toMatchObject({ running: true, commit: short(settings.packs.newer) });

    // 1 over 2: refused `newer` by the machine; this Mac's early answer says the same
    expect(orderBuilds({ sha: settings.packs.older, order: 1 }, there.installed)).toBe('newer');
    await expect(installMawsd(probe, there, first, () => undefined)).rejects.toMatchObject({ reason: 'newer' });
    // the older commit's pack as published over the ordered newer one: incomparable
    await expect(installMawsd(probe, there, older, () => undefined)).rejects.toMatchObject({ reason: 'incomparable' });
    expect((await releaseLink()).stdout).toBe(`releases/${second.pack.release}`);
    expect((await sh(probe, 'systemctl --user is-active mawsd.service')).stdout).toBe('active');
    expect((await sh(probe, 'ls -A "$1" 2>/dev/null | wc -l', [`${facts.home}/.local/share/maws/mawsd/upload`])).stdout).toBe('0');
  });

  it('the account started no sudo at any point of the run, where sudo -n would have succeeded', async () => {
    const lines = await sudoLines(since);
    record('sudo-lines.txt', `${lines}\n`);
    expect(lines).toBe(0);
  });
});
