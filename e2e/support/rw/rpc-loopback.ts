// Synthetic jobs on actual private endpoints and X2 producers. Only the
// initiating mawsd's authenticated peer socket goes through the shaper.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { currentBuildIdOf } from '../../../src/engine-host/supervisor-files';
import type { ProjectRecord } from '../../../src/shared/ipc/schema/session';
import { peerSlot } from '../../../test/support/rw/collection';
import { check, withCleanup } from '../../../test/support/rw/paired';
import { peerMembership } from '../../../test/support/rw/peer-membership';
import { peerRpcActor, rpcObserver } from '../../../test/support/rw/peer-rpc-actor';
import { rpcTrial } from '../../../test/support/rw/peer-rpc-client';
import { startPeerRpcMeter } from '../../../test/support/rw/peer-rpc-meter';
import { NativeRoute } from '../../../test/support/rw/route';
import { exportCatalog } from '../../../test/support/rw/run';
import { control, endpointOf, fixture, type Binding } from '../../../test/support/rw/x2';
import { REPO_ROOT } from '../launch';
import { startLocalOrg } from '../local-org';
import { startProfileDaemon, type ProfileDaemonOptions } from '../profile-daemon';
import { QUIET_READ_EVERY_MS } from '../quiet';
import { isolated, scratchHome } from './source';

type Action = 'retire' | 'stop' | 'busy-query' | 'busy-stop' | 'spawn';
export type Phase = 'pins' | 'hub' | 'control-hub' | 'target' | 'source' | 'shaper' | 'target-x2' | 'source-x2' |
  'declare' | 'projection' | 'verify' | 'prepare-source' | 'prepare-target' | 'idle' | 'arm' | 'rpc-calibrate' |
  'rpc-quiet' | 'rpc-busy' | 'rpc-held' | 'rpc-invoke' | 'rpc-audit' | 'rpc-confirm' | 'proof' | 'cleanup' | 'child-error' | 'pass';
type Step = (phase: Phase) => void;
type Add = (cleanup: () => Promise<unknown>) => void;
type Slot = ReturnType<typeof peerSlot>;

async function until(ready: () => Promise<boolean>) {
  const deadline = performance.now() + 45_000;
  while (!await ready()) {
    check(performance.now() < deadline);
    await delay(100);
  }
}

