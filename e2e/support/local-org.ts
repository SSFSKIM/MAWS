// P5 O10 M10: an org on desk-hub's local runner, for a scene that enrolls its mawsd (e2e/daemon-idle.spec.ts's enrolled
// case): test/endpoint/local-hub.ts's hub (wrangler dev's Miniflare behind the stand-in for Access, on loopback, with a
// scratch state directory) and its member, the org's admin, who issues a code and lists the machine once it posted its
// key under the code's pairing secret, as the admin's app does. Nothing reaches beyond 127.0.0.1.
//
// The member's side is ES modules that read `import.meta` and import TypeScript by its extension (apps/desk-hub's deploy
// tools, org-protocol), which Playwright's CommonJS transform cannot load; so, as apps/desk-hub/deploy/bin.ts does,
// local-hub.ts is bundled with esbuild first, here to CommonJS, with its one `import.meta.dirname` given, and required.
//
// P5 O7 M2 (e2e:remote's scene, e2e/support/remote-scene.ts): the admin's side also lists a device of its own member in
// the state (an app profile's keys, as the admin's app approves a pairing) and reads the chain from genesis with the
// genesis's root as pins, which is what an app's MAWS_DEV_ORG directory holds.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const REPO_ROOT = resolve(__dirname, '../..');
const LOCAL_HUB = join(REPO_ROOT, 'test/endpoint/local-hub.ts');

/** A command's end: its exit status and what it printed. */
export type Ran = { status: number | null; stdout: string; stderr: string };

export interface LocalOrg {
  /** The hub's URL, the stand-in's proxy, which an enrollment code names. */
  url: string;
  /**
   * Enrolls a machine as `name`: `run` is given a fresh v2 code and runs the machine's enrollment with it (its
   * `--wait` long enough for the listing); once the machine has posted its key, the member checks its MAC and lists it.
   * Resolves with what `run` printed, after it ended with status 0. `again`: the org has it already, and it takes a new key.
   */
  /** The named, attended code a machine can enter without any flags. */
  attempt(name: string): Promise<{ code: string; compare(): Promise<{ name: string; ref: string; keyId: string }>; approve(): Promise<void>; end(): Promise<string> }>;
  enroll(name: string, run: (code: string) => Promise<Ran>, again?: 'again'): Promise<Ran>;
  /**
   * RW11 H3: a new key for the listed machine `name`, as the admin's app begins one: `run` enters the code on the machine and
   * returns once its key is posted (no `--wait`). It then waits to be approved (`list`) or ended (`end`, the hub's answer).
   */
  replace(name: string, run: (code: string) => Promise<Ran>): Promise<{ ran: Ran; list(): Promise<void>; end(): Promise<string> }>;
  /** RW11 H3: the machine `ref` out of the org, its key retired, as the admin's app signs it. */
  drop(ref: string): Promise<void>;
  /** An owner-signed grant for the listed machine, ready for `mawsd endpoint grant -`. */
  grant(ref: string, to: string, rights: ('spawn' | 'shell' | 'machine-admin')[], version: number): Promise<string>;
  /** The admin's member id and the email the hub's stand-in for Access signs it in by. */
  admin: { member: string; email: string };
  /** Lists `device` among the admin member's devices, a `native-mac` with software keys endorsed by the admin's device,
   * in a successor the admin signs. */
  revokeClient(): Promise<void>;
  /** A change to the org's state, signed by the admin (who owns what, who is a member). */
  amend(what: string, edit: (state: OrgStateLike) => boolean | void): Promise<unknown>;
  /** RW11 H4: a fresh profile already signed in as a co-root, for the production org session, not MAWS_DEV_ORG. */
  signIn(profile: string, keys: { device: string; channelPub: string; stepUpPub: string }): Promise<void>;
  /** The same profile files, for an already listed device behind the scene’s loopback pipe. */
  signInListed(profile: string, device: string, through: string): Promise<void>;
  listDevice(device: { id: string; channelPub: string; stepUpPub: string }): Promise<void>;
  /** The org's chain from its genesis as the hub serves it now (its transitions and certificates beside it), and the
   * genesis's root as an app pins it. */
  chain(): Promise<{ org: string; chain: { state: OrgStateLike }[]; transitions: unknown[]; certificates: unknown; pins: { roots: string[]; recoveryPub: string } }>;
  stop(): Promise<void>;
}

