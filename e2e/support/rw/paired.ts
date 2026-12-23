// Operator-only paired runner. SSH owns the private fixture lifetime, not a
// single measured byte. No enrollment, sign-in, deploy or authorization shim.
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { expect } from '@playwright/test';
import { z } from 'zod';
import type { Actors, LoadActor } from '../../../test/support/rw/actor-load';
import { slot as reserve } from '../../../test/support/rw/collection';
import { matchRpcClients, rpcTrial } from '../../../test/support/rw/peer-rpc-client';
import type { AppHost } from '../../../test/support/rw/app-host';
import type { DepthReply } from '../../../test/support/rw/depth-paired';
import { Observation, type Executor, type Trial } from '../../../test/support/rw/observation';
import {
  approvedSsh, check, hardware, hardwareSchema, matchPair, pairedAdmission, peerBinding, preflight, requireCoverage,
  routeFailure, serialControl, verifySettle, withCleanup, type Client,
} from '../../../test/support/rw/paired';
import { NativeRoute, transitionRoots, wireWindows } from '../../../test/support/rw/route';
import type { Pressure } from '../../../test/support/rw/route-transfer';
import { streamMarkers } from '../../../test/support/rw/scenarios';
import { attachControl, control, type Binding } from '../../../test/support/rw/x2';
import { QUIET_LOAD_BELOW } from '../quiet';
import { launchMaws, REPO_ROOT, type MawsLaunch } from '../launch';
import type { Native } from './native';
import { journeys, warm } from './journeys';
import { runNative, type Driver, type Slot } from './rig';
import { beginPressure, calibrate } from './route';

