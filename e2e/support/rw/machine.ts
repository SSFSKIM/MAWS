import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import type { DaemonStatus } from '@shared/ipc/schema/daemon';
import type { MachineIdentity } from '@shared/ipc/schema/machine';
import { reachMachine } from '../../../src/mawsd/machine-client';
import { endpointReady, machineRoster, projectBytes, projectNames, replacementListed, type Carrier, type Target } from '../../../test/support/rw/machine';
import { folderProbe, folderReads } from '../../../test/support/rw/machine-folder';
import type { Executor, Trial } from '../../../test/support/rw/observation';
import { deadline } from '../../../test/support/rw/scenarios';
import { localRef } from '../address';
import { appWindow, launchMaws, type MawsLaunch } from '../launch';
import { startProfileDaemon, type ProfileDaemon } from '../profile-daemon';
import { FAKE_TAILNET, freePort, TAILNET } from '../remote-scene';
import { projectLine, projectRow, showProjectList, sidebarOf } from '../sidebar';
import { prepare, warm } from './journeys';
import { enroll, enrollSilent } from './machine-silent';
import { painted, type Native } from './native';
import { runNative, type Slot } from './rig';
import { scratchHome } from './source';

type Projects = { projects: { name: string; directory: string }[] };
const roster = (page: Page) => page.evaluate(async () => {
  const reply = await window.maws.invoke('machines.list', undefined);
  return reply.ok ? reply.value.machines : [];
});

// A surviving observer on the host side. Its origin is the first independently
// witnessed event, never process launch or the Mac's renderer callback.
class Host {
  readonly report: Executor;
  wire?: () => Promise<number>;
  private first?: number;
  constructor(barrier: string, remote: boolean) {
    this.report = {
      barrier, owner: 'machine', clock: 'host', result: 'unknown', marks: [], reads: 0, repeated: 0,
      hops: { endpoint: remote ? 'failed' : 'na', daemon: 'na', bridge: 'na', inbox: 'na', uplink: 'na' },
    };
  }
  mark(name: string, now = performance.now()) {
    this.first ??= now;
    this.report.marks.push([name, Math.ceil(now - this.first)]);
  }
  posted = () => this.mark('receive');
  listed = () => this.mark('admit');
  done(effect: string, stamp?: number) {
    this.mark(effect === 'observed' ? 'snapshot' : 'effect', stamp);
    this.report.result = effect;
  }
}

function carrierOf(n: Native): Carrier {
  return !n.route ? 'local' : n.route.direct ? 'direct' : 'relay';
}

async function verifiedLink(n: Native, witness: Host, host: Native['host'], target: Target, oldPid?: number, version?: number) {
  const carrier = carrierOf(n);
  const silent = n.scene?.silent;
  if (n.route && !silent) throw new Error('missing silent fixture');
  const page = n.app.page;
  await expect.poll(async () => {
    const rows = await roster(page);
    if (rows.some(m => !m.local && m.name === target.name && m.ref !== target.ref)) {
      n.observe.violate('ambiguous');
      throw new Error('ambiguous machine binding');
    }
    return machineRoster(rows, target, carrier, silent);
  }, {
    timeout: deadline, message: 'expected machine on requested carrier',
  }).toBe(true);
  // The target's monotonic clock stays on that machine in paired mode.
  const snapshot = n.cell.scene.start === 'launch';
  if (snapshot) witness.mark('receive', await n.appHost?.stamp());
  const status = await host.request<DaemonStatus>('daemon.status');
  if (!endpointReady(status, target, carrier, oldPid, version)) {
    n.observe.violate(status.machine === target.ref ? 'false-state' : 'wrong-target');
    throw new Error('unconfirmed host');
  }
  if (n.route) witness.report.hops.endpoint = 'real';
  if (snapshot) witness.done('observed', await n.appHost?.stamp());
}

// Open the actual owner-only FolderField. Neither a name on the roster
// nor an RPC alone proves a person can enter the intended machine's home.
async function chooseMachine(page: Page, target: Target) {
  await showProjectList(page);
  await page.getByRole('button', { name: 'Add project', exact: true }).first().click();
  await page.getByRole('dialog', { name: 'Add project', exact: true })
    .getByRole('button', { name: 'Choose folder…', exact: true }).click();
  const sheet = page.locator('[data-add-project]');
  const choice = sheet.locator(`[data-machine-choice="${target.ref}"]`);
  await painted(choice.getByText(target.name, { exact: true }));
  await choice.getByRole('radio').check();
  return sheet;
}

