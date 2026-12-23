// Fixed operator-installed process, one slot or one restage, one private SSH stdin/stdout.
// There is no listening control service, shell verb or general file operation.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { daemonPaths } from '@shared/daemon/files';
import { currentBuildIdOf } from '../../../src/engine-host/supervisor-files';
import { reachMachine, type MachineLink } from '../../../src/mawsd/machine-client';
import { launchEnvironment } from '../../../e2e/support/scratch-env';
import { writeScratchShellHome } from '../shell-home';
import { stopHosts, hostDeps } from '../remote-bench-agent';
import { prepareApp, appHost } from './app-host';
import { depthHost, prepareDepth } from './depth-paired';
import {
  acceptSeat, check, checkPeer, endpointEnv, fixtureRequest, hardware, identity, issueSeat,
  matchPair, ownedDepth, pairedEndpoint, peerBinding, preflight, producerPython, readManifest, readPrivate, tailAddress, withCleanup,
} from './paired';
import { actorSampler, system } from './actor-load';
import { peerMembership } from './peer-membership';
import { checkOpenSpawn, isPeerRpcSlot, needsHalt, peerRpcActor, requireHaltPolicy, rpcObserver } from './peer-rpc-actor';
import { startPeerRpcMeter } from './peer-rpc-meter';
import { NativeRoute } from './route';
import { pressureHost } from './route-transfer';
import { roster } from './scenarios';
import { restageTarget } from './staging';
import { control, fixture, type Binding } from './x2';

declare const __PAIRED_PIN__:string;
type Add = (step:()=>Promise<unknown>)=>void;
const hello = z.strictObject({pair:z.unknown(),key:z.string(),ordinal:z.int().nonnegative(),
  collection:z.string().regex(/^[a-f0-9]{32}$/),peer:z.unknown().optional()});

