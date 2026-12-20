// Operator-only paired runner. SSH owns the private fixture lifetime, not a
// single measured byte. No enrollment, sign-in, deploy or authorization shim.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { expect } from '@playwright/test';
import { z } from 'zod';
import type { AppHost } from '../../../test/support/rw/app-host';
import type { DepthReply } from '../../../test/support/rw/depth-paired';
import { Observation, type Executor, type Trial } from '../../../test/support/rw/observation';
import {
  approvedSsh, check, matchPair, peerBinding, preflight, readManifest,
  serialControl, verifyAttempt, withCleanup, type Client,
} from '../../../test/support/rw/paired';
import { NativeRoute } from '../../../test/support/rw/route';
import type { Pressure } from '../../../test/support/rw/route-transfer';
import { streamMarkers } from '../../../test/support/rw/scenarios';
import { attachControl, control, type Binding } from '../../../test/support/rw/x2';
import { launchMaws, REPO_ROOT, type MawsLaunch } from '../launch';
import type { Native } from './native';
import type { Driver, Slot } from './rig';
import { beginPressure, calibrate } from './route';

type Add = (close:()=>Promise<unknown>)=>void;
type Start = {project:string;cwd:string};

async function remote(m:Client,slot:Slot,add:Add,config:string,org:string,peer?:Start) {
  const {cell,ordinal,collection} = slot;
  const alias = peer ? m.initiatorAlias : m.alias;
  const actor = peer ? m.pair.initiator : m.pair;
  check(alias && actor);
  const child = spawn('/usr/bin/ssh',approvedSsh(alias,config),{env:{PATH:'/usr/bin:/bin'}});
  const transport = serialControl(control(child));
  add(transport.close);
  const ask = (op:string,input:Record<string,unknown>={}) => transport.ask(op,{input});
  const boot = await ask('boot',{pair:m.pair,key:cell.key,ordinal,collection,peer});
  const profile = z.string().regex(/^\/(?:private\/)?tmp\/rw-[a-zA-Z0-9_-]{6,20}\/p$/);
  const {userData,sminosHome} = z.object({
    userData:profile,sminosHome:z.string().regex(/^\/(?:private\/)?tmp\/mws-[a-zA-Z0-9_-]+$/),
  }).parse(boot.binding);
  const binding:Binding = {
    userData,sminosHome,machine:actor.name,member:m.pair.member,
    claudeConfigDir:join(userData,'claude-config'),rl10Path:join(userData,'mawsd','endpoint','rl10.json'),
    ...(peer && {peerTarget:peerBinding(m.pair,org,peer)}),
  };
  check(isDeepStrictEqual(binding,boot.binding));
  return {ask,binding,attach:(spawnPeer?:Parameters<typeof attachControl>[2]) => attachControl({
    ask:(name,params={}) => name === 'start' ? ask('start',params) : ask('x2',{name,params}),
    close:transport.close,
  },binding,spawnPeer)};
}

type Ask = Awaited<ReturnType<typeof remote>>['ask'];

function controls(ask:Ask,claudeConfigDir:string) {
  async function value<T>(op:string,input?:Record<string,unknown>) {
    return (await ask(op,input)).value as T;
  }
  function app<K extends keyof AppHost>(method:K) {
    return (...args:Parameters<AppHost[K]>) => value<Awaited<ReturnType<AppHost[K]>>>('application',{method,args});
  }
  const appHost:AppHost = {
    stamp:app('stamp'),start:app('start'),trace:app('trace'),arm:app('arm'),reads:app('reads'),emit:app('emit'),
  };
  const host:Native['host'] = {
    claudeConfigDir,
    request:<T>(name:string,params?:unknown) => value<T>('request',{name,params}),
  };
  const depth:NonNullable<Native['depth']> = command => value<DepthReply>('depth',command);
  const pressure:Pressure = {
    async prepare() {
      return z.object({stem:z.string().regex(/^rw-diff-[0-9a-f-]{36}$/),port:z.int().min(1024).max(65535)})
        .parse(await value('bulk-start'));
    },
    async verify(session,name,length) { return await value('bulk-verify',{session,name,length}) === true; },
    async close() { await ask('bulk-stop'); },
  };
  return {appHost,host,depth,pressure};
}

type Role = 'p'|'control'|'responder';
type Bench = {
  mark(ref:string):void;
  transitions(ref:string):{carrier:string|null}[];
  machines():{ref:string;name:string;state:string;carrier:string|null}[];
};
async function link(app:MawsLaunch,m:Client,mark=false) {
  return app.app.evaluate((_electron,{ref,name,mark})=>{
    const bench = (globalThis as {__maws_remote_bench?:Bench}).__maws_remote_bench;
    if (!bench) throw new Error('paired observation seam missing');
    const machine = bench.machines().find(entry => entry.ref === ref && entry.name === name);
    if (machine?.state !== 'up') return null;
    if (mark) bench.mark(ref);
    const transitions = bench.transitions(ref);
    return {carrier:machine.carrier,stable:!transitions.length,
      switched:transitions.some(t=>t.carrier && t.carrier !== machine.carrier)};
  },{ref:m.pair.ref,name:m.pair.name,mark});
}