type Add = (close:()=>Promise<unknown>)=>void;
type Start = {project:string;cwd:string;proof:string};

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
  const observed = hardwareSchema.parse(boot.hardware);
  check(observed.platform === actor.platform);
  const {userData,sminosHome,endpoint} = z.object({
    endpoint:z.strictObject({pid:z.int().min(2),build:z.string().regex(/^[a-f0-9]{16}$/)}),
    userData:profile,sminosHome:z.string().regex(/^\/(?:private\/)?tmp\/mws-[a-zA-Z0-9_-]+$/),
  }).parse(boot.binding);
  const binding:Binding = {
    userData,sminosHome,endpoint,machine:actor.name,member:m.pair.member,
    claudeConfigDir:join(userData,'claude-config'),rl10Path:join(userData,'mawsd','endpoint','rl10.json'),
    ...(peer && {peerTarget:peerBinding(m.pair,org,{cwd:peer.cwd,project:peer.project})}),
  };
  check(isDeepStrictEqual(binding,boot.binding));
  const load:LoadActor = {pid:endpoint.pid,async ask(op,input){return (await ask(op,input)).reading;}};
  return {ask,binding,load,hardware:observed,attach:(spawnPeer?:Parameters<typeof attachControl>[2]) => attachControl({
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
    async verify(session,name,length,index=0) { return await value('bulk-verify',{session,name,length,index}) === true; },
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
    writeFileSync(preload,'require('+JSON.stringify(join(REPO_ROOT,'test/support/rw/watch-main.cjs'))+'); require('+JSON.stringify(factory)+').install('+JSON.stringify(config)+');\n',{mode:0o600});
    const opened = await launchMaws({
      root:build,privateEvidence:true,hostReady,userData:join(m.roots.scratch,role),requireFirst:preload,keepConfigHome:true,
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

export async function runPaired(slot:Slot,driver:Driver,admitted:ReturnType<typeof pairedAdmission>):Promise<Trial[]> {
  const {cell,ordinal,collection} = slot;
  check(process.env.RW_MODE === 'paired');
  const {manifest:m,config} = admitted;
  const {pair} = m;
  matchPair(pair,pair,cell.path);
  check(!Object.values(networkInterfaces()).flat().some(n => n?.address === pair.address));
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
  requireCoverage(scene.id,pair);
  if (scene.id.endsWith('/revoked') || /machine\/(pair|re-enroll|repair)$/.test(scene.id))
    throw new Error('separately authorized account or service operation required');
  const streaming = scene.id.endsWith('/stream');
  check(!streaming || ordinal % streamMarkers.length === 0);
  const stream = Array.from({length:streaming ? streamMarkers.length:1},(_,i)=>new Observation(collection,cell,ordinal+i));
  const observe = stream[0];
  const {barrier} = observe;
  return isolated(m.roots.scratch,async () => withCleanup(async add => {
    const {host,org} = preflight(m,REPO_ROOT);
    const client = hardware(m.out,m.old?.out);
    const scratch = join(m.roots.scratch,'run');
    mkdirSync(scratch,{mode:0o700});
    add(async () => rmSync(scratch,{recursive:true,force:true}));
    writeFileSync(join(scratch,'pid'),String(process.pid),{mode:0o600}); // staging.ts: this slot has not ended
    const target = await remote(m,slot,add,config,org);
    let initiate:Parameters<typeof attachControl>[2];
    const producer = await target.attach(async start => {
      check(scene.id === 'peer/open' && initiate);
      return initiate(start);
    });
    const {cwd,project} = producer;
    peerBinding(pair,org,{cwd,project});
    const rig = {client,target:target.hardware};
    const actors:Actors = {target:target.load};
    if (scene.id === 'peer/open') {
      // Keep the signature outside X2. Only the destination may name the
      // fresh checkout; the initiator independently checks its one-shot seal.
      const {seat} = await target.ask('peer-seat');
      const issued = z.strictObject({cwd:z.literal(cwd),project:z.literal(project),proof:z.string()}).parse(seat);
      const source = await remote(m,slot,add,config,org,issued);
      actors.initiator = source.load;
      const initiator = await source.attach();
      const caller = await initiator.terminal(ordinal,'small');
      initiate = async start => {
        check(start.cwd === cwd && start.project === project && (await target.ask('verify')).barrier === barrier);
        const result = await initiator.spawnOn({cwd,project,caller:caller.engine,machine:pair.name,ref:pair.ref});
        check((await source.ask('verify')).barrier === barrier);
        return result;
      };
      slot.hardware?.({...rig,initiator:source.hardware});
    } else slot.hardware?.(rig);
    const adapter = controls(target.ask,target.binding.claudeConfigDir);
    const route = new NativeRoute(cell.path);
    const open = await openDevice(m,'p',host,route,add,scene.start !== 'launch');
    const [initial,transition] = transitionRoots(scene.id,m.roots.product,m.old?.root);
    let build = initial;
    let app = await open(build);
    await ready(app,m,route);
    const other = scene.id.endsWith('/settle') ? new NativeRoute(cell.path) : null;
    const second = other ? await (await openDevice(m,'responder',host,other,add))() : null;
    if (second && other) await ready(second,m,other);
    let competing:string|undefined;
    let bulk:Awaited<ReturnType<typeof beginPressure>>|undefined;
    const meter = (leg:NativeRoute) => ({...leg.traffic,revision:leg.revision});
    const snapshot = () => ({primary:meter(route),other:other && meter(other)});
    let origin:ReturnType<typeof snapshot>|undefined;
    let final:ReturnType<typeof snapshot>|undefined;
    const wire = wireWindows(() => route.carrierBytes + (other?.carrierBytes ?? 0));
    let restored:ReturnType<NativeRoute['afterCut']>|undefined;
    let confirmed:Promise<boolean>|undefined;
    let remaining = stream.length;
    let observerLink:ReturnType<typeof link>|undefined;
    let responderLink:ReturnType<typeof link>|undefined;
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
      async second(){ check(second); return second; },
      async restart(beforeLaunch){
        await app.app.close();
        launches++;
        await beforeLaunch?.();
        app = await open(build);
        return app;
      },
      async transition(){
        check(transition && build === initial);
        build = transition;
        await n.restart();
      },
      cut(){ check(matched && cuts === restores); cuts++; route.cut(); },
      restore(){
        if (restores === cuts) return;
        restored = route.afterCut();
        restores++;
        route.restore();
      },
      dropReplies(){ check(matched); route.dropReplies(); },
      async pressure(){
        if (!scene.quiet) return;
        check(competing && !bulk);
        bulk = await beginPressure({route,page:app.page,session:competing,directory:cwd,ordinal,
          machine:pair.ref,pressure:adapter.pressure});
      },
    };
    await driver.warm?.(n);
    if (scene.quiet) competing = await driver.busy?.(n);
    const controlRoute = matched ? new NativeRoute(cell.path) : other ?? route;
    const calibrationBuild = scene.id.endsWith('/rollback') ? transition : m.roots.product;
    const ping = matched ? await (await openDevice(m,'control',host,controlRoute,add))(calibrationBuild) : second ?? app;
    if (matched) await ready(ping,m,controlRoute);
    n.recalibrate = async () => {
      sample = await calibrate(controlRoute,ping.app,pair.ref,barrier);
    };
    await slot.admit?.(actors);
    // Failures and absence probes may have no paint. End on these same
    // controllers before their serialized close; normal end is idempotent.
    add(async () => slot.endLoad?.());
    await n.recalibrate();
    await ready(app,m,route);
    for (const [i,item] of stream.entries()) {
      item.onStart(() => {
        slot.started?.();
        bulk?.trigger();
        probes[i] = {...sample(),barrier:item.barrier};
        origin ??= snapshot();
        wire.start(i);
      });
      item.onEnd(() => {
        wire.end(i);
        if (--remaining === 0) {
          final = snapshot();
          observerLink = link(app,m).catch(() => null);
          if (second) responderLink = link(second,m).catch(() => null);
          if (restored) {
            const revision = route.revision;
            const confirm = restored;
            confirmed = observerLink.then(seen => {
              check(seen && revision === route.revision);
              confirm({state:'up',carrier:seen.carrier});
              return true;
            }).catch(() => false);
          }
          slot.endLoad?.();
        }
      });
    }
    let returned:Executor|Executor[]|undefined;
    let died:{error:unknown}|undefined;
    try {
      returned = await driver.run(n);
      stream.forEach(item => item.stop());
      wire.audited();
    } catch (error) {
      // After the action this may be the route's doing (a read over a link that went down); its witnesses decide below.
      if (!slot.witnessed || !stream.every(item => item.started)) throw error;
      died = {error};
      stream.forEach(item => item.stop());
      wire.audited();
    } finally { if (bulk) await bulk(); }
    check(!scene.quiet || bulk);
    check(origin && final && cuts === restores);
    slot.diagnostics?.({wire:await wire.diagnostics(route.wireBytes + (other?.wireBytes ?? 0))});
    const endLink = await observerLink;
    const changed = cuts > 0 || launches > 0;
    let failure:string|null = null;
    if (second) {
      check(endLink && !endLink.switched);
      const replyLink = await responderLink;
      check(!changed && origin.other && final.other && replyLink && !replyLink.switched);
      verifySettle(cell.path,origin.primary,{...final.primary,...endLink},origin.other,{...final.other,...replyLink});
    } else {
      check(!changed || matched);
      failure = routeFailure(cell.path,{before:origin.primary,after:final.primary,link:endLink ?? null,
        ...(changed && {recovered:!restored || await confirmed === true})});
      // Asked after the load window's last sample is on its way: a host whose hub link redialed or went refuses.
      if (!failure && !await target.ask('verify').then(reply => reply.barrier === barrier,() => false)) failure = 'host link changed';
      check(!failure || slot.witnessed);
    }
    if (died && !failure) throw died.error;
    const reports = died ? stream.map(item => item.lost()) : Array.isArray(returned) ? returned : [returned!];
    check(reports.length === stream.length);
    const trials = await Promise.all(reports.map(async (report,i) => {
      const wireBytes = await wire.bytes(i);
      return stream[i].finish({...report,wireBytes},probes[i],'real',failure ? 'failed' : undefined);
    }));
    slot.witnessed?.(trials,failure);
    if (second) check((await target.ask('verify')).barrier === barrier);
    trials.forEach((trial,i)=>slot.timing?.observe(stream[i].startedAt,trial.end));
    slot.timing?.collected();
    return trials;
  }));
}

// The Mac never opens a peer RPC channel. Its roster stays live while the
// two remote actors exercise their own authenticated path and return clocks.
export async function runPairedRpc(slot:Slot,subject:ReturnType<typeof pairedAdmission>):Promise<Trial[]> {
  const {cell,ordinal,admit,endLoad,hardware:report}=slot;
  check(process.env.RW_MODE==='paired' && admit && endLoad && report);
  const control=cell.scene.id==='peer/spawn' ? pairedAdmission(process.env.RW_RPC_CONTROL_MANIFEST) : undefined;
  const m=subject.manifest;
  matchRpcClients(cell,m,control?.manifest);
  const clients=control?[subject,control]:[subject];
  for(const {manifest,config} of clients) {
    check(manifest.initiatorAlias && !Object.values(networkInterfaces()).flat().some(n=>n?.address===manifest.pair.address));
    approvedSsh(manifest.alias,config);
    approvedSsh(manifest.initiatorAlias,config);
  }
  return isolated(m.roots.scratch,async()=>withCleanup(async add=>{
    const {org}=preflight(m,REPO_ROOT);
    if(control) check(preflight(control.manifest,REPO_ROOT).org===org);
    async function boot({manifest,config}:typeof subject) {
      const target=await remote(manifest,slot,add,config,org);
      const {cwd,project}=await target.attach();
      const {seat}=await target.ask('peer-seat');
      const issued=z.strictObject({cwd:z.literal(cwd),project:z.literal(project),proof:z.string()}).parse(seat);
      const source=await remote(manifest,slot,add,config,org,issued);
      await source.attach();
      return {pair:{source:source.ask,target:target.ask},actors:{target:target.load,initiator:source.load},
        hardware:{target:target.hardware,initiator:source.hardware}};
    }
    const primary=await boot(subject);
    const matched=control && await boot(control);
    if(matched) check(isDeepStrictEqual(matched.hardware,primary.hardware));
    report({client:hardware(m.out),...primary.hardware});
    Object.assign(process.env,{RW_MAWS_PIN:m.pair.harness,RW_PRODUCT_ROOT:m.roots.product,RW_PRODUCT_PIN:m.pair.product,
      RW_SMINOS_ROOT:m.roots.sminos,RW_SMINOS_PIN:m.pair.sminos});
    const background=reserve(randomBytes(16).toString('hex'),'machine/restart:local',ordinal);
    const trials:Trial[]=[];
    await runNative(background,journeys,async n=>{
      const {initiator,silent}=m.pair;
      check(initiator && silent);
      const ready=()=>n.app.page.evaluate(async ({expected,silent})=>{
        const r=await window.maws.invoke('machines.list',undefined);
        if(!r.ok) return false;
        const rows=r.value.machines;
        return expected.every(({ref,name})=>rows.some(row=>!row.local && row.ref===ref && row.name===name && row.state==='up')) &&
          rows.some(row=>!row.local && row.ref===silent && ['connecting','down'].includes(row.state));
      },{expected:[m.pair,initiator].map(({ref,name})=>({ref,name})),silent});
      await warm(n);
      await expect.poll(ready,{timeout:60_000,message:'peer background coverage'}).toBe(true);
      trials.push(await rpcTrial(slot,{pair:primary.pair,control:matched?.pair,now:()=>performance.now(),
        clientQuiet:()=>+loadavg()[0].toFixed(2)<QUIET_LOAD_BELOW,
        admit:()=>admit({...primary.actors,control:matched?.actors}),endLoad}));
      check(await ready());
    },m);
    return trials;
  }));
}