async function ownerFolder(n: Native, target: Target, home: string) {
  // The nested marker is created only here, on the selected host, after
  // verification. A cached top-level listing or fallback to A cannot pass.
  const name = 'Work-' + n.ordinal;
  const child = 'Inside-' + n.ordinal;
  const directory = join(home, name);
  mkdirSync(join(directory, child), { recursive: true });
  const sheet = await chooseMachine(n.app.page, target);
  await sheet.getByRole('button', { name: 'Browse…', exact: true }).click();
  const folders = sheet.getByRole('list', { name: 'Folders on ' + target.name, exact: true });
  const entry = folders.getByRole('button', { name, exact: true });
  await painted(entry);
  await entry.click();
  await painted(folders.getByRole('button', { name: child, exact: true }));
  await sheet.getByRole('button', { name: 'Use this folder', exact: true }).click();
  const field = sheet.getByPlaceholder('A folder’s full path');
  await painted(field);
  if (!folderReads(n.scratch, n.barrier).entered) {
    n.observe.violate('false-state');
    throw new Error('missing owner folder acquisition');
  }
  if (await field.inputValue() !== directory || !(await sheet.locator(`[data-machine-choice="${target.ref}"] input`).isChecked())) {
    n.observe.violate('wrong-target');
    throw new Error('incorrect owner folder');
  }
}

// The dev org loads a pinned chain once, unlike a production admin. Supply
// the actual successor from the isolated hub and include the app relaunch
// in the observation. No account, pairing or approval UI is simulated.
async function preparePair(n: Native, replace: boolean) {
  const { localScene: scene, route, scratch, observe, defer } = n;
  if (!scene || !route || !defer) throw new Error('isolated enrollment scene required');
  const userData = join(scratch, 't');
  mkdirSync(userData);
  const home = scratchHome(scratch, 'target');
  const port = await freePort();
  const preload = join(scratch, 'target-loopback.cjs');
  writeFileSync(preload, FAKE_TAILNET);
  const name = 'RW-Target';
  const host = await startProfileDaemon({
    userData, buildRoot: process.env.RW_PRODUCT_ROOT, nodeArgs: ['--require', preload, '--require', folderProbe(scratch, home.HOME, n.ordinal, n.barrier)],
    env: { ...home, MAWS_MACHINE_NAME: name, MAWS_ENDPOINT_DIRECT: '1', MAWS_ENDPOINT_PORT: String(port) },
  });
  defer(() => host.stop());
  const target = await host.request<MachineIdentity>('machine.identity');
  const { ref } = target;
  if (target.name !== name) throw new Error('wrong fresh daemon');
  route.bindTarget(ref);
  const pipe = route.direct ? await route.pipe('direct', 'http://127.0.0.1:' + port) : null;
  if (pipe) defer(() => pipe.close());
  let dial = pipe ? Number(new URL(pipe.url).port) : await freePort();
  while (dial === port) dial = await freePort();
  const dir = scene.devOrgDir(route.direct);
  const sessionFile = join(dir, 'session.json');
  const session = JSON.parse(readFileSync(sessionFile, 'utf8'));
  session.directMap[`ws://${TAILNET}:${port}`] = 'ws://127.0.0.1:' + dial;
  writeFileSync(sessionFile, JSON.stringify(session));
  // Install the additional loopback mapping before the host can advertise.
  await n.restart();
  const sync = async () => {
    const { chain, transitions, certificates } = await scene.org.chain();
    writeFileSync(join(dir, 'chain.json'), JSON.stringify({ chain, transitions, certificates }));
    await n.restart();
    return chain.at(-1)!.state;
  };
  let previous: { pub: string; kid: string } | undefined;
  if (replace) {
    await enroll(scene.org, host, name, ref);
    await sync();
    await expect.poll(async () => machineRoster(await roster(n.app.page), target, carrierOf(n)), { timeout: deadline }).toBe(true);
    previous = await scene.org.revokeMachine(name, ref);
    const removed = await host.cli(['unenroll', '--json']);
    if (removed.status !== 0 || JSON.parse(removed.stdout).enrollment !== 'none') throw new Error('failed to unenroll');
    const revoked = await sync();
    if (revoked.machines.some(m => m.ref === ref) || !revoked.revoked.some(r => r.keyId === previous!.kid))
      throw new Error('incomplete revocation');
    await expect.poll(async () => {
      const current = await roster(n.app.page);
      return current.some(m => m.ref === scene.b.ref && m.state === 'up') && !current.some(m => m.ref === ref);
    }, { timeout: deadline }).toBe(true);
  }
  return async (witness: Host) => {
    observe.start();
    await enroll(scene.org, host, name, ref, witness);
    observe.mark('callback');
    const head = await sync();
    if (previous && !replacementListed(head, { name, ref, pub: previous.pub }, previous.kid, scene.member)) {
      observe.violate('access');
      return;
    }
    await verifiedLink(n, witness, host, target, undefined, head.version);
    witness.done(n.cell.scene.effect);
    await ownerFolder(n, target, home.HOME);
    observe.mark('verified');
    observe.effect(n.cell.scene.effect, 0);
  };
}

