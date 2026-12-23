// The org's admin Mac for the browser specs (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3): the
// unmodified `deployment admin`, run as a child process against the rig's hub at its own origin (the stand-in's proxy,
// which is the `HUB_ORIGIN` the site's Worker is given, so the code it makes names the hub this site is backed by), its
// confirmations typed on its stdin as the owner types them at the terminal. Its keys are written as `deployment admin
// init` writes them, into a scratch directory (init refuses a temporary root; the local hub's other verbs do not). The
// org is rooted once per rig by its `genesis`, since a hub roots one org once. Where the command has no verb for a
// change a spec needs (a second member), `accept` signs the head's successor with the same root key, as the command
// would, and posts it as the admin.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { generateSigningKey, isSignedOrgState, signOrgState, stateHash, type OrgState, type SigningKey } from 'org-protocol';

const DESK_HUB = resolve(import.meta.dirname, '../../desk-hub');
/** The org's admin, whom the hub's stand-in admits and the rig signs Access's assertion for. */
export const ADMIN = 'owner@example.com';

export type AdminRun = {
  child: ChildProcessWithoutNullStreams;
  out(): string;
  /** Waits for a line of its output `match` takes. */
  line(match: RegExp, ms?: number): Promise<RegExpMatchArray>;
  exit: Promise<number | null>;
};

export type Admin = {
  /** `deployment admin <args>` against the rig's hub as the org's admin. */
  run(args: string[]): AdminRun;
  /** The head's successor, changed by `edit` and signed by the admin's root key, accepted by the hub. */
  accept(edit: (state: OrgState) => void): Promise<void>;
  /** The admin's device and its keys, for a spec that signs the org's successors itself (e2e/scripted.ts). */
  keys: { device: string; channel: SigningKey; stepUp: SigningKey };
  close(): void;
};

export async function rootOrg(hub: string): Promise<Admin> {
  const scratch = mkdtempSync(join(tmpdir(), 'fleet-web-admin-'));
  const keysFile = join(scratch, 'admin', 'keys.json');
  mkdirSync(join(scratch, 'admin'), { recursive: true });
  const channel = await generateSigningKey(true);
  const stepUp = await generateSigningKey(true);
  const jwk = (key: CryptoKey) => crypto.subtle.exportKey('jwk', key);
  writeFileSync(keysFile, JSON.stringify({ device: 'a1', keys: { 'a1.channel': await jwk(channel.privateKey), 'a1.stepUp': await jwk(stepUp.privateKey) } }), { mode: 0o600 });

  // The fixed options first, so a caller's args may end in `--` and an id that starts with '-'.
  const run = (args: string[]): AdminRun => {
    const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', join(DESK_HUB, 'deploy/bin.ts'), 'admin', '--hub', hub, '--user', ADMIN, '--keys', keysFile, ...args], {
      cwd: DESK_HUB,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, DESK_ADMIN_KEYS: '' },
    });
    let out = '';
    child.stdout.on('data', (chunk) => (out += String(chunk)));
    child.stderr.on('data', (chunk) => (out += String(chunk)));
    const exit = new Promise<number | null>((done) => child.on('close', done));
    const line = async (match: RegExp, ms = 30_000) => {
      const deadline = Date.now() + ms;
      for (;;) {
        const found = match.exec(out);
        if (found) return found;
        if (Date.now() > deadline || child.exitCode !== null) throw new Error(`deployment admin ${args[0]}: no ${match} in:\n${out}`);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    return { child, out: () => out, line, exit };
  };

  const genesis = run(['genesis', '--yes', '--recovery', join(scratch, 'volume-recovery.json')]);
  const code = await genesis.exit;
  if (code !== 0) throw new Error(`deployment admin genesis exited ${code}:\n${genesis.out()}`);
  const accept = async (edit: (state: OrgState) => void) => {
    const asAdmin = { 'x-desk-standin-user': ADMIN };
    const { head } = (await (await fetch(`${hub}/api/org/state`, { headers: asAdmin })).json()) as { head: unknown };
    if (!isSignedOrgState(head)) throw new Error('the hub serves no head');
    const state = structuredClone(head.state);
    state.version += 1;
    state.prev = await stateHash(head.state);
    const now = new Date().toISOString();
    state.issued = now > head.state.issued ? now : head.state.issued;
    edit(state);
    const posted = await fetch(`${hub}/api/org/state`, { method: 'POST', headers: { ...asAdmin, 'content-type': 'application/json' }, body: JSON.stringify(await signOrgState(state, [stepUp])) });
    if (posted.status !== 201) throw new Error(`the successor was refused: ${posted.status} ${await posted.text()}`);
  };
  return { run, accept, keys: { device: 'a1', channel, stepUp }, close: () => rmSync(scratch, { recursive: true, force: true }) };
}