async function pair(root: string, buildRoot: string, slot: Slot, calibration: boolean, add: Add, step: Step) {
  const { cell, collection, ordinal } = slot;
  const barrier = collection + ':' + cell.key + '#' + ordinal;
  step(calibration ? 'control-hub' : 'hub');
  mkdirSync(root, { mode: 0o700 });
  const hub = await startLocalOrg(root);
  add(() => hub.stop());
  const url = new URL(hub.url);
  check(url.hostname === '127.0.0.1' && url.protocol === 'http:' && url.port);
  const bundle = join(buildRoot, 'out/main');
  const build = currentBuildIdOf(join(bundle, 'mawsd.js'));

  async function enroll(role: 'source' | 'target', options?: Pick<ProfileDaemonOptions, 'nodeArgs' | 'ipc'>) {
    step(role);
    const machine = (calibration ? 'control-' : 'rpc-') + role;
    const userData = join(root, role);
    mkdirSync(userData, { mode: 0o700 });
    // A wakeable synthetic job requires an eligible host. Seed only this new, private target before it starts.
    if (role === 'target' && ['peer/stop', 'peer/busy-stop'].includes(cell.scene.id)) {
      const state = join(userData, 'mawsd', 'endpoint');
      mkdirSync(state, { recursive: true, mode: 0o700 });
      writeFileSync(join(state, 'policy.json'), JSON.stringify({ read_only: false, ceiling: 'auto' }), { flag: 'wx', mode: 0o600 });
    }
    const daemon = await startProfileDaemon({
      userData, buildRoot, ...options,
      env: { ...scratchHome(root, role + '-home'), MAWS_MACHINE_NAME: machine, ...(options && { MAWS_E2E_PEER_METER: '1' }) },
    });
    add(() => daemon.stop());
    const { ref } = await daemon.request<{ref: string}>('machine.identity');
    const ran = await hub.enroll(machine, code => daemon.cli(['enroll', '--name', machine, '--wait', '60', '--json'], code + '\n'));
    const result = JSON.parse(ran.stdout);
    check(result.enrollment === 'org-listed' && result.name === machine && result.ref === ref);
    return { daemon, machine, ref };
  }

  const target = await enroll('target');
  step('shaper');
  const route = new NativeRoute(cell.path);
  const socket = join(root, 'peer.sock');
  const pipe = await route.pairedPipe(socket, url.hostname, Number(url.port));
  add(pipe.close);
  const preload = join(root, 'peer.cjs');
  const installer = join(REPO_ROOT, 'test/support/rw/peer-rpc-actor-preload.cjs');
  const config = { bundle, hub: hub.url, ref: target.ref, socket };
  writeFileSync(preload, 'require(' + JSON.stringify(installer) + ').install(' + JSON.stringify(config) + ')\n',
    { mode: 0o600, flag: 'wx' });
  let observer: ReturnType<typeof rpcObserver> | undefined;
  const source = await enroll('source', { nodeArgs: ['--require', preload], ipc: child => { observer = rpcObserver(child); } });
  check(observer && source.ref !== target.ref && source.daemon.sminosHome !== target.daemon.sminosHome);
  const meter = startPeerRpcMeter(route, barrier, observer);
  const { org, chain } = await hub.chain();
  const version = chain.at(-1)!.state.version;

  async function attach({ daemon, machine, ref }: typeof target, peerTarget?: Binding['peerTarget']) {
    step(peerTarget ? 'source-x2' : 'target-x2');
    const { userData, sminosHome, claudeConfigDir } = daemon;
    const rl10Path = join(userData, 'mawsd', 'endpoint', 'rl10.json');
    const endpoint = endpointOf(daemon.pid, build, daemon.welcome);
    let generation: number | undefined;
    async function verify() {
      const status = await daemon.request<{
        pid: number; machine: string; profile: string; kind: string; build: {buildId: string};
        endpoint: {detail: null | {
          enrollment: string; name: string; org: string; stateVersion: number; refusing?: string;
          hub: {connected: boolean; generation?: number}; rl10: {connected: boolean};
        }};
      }>('daemon.status');
      check(status.pid === endpoint.pid && status.build.buildId === endpoint.build && status.kind === 'private' &&
        status.machine === ref && status.profile === userData);
      const detail = status.endpoint.detail;
      if (detail?.enrollment !== 'org-listed' || detail.org !== org || detail.name !== machine || detail.refusing ||
          detail.stateVersion !== version || !detail.hub.connected || !existsSync(rl10Path)) return false;
      check(detail.hub.generation !== undefined);
      if (generation !== undefined) return generation === detail.hub.generation && detail.rl10.connected;
      generation = detail.hub.generation;
      return true;
    }
    await until(verify);
    const binding: Binding = { userData, sminosHome, claudeConfigDir, rl10Path, member: hub.admin.member, machine, endpoint, peerTarget };
    const x = control(spawn('python3', ['-B', join(process.env.RW_SMINOS_ROOT!, 'sminos/tests/rw2/producer.py')], {
      cwd: userData, env: { PATH: process.env.PATH, HOME: sminosHome, TMPDIR: userData, PYTHONNOUSERSITE: '1' },
    }));
    add(x.close);
    const { cwd, project } = z.object({
      version: z.literal(fixture), generation: z.literal(1), project: z.uuid(),
      cwd: z.string().regex(/^\/(private\/)?tmp\/rw2-[a-z0-9_-]+\/work$/),
    }).parse(await x.ask('start', { ...binding, version: fixture, catalog: exportCatalog() }));
    check(realpathSync(cwd) === cwd && await verify());

    // Exercise the actor's arm/finish ordering, without manufacturing quiet
    // samples, a load verdict or a persistable measurement window.
    const role = peerTarget ? 'initiator' : 'target';
    const dispatch = peerRpcActor({
      cell, ordinal, barrier, source: source.ref, target: target.ref, cwd, project, calibration, verify, ask: x.ask,
      initiator: peerTarget && { destination: peerTarget, meter },
      member: peerMembership({ machine, ref, daemon }, peerTarget ? target : source, org, hub.admin.member),
      readLoad: () => 0, // Functional-only gate, never a load observation.
      load: { read(input) {
        const { phase } = z.strictObject({ phase: z.enum(['arm', 'finish']) }).parse(input);
        return { phase, id: collection, role, pid: endpoint.pid, barrier };
      } },
    });
    async function ask(op: string, input: Record<string, unknown> = {}) {
      if (op === 'verify') {
        check(await verify());
        return { barrier };
      }
      if (op === 'rpc-prepare') step(peerTarget ? 'prepare-source' : 'prepare-target');
      else if (op === 'rpc-quiet' || op === 'rpc-calibrate' || op === 'rpc-busy' || op === 'rpc-held' ||
        op === 'rpc-invoke' || op === 'rpc-audit' || op === 'rpc-confirm') step(op);
      else throw new Error('unexpected RPC phase');
      return dispatch(op, input);
    }
    return { cwd, project, ask, load: (phase: 'arm' | 'finish') => dispatch('load', { phase }) };
  }

  const receiver = await attach(target);
  step('declare');
  const { cwd, project } = receiver;
  const row = await target.daemon.request<ProjectRecord>('session.projects.add', { directory: cwd });
  check(row.directory === cwd && row.org?.smnsId === project && !row.hidden && !row.state && row.hub !== false);
  const sender = await attach(source, { machine: target.machine, ref: target.ref, cwd, project, org });
  check(sender.cwd !== cwd && sender.project !== project);
  step('projection');
  const file = join(source.daemon.sminosHome, 'daemon', 'org.json');
  await until(async () => {
    if (!existsSync(file)) return false;
    const directory = JSON.parse(readFileSync(file, 'utf8'));
    const peer = directory.machines.find((entry: {ref: string}) => entry.ref === target.ref);
    return directory.hub_connected && peer?.name === target.machine && peer.online && peer.endpoint_peer_rpc &&
      peer.sminos_peer_rpc && peer.owner_eligible && peer.allow_peer_rpc && !peer.read_only &&
      peer.checkouts.some((entry: {id: string; path: string}) => entry.id === project && entry.path === cwd);
  });
  check(route.revision === 0);
  return { source: sender.ask, target: receiver.ask, route, loads: [sender.load, receiver.load],
    url: hub.url, refs: [source.ref, target.ref] };
}