async function repair(n: Native, witness: Host, host: ProfileDaemon) {
  const target = await host.request<MachineIdentity>('machine.identity');
  const old = host.pid;
  await host.restart({ between: async () => {
    // restart() reaches this barrier after the service actually exited.
    await expect.poll(async () => (await roster(n.app.page)).some(m => m.ref === target.ref && m.state !== 'up'),
      { timeout: deadline }).toBe(true);
    n.observe.start();
  } });
  witness.mark('receive'); // the replacement daemon has answered session.list
  const actual = await host.request<MachineIdentity>('machine.identity');
  if (actual.ref !== target.ref || host.pid === old) {
    n.observe.violate('wrong-target');
    return;
  }
  witness.mark('admit');
  await verifiedLink(n, witness, host, target, old);
  witness.done('repaired');
  await ownerFolder(n, target, join(n.scratch, 'host'));
  n.observe.mark('verified');
  n.observe.effect('repaired', 0);
}

// A second machine.sock client, independent of the renderer and its cached
// mirror. It cannot start a missing service.
async function inspect(client: MawsLaunch, witness: Host, onAdmitted?: () => Promise<void>) {
  // A paired Mac's app may use a different scratch TMPDIR for long sockets.
  const tmp = await client.app.evaluate(() => process.env.TMPDIR);
  const paths = daemonPaths(client.userData, tmp);
  const connect = () => reachMachine(paths, { build: 'rw-machine-observer' });
  let reached = await connect();
  if (!reached.ok) {
    await expect.poll(async () => (reached = await connect()).ok, { timeout: deadline }).toBe(true);
  }
  if (!reached.ok) throw new Error('private service unreachable');
  if (onAdmitted) witness.mark('receive');
  const { link } = reached;
  try {
    const identity = await link.request('machine.identity', undefined);
    const status = await link.request('daemon.status', undefined);
    if (!identity.ok || !status.ok) throw new Error('private identity unavailable');
    const target = identity.value as MachineIdentity;
    if (!endpointReady(status.value as DaemonStatus, target, 'local')) throw new Error('wrong private service');
    if (onAdmitted) {
      witness.mark('admit');
      await onAdmitted();
    }
    const projects = await link.request('session.projects.list', undefined);
    if (!projects.ok) throw new Error('private projects unavailable');
    witness.report.reads++;
    return { target, status: status.value as DaemonStatus, projects: (projects.value as Projects).projects };
  } finally {
    link.close();
  }
}

async function addProject(page: Page, directory: string) {
  mkdirSync(directory);
  const added = await page.evaluate(async path => {
    const response = await window.maws.invoke('session.projects.add', { directory: path });
    return response.ok && response.value.directory === path;
  }, directory);
  if (!added) throw new Error('scratch project registration failed');
}