async function openDevice(m:Client,role:Role,host:string,route:NativeRoute,add:Add,hostReady=true) {
  const {address,port,ref} = m.pair;
  const root = join(m.roots.scratch,'run',role);
  mkdirSync(root,{mode:0o700});
  const socket = join(root,'wire');
  const pipe = await route.pairedPipe(socket,route.direct ? address : host,route.direct ? port : 443);
  add(pipe.close);
  const factory = join(REPO_ROOT,'test/support/rw/paired-preload.cjs');
  const preload = join(root,'preload.cjs');
  const home = join(root,'home');
  mkdirSync(home,{mode:0o700});
  const sminos = join(root,'mws-client');
  mkdirSync(sminos,{mode:0o700});
  return async (build = m.roots.product) => {
    const config = {bundle:join(build,'out/main'),socket,host,ref,address,alternates:m.pair.alternates,port,direct:route.direct};
    writeFileSync(preload,'require('+JSON.stringify(factory)+').install('+JSON.stringify(config)+');\n',{mode:0o600});
    const opened = await launchMaws({
      root:build,hostReady,userData:join(m.roots.scratch,role),requireFirst:preload,keepConfigHome:true,
      env:{HOME:home,TMPDIR:root,SMINOS_HOME:sminos,MAWS_MACHINE_NAME:'rw-'+role,
        ...(!route.direct && {MAWS_E2E_REMOTE_CARRIER:'relay'})},
    });
    add(opened.cleanup);
    opened.page.setDefaultTimeout(60_000);
    return opened;
  };
}

async function ready(app:MawsLaunch,m:Client,route:NativeRoute) {
  await expect.poll(async () => {
    const seen = await link(app,m,true);
    return seen?.carrier === (route.direct ? 'direct':'relay') && route.traffic.up > 0 && route.traffic.down > 0;
  },{timeout:60_000,message:'expected paired carrier and traffic'}).toBe(true);
}