// What the bundle of local-hub.ts gives, as far as this module uses it.
type IssuedCode = { code: string; k: Uint8Array; enrollment: string };
type OrgStateLike = { version: number; issued: string; org: string; root: { keys: string[]; recoveryPub: string }; members: { id: string; email?: string; role?: string; devices: Record<string, unknown>[] }[]; machines: { ref: string; pub: string; owners: string[] | 'org' }[]; retired: Record<string, unknown>[]; revoked: { keyId: string; holder: Record<string, unknown> }[] };
type Member = {
  readonly id: string;
  readonly admin: { org: string };
  readonly device: { stepUp: { privateKey: CryptoKey; pub: string } };
  readonly person: { json<T>(path: string): Promise<T> };
  head(): Promise<{ state: OrgStateLike }>;
  code(machine?: string, attempt?: boolean, name?: string): Promise<IssuedCode>;
  end(enrollment: string): Promise<string>;
  awaitPosted(enrollment: string, waitMs?: number): Promise<{ machine: string; ref: string; pub: string } | null>;
  list(enrollment: string, k: Uint8Array, keptS?: number): Promise<unknown>;
  amend(what: string, edit: (state: OrgStateLike) => boolean | void): Promise<unknown>;
};
type LocalHubModule = {
  LOCAL_ADMIN: string;
  stateHash(state: OrgStateLike): Promise<string>;
  SIGNING_DOMAINS: { grant: string };
  signRecord(domain: string, body: unknown, key: CryptoKey, pub: string): Promise<unknown>;
  keyId(pub: string): Promise<string>;
  endorseDevice(org: string, member: string, device: Record<string, unknown>, key: CryptoKey, pub: string): Promise<unknown>; startLocalHub(options?: { heartbeatMs?: number; port?: number }): Promise<{ url: string; admin(): Promise<Member>; stop(): Promise<void> }> };

