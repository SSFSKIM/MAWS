// Opt-in X2 functional check. Both machine endpoints and both sminos uplinks
// are real. The hub is local, Access and the two sessions are synthetic.
// No native window, measured carrier or X1 observation.
import { test } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { currentBuildIdOf } from '../src/engine-host/supervisor-files';
import type { ProjectRecord } from '../src/shared/ipc/schema/session';
import { check, withCleanup } from '../test/support/rw/paired';
import { endpointOf, type Producer, type Terminal } from '../test/support/rw/x2';
import { startLocalOrg } from './support/local-org';
import { startProfileDaemon, type ProfileDaemon } from './support/profile-daemon';
import { isolated, scratchHome } from './support/rw/source';

type Actor = { machine: string; ref: string; daemon: ProfileDaemon };

async function until(ready: () => boolean | Promise<boolean>) {
  const deadline = performance.now() + 45_000;
  while (!await ready()) {
    check(performance.now() < deadline);
    await delay(100);
  }
}

function json(path: string) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
}

function projected(reader: Actor, target: Actor, checkout: Producer) {
  const org = json(join(reader.daemon.sminosHome, 'daemon', 'org.json'));
  const row = org?.machines.find((m: {ref: string}) => m.ref === target.ref);
  return org?.hub_connected && row?.name === target.machine && row.online && row.endpoint_peer_rpc &&
    row.sminos_peer_rpc && row.owner_eligible && row.allow_peer_rpc && !row.read_only &&
    row.checkouts.some((c: {id: string; path: string}) => c.id === checkout.project && c.path === checkout.cwd);
}

function listed(actor: Actor, session: Terminal, org: string, member: string) {
  const rows = json(join(actor.daemon.userData, 'mawsd', 'endpoint', 'listings.json'));
  const body = rows?.[session.engine]?.record.body;
  return body?.session === session.engine && body.machine === actor.ref && body.org === org &&
    body.fields.lane === 'A' && body.fields.project === session.project &&
    body.fields.owners.length === 1 && body.fields.owners[0] === member;
}

// Read the *other* machine's log. A listing, local append or even an upload
// cannot prove a follower imported the endpoint-verified membership.
function replicated(reader: Actor, writer: Actor, session: Terminal, seat: boolean) {
  check(/^[a-f0-9-]{36}$/.test(session.project) && /^[a-f0-9-]{36}$/.test(session.engine));
  const dir = join(reader.daemon.sminosHome, 'projects', session.project, 'log');
  if (!existsSync(dir)) return false;
  const base = writer.machine + '.' + session.engine;
  for (const file of readdirSync(dir)) {
    if (!file.startsWith(base) || !/^(~[0-9a-f]{16})?\.jsonl$/.test(file.slice(base.length))) continue;
    const lines = readFileSync(join(dir, file), 'utf8').split('\n');
    lines.pop(); // only complete records from an append-only writer
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.kind !== 'joined' || event.session !== session.engine) continue;
      const signer = event.verified?.signer;
      check(event.writer === file.slice(0, -6).replace('.', '/') && event.machine === writer.machine &&
        event.cwd === session.cwd && signer?.kind === 'machine' && signer.ref === writer.ref &&
        signer.name === writer.machine && signer.keyId && signer.keyId === event.sig?.kid);
      if (!seat || (event.alias === session.alias && event.session_kind === 'seat')) return true;
    }
  }
  return false;
}

function claims(target: Actor) {
  const ledger = json(join(target.daemon.sminosHome, 'daemon', 'rpcs.json')) ?? {};
  return Object.keys(ledger).filter(key => key.startsWith('peer:')).map(key => ({ key, entry: ledger[key] }));
}