async function start(payload:unknown,add:Add,python:string) {
  const {pair,key,ordinal,collection,peer} = hello.parse(payload);
  const cell = roster.find(c => c.key === key);
  check(cell && ordinal < cell.count);
  const barrier = collection + ':' + key + '#' + ordinal;
  const m = readManifest(join(process.cwd(),'target.json'),'target');
  matchPair(m.pair,pair,cell.path);
  const rpc = isPeerRpcSlot(cell,m.pair.calibration);
  check(rpc ? m.pair.initiator : cell.sender === 'mac' && !m.pair.calibration);
  check(m.pair.harness === __PAIRED_PIN__ && !!m.asInitiator === (peer !== undefined));
  check(peer === undefined || (peer && (rpc || cell.scene.id === 'peer/open')));
  const actor = identity(m);
  function interfaces() {
    if (m.asInitiator) return;
    const addresses = Object.values(networkInterfaces()).flatMap(entries =>
      (entries ?? []).flatMap(n => !n.internal && tailAddress(n.address) ? [n.address] : []));
    check(isDeepStrictEqual([...new Set(addresses)].sort(),[m.pair.address,...(m.pair.alternates ?? [])].sort()));
  }
  interfaces();
  const {userData,org,host} = preflight(m,join(process.cwd(),'maws'));
  if (rpc && !m.asInitiator && needsHalt(cell))
    requireHaltPolicy(readPrivate(join(userData,'mawsd','endpoint','policy.json')));
  const peerTarget = peer ? acceptSeat(m.roots.scratch,m.pair,org,barrier,peer) : undefined;
  let peerSpawned = false;

  const scratch = join(m.roots.scratch,'run');
  mkdirSync(scratch,{mode:0o700});
  add(async () => rmSync(scratch,{recursive:true,force:true}));
  writeFileSync(join(scratch,'pid'),String(process.pid),{mode:0o600}); // staging.ts: this slot has not ended
  const sminosHome = realpathSync(mkdtempSync('/tmp/mws-'));
  add(async () => rmSync(sminosHome,{recursive:true,force:true}));
  const claudeConfigDir = join(userData,'claude-config');
  mkdirSync(claudeConfigDir,{mode:0o700});
  const paths = daemonPaths(userData,scratch);
  const app = prepareApp(scratch,cell);
  const depth = prepareDepth(scratch,cell,barrier);
  const args = [...app.nodeArgs,...(depth.preload ? ['--require',depth.preload] : [])];
  const env = launchEnvironment({
    PATH:process.env.PATH, HOME:scratch, TMPDIR:m.roots.scratch, SHELL:'/bin/sh',
    GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
    ...writeScratchShellHome(join(scratch,'shell-home')).env,
  },userData,sminosHome);
  Object.assign(env, app.env, depth.env, {MAWS_MACHINE_NAME:actor.name},
    !m.asInitiator && {MAWS_ENDPOINT_DIRECT:'1',MAWS_ENDPOINT_PORT:String(m.pair.port)},
    endpointEnv(cell.scene.id));
  const bundle = join(m.roots.product,'out/main');
  const route = rpc && peerTarget ? new NativeRoute(cell.path) : undefined;
  if (route) {
    const socket = join(scratch,'peer-meter.sock');
    const pipe = await route.pairedPipe(socket,host,443);
    add(pipe.close);
    const preload = join(scratch,'peer-meter.cjs');
    const modulePath = join(__dirname,'peer-rpc-actor-preload.cjs');
    const config = {bundle,hub:'https://'+host,ref:m.pair.ref,socket};
    writeFileSync(preload,`require(${JSON.stringify(modulePath)}).install(${JSON.stringify(config)})\n`,
      {flag:'wx',mode:0o600});
    args.push('--require',preload);
    env.MAWS_E2E_PEER_METER = '1';
  }
  const entry = join(bundle,'mawsd.js');
  const build = currentBuildIdOf(entry);
  const daemon = spawn(process.execPath,[...args,entry,'run','--private','--dir',paths.dir],
    {cwd:scratch,env,stdio:route ? ['ignore','ignore','ignore','ipc'] : 'ignore'});
  const stopped = new Promise<void>(resolve => {
    daemon.once('error',() => resolve());
    daemon.once('close',() => resolve());
  });
  let owned = false;
  add(async () => {
    if (daemon.exitCode === null) daemon.kill('SIGTERM');
    const timer = setTimeout(() => daemon.kill('SIGKILL'),9000);
    try { await stopped; } finally { clearTimeout(timer); }
    if (owned) {
      const left = await stopHosts({name:actor.name,profile:userData,bench:scratch,head:m.roots.product,engineVersion:'replay'},hostDeps());
      check(!left.length);
    }
  });
  let link:MachineLink | undefined;
  const until = performance.now()+45_000;
  while (performance.now()<until && daemon.exitCode === null) {
    const result = await reachMachine(paths,{build:'rw-paired'});
    if (result.ok) { link = result.link; break; }
    await wait(100);
  }
  check(link);
  const machine = link;
  add(async () => machine.close());
  check(machine.welcome.pid === daemon.pid);
  owned = true;
  const endpoint = pairedEndpoint(daemon.pid,machine.welcome,build);
  const binding:Binding = {userData,claudeConfigDir,sminosHome,member:m.pair.member,machine:actor.name,endpoint,
    rl10Path:join(paths.endpoint,'rl10.json'),...(peerTarget && {peerTarget})};
  const request = async (name:string,input?:unknown) => {
    const result = await machine.request(name,input,30_000);
    check(result.ok);
    return result.value;
  };
  let generation:number|undefined;
  async function verify() {
    interfaces();
    const status = z.object({pid:z.literal(daemon.pid!),machine:z.literal(actor.ref),profile:z.literal(userData),
      kind:z.literal('private'),build:z.object({buildId:z.literal(endpoint.build),commit:z.string().regex(/^[a-f0-9]{8,40}$/)}),
      endpoint:z.object({detail:z.object({
        enrollment:z.literal('org-listed'),name:z.literal(actor.name),org:z.literal(org),headHash:z.literal(m.pair.head),
        hub:z.object({connected:z.boolean(),generation:z.int().optional()}),
        listener:z.object({bound:z.boolean()}),rl10:z.object({connected:z.boolean()}),refusing:z.never().optional(),
      }).nullable()}),
    }).parse(await request('daemon.status'));
    check(m.pair.product.startsWith(status.build.commit));
    const detail = status.endpoint.detail;
    if (generation !== undefined) check(detail?.hub.generation === generation && detail.rl10.connected);
    if (!detail?.hub.connected || (!m.asInitiator && !detail.listener.bound)) return false;
    check(detail.hub.generation !== undefined);
    generation = detail.hub.generation;
    return true;
  }
  while (!await verify()) {
    check(performance.now() < until);
    await wait(200);
  }
  await request('session.list',{});
  const x = control(spawn(python,['-B',join(m.roots.sminos,'sminos/tests/rw2/producer.py')],{
    cwd:userData,env:{PATH:process.env.PATH,HOME:sminosHome,TMPDIR:userData,PYTHONNOUSERSITE:'1'},
  }));
  add(x.close);
  const reader = system();
  const load = actorSampler({barrier,role:m.asInitiator ? 'initiator':'target',pid:endpoint.pid},reader);
  add(async () => load.close());
  const application = appHost(scratch,claudeConfigDir);
  const apps = new Set<string>(), seats = new Set<string>(), projects = new Set<string>(), started = new Set<string>();
  add(async () => {
    const stopped = await Promise.allSettled([...started].map(appSessionId =>
      request('session.stop',{appSessionId,reason:'stop'})));
    check(stopped.every(result => result.status === 'fulfilled'));
  });
  let workspace:ReturnType<typeof depthHost>|undefined;
  let pressure:ReturnType<typeof pressureHost>|undefined;
  let cwd = '', project = '';
  let dispatchPeer:ReturnType<typeof peerRpcActor>|undefined;
  let declaredSeat = false;
  return {
    rpc,binding,hardware:hardware(m.out),
    async dispatch(op:string,input:Record<string,unknown>) {
      if (op === 'start') {
        const {catalog,version,...supplied} = input;
        check(version === fixture && isDeepStrictEqual(binding,supplied) && !cwd);
        const result = await x.ask(op,{...binding,catalog,version});
        project = z.string().parse(result.project);
        cwd = peerBinding(m.pair,org,{cwd:result.cwd,project}).cwd;
        check(realpathSync(cwd) === cwd && result.generation === 1 && await verify());
        writeFileSync(join(claudeConfigDir,'.claude.json'),JSON.stringify({
          hasCompletedOnboarding:true,projects:{[cwd]:{hasTrustDialogAccepted:true}},
        }),{flag:'wx',mode:0o600});
        if (rpc) {
          const {initiator,ref,calibration} = m.pair;
          check(initiator);
          const other = m.asInitiator ? m.pair : initiator;
          const member = peerMembership({machine:actor.name,ref:actor.ref,daemon:{userData,sminosHome}},
            {machine:other.name,ref:other.ref},org,m.pair.member);
          dispatchPeer = peerRpcActor({cell,ordinal,barrier,cwd,project,source:initiator.ref,target:ref,
            calibration,verify,load,ask:x.ask,member,readLoad:reader.load,
            ...(route && peerTarget && {initiator:{
              destination:peerTarget,meter:startPeerRpcMeter(route,barrier,rpcObserver(daemon)),
            }}),
          });
        }
        workspace = depthHost({scratch,cwd,ordinal,barrier,cell,claudeConfigDir});
        add(workspace.close);
        if (cell.scene.quiet) {
          pressure = pressureHost(cwd,ordinal);
          add(pressure.close);
        }
        return result;
      }
      check(workspace);
      if (op === 'verify') { check(await verify()); return {barrier}; }
      if (op === 'peer-seat') {
        check(!m.asInitiator && !declaredSeat && (rpc || cell.scene.id === 'peer/open') && await verify());
        z.strictObject({}).parse(input);
        const declared = await request('session.projects.add',{directory:cwd});
        const seat = issueSeat(m.roots.scratch,m.pair,org,barrier,{cwd,project},declared);
        declaredSeat = true;
        return {seat};
      }
      if (dispatchPeer) {
        check(peerTarget || declaredSeat);
        return dispatchPeer(op,input);
      }
      if (op === 'load') {
        if (input.phase === 'arm') check(await verify());
        const reading = load.read(input);
        // The Mac verifies its target once the attempt is kept: a hub link lost here is that attempt's failure, not a void.
        if (input.phase === 'finish' && m.asInitiator) check(await verify());
        return {reading};
      }
      if (op === 'bulk-start') { check(pressure); return {value:await pressure.prepare()}; }
      if (op === 'bulk-stop') { check(pressure); await pressure.close(); return {}; }
      if (op === 'bulk-verify') {
        const {session,name,length,index} = z.strictObject({session:z.string(),name:z.string(),length:z.int(),index:z.int().nonnegative()}).parse(input);
        check(pressure && apps.has(session));
        return {value:await pressure.verify(session,name,length,index)};
      }
      if (op === 'request') {
        const {name,params} = z.strictObject({name:z.string(),params:z.unknown().optional()}).parse(input);
        fixtureRequest(name,params,cwd,name.startsWith('session.drafts.') ? seats : apps,projects);
        if (name === 'session.start') started.add(z.object({appSessionId:z.string()}).parse(params).appSessionId);
        const value = await request(name,params);
        if (name === 'session.stop') started.delete(z.object({appSessionId:z.string()}).parse(params).appSessionId);
        if (name === 'machine.identity') return {value:z.object({ref:z.literal(actor.ref),name:z.literal(actor.name)}).parse(value)};
        if (name === 'daemon.status') {
          return {value:z.object({pid:z.literal(daemon.pid!),machine:z.literal(actor.ref),
            endpoint:z.object({present:z.literal(true),detail:z.object({
              name:z.literal(actor.name),enrollment:z.literal('org-listed'),stateVersion:z.int(),
              hub:z.object({connected:z.boolean()}),listener:z.object({bound:z.boolean()}),
              channels:z.object({direct:z.int(),relayed:z.int()}),refusing:z.never().optional(),
            })}),
          }).parse(value)};
        }
        if (name === 'session.create') {
          const {appSessionId} = z.object({appSessionId:z.string()}).parse(value);
          seats.add(appSessionId);
          apps.add(appSessionId);
        }
        if (name === 'session.projects.add') projects.add(z.object({id:z.string()}).parse(value).id);
        return {value};
      }
      if (op === 'application') {
        const {method,args} = z.strictObject({
          method:z.enum(['stamp','start','trace','arm','reads','emit']),args:z.array(z.unknown()),
        }).parse(input);
        if (method === 'start' || method === 'arm') check(typeof args[0] === 'string' && apps.has(args[0]));
        return {value:await Reflect.apply(application[method],application,args)};
      }
      if (op === 'depth') {
        ownedDepth(input,cell.scene.owner === 'A' ? seats : apps,apps);
        return {value:await workspace.depth(input as Parameters<typeof workspace.depth>[0])};
      }
      check(op === 'x2');
      const {name,params} = z.strictObject({
        name:z.enum(['terminal','peer','child','overflow','stopProbe','stopStatus','releaseProbe','request','update','stream','endStream','armStream','emit',
          'finishStream','member','arm','status','release','finish','spawnOn']),
        params:z.record(z.string(),z.unknown()),
      }).parse(input);
      if (name === 'spawnOn') {
        check(peerTarget && !peerSpawned);
        checkOpenSpawn(params,peerTarget,seats);
        check(await verify());
        peerSpawned = true;
      }
      if (name === 'peer') {
        check(!m.asInitiator && !peerSpawned);
        checkPeer(cell.scene.id,ordinal,params);
        peerSpawned = true;
      }
      if (name === 'member') check(params.cwd === cwd && typeof params.app === 'string' && apps.has(params.app));
      const result = await x.ask(name,params);
      if (name === 'terminal' || name === 'peer') seats.add(z.string().parse(result.engine));
      return result;
    },
  };
}

