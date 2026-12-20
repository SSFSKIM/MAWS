// Fixed operator-installed process, one slot, one private SSH stdin/stdout.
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
import { reachMachine, type MachineLink } from '../../../src/mawsd/machine-client';
import { launchEnvironment } from '../../../e2e/support/scratch-env';
import { writeScratchShellHome } from '../shell-home';
import { stopHosts, hostDeps } from '../remote-bench-agent';
import { prepareApp, appHost } from './app-host';
import { depthHost, prepareDepth } from './depth-paired';
import { check, fixtureRequest, identity, matchPair, peerBinding, preflight, readManifest, tailAddress, withCleanup } from './paired';
import { pressureHost } from './route-transfer';
import { roster } from './scenarios';
import { control, fixture, type Binding } from './x2';

declare const __PAIRED_PIN__:string;
type Add = (step:()=>Promise<unknown>)=>void;
const hello = z.strictObject({pair:z.unknown(),key:z.string(),ordinal:z.int().nonnegative(),
  collection:z.string().regex(/^[a-f0-9]{32}$/),peer:z.unknown().optional()});

async function start(payload:unknown,add:Add) {
  const {pair,key,ordinal,collection,peer} = hello.parse(payload);
  const cell = roster.find(c => c.key === key);
  check(cell && cell.sender === 'mac' && ordinal < cell.count);
  const barrier = collection + ':' + key + '#' + ordinal;
  const m = readManifest(join(process.cwd(),'target.json'),'target');
  matchPair(m.pair,pair,cell.path);
  check(m.pair.harness === __PAIRED_PIN__ && !!m.asInitiator === !!peer);
  const actor = identity(m);
  function interfaces() {
    if (m.asInitiator) return;
    const addresses = Object.values(networkInterfaces()).flatMap(entries =>
      (entries ?? []).flatMap(n => !n.internal && tailAddress(n.address) ? [n.address] : []));
    check(isDeepStrictEqual([...new Set(addresses)].sort(),[m.pair.address,...(m.pair.alternates ?? [])].sort()));
  }
  interfaces();
  const {userData,org} = preflight(m,join(process.cwd(),'maws'));
  const peerTarget = peer ? peerBinding(m.pair,org,peer) : undefined;
  check(!peerTarget || cell.scene.id === 'peer/open');

  const scratch = join(m.roots.scratch,'run');
  mkdirSync(scratch,{mode:0o700});
  add(async () => rmSync(scratch,{recursive:true,force:true}));
  const sminosHome = realpathSync(mkdtempSync('/tmp/mws-'));
  add(async () => rmSync(sminosHome,{recursive:true,force:true}));
  const claudeConfigDir = join(userData,'claude-config');
  mkdirSync(claudeConfigDir,{mode:0o700});
  const paths = daemonPaths(userData,scratch);
  const binding:Binding = {userData,claudeConfigDir,sminosHome,member:m.pair.member,machine:actor.name,
    rl10Path:join(paths.endpoint,'rl10.json'),...(peerTarget && {peerTarget})};
  const app = prepareApp(scratch);
  const depth = prepareDepth(scratch,cell,barrier);
  const args = [...app.nodeArgs,...(depth.preload ? ['--require',depth.preload] : [])];
  const env = launchEnvironment({
    PATH:process.env.PATH, HOME:scratch, TMPDIR:m.roots.scratch, SHELL:'/bin/sh',
    GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
    ...writeScratchShellHome(join(scratch,'shell-home')).env,
  },userData,sminosHome);
  Object.assign(env, app.env, depth.env, {MAWS_MACHINE_NAME:actor.name},
    !m.asInitiator && {MAWS_ENDPOINT_DIRECT:'1',MAWS_ENDPOINT_PORT:String(m.pair.port)},
    cell.scene.id === 'B/old-peer' && {MAWS_E2E_ENDPOINT_WITHOUT:'rl2.send-now,rl2.session-acts'});
  const daemon = spawn(process.execPath,[...args,join(m.roots.product,'out/main/mawsd.js'),'run','--private','--dir',paths.dir],
    {cwd:scratch,env,stdio:'ignore'});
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
  const request = async (name:string,input?:unknown) => {
    const result = await machine.request(name,input,30_000);
    check(result.ok);
    return result.value;
  };
  let generation:number|undefined;
  async function verify() {
    interfaces();
    const status = z.object({pid:z.literal(daemon.pid!),machine:z.literal(actor.ref),profile:z.literal(userData),
      kind:z.literal('private'),build:z.object({commit:z.string().regex(/^[a-f0-9]{8,40}$/)}),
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
  const x = control(spawn('python3',['-B',join(m.roots.sminos,'sminos/tests/rw2/producer.py')],{
    cwd:userData,env:{PATH:process.env.PATH,HOME:sminosHome,TMPDIR:userData,PYTHONNOUSERSITE:'1'},
  }));
  add(x.close);
  const application = appHost(scratch,claudeConfigDir);
  const seats = new Set<string>(), projects = new Set<string>(), started = new Set<string>();
  add(async () => {
    const stopped = await Promise.allSettled([...started].map(appSessionId =>
      request('session.stop',{appSessionId,reason:'stop'})));
    check(stopped.every(result => result.status === 'fulfilled'));
  });
  let workspace:ReturnType<typeof depthHost>|undefined;
  let pressure:ReturnType<typeof pressureHost>|undefined;
  let cwd = '';
  return {
    binding,
    async dispatch(op:string,input:Record<string,unknown>) {
      if (op === 'start') {
        const {catalog,version,...supplied} = input;
        check(version === fixture && isDeepStrictEqual(binding,supplied) && !cwd);
        const result = await x.ask(op,{...binding,catalog,version});
        const {project} = result;
        cwd = peerBinding(m.pair,org,{cwd:result.cwd,project}).cwd;
        check(realpathSync(cwd) === cwd && result.generation === 1 && await verify());
        writeFileSync(join(claudeConfigDir,'.claude.json'),JSON.stringify({
          hasCompletedOnboarding:true,projects:{[cwd]:{hasTrustDialogAccepted:true}},
        }),{flag:'wx',mode:0o600});
        workspace = depthHost({scratch,cwd,ordinal,barrier,cell,claudeConfigDir});
        add(workspace.close);
        if (cell.scene.quiet) {
          pressure = pressureHost(cwd,ordinal);
          add(pressure.close);
        }
        return result;
      }
      check(workspace);
      if (op === 'bulk-start') { check(pressure); return {value:await pressure.prepare()}; }
      if (op === 'bulk-stop') { check(pressure); await pressure.close(); return {}; }
      if (op === 'bulk-verify') {
        const {session,name,length} = z.strictObject({session:z.string(),name:z.string(),length:z.int()}).parse(input);
        check(pressure && seats.has(session));
        return {value:await pressure.verify(session,name,length)};
      }
      if (op === 'verify') { check(await verify()); return {barrier}; }
      if (op === 'request') {
        const {name,params} = z.strictObject({name:z.string(),params:z.unknown().optional()}).parse(input);
        fixtureRequest(name,params,cwd,seats,projects);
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
        if (name === 'session.create') seats.add(z.object({appSessionId:z.string()}).parse(value).appSessionId);
        if (name === 'session.projects.add') projects.add(z.object({id:z.string()}).parse(value).id);
        return {value};
      }
      if (op === 'application') {
        const {method,args} = z.strictObject({
          method:z.enum(['stamp','start','trace','arm','reads','emit']),args:z.array(z.unknown()),
        }).parse(input);
        if (method === 'start' || method === 'arm') check(typeof args[0] === 'string' && seats.has(args[0]));
        return {value:await Reflect.apply(application[method],application,args)};
      }
      if (op === 'depth') return {value:await workspace.depth(input as Parameters<typeof workspace.depth>[0])};
      check(op === 'x2');
      const {name,params} = z.strictObject({
        name:z.enum(['terminal','peer','child','overflow','stopProbe','stopStatus','releaseProbe','request','update','stream','endStream','armStream','emit',
          'finishStream','member','arm','status','release','finish','spawnOn']),
        params:z.record(z.string(),z.unknown()),
      }).parse(input);
      if (name === 'spawnOn') check(peerTarget && params.machine === peerTarget.machine && params.ref === peerTarget.ref
        && params.cwd === peerTarget.cwd && params.project === peerTarget.project);
      if (name === 'peer') check(!m.asInitiator && cell.scene.id === 'peer/open' &&
        typeof params.engine === 'string' && typeof params.alias === 'string');
      if (name === 'member') check(params.cwd === cwd && typeof params.app === 'string' && seats.has(params.app));
      const result = await x.ask(name,params);
      if (name === 'terminal' || name === 'peer') seats.add(z.string().parse(result.engine));
      return result;
    },
  };
}

const envelope = z.strictObject({id:z.int().positive(),op:z.string(),input:z.record(z.string(),z.unknown()).optional()});

export async function serve() {
  const lines = createInterface({input:process.stdin,crlfDelay:Infinity});
  const stop = () => {lines.close();process.stdin.destroy();};
  const timer = setTimeout(stop, 15*60_000);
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
        if (!actor) {
          check(frame.op === 'boot');
          actor = await start(frame.input,add);
          reply({binding:actor.binding});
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