/** The org, its hub on a free port; the bundle is written under `scratch`. `heartbeatMs` and `port` as local-hub.ts takes them. */
export async function startLocalOrg(scratch: string, options: { heartbeatMs?: number; port?: number } = {}): Promise<LocalOrg> {
  const outfile = join(scratch, 'local-hub.cjs');
  await build({
    // local-hub.ts, and org-protocol's device endorsement for listDevice (the admin's device signs the new one in)
    stdin: { contents: `export * from ${JSON.stringify(LOCAL_HUB)};\nexport { endorseDevice, keyId, stateHash, signRecord, SIGNING_DOMAINS } from 'org-protocol';`, resolveDir: REPO_ROOT, sourcefile: 'local-org-entry.ts', loader: 'ts' },
    outfile,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node22',
    logLevel: 'error',
    // RW12: only the Worker runner moves; the member still uses this checkout’s code.
    define: { 'import.meta.dirname': JSON.stringify(join(process.env.RW_HUB_ROOT ?? REPO_ROOT, 'test/endpoint')) },
    alias: { '@shared': join(REPO_ROOT, 'src/shared') },
  });
  const { startLocalHub, LOCAL_ADMIN, endorseDevice, keyId, stateHash, signRecord, SIGNING_DOMAINS } = createRequire(__filename)(outfile) as LocalHubModule;
  const hub = await startLocalHub(options);
  try {
    const member = await hub.admin(); // the org's genesis, signed by the admin's device
    let client: string | undefined;
    return {
      url: hub.url,
      amend: (what, edit) => member.amend(what, edit),
      async revokeClient() {
        const lost = (await member.head()).state.members.find(m => m.id === member.id)?.devices.find(d => d.id === client);
        if (!client || lost === undefined) throw new Error('missing scratch device');
        // a device's keys leave the state for `revoked` alone, each under the holder it had (org-state.ts, `keysAccounted`)
        const revoked = await Promise.all((['channel', 'step-up'] as const).map(async key => (
          { keyId: await keyId(String(key === 'channel' ? lost.channelPub : lost.stepUpPub)), holder: { member: member.id, device: client, class: lost.class, key } })));
        await member.amend('remove first scratch device', state => {
          const own = state.members.find(m => m.id === member.id)!;
          own.devices = own.devices.filter(d => d.id !== client);
          state.revoked.push(...revoked);
        });
      },
      async attempt(name) {
        const issued = await member.code(undefined, true, name);
        return {
          code: issued.code,
          async compare() {
            const key = await member.awaitPosted(issued.enrollment);
            if (!key) throw new Error('No key arrived');
            return { name: key.machine, ref: key.ref, keyId: await keyId(key.pub) };
          },
          approve: async () => void (await member.list(issued.enrollment, issued.k)),
          end: () => member.end(issued.enrollment),
        };
      },
      async enroll(name, run, again) {
        const issued = await member.code(again && name); // a machine the hub has enrolls again by a code that names it
        const running = run(issued.code);
        const posted = await Promise.race([member.awaitPosted(issued.enrollment, 60_000), running.then((ran) => ({ ended: ran }))]);
        if (posted === null || 'ended' in posted) {
          const ran = posted === null ? await running : posted.ended;
          throw new Error(`${name} posted no key to the hub (the enrollment ended ${ran.status}: ${ran.stdout}${ran.stderr})`);
        }
        await member.list(issued.enrollment, issued.k);
        const ran = await running;
        if (ran.status !== 0) throw new Error(`${name}'s enrollment ended ${ran.status}: ${ran.stdout}${ran.stderr}`);
        return ran;
      },
      async replace(name, run) {
        const issued = await member.code(name, true);
        const ran = await run(issued.code);
        if ((await member.awaitPosted(issued.enrollment, 0)) === null) throw new Error(`${name} posted no key to the hub: ${ran.status}: ${ran.stdout}${ran.stderr}`);
        return { ran, list: async () => void (await member.list(issued.enrollment, issued.k, 25 * 3600)), end: () => member.end(issued.enrollment) };
      },
      async drop(ref) {
        const gone = (await member.head()).state.machines.find((m) => m.ref === ref);
        if (gone === undefined) throw new Error(`the org lists no machine ${ref}`);
        const kid = await keyId(gone.pub);
        await member.amend(`machine ${ref} dropped`, (state) => {
          state.machines = state.machines.filter((m) => m.ref !== ref);
          state.retired.push({ keyId: kid, pub: gone.pub, notAfter: state.issued, holder: { machine: ref } });
        });
      },
      async grant(ref, to, rights, version) {
        const { state } = await member.head();
        const machine = state.machines.find((m) => m.ref === ref);
        if (machine === undefined) throw new Error(`the org lists no machine ${ref}`);
        const grant = { org: state.org, machine: ref, machineKey: await keyId(machine.pub), member: to, rights, version, issued: new Date().toISOString() };
        const { privateKey, pub } = member.device.stepUp;
        return JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, grant, privateKey, pub));
      },
      admin: { member: member.id, email: LOCAL_ADMIN },
      async signIn(this: LocalOrg, profile, keys) {
        await this.listDevice({ id: keys.device, channelPub: keys.channelPub, stepUpPub: keys.stepUpPub });
        const root = await keyId(keys.stepUpPub);
        await member.amend('second root', (state) => { state.root.keys.push(root); });
        await this.signInListed(profile, keys.device, hub.url);
      },
      async signInListed(this: LocalOrg, profile, device, through) {
        if (!/^http:\/\/127\.0\.0\.1:\d+$/u.test(through)) throw new Error('a local stand-in requires a loopback hub');
        const { org, chain, pins, transitions, certificates } = await this.chain();
        const head = chain.at(-1)!.state;
        const anchor = { genesis: await stateHash(chain[0]!.state), version: head.version, head: await stateHash(head) };
        const dir = join(profile, 'org');
        mkdirSync(dir, { mode: 0o700 });
        const save = (name: string, data: object) => writeFileSync(join(dir, name), JSON.stringify({ version: 1, ...data }), { mode: 0o600 });
        save('chain.json', { chain, transitions, certificates, accepted: [], superseded: [], highWater: chain.length });
        save('access.json', { hub: through, kind: 'standin', user: LOCAL_ADMIN });
        save('registration.json', { org, hub: through, member: { id: member.id, email: LOCAL_ADMIN }, device, pins, anchor, registered: new Date().toISOString(), signedOut: false });
      },
      async listDevice(device) {
        client ??= device.id;
        // A device new to a member who has devices carries an endorsement by one of theirs (org-state.ts, `endorsed`)
        const entry = { id: device.id, class: 'native-mac', keyStorage: 'software', channelPub: device.channelPub, stepUpPub: device.stepUpPub };
        const endorsement = await endorseDevice(member.admin.org, member.id, entry, member.device.stepUp.privateKey, member.device.stepUp.pub);
        await member.amend(`device ${device.id} listed`, (state) => {
          const own = state.members.find((m) => m.id === member.id);
          if (own === undefined) throw new Error(`the head lists no member ${member.id}`);
          own.devices.push({ ...entry, endorsement });
        });
      },
      async chain() {
        const view = await member.person.json<{ chain?: { state: OrgStateLike }[]; more?: boolean; transitions: unknown[]; certificates: unknown }>('/api/org/state?since=0');
        const genesis = view.chain?.[0];
        if (genesis === undefined) throw new Error('the hub serves no org state');
        if (view.more === true) throw new Error('the hub paged the chain: the scene reads one page');
        return { org: genesis.state.org, chain: view.chain!, transitions: view.transitions, certificates: view.certificates, pins: { roots: [...genesis.state.root.keys], recoveryPub: genesis.state.root.recoveryPub } };
      },
      stop: () => hub.stop(),
    };
  } catch (error) {
    await hub.stop();
    throw error;
  }
}