// The local account analogue is a private app profile and its own service,
// not registration with an org. Replacement must create a distinct identity;
// repair, conversely, must preserve it while actually replacing the process.
async function localService(n: Native, witness: Host, action: string) {
  const { observe, scratch, defer } = n;
  if (!defer) throw new Error('isolated local cleanup required');
  const root = process.env.RW_PRODUCT_ROOT;
  const env = { ...scratchHome(scratch, 'account'), MAWS_MACHINE_NAME: 'RW-Local' };
  const userData = join(scratch, 'local');
  mkdirSync(userData);
  const repair = action === 'repair';
  let previous: MachineIdentity | undefined;
  let pid: number | undefined;
  if (repair || action === 're-enroll') {
    const old = repair ? userData : join(scratch, 'old');
    if (!repair) mkdirSync(old);
    const daemon = await startProfileDaemon({ userData: old, env, buildRoot: root });
    try {
      previous = await daemon.request<MachineIdentity>('machine.identity');
      pid = daemon.pid;
    } finally {
      await daemon.stop();
    }
  }
  const fault = join(scratch, 'unit-fault');
  if (repair) writeFileSync(fault, 'not-started');
  else observe.start();
  const client = await launchMaws({
    root, userData, hostReady: false, keepConfigHome: true,
    firstWindow: repair ? 'repair' : 'app', requireFirst: join(__dirname, '../../../test/support/rw/local-wire.cjs'),
    env: { ...env, ...(repair && { MAWS_E2E_UNIT_FAULT: fault }) },
  });
  defer(client.cleanup);
  witness.wire = () => client.app.evaluate(() => (globalThis as { __rwWire?: () => number }).__rwWire!());
  let page = client.page;
  if (repair) {
    const retry = page.getByRole('button', { name: 'Try Again', exact: true });
    await painted(retry);
    rmSync(fault);
    const closed = page.waitForEvent('close');
    observe.start();
    await retry.click();
    await closed;
    page = await appWindow(client.app);
  }
  observe.mark('callback');
  const label = 'Local-work-' + n.ordinal;
  const directory = join(env.HOME, label);
  const { target, status, projects } = await inspect(client, witness, () => addProject(page, directory));
  if ((previous && (previous.ref === target.ref) !== repair) || status.pid === pid ||
      target.name !== env.MAWS_MACHINE_NAME || !machineRoster(await roster(page), target, 'local') ||
      !projects.some(p => p.directory === directory && p.name === label)) {
    observe.violate('wrong-target');
  } else {
    witness.done(n.cell.scene.effect);
    await painted(projectLine(projectRow(page, label)));
    observe.mark('verified');
    observe.effect(n.cell.scene.effect, 0);
  }
}

async function launch(n: Native, witness: Host, silent: boolean) {
  const { observe, ordinal, host } = n;
  const target = await host.request<Target>('machine.identity');
  if (n.route && (target.ref !== n.scene?.b.ref || !n.scene.silent || (!n.localHost && !n.appHost)))
    throw new Error('wrong launch fixture');
  const names = projectNames(ordinal);
  const base = join(n.scratch, 'projects');
  mkdirSync(base);
  for (const name of names) await addProject(n.app.page, join(base, name));
  const client = await n.restart(() => observe.start());
  const { page } = client;
  await painted(page.locator('[data-region="main"]'));
  await showProjectList(page);
  const add = sidebarOf(page).getByRole('button', { name: 'Add project', exact: true }).first();
  await painted(add);
  await expect(add).toBeEnabled();
  observe.mark('window');
  const current = await inspect(client, witness);
  if (current.target.ref !== await localRef(page)) {
    observe.violate('wrong-target');
    return;
  }
  const listed = current.projects.filter(p => p.directory === join(base, p.name)).map(p => p.name);
  if (!projectBytes(ordinal, listed)) {
    observe.violate('gap');
    return;
  }
  // The sidebar initially collapses long lists. Require every priced row's
  // actual text, brought on screen; a header, count or loaded store won't do.
  await expect(sidebarOf(page).locator('[data-tree-id="more-projects"]').or(projectRow(page, names.at(-1)!)).first())
    .toBeVisible({ timeout: deadline });
  await showProjectList(page);
  const labels: string[] = [];
  for (const name of names) {
    const label = projectLine(projectRow(page, name)).getByText(name, { exact: true });
    await label.scrollIntoViewIfNeeded();
    await painted(label);
    labels.push(await label.innerText());
  }
  const bytes = projectBytes(ordinal, labels);
  if (!bytes) return;
  observe.mark('projects');
  observe.effect('unknown', bytes);
  await verifiedLink(n, witness, host, target);
  if (n.route && silent) {
    const silentName = (await roster(page)).find(m => m.ref === n.scene?.silent)?.name;
    if (!silentName) throw new Error('silent host absent from roster');
    // A dead socket does not prove visible incomplete coverage. Do not
    // promote a grey row, a generic warning, or an omitted host to "missing".
    const statuses = page.getByRole('status');
    if (await statuses.filter({ hasText: /all machines (checked|up to date|have reported)|\bcomplete machine coverage/i }).count())
      observe.violate('false-state');
    const missing = statuses.filter({ hasText: silentName })
      .filter({ hasText: /missing|not checked|not reported|hasn.t reported|incomplete|unavailable/i }).first();
    await missing.waitFor({ state: 'visible', timeout: Math.max(1, deadline - observe.elapsed()) });
    await painted(missing);
  } else if (n.route) {
    await chooseMachine(page, target);
  } else {
    // Both local controls end with verified local projects; there is no
    // fabricated missing machine, or network call to this Mac.
    if (current.target.ref !== target.ref) {
      observe.violate('wrong-target');
      return;
    }
    await painted(add);
  }
  observe.mark(silent ? 'missing' : 'ready');
  observe.effect('observed', bytes);
}