async function isolated<T>(scratch:string,task:()=>Promise<T>) {
  const original = {...process.env};
  try {
    for (const key of Object.keys(process.env)) {
      if (!['PATH','LANG','SHELL','USER','LOGNAME','MAWS_E2E_QUIET'].includes(key)) delete process.env[key];
    }
    Object.assign(process.env,{HOME:scratch,TMPDIR:scratch,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'});
    return await task();
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env,original);
  }
}

export async function runPaired(slot:Slot,driver:Driver):Promise<Trial[]> {
  const {cell,ordinal,collection} = slot;
  const filename = process.env.RW_PAIRED_MANIFEST;
  if (!filename || process.env.RW_MODE !== 'paired') throw new Error('explicit paired mode and private manifest required');
  const m = readManifest(filename,'client');
  const {pair} = m;
  matchPair(pair,pair,cell.path);
  check(!Object.values(networkInterfaces()).flat().some(n => n?.address === pair.address));
  const config = join(dirname(filename),'ssh_config');
  const scene = cell.scene;
  const matched = ['launch','restore','enroll','repair'].includes(scene.start) ||
    /\/(cut-before|queued|queue-race|lost-reply)$/.test(scene.id);
  if (/\/(upgrade|rollback)$/.test(scene.id) && !m.old) throw new Error('paired transition requires a pinned prior build');
  if (matched && !m.control) throw new Error('matched calibration profile required');
  if (scene.id.endsWith('/settle') && !m.responder) throw new Error('second registered profile required');
  if (scene.id === 'peer/open') {
    check(pair.initiator && m.initiatorAlias && m.initiatorAlias !== m.alias);
    approvedSsh(m.initiatorAlias,config);
  }
  if (driver.silent || ['machine/restart','machine/silent'].includes(scene.id) || scene.id.endsWith('/wake-attention')) check(pair.silent && pair.silent !== pair.ref);
  if (scene.id.endsWith('/revoked') || /machine\/(pair|re-enroll|repair)$/.test(scene.id))
    throw new Error('separately authorized account or service operation required');
  const streaming = scene.id.endsWith('/stream');
  check(!streaming || ordinal % streamMarkers.length === 0);
  const stream = Array.from({length:streaming ? streamMarkers.length:1},(_,i)=>new Observation(collection,cell,ordinal+i));
  const observe = stream[0];
  const {barrier} = observe;
  return isolated(m.roots.scratch,async () => withCleanup(async add => {
    const {host,org} = preflight(m,REPO_ROOT);
    const scratch = join(m.roots.scratch,'run');
    mkdirSync(scratch,{mode:0o700});
    add(async () => rmSync(scratch,{recursive:true,force:true}));
    const target = await remote(m,slot,add,config,org);
    const producer = await target.attach(async start => {
      check(scene.id === 'peer/open');
      const source = await remote(m,slot,add,config,org,start);
      const initiator = await source.attach();
      const caller = await initiator.terminal(ordinal,'small');
      const result = await initiator.spawnOn({...start,caller:caller.engine,machine:pair.name,ref:pair.ref});
      check((await source.ask('verify')).barrier === barrier);
      return result;
    });
    const {cwd,project} = producer;
    peerBinding(pair,org,{cwd,project});
    const adapter = controls(target.ask,target.binding.claudeConfigDir);
    const route = new NativeRoute(cell.path);
    const open = await openDevice(m,'p',host,route,add,scene.start !== 'launch');
    let build = scene.id.endsWith('/upgrade') && m.old ? m.old.root : m.roots.product;
    let app = await open(build);
    await ready(app,m,route);
    let second:MawsLaunch|undefined;
    let competing:string|undefined;
    let bulk:(()=>Promise<void>)|undefined;
    let refresh:(()=>Promise<void>)|undefined;
    const meter = () => ({...route.traffic,revision:route.revision});
    const origins:ReturnType<typeof meter>[] = [];
    const probes:Trial['probe'][] = [];
    let sample:()=>Trial['probe'];
    let cuts = 0, restores = 0, launches = 0;
    const n:Native = {
      cell,ordinal,barrier,scratch,cwd,project,session:'',producer,route,observe,stream,
      scene:{
        member:pair.member,b:{ref:pair.ref},silent:pair.silent,
        sminos:{async list(row) {
          check(row.cwd === cwd && row.project === project && isDeepStrictEqual(row.owners,[pair.member]));
          await producer.member(row.engine,row.app);
        }},
        org:{async revokeClient(){ throw new Error('no account changes in paired collection'); }},
      },
      host:adapter.host,appHost:adapter.appHost,depth:adapter.depth,
      defer:add,diagnostics:slot.diagnostics,
      get app(){ return app; },
      async second(){
        check(m.responder);
        if (!second) {
          const other = new NativeRoute(cell.path);
          second = await (await openDevice(m,'responder',host,other,add))();
          await ready(second,m,other);
        }
        return second;
      },
      async restart(beforeLaunch){
        await app.app.close();
        launches++;
        beforeLaunch?.();
        app = await open(build);
        return app;
      },
      async transition(){
        check(m.old);
        build = build === m.roots.product ? m.old.root : m.roots.product;
        await n.restart();
      },
      cut(){ check(matched && cuts === restores); cuts++; route.cut(); },
      restore(){ check(restores < cuts); restores++; route.restore(); },
      dropReplies(){ check(matched); route.dropReplies(); },
      async recalibrate(){ check(refresh && matched); await refresh(); },
      async pressure(){
        if (!scene.quiet) return;
        check(competing && !bulk);
        bulk = await beginPressure({route,page:app.page,session:competing,directory:cwd,ordinal,
          machine:pair.ref,pressure:adapter.pressure});
      },
    };
    await driver.warm?.(n);
    if (scene.quiet) competing = await driver.busy?.(n);
    const controlRoute = matched ? new NativeRoute(cell.path) : route;
    const ping = matched ? await (await openDevice(m,'control',host,controlRoute,add))() : app;
    if (matched) await ready(ping,m,controlRoute);
    refresh = async () => {
      sample = await calibrate(controlRoute,ping.app,pair.ref,barrier);
    };
    await refresh();
    await ready(app,m,route);
    for (const [i,item] of stream.entries()) item.onStart(() => {
      probes[i] = {...sample(),barrier:item.barrier};
      origins[i] = meter();
    });
    let returned:Executor|Executor[];
    try { returned = await driver.run(n); }
    finally { if (bulk) await bulk(); }
    check(!scene.quiet || bulk);
    const reports = Array.isArray(returned) ? returned : [returned];
    check(reports.length === stream.length && origins.length === stream.length && cuts === restores);
    const final = meter();
    const endLink = await link(app,m);
    check(endLink && !endLink.switched);
    const changed = cuts > 0 || launches > 0;
    if (changed) {
      check(matched && endLink.carrier === cell.path.split('/')[1] && final.revision > origins[0].revision &&
        final.up > origins[0].up && final.down > origins[0].down);
    } else verifyAttempt(cell.path,origins[0],{...final,...endLink});
    const trials = reports.map((report,i) => {
      const start = origins[i];
      const until = origins[i+1] ?? final;
      const wireBytes = until.down + until.up - start.down - start.up;
      check(wireBytes > 0);
      return stream[i].finish({...report,wireBytes},probes[i],'real');
    });
    check((await target.ask('verify')).barrier === barrier);
    trials.forEach((trial,i)=>slot.timing?.observe(stream[i].startedAt,trial.end));
    slot.timing?.collected();
    return trials;
  }));
}