export async function exerciseRpc(action: Action, step: Step) {
  const platform = process.platform === 'darwin' ? 'macos' : 'linux';
  const slot = peerSlot(randomBytes(16).toString('hex'), 'peer/' + action + ':' + platform + '/relay/quick', 0);
  await isolated((root, { buildRoot }) => withCleanup(async add => {
    const subject = await pair(join(root, 'p'), buildRoot, slot, false, add, step);
    // A second hub, two more profiles and a separate shaped socket. The
    // subject's first peer call must still be the action under test.
    const calibration = action === 'spawn' ? await pair(join(root, 'c'), buildRoot, slot, true, add, step) : undefined;
    if (calibration) check(calibration.url !== subject.url && new Set([...subject.refs, ...calibration.refs]).size === 4);
    const loads = [...subject.loads, ...(calibration?.loads ?? [])];
    let finish: Promise<boolean> | undefined;
    step('verify');
    add(async () => { if (finish) check(await finish); });
    let busyStart: number | undefined;
    const trial = await rpcTrial(slot, {
      pair: { async source(op, input) {
        if (op === 'rpc-busy') busyStart = performance.now();
        const reply = await subject.source(op, input);
        if (op === 'rpc-invoke') {
          console.log('RW_RPC ' + action + ' sender ms ' + reply.end);
          // The independent audit verifies a two-second launch hold, begun *after* rpc-busy. Even including
          // the blocker's own setup here, the foreground result must already be back before that gate opens.
          if (busyStart !== undefined) check(performance.now() - busyStart < 2000);
        }
        return reply;
      }, async target(op, input) {
        if (op === 'rpc-audit') check(await finish);
        return subject.target(op, input);
      } },
      control: calibration,
      clientQuiet: () => true,
      async admit() {
        // Exercise the real gap before the warm setup dial. Neither pair
        // may already have an authenticated peer channel at admission.
        check(subject.route.revision === 0 && (!calibration || calibration.route.revision === 0));
        step('idle');
        await delay(QUIET_READ_EVERY_MS);
        step('arm');
        await Promise.all(loads.map(send => send('arm')));
      },
      endLoad() {
        finish = Promise.allSettled(loads.map(send => send('finish'))).then(results => results.every(r => r.status === 'fulfilled'));
      },
      now: () => performance.now(),
    });
    step('proof');
    const { sender, executor, probe } = trial;
    check(trial.outcome === 'ok' && !trial.violations.length && sender.hops.route === 'real' &&
      executor.hops.endpoint === 'real' && executor.hops.uplink === 'real' && executor.hops.daemon === 'real' &&
      sender.result === slot.cell.scene.effect && executor.result === sender.result && executor.wireBytes > 0 &&
      executor.reads === (action === 'busy-query' ? 1 : 0) && probe.rtt.length === 5 &&
      subject.route.revision === (action.startsWith('busy-') ? 2 : 1) && (!calibration || calibration.route.revision === 1));
    step('cleanup');
  }));
}