test('X2: loopback peer spawn and replicated membership', async () => {
  test.setTimeout(600_000);
  let phase = 'pins';
  function step(name: string) {
    phase = name;
    console.log('RW_PEER ' + name);
  }

  // Unexpected local-hub exit otherwise prints the last raw service output.
  const report = console.error;
  let childError = false;
  console.error = () => { childError = true; };
  try {
    step('pins');
    await isolated(async (root, input) => withCleanup(async add => {
      step('hub');
      const hub = await startLocalOrg(root);
      add(() => hub.stop());
      check(new URL(hub.url).hostname === '127.0.0.1');
      const build = currentBuildIdOf(join(input.buildRoot, 'out/main/mawsd.js'));

      async function enroll(role: 'source' | 'target'): Promise<Actor> {
        step(role + '-daemon');
        const machine = 'peer-' + role;
        const userData = join(root, role);
        mkdirSync(userData, { mode: 0o700 });
        const daemon = await startProfileDaemon({
          userData, buildRoot: input.buildRoot,
          env: { ...scratchHome(root, role + '-home'), MAWS_MACHINE_NAME: machine },
        });
        add(() => daemon.stop());
        step(role + '-enroll');
        const { ref } = await daemon.request<{ref: string}>('machine.identity');
        const ran = await hub.enroll(machine, code => daemon.cli(['enroll', '--name', machine, '--wait', '60', '--json'], code + '\n'));
        const result = JSON.parse(ran.stdout);
        check(result.enrollment === 'org-listed' && result.name === machine && result.ref === ref);
        return { machine, ref, daemon };
      }

      const target = await enroll('target');
      const source = await enroll('source');
      check(target.ref !== source.ref && target.daemon.sminosHome !== source.daemon.sminosHome);
      const { org } = await hub.chain();
      const { member } = hub.admin;
      async function binding({ machine, daemon }: Actor) {
        const { userData, sminosHome, claudeConfigDir } = daemon;
        const rl10Path = join(userData, 'mawsd', 'endpoint', 'rl10.json');
        await until(async () => {
          const { endpoint } = await daemon.request<{endpoint: {detail: {
            name: string; org: string; hub: {connected: boolean};
          } | null}}>('daemon.status');
          return endpoint.detail?.name === machine && endpoint.detail.org === org &&
            endpoint.detail.hub.connected && existsSync(rl10Path);
        });
        return { machine, member, userData, sminosHome, claudeConfigDir, rl10Path,
          endpoint: endpointOf(daemon.pid, build, daemon.welcome) };
      }

      step('target-x2');
      const ordinal = 0;
      let spawned: {engine: string; alias: string} | undefined;
      const receiver: Producer = await input.attach(await binding(target), async ({ cwd, project }) => {
        check(!spawned && cwd === receiver.cwd && project === receiver.project);
        step('spawn');
        try {
          spawned = await sender.spawnOn({ caller: caller.engine, machine: target.machine, ref: target.ref, cwd, project });
        } catch {
          // A lost result and an unobserved dispatch are not the same fault.
          const [claim] = claims(target);
          step(!claim ? 'no-claim' : claim.entry.refused ? 'refused' :
            !claim.entry.outcome ? 'pending' : claim.entry.outcome.state === 'done' ? 'done-unconfirmed' : 'execution-failed');
          throw new Error('spawn failed');
        }
        step('attach-seat');
        return spawned;
      });
      add(receiver.close);
      const { cwd, project } = receiver;
      step('declare');
      check(/^\/(private\/)?tmp\/rw2-[a-z0-9_-]+\/work$/.test(cwd) && realpathSync(cwd) === cwd);
      // A known project alone doesn't advertise a checkout in the peer directory.
      const row = await target.daemon.request<ProjectRecord>('session.projects.add', { directory: cwd });
      check(row.directory === cwd && row.org?.smnsId === project && !row.hidden && !row.state && row.hub !== false);
      step('source-x2');
      const sender = await input.attach({ ...await binding(source),
        peerTarget: { machine: target.machine, ref: target.ref, org, cwd, project } });
      add(sender.close);
      check(sender.cwd !== cwd && sender.project !== project);
      step('projection');
      await until(() => projected(source, target, receiver));
      step('caller');
      const caller = await sender.terminal(ordinal, 'small');
      step('caller-listing');
      await until(() => listed(source, caller, org, member));
      step('caller-replica');
      await until(() => replicated(target, source, caller, false));

      const child = await receiver.peer(ordinal, 'open');
      step('claim');
      check(spawned && spawned.engine === child.engine && spawned.alias === child.alias && child.engine !== caller.engine);
      const held = claims(target);
      check(held.length === 1);
      const { key, entry } = held[0];
      const result = entry.outcome?.result;
      check(key === 'peer:' + source.ref + ':' + entry.opId && entry.peer === source.ref &&
        entry.rpc === 'peer.spawn' && !entry.refused && entry.outcome?.state === 'done' &&
        result.machine === target.machine && result.project.id === project && result.cwd === cwd &&
        result.session === child.engine && result.alias === child.alias);
      step('child-listing');
      await until(() => listed(target, child, org, member));
      step('child-replica');
      await until(() => replicated(source, target, child, true));
      step('unique-launch');
      check(readFileSync(join(dirname(cwd), 'jobs', 'launches'), 'utf8').trim() === '1');
      step('cleanup');
    }));
    if (childError) step('child-error');
    check(!childError);
    step('pass');
  } catch {
    const error = new Error('RW_PEER failed ' + phase);
    error.stack = error.message;
    throw error;
  } finally {
    console.error = report;
  }
});