const envelope = z.strictObject({id:z.int().positive(),op:z.string(),input:z.record(z.string(),z.unknown()).optional()});

export async function serve() {
  // Settled before the first frame, so a refusal opens no profile and launches no daemon.
  let python:string;
  try { python = producerPython(); }
  catch (error) {
    process.stderr.write((error as Error).message+'\n');
    process.exitCode = 1;
    return;
  }
  const lines = createInterface({input:process.stdin,crlfDelay:Infinity});
  const stop = () => {lines.close();process.stdin.destroy();};
  const began = performance.now();
  let timer = setTimeout(stop, 15*60_000);
  process.once('SIGHUP',stop);
  process.once('SIGTERM',stop);
  process.stdout.on('error',stop);
  let id = 0;
  const reply = (result:object) => process.stdout.write(JSON.stringify({...result,id,ok:true})+'\n');
  try {
    const closed = await withCleanup(async add => {
      let actor:Awaited<ReturnType<typeof start>> | undefined;
      for await (const line of lines) {
        const frame = envelope.parse(JSON.parse(line));
        check(frame.id === ++id);
        if (frame.op === 'close') return true;
        if (frame.op === 'restage') {
          check(frame.id === 1);
          const file = join(process.cwd(),'target.json');
          check(readManifest(file,'target').pair.harness === __PAIRED_PIN__);
          reply(restageTarget(file,join(process.cwd(),'maws'),frame.input));
        } else if (!actor) {
          check(frame.op === 'boot' && frame.id === 1);
          actor = await start(frame.input,add,python);
          if (actor.rpc) {
            // Leave room for admission, the trigger and X2's durable audit.
            clearTimeout(timer);
            timer = setTimeout(stop, 25*60_000 - (performance.now()-began));
          }
          reply({binding:actor.binding,hardware:actor.hardware});
        } else {
          reply(await actor.dispatch(frame.op,frame.input ?? {}));
        }
      }
      return false;
    });
    if (closed) reply({});
  } catch {
    // No private paths, arguments, device metadata or product errors on this channel.
    process.exitCode = 1;
  } finally {
    stop();
    clearTimeout(timer);
  }
}