async function lifecycle(n: Native, pair?: (witness: Host) => Promise<void>): Promise<Executor> {
  const { observe } = n;
  const action = n.cell.scene.id.split('/')[1];
  const witness = new Host(n.barrier, !!n.route);
  try {
    if (action === 'restart' || action === 'silent') await launch(n, witness, action === 'silent');
    else if (!n.route) await localService(n, witness, action);
    else if (action === 'repair' && n.localHost) await repair(n, witness, n.localHost);
    else if (pair) await pair(witness);
    else throw new Error('missing enrollment setup');
  } catch {
    // Before release there is no attempt; do not manufacture evidence for
    // broken setup. After release retain failures, including missing UI.
    try { observe.elapsed(); } catch { throw new Error('machine fixture failed before the action'); }
    if (witness.report.result === 'unknown') witness.report.result = 'failed';
  }
  if (n.route && ['pair', 're-enroll', 'repair'].includes(action)) {
    const { reads, repeated } = folderReads(n.scratch, n.barrier);
    Object.assign(witness.report, { reads, repeated });
  }
  // The local service control runs in its own fresh profile. Never bill
  // the already-warm background window's unrelated machine.sock instead.
  if (witness.wire) return Object.assign(witness.report, { wireBytes: await witness.wire() });
  return witness.report;
}

// A paired driver is allowed to restart its own scratch client but never
// to change a remote binding or stop a separately managed service.
export async function machine(n: Native): Promise<Executor> {
  if (!['machine/restart', 'machine/silent'].includes(n.cell.scene.id))
    throw new Error('paired machine lifecycle requires separate authorization');
  return lifecycle(n);
}

export async function runMachine(slot: Slot): Promise<Trial[]> {
  if (!/^machine\/(pair|re-enroll|repair|restart|silent)$/.test(slot.cell.scene.id))
    throw new Error('not a machine lifecycle row');
  // runNative uses a separate matched pair for every launch, repair and
  // enrollment origin. No subject ping, and no network on local controls.
  let pair: Awaited<ReturnType<typeof preparePair>> | undefined;
  return runNative(slot, {
    prepare(scratch, cell, barrier) {
      const config = prepare(scratch, cell, barrier);
      if (cell.scene.id === 'machine/repair' && cell.path !== 'local')
        config.nodeArgs.push('--require', folderProbe(scratch, join(scratch, 'host'), slot.ordinal, barrier));
      return config;
    },
    async warm(n) {
      await warm(n);
      // Mint/revoke the old binding and relaunch before calibrating;
      // these are preconditions, not enrollment latency or probe age.
      if (n.route && n.cell.scene.start === 'enroll')
        pair = await preparePair(n, n.cell.scene.id === 'machine/re-enroll');
    },
    silent: enrollSilent,
    run: n => lifecycle(n, pair),
  });
}
